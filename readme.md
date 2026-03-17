# Prompt para Claude.ai / Claude Code

Aqui está um prompt completo e detalhado para você colar em uma nova conversa ou no Claude Code na sua máquina:

---

```
Quero construir um aplicativo de whiteboard colaborativo em tempo real para apresentações ao vivo (aulas, palestras). Já discuti a arquitetura e as decisões estão tomadas. Preciso que você implemente tudo.

## Contexto e Decisões de Arquitetura

### Dois tipos de usuário:
1. **Host** — quem apresenta. Tem no máximo 2 conexões simultâneas:
   - `slot=primary` → tablet com caneta digitalizadora (envia eventos)
   - `slot=mirror` → browser espelho (só recebe, exibe em tempo real)
   - Autenticado via `hostSecret` (UUID v4, nunca exposto publicamente)

2. **Espectadores** — assistem via SSE (Server-Sent Events). Sem limite de conexões. Conectam via `roomCode` público. Recebem snapshot ao entrar (para ver o que já foi desenhado).

### Protocolo de rede:
- Host ↔ Servidor: **WebSocket bidirecional** (`gorilla/websocket`)
- Espectadores ← Servidor: **SSE unidirecional** (HTTP/2 friendly, reconexão automática)
- Frontend tablet envia eventos em **batches de 16ms** (1 por requestAnimationFrame)

### Stack definida:
- **Backend:** Go 1.22, `gorilla/websocket`, `google/uuid`
- **Frontend:** React + Vite + **Konva.js** (canvas com suporte a objetos, setas, imagens)
- **Auth:** Sem JWT — apenas hostSecret (UUID) para host, roomCode (UUID curto) para sala
- **Estado:** In-memory (sem Redis). Snapshot em RAM desde o último `clear`.
- **Deploy:** Single Go binary + Caddy como reverse proxy com TLS automático

---

## Estrutura de Arquivos Esperada

### Backend Go:
```
whiteboard-server/
├── cmd/server/main.go
├── internal/
│   ├── models/events.go       # structs de CanvasEvent, tipos, batch
│   ├── hub/room.go            # Room struct, goroutine Run(), snapshot
│   ├── hub/manager.go         # RoomManager, criação/destruição de salas
│   ├── hub/host_conn.go       # HostConn: leitura WS, slot primary/mirror
│   ├── hub/viewer.go          # Viewer: SSE writer, canal Send, slow-client handling
│   └── auth/middleware.go     # validação de hostSecret e roomCode
├── go.mod
└── go.sum
```

### Frontend React:
```
whiteboard-client/
├── src/
│   ├── main.tsx
│   ├── App.tsx                # roteamento: /host, /mirror, /view/:roomCode
│   ├── pages/
│   │   ├── HostPage.tsx       # tablet: Konva canvas + captura de caneta
│   │   ├── MirrorPage.tsx     # espelho do host, só recebe WS
│   │   └── ViewerPage.tsx     # espectador, recebe SSE
│   ├── components/
│   │   ├── Canvas.tsx         # Konva Stage + Layer, renderiza eventos
│   │   ├── Toolbar.tsx        # caneta, borracha, seta, imagem, cor, espessura
│   │   └── ConnectionStatus.tsx
│   ├── hooks/
│   │   ├── useHostWebSocket.ts   # WS do host, batching 16ms
│   │   ├── useMirrorWebSocket.ts # WS read-only do mirror
│   │   └── useViewerSSE.ts       # EventSource, reconexão, replay snapshot
│   └── lib/
│       ├── strokeBuffer.ts    # batching requestAnimationFrame
│       ├── canvasRenderer.ts  # aplica CanvasEvent[] no Konva stage
│       └── types.ts           # tipos TypeScript espelhando models Go
├── package.json
└── vite.config.ts
```

---

## Modelo de Dados Principal

```go
type EventType string

const (
    EvStrokeBegin   EventType = "stroke_begin"
    EvStrokePoint   EventType = "stroke_point"
    EvStrokeEnd     EventType = "stroke_end"
    EvAddImage      EventType = "add_image"
    EvAddArrow      EventType = "add_arrow"
    EvMoveObject    EventType = "move_object"
    EvDeleteObject  EventType = "delete_object"
    EvErase         EventType = "erase"
    EvClear         EventType = "clear"
    EvUndo          EventType = "undo"
    EvRedo          EventType = "redo"
    EvSnapshot      EventType = "snapshot"
    EvPing          EventType = "ping"
    EvPong          EventType = "pong"
)

type CanvasEvent struct {
    Type      EventType `json:"type"`
    StrokeID  string    `json:"strokeId,omitempty"`
    ObjectID  string    `json:"objectId,omitempty"`
    X         float32   `json:"x,omitempty"`
    Y         float32   `json:"y,omitempty"`
    X2        float32   `json:"x2,omitempty"` // para setas
    Y2        float32   `json:"y2,omitempty"`
    Pressure  float32   `json:"pressure,omitempty"`
    Color     string    `json:"color,omitempty"`
    Size      float32   `json:"size,omitempty"`
    Data      string    `json:"data,omitempty"` // base64 para imagens
    Timestamp int64     `json:"ts"`
}

type BatchEvent struct {
    Batch []CanvasEvent `json:"batch"`
}

// Snapshot enviado para late joiners
type SnapshotEvent struct {
    Type   EventType      `json:"type"` // sempre "snapshot"
    Events []CanvasEvent  `json:"events"`
}
```

---

## Comportamentos Críticos a Implementar

### Backend:

1. **Slot management do host:**
   - `primary`: se já existe conexão, expulsa a antiga (reconexão após queda de Wi-Fi)
   - `mirror`: se já existe, retorna HTTP 409 Conflict
   - Ao desconectar `primary`, o mirror continua conectado mas para de receber novos eventos

2. **Snapshot para late joiners:**
   - Ao conectar via SSE, servidor envia imediatamente todos os eventos desde o último `EvClear`
   - Evento `EvClear` reseta o snapshot em memória
   - Snapshot é thread-safe (sync.RWMutex)

3. **Slow client handling:**
   - Canal `Send` do viewer tem buffer de 256 eventos
   - Se canal cheio: desconecta o viewer silenciosamente (não bloqueia o hub)

4. **Heartbeat WebSocket:**
   - Servidor envia `ping` a cada 30s para conexões do host
   - Se não receber `pong` em 10s, fecha a conexão

5. **CORS:**
   - Em desenvolvimento: aceita qualquer origin
   - Header `Access-Control-Allow-Origin` configurável via env var `ALLOWED_ORIGIN`

6. **Endpoints HTTP:**
   ```
   POST /api/rooms              → cria sala, retorna { roomCode, hostSecret }
   GET  /api/rooms/:roomCode    → info pública da sala (existe? quantos viewers?)
   WS   /ws/host?secret=X&slot=primary|mirror
   GET  /sse/view?room=ROOMCODE → SSE stream para espectadores
   ```

### Frontend:

1. **Captura de caneta no tablet:**
   - Usar `PointerEvent` (não MouseEvent) para capturar `pressure` e `pointerType`
   - Se `pointerType === "pen"`, usa pressão real. Se "mouse" ou "touch", pressure = 0.5
   - `touch-action: none` no canvas para evitar scroll acidental

2. **Batching de eventos:**
   - Usar `requestAnimationFrame` para agrupar pontos de um mesmo stroke
   - Enviar `{ batch: [...] }` ao invés de eventos individuais

3. **Renderização de snapshot:**
   - Ao receber evento `snapshot`, fazer replay de todos os eventos em sequência
   - Replay deve ser instantâneo (sem delay artificial)

4. **Toolbar mínima:**
   - Caneta (com slider de espessura 1–20px)
   - Borracha
   - Seta (clica e arrasta para definir início/fim)
   - Imagem (upload → converte para base64 → CanvasEvent com Data)
   - Seletor de cor (paleta com 8 cores + custom)
   - Botão Limpar (envia EvClear)
   - Undo/Redo (local first, depois sincroniza)

5. **ViewerPage:**
   - Usar `EventSource` nativo do browser
   - Reconexão automática (nativa do EventSource)
   - Exibir contador de espectadores (recebido via SSE como evento de metadado)
   - Canvas read-only (sem eventos de pointer)

---

## Configuração e Deploy

### Variáveis de ambiente do servidor:
```
PORT=8080
ALLOWED_ORIGIN=http://localhost:5173
MAX_SNAPSHOT_EVENTS=10000   # limita memória por sala
ROOM_TTL_MINUTES=120        # destrói sala inativa após 2h
```

### Caddy (produção):
```caddyfile
whiteboard.seudominio.com {
    reverse_proxy localhost:8080
}
```

Go compila para binário único: `go build -o whiteboard ./cmd/server`

---

## O que quero que você faça:

Implemente **todos os arquivos** listados na estrutura acima, completos e funcionais. Comece pelo backend Go (todos os arquivos de uma vez), depois o frontend React. O código deve ser production-ready: sem TODOs, com tratamento de erros, comentários nos pontos não-óbvios. Use o modelo de dados e os comportamentos descritos acima como especificação.
```

---

Esse prompt tem tudo que discutimos: arquitetura de rede, decisões tomadas, estrutura de arquivos, modelo de dados completo, e os comportamentos críticos especificados com precisão suficiente para o Claude implementar sem ambiguidade. Cole em uma sessão nova (preferencialmente no **Claude Code** na sua máquina, onde ele pode criar os arquivos diretamente e rodar `go build` para validar).