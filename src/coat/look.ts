import { SIZE, hex, toHex, type RGB } from './Coat'
import { newBody, type Body } from '../character/body'
import sets from './patterns.json'

/** The layers above the base, in the order they are laid down. Each covers the ones before it. */
export const LAYERS = ['second', 'third', 'unders', 'markings'] as const
export type LayerName = (typeof LAYERS)[number]
export interface Layer { pattern: string; colour: RGB }
/** Everything the player chose about how the cat looks. Treat as immutable: make a new one to change anything. */
export interface Look extends Record<LayerName, Layer> { /** Ready-made fur by name, or '' for plain fur in the `base` colour. */ skin: string; base: RGB; /** Inner ears and nose. null leaves their usual colour. */ ears: RGB | null; nose: RGB | null; body: Body }

const PATTERNS = sets as unknown as Record<'patterns' | 'unders' | 'markings', [string, string][]>
export const choices = (l: LayerName) => (l === 'second' || l === 'third' ? PATTERNS.patterns : PATTERNS[l])
/** Where a pattern's picture sits in thumbs.webp. The first picture is a plain cat. */
export const pictures = ['', ...Object.values(PATTERNS).flatMap(l => l.map(p => p[0]))]

const START: Record<LayerName, string> = { second: '#a5562a', third: '#2f2628', unders: '#fdfaf3', markings: '#3c2620' }
export const plain = (base: RGB = [217, 154, 91], skin = ''): Look => ({ skin, base: [...base], ears: null, nose: null, body: newBody(), ...(Object.fromEntries(LAYERS.map(l => [l, { pattern: '', colour: hex(START[l]) }])) as Record<LayerName, Layer>) })
export const sameLook = (a: Look, b: Look) => JSON.stringify(a) === JSON.stringify(b)
/** True when nothing drawn on the coat map differs. */
export const sameFur = (a: Look, b: Look) => sameLook({ ...a, body: b.body }, b)

// ---- saved form. Cats saved before layers existed simply have none.
export type SavedLayers = Partial<Record<LayerName, { pattern: string; colour: string }>>
export const packLayers = (k: Look): SavedLayers => Object.fromEntries(LAYERS.map(l => [l, { pattern: k[l].pattern, colour: toHex(k[l].colour) }]))
export function unpackLook(skin: string, base: string, saved: SavedLayers = {}): Look {
  const o = plain(hex(base), skin)
  for (const l of LAYERS) { const s = saved?.[l]; if (!s) continue
    if (!/^#[0-9a-f]{6}$/i.test(s.colour) || (s.pattern !== '' && !choices(l).some(p => p[0] === s.pattern))) throw new Error('That cat uses a coat pattern this version does not know.')
    o[l] = { pattern: s.pattern, colour: hex(s.colour) } }
  return o
}

export const PINK: RGB = [226, 168, 160]
/** Lays the fur down in order: base, second, third, unders, markings. `fur` is plain white fur whose alpha says where skin shows (nose, inner ears, paw pads). */
export function lay(out: Uint8ClampedArray, look: Look, fur: Uint8ClampedArray, skin: Uint8ClampedArray | null, masks: (Uint8Array | null)[], bareMap: Uint8ClampedArray) {
  const ears = look.ears ?? (skin ? null : PINK), spot = (320 * SIZE + 300) * 4, nose = look.nose ?? [0, 1, 2].map(c => (skin ?? fur)[spot + c]) // with no colour chosen, the nose keeps the coat's own
  const [R, G, B] = look.base, on = LAYERS.map((l, i) => ({ m: masks[i]!, c: look[l].colour })).filter(l => l.m), n = on.length
  for (let i = 0, j = 0; j < SIZE * SIZE; i += 4, j++) {
    const h = (j < (SIZE * SIZE) / 2 ? j : (SIZE - 1 - (j >> 11)) * SIZE + (j & 2047)) * 4, inEar = bareMap[h] / 255, onNose = bareMap[h + 1] / 255 // both sides share one map
    const bare = Math.max(fur[i + 3] / 255, inEar, onNose), light = (fur[i] + fur[i + 1] + fur[i + 2]) / 690
    let r: number, g: number, b: number
    if (skin) { r = skin[i]; g = skin[i + 1]; b = skin[i + 2] } else { const l = light * (1 - bare); r = R * l + fur[i] * bare; g = G * l + fur[i + 1] * bare; b = B * l + fur[i + 2] * bare }
    for (let q = 0; q < n; q++) { const { m, c } = on[q], v = m[m.length > j ? j : (SIZE - 1 - (j >> 11)) * SIZE + (j & 2047)]; if (!v) continue // half-size patterns are the same on both sides
      const a = (v / 255) * (1 - bare); r += (c[0] * light - r) * a; g += (c[1] * light - g) * a; b += (c[2] * light - b) * a }
    if (inEar && ears) { const s = bareMap[h + 2] / 128; r += (ears[0] * s - r) * inEar; g += (ears[1] * s - g) * inEar; b += (ears[2] * s - b) * inEar }
    if (onNose) { const s = bareMap[h + 2] / 128; r += (nose[0] * s - r) * onNose; g += (nose[1] * s - g) * onNose; b += (nose[2] * s - b) * onNose }
    out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 255
  }
}
