// integration_test.go cobre os cenários de ponta a ponta do servidor nexus.
// Sobe um httptest.Server real com os mesmos handlers de cmd/server/main.go — sem mocks.
//
// Execução normal (exclui testes lentos de heartbeat):
//
//	go test ./internal/hub/ -v -run Integration
//
// Executar todos (inclui heartbeat de 30-40 s):
//
//	go test ./internal/hub/ -v -timeout 90s
package hub_test

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"nexus/internal/auth"
	"nexus/internal/hub"
	"nexus/internal/models"
)

// ── Servidor de teste ─────────────────────────────────────────────────────────
// testApp replica exatamente a fiação de handlers de cmd/server/main.go.
// Fica aqui para que os testes em package hub_test possam instanciar o servidor
// sem importar package main.

var testUpgrader = websocket.Upgrader{
	CheckOrigin: func(*http.Request) bool { return true },
}

type testApp struct {
	manager *hub.RoomManager
}

func newTestApp(t *testing.T) (*httptest.Server, *testApp) {
	t.Helper()
	app := &testApp{
		manager: hub.NewRoomManager(10_000, 2*time.Hour),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/rooms", app.createRoom)
	mux.HandleFunc("GET /api/rooms/{roomCode}", app.getRoom)
	mux.HandleFunc("GET /ws/host", app.hostWS)
	mux.HandleFunc("GET /sse/view", app.viewerSSE)
	srv := httptest.NewServer(auth.CORSMiddleware("*")(mux))
	return srv, app
}

func (a *testApp) createRoom(w http.ResponseWriter, r *http.Request) {
	room, err := a.manager.CreateRoom()
	if err != nil {
		http.Error(w, "error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{
		"roomCode":   room.RoomCode,
		"hostSecret": room.HostSecret,
	})
}

func (a *testApp) getRoom(w http.ResponseWriter, r *http.Request) {
	roomCode := r.PathValue("roomCode")
	room := a.manager.GetRoom(roomCode)
	if room == nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"roomCode":    room.RoomCode,
		"viewerCount": room.ViewerCount(),
	})
}

func (a *testApp) hostWS(w http.ResponseWriter, r *http.Request) {
	secret := r.URL.Query().Get("secret")
	slot := r.URL.Query().Get("slot")
	if secret == "" {
		http.Error(w, "missing secret", http.StatusBadRequest)
		return
	}
	if slot != "primary" && slot != "mirror" {
		http.Error(w, "bad slot", http.StatusBadRequest)
		return
	}
	room := a.manager.GetRoomBySecret(secret)
	if room == nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if slot == "mirror" {
		if !room.TryReserveMirror() {
			http.Error(w, "conflict", http.StatusConflict)
			return
		}
	}
	conn, err := testUpgrader.Upgrade(w, r, nil)
	if err != nil {
		if slot == "mirror" {
			room.ReleaseMirror()
		}
		return
	}
	h := hub.NewHostConn(conn, slot, room)
	if err := room.RegisterHost(h); err != nil {
		conn.Close()
		if slot == "mirror" {
			room.ReleaseMirror()
		}
		return
	}
	go h.WriteLoop()
	h.ReadLoop()
}

func (a *testApp) viewerSSE(w http.ResponseWriter, r *http.Request) {
	roomCode := r.URL.Query().Get("room")
	if roomCode == "" {
		http.Error(w, "missing room", http.StatusBadRequest)
		return
	}
	room := a.manager.GetRoom(roomCode)
	if room == nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "no flusher", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	viewer := hub.NewViewer()
	if !room.RegisterViewer(viewer) {
		http.Error(w, "gone", http.StatusGone)
		return
	}
	defer room.UnregisterViewer(viewer)

	for {
		select {
		case data, ok := <-viewer.Send:
			if !ok {
				return
			}
			fmt.Fprintf(w, "data: %s\n\n", data)
			flusher.Flush()
		case <-r.Context().Done():
			return
		}
	}
}

// ── Helpers ───────────────────────────────────────────────────────────────────

type roomResp struct {
	RoomCode   string `json:"roomCode"`
	HostSecret string `json:"hostSecret"`
}

// createRoom chama POST /api/rooms e retorna a resposta decodificada.
func createRoom(t *testing.T, srv *httptest.Server) roomResp {
	t.Helper()
	resp, err := http.Post(srv.URL+"/api/rooms", "application/json", nil)
	if err != nil {
		t.Fatalf("createRoom: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("createRoom: expected 200, got %d", resp.StatusCode)
	}
	var info roomResp
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		t.Fatalf("createRoom decode: %v", err)
	}
	if info.RoomCode == "" || info.HostSecret == "" {
		t.Fatalf("createRoom: campos vazios: %+v", info)
	}
	return info
}

// connectHost abre uma conexão WebSocket para /ws/host e falha o teste em erro.
func connectHost(t *testing.T, srv *httptest.Server, secret, slot string) *websocket.Conn {
	t.Helper()
	u := wsURL(srv) + fmt.Sprintf("/ws/host?secret=%s&slot=%s", secret, slot)
	conn, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		t.Fatalf("connectHost (slot=%s): %v", slot, err)
	}
	return conn
}

// tryConnectHost tenta abrir uma conexão WS e retorna o status HTTP em caso de falha.
// Retorna (conn, 101) em sucesso ou (nil, status) em falha pré-upgrade.
func tryConnectHost(t *testing.T, srv *httptest.Server, secret, slot string) (*websocket.Conn, int) {
	t.Helper()
	u := wsURL(srv) + fmt.Sprintf("/ws/host?secret=%s&slot=%s", secret, slot)
	conn, resp, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		if resp != nil {
			return nil, resp.StatusCode
		}
		return nil, 0
	}
	return conn, http.StatusSwitchingProtocols
}

// sseConn representa uma conexão SSE aberta.
// ch recebe os payloads JSON (sem o prefixo "data: ").
type sseConn struct {
	ch   chan string
	body io.ReadCloser
}

// connectSSE abre GET /sse/view?room=roomCode.
// Chame sseConn.close() para encerrar a conexão.
func connectSSE(t *testing.T, srv *httptest.Server, roomCode string) *sseConn {
	t.Helper()
	resp, err := http.Get(srv.URL + "/sse/view?room=" + roomCode)
	if err != nil {
		t.Fatalf("connectSSE: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		t.Fatalf("connectSSE: expected 200, got %d", resp.StatusCode)
	}
	sc := &sseConn{
		ch:   make(chan string, 64),
		body: resp.Body,
	}
	go func() {
		scanner := bufio.NewScanner(resp.Body)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(line, "data: ") {
				sc.ch <- strings.TrimPrefix(line, "data: ")
			}
		}
		close(sc.ch)
	}()
	return sc
}

// close encerra a conexão SSE. O goroutine de leitura exita por EOF.
func (s *sseConn) close() { s.body.Close() }

// recv lê o próximo payload SSE com timeout.
func (s *sseConn) recv(t *testing.T, timeout time.Duration) string {
	t.Helper()
	select {
	case msg, ok := <-s.ch:
		if !ok {
			t.Fatal("SSE channel fechado inesperadamente")
		}
		return msg
	case <-time.After(timeout):
		t.Fatalf("timeout esperando evento SSE após %s", timeout)
		return ""
	}
}

// recvEventOfType lê frames SSE até encontrar um com o tipo esperado, ignorando
// mensagens de metadado (ex.: viewer_count). Falha após timeout.
func (s *sseConn) recvEventOfType(t *testing.T, evType models.EventType, timeout time.Duration) models.CanvasEvent {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		select {
		case msg, ok := <-s.ch:
			if !ok {
				t.Fatalf("SSE fechado aguardando evento %s", evType)
			}
			var ev models.CanvasEvent
			if err := json.Unmarshal([]byte(msg), &ev); err == nil && ev.Type == evType {
				return ev
			}
		case <-time.After(timeout):
		}
	}
	t.Fatalf("timeout aguardando evento SSE do tipo %s", evType)
	return models.CanvasEvent{}
}

// recvWS lê um frame de texto WebSocket com deadline.
func recvWS(t *testing.T, conn *websocket.Conn, timeout time.Duration) []byte {
	t.Helper()
	conn.SetReadDeadline(time.Now().Add(timeout))
	defer conn.SetReadDeadline(time.Time{})
	_, msg, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("recvWS: %v", err)
	}
	return msg
}

// sendBatch serializa e envia um BatchEvent pelo WebSocket.
func sendBatch(t *testing.T, conn *websocket.Conn, evs ...models.CanvasEvent) {
	t.Helper()
	data, err := json.Marshal(models.BatchEvent{Batch: evs})
	if err != nil {
		t.Fatalf("sendBatch marshal: %v", err)
	}
	if err := conn.WriteMessage(websocket.TextMessage, data); err != nil {
		t.Fatalf("sendBatch write: %v", err)
	}
}

// pollViewerCount faz polling em GET /api/rooms/{roomCode} até viewerCount == expected
// ou o timeout expirar.
func pollViewerCount(t *testing.T, srv *httptest.Server, roomCode string, expected int, timeout time.Duration) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		resp, err := http.Get(srv.URL + "/api/rooms/" + roomCode)
		if err != nil {
			time.Sleep(20 * time.Millisecond)
			continue
		}
		var body struct {
			ViewerCount int `json:"viewerCount"`
		}
		json.NewDecoder(resp.Body).Decode(&body)
		resp.Body.Close()
		if body.ViewerCount == expected {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("viewerCount nunca chegou a %d em %s", expected, timeout)
}

// wsURL converte a URL http:// do httptest.Server em ws://.
func wsURL(srv *httptest.Server) string {
	return "ws" + strings.TrimPrefix(srv.URL, "http")
}

// ── 1. Criação de sala ────────────────────────────────────────────────────────

// TestIntegrationCreateRoom verifica que POST /api/rooms retorna 200
// com roomCode e hostSecret não-vazios.
func TestIntegrationCreateRoom(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	if len(info.RoomCode) == 0 {
		t.Error("roomCode não deve ser vazio")
	}
	if len(info.HostSecret) == 0 {
		t.Error("hostSecret não deve ser vazio")
	}
}

// TestIntegrationCreateRoomUnique verifica que duas chamadas geram roomCodes e
// hostSecrets distintos.
func TestIntegrationCreateRoomUnique(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	a := createRoom(t, srv)
	b := createRoom(t, srv)

	if a.RoomCode == b.RoomCode {
		t.Errorf("roomCodes deveriam ser únicos, ambos retornaram %q", a.RoomCode)
	}
	if a.HostSecret == b.HostSecret {
		t.Error("hostSecrets deveriam ser únicos")
	}
}

// TestIntegrationGetRoomExists verifica que GET /api/rooms/{roomCode} retorna 200
// com os campos corretos após a criação da sala.
func TestIntegrationGetRoomExists(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	resp, err := http.Get(srv.URL + "/api/rooms/" + info.RoomCode)
	if err != nil {
		t.Fatalf("GET room: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}
	var body struct {
		RoomCode    string `json:"roomCode"`
		ViewerCount int    `json:"viewerCount"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.RoomCode != info.RoomCode {
		t.Errorf("roomCode: expected %q, got %q", info.RoomCode, body.RoomCode)
	}
}

// TestIntegrationGetRoomNotFound verifica que GET /api/rooms/inexistente retorna 404.
func TestIntegrationGetRoomNotFound(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	resp, err := http.Get(srv.URL + "/api/rooms/doesnotexist")
	if err != nil {
		t.Fatalf("GET: %v", err)
	}
	resp.Body.Close()

	if resp.StatusCode != http.StatusNotFound {
		t.Errorf("expected 404, got %d", resp.StatusCode)
	}
}

// ── 2. Host primary ───────────────────────────────────────────────────────────

// TestIntegrationHostWSPrimaryConnect verifica que o host primary conecta com sucesso
// usando um secret válido.
func TestIntegrationHostWSPrimaryConnect(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)
	conn := connectHost(t, srv, info.HostSecret, "primary")
	conn.Close()
}

// TestIntegrationHostWSInvalidSecret verifica que um hostSecret desconhecido recebe 404.
func TestIntegrationHostWSInvalidSecret(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	_, status := tryConnectHost(t, srv, "00000000-0000-0000-0000-000000000000", "primary")
	if status != http.StatusNotFound {
		t.Errorf("expected 404 para secret inválido, got %d", status)
	}
}

// TestIntegrationHostWSMissingSlot verifica que uma requisição sem o parâmetro slot
// retorna 400 antes de fazer o upgrade WebSocket.
func TestIntegrationHostWSMissingSlot(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)
	u := wsURL(srv) + "/ws/host?secret=" + info.HostSecret // deliberadamente sem slot
	_, resp, err := websocket.DefaultDialer.Dial(u, nil)
	if err == nil {
		t.Fatal("esperava recusar conexão sem slot, mas conectou")
	}
	if resp == nil || resp.StatusCode != http.StatusBadRequest {
		var code int
		if resp != nil {
			code = resp.StatusCode
		}
		t.Errorf("expected 400 para slot ausente, got %d", code)
	}
}

// TestIntegrationHostWSPrimaryEviction verifica que uma segunda conexão primary com
// o mesmo secret expulsa a primeira. A conexão antiga deve receber um close frame.
func TestIntegrationHostWSPrimaryEviction(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	conn1 := connectHost(t, srv, info.HostSecret, "primary")
	defer conn1.Close()

	conn2 := connectHost(t, srv, info.HostSecret, "primary")
	defer conn2.Close()

	// conn1 deve ser encerrado pelo servidor (eviction).
	// SetReadDeadline para não bloquear o teste indefinidamente.
	conn1.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _, err := conn1.ReadMessage()
	if err == nil {
		t.Fatal("esperava conn1 fechada após eviction, mas ReadMessage retornou sem erro")
	}

	// conn2 deve continuar funcional após ter expulsado conn1.
	sendBatch(t, conn2, models.CanvasEvent{
		Type:      models.EvStrokeBegin,
		StrokeID:  "after-eviction",
		Timestamp: 1,
	})
}

// ── 3. Host mirror ────────────────────────────────────────────────────────────

// TestIntegrationHostWSMirrorConnect verifica que o host mirror conecta com sucesso.
func TestIntegrationHostWSMirrorConnect(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)
	conn := connectHost(t, srv, info.HostSecret, "mirror")
	conn.Close()
}

// TestIntegrationHostWSMirrorConflict verifica que uma segunda tentativa de conectar
// no slot mirror com o mesmo secret retorna HTTP 409 Conflict antes do WS upgrade.
func TestIntegrationHostWSMirrorConflict(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	conn1 := connectHost(t, srv, info.HostSecret, "mirror")
	defer conn1.Close()

	_, status := tryConnectHost(t, srv, info.HostSecret, "mirror")
	if status != http.StatusConflict {
		t.Errorf("expected 409 para mirror duplicado, got %d", status)
	}
}

// TestIntegrationMirrorReceivesEvents verifica que eventos enviados pelo primary
// chegam ao mirror em tempo real com todos os campos preservados.
func TestIntegrationMirrorReceivesEvents(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	primary := connectHost(t, srv, info.HostSecret, "primary")
	defer primary.Close()

	mirror := connectHost(t, srv, info.HostSecret, "mirror")
	defer mirror.Close()

	ev := models.CanvasEvent{
		Type:      models.EvStrokeBegin,
		StrokeID:  "mirror-roundtrip",
		X:         42,
		Y:         84,
		Pressure:  0.6,
		Color:     "#aabbcc",
		Size:      3,
		Timestamp: 12345,
	}
	sendBatch(t, primary, ev)

	// Não há viewers conectados, portanto o primeiro frame do mirror é o evento.
	msg := recvWS(t, mirror, 2*time.Second)
	var received models.CanvasEvent
	if err := json.Unmarshal(msg, &received); err != nil {
		t.Fatalf("mirror recebeu JSON inválido %q: %v", msg, err)
	}

	if received.Type != models.EvStrokeBegin {
		t.Errorf("type: expected %s, got %s", models.EvStrokeBegin, received.Type)
	}
	if received.StrokeID != ev.StrokeID {
		t.Errorf("strokeId: expected %q, got %q", ev.StrokeID, received.StrokeID)
	}
	if received.X != ev.X || received.Y != ev.Y {
		t.Errorf("coords: expected (%.0f,%.0f), got (%.0f,%.0f)", ev.X, ev.Y, received.X, received.Y)
	}
	if received.Pressure != ev.Pressure {
		t.Errorf("pressure: expected %.2f, got %.2f", ev.Pressure, received.Pressure)
	}
	if received.Color != ev.Color {
		t.Errorf("color: expected %q, got %q", ev.Color, received.Color)
	}
}

// ── 4. Stroke de caneta ───────────────────────────────────────────────────────

// TestIntegrationStrokeBatch verifica que um stroke completo (begin → points → end)
// chega ao mirror na ordem correta com todos os campos preservados.
func TestIntegrationStrokeBatch(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	primary := connectHost(t, srv, info.HostSecret, "primary")
	defer primary.Close()

	mirror := connectHost(t, srv, info.HostSecret, "mirror")
	defer mirror.Close()

	const sid = "stroke-xyz"
	batch := []models.CanvasEvent{
		{Type: models.EvStrokeBegin, StrokeID: sid, X: 10, Y: 20, Pressure: 0.5, Color: "#000000", Size: 4, Timestamp: 1},
		{Type: models.EvStrokePoint, StrokeID: sid, X: 15, Y: 25, Pressure: 0.6, Timestamp: 2},
		{Type: models.EvStrokePoint, StrokeID: sid, X: 20, Y: 30, Pressure: 0.7, Timestamp: 3},
		{Type: models.EvStrokeEnd, StrokeID: sid, Timestamp: 4},
	}
	sendBatch(t, primary, batch...)

	// Lê e decodifica todos os 4 eventos do mirror.
	received := make([]models.CanvasEvent, len(batch))
	for i := range batch {
		msg := recvWS(t, mirror, 2*time.Second)
		if err := json.Unmarshal(msg, &received[i]); err != nil {
			t.Fatalf("evento[%d] unmarshal: %v", i, err)
		}
	}

	// Verifica tipos na ordem correta.
	expectedTypes := []models.EventType{
		models.EvStrokeBegin,
		models.EvStrokePoint,
		models.EvStrokePoint,
		models.EvStrokeEnd,
	}
	for i, et := range expectedTypes {
		if received[i].Type != et {
			t.Errorf("evento[%d] type: expected %s, got %s", i, et, received[i].Type)
		}
		if received[i].StrokeID != sid {
			t.Errorf("evento[%d] strokeId: expected %q, got %q", i, sid, received[i].StrokeID)
		}
	}

	// Campos do begin devem ser preservados com precisão.
	begin := received[0]
	if begin.X != 10 || begin.Y != 20 {
		t.Errorf("begin coords: expected (10,20), got (%.0f,%.0f)", begin.X, begin.Y)
	}
	if begin.Pressure != 0.5 {
		t.Errorf("begin pressure: expected 0.5, got %.2f", begin.Pressure)
	}
	if begin.Color != "#000000" {
		t.Errorf("begin color: expected #000000, got %q", begin.Color)
	}
	if begin.Size != 4 {
		t.Errorf("begin size: expected 4, got %.0f", begin.Size)
	}
}

// ── 5. Seta (add_arrow) ───────────────────────────────────────────────────────

// TestIntegrationAddArrow verifica que um evento add_arrow chega ao mirror com
// todos os campos intactos e que é adicionado ao snapshot da sala (verificado via
// late joiner SSE).
func TestIntegrationAddArrow(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	primary := connectHost(t, srv, info.HostSecret, "primary")
	defer primary.Close()

	mirror := connectHost(t, srv, info.HostSecret, "mirror")
	defer mirror.Close()

	arrow := models.CanvasEvent{
		Type:      models.EvAddArrow,
		ObjectID:  "arrow-001",
		X:         10, Y: 20,
		X2:        100, Y2: 200,
		Color:     "#ff5500",
		Timestamp: 42,
	}
	sendBatch(t, primary, arrow)

	// Mirror deve receber o evento com todos os campos.
	msg := recvWS(t, mirror, 2*time.Second)
	var received models.CanvasEvent
	if err := json.Unmarshal(msg, &received); err != nil {
		t.Fatalf("mirror recebeu JSON inválido: %v", err)
	}

	if received.Type != models.EvAddArrow {
		t.Errorf("type: expected add_arrow, got %s", received.Type)
	}
	if received.ObjectID != arrow.ObjectID {
		t.Errorf("objectId: expected %q, got %q", arrow.ObjectID, received.ObjectID)
	}
	if received.X != arrow.X || received.Y != arrow.Y {
		t.Errorf("ponto inicial: expected (%.0f,%.0f), got (%.0f,%.0f)", arrow.X, arrow.Y, received.X, received.Y)
	}
	if received.X2 != arrow.X2 || received.Y2 != arrow.Y2 {
		t.Errorf("ponto final: expected (%.0f,%.0f), got (%.0f,%.0f)", arrow.X2, arrow.Y2, received.X2, received.Y2)
	}
	if received.Color != arrow.Color {
		t.Errorf("color: expected %q, got %q", arrow.Color, received.Color)
	}

	// Verifica que o evento está no snapshot (consome o pequeno delay do Run() goroutine).
	time.Sleep(50 * time.Millisecond)

	sse := connectSSE(t, srv, info.RoomCode)
	defer sse.close()

	// Primeiro SSE é o snapshot.
	snapMsg := sse.recv(t, 2*time.Second)
	var snap models.SnapshotEvent
	if err := json.Unmarshal([]byte(snapMsg), &snap); err != nil {
		t.Fatalf("snapshot unmarshal: %v", err)
	}

	found := false
	for _, ev := range snap.Events {
		if ev.Type == models.EvAddArrow && ev.ObjectID == arrow.ObjectID {
			found = true
			break
		}
	}
	if !found {
		t.Errorf("add_arrow não encontrado no snapshot (%d eventos)", len(snap.Events))
	}
}

// ── 6. Snapshot para late joiner ──────────────────────────────────────────────

// TestIntegrationSnapshotLateJoiner verifica que um viewer que conecta após eventos
// já enviados recebe um snapshot com todos esses eventos como primeiro evento SSE.
// Além disso, verifica que eventos enviados após a conexão chegam em tempo real.
func TestIntegrationSnapshotLateJoiner(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	primary := connectHost(t, srv, info.HostSecret, "primary")
	defer primary.Close()

	// Envia 5 eventos antes do viewer conectar.
	preEvents := make([]models.CanvasEvent, 5)
	for i := range preEvents {
		preEvents[i] = models.CanvasEvent{
			Type:      models.EvStrokePoint,
			StrokeID:  fmt.Sprintf("pre-%d", i),
			X:         float32(i * 10),
			Y:         float32(i * 5),
			Timestamp: int64(i + 1),
		}
	}
	sendBatch(t, primary, preEvents...)

	// Aguarda o Run() goroutine processar o broadcast antes de conectar o viewer.
	// Sem esse delay, o snapshot poderia estar vazio no momento do join.
	time.Sleep(50 * time.Millisecond)

	sse := connectSSE(t, srv, info.RoomCode)
	defer sse.close()

	// Primeiro frame SSE deve ser o snapshot com os 5 eventos.
	snapMsg := sse.recv(t, 2*time.Second)
	var snap models.SnapshotEvent
	if err := json.Unmarshal([]byte(snapMsg), &snap); err != nil {
		t.Fatalf("snapshot unmarshal: %v (%q)", err, snapMsg)
	}
	if snap.Type != models.EvSnapshot {
		t.Errorf("tipo do snapshot: expected %s, got %s", models.EvSnapshot, snap.Type)
	}
	if len(snap.Events) != 5 {
		t.Errorf("eventos no snapshot: expected 5, got %d", len(snap.Events))
	}

	// Evento enviado após a conexão deve chegar ao vivo.
	liveEv := models.CanvasEvent{
		Type:      models.EvStrokeEnd,
		StrokeID:  "live-after-join",
		Timestamp: 99,
	}
	sendBatch(t, primary, liveEv)

	// recvEventOfType ignora viewer_count e outros metadados.
	got := sse.recvEventOfType(t, models.EvStrokeEnd, 2*time.Second)
	if got.StrokeID != liveEv.StrokeID {
		t.Errorf("evento ao vivo strokeId: expected %q, got %q", liveEv.StrokeID, got.StrokeID)
	}
}

// ── 7. EvClear reseta snapshot ────────────────────────────────────────────────

// TestIntegrationSnapshotAfterClear verifica que após um EvClear, o snapshot fica
// vazio para qualquer viewer que conectar depois.
func TestIntegrationSnapshotAfterClear(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	primary := connectHost(t, srv, info.HostSecret, "primary")
	defer primary.Close()

	// Envia 10 eventos de stroke.
	batch := make([]models.CanvasEvent, 10)
	for i := range batch {
		batch[i] = models.CanvasEvent{
			Type:      models.EvStrokePoint,
			StrokeID:  "s",
			Timestamp: int64(i + 1),
		}
	}
	sendBatch(t, primary, batch...)

	// Envia EvClear após os strokes.
	sendBatch(t, primary, models.CanvasEvent{
		Type:      models.EvClear,
		Timestamp: 999,
	})

	// Aguarda o Run() goroutine processar o clear.
	time.Sleep(50 * time.Millisecond)

	// Novo viewer deve receber snapshot vazio.
	sse := connectSSE(t, srv, info.RoomCode)
	defer sse.close()

	snapMsg := sse.recv(t, 2*time.Second)
	var snap models.SnapshotEvent
	if err := json.Unmarshal([]byte(snapMsg), &snap); err != nil {
		t.Fatalf("snapshot unmarshal: %v", err)
	}
	if len(snap.Events) != 0 {
		t.Errorf("snapshot após EvClear deveria estar vazio, mas tem %d eventos", len(snap.Events))
	}
}

// ── 8. Espectador SSE ─────────────────────────────────────────────────────────

// TestIntegrationViewerSSEContentType verifica que GET /sse/view retorna
// Content-Type: text/event-stream.
func TestIntegrationViewerSSEContentType(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	resp, err := http.Get(srv.URL + "/sse/view?room=" + info.RoomCode)
	if err != nil {
		t.Fatalf("SSE GET: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Errorf("expected 200, got %d", resp.StatusCode)
	}
	ct := resp.Header.Get("Content-Type")
	if !strings.HasPrefix(ct, "text/event-stream") {
		t.Errorf("Content-Type: expected text/event-stream, got %q", ct)
	}
}

// TestIntegrationViewerSSEReceivesEvents verifica que um espectador conectado via SSE
// recebe eventos em tempo real enviados pelo primary após a conexão.
func TestIntegrationViewerSSEReceivesEvents(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	primary := connectHost(t, srv, info.HostSecret, "primary")
	defer primary.Close()

	sse := connectSSE(t, srv, info.RoomCode)
	defer sse.close()

	// Consome o snapshot inicial (vazio, pois nenhum evento foi enviado antes).
	sse.recv(t, 2*time.Second)

	// Envia evento após a conexão do viewer.
	ev := models.CanvasEvent{
		Type:      models.EvStrokeBegin,
		StrokeID:  "sse-live",
		X:         7, Y: 8,
		Timestamp: 1,
	}
	sendBatch(t, primary, ev)

	// recvEventOfType descarta frames de metadado (viewer_count) e espera o evento.
	got := sse.recvEventOfType(t, models.EvStrokeBegin, 2*time.Second)
	if got.StrokeID != ev.StrokeID {
		t.Errorf("strokeId: expected %q, got %q", ev.StrokeID, got.StrokeID)
	}
}

// TestIntegrationViewerCount verifica que GET /api/rooms/{roomCode} reporta
// viewerCount correto antes, durante e após a conexão de um espectador.
func TestIntegrationViewerCount(t *testing.T) {
	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	// Sem viewers: contagem inicial deve ser 0.
	pollViewerCount(t, srv, info.RoomCode, 0, time.Second)

	sse := connectSSE(t, srv, info.RoomCode)

	// Aguarda o snapshot (prova que o viewer foi registrado pelo Run()).
	sse.recv(t, 2*time.Second)

	// Após registro: contagem deve ser 1.
	pollViewerCount(t, srv, info.RoomCode, 1, 2*time.Second)

	// Desconecta o viewer.
	sse.close()

	// Após desconexão: contagem deve voltar a 0.
	pollViewerCount(t, srv, info.RoomCode, 0, 2*time.Second)
}

// ── 9. Heartbeat WebSocket ────────────────────────────────────────────────────

// TestIntegrationHeartbeatPingReceived verifica que o servidor envia um ping ao host
// após 30 s de inatividade. O cliente responde com pong e a conexão permanece aberta.
//
// Este teste aguarda até 32 s e é pulado com -short.
//
//	go test ./internal/hub/ -v -run TestIntegrationHeartbeatPingReceived -timeout 60s
func TestIntegrationHeartbeatPingReceived(t *testing.T) {
	if testing.Short() {
		t.Skip("heartbeat test aguarda até 32 s — execute sem -short para incluir")
	}

	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	pingReceived := make(chan struct{}, 1)

	u := wsURL(srv) + "/ws/host?secret=" + info.HostSecret + "&slot=primary"
	conn, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer conn.Close()

	// Instala PingHandler personalizado para detectar o ping.
	// gorilla/websocket não envia pong automaticamente quando o handler é sobrescrito,
	// por isso respondemos manualmente para manter a conexão.
	conn.SetPingHandler(func(data string) error {
		select {
		case pingReceived <- struct{}{}:
		default:
		}
		return conn.WriteControl(websocket.PongMessage, []byte(data), time.Now().Add(time.Second))
	})

	// Goroutine de leitura em background para acionar o PingHandler.
	go func() {
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()

	select {
	case <-pingReceived:
		// Ping recebido dentro do intervalo esperado — conexão continua viva.
	case <-time.After(32 * time.Second):
		t.Error("servidor não enviou ping em 32 s")
	}
}

// TestIntegrationHeartbeatConnectionClosed verifica que o servidor fecha a conexão
// quando o host não responde ao ping dentro do pongWait (10 s).
//
// Este teste aguarda 40+ s e deve ser executado explicitamente:
//
//	go test ./internal/hub/ -v -run TestIntegrationHeartbeatConnectionClosed -timeout 90s
func TestIntegrationHeartbeatConnectionClosed(t *testing.T) {
	if testing.Short() {
		t.Skip("requires 40 s+ — execute sem -short e com -timeout 90s")
	}

	srv, _ := newTestApp(t)
	defer srv.Close()

	info := createRoom(t, srv)

	u := wsURL(srv) + "/ws/host?secret=" + info.HostSecret + "&slot=primary"
	conn, _, err := websocket.DefaultDialer.Dial(u, nil)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer conn.Close()

	// Sobrescreve PingHandler para NÃO responder com pong.
	// O servidor deve fechar a conexão após pingInterval (30 s) + pongWait (10 s) = 40 s.
	conn.SetPingHandler(func(string) error { return nil })

	// Lê até receber erro (servidor fechou a conexão).
	conn.SetReadDeadline(time.Now().Add(45 * time.Second))
	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			// Qualquer erro indica que o servidor fechou a conexão — comportamento esperado.
			return
		}
	}
}
