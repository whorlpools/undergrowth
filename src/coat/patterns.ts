import { SIZE, hex, type RGB } from './Coat'
import type { Chart } from '../character/rig'

// Starter coats. They are ordinary paint on the ordinary atlas: a player can draw over or erase any of it.
export interface Pattern { name: string; base: string; dark: string; light: string; draw: null | ((part: string, s: number, v: number, n: Noise, side: number) => [number, number]) } // -> [dark, light] amounts
type Noise = (x: number, y: number) => number
const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const noise = (seed: number): Noise => { const h = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453; return s - Math.floor(s) }
  return (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v } }

// s: along the part 0..1. v: distance from its midline 0..1 (head: v is the angle around the nose, 0 = forehead, 1 = chin)
const tabby: Pattern['draw'] = (p, s, v, n, side) => {
  const stripe = (f: number, w: number) => { const q = Math.abs((((f % 1) + 1) % 1) - 0.5) * 2; return ss(1 - w, 1 - w + 0.16, q) }
  if (p === 'torso') { const wob = n(v * 5 + side * 9, s * 7) * 0.9 + v * 0.7
    return [Math.max(stripe(s * 9.5 + wob, 0.36 + 0.2 * n(s * 20, v * 6)) * (1 - ss(0.52, 0.74, v)) * ss(0.02, 0.1, s), 1 - ss(0.045, 0.085, v)), ss(0.7, 0.86, v + 0.12 * n(s * 12, side) + 0.14 * ss(0.62, 0.85, s))] }
  if (p === 'tail') return [Math.max(stripe(s * 7 + n(s * 6, v * 3) * 0.4, 0.42), ss(0.86, 0.9, s)), 0]
  if (p.startsWith('leg')) return [stripe(s * 9 + v * 0.8 + n(s * 5, v * 4), 0.36) * (1 - ss(0.5, 0.95, v)) * ss(0.16, 0.26, s) * (1 - ss(0.68, 0.72, s)), ss(0.69, 0.74, s + 0.03 * n(v * 9, 3))]
  if (p.startsWith('ear')) return [0.55 * ss(0.5, 1, s), 0]
  if (p === 'head') { const m = Math.min(Math.abs(v - 0.03), Math.abs(v - 0.13)) < 0.022 + 0.018 * s ? ss(0.33, 0.42, s) * (1 - ss(0.75, 0.9, s)) : 0, cheek = stripe(v * 7 + s * 1.5, 0.3) * ss(0.44, 0.5, s) * ss(0.36, 0.42, v) * (1 - ss(0.62, 0.68, v))
    return [Math.max(m, cheek), Math.max(ss(0.56, 0.7, v + 0.06 * n(s * 9, 2)), 1 - ss(0.2, 0.28, s))] }
  return [0, 0]
}
const tuxedo: Pattern['draw'] = (p, s, v, n) => {
  const e = 0.09 * (n(s * 14, v * 9) - 0.5)
  if (p === 'torso') return [0, Math.max(ss(0.78, 0.82, v + e), ss(0.5, 0.56, v + e) * ss(0.64, 0.74, s))]
  if (p.startsWith('legF')) return [0, ss(0.6, 0.63, s + e)]
  if (p.startsWith('legH')) return [0, ss(0.66, 0.69, s + e)]
  if (p === 'tail') return [0, ss(0.9, 0.92, s + e)]
  if (p === 'head') return [0, Math.max(ss(0.6, 0.65, v + e), (1 - ss(0.035, 0.05, v)) * (1 - ss(0.46, 0.52, s)), 1 - ss(0.17, 0.21, s + e))]
  return [0, 0]
}
const patched: Pattern['draw'] = (p, s, v, n, side) => {
  const o = p.charCodeAt(p.length - 1) * 3 + side * 13, a = n(s * 4 + o, v * 2.4 + o), b = n(s * 5 + o + 40, v * 2.6), white = p.startsWith('leg') ? ss(0.42, 0.47, s + 0.1 * (b - 0.5)) : p === 'torso' ? ss(0.66, 0.7, v + 0.2 * (b - 0.5)) : p === 'head' ? ss(0.5, 0.54, v + 0.1 * b) : 0
  return [ss(0.53, 0.57, a), white]
}
export const PATTERNS: Pattern[] = [
  { name: 'Ginger tabby', base: '#dd9a57', dark: '#a9562c', light: '#fbeeda', draw: tabby },
  { name: 'Grey tabby', base: '#a39e97', dark: '#4b4a4e', light: '#efebe4', draw: tabby },
  { name: 'Tuxedo', base: '#4a4650', dark: '#322f38', light: '#f7f3ee', draw: tuxedo },
  { name: 'Calico', base: '#e39a4f', dark: '#43393d', light: '#fbf4ea', draw: patched },
  { name: 'Blank', base: '#f1e6d6', dark: '#000000', light: '#ffffff', draw: null },
]

export function drawPattern(pat: Pattern, charts: Record<string, Chart>, outlines: Record<string, [number, number][]>, seed = 1): Uint8ClampedArray {
  const out = new Uint8ClampedArray(SIZE * SIZE * 4); if (!pat.draw) return out
  const n = noise(seed), D = hex(pat.dark), W = hex(pat.light)
  const put = (i: number, d: number, w: number) => { const a = d + w - d * w; if (a <= 0.004) return; for (let c = 0; c < 3; c++) out[i * 4 + c] = (W[c] * w + D[c] * d * (1 - w)) / a; out[i * 4 + 3] = a * 255 }
  for (const [part, pts] of Object.entries(outlines)) {
    const ch = charts[part.replace(/R$/, 'L')], right = /R$/.test(part), cy = right ? SIZE - ch.y : ch.y
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.floor(Math.min(...xs)) - 8, x1 = Math.ceil(Math.max(...xs)) + 8, y0 = Math.max(0, Math.floor(Math.min(...ys)) - 8), y1 = Math.min(SIZE, Math.ceil(Math.max(...ys)) + 8)
    const half = Math.max(...ys.map(y => Math.abs(y - cy))), R = (x1 - x0) / 2 - 8
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { let s: number, v: number, side: number
      if (ch.disc) { const dx = x + 0.5 - ch.x, dy = y + 0.5 - cy; s = Math.hypot(dx, dy) / R; if (s > 1.03) continue; v = Math.abs(Math.atan2(dy, dx)) / Math.PI; side = 0 }
      else { s = (x + 0.5 - ch.x) / (x1 - 8 - ch.x); v = Math.abs(y + 0.5 - cy) / half; side = y > cy ? 1 : 0 }
      const [d, w] = pat.draw(part, Math.min(1, Math.max(0, s)), v, n, side); put(y * SIZE + x, d, w) }
  }
  return out
}
export const patternBase = (p: Pattern): RGB => hex(p.base)
