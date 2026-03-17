package hub

import (
	"encoding/json"
	"log"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"nexus/internal/models"
)

const (
	// pingInterval é o intervalo entre pings enviados pelo servidor.
	pingInterval = 30 * time.Second
	// pongWait é o tempo máximo para receber o pong após um ping.
	pongWait = 10 * time.Second
	// writeWait é o deadline para uma escrita no WebSocket.
	writeWait = 10 * time.Second
	// readDeadline é o tempo total sem receber nenhuma mensagem antes de fechar.
	// Garante que a conexão fecha ≈ 10 s após um ping sem resposta.
	readDeadline = pingInterval + pongWait
)

// HostConn representa uma conexão WebSocket do host (slot "primary" ou "mirror").
type HostConn struct {
	conn      *websocket.Conn
	Slot      string // "primary" ou "mirror"
	room      *Room
	Send      chan []byte
	closeOnce sync.Once
}

// NewHostConn cria uma nova HostConn associada a uma Room.
func NewHostConn(conn *websocket.Conn, slot string, room *Room) *HostConn {
	return &HostConn{
		conn: conn,
		Slot: slot,
		room: room,
		Send: make(chan []byte, 256),
	}
}

// Close fecha a conexão WebSocket de forma idempotente.
// Pode ser chamado de qualquer goroutine.
func (h *HostConn) Close() {
	h.closeOnce.Do(func() { h.conn.Close() })
}

// ReadLoop lê mensagens do WebSocket e encaminha batches para a sala.
// Apenas o slot "primary" envia eventos; mensagens do "mirror" são descartadas.
// Bloqueia até a conexão ser fechada; realiza limpeza via defer.
func (h *HostConn) ReadLoop() {
	defer func() {
		h.Close()
		h.room.UnregisterHost(h)
	}()

	// Qualquer mensagem recebida (inclusive pong) reseta o deadline.
	h.conn.SetReadDeadline(time.Now().Add(readDeadline))
	h.conn.SetPongHandler(func(string) error {
		h.conn.SetReadDeadline(time.Now().Add(readDeadline))
		return nil
	})

	for {
		_, msg, err := h.conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err,
				websocket.CloseGoingAway,
				websocket.CloseNormalClosure,
				websocket.CloseNoStatusReceived) {
				log.Printf("host ws read error (slot=%s): %v", h.Slot, err)
			}
			return
		}
		// Reseta deadline após leitura bem-sucedida.
		h.conn.SetReadDeadline(time.Now().Add(readDeadline))

		if h.Slot != "primary" {
			continue // mirror não envia eventos de canvas
		}

		var batch models.BatchEvent
		if err := json.Unmarshal(msg, &batch); err != nil {
			log.Printf("primary sent invalid batch: %v", err)
			continue
		}
		if len(batch.Batch) > 0 {
			h.room.Broadcast(batch.Batch)
		}
	}
}

// WriteLoop drena o canal Send e envia as mensagens ao WebSocket.
// Também dispara pings periódicos para manter a conexão viva.
// Bloqueia até a conexão ser fechada ou o canal Send ser esgotado.
func (h *HostConn) WriteLoop() {
	ticker := time.NewTicker(pingInterval)
	defer func() {
		ticker.Stop()
		h.Close()
	}()

	for {
		select {
		case msg, ok := <-h.Send:
			h.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				// Canal fechado pelo hub — envia close frame limpo.
				h.conn.WriteMessage(websocket.CloseMessage,
					websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
				return
			}
			if err := h.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				if err != websocket.ErrCloseSent {
					log.Printf("host ws write error (slot=%s): %v", h.Slot, err)
				}
				return
			}

		case <-ticker.C:
			// Heartbeat: servidor envia ping a cada 30 s.
			// O ReadLoop espera pong em até 10 s (controlado pelo readDeadline).
			h.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := h.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				if err != websocket.ErrCloseSent {
					log.Printf("host ws ping error (slot=%s): %v", h.Slot, err)
				}
				return
			}
		}
	}
}
