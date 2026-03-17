import { useEffect, useRef, useState } from 'react'
import { CanvasEvent, WsStatus } from '../lib/types'

interface UseMirrorWebSocketReturn {
  status: WsStatus
  /** Último batch recebido do servidor — null até o primeiro evento chegar */
  lastBatch: CanvasEvent[] | null
}

/**
 * Hook do mirror (slot=mirror).
 * - Conecta com slot=mirror usando o hostSecret fornecido
 * - Reconecta automaticamente após 2s se a conexão cair
 * - Atualiza lastBatch a cada evento recebido do servidor
 *
 * O servidor envia eventos individualmente (não em batch), então cada mensagem
 * é convertida para um array de um elemento. Snapshots chegam como
 * { type: 'snapshot', events: [...] } e são expandidos diretamente.
 */
export function useMirrorWebSocket(hostSecret: string | null): UseMirrorWebSocketReturn {
  const [status, setStatus] = useState<WsStatus>('connecting')
  const [lastBatch, setLastBatch] = useState<CanvasEvent[] | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true

    if (!hostSecret) {
      setStatus('closed')
      return
    }

    function connect() {
      if (!mountedRef.current) return

      console.log('[WS Mirror] Conectando com slot=mirror...')
      setStatus('connecting')

      const ws = new WebSocket(`/ws/host?secret=${hostSecret}&slot=mirror`)
      wsRef.current = ws

      ws.onopen = () => {
        console.log('[WS Mirror] Conectado (slot=mirror)')
        if (mountedRef.current) setStatus('open')
      }

      ws.onmessage = (e) => {
        if (!mountedRef.current) return
        try {
          const data = JSON.parse(e.data as string)

          // Snapshot: { type: 'snapshot', events: [...] } — late joiner
          if (data.type === 'snapshot' && Array.isArray(data.events)) {
            setLastBatch(data.events as CanvasEvent[])
            return
          }

          // Evento individual: { type: 'stroke_begin' | 'stroke_point' | ... }
          if (data.type) {
            setLastBatch([data as CanvasEvent])
          }
        } catch (err) {
          console.error('[WS Mirror] Erro ao parsear mensagem:', err)
        }
      }

      ws.onclose = (e) => {
        console.log('[WS Mirror] Desconectado:', e.code, e.reason)
        // Ignora se o componente desmontou ou se já existe uma conexão mais nova
        // (evita loop infinito causado pelo StrictMode ou pela lógica de evicção).
        if (!mountedRef.current || wsRef.current !== ws) return

        setStatus('closed')
        reconnectTimerRef.current = setTimeout(connect, 2000)
      }

      ws.onerror = () => {
        // onclose será chamado logo após — a reconexão acontece lá
      }
    }

    connect()

    return () => {
      mountedRef.current = false
      wsRef.current?.close()
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current)
      }
    }
  }, [hostSecret])

  return { status, lastBatch }
}
