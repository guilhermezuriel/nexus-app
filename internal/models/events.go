package models

// EventType identifica o tipo de cada evento do canvas.
type EventType string

const (
	EvStrokeBegin  EventType = "stroke_begin"
	EvStrokePoint  EventType = "stroke_point"
	EvStrokeEnd    EventType = "stroke_end"
	EvAddImage     EventType = "add_image"
	EvAddArrow     EventType = "add_arrow"
	EvAddCircle    EventType = "add_circle"
	EvAddRect      EventType = "add_rect"
	EvAddText      EventType = "add_text"
	EvMoveObject   EventType = "move_object"
	EvDeleteObject EventType = "delete_object"
	EvErase        EventType = "erase"
	EvClear        EventType = "clear"
	EvUndo         EventType = "undo"
	EvRedo         EventType = "redo"
	EvSnapshot     EventType = "snapshot"
	EvPing         EventType = "ping"
	EvPong         EventType = "pong"
)

// CanvasEvent representa um único evento de canvas.
// Campos omitempty evitam poluição no payload para tipos que não os utilizam.
type CanvasEvent struct {
	Type      EventType `json:"type"`
	StrokeID  string    `json:"strokeId,omitempty"`
	ObjectID  string    `json:"objectId,omitempty"`
	X         float32   `json:"x,omitempty"`
	Y         float32   `json:"y,omitempty"`
	X2        float32   `json:"x2,omitempty"` // ponto final de setas
	Y2        float32   `json:"y2,omitempty"`
	Pressure  float32   `json:"pressure,omitempty"`
	Color     string    `json:"color,omitempty"`
	Size      float32   `json:"size,omitempty"`
	Data      string    `json:"data,omitempty"` // base64 para imagens
	Text      string    `json:"text,omitempty"` // conteúdo textual para add_text
	Timestamp int64     `json:"ts"`

	// Campos de estilo (inspirados no Excalidraw)
	BackgroundColor string  `json:"backgroundColor,omitempty"`
	FillStyle       string  `json:"fillStyle,omitempty"`
	StrokeStyle     string  `json:"strokeStyle,omitempty"`
	Roughness       float32 `json:"roughness,omitempty"`
	Opacity         float32 `json:"opacity,omitempty"` // 0–100
	StartArrowhead  string  `json:"startArrowhead,omitempty"`
	EndArrowhead    string  `json:"endArrowhead,omitempty"`
	FontFamily      string  `json:"fontFamily,omitempty"`
	FontSize        float32 `json:"fontSize,omitempty"`
	ImageWidth      float32 `json:"imageWidth,omitempty"`
	ImageHeight     float32 `json:"imageHeight,omitempty"`
	Seed            int64   `json:"seed,omitempty"`
}

// BatchEvent é o envelope enviado pelo host primário a cada frame (16 ms).
type BatchEvent struct {
	Batch []CanvasEvent `json:"batch"`
}

// SnapshotEvent é enviado a late joiners com todos os eventos desde o último EvClear.
type SnapshotEvent struct {
	Type   EventType     `json:"type"` // sempre EvSnapshot
	Events []CanvasEvent `json:"events"`
}
