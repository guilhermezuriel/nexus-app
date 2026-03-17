import Konva from 'konva'
import type { ArrowheadType } from './types'

function toDash(style?: string): number[] | undefined {
  if (style === 'dashed') return [10, 6]
  if (style === 'dotted') return [2, 6]
  return undefined
}

/**
 * Cria a ponta da seta como um Konva.Shape posicionado em (tipX, tipY),
 * apontando na direção que vem de (fromX, fromY).
 */
function makeHead(
  tipX: number,
  tipY: number,
  fromX: number,
  fromY: number,
  type: ArrowheadType,
  color: string,
  size: number,
  canvasBg: string,
): Konva.Shape | null {
  if (!type || type === 'none') return null

  const angle = Math.atan2(tipY - fromY, tipX - fromX)
  const s = Math.max(10, size * 3)

  switch (type) {
    case 'arrow': {
      // Triângulo sólido preenchido
      const p2 = [tipX - s * Math.cos(angle - Math.PI / 6), tipY - s * Math.sin(angle - Math.PI / 6)]
      const p3 = [tipX - s * Math.cos(angle + Math.PI / 6), tipY - s * Math.sin(angle + Math.PI / 6)]
      return new Konva.Line({
        points: [tipX, tipY, ...p2, ...p3],
        closed: true,
        fill: color,
        stroke: color,
        strokeWidth: 1,
        listening: false,
      })
    }

    case 'triangle': {
      // Triângulo outline preenchido com a cor de fundo do canvas
      const p2 = [tipX - s * Math.cos(angle - Math.PI / 6), tipY - s * Math.sin(angle - Math.PI / 6)]
      const p3 = [tipX - s * Math.cos(angle + Math.PI / 6), tipY - s * Math.sin(angle + Math.PI / 6)]
      return new Konva.Line({
        points: [tipX, tipY, ...p2, ...p3],
        closed: true,
        fill: canvasBg,
        stroke: color,
        strokeWidth: Math.max(1, size * 0.75),
        listening: false,
      })
    }

    case 'dot': {
      return new Konva.Circle({
        x: tipX,
        y: tipY,
        radius: Math.max(4, size * 1.5),
        fill: color,
        listening: false,
      })
    }

    case 'bar': {
      const perp = angle + Math.PI / 2
      const bs = Math.max(6, size * 2.5)
      return new Konva.Line({
        points: [
          tipX + bs * Math.cos(perp), tipY + bs * Math.sin(perp),
          tipX - bs * Math.cos(perp), tipY - bs * Math.sin(perp),
        ],
        stroke: color,
        strokeWidth: size,
        lineCap: 'round',
        listening: false,
      })
    }

    case 'diamond': {
      const d = Math.max(12, size * 3)
      const midX = tipX - d * Math.cos(angle)
      const midY = tipY - d * Math.sin(angle)
      const perp = angle + Math.PI / 2
      const half = d * 0.5
      const left = [midX + half * Math.cos(perp), midY + half * Math.sin(perp)]
      const right = [midX - half * Math.cos(perp), midY - half * Math.sin(perp)]
      const back = [tipX - d * 2 * Math.cos(angle), tipY - d * 2 * Math.sin(angle)]
      return new Konva.Line({
        points: [tipX, tipY, ...left, ...back, ...right],
        closed: true,
        fill: color,
        stroke: color,
        strokeWidth: 1,
        listening: false,
      })
    }

    default:
      return null
  }
}

/**
 * Cria um Konva.Group com a linha + pontas de seta customizadas.
 * Suporta todos os ArrowheadType no início e no fim da linha.
 */
export function createArrowNode(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeColor: string,
  strokeWidth: number,
  startType: ArrowheadType,
  endType: ArrowheadType,
  strokeStyle?: string,
  opacity = 100,
  draggable = false,
  canvasBg = '#ffffff',
): Konva.Group {
  const group = new Konva.Group({ draggable, opacity: opacity / 100 })
  const d = toDash(strokeStyle)

  // Linha principal
  group.add(new Konva.Line({
    points: [x1, y1, x2, y2],
    stroke: strokeColor,
    strokeWidth,
    lineCap: 'round',
    ...(d ? { dash: d } : {}),
    listening: false,
  }))

  // Hitbox transparente mais larga para facilitar drag
  group.add(new Konva.Line({
    points: [x1, y1, x2, y2],
    stroke: 'transparent',
    strokeWidth: Math.max(strokeWidth + 12, 20),
    lineCap: 'round',
  }))

  const startHead = makeHead(x1, y1, x2, y2, startType, strokeColor, strokeWidth, canvasBg)
  if (startHead) group.add(startHead)

  const endHead = makeHead(x2, y2, x1, y1, endType, strokeColor, strokeWidth, canvasBg)
  if (endHead) group.add(endHead)

  return group
}
