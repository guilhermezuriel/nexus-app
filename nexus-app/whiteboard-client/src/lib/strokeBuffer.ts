import { CanvasEvent } from './types'

export type FlushCallback = (events: CanvasEvent[]) => void

/**
 * Acumula eventos de stroke e os envia em batches via requestAnimationFrame (~16ms).
 * Isso evita enviar um evento por pointermove (pode ser centenas por segundo)
 * e garante que o WS receba pacotes eficientes.
 */
export class StrokeBuffer {
  private pending: CanvasEvent[] = []
  private rafId: number | null = null
  private onFlush: FlushCallback

  constructor(onFlush: FlushCallback) {
    this.onFlush = onFlush
    this.scheduleFlush()
  }

  /** Adiciona um evento ao buffer — será enviado no próximo frame */
  add(event: CanvasEvent): void {
    this.pending.push(event)
  }

  /** Força o flush imediato (usado no stroke_end para garantir envio) */
  flushNow(): void {
    if (this.pending.length > 0) {
      const events = this.pending.splice(0)
      this.onFlush(events)
    }
  }

  private scheduleFlush(): void {
    this.rafId = requestAnimationFrame(() => {
      this.flushNow()
      this.scheduleFlush() // agenda o próximo frame
    })
  }

  /** Chama ao desmontar o componente para cancelar o loop de rAF */
  destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }
}
