# Rodando os testes do nexus

## Pré-requisitos

- Go 1.22+
- Dependências já resolvidas (`go mod tidy`)

---

## Execução rápida (sem testes lentos de heartbeat)

```bash
go test ./internal/hub/ -v -short -run Integration
```

Executa todos os 15 cenários de integração em menos de 2 s, pulando os testes de heartbeat (que exigem 30–40 s de espera).

---

## Execução completa (inclui heartbeat)

```bash
go test ./internal/hub/ -v -timeout 90s
```

Inclui `TestIntegrationHeartbeatPingReceived` (~32 s) e `TestIntegrationHeartbeatConnectionClosed` (~45 s).

---

## Executar um teste específico

```bash
go test ./internal/hub/ -v -run TestIntegrationStrokeBatch
```

---

## Testes disponíveis

| Teste | Cenário | Tempo |
|---|---|---|
| `TestIntegrationCreateRoom` | POST /api/rooms retorna 200 com campos não-vazios | rápido |
| `TestIntegrationCreateRoomUnique` | Duas criações geram roomCodes distintos | rápido |
| `TestIntegrationGetRoomExists` | GET /api/rooms/{code} retorna 200 após criação | rápido |
| `TestIntegrationGetRoomNotFound` | GET /api/rooms/inexistente retorna 404 | rápido |
| `TestIntegrationHostWSPrimaryConnect` | Primary conecta com secret válido | rápido |
| `TestIntegrationHostWSInvalidSecret` | Secret inválido retorna 404 | rápido |
| `TestIntegrationHostWSMissingSlot` | Ausência de slot retorna 400 | rápido |
| `TestIntegrationHostWSPrimaryEviction` | Segunda conexão primary expulsa a primeira | rápido |
| `TestIntegrationHostWSMirrorConnect` | Mirror conecta com sucesso | rápido |
| `TestIntegrationHostWSMirrorConflict` | Segunda conexão mirror retorna 409 | rápido |
| `TestIntegrationMirrorReceivesEvents` | Mirror recebe eventos do primary em tempo real | rápido |
| `TestIntegrationStrokeBatch` | Stroke completo (begin→points→end) chega na ordem com campos preservados | rápido |
| `TestIntegrationAddArrow` | add_arrow chega ao mirror e entra no snapshot | rápido |
| `TestIntegrationSnapshotLateJoiner` | Late joiner recebe snapshot + eventos ao vivo | rápido |
| `TestIntegrationSnapshotAfterClear` | EvClear esvazia snapshot para late joiners | rápido |
| `TestIntegrationViewerSSEContentType` | SSE responde com Content-Type: text/event-stream | rápido |
| `TestIntegrationViewerSSEReceivesEvents` | Viewer SSE recebe eventos ao vivo | rápido |
| `TestIntegrationViewerCount` | viewerCount incrementa/decrementa via GET /api/rooms/{code} | rápido |
| `TestIntegrationHeartbeatPingReceived` | Servidor envia ping após 30 s de inatividade | ~32 s |
| `TestIntegrationHeartbeatConnectionClosed` | Servidor fecha conexão quando pong não chega em 10 s | ~45 s |

---

## Detalhes de implementação dos testes

Os testes vivem em `internal/hub/integration_test.go` (package `hub_test`).

Cada teste sobe seu próprio `httptest.NewServer` com handlers equivalentes aos de
`cmd/server/main.go` — sem mocks, sem stubs, testando o comportamento real do hub.

### Helpers reutilizáveis

| Helper | Descrição |
|---|---|
| `createRoom(t, srv)` | POST /api/rooms → `roomResp{RoomCode, HostSecret}` |
| `connectHost(t, srv, secret, slot)` | Abre `*websocket.Conn` para /ws/host |
| `tryConnectHost(t, srv, secret, slot)` | Tenta conectar e retorna `(conn, httpStatus)` |
| `connectSSE(t, srv, roomCode)` | Abre SSE e retorna `*sseConn` com canal de strings |
| `sseConn.recv(t, timeout)` | Lê próximo payload SSE com timeout |
| `sseConn.recvEventOfType(t, type, timeout)` | Lê frames até encontrar o tipo esperado (ignora viewer_count etc.) |
| `recvWS(t, conn, timeout)` | Lê próximo frame WebSocket com deadline |
| `sendBatch(t, conn, events...)` | Serializa e envia BatchEvent pelo WebSocket |
| `pollViewerCount(t, srv, code, n, timeout)` | Polling de GET /api/rooms/{code} até viewerCount == n |

### Por que `time.Sleep(50ms)` nos testes de snapshot?

O `room.Run()` processa eventos de forma assíncrona via canal. Após `sendBatch`,
o evento ainda está em trânsito no canal `broadcast` e não necessariamente já foi
aplicado ao snapshot quando o late joiner conecta. O `sleep` de 50 ms dá tempo
ao goroutine `Run()` de processar o batch antes da conexão do viewer.
Em produção real, o late joiner teria mais de 50 ms de latência natural.
