package hub

import (
	"log"
	"sync"
	"time"

	"github.com/google/uuid"
)

// RoomManager gerencia o ciclo de vida de todas as salas ativas.
// Thread-safe: usa RWMutex para leituras concorrentes e escrita exclusiva.
type RoomManager struct {
	mu          sync.RWMutex
	rooms       map[string]*Room  // roomCode → Room
	secretIndex map[string]string // hostSecret → roomCode

	maxSnapSize int
	roomTTL     time.Duration
}

// NewRoomManager cria um RoomManager e inicia o goroutine de limpeza de salas expiradas.
func NewRoomManager(maxSnapSize int, roomTTL time.Duration) *RoomManager {
	m := &RoomManager{
		rooms:       make(map[string]*Room),
		secretIndex: make(map[string]string),
		maxSnapSize: maxSnapSize,
		roomTTL:     roomTTL,
	}
	go m.cleanupLoop()
	return m
}

// CreateRoom cria uma nova sala com roomCode e hostSecret únicos.
// Inicia o goroutine Run() da sala automaticamente.
func (m *RoomManager) CreateRoom() (*Room, error) {
	hostSecret := uuid.NewString()

	m.mu.Lock()
	defer m.mu.Unlock()

	roomCode := m.newRoomCode()
	room := NewRoom(roomCode, hostSecret, m.maxSnapSize)
	go room.Run()

	m.rooms[roomCode] = room
	m.secretIndex[hostSecret] = roomCode

	log.Printf("room created: %s", roomCode)
	return room, nil
}

// GetRoom retorna a sala pelo roomCode público, ou nil se não existir.
func (m *RoomManager) GetRoom(roomCode string) *Room {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.rooms[roomCode]
}

// GetRoomBySecret retorna a sala pelo hostSecret privado, ou nil se não existir.
func (m *RoomManager) GetRoomBySecret(secret string) *Room {
	m.mu.RLock()
	defer m.mu.RUnlock()
	roomCode, ok := m.secretIndex[secret]
	if !ok {
		return nil
	}
	return m.rooms[roomCode]
}

// DeleteRoom encerra e remove a sala com o roomCode fornecido.
func (m *RoomManager) DeleteRoom(roomCode string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.deleteRoomLocked(roomCode)
}

// deleteRoomLocked encerra e remove a sala. Deve ser chamado com m.mu travado para escrita.
func (m *RoomManager) deleteRoomLocked(roomCode string) {
	room, ok := m.rooms[roomCode]
	if !ok {
		return
	}
	room.Stop()
	delete(m.rooms, roomCode)
	delete(m.secretIndex, room.HostSecret)
	log.Printf("room removed: %s", roomCode)
}

// newRoomCode gera um código de sala único de 8 caracteres hexadecimais.
// Deve ser chamado com m.mu travado para escrita.
func (m *RoomManager) newRoomCode() string {
	for {
		code := uuid.NewString()[:8]
		if _, exists := m.rooms[code]; !exists {
			return code
		}
		// Colisão extremamente improvável, mas tratada corretamente.
	}
}

// cleanupLoop verifica periodicamente salas expiradas e as remove.
func (m *RoomManager) cleanupLoop() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		m.mu.Lock()
		for code, room := range m.rooms {
			if room.IsExpired(m.roomTTL) {
				log.Printf("room %s expired (TTL=%s), removing", code, m.roomTTL)
				m.deleteRoomLocked(code)
			}
		}
		m.mu.Unlock()
	}
}
