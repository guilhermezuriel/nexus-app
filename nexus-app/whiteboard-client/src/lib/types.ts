export type EventType =
  | 'stroke_begin'
  | 'stroke_point'
  | 'stroke_end'
  | 'add_arrow'
  | 'add_circle'
  | 'add_rect'
  | 'add_text'
  | 'move_object'
  | 'resize_object'
  | 'delete_object'
  | 'add_image'
  | 'erase'
  | 'clear'
  | 'undo'
  | 'redo'
  | 'snapshot'
  | 'ping'
  | 'pong'

export type FillStyle = 'solid' | 'hachure' | 'cross-hatch' | 'zigzag'
export type StrokeStyle = 'solid' | 'dashed' | 'dotted'
export type ArrowheadType = 'none' | 'arrow' | 'triangle' | 'dot' | 'bar' | 'diamond'

export interface CanvasEvent {
  type: EventType
  strokeId?: string
  objectId?: string
  x?: number
  y?: number
  x2?: number
  y2?: number
  pressure?: number      // 0.0–1.0, vinda da caneta
  color?: string         // cor do traço/contorno
  size?: number
  data?: string          // base64 para imagens
  text?: string          // conteúdo textual para add_text
  ts: number

  // Campos de estilo (inspirados no Excalidraw)
  backgroundColor?: string          // cor de preenchimento para formas
  fillStyle?: FillStyle             // tipo de preenchimento
  strokeStyle?: StrokeStyle         // tipo de traço
  roughness?: number                // 0..2 — nível de irregularidade sketchy
  opacity?: number                  // 0–100
  startArrowhead?: ArrowheadType
  endArrowhead?: ArrowheadType
  fontFamily?: string
  fontSize?: number
  imageWidth?: number
  imageHeight?: number
  seed?: number                     // semente para reproduzir rough effects
}

export interface StyleOptions {
  fillColor: string
  fillStyle: FillStyle
  strokeStyle: StrokeStyle
  roughness: number
  opacity: number
  startArrowhead: ArrowheadType
  endArrowhead: ArrowheadType
}

export interface BatchEvent {
  batch: CanvasEvent[]
}

export interface SnapshotEvent {
  type: 'snapshot'
  events: CanvasEvent[]
}

export type WsStatus = 'connecting' | 'open' | 'closed'

export type Tool = 'pen' | 'eraser' | 'arrow' | 'circle' | 'rect' | 'text' | 'navigate' | 'image'
