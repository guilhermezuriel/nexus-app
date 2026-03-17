package hub

// viewerSendBuffer é o tamanho máximo da fila de eventos pendentes de um viewer.
// Se o canal encher, o viewer é desconectado silenciosamente (slow-client handling).
const viewerSendBuffer = 256

// Viewer representa um espectador conectado via SSE.
// O handler HTTP é o único a escrever na ResponseWriter; o hub apenas enfileira dados.
type Viewer struct {
	Send chan []byte
}

// NewViewer cria um Viewer com canal de envio pré-alocado.
func NewViewer() *Viewer {
	return &Viewer{
		Send: make(chan []byte, viewerSendBuffer),
	}
}
