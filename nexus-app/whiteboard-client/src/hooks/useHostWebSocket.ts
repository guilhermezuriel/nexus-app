import { useCallback, useEffect, useRef, useState } from 'react'
import { BatchEvent, CanvasEvent, WsStatus } from '../lib/types'

interface UseHostWebSocketReturn {
  status: WsStatus
  sendBatch: (events: CanvasEvent[]) => void
  roomCode: string | null
  hostSecret: string | null
}

const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 15000]

/**
 * Hook do host (tablet / slot=primary).
 * 1. Cria a sala via POST /api/rooms
 * 2. Armazena roomCode e hostSecret no localStorage (para o mirror acessar)
 * 3. Abre WebSocket com slot=primary
 * 4. Reconecta automaticamente com backoff em caso de queda
 * 5. Eventos enviados enquanto o WS está fechado são enfileirados e reenviados
 */
export function useHostWebSocket(): UseHostWebSocketReturn {
  const [status, setStatus] = useState<WsStatus>('connecting')
  const [roomCode, setRoomCode] = useState<string | null>(null)
  const [hostSecret, setHostSecret] = useState<string | null>(null)

  const wsRef = useRef<WebSocket | null>(null)
  const pendingQueueRef = useRef<BatchEvent[]>([])
  const reconnectAttemptRef = useRef(0)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const secretRef = useRef<string | null>(null)
  const cancelledRef = useRef(false)

  const flushQueue = useCallback((ws: WebSocket) => {
    while (pendingQueueRef.current.length > 0) {
      const payload = pendingQueueRef.current.shift()!
      ws.send(JSON.stringify(payload))
    }
  }, [])

  const openWs = useCallback((secret: string) => {
    if (cancelledRef.current) return

    const ws = new WebSocket(`/ws/host?secret=${secret}&slot=primary`)
    wsRef.current = ws

    ws.onopen = () => {
      if (cancelledRef.current) { ws.close(); return }
      console.log('[WS Host] Conectado (slot=primary)')
      reconnectAttemptRef.current = 0
      setStatus('open')
      flushQueue(ws)
    }

    ws.onmessage = (e) => {
      console.log('[WS Host] Recebido:', e.data)
    }

    ws.onclose = (e) => {
      if (cancelledRef.current) return
      console.log('[WS Host] Desconectado:', e.code, e.reason)
      setStatus('closed')

      const attempt = reconnectAttemptRef.current
      const delay = RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)]
      reconnectAttemptRef.current = attempt + 1

      console.log(`[WS Host] Reconectando em ${delay}ms (tentativa ${attempt + 1})`)
      reconnectTimerRef.current = setTimeout(() => {
        if (!cancelledRef.current && secretRef.current) {
          setStatus('connecting')
          openWs(secretRef.current)
        }
      }, delay)
    }

    ws.onerror = (e) => {
      console.error('[WS Host] Erro:', e)
    }
  }, [flushQueue])

  useEffect(() => {
    cancelledRef.current = false

    async function init() {
      try {
        const res = await fetch('/api/rooms', { method: 'POST' })
        if (!res.ok) throw new Error(`POST /api/rooms falhou: ${res.status}`)

        const data = await res.json() as { roomCode: string; hostSecret: string }
        console.log('[Host] Sala criada:', data)

        if (cancelledRef.current) return

        secretRef.current = data.hostSecret
        setRoomCode(data.roomCode)
        setHostSecret(data.hostSecret)

        localStorage.setItem('nexus_hostSecret', data.hostSecret)
        localStorage.setItem('nexus_roomCode', data.roomCode)

        openWs(data.hostSecret)
      } catch (err) {
        console.error('[Host] Falha ao inicializar:', err)
        if (!cancelledRef.current) setStatus('closed')
      }
    }

    init()

    return () => {
      cancelledRef.current = true
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current)
        reconnectTimerRef.current = null
      }
      wsRef.current?.close()
    }
  }, [openWs])

  const sendBatch = useCallback((events: CanvasEvent[]) => {
    const payload: BatchEvent = { batch: events }
    const ws = wsRef.current

    if (ws && ws.readyState === WebSocket.OPEN) {
      console.log('[WS Host] Enviando batch:', payload)
      ws.send(JSON.stringify(payload))
    } else {
      console.warn('[WS Host] WS não está aberto — enfileirando batch')
      pendingQueueRef.current.push(payload)
    }
  }, [])

  return { status, sendBatch, roomCode, hostSecret }
}
