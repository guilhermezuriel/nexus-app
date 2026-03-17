# Nexus — Whiteboard Colaborativo

Frontend React do whiteboard em tempo real. Conecta dois slots ao servidor Go via WebSocket:
- **Tablet (host/primary)** — desenha no canvas com caneta ou mouse
- **Mirror** — exibe em tempo real o que o tablet está desenhando

---

## Instalação

```bash
cd whiteboard-client
npm install
```

## Como rodar

```bash
npm run dev
```

O Vite sobe em `http://localhost:5173` e faz proxy transparente para o servidor Go em `localhost:8080`.

> O servidor Go deve estar rodando antes de abrir o navegador.

---

## Fluxo de teste

1. **Abrir o tablet** → `http://localhost:5173`
   - A página cria uma sala automaticamente via `POST /api/rooms`
   - Exibe o **roomCode** na tela e o badge **🟢 Conectado**

2. **Abrir o mirror** → `http://localhost:5173/mirror` (outra aba ou outro dispositivo)
   - Lê `hostSecret` do `localStorage` (se mesmo navegador) ou do parâmetro `?secret=`
   - Conecta com `slot=mirror` e exibe **🟢 Conectado**

3. **Desenhar no tablet** → os traços aparecem no mirror em tempo real

4. **Fechar aba do tablet** → mirror exibe **🔴 Desconectado** e tenta reconectar a cada 2s

5. **Reabrir o tablet** → mirror volta a **🟢 Conectado** e continua recebendo

### Compartilhar o mirror com outro dispositivo

Passe o `hostSecret` pela URL:

```
http://SEU_IP:5173/mirror?secret=SEU_HOST_SECRET&room=ROOM_CODE
```

---

## Variáveis de ambiente

| Variável | Padrão | Descrição |
|---|---|---|
| `VITE_GO_SERVER_URL` | `http://localhost:8080` | URL base do servidor Go (usado no proxy do Vite) |

Para usar um servidor remoto, edite o proxy em [vite.config.ts](vite.config.ts).

---

## Estrutura de arquivos

```
src/
├── App.tsx                      # Roteamento: / → HostPage, /mirror → MirrorPage
├── main.tsx                     # Entrypoint React
├── index.css                    # Tailwind + reset
├── pages/
│   ├── HostPage.tsx             # Tablet: desenha e envia eventos via WS
│   └── MirrorPage.tsx           # Mirror: recebe e renderiza eventos
├── hooks/
│   ├── useHostWebSocket.ts      # Cria sala + WS slot=primary
│   └── useMirrorWebSocket.ts    # WS slot=mirror + reconexão automática
├── components/
│   ├── Canvas.tsx               # Konva Stage + Layer responsivo
│   ├── Toolbar.tsx              # Ferramenta, cor, espessura, limpar
│   └── ConnectionBadge.tsx      # Badge de status 🟢/🟡/🔴
└── lib/
    ├── types.ts                 # Tipos TypeScript (espelham o modelo Go)
    ├── strokeBuffer.ts          # Batching via requestAnimationFrame
    └── canvasRenderer.ts        # Aplica CanvasEvent[] no Konva layer
```

---

## Stack

- **React 18** + **Vite** + **TypeScript**
- **Konva.js** / **react-konva** — canvas 2D
- **Tailwind CSS v3** — estilos
- **react-router-dom v6** — roteamento SPA
