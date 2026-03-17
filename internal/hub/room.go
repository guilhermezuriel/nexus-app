package hub

import (
	"encoding/json"
	"fmt"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"nexus/internal/models"
)

// regHostMsg é a mensagem enviada ao Run() para registrar uma conexão de host.
// resp recebe nil em sucesso ou um erro descritivo (ex.: slot mirror ocupado).
type regHostMsg struct {
	conn *HostConn
	resp chan error
}

// Room gerencia todo o estado de uma sessão de whiteboard.
// Todo acesso mutável ao estado interno passa pelo goroutine Run().
type Room struct {
	RoomCode   string
	HostSecret string

	// Canais de controle para o goroutine Run().
	regViewer   chan *Viewer
	unregViewer chan *Viewer
	regHost     chan regHostMsg
	unregHost   chan *HostConn
	broadcast   chan []models.CanvasEvent

	// Snapshot protegido por snapMu.
	// Escrito pelo Run(), lido por handlers HTTP (late joiners).
	snapshot    []models.CanvasEvent
	snapMu      sync.RWMutex
	maxSnapSize int

	// Atômicos: seguros para leitura de qualquer goroutine.
	viewerCount  atomic.Int32
	lastActivity atomic.Int64 // Unix nanosegundos

	quit chan struct{}
	once sync.Once
}

// NewRoom cria uma Room e inicializa seus canais. Chame go room.Run() em seguida.
func NewRoom(roomCode, hostSecret string, maxSnapSize int) *Room {
	r := &Room{
		RoomCode:    roomCode,
		HostSecret:  hostSecret,
		maxSnapSize: maxSnapSize,
		// Buffers generosos para não bloquear os remetentes sob carga momentânea.
		regViewer:   make(chan *Viewer, 32),
		unregViewer: make(chan *Viewer, 32),
		regHost:     make(chan regHostMsg, 4),
		unregHost:   make(chan *HostConn, 4),
		broadcast:   make(chan []models.CanvasEvent, 512),
		quit:        make(chan struct{}),
	}
	r.lastActivity.Store(time.Now().UnixNano())
	return r
}

// Run é o event loop da sala. Deve ser iniciado em um goroutine dedicado.
// Todo o estado mutável da sala (primary, mirror, viewers) vive aqui.
func (r *Room) Run() {
	var primary, mirror *HostConn
	viewers := make(map[*Viewer]struct{})

	touch := func() {
		r.lastActivity.Store(time.Now().UnixNano())
	}

	// sendToMirror envia data ao mirror; descarta o mirror se o canal estiver cheio.
	sendToMirror := func(data []byte) {
		if mirror == nil {
			return
		}
		select {
		case mirror.Send <- data:
		default:
			log.Printf("room %s: mirror send buffer full, disconnecting", r.RoomCode)
			mirror.Close()
			mirror = nil
		}
	}

	// sendToViewers distribui data a todos os viewers; descarta lentos.
	sendToViewers := func(data []byte) {
		for v := range viewers {
			select {
			case v.Send <- data:
			default:
				// Viewer lento: remove e fecha canal sem bloquear o loop.
				delete(viewers, v)
				close(v.Send)
				r.viewerCount.Add(-1)
			}
		}
	}

	// broadcastViewerCount envia metadado de contagem para todos os clientes.
	broadcastViewerCount := func() {
		type vcMsg struct {
			Type  string `json:"type"`
			Count int    `json:"count"`
		}
		data, _ := json.Marshal(vcMsg{"viewer_count", int(r.viewerCount.Load())})
		sendToMirror(data)
		sendToViewers(data)
	}

	defer func() {
		// Encerra todos os clientes conectados ao sair do loop.
		for v := range viewers {
			close(v.Send)
		}
		if primary != nil {
			primary.Close()
		}
		if mirror != nil {
			mirror.Close()
		}
	}()

	for {
		select {

		// ── Registro de viewer (late joiner) ──────────────────────────────────
		case v := <-r.regViewer:
			// Enfileira o snapshot antes de adicionar ao mapa para garantir que
			// eventos subsequentes cheguem depois do snapshot.
			r.snapMu.RLock()
			snap := make([]models.CanvasEvent, len(r.snapshot))
			copy(snap, r.snapshot)
			r.snapMu.RUnlock()

			snapData, err := json.Marshal(models.SnapshotEvent{
				Type:   models.EvSnapshot,
				Events: snap,
			})
			if err != nil {
				close(v.Send)
				continue
			}
			select {
			case v.Send <- snapData:
				viewers[v] = struct{}{}
				r.viewerCount.Add(1)
				touch()
				broadcastViewerCount()
			default:
				// Viewer incapaz de receber nem o snapshot — descarta.
				close(v.Send)
			}

		// ── Remoção de viewer ─────────────────────────────────────────────────
		case v := <-r.unregViewer:
			if _, ok := viewers[v]; ok {
				delete(viewers, v)
				close(v.Send)
				r.viewerCount.Add(-1)
				broadcastViewerCount()
			}

		// ── Registro de host (primary ou mirror) ──────────────────────────────
		case msg := <-r.regHost:
			h := msg.conn
			switch h.Slot {
			case "primary":
				if primary != nil {
					// Expulsa a conexão anterior (reconexão após queda de Wi-Fi).
					log.Printf("room %s: evicting old primary for reconnect", r.RoomCode)
					primary.Close()
				}
				primary = h
				msg.resp <- nil
				touch()

			case "mirror":
				if mirror != nil {
					log.Printf("room %s: evicting old mirror for reconnect", r.RoomCode)
					mirror.Close()
				}
				mirror = h
				msg.resp <- nil
				touch()

			default:
				msg.resp <- fmt.Errorf("slot desconhecido: %s", h.Slot)
			}

		// ── Remoção de host ───────────────────────────────────────────────────
		case h := <-r.unregHost:
			switch h.Slot {
			case "primary":
				// Só limpa se ainda for a mesma instância (evita apagar reconexão).
				if primary == h {
					primary = nil
				}
			case "mirror":
				if mirror == h {
					mirror = nil
				}
			}

		// ── Broadcast de eventos ──────────────────────────────────────────────
		case evs := <-r.broadcast:
			// Atualiza snapshot em lote com uma única lock.
			r.snapMu.Lock()
			for _, ev := range evs {
				switch ev.Type {
				case models.EvClear:
					// Reseta snapshot; late joiners começarão com canvas limpo.
					r.snapshot = r.snapshot[:0]
				case models.EvSnapshot, models.EvPing, models.EvPong:
					// Metadados não fazem parte do snapshot de canvas.
				default:
					if len(r.snapshot) < r.maxSnapSize {
						r.snapshot = append(r.snapshot, ev)
					}
				}
			}
			r.snapMu.Unlock()

			// Serializa e distribui cada evento individualmente.
			for _, ev := range evs {
				data, err := json.Marshal(ev)
				if err != nil {
					log.Printf("room %s: marshal error for %s: %v", r.RoomCode, ev.Type, err)
					continue
				}
				sendToMirror(data)
				sendToViewers(data)
			}
			touch()

		// ── Encerramento da sala ──────────────────────────────────────────────
		case <-r.quit:
			return
		}
	}
}

// ── API pública (thread-safe) ─────────────────────────────────────────────────

// RegisterViewer enfileira um viewer para registro.
// Retorna false se a sala já foi encerrada.
func (r *Room) RegisterViewer(v *Viewer) bool {
	select {
	case r.regViewer <- v:
		return true
	case <-r.quit:
		return false
	}
}

// UnregisterViewer solicita a remoção de um viewer. Idempotente.
func (r *Room) UnregisterViewer(v *Viewer) {
	select {
	case r.unregViewer <- v:
	case <-r.quit:
	}
}

// RegisterHost registra uma conexão de host.
// Para o slot mirror, retorna erro se o slot já estiver ocupado.
// Para o slot primary, expulsa a conexão anterior (reconexão).
func (r *Room) RegisterHost(h *HostConn) error {
	resp := make(chan error, 1)
	select {
	case r.regHost <- regHostMsg{conn: h, resp: resp}:
		return <-resp
	case <-r.quit:
		return fmt.Errorf("sala encerrada")
	}
}

// UnregisterHost solicita a remoção de uma conexão de host. Idempotente.
func (r *Room) UnregisterHost(h *HostConn) {
	select {
	case r.unregHost <- h:
	case <-r.quit:
	}
}

// Broadcast enfileira um lote de eventos para distribuição.
func (r *Room) Broadcast(evs []models.CanvasEvent) {
	select {
	case r.broadcast <- evs:
	case <-r.quit:
	}
}

// Stop encerra a sala de forma idempotente.
func (r *Room) Stop() {
	r.once.Do(func() { close(r.quit) })
}

// ViewerCount retorna o número atual de viewers conectados.
func (r *Room) ViewerCount() int {
	return int(r.viewerCount.Load())
}

// IsExpired reporta se a sala ficou inativa por mais que ttl.
func (r *Room) IsExpired(ttl time.Duration) bool {
	last := time.Unix(0, r.lastActivity.Load())
	return time.Since(last) > ttl
}

// GetSnapshot retorna uma cópia do snapshot atual (thread-safe).
func (r *Room) GetSnapshot() []models.CanvasEvent {
	r.snapMu.RLock()
	defer r.snapMu.RUnlock()
	snap := make([]models.CanvasEvent, len(r.snapshot))
	copy(snap, r.snapshot)
	return snap
}

