import { SIZE } from './Coat'
import { LAYERS, lay, type Look } from './look'

// Loads fur and patterns. They lie underneath the player's painting, so erasing paint always brings them back.
const url = (base: string, kind: 'coats' | 'patterns', f: string) => { const kept = window.__cat?.[kind]?.[f]; return kept ? 'data:image/webp;base64,' + kept : `${base}${kind}/${f}.webp` }
export const picture = url

async function pixels(src: string) {
  const img = new Image()
  if (src.startsWith('data:')) { img.src = src; await img.decode() } else { const r = await fetch(src); if (!r.ok) throw new Error(`Could not load that coat (${r.status})`); const u = URL.createObjectURL(await r.blob()); img.src = u; await img.decode(); URL.revokeObjectURL(u) }
  const c = document.createElement('canvas'); c.width = SIZE; c.height = img.naturalHeight; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0); const px = g.getImageData(0, 0, SIZE, c.height).data; c.width = c.height = 0; return px
}
/** Remembers the last few results, so changing a colour never loads anything. Phones have little memory to spare. */
const memory = <T>(max: number, make: (key: string) => Promise<T>) => { const kept = new Map<string, Promise<T>>()
  return (key: string) => { const p = kept.get(key) ?? make(key); kept.delete(key); kept.set(key, p); p.catch(() => kept.delete(key)); while (kept.size > max) kept.delete(kept.keys().next().value!); return p } }

const fur = memory(1, async src => { const px = await pixels(src) // marks the nose, mouth, inner ears and paw pads, which keep their own colour
  for (let i = 0; i < px.length; i += 4) { const hi = Math.max(px[i], px[i + 1], px[i + 2]), lo = Math.min(px[i], px[i + 1], px[i + 2]); px[i + 3] = 255 * Math.min(1, Math.max(0, ((hi - lo) / (hi || 1) - 0.13) * 9, (165 - hi) / 25)) } return px })
const skin = memory(1, pixels)
const skinMap = memory(1, pixels)
const mask = memory(6, async src => { const px = await pixels(src), m = new Uint8Array(px.length / 4); for (let i = 0; i < m.length; i++) m[i] = px[i * 4]; return m })

/** Gets everything a look needs, then returns the function that draws it. */
export async function loadLook(base: string, look: Look) {
  const [f, bare, s, ...m] = await Promise.all([fur(url(base, 'coats', 'White')), skinMap(url(base, 'coats', 'bare')), look.skin ? skin(url(base, 'coats', look.skin)) : null, ...LAYERS.map(l => (look[l].pattern ? mask(url(base, 'patterns', look[l].pattern)) : null))] as const)
  return (out: Uint8ClampedArray) => lay(out, look, f, s, m as (Uint8Array | null)[], bare)
}
