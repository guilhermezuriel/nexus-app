import Konva from 'konva'
import { CanvasEvent } from './types'
import { createRoughRect, createRoughEllipse } from './roughFill'
import { createArrowNode } from './arrowheads'

function toDash(style?: string): number[] | undefined {
  if (style === 'dashed') return [10, 6]
  if (style === 'dotted') return [2, 6]
  return undefined
}

/**
 * Aplica um CanvasEvent no Konva Layer.
 * Função pura — não tem estado próprio além dos mapas passados por referência.
 *
 * strokeMap: mantém as linhas em andamento pelo strokeId.
 * objectMap: mantém shapes finalizadas pelo objectId (para drag/move).
 */
export function applyEvent(
  layer: Konva.Layer,
  event: CanvasEvent,
  strokeMap: Map<string, Konva.Line>,
  objectMap?: Map<string, Konva.Node>,
  draggable = false,
): void {
  const strokeColor = event.color ?? '#000000'
  const strokeWidth = event.size ?? 4
  const bgColor = event.backgroundColor ?? 'transparent'
  const fillStyle = event.fillStyle ?? 'solid'
  const strokeStyle = event.strokeStyle
  const roughness = event.roughness ?? 0
  const opacity = event.opacity ?? 100
  const seed = event.seed ?? 1
  const dash = toDash(strokeStyle)

  switch (event.type) {
    case 'stroke_begin': {
      if (!event.strokeId) break

      const x = event.x ?? 0
      const y = event.y ?? 0

      const line = new Konva.Line({
        points: [x, y, x, y],
        stroke: strokeColor,
        strokeWidth,
        tension: 0.4,
        lineCap: 'round',
        lineJoin: 'round',
        opacity: opacity / 100,
        ...(dash ? { dash } : {}),
        globalCompositeOperation:
          event.color === '#ffffff' ? 'destination-out' : 'source-over',
      })
      layer.add(line)
      strokeMap.set(event.strokeId, line)
      break
    }

    case 'stroke_point': {
      if (!event.strokeId) break
      const line = strokeMap.get(event.strokeId)
      if (!line) break
      const pts = line.points()
      pts.push(event.x ?? 0, event.y ?? 0)
      line.points(pts)
      break
    }

    case 'stroke_end': {
      if (!event.strokeId) break
      const finishedLine = strokeMap.get(event.strokeId)
      strokeMap.delete(event.strokeId)
      // Promote completed stroke to objectMap so it can be moved/deleted
      if (finishedLine && objectMap) {
        finishedLine.setAttr('objectId', event.strokeId)
        objectMap.set(event.strokeId, finishedLine)
      }
      break
    }

    case 'add_arrow': {
      const startType = event.startArrowhead ?? 'none'
      const endType = event.endArrowhead ?? 'arrow'
      const group = createArrowNode(
        event.x ?? 0, event.y ?? 0,
        event.x2 ?? 0, event.y2 ?? 0,
        strokeColor, strokeWidth,
        startType, endType,
        strokeStyle, opacity,
        draggable,
      )
      if (event.objectId) {
        group.setAttr('objectId', event.objectId)
        objectMap?.set(event.objectId, group)
      }
      layer.add(group)
      break
    }

    case 'add_circle': {
      const x1 = event.x ?? 0
      const y1 = event.y ?? 0
      const x2 = event.x2 ?? 0
      const y2 = event.y2 ?? 0

      if (fillStyle !== 'solid' && bgColor !== 'transparent') {
        // Renderização rough (hachure / cross-hatch / zigzag)
        const img = createRoughEllipse(x1, y1, x2, y2, {
          fillStyle: fillStyle as 'hachure' | 'cross-hatch' | 'zigzag',
          fillColor: bgColor,
          strokeColor,
          strokeWidth,
          roughness,
          seed,
          opacity,
          strokeStyle,
        })
        if (event.objectId) {
          img.setAttr('objectId', event.objectId)
          img.draggable(draggable)
          objectMap?.set(event.objectId, img)
        }
        layer.add(img)
      } else {
        const cx = (x1 + x2) / 2
        const cy = (y1 + y2) / 2
        const ellipse = new Konva.Ellipse({
          x: cx,
          y: cy,
          radiusX: Math.abs(x2 - x1) / 2,
          radiusY: Math.abs(y2 - y1) / 2,
          stroke: strokeColor,
          strokeWidth,
          fill: bgColor,
          opacity: opacity / 100,
          ...(dash ? { dash } : {}),
          draggable,
        })
        if (event.objectId) {
          ellipse.setAttr('objectId', event.objectId)
          objectMap?.set(event.objectId, ellipse)
        }
        layer.add(ellipse)
      }
      break
    }

    case 'add_rect': {
      const x1 = event.x ?? 0
      const y1 = event.y ?? 0
      const x2 = event.x2 ?? 0
      const y2 = event.y2 ?? 0

      if (fillStyle !== 'solid' && bgColor !== 'transparent') {
        // Renderização rough
        const img = createRoughRect(x1, y1, x2, y2, {
          fillStyle: fillStyle as 'hachure' | 'cross-hatch' | 'zigzag',
          fillColor: bgColor,
          strokeColor,
          strokeWidth,
          roughness,
          seed,
          opacity,
          strokeStyle,
        })
        if (event.objectId) {
          img.setAttr('objectId', event.objectId)
          img.draggable(draggable)
          objectMap?.set(event.objectId, img)
        }
        layer.add(img)
      } else {
        const rect = new Konva.Rect({
          x: Math.min(x1, x2),
          y: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
          stroke: strokeColor,
          strokeWidth,
          fill: bgColor,
          opacity: opacity / 100,
          ...(dash ? { dash } : {}),
          draggable,
        })
        if (event.objectId) {
          rect.setAttr('objectId', event.objectId)
          objectMap?.set(event.objectId, rect)
        }
        layer.add(rect)
      }
      break
    }

    case 'add_text': {
      const textContent = event.text ?? ''
      const fontSize = event.fontSize ?? Math.max(12, strokeWidth * 4)
      const fontFamily = event.fontFamily ?? 'sans-serif'

      const urlRegex = /^https?:\/\/\S+/i
      const isUrl = urlRegex.test(textContent)

      if (isUrl) {
        const tempText = new Konva.Text({
          text: textContent,
          fontSize,
          fontFamily,
        })
        const textWidth = tempText.width()
        const iconSize = Math.max(10, fontSize * 0.6)
        const padding = 12
        const buttonWidth = textWidth + padding * 2 + iconSize + 8
        const buttonHeight = fontSize + padding * 1.5
        tempText.destroy()

        const group = new Konva.Group({
          x: event.x ?? 0,
          y: event.y ?? 0,
          draggable,
        })

        const bg = new Konva.Rect({
          width: buttonWidth,
          height: buttonHeight,
          fill: '#eff6ff',
          stroke: strokeColor,
          strokeWidth: 1.5,
          cornerRadius: 6,
          shadowColor: 'rgba(0, 0, 0, 0.1)',
          shadowBlur: 4,
          shadowOffset: { x: 0, y: 2 },
          opacity: opacity / 100,
        })

        const text = new Konva.Text({
          x: padding,
          y: (buttonHeight - fontSize) / 2,
          text: textContent,
          fontSize,
          fontFamily,
          fill: strokeColor,
          fontStyle: '600',
        })

        const linkIconPath = 'M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71 M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71'
        const icon = new Konva.Path({
          x: buttonWidth - padding - iconSize - 4,
          y: (buttonHeight - iconSize) / 2,
          data: linkIconPath,
          fill: strokeColor,
          scale: { x: iconSize / 24, y: iconSize / 24 },
          opacity: 0.7,
        })

        group.add(bg)
        group.add(text)
        group.add(icon)

        group.setAttr('objectId', event.objectId)
        group.setAttr('isUrlButton', true)
        group.setAttr('url', textContent)

        const originalScale = group.scaleX()
        group.on('mouseenter', () => {
          group.scale({ x: originalScale * 1.02, y: originalScale * 1.02 })
          group.cache()
          bg.shadowColor('rgba(0, 0, 0, 0.2)')
          bg.shadowBlur(8)
          const stage = layer.getStage()
          if (stage) stage.container().style.cursor = 'pointer'
          layer.batchDraw()
        })

        group.on('mouseleave', () => {
          group.scale({ x: originalScale, y: originalScale })
          group.cache()
          bg.shadowColor('rgba(0, 0, 0, 0.1)')
          bg.shadowBlur(4)
          const stage = layer.getStage()
          if (stage) stage.container().style.cursor = 'default'
          layer.batchDraw()
        })

        group.on('dblclick dbltap', () => {
          window.open(textContent, '_blank', 'noopener,noreferrer')
        })

        group.listening(true)
        group.on('dragstart', (e) => e.cancelBubble = true)

        if (event.objectId) {
          objectMap?.set(event.objectId, group)
        }
        layer.add(group)
      } else {
        const text = new Konva.Text({
          x: event.x ?? 0,
          y: event.y ?? 0,
          text: textContent,
          fontSize,
          fontFamily,
          fill: strokeColor,
          opacity: opacity / 100,
          draggable,
        })
        if (event.objectId) {
          text.setAttr('objectId', event.objectId)
          objectMap?.set(event.objectId, text)
        }
        layer.add(text)
      }
      break
    }

    case 'add_image': {
      if (!event.data) break
      const img = new Image()
      img.onload = () => {
        const kImg = new Konva.Image({
          image: img,
          x: event.x ?? 0,
          y: event.y ?? 0,
          width: event.imageWidth ?? img.naturalWidth,
          height: event.imageHeight ?? img.naturalHeight,
          opacity: opacity / 100,
          draggable,
        })
        if (event.objectId) {
          kImg.setAttr('objectId', event.objectId)
          objectMap?.set(event.objectId, kImg)
        }
        layer.add(kImg)
        layer.batchDraw()
      }
      img.src = event.data
      break
    }

    case 'move_object': {
      if (!event.objectId) break
      const node = objectMap?.get(event.objectId)
      if (node) {
        node.x(event.x ?? 0)
        node.y(event.y ?? 0)
      }
      break
    }

    case 'resize_object': {
      if (!event.objectId) break
      const node = objectMap?.get(event.objectId)
      if (!node) break
      const x1 = event.x ?? 0
      const y1 = event.y ?? 0
      const x2 = event.x2 ?? 0
      const y2 = event.y2 ?? 0
      if (node instanceof Konva.Rect) {
        node.x(Math.min(x1, x2))
        node.y(Math.min(y1, y2))
        node.width(Math.abs(x2 - x1))
        node.height(Math.abs(y2 - y1))
      } else if (node instanceof Konva.Ellipse) {
        node.x((x1 + x2) / 2)
        node.y((y1 + y2) / 2)
        node.radiusX(Math.abs(x2 - x1) / 2)
        node.radiusY(Math.abs(y2 - y1) / 2)
      }
      break
    }

    case 'clear': {
      layer.destroyChildren()
      strokeMap.clear()
      objectMap?.clear()
      break
    }

    // Eventos de controle — sem ação no canvas
    case 'undo':
    case 'redo':
    case 'ping':
    case 'pong':
    case 'snapshot':
    case 'erase':
    case 'delete_object': {
      if (!event.objectId) break
      const node = objectMap?.get(event.objectId)
      if (node) {
        node.destroy()
        objectMap?.delete(event.objectId)
      }
      break
    }
    default:
      break
  }

  layer.batchDraw()
}
