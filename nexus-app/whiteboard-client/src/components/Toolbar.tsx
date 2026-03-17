import { useRef } from 'react'
import { FillStyle, ArrowheadType, StyleOptions, Tool } from '../lib/types'

interface ToolbarProps {
  color: string
  size: number
  tool: Tool
  style: StyleOptions
  onColorChange: (color: string) => void
  onSizeChange: (size: number) => void
  onToolChange: (tool: Tool) => void
  onStyleChange: (patch: Partial<StyleOptions>) => void
  onClear: () => void
  onImageUpload: (data: string, width: number, height: number) => void
}

const STROKE_COLORS = [
  { name: 'Preto',    value: '#0f172a' },
  { name: 'Azul',    value: '#2563eb' },
  { name: 'Vermelho',value: '#dc2626' },
  { name: 'Verde',   value: '#16a34a' },
  { name: 'Laranja', value: '#ea580c' },
  { name: 'Branco',  value: '#ffffff' },
]

const FILL_COLORS = [
  { name: 'Transparente', value: 'transparent' },
  { name: 'Preto',        value: '#0f172a' },
  { name: 'Azul',         value: '#bfdbfe' },
  { name: 'Vermelho',     value: '#fecaca' },
  { name: 'Verde',        value: '#bbf7d0' },
  { name: 'Amarelo',      value: '#fef08a' },
  { name: 'Laranja',      value: '#fed7aa' },
  { name: 'Branco',       value: '#ffffff' },
]

// size values that map to fontSize via Math.max(12, size * 4)
const TEXT_SIZE_PRESETS = [
  { label: 'P',  size: 3,  px: 12 },
  { label: 'M',  size: 6,  px: 24 },
  { label: 'G',  size: 9,  px: 36 },
  { label: 'GG', size: 14, px: 56 },
]

const FILL_STYLES: { value: FillStyle; label: string; title: string }[] = [
  { value: 'solid',       label: 'Sólido',   title: 'Sólido' },
  { value: 'hachure',     label: 'Hachura',  title: 'Hachura' },
  { value: 'cross-hatch', label: 'Cruzado',  title: 'Hachura cruzada' },
  { value: 'zigzag',      label: 'Zigzag',   title: 'Zigzag' },
]

const ARROWHEAD_TYPES: { value: ArrowheadType; title: string }[] = [
  { value: 'none',     title: 'Nenhum' },
  { value: 'arrow',    title: 'Seta' },
  { value: 'triangle', title: 'Triângulo' },
  { value: 'dot',      title: 'Ponto' },
  { value: 'bar',      title: 'Barra' },
  { value: 'diamond',  title: 'Diamante' },
]

export function Toolbar({
  color, size, tool, style,
  onColorChange, onSizeChange, onToolChange, onStyleChange, onClear, onImageUpload,
}: ToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const isShape = tool === 'circle' || tool === 'rect'
  const showPropsRow = tool !== 'navigate' && tool !== 'eraser' && tool !== 'image'

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const data = ev.target?.result as string
      const img = new Image()
      img.onload = () => onImageUpload(data, img.naturalWidth, img.naturalHeight)
      img.src = data
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  return (
    <div className="flex flex-col bg-white border-b border-slate-200 select-none" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.05), 0 1px 2px rgba(0,0,0,0.03)' }}>

      {/* ── Linha 1: ferramentas ── */}
      <div className="flex items-center h-12 px-3 gap-0.5">

        {/* Desenho livre */}
        <ToolGroup>
          <ToolBtn active={tool === 'pen'} onClick={() => onToolChange('pen')} title="Caneta (P)">
            <IconPen />
          </ToolBtn>
          <ToolBtn active={tool === 'eraser'} onClick={() => onToolChange('eraser')} title="Borracha (E)">
            <IconEraser />
          </ToolBtn>
        </ToolGroup>

        <Sep />

        {/* Navegação e seleção */}
        <ToolGroup>
          <ToolBtn active={tool === 'navigate'} onClick={() => onToolChange('navigate')} title="Selecionar / Navegar — arrastar para selecionar, scroll para zoom/pan (V)">
            <IconNavigate />
          </ToolBtn>
        </ToolGroup>

        <Sep />

        {/* Formas */}
        <ToolGroup>
          <ToolBtn active={tool === 'arrow'} onClick={() => onToolChange('arrow')} title="Seta">
            <IconArrow />
          </ToolBtn>
          <ToolBtn active={tool === 'circle'} onClick={() => onToolChange('circle')} title="Elipse">
            <IconCircle />
          </ToolBtn>
          <ToolBtn active={tool === 'rect'} onClick={() => onToolChange('rect')} title="Retângulo">
            <IconRect />
          </ToolBtn>
          <div className="relative">
            <ToolBtn active={tool === 'text'} onClick={() => onToolChange('text')} title="Texto">
              <IconText />
            </ToolBtn>
            {tool === 'text' && (
              <div className="absolute top-full left-1/2 -translate-x-1/2 mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-lg shadow-slate-200/60 py-1 min-w-[88px]">
                {TEXT_SIZE_PRESETS.map((p) => (
                  <button
                    key={p.size}
                    onClick={() => onSizeChange(p.size)}
                    className={[
                      'flex items-center justify-between w-full px-3 py-1.5 text-[11px] transition-colors',
                      size === p.size
                        ? 'bg-blue-50 text-blue-600 font-semibold'
                        : 'text-slate-600 hover:bg-slate-50',
                    ].join(' ')}
                  >
                    <span className="font-semibold">{p.label}</span>
                    <span className="text-[10px] text-slate-400 ml-3">{p.px}px</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <ToolBtn active={false} onClick={() => fileInputRef.current?.click()} title="Inserir imagem">
            <IconImage />
          </ToolBtn>
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
        </ToolGroup>

        <Sep />

        {/* Cores do traço */}
        <div className="flex items-center gap-1.5 px-1">
          {STROKE_COLORS.map((c) => (
            <ColorSwatch
              key={c.value}
              color={c.value}
              title={`Traço: ${c.name}`}
              selected={color === c.value}
              onClick={() => onColorChange(c.value)}
            />
          ))}
        </div>

        {/* Espessura — oculta para texto */}
        {tool !== 'text' && (
          <>
            <Sep />
            <div className="flex items-center gap-2 px-1">
              <input
                type="range" min={1} max={20} value={size}
                onChange={(e) => onSizeChange(Number(e.target.value))}
                className="w-24"
                title="Espessura"
              />
              <div
                className="rounded-full bg-slate-700 flex-shrink-0 transition-all"
                style={{ width: Math.max(4, size), height: Math.max(4, size) }}
              />
            </div>
          </>
        )}

        {/* Spacer */}
        <div className="flex-1" />

        {/* Limpar */}
        <button
          onClick={onClear}
          title="Limpar canvas"
          className="flex items-center gap-1.5 px-3 h-8 rounded-lg text-[11px] font-medium text-rose-600 hover:bg-rose-50 hover:text-rose-700 transition-colors"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14H6L5 6" />
            <path d="M10 11v6M14 11v6M9 6V4h6v2" />
          </svg>
          Limpar
        </button>
      </div>

      {/* ── Linha 2: propriedades de estilo ── */}
      {showPropsRow && (
        <div className="flex items-center gap-4 px-4 py-2 bg-slate-50 border-t border-slate-100 overflow-x-auto">

          {/* Cor de preenchimento */}
          {(isShape || tool === 'arrow') && (
            <PropGroup label="Fundo">
              {FILL_COLORS.map((c) =>
                c.value === 'transparent' ? (
                  <button
                    key="transparent"
                    title="Transparente"
                    onClick={() => onStyleChange({ fillColor: 'transparent' })}
                    className={[
                      'relative w-5 h-5 rounded-full border-2 transition-all overflow-hidden flex-shrink-0',
                      style.fillColor === 'transparent'
                        ? 'border-blue-500 ring-2 ring-blue-200 ring-offset-1 scale-110'
                        : 'border-slate-300 hover:scale-110',
                    ].join(' ')}
                  >
                    <svg className="absolute inset-0" viewBox="0 0 20 20">
                      <line x1="3" y1="3" x2="17" y2="17" stroke="#f87171" strokeWidth="2.5" />
                    </svg>
                  </button>
                ) : (
                  <ColorSwatch
                    key={c.value}
                    color={c.value}
                    title={`Fundo: ${c.name}`}
                    selected={style.fillColor === c.value}
                    onClick={() => onStyleChange({ fillColor: c.value })}
                  />
                )
              )}
            </PropGroup>
          )}

          {/* Fill style */}
          {isShape && (
            <PropGroup label="Estilo">
              {FILL_STYLES.map((fs) => (
                <PropBtn
                  key={fs.value}
                  active={style.fillStyle === fs.value}
                  title={fs.title}
                  onClick={() => onStyleChange({ fillStyle: fs.value })}
                >
                  <FillStyleIcon value={fs.value} />
                </PropBtn>
              ))}
            </PropGroup>
          )}

          {/* Roughness */}
          {isShape && (
            <PropGroup label="Rugosidade">
              <input
                type="range" min={0} max={2} step={0.1}
                value={style.roughness}
                onChange={(e) => onStyleChange({ roughness: Number(e.target.value) })}
                className="w-20"
                title={`Rugosidade: ${style.roughness.toFixed(1)}`}
              />
              <span className="text-[10px] font-mono text-slate-400 w-5 text-right flex-shrink-0">
                {style.roughness.toFixed(1)}
              </span>
            </PropGroup>
          )}

          {/* Tipo de traço */}
          {tool !== 'text' && (
            <PropGroup label="Traço">
              <StrokeStyleBtn
                active={style.strokeStyle === 'solid'}
                title="Sólido"
                onClick={() => onStyleChange({ strokeStyle: 'solid' })}
                dashArray="none"
              />
              <StrokeStyleBtn
                active={style.strokeStyle === 'dashed'}
                title="Tracejado"
                onClick={() => onStyleChange({ strokeStyle: 'dashed' })}
                dashArray="5,3"
              />
              <StrokeStyleBtn
                active={style.strokeStyle === 'dotted'}
                title="Pontilhado"
                onClick={() => onStyleChange({ strokeStyle: 'dotted' })}
                dashArray="1.5,4"
              />
            </PropGroup>
          )}

          {/* Pontas de seta */}
          {tool === 'arrow' && (
            <>
              <PropGroup label="Início">
                <ArrowSelect
                  value={style.startArrowhead}
                  options={ARROWHEAD_TYPES}
                  onChange={(v) => onStyleChange({ startArrowhead: v as ArrowheadType })}
                />
              </PropGroup>
              <PropGroup label="Fim">
                <ArrowSelect
                  value={style.endArrowhead}
                  options={ARROWHEAD_TYPES}
                  onChange={(v) => onStyleChange({ endArrowhead: v as ArrowheadType })}
                />
              </PropGroup>
            </>
          )}

          {/* Opacidade — oculta para texto (sempre 100%) */}
          {tool !== 'text' && (
            <PropGroup label="Opacidade">
              <input
                type="range" min={10} max={100} step={5}
                value={style.opacity}
                onChange={(e) => onStyleChange({ opacity: Number(e.target.value) })}
                className="w-20"
                title={`Opacidade: ${style.opacity}%`}
              />
              <span className="text-[10px] font-mono text-slate-400 w-7 text-right flex-shrink-0">
                {style.opacity}%
              </span>
            </PropGroup>
          )}

        </div>
      )}
    </div>
  )
}

/* ─── Primitivos de layout ─── */

function ToolGroup({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center gap-0.5">{children}</div>
}

function Sep() {
  return <div className="w-px h-5 bg-slate-200 mx-2 flex-shrink-0" />
}

function PropGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 flex-shrink-0">
      <span className="text-[9px] font-semibold tracking-widest uppercase text-slate-400 select-none pr-0.5">
        {label}
      </span>
      {children}
    </div>
  )
}

/* ─── Botões ─── */

interface ToolBtnProps {
  active: boolean
  onClick: () => void
  title: string
  children: React.ReactNode
}

function ToolBtn({ active, onClick, title, children }: ToolBtnProps) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={[
        'w-9 h-9 rounded-lg flex items-center justify-center transition-all duration-100',
        active
          ? 'bg-blue-50 text-blue-600 shadow-[inset_0_0_0_1px_#bfdbfe]'
          : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800',
      ].join(' ')}
    >
      {children}
    </button>
  )
}

function PropBtn({
  active, onClick, title, children,
}: {
  active: boolean; onClick: () => void; title: string; children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={[
        'h-7 px-2 rounded-md text-[11px] font-medium transition-all duration-100 whitespace-nowrap',
        active
          ? 'bg-blue-500 text-white shadow-sm'
          : 'bg-white text-slate-500 border border-slate-200 hover:border-slate-300 hover:text-slate-700',
      ].join(' ')}
    >
      {children}
    </button>
  )
}

function StrokeStyleBtn({
  active, onClick, title, dashArray,
}: {
  active: boolean; onClick: () => void; title: string; dashArray: string
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={[
        'w-9 h-7 rounded-md flex items-center justify-center transition-all duration-100',
        active
          ? 'bg-blue-500 shadow-sm'
          : 'bg-white border border-slate-200 hover:border-slate-300',
      ].join(' ')}
    >
      <svg width="22" height="8" viewBox="0 0 22 8">
        <line
          x1="1" y1="4" x2="21" y2="4"
          stroke={active ? '#fff' : '#64748b'}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={dashArray === 'none' ? undefined : dashArray}
        />
      </svg>
    </button>
  )
}

function ArrowSelect({
  value, options, onChange,
}: {
  value: string; options: { value: string; title: string }[]; onChange: (v: string) => void
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 text-[11px] text-slate-600 bg-white border border-slate-200 rounded-md px-2 hover:border-slate-300 focus:outline-none focus:ring-1 focus:ring-blue-300 cursor-pointer"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.title}</option>
      ))}
    </select>
  )
}

/* ─── Color swatch ─── */

function ColorSwatch({
  color, title, selected, onClick,
}: {
  color: string; title: string; selected: boolean; onClick: () => void
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={[
        'w-5 h-5 rounded-full flex-shrink-0 transition-all duration-100',
        color === '#ffffff' ? 'border border-slate-300' : 'border border-white/20',
        selected
          ? 'ring-2 ring-blue-500 ring-offset-1 scale-110'
          : 'hover:scale-110 opacity-80 hover:opacity-100',
      ].join(' ')}
      style={{ backgroundColor: color, boxShadow: selected ? undefined : '0 1px 2px rgba(0,0,0,0.12)' }}
    />
  )
}

/* ─── Fill style icon ─── */

function FillStyleIcon({ value }: { value: FillStyle }) {
  switch (value) {
    case 'solid':
      return <svg width="14" height="14" viewBox="0 0 14 14"><rect x="1" y="1" width="12" height="12" rx="1.5" fill="currentColor" opacity="0.7" /></svg>
    case 'hachure':
      return (
        <svg width="14" height="14" viewBox="0 0 14 14">
          <rect x="1" y="1" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          {[3, 5, 7, 9, 11].map((x) => (
            <line key={x} x1={x} y1="2" x2={x - 2} y2="12" stroke="currentColor" strokeWidth="1" />
          ))}
        </svg>
      )
    case 'cross-hatch':
      return (
        <svg width="14" height="14" viewBox="0 0 14 14">
          <rect x="1" y="1" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          {[3, 6, 9].map((x) => (
            <line key={`v${x}`} x1={x + 1} y1="2" x2={x + 1} y2="12" stroke="currentColor" strokeWidth="0.9" />
          ))}
          {[3, 6, 9].map((y) => (
            <line key={`h${y}`} x1="2" y1={y + 1} x2="12" y2={y + 1} stroke="currentColor" strokeWidth="0.9" />
          ))}
        </svg>
      )
    case 'zigzag':
      return (
        <svg width="14" height="14" viewBox="0 0 14 14">
          <rect x="1" y="1" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <polyline points="2,5 5,3 8,5 11,3" fill="none" stroke="currentColor" strokeWidth="0.9" />
          <polyline points="2,8 5,6 8,8 11,6" fill="none" stroke="currentColor" strokeWidth="0.9" />
          <polyline points="2,11 5,9 8,11 11,9" fill="none" stroke="currentColor" strokeWidth="0.9" />
        </svg>
      )
  }
}

/* ─── Tool icons ─── */

function IconPen() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  )
}

function IconEraser() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 20H7L3 16l10-10 7 7-1.5 1.5" />
      <path d="M6 18l11-11" />
    </svg>
  )
}

function IconNavigate() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <polyline points="5 9 2 12 5 15" />
      <polyline points="9 5 12 2 15 5" />
      <polyline points="15 19 12 22 9 19" />
      <polyline points="19 9 22 12 19 15" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <line x1="12" y1="2" x2="12" y2="22" />
    </svg>
  )
}

function IconArrow() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <line x1="5" y1="19" x2="19" y2="5" />
      <polyline points="9 5 19 5 19 15" />
    </svg>
  )
}

function IconCircle() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <circle cx="12" cy="12" r="9" />
    </svg>
  )
}

function IconRect() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
      <rect x="3" y="5" width="18" height="14" rx="2" />
    </svg>
  )
}

function IconText() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
      <path d="M4 7V4h16v3" />
      <line x1="12" y1="4" x2="12" y2="20" />
      <line x1="8" y1="20" x2="16" y2="20" />
    </svg>
  )
}

function IconImage() {
  return (
    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
    </svg>
  )
}
