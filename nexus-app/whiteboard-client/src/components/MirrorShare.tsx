import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'

interface MirrorShareProps {
  hostSecret: string
  roomCode: string
}

export function MirrorShare({ hostSecret, roomCode }: MirrorShareProps) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const mirrorUrl = `${window.location.origin}/mirror?secret=${hostSecret}&room=${roomCode}`

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(mirrorUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      const el = document.getElementById('mirror-url-input') as HTMLInputElement | null
      el?.select()
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="Compartilhar mirror"
        className="
          inline-flex items-center gap-1.5 px-3 py-1.5
          rounded-full bg-white/90 backdrop-blur-sm
          border border-slate-200/80 shadow-sm
          text-[11px] font-medium text-slate-600
          hover:bg-white hover:border-slate-300 hover:text-slate-800
          transition-all duration-150 pointer-events-auto
        "
      >
        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <path d="M14 14h2v2h-2zM18 14h3M14 18v3M18 18h3v3h-3zM18 18v-2" strokeLinecap="round" />
        </svg>
        Mirror
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ backgroundColor: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(4px)' }}
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false) }}
        >
          <div
            className="bg-white rounded-2xl w-[320px] overflow-hidden"
            style={{ boxShadow: '0 24px 48px -12px rgba(0,0,0,0.25), 0 0 0 1px rgba(0,0,0,0.06)' }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 pt-5 pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Abrir Mirror</h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Sala <span className="font-mono font-semibold text-slate-600">{roomCode}</span>
                </p>
              </div>
              <button
                onClick={() => setOpen(false)}
                aria-label="Fechar"
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* QR Code */}
            <div className="flex justify-center px-5 pb-4">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                <QRCodeSVG value={mirrorUrl} size={196} level="M" marginSize={0} />
              </div>
            </div>

            {/* Instrução */}
            <p className="text-center text-[11px] text-slate-400 px-6 pb-4">
              Escaneie com a câmera ou copie o link abaixo
            </p>

            {/* URL + Copiar */}
            <div className="flex gap-2 px-5 pb-5">
              <input
                id="mirror-url-input"
                readOnly
                value={mirrorUrl}
                onClick={(e) => (e.target as HTMLInputElement).select()}
                className="
                  flex-1 min-w-0 text-[10px] font-mono text-slate-500
                  bg-slate-50 border border-slate-200 rounded-lg
                  px-2.5 py-2 truncate
                  focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-300
                  cursor-text
                "
              />
              <button
                onClick={handleCopy}
                className={[
                  'px-3 py-2 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-all duration-200',
                  copied
                    ? 'bg-emerald-500 text-white'
                    : 'bg-blue-500 text-white hover:bg-blue-600 active:scale-95',
                ].join(' ')}
              >
                {copied ? '✓ Copiado' : 'Copiar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
