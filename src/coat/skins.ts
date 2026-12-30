import { SIZE, type RGB } from './Coat'

// Ready-made fur, laid underneath the player's painting. Erasing paint always brings this fur back.
const urls = (base: string, f: string) => { const kept = window.__cat?.coats?.[f]; return kept ? 'data:image/webp;base64,' + kept : `${base}coats/${f}.webp` }
const recent = new Map<string, Uint8ClampedArray>()

/** `tint` recolours the plain white fur, leaving the nose, mouth, inner ears and paw pads alone. */
export async function loadSkin(base: string, name: string, tint: RGB): Promise<Uint8ClampedArray> {
  const file = name || 'White'; let px = recent.get(file)
  if (!px) {
    const img = new Image(), src = urls(base, file)
    if (src.startsWith('data:')) { img.src = src; await img.decode() } else { const r = await fetch(src); if (!r.ok) throw new Error(`Could not load that coat (${r.status})`); const u = URL.createObjectURL(await r.blob()); img.src = u; await img.decode(); URL.revokeObjectURL(u) }
    const c = document.createElement('canvas'); c.width = c.height = SIZE; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0); px = g.getImageData(0, 0, SIZE, SIZE).data; c.width = c.height = 0
    recent.set(file, px); while (recent.size > 2) recent.delete(recent.keys().next().value!)
  }
  if (name) return px
  const out = new Uint8ClampedArray(px.length)
  for (let i = 0; i < px.length; i += 4) { const r = px[i], g = px[i + 1], b = px[i + 2], hi = Math.max(r, g, b), lo = Math.min(r, g, b), k = Math.min(1, Math.max(0, ((hi - lo) / (hi || 1) - 0.13) * 9, (165 - hi) / 25)), l = (r + g + b) / 690
    out[i] = tint[0] * l * (1 - k) + r * k; out[i + 1] = tint[1] * l * (1 - k) + g * k; out[i + 2] = tint[2] * l * (1 - k) + b * k; out[i + 3] = 255 }
  return out
}
