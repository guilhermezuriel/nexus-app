# Guia de Estilizações — inspiração Excalidraw (para integrar no seu whiteboard Konva)

Este documento consolida as opções de estilização que o Excalidraw oferece (imagens, setas, backgrounds, estilos sketchy) e traz mapeamentos práticos e exemplos para integrar recursos semelhantes no seu projeto (base Konva).

---

## Sumário

- Propriedades de estilo (modelo de dados)
- Fill styles (solid / hachure / cross-hatch / zigzag)
- Stroke styles, roughness e "sketchy"
- Arrowheads e linhas conectadas (bindings)
- Texto e tipografia
- Imagens: upload, onload, resize, bindings
- Backgrounds do canvas
- Mapear para `applyEvent` / Konva (exemplos)
- UI / controles e serialização
- Checklist de implementação

---

## 1. Propriedades de estilo (modelo de dados)

Campos importantes que o Excalidraw mantém — aconselho adotar para `CanvasEvent`/modelo:

- `strokeColor: string` — cor do contorno (#hex)
- `backgroundColor: string | "transparent"` — cor de preenchimento
- `fillStyle: "solid" | "hachure" | "cross-hatch" | "zigzag"` — tipo de preenchimento
- `strokeWidth: number`
- `strokeStyle: "solid" | "dashed" | "dotted"`
- `roughness: number` — 0..1+ (nível de irregularidade sketchy)
- `opacity: number` — 0..100 (ou 0..1 internamente)
- `strokeSharpness | roundness` — controle de cantos ("round" | "sharp" / object)
- `strokeLineDash?: number[]` — dash array para Konva
- `startArrowhead?: string | null`, `endArrowhead?: string | null` — tipos de ponteira
- `seed?: number` — semente para determinismo de rough effects
- `fontFamily`, `fontSize`, `textAlign`, `verticalAlign` — texto
- `imageData?: string` (base64), `width?`, `height?`, `scale?` — imagens
- `groupIds`, `boundElementIds`, `startBinding`, `endBinding` — agrupamento e binding
- `locked`, `draggable`

> Nota: manter `seed` e `roughness` permite reproduzir o mesmo traço/texture entre renders.

---

## 2. Fill styles — como implementar

- `solid` → uso direto de `Konva.Rect/Ellipse/Path` com `fill`.
- `hachure` / `cross-hatch` / `zigzag`:
  - Excalidraw usa `roughjs` para gerar hachure patterns.
  - Opções para Konva:
    - Integrar `roughjs` para gerar paths (SVG) e converter em `Konva.Path` ou `Konva.Line` (muitos segmentos).
    - Pré-render em offscreen canvas via roughjs e usar `fillPatternImage` no `Konva.Shape`.
  - Guarde `seed` e `roughness` para consistência.

Recomendação: criar função `generateFill(element)` que retorna um `Konva.Node[]` (ou `Path`) e cacheá-la por `element.id+seed`.

---

## 3. Stroke styles, roughness e sketchiness

- `strokeStyle` mapping:
  - `solid` → `stroke`
  - `dashed` / `dotted` → `dash` com arrays diferentes (ex.: `dashed: [10,6]`, `dotted: [2,6]`).
- `roughness`:
  - Integrar `roughjs` para gerar curvas com perturbações.
  - Alternativa leve: aplicar jitter aleatório em pontos adicionados à `Konva.Line` (menos preciso).
- `strokeSharpness` / `roundness`: mapear para `lineJoin`, `lineCap` e, para retângulos, `cornerRadius` ou desenhar manualmente.
- `eraser`: usar `globalCompositeOperation: 'destination-out'` nas linhas de borracha.

---

## 4. Arrowheads e linhas conectadas

- Excalidraw gera arrowheads (vários tipos) como polígonos/paths separados e usa `canvasBackgroundColor` para variações outline.
- Tipos comuns: `arrow`, `diamond`, `triangle`, `circle`, `dot`, `bar`, `crowfoot_*`.

Implementação recomendada (Konva):

- Para linhas simples: `Konva.Arrow` (prático, porém limitado para estilos complexos).
- Para controle total: desenhar `Konva.Line` + `Konva.Polygon`/`Konva.Path` para arrowheads.
- Regras:
  - Arrowhead costuma ser renderizado solid (mesmo quando stroke da linha é dashed).
  - Para outline variants (ex.: `triangle_outline`), preencher com `canvasBgColor` e desenhar stroke.
- Binding (seta presa a objeto): manter `boundElementIds` e recalcular ponto final quando alvo se move/resize.

Exemplo breve (pseudocódigo):

```ts
// calcular arrowhead simples (triângulo) em (x1,y1)->(x2,y2)
function makeArrowHead(x1,y1,x2,y2, size) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const p1 = [x2, y2]
  const p2 = [x2 - size * Math.cos(angle - Math.PI/6), y2 - size * Math.sin(angle - Math.PI/6)]
  const p3 = [x2 - size * Math.cos(angle + Math.PI/6), y2 - size * Math.sin(angle + Math.PI/6)]
  return new Konva.Line({ points: [...p1, ...p2, ...p3], closed: true, fill: strokeColor, stroke: strokeColor })
}
```

---

## 5. Texto / tipografia

- Campos: `text`, `fontSize`, `fontFamily`, `textAlign`, `verticalAlign`, `opacity`.
- Use `Konva.Text` com `fontFamily`, `fontSize`, `align`.
- Calcule bounding box para alinhamento; suporte multi-line.
- Serialização: guarde `fontFamily` e `fontSize` no evento.

---

## 6. Imagens

- Excalidraw armazena imagens no elemento com `data` (base64) + `width/height` + `scale` + bindings.

Boas práticas (Konva):

1. `const img = new Image(); img.src = data; img.onload = () => { const k = new Konva.Image({ image: img, x, y, width, height }); layer.add(k) }`.
2. Ao redimensionar, atualizar `width/height` no modelo e reemitir event `move_object`/`resize_object`.
3. Implementar `boundElements` para setas: se uma seta estiver ligada, recalcular índice/ponto final na mudança da imagem.
4. Para performance, usar offscreen canvas para geração de thumbs/patterns, e liberar imagens quando objeto for apagado.

---

## 7. Backgrounds do canvas

- Ter `canvasBackgroundColor` (ou imagem). Usar como referência para arrowhead outlines.
- Para imagem de fundo, desenhar `Konva.Image` abaixo de todas as layers.

---

## 8. Mapear para `applyEvent` (seu renderer atual)

Sugestões imediatas de campos para adicionar a `CanvasEvent` (Typescript):

```ts
interface CanvasEvent {
  type: EventType
  strokeId?: string
  objectId?: string
  x?: number
  y?: number
  x2?: number
  y2?: number
  pressure?: number
  color?: string
  size?: number
  data?: string // image base64
  text?: string
  ts: number

  // novos campos para estilizacao:
  strokeColor?: string
  backgroundColor?: string
  fillStyle?: 'solid' | 'hachure' | 'cross-hatch' | 'zigzag'
  strokeStyle?: 'solid' | 'dashed' | 'dotted'
  roughness?: number
  opacity?: number
  startArrowhead?: string | null
  endArrowhead?: string | null
  fontFamily?: string
  fontSize?: number
  imageWidth?: number
  imageHeight?: number
}
```

No `applyEvent(layer, event, strokeMap, objectMap)`:

- Ao criar shapes, aplique `stroke`, `strokeWidth`, `dash` (se necessário), `opacity: (event.opacity ?? 100) / 100`.
- Para `fillStyle !== 'solid'`, chame `generateRoughFill()` que retorna um `Konva.Path/Group` (gerado por roughjs ou por pattern canvas).
- Para `add_arrow`, além da linha, chame `createArrowhead(...)` e adicione ambos ao layer. Se `draggable` → setAttr `objectId` e `draggable=true`.
- Para `add_image`, tratar `data` assíncrono (onload) e adicionar `Konva.Image`.

Pequeno patch de demonstração (pseudocódigo) que você pode colar em `applyEvent`:

```ts
case 'add_rect': {
  const opts: any = {
    x: Math.min(x1,x2), y: Math.min(y1,y2), width, height,
    stroke: event.strokeColor ?? '#000', strokeWidth: event.size ?? 4,
    opacity: (event.opacity ?? 100) / 100,
    dash: event.strokeStyle === 'dashed' ? [10,6] : event.strokeStyle === 'dotted' ? [2,6] : undefined,
  }
  if (event.fillStyle === 'solid') {
    rect.fill(event.backgroundColor ?? 'transparent')
  } else {
    const fillNodes = generateRoughFillRect(event)
    fillNodes.forEach(n => layer.add(n))
  }
  layer.add(rect)
}
```

---

## 9. UI / controles a adicionar

- Seletores:
  - `Stroke color`, `Fill color`
  - `Stroke width` (range)
  - `Stroke style` (solid/dashed/dotted)
  - `Fill style` (solid/hachure/cross-hatch/zigzag)
  - `Roughness` (slider)
  - `Opacity` (slider)
  - `Arrowhead` (start/end)
  - `Fonte` / `font size`
- Preview ao desenhar: exibir preview do arrowhead / preview do fill hachure.
- Export/Import: garantir que todos os campos (seed, roughness, fillStyle) sejam serializados.

---

## 10. Exemplos de UX e regras vistas no Excalidraw

- Arrowheads são normalmente sólidos mesmo quando o traço é dotted/dashed.
- Para elementos com `backgroundColor: transparent` mas sem conteúdo embutido, Excalidraw às vezes substitui o background por um tom claro para legibilidade (edge case para iframes/embed).
- Export: Excalidraw inclui `fillStyle`, `strokeStyle`, `roughness`, `seed` na serialização do elemento para garantir que re-renderizações reproduzam o mesmo aspecto.

---

## 11. Checklist de implementação (prático)

- [ ] Estender `CanvasEvent` com campos de estilo (ver seção 8).
- [ ] Atualizar `applyEvent` para aplicar `strokeStyle`, `dash`, `opacity`.
- [ ] Integrar `roughjs` para hachure/cross-hatch ou criar gerador simples de pattern.
- [ ] Implementar arrowheads custom (polygons) e binding a objetos.
- [ ] Implementar `add_image` com onload e resize handlers.
- [ ] UI: adicionar controles para `fillStyle`, `strokeStyle`, `roughness`, `arrowheads`.
- [ ] Testes: resize imagem com arrow binding; erase; export/import de estilos; performance de hachure.

---

## 12. Próximos passos que posso executar pra você

- Gerar patch que adiciona `fillStyle`, `strokeStyle`, `opacity` no `CanvasEvent` + adaptar `applyEvent` com mapping básico (solid fills + dash).
- Integrar `roughjs` e implementar um gerador `generateRoughFillRect` e uso no `applyEvent`.
- Implementar arrowhead polygon generator e binding básico entre `add_image` e `add_arrow`.

Diga qual desses quer que eu implemente primeiro e eu aplico as modificações no seu repo (`apply_patch`) e testo o build.
