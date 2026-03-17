package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/gorilla/websocket"
	"nexus/internal/auth"
	"nexus/internal/hub"
)

var upgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	// CORS das conexões WS é tratado pelo CORSMiddleware no nível HTTP;
	// aqui aceitamos qualquer origem pois o servidor confia no middleware.
	CheckOrigin: func(*http.Request) bool { return true },
}

type server struct {
	manager *hub.RoomManager
}

func main() {
	port := envOr("PORT", "8080")
	allowedOrigin := envOr("ALLOWED_ORIGIN", "*")
	maxSnap := envInt("MAX_SNAPSHOT_EVENTS", 10000)
	roomTTLMin := envInt("ROOM_TTL_MINUTES", 120)

	mgr := hub.NewRoomManager(maxSnap, time.Duration(roomTTLMin)*time.Minute)
	s := &server{manager: mgr}

	// Go 1.22: ServeMux suporta método + parâmetros de rota nativamente.
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/rooms", s.createRoom)
	mux.HandleFunc("GET /api/rooms/{roomCode}", s.getRoom)
	mux.HandleFunc("GET /ws/host", s.hostWS)
	mux.HandleFunc("GET /sse/view", s.viewerSSE)

	handler := auth.CORSMiddleware(allowedOrigin)(mux)

	addr := ":" + port
	log.Printf("nexus listening on %s (ALLOWED_ORIGIN=%s, MAX_SNAPSHOT=%d, TTL=%dmin)",
		addr, allowedOrigin, maxSnap, roomTTLMin)
	if err := http.ListenAndServe(addr, handler); err != nil {
		log.Fatalf("server: %v", err)
	}
}

// ── Handlers ──────────────────────────────────────────────────────────────────

// POST /api/rooms → cria sala, retorna { roomCode, hostSecret }
func (s *server) createRoom(w http.ResponseWriter, r *http.Request) {
	room, err := s.manager.CreateRoom()
	if err != nil {
		http.Error(w, "erro ao criar sala", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{
		"roomCode":   room.RoomCode,
		"hostSecret": room.HostSecret,
	})
}

// GET /api/rooms/{roomCode} → info pública da sala
func (s *server) getRoom(w http.ResponseWriter, r *http.Request) {
	roomCode := r.PathValue("roomCode")
	room := s.manager.GetRoom(roomCode)
	if room == nil {
		http.Error(w, "sala não encontrada", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"roomCode":    room.RoomCode,
		"viewerCount": room.ViewerCount(),
	})
}

// GET /ws/host?secret=X&slot=primary|mirror → WebSocket bidirecional do host
func (s *server) hostWS(w http.ResponseWriter, r *http.Request) {
	secret := r.URL.Query().Get("secret")
	slot := r.URL.Query().Get("slot")

	if secret == "" {
		http.Error(w, "parâmetro 'secret' obrigatório", http.StatusBadRequest)
		return
	}
	if slot != "primary" && slot != "mirror" {
		http.Error(w, "slot deve ser 'primary' ou 'mirror'", http.StatusBadRequest)
		return
	}

	room := s.manager.GetRoomBySecret(secret)
	if room == nil {
		http.Error(w, "sala não encontrada", http.StatusNotFound)
		return
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	h := hub.NewHostConn(conn, slot, room)
	if err := room.RegisterHost(h); err != nil {
		// Situação anômala (ex.: sala foi encerrada).
		conn.WriteMessage(websocket.CloseMessage,
			websocket.FormatCloseMessage(websocket.CloseInternalServerErr, err.Error()))
		conn.Close()
		return
	}

	go h.WriteLoop()
	h.ReadLoop() // bloqueia até desconexão; limpeza via defer interno
}

// GET /sse/view?room=ROOMCODE → SSE stream para espectadores
func (s *server) viewerSSE(w http.ResponseWriter, r *http.Request) {
	roomCode := r.URL.Query().Get("room")
	if roomCode == "" {
		http.Error(w, "parâmetro 'room' obrigatório", http.StatusBadRequest)
		return
	}

	room := s.manager.GetRoom(roomCode)
	if room == nil {
		http.Error(w, "sala não encontrada", http.StatusNotFound)
		return
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming não suportado", http.StatusInternalServerError)
		return
	}

	// Headers SSE padrão; X-Accel-Buffering desativa buffer do Nginx/Caddy.
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	viewer := hub.NewViewer()
	if !room.RegisterViewer(viewer) {
		http.Error(w, "sala indisponível", http.StatusGone)
		return
	}
	defer room.UnregisterViewer(viewer)

	ctx := r.Context()
	for {
		select {
		case data, ok := <-viewer.Send:
			if !ok {
				// Canal fechado pelo hub (slow-client eviction ou shutdown da sala).
				return
			}
			fmt.Fprintf(w, "data: %s\n\n", data)
			flusher.Flush()

		case <-ctx.Done():
			// Cliente desconectou (EventSource fechou ou browser fechou).
			return
		}
	}
}

// ── Helpers de configuração ───────────────────────────────────────────────────

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}
