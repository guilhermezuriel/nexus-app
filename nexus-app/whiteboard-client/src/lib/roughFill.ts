import rough from 'roughjs'
import Konva from 'konva'

// Extra padding para evitar que a roughness ultrapasse as bordas do canvas offscreen
const PAD = 16

function toDash(style?: string): number[] | undefined {
  if (style === 'dashed') return [10, 6]
  if (style === 'dotted') return [2, 6]
  return undefined
}

export interface RoughOpts {
  fillStyle: 'hachure' | 'cross-hatch' | 'zigzag'
  fillColor: string
  strokeColor: string
  strokeWidth: number
  roughness: number
  seed: number
  opacity: number
  strokeStyle?: string
}

/**
 * Renderiza um retângulo rough em canvas offscreen e retorna um Konva.Image.
 * O seed garante que a mesma forma seja reproduzida identicamente em host e viewers.
 */
export function createRoughRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts: RoughOpts,
): Konva.Image {
  const rx = Math.min(x1, x2)
  const ry = Math.min(y1, y2)
  const w = Math.abs(x2 - x1)
  const h = Math.abs(y2 - y1)

  const canvas = document.createElement('canvas')
  canvas.width = w + PAD * 2
  canvas.height = h + PAD * 2

  const rc = rough.canvas(canvas)
  rc.rectangle(PAD, PAD, w, h, {
    roughness: opts.roughness,
    fill: opts.fillColor,
    fillStyle: opts.fillStyle,
    seed: opts.seed,
    stroke: opts.strokeColor,
    strokeWidth: opts.strokeWidth,
    strokeLineDash: toDash(opts.strokeStyle),
  })

  return new Konva.Image({
    image: canvas,
    x: rx - PAD,
    y: ry - PAD,
    opacity: opts.opacity / 100,
  })
}

/**
 * Renderiza uma elipse rough em canvas offscreen e retorna um Konva.Image.
 */
export function createRoughEllipse(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts: RoughOpts,
): Konva.Image {
  const w = Math.abs(x2 - x1)
  const h = Math.abs(y2 - y1)
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2

  const canvas = document.createElement('canvas')
  canvas.width = w + PAD * 2
  canvas.height = h + PAD * 2

  const rc = rough.canvas(canvas)
  rc.ellipse(PAD + w / 2, PAD + h / 2, w, h, {
    roughness: opts.roughness,
    fill: opts.fillColor,
    fillStyle: opts.fillStyle,
    seed: opts.seed,
    stroke: opts.strokeColor,
    strokeWidth: opts.strokeWidth,
    strokeLineDash: toDash(opts.strokeStyle),
  })

  return new Konva.Image({
    image: canvas,
    x: cx - w / 2 - PAD,
    y: cy - h / 2 - PAD,
    opacity: opts.opacity / 100,
  })
}
