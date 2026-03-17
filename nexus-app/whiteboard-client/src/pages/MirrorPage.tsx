import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Konva from 'konva'

import { Canvas } from '../components/Canvas'
import { ConnectionBadge } from '../components/ConnectionBadge'
import { useMirrorWebSocket } from '../hooks/useMirrorWebSocket'
import { applyEvent } from '../lib/canvasRenderer'

export default function MirrorPage() {
  const [searchParams] = useSearchParams()

  const hostSecret =
    searchParams.get('secret') ?? localStorage.getItem('nexus_hostSecret')
  const roomCode =
    searchParams.get('room') ?? localStorage.getItem('nexus_roomCode')

  const layerRef = useRef<Konva.Layer>(null)
  const strokeMapRef = useRef<Map<string, Konva.Line>>(new Map())
  const objectMapRef = useRef<Map<string, Konva.Node>>(new Map())

  const { status, lastBatch } = useMirrorWebSocket(hostSecret)

  useEffect(() => {
    if (!lastBatch || !layerRef.current) return
    const layer = layerRef.current
    for (const event of lastBatch) {
      applyEvent(layer, event, strokeMapRef.current, objectMapRef.current)
    }
  }, [lastBatch])

  const [noSecret] = useState(!hostSecret)

  if (noSecret) {
    return (
      <div className="flex items-center justify-center w-screen h-screen bg-slate-50">
        <div className="flex flex-col items-center gap-6 max-w-sm px-8 py-10 text-center">
          {/* Icon */}
          <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center">
            <svg className="w-7 h-7 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
              <rect x="2" y="3" width="20" height="14" rx="2" />
              <path d="M8 21h8M12 17v4" />
              <path d="M9 10l2 2 4-4" />
            </svg>
          </div>

          <div className="space-y-2">
            <h1 className="text-base font-semibold text-slate-800">Nexus Mirror</h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              Nenhuma sessão encontrada. Abra a página do tablet primeiro, ou acesse via link com{' '}
              <code className="text-[11px] font-mono bg-slate-100 px-1.5 py-0.5 rounded text-slate-600">
                ?secret=…
              </code>
            </p>
          </div>

          <a
            href="/"
            className="
              inline-flex items-center gap-2 px-4 py-2
              bg-blue-500 text-white rounded-lg
              text-sm font-medium
              hover:bg-blue-600 active:scale-95
              transition-all duration-150
            "
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d="M12 20h9M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
            </svg>
            Ir para o Tablet
          </a>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col w-screen h-screen overflow-hidden">
      <div className="relative flex-1 overflow-hidden">
        <Canvas layerRef={layerRef} readonly />

        {/* HUD — canto superior direito */}
        <div className="absolute top-3 right-3 flex flex-col items-end gap-2 pointer-events-none">
          <ConnectionBadge status={status} />

          {roomCode && (
            <div className="
              inline-flex items-center gap-1.5 px-3 py-1.5
              rounded-full bg-white/90 backdrop-blur-sm
              border border-slate-200/80 shadow-sm
              text-[11px] text-slate-500 font-medium
            ">
              <span className="text-slate-400">Sala</span>
              <span className="font-mono font-semibold text-slate-700">{roomCode}</span>
            </div>
          )}
        </div>

        {/* Marca d'água */}
        <div className="absolute bottom-4 left-4 pointer-events-none">
          <span className="text-[10px] font-semibold tracking-[0.2em] uppercase text-slate-300 select-none">
            Nexus Mirror
          </span>
        </div>
      </div>
    </div>
  )
}
