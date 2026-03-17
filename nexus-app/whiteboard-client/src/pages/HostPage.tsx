import { useCallback, useEffect, useRef, useState } from 'react'
import Konva from 'konva'
import type { KonvaEventObject } from 'konva/lib/Node'

import { Canvas } from '../components/Canvas'
import { Toolbar } from '../components/Toolbar'
import { ConnectionBadge } from '../components/ConnectionBadge'
import { MirrorShare } from '../components/MirrorShare'
import { useHostWebSocket } from '../hooks/useHostWebSocket'
import { StrokeBuffer } from '../lib/strokeBuffer'
import { applyEvent } from '../lib/canvasRenderer'
import { CanvasEvent, StyleOptions, Tool } from '../lib/types'

const SHAPE_TOOLS: Tool[] = ['arrow', 'circle', 'rect']

const HANDLE_SIZE = 10
const HANDLE_HIT = 8

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se'

const CORNER_CURSORS: Record<ResizeCorner, string> = {
  nw: 'nw-resize', ne: 'ne-resize', sw: 'sw-resize', se: 'se-resize',
}

function getShapeBBox(node: Konva.Node) {
  if (node instanceof Konva.Rect) {
    return { x1: node.x(), y1: node.y(), x2: node.x() + node.width(), y2: node.y() + node.height() }
  }
  if (node instanceof Konva.Ellipse) {
    return {
      x1: node.x() - node.radiusX(), y1: node.y() - node.radiusY(),
      x2: node.x() + node.radiusX(), y2: node.y() + node.radiusY(),
    }
  }
  const r = node.getClientRect()
  return { x1: r.x, y1: r.y, x2: r.x + r.width, y2: r.y + r.height }
}

function applyResizeToNode(node: Konva.Node, x1: number, y1: number, x2: number, y2: number) {
  if (node instanceof Konva.Rect) {
    node.x(Math.min(x1, x2)).y(Math.min(y1, y2))
    node.width(Math.abs(x2 - x1)).height(Math.abs(y2 - y1))
  } else if (node instanceof Konva.Ellipse) {
    node.x((x1 + x2) / 2).y((y1 + y2) / 2)
    node.radiusX(Math.abs(x2 - x1) / 2).radiusY(Math.abs(y2 - y1) / 2)
  }
}

function isResizableShape(node: Konva.Node): boolean {
  return node instanceof Konva.Rect || node instanceof Konva.Ellipse
}

const DEFAULT_STYLE: StyleOptions = {
  fillColor: 'transparent',
  fillStyle: 'solid',
  strokeStyle: 'solid',
  roughness: 0,
  opacity: 100,
  startArrowhead: 'none',
  endArrowhead: 'arrow',
}

function createPreviewShape(
  tool: Tool,
  x: number,
  y: number,
  color: string,
  size: number,
): Konva.Shape | null {
  const common = { stroke: color, strokeWidth: size, dash: [6, 3], listening: false }
  switch (tool) {
    case 'arrow':
      return new Konva.Arrow({ ...common, points: [x, y, x, y], fill: color,
        pointerLength: Math.max(10, size * 3), pointerWidth: Math.max(8, size * 2.5) })
    case 'circle':
      return new Konva.Ellipse({ ...common, x, y, radiusX: 0, radiusY: 0, fill: 'transparent' })
    case 'rect':
      return new Konva.Rect({ ...common, x, y, width: 0, height: 0, fill: 'transparent' })
    default:
      return null
  }
}

export default function HostPage() {
  const { status, sendBatch, roomCode, hostSecret } = useHostWebSocket()

  const [color, setColor] = useState('#000000')
  const [size, setSize] = useState(4)
  const [tool, setTool] = useState<Tool>('pen')
  const [style, setStyle] = useState<StyleOptions>(DEFAULT_STYLE)
  const [textInput, setTextInput] = useState<{ x: number; y: number } | null>(null)
  const [textInputValue, setTextInputValue] = useState('')
  const [zoom, setZoom] = useState(1)
  const [isDragOver, setIsDragOver] = useState(false)

  const stageRef = useRef<Konva.Stage>(null)
  const layerRef = useRef<Konva.Layer>(null)
  const previousToolRef = useRef<Tool>('pen')
  const hoverNodeRef = useRef<Konva.Node | null>(null)
  const hoverHighlightRef = useRef<Konva.Rect | null>(null)

  const isDrawingRef = useRef(false)
  const currentStrokeIdRef = useRef<string | null>(null)
  const localStrokeMapRef = useRef<Map<string, Konva.Line>>(new Map())
  const localObjectMapRef = useRef<Map<string, Konva.Node>>(new Map())
  const activePointerIdRef = useRef<number | null>(null)

  // Navigate/select unified tool state
  const selectedIdsRef = useRef<Set<string>>(new Set())
  const selectionBoxRef = useRef<Konva.Rect | null>(null)
  const selectionHighlightsRef = useRef<Konva.Rect[]>([])
  const isSelectingAreaRef = useRef(false)
  const isMovingSelectionRef = useRef(false)
  const selectionMoveOriginRef = useRef<{
    pointerStart: { x: number; y: number }
    originalPositions: Map<string, { x: number; y: number }>
  } | null>(null)
  const [hasSelection, setHasSelection] = useState(false)

  // Style ref para usar em callbacks sem ficar em dependências de efeitos
  const styleRef = useRef(style)
  styleRef.current = style

  const previewShapeRef = useRef<Konva.Shape | null>(null)
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)
  const lastPosRef = useRef<{ x: number; y: number } | null>(null)

  // Resize state
  const resizeHandlesRef = useRef<Konva.Rect[]>([])
  const isResizingRef = useRef(false)
  const activeResizeCornerRef = useRef<ResizeCorner | null>(null)
  const resizeObjectIdRef = useRef<string | null>(null)
  const resizeFixedRef = useRef<{ x: number; y: number } | null>(null)
  const cursorOverrideRef = useRef<string | null>(null)
  const [cursorOverride, setCursorOverride] = useState<string | null>(null)

  const textInputPosRef = useRef<{ x: number; y: number } | null>(null)
  const textConfirmedRef = useRef(false)
  const textInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!textInput) return
    setTextInputValue('')
    const t = setTimeout(() => textInputRef.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [textInput])

  const sendBatchRef = useRef(sendBatch)
  sendBatchRef.current = sendBatch

  const bufferRef = useRef<StrokeBuffer | null>(null)

  useEffect(() => {
    const buffer = new StrokeBuffer((events) => sendBatchRef.current(events))
    bufferRef.current = buffer
    return () => buffer.destroy()
  }, [])

  useEffect(() => {
    previewShapeRef.current?.destroy()
    previewShapeRef.current = null
    dragStartRef.current = null
    isDrawingRef.current = false
    isSelectingAreaRef.current = false
    isMovingSelectionRef.current = false
    selectionMoveOriginRef.current = null
    isResizingRef.current = false
    activeResizeCornerRef.current = null
    resizeObjectIdRef.current = null
    resizeFixedRef.current = null
    cursorOverrideRef.current = null
    setCursorOverride(null)
    hoverHighlightRef.current?.destroy()
    hoverHighlightRef.current = null
    hoverNodeRef.current = null
  }, [tool])

  // Disable/re-enable individual node drag when navigate tool is toggled
  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    if (tool === 'navigate') {
      // Disable listening on ALL layer children so all clicks reach the Stage
      layer.getChildren().forEach((node) => node.listening(false))
      // Disable drag on tracked objects
      for (const node of localObjectMapRef.current.values()) {
        node.draggable(false)
      }
    } else {
      // Restore listening on all children
      layer.getChildren().forEach((node) => node.listening(true))
      // Restore drag on tracked objects
      for (const node of localObjectMapRef.current.values()) {
        node.draggable(true)
      }
      clearSelection()
    }
    layer.batchDraw()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool])

  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    const onDragEnd = (e: Konva.KonvaEventObject<DragEvent>) => {
      const node = e.target
      const objectId = node.getAttr('objectId') as string | undefined
      if (!objectId) return
      sendBatchRef.current([{
        type: 'move_object',
        objectId,
        x: node.x(),
        y: node.y(),
        ts: Date.now(),
      }])
    }
    layer.on('dragend', onDragEnd)
    return () => { layer.off('dragend', onDragEnd) }
  }, [])

  // ── Navigate/Select unified tool helpers ─────────────────────────────────

  const clearSelection = () => {
    for (const h of selectionHighlightsRef.current) h.destroy()
    selectionHighlightsRef.current = []
    selectedIdsRef.current = new Set()
    selectionBoxRef.current?.destroy()
    selectionBoxRef.current = null
    for (const h of resizeHandlesRef.current) h.destroy()
    resizeHandlesRef.current = []
    cursorOverrideRef.current = null
    setCursorOverride(null)
    setHasSelection(false)
    layerRef.current?.batchDraw()
  }

  const updateSelectionBox = () => {
    // Destroy per-element highlights
    for (const h of selectionHighlightsRef.current) h.destroy()
    selectionHighlightsRef.current = []
    selectionBoxRef.current?.destroy()
    selectionBoxRef.current = null

    const layer = layerRef.current
    const ids = selectedIdsRef.current
    if (!layer || ids.size === 0) { setHasSelection(false); return }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const id of ids) {
      const node = localObjectMapRef.current.get(id)
      if (!node) continue
      const r = node.getClientRect({ relativeTo: layer })
      minX = Math.min(minX, r.x)
      minY = Math.min(minY, r.y)
      maxX = Math.max(maxX, r.x + r.width)
      maxY = Math.max(maxY, r.y + r.height)

      // Per-element selection indicator
      const highlight = new Konva.Rect({
        x: r.x - 3, y: r.y - 3,
        width: r.width + 6, height: r.height + 6,
        stroke: '#3b82f6', strokeWidth: 1,
        dash: [4, 3],
        fill: 'rgba(59, 130, 246, 0.08)',
        listening: false,
      })
      selectionHighlightsRef.current.push(highlight)
      layer.add(highlight)
    }
    if (!isFinite(minX)) { setHasSelection(false); return }

    const pad = 8
    const box = new Konva.Rect({
      x: minX - pad, y: minY - pad,
      width: maxX - minX + pad * 2, height: maxY - minY + pad * 2,
      stroke: '#3b82f6', strokeWidth: 1.5,
      dash: [6, 3],
      fill: 'rgba(59, 130, 246, 0.04)',
      listening: false,
    })
    selectionBoxRef.current = box
    layer.add(box)

    // Resize handles — only for single resizable shape (Rect or Ellipse)
    for (const h of resizeHandlesRef.current) h.destroy()
    resizeHandlesRef.current = []
    if (ids.size === 1) {
      const [id] = ids
      const node = localObjectMapRef.current.get(id)
      if (node && isResizableShape(node)) {
        const r = node.getClientRect({ relativeTo: layer })
        const corners: Array<[ResizeCorner, number, number]> = [
          ['nw', r.x, r.y],
          ['ne', r.x + r.width, r.y],
          ['sw', r.x, r.y + r.height],
          ['se', r.x + r.width, r.y + r.height],
        ]
        for (const [corner, cx, cy] of corners) {
          const h = new Konva.Rect({
            x: cx - HANDLE_SIZE / 2,
            y: cy - HANDLE_SIZE / 2,
            width: HANDLE_SIZE,
            height: HANDLE_SIZE,
            fill: 'white',
            stroke: '#3b82f6',
            strokeWidth: 1.5,
            cornerRadius: 2,
            listening: false,
          })
          h.setAttr('handleCorner', corner)
          resizeHandlesRef.current.push(h)
          layer.add(h)
        }
      }
    }

    layer.batchDraw()
    setHasSelection(true)
  }

  // ─────────────────────────────────────────────────────────────────────────

  const effectiveColor = tool === 'eraser' ? '#ffffff' : color
  const effectiveSize = tool === 'eraser' ? size * 4 : size

  const getPressure = (evt: any) =>
    evt.pointerType === 'pen' ? (evt.pressure || 0.1) : 1

  const genId = () =>
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`

  const handleStyleChange = useCallback((patch: Partial<StyleOptions>) => {
    setStyle((prev) => ({ ...prev, ...patch }))
  }, [])

  const handleImageUpload = useCallback((data: string, natW: number, natH: number, dropPos?: { x: number; y: number }) => {
    const stage = stageRef.current
    const maxW = 400
    const scale = natW > maxW ? maxW / natW : 1
    const w = natW * scale
    const h = natH * scale

    let cx: number, cy: number
    if (dropPos) {
      cx = dropPos.x
      cy = dropPos.y
    } else {
      const stagePos = stage ? stage.position() : { x: 0, y: 0 }
      const stageScale = stage ? stage.scaleX() : 1
      cx = stage ? (stage.width() / 2 - stagePos.x) / stageScale : 100
      cy = stage ? (stage.height() / 2 - stagePos.y) / stageScale : 100
    }

    const objectId = genId()
    const ev: CanvasEvent = {
      type: 'add_image',
      objectId,
      x: cx - w / 2,
      y: cy - h / 2,
      data,
      imageWidth: w,
      imageHeight: h,
      opacity: styleRef.current.opacity,
      ts: Date.now(),
    }
    if (layerRef.current) {
      applyEvent(layerRef.current, ev, localStrokeMapRef.current, localObjectMapRef.current, true)
    }
    sendBatchRef.current([ev])
  }, [])

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragOver(false)
    const file = e.dataTransfer.files[0]
    if (!file || !file.type.startsWith('image/')) return

    const stage = stageRef.current
    const containerRect = e.currentTarget.getBoundingClientRect()
    const screenX = e.clientX - containerRect.left
    const screenY = e.clientY - containerRect.top
    const stagePos = stage ? stage.position() : { x: 0, y: 0 }
    const stageScale = stage ? stage.scaleX() : 1
    const dropPos = {
      x: (screenX - stagePos.x) / stageScale,
      y: (screenY - stagePos.y) / stageScale,
    }

    const reader = new FileReader()
    reader.onload = (ev) => {
      const data = ev.target?.result as string
      if (!data) return
      const img = new Image()
      img.onload = () => handleImageUpload(data, img.naturalWidth, img.naturalHeight, dropPos)
      img.src = data
    }
    reader.readAsDataURL(file)
  }, [handleImageUpload])

  const handleDown = useCallback(
    (e: KonvaEventObject<PointerEvent>) => {
      const nativeEvt: any = e.evt
      if (nativeEvt.button !== 0) return
      if (!nativeEvt.isPrimary) return

      const stage = stageRef.current
      if (!stage) return
      const screenPos = stage.getPointerPosition()
      if (!screenPos) return
      const pos = stage.getRelativePointerPosition() ?? screenPos

      if (tool !== 'navigate' && !(e.target instanceof Konva.Stage)) {
        previousToolRef.current = tool
        setTool('navigate')
        const objectId = (e.target as Konva.Node).getAttr('objectId') as string | undefined
        if (objectId) {
          selectedIdsRef.current = new Set([objectId])
          updateSelectionBox()
          layerRef.current?.batchDraw()
          isDrawingRef.current = true
          dragStartRef.current = { x: pos.x, y: pos.y }
          lastPosRef.current = { x: pos.x, y: pos.y }
          const origPositions = new Map<string, { x: number; y: number }>()
          const node = localObjectMapRef.current.get(objectId)
          if (node) origPositions.set(objectId, { x: node.x(), y: node.y() })
          isMovingSelectionRef.current = true
          selectionMoveOriginRef.current = { pointerStart: { x: pos.x, y: pos.y }, originalPositions: origPositions }
          if (nativeEvt.pointerId !== undefined) {
            activePointerIdRef.current = nativeEvt.pointerId
            nativeEvt.target?.setPointerCapture?.(nativeEvt.pointerId)
          }
        }
        return
      }

      if (tool === 'navigate') {
        // Check resize handles first (before selection box / move)
        for (const h of resizeHandlesRef.current) {
          const hx = h.x() + HANDLE_SIZE / 2
          const hy = h.y() + HANDLE_SIZE / 2
          if (Math.abs(pos.x - hx) <= HANDLE_HIT && Math.abs(pos.y - hy) <= HANDLE_HIT) {
            const corner = h.getAttr('handleCorner') as ResizeCorner
            const id = [...selectedIdsRef.current][0]
            const node = id ? localObjectMapRef.current.get(id) : null
            if (node) {
              const bbox = getShapeBBox(node)
              const fixed =
                corner === 'nw' ? { x: bbox.x2, y: bbox.y2 } :
                corner === 'ne' ? { x: bbox.x1, y: bbox.y2 } :
                corner === 'sw' ? { x: bbox.x2, y: bbox.y1 } :
                { x: bbox.x1, y: bbox.y1 }
              isResizingRef.current = true
              isDrawingRef.current = true
              activeResizeCornerRef.current = corner
              resizeObjectIdRef.current = id
              resizeFixedRef.current = fixed
              cursorOverrideRef.current = CORNER_CURSORS[corner]
              setCursorOverride(CORNER_CURSORS[corner])
              if (nativeEvt.pointerId !== undefined) {
                activePointerIdRef.current = nativeEvt.pointerId
                nativeEvt.target?.setPointerCapture?.(nativeEvt.pointerId)
              }
              return
            }
          }
        }

        const box = selectionBoxRef.current
        if (box && selectedIdsRef.current.size > 0) {
          const bx = box.x(), by = box.y(), bw = box.width(), bh = box.height()
          if (pos.x >= bx && pos.x <= bx + bw && pos.y >= by && pos.y <= by + bh) {
            // Start moving the selection
            isMovingSelectionRef.current = true
            isDrawingRef.current = true
            const origPositions = new Map<string, { x: number; y: number }>()
            for (const id of selectedIdsRef.current) {
              const node = localObjectMapRef.current.get(id)
              if (node) origPositions.set(id, { x: node.x(), y: node.y() })
            }
            selectionMoveOriginRef.current = { pointerStart: { x: pos.x, y: pos.y }, originalPositions: origPositions }
            if (nativeEvt.pointerId !== undefined) {
              activePointerIdRef.current = nativeEvt.pointerId
              nativeEvt.target?.setPointerCapture?.(nativeEvt.pointerId)
            }
            return
          }
        }
        // Start potential area selection (wait for drag threshold in handleMove)
        isSelectingAreaRef.current = false
        previewShapeRef.current?.destroy()
        previewShapeRef.current = null
        isDrawingRef.current = true
        dragStartRef.current = { x: pos.x, y: pos.y }
        lastPosRef.current = { x: pos.x, y: pos.y }
        if (nativeEvt.pointerId !== undefined) {
          activePointerIdRef.current = nativeEvt.pointerId
          nativeEvt.target?.setPointerCapture?.(nativeEvt.pointerId)
        }
        return
      }

      if (tool === 'text') {
        textInputPosRef.current = { x: pos.x, y: pos.y }
        textConfirmedRef.current = false
        setTextInput({ x: screenPos.x, y: screenPos.y })
        return
      }

      if (SHAPE_TOOLS.includes(tool)) {
        isDrawingRef.current = true
        dragStartRef.current = { x: pos.x, y: pos.y }
        lastPosRef.current = { x: pos.x, y: pos.y }
        if (nativeEvt.pointerId !== undefined) {
          activePointerIdRef.current = nativeEvt.pointerId
          nativeEvt.target?.setPointerCapture?.(nativeEvt.pointerId)
        }
        const preview = createPreviewShape(tool, pos.x, pos.y, color, size)
        previewShapeRef.current = preview
        if (preview) {
          layerRef.current?.add(preview)
          layerRef.current?.batchDraw()
        }
        return
      }

      // pen / eraser
      const pressure = getPressure(nativeEvt)
      isDrawingRef.current = true
      const strokeId = genId()
      currentStrokeIdRef.current = strokeId

      if (nativeEvt.pointerId !== undefined) {
        activePointerIdRef.current = nativeEvt.pointerId
        nativeEvt.target?.setPointerCapture?.(nativeEvt.pointerId)
      }

      const s = styleRef.current
      const line = new Konva.Line({
        points: [pos.x, pos.y],
        stroke: effectiveColor,
        strokeWidth: effectiveSize,
        tension: 0.4,
        lineCap: 'round',
        lineJoin: 'round',
        opacity: s.opacity / 100,
        globalCompositeOperation: tool === 'eraser' ? 'destination-out' : 'source-over',
      })
      layerRef.current?.add(line)
      localStrokeMapRef.current.set(strokeId, line)
      layerRef.current?.batchDraw()

      bufferRef.current?.add({
        type: 'stroke_begin',
        strokeId,
        x: pos.x,
        y: pos.y,
        pressure,
        color: effectiveColor,
        size: effectiveSize,
        strokeStyle: s.strokeStyle,
        opacity: s.opacity,
        ts: Date.now(),
      })
    },
    [effectiveColor, effectiveSize, tool, color, size],
  )

  const handleMove = useCallback((e: KonvaEventObject<PointerEvent>) => {
    const nativeEvt: any = e.evt

    // Hover effect for clickable objects (from any tool mode)
    if (!isDrawingRef.current) {
      const stage = stageRef.current
      const layer = layerRef.current
      if (stage && layer) {
        const hoverPos = stage.getRelativePointerPosition() ?? stage.getPointerPosition()
        if (hoverPos && tool !== 'navigate') {
          let hoveredNodeId: string | null = null
          for (const [id, node] of localObjectMapRef.current) {
            const r = node.getClientRect({ relativeTo: layer })
            if (
              hoverPos.x >= r.x && hoverPos.x <= r.x + r.width &&
              hoverPos.y >= r.y && hoverPos.y <= r.y + r.height
            ) {
              hoveredNodeId = id
              break
            }
          }

          if (hoveredNodeId && hoveredNodeId !== hoverNodeRef.current?.getAttr('objectId')) {
            hoverHighlightRef.current?.destroy()
            const node = localObjectMapRef.current.get(hoveredNodeId)
            if (node) {
              const r = node.getClientRect({ relativeTo: layer })
              const highlight = new Konva.Rect({
                x: r.x - 2, y: r.y - 2,
                width: r.width + 4, height: r.height + 4,
                stroke: '#3b82f6', strokeWidth: 2,
                dash: [],
                fill: 'rgba(59, 130, 246, 0.0)',
                listening: false,
              })
              hoverHighlightRef.current = highlight
              layer.add(highlight)
              hoverNodeRef.current = node
            }
          } else if (!hoveredNodeId && hoverHighlightRef.current) {
            hoverHighlightRef.current?.destroy()
            hoverHighlightRef.current = null
            hoverNodeRef.current = null
          }
          layer.batchDraw()
        } else if (tool === 'navigate' && hoverHighlightRef.current) {
          hoverHighlightRef.current?.destroy()
          hoverHighlightRef.current = null
          hoverNodeRef.current = null
          layer.batchDraw()
        }
      }
    }

    // Cursor hover detection — runs even when not drawing
    if (tool === 'navigate' && !isDrawingRef.current && resizeHandlesRef.current.length > 0) {
      const stage = stageRef.current
      if (stage) {
        const hoverPos = stage.getRelativePointerPosition() ?? stage.getPointerPosition()
        if (hoverPos) {
          let newCursor: string | null = null
          for (const h of resizeHandlesRef.current) {
            const hx = h.x() + HANDLE_SIZE / 2
            const hy = h.y() + HANDLE_SIZE / 2
            if (Math.abs(hoverPos.x - hx) <= HANDLE_HIT && Math.abs(hoverPos.y - hy) <= HANDLE_HIT) {
              newCursor = CORNER_CURSORS[h.getAttr('handleCorner') as ResizeCorner]
              break
            }
          }
          if (newCursor !== cursorOverrideRef.current) {
            cursorOverrideRef.current = newCursor
            setCursorOverride(newCursor)
          }
        }
      }
    }

    if (!isDrawingRef.current) return
    if (nativeEvt.pointerId !== activePointerIdRef.current) return

    if (nativeEvt.buttons === 0) {
      if (tool === 'navigate') {
        isDrawingRef.current = false
        isSelectingAreaRef.current = false
        isMovingSelectionRef.current = false
        selectionMoveOriginRef.current = null
        activePointerIdRef.current = null
        return
      }
      if (SHAPE_TOOLS.includes(tool)) {
        // Não desligar isDrawingRef aqui: o pointerup vai disparar finishDraw
        // que destrói o preview e envia o evento da forma corretamente.
        activePointerIdRef.current = null
        return
      }
      isDrawingRef.current = false
      const strokeId = currentStrokeIdRef.current
      if (strokeId) {
        currentStrokeIdRef.current = null
        localStrokeMapRef.current.delete(strokeId)
        bufferRef.current?.add({ type: 'stroke_end', strokeId, ts: Date.now() })
        bufferRef.current?.flushNow()
      }
      activePointerIdRef.current = null
      return
    }

    const stage = stageRef.current
    if (!stage) return
    const pos = stage.getRelativePointerPosition() ?? stage.getPointerPosition()
    if (!pos) return

    lastPosRef.current = pos

    if (tool === 'navigate') {
      // Resize drag
      if (isResizingRef.current && resizeFixedRef.current && resizeObjectIdRef.current) {
        const node = localObjectMapRef.current.get(resizeObjectIdRef.current)
        if (node) {
          const { x: fx, y: fy } = resizeFixedRef.current
          applyResizeToNode(node, fx, fy, pos.x, pos.y)
          updateSelectionBox()
          layerRef.current?.batchDraw()
        }
        return
      }

      if (isMovingSelectionRef.current && selectionMoveOriginRef.current) {
        const { pointerStart, originalPositions } = selectionMoveOriginRef.current
        const dx = pos.x - pointerStart.x
        const dy = pos.y - pointerStart.y
        for (const [id, orig] of originalPositions) {
          const node = localObjectMapRef.current.get(id)
          if (node) { node.x(orig.x + dx); node.y(orig.y + dy) }
        }
        updateSelectionBox()
        layerRef.current?.batchDraw()
        return
      }

      if (isSelectingAreaRef.current && previewShapeRef.current && dragStartRef.current) {
        const { x: sx, y: sy } = dragStartRef.current
        const r = previewShapeRef.current as Konva.Rect
        r.x(Math.min(sx, pos.x))
        r.y(Math.min(sy, pos.y))
        r.width(Math.abs(pos.x - sx))
        r.height(Math.abs(pos.y - sy))
        layerRef.current?.batchDraw()
        return
      }

      // Check drag threshold — start area selection once moved enough
      const start = dragStartRef.current
      if (start) {
        const dx = pos.x - start.x
        const dy = pos.y - start.y
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          clearSelection()
          isSelectingAreaRef.current = true
          const selPreview = new Konva.Rect({
            x: Math.min(start.x, pos.x), y: Math.min(start.y, pos.y),
            width: Math.abs(dx), height: Math.abs(dy),
            stroke: '#3b82f6', strokeWidth: 1,
            dash: [4, 3],
            fill: 'rgba(59, 130, 246, 0.05)',
            listening: false,
          })
          previewShapeRef.current = selPreview
          layerRef.current?.add(selPreview)
          layerRef.current?.batchDraw()
        }
      }
      return
    }

    if (SHAPE_TOOLS.includes(tool) && previewShapeRef.current && dragStartRef.current) {
      const { x: sx, y: sy } = dragStartRef.current
      const preview = previewShapeRef.current
      switch (tool) {
        case 'arrow':
          (preview as Konva.Arrow).points([sx, sy, pos.x, pos.y])
          break
        case 'circle': {
          const el = preview as Konva.Ellipse
          el.x((sx + pos.x) / 2)
          el.y((sy + pos.y) / 2)
          el.radiusX(Math.abs(pos.x - sx) / 2)
          el.radiusY(Math.abs(pos.y - sy) / 2)
          break
        }
        case 'rect': {
          const r = preview as Konva.Rect
          r.x(Math.min(sx, pos.x))
          r.y(Math.min(sy, pos.y))
          r.width(Math.abs(pos.x - sx))
          r.height(Math.abs(pos.y - sy))
          break
        }
      }
      layerRef.current?.batchDraw()
      return
    }

    const strokeId = currentStrokeIdRef.current
    if (!strokeId) return

    const pressure = getPressure(nativeEvt)
    const line = localStrokeMapRef.current.get(strokeId)
    if (line) {
      const pts = line.points()
      pts.push(pos.x, pos.y)
      line.points(pts)
      layerRef.current?.batchDraw()
    }

    bufferRef.current?.add({
      type: 'stroke_point',
      strokeId,
      x: pos.x,
      y: pos.y,
      pressure,
      ts: Date.now(),
    })
  }, [tool])

  const handleWheel = useCallback((e: KonvaEventObject<WheelEvent>) => {
    if (tool !== 'navigate') return
    const native = e.evt
    native.preventDefault?.()
    const stage = stageRef.current
    if (!stage) return

    const { deltaX, deltaY } = native

    // Horizontal pan (deltaX from trackpad horizontal scroll)
    if (Math.abs(deltaX) > Math.abs(deltaY)) {
      stage.x(stage.x() - deltaX)
      stage.batchDraw()
      return
    }

    // Vertical scroll → zoom centered on pointer
    const oldScale = stage.scaleX()
    const pointer = stage.getPointerPosition()
    if (!pointer) return
    const mousePointTo = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    }
    const scaleBy = deltaY > 0 ? 0.95 : 1.05
    const newScale = Math.max(0.2, Math.min(4, oldScale * scaleBy))
    stage.scale({ x: newScale, y: newScale })
    setZoom(newScale)
    stage.position({
      x: pointer.x - mousePointTo.x * newScale,
      y: pointer.y - mousePointTo.y * newScale,
    })
    stage.batchDraw()
  }, [tool])

  const finishDraw = useCallback(() => {
    if (tool === 'navigate') {
      if (activePointerIdRef.current !== null) {
        try { stageRef.current?.container().releasePointerCapture?.(activePointerIdRef.current) } catch {}
        activePointerIdRef.current = null
      }
      if (isResizingRef.current) {
        isResizingRef.current = false
        isDrawingRef.current = false
        activeResizeCornerRef.current = null
        const id = resizeObjectIdRef.current
        resizeObjectIdRef.current = null
        resizeFixedRef.current = null
        cursorOverrideRef.current = null
        setCursorOverride(null)
        if (id) {
          const node = localObjectMapRef.current.get(id)
          if (node) {
            const bbox = getShapeBBox(node)
            sendBatchRef.current([{
              type: 'resize_object',
              objectId: id,
              x: bbox.x1, y: bbox.y1,
              x2: bbox.x2, y2: bbox.y2,
              ts: Date.now(),
            }])
            updateSelectionBox()
          }
        }
        return
      }
      if (isMovingSelectionRef.current) {
        isMovingSelectionRef.current = false
        isDrawingRef.current = false
        selectionMoveOriginRef.current = null
        const events: CanvasEvent[] = []
        for (const id of selectedIdsRef.current) {
          const node = localObjectMapRef.current.get(id)
          if (node) events.push({ type: 'move_object', objectId: id, x: node.x(), y: node.y(), ts: Date.now() })
        }
        if (events.length > 0) sendBatchRef.current(events)
        updateSelectionBox()
        return
      }
      if (isSelectingAreaRef.current) {
        isSelectingAreaRef.current = false
        isDrawingRef.current = false
        previewShapeRef.current?.destroy()
        previewShapeRef.current = null
        const start = dragStartRef.current
        const end = lastPosRef.current
        dragStartRef.current = null
        if (start && end) {
          const selX = Math.min(start.x, end.x)
          const selY = Math.min(start.y, end.y)
          const selW = Math.abs(end.x - start.x)
          const selH = Math.abs(end.y - start.y)
          if (selW >= 3 || selH >= 3) {
            const layer = layerRef.current!
            const newIds = new Set<string>()
            for (const [id, node] of localObjectMapRef.current) {
              const r = node.getClientRect({ relativeTo: layer })
              // Intersecção: seleciona qualquer elemento que sobreponha a área
              const intersects =
                r.x + r.width > selX && r.x < selX + selW &&
                r.y + r.height > selY && r.y < selY + selH
              if (intersects) newIds.add(id)
            }
            selectedIdsRef.current = newIds
            updateSelectionBox()
          }
        }
        layerRef.current?.batchDraw()
        return
      }
      // Plain click (no drag) — hit-test objects to select
      isDrawingRef.current = false
      const clickPos = dragStartRef.current
      dragStartRef.current = null
      if (clickPos) {
        const layer = layerRef.current
        if (layer) {
          let hitId: string | null = null
          const entries = [...localObjectMapRef.current.entries()].reverse()
          for (const [id, node] of entries) {
            const r = node.getClientRect({ relativeTo: layer })
            if (
              clickPos.x >= r.x && clickPos.x <= r.x + r.width &&
              clickPos.y >= r.y && clickPos.y <= r.y + r.height
            ) {
              hitId = id
              break
            }
          }
          if (hitId) {
            selectedIdsRef.current = new Set([hitId])
            updateSelectionBox()
          } else {
            clearSelection()
          }
        }
      }
      return
    }

    if (!isDrawingRef.current) return
    isDrawingRef.current = false

    if (SHAPE_TOOLS.includes(tool)) {
      previewShapeRef.current?.destroy()
      previewShapeRef.current = null

      const start = dragStartRef.current
      const pos = lastPosRef.current
      dragStartRef.current = null

      if (activePointerIdRef.current !== null) {
        try { stageRef.current?.container().releasePointerCapture?.(activePointerIdRef.current) } catch {}
        activePointerIdRef.current = null
      }

      if (start && pos) {
        const dx = Math.abs(pos.x - start.x)
        const dy = Math.abs(pos.y - start.y)
        if (dx >= 3 || dy >= 3) {
          const objectId = genId()
          const s = styleRef.current
          const eventType: CanvasEvent['type'] =
            tool === 'arrow' ? 'add_arrow' :
            tool === 'circle' ? 'add_circle' : 'add_rect'

          const ev: CanvasEvent = {
            type: eventType,
            objectId,
            x: start.x,
            y: start.y,
            x2: pos.x,
            y2: pos.y,
            color,
            size,
            backgroundColor: s.fillColor,
            fillStyle: s.fillStyle,
            strokeStyle: s.strokeStyle,
            roughness: s.roughness,
            opacity: s.opacity,
            ...(tool === 'arrow' ? {
              startArrowhead: s.startArrowhead,
              endArrowhead: s.endArrowhead,
            } : {}),
            seed: Math.round(Math.random() * 2_000_000),
            ts: Date.now(),
          }
          if (layerRef.current) {
            applyEvent(layerRef.current, ev, localStrokeMapRef.current, localObjectMapRef.current, true)
          }
          sendBatchRef.current([ev])
        }
      }
      layerRef.current?.batchDraw()
      return
    }

    // pen / eraser
    const strokeId = currentStrokeIdRef.current
    if (!strokeId) return

    currentStrokeIdRef.current = null
    const finishedLine = localStrokeMapRef.current.get(strokeId)
    localStrokeMapRef.current.delete(strokeId)
    // Promote completed stroke to objectMap so it's selectable/movable/deletable
    if (finishedLine) {
      finishedLine.setAttr('objectId', strokeId)
      localObjectMapRef.current.set(strokeId, finishedLine)
    }

    bufferRef.current?.add({ type: 'stroke_end', strokeId, ts: Date.now() })
    bufferRef.current?.flushNow()

    if (activePointerIdRef.current !== null) {
      try { stageRef.current?.container().releasePointerCapture?.(activePointerIdRef.current) } catch {}
      activePointerIdRef.current = null
    }
  }, [tool, color, size])

  useEffect(() => {
    window.addEventListener('pointerup', finishDraw)
    return () => { window.removeEventListener('pointerup', finishDraw) }
  }, [finishDraw])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return

      if (e.key === 'Escape') {
        for (const h of selectionHighlightsRef.current) h.destroy()
        selectionHighlightsRef.current = []
        selectedIdsRef.current = new Set()
        selectionBoxRef.current?.destroy()
        selectionBoxRef.current = null
        previewShapeRef.current?.destroy()
        previewShapeRef.current = null
        isSelectingAreaRef.current = false
        isMovingSelectionRef.current = false
        hoverHighlightRef.current?.destroy()
        hoverHighlightRef.current = null
        hoverNodeRef.current = null
        setHasSelection(false)
        layerRef.current?.batchDraw()
        return
      }

      // Delete/Backspace — remove selected objects
      if ((e.key === 'Delete' || e.key === 'Backspace') && tool === 'navigate') {
        const ids = selectedIdsRef.current
        if (ids.size === 0) return
        const events: CanvasEvent[] = []
        for (const id of ids) {
          const node = localObjectMapRef.current.get(id)
          if (node) {
            node.destroy()
            localObjectMapRef.current.delete(id)
            events.push({ type: 'delete_object', objectId: id, ts: Date.now() })
          }
        }
        clearSelection()
        layerRef.current?.batchDraw()
        if (events.length > 0) sendBatchRef.current(events)
        return
      }

      const key = e.key.toLowerCase()
      if (key === 'v' || key === 'm' || key === 's') {
        setTool((cur) => {
          if (cur !== 'navigate') { previousToolRef.current = cur; return 'navigate' }
          return previousToolRef.current || 'pen'
        })
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tool])

  const confirmText = useCallback((value: string) => {
    if (textConfirmedRef.current) return
    textConfirmedRef.current = true
    setTextInput(null)

    const trimmed = value.trim()
    const pos = textInputPosRef.current
    if (!trimmed || !pos) return

    const s = styleRef.current
    const objectId = genId()
    const ev: CanvasEvent = {
      type: 'add_text',
      objectId,
      x: pos.x,
      y: pos.y,
      text: trimmed,
      color,
      size,
      opacity: s.opacity,
      ts: Date.now(),
    }
    if (layerRef.current) {
      applyEvent(layerRef.current, ev, localStrokeMapRef.current, localObjectMapRef.current, true)
    }
    sendBatchRef.current([ev])
  }, [color, size])

  const handleClear = useCallback(() => {
    previewShapeRef.current?.destroy()
    previewShapeRef.current = null
    dragStartRef.current = null
    isDrawingRef.current = false
    setTextInput(null)
    for (const h of selectionHighlightsRef.current) h.destroy()
    selectionHighlightsRef.current = []
    selectedIdsRef.current = new Set()
    selectionBoxRef.current = null   // already destroyed by destroyChildren below
    setHasSelection(false)

    layerRef.current?.destroyChildren()
    localStrokeMapRef.current.clear()
    localObjectMapRef.current.clear()
    layerRef.current?.batchDraw()

    sendBatchRef.current([{ type: 'clear', ts: Date.now() }])
  }, [])

  const canvasCursor = cursorOverride ?? (
    tool === 'navigate' ? (hasSelection ? 'move' : 'default') :
    SHAPE_TOOLS.includes(tool) ? 'crosshair' :
    tool === 'text' ? 'text' : 'default'
  )

  return (
    <div className="flex flex-col w-screen h-screen overflow-hidden">
      <Toolbar
        color={color}
        size={size}
        tool={tool}
        style={style}
        onColorChange={setColor}
        onSizeChange={setSize}
        onToolChange={setTool}
        onStyleChange={handleStyleChange}
        onClear={handleClear}
        onImageUpload={handleImageUpload}
      />

      <div
        className="relative flex-1 overflow-hidden"
        style={{ cursor: canvasCursor }}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setIsDragOver(true) }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOver(false) }}
        onDrop={handleDrop}
      >
        <Canvas
          stageRef={stageRef}
          layerRef={layerRef}
          onDown={handleDown}
          onMove={handleMove}
          onUp={finishDraw}
          onWheel={handleWheel}
        />

        {isDragOver && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 pointer-events-none bg-blue-500/10 border-2 border-dashed border-blue-400 rounded-sm">
            <svg className="w-12 h-12 text-blue-400" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
            </svg>
            <span className="text-blue-400 font-medium text-sm">Soltar imagem aqui</span>
          </div>
        )}

        {textInput && (
          <div className="absolute flex items-center gap-2" style={{ left: textInput.x, top: textInput.y, zIndex: 10 }}>
            <input
              ref={textInputRef}
              value={textInputValue}
              onChange={(e) => setTextInputValue(e.target.value)}
              style={{
                fontSize: `${Math.max(12, size * 4)}px`,
                color: color,
                background: 'transparent',
                border: 'none',
                outline: '1px dashed #cbd5e1',
                fontFamily: 'ui-sans-serif, system-ui, sans-serif',
                minWidth: 80,
                padding: '2px 6px',
                opacity: style.opacity / 100,
                borderRadius: 4,
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') confirmText(e.currentTarget.value)
                if (e.key === 'Escape') setTextInput(null)
              }}
              onBlur={(e) => confirmText(e.target.value)}
            />
            {/^https?:\/\/\S+/i.test(textInputValue) && (
              <div className="text-[10px] text-blue-500 whitespace-nowrap bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                🔗 Link
              </div>
            )}
          </div>
        )}

        {/* Zoom badge */}
        <div className="absolute bottom-4 right-4 pointer-events-none">
          <div className="
            inline-flex items-center gap-1 px-2.5 py-1.5
            rounded-full bg-white/90 backdrop-blur-sm
            border border-slate-200/80 shadow-sm
            text-[11px] font-mono font-medium text-slate-500
          ">
            {Math.round(zoom * 100)}
            <span className="text-[10px] text-slate-400">%</span>
          </div>
        </div>

        {/* Atalho de teclado */}
        {tool !== 'navigate' && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 pointer-events-none">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/50 backdrop-blur-sm text-[10px] font-medium text-white/80 tracking-wide">
              <kbd className="font-mono text-white/60">V</kbd>
              <span>Selecionar / Navegar</span>
            </div>
          </div>
        )}
        {tool === 'navigate' && hasSelection && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 pointer-events-none">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-600/80 backdrop-blur-sm text-[10px] font-medium text-white tracking-wide">
              {selectedIdsRef.current.size} objeto{selectedIdsRef.current.size !== 1 ? 's' : ''} selecionado{selectedIdsRef.current.size !== 1 ? 's' : ''}
              <span className="text-blue-200">· Del para remover · Esc para deselecionar</span>
            </div>
          </div>
        )}

        {/* HUD — canto superior direito */}
        <div className="absolute top-3 right-3 flex flex-col items-end gap-2">
          <ConnectionBadge status={status} />
          {roomCode && hostSecret && (
            <MirrorShare roomCode={roomCode} hostSecret={hostSecret} />
          )}
        </div>
      </div>
    </div>
  )
}
