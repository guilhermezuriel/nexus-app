import { useEffect, useRef, useState } from 'react'
import { Stage, Layer } from 'react-konva'
import type Konva from 'konva'
import type { KonvaEventObject } from 'konva/lib/Node'

interface CanvasProps {
  stageRef?: React.RefObject<Konva.Stage | null>
  layerRef: React.RefObject<Konva.Layer | null>
  readonly?: boolean
  onDown?: (e: KonvaEventObject<PointerEvent>) => void
  onMove?: (e: KonvaEventObject<PointerEvent>) => void
  onUp?: (e: KonvaEventObject<PointerEvent>) => void
  onWheel?: (e: KonvaEventObject<WheelEvent>) => void
}

export function Canvas({
  stageRef,
  layerRef,
  readonly = false,
  onDown,
  onMove,
  onUp,
  onWheel,
}: CanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      setDimensions({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      })
    })

    observer.observe(el)
    setDimensions({ width: el.offsetWidth, height: el.offsetHeight })
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={containerRef}
      className="w-full h-full [&_canvas]:touch-none"
      style={{
        touchAction: 'none',
        backgroundColor: '#fafafa',
        backgroundImage:
          'radial-gradient(circle, #cbd5e1 1px, transparent 1px)',
        backgroundSize: '28px 28px',
      }}
    >
      <Stage
        ref={stageRef as any}
        width={dimensions.width}
        height={dimensions.height}
        listening={!readonly}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onWheel={onWheel}
      >
        <Layer ref={layerRef as any} />
      </Stage>
    </div>
  )
}
