// Draws the coat patterns: one grey image per pattern in public/cat/patterns, white where that layer's colour goes.
// Every pattern is worked out on the cat's body in 3D, then written to the coat map, so stripes and patches run
// unbroken over the back and belly. Colour is never stored here, the player chooses it.
//   node tools/patterns.ts            all patterns, thumbnails and patterns.json
//   node tools/patterns.ts --sheet=f  also writes a contact sheet of every pattern on the cat to f
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'
import { build, project, clamp, sstep, COAT, type V3 } from './model.ts'

const W = COAT, H = COAT / 2, OUT = 'public/cat/patterns/', G = build('stand'), B = G.body
const TAU = Math.PI * 2, tail = (r: Record<string, number>) => Array.from({ length: 8 }, (_, i) => (r['tail' + (i + 1)] ?? 0) * (i + 1)).reduce((a, x) => a + x, 0)
const sum = (r: Record<string, number>, q: RegExp) => Object.entries(r).reduce((a, [k, w]) => a + (q.test(k) ? w : 0), 0)

// ---- the left half of the coat map, as places on the body
/** x forward, y out from the midline, z up; then how much each pixel belongs to the tail, head, ears and legs. */
const CH = 11, at = new Float32Array(W * H * CH), src = new Int32Array(W * H).fill(-1)
{ const V = B.pos.map((p, i) => [...p, ...B.nrm[i], tail(B.raw[i]), sum(B.raw[i], /^tail/), sum(B.raw[i], /^(head|eye)/), sum(B.raw[i], /^ear/), sum(B.raw[i], /^(upperarm|forearm|hand|ftoe|thigh|shin|foot|htoe)/)])
  for (let t = 0; t < B.tris.length; t += 3) { const [a, b, c] = [B.tris[t], B.tris[t + 1], B.tris[t + 2]], [A, D, C] = [B.uv[a], B.uv[b], B.uv[c]]; if ((A[1] + D[1] + C[1]) / 3 > H) continue
    const det = (D[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (D[1] - A[1]); if (!det) continue
    for (let y = Math.max(0, Math.floor(Math.min(A[1], D[1], C[1]))); y <= Math.min(H - 1, Math.max(A[1], D[1], C[1])); y++) for (let x = Math.max(0, Math.floor(Math.min(A[0], D[0], C[0]))); x <= Math.min(W - 1, Math.max(A[0], D[0], C[0])); x++) {
      const X = x + 0.5 - A[0], Y = y + 0.5 - A[1], u = (X * (C[1] - A[1]) - (C[0] - A[0]) * Y) / det, v = ((D[0] - A[0]) * Y - X * (D[1] - A[1])) / det; if (u < -1e-3 || v < -1e-3 || u + v > 1.001) continue
      const i = y * W + x; src[i] = i; for (let k = 0; k < CH; k++) at[i * CH + k] = V[a][k] * (1 - u - v) + V[b][k] * u + V[c][k] * v } } }
const inside: number[] = []; for (let i = 0; i < src.length; i++) if (src[i] >= 0) inside.push(i)
{ let q = inside.slice(); for (let n = 0; n < 40; n++) { const next: number[] = []; for (const i of q) { const x = i % W; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < src.length && src[j] < 0) { src[j] = src[i]; next.push(j) } } q = next } } // carry on past the seams

// The hairs of the plain fur, used to fray every edge along the fur's own direction
const hair = new Float32Array(W * H)
{ const c = createCanvas(W, H).getContext('2d'), im = await loadImage('public/cat/coats/White.webp'); c.drawImage(im, 0, 0); const sharp = c.getImageData(0, 0, W, H).data
  const s = createCanvas(W / 16, H / 16).getContext('2d'); s.imageSmoothingQuality = 'high'; s.drawImage(im, 0, 0, W, H, 0, 0, W / 16, H / 16); c.imageSmoothingQuality = 'high'; c.drawImage(s.canvas, 0, 0, W, H); const soft = c.getImageData(0, 0, W, H).data
  for (let i = 0; i < hair.length; i++) hair[i] = clamp((sharp[i * 4 + 1] - soft[i * 4 + 1]) / 30, -1, 1) }

// ---- tools for describing patterns. Distances are in cat units, about half a centimetre.
const hash = (x: number, y: number, z: number, s: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(s, 1103515245); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
const f3 = (t: number) => t * t * (3 - 2 * t)
/** Smooth noise from -1 to 1 */
function noise(x: number, y: number, z: number, s: number) { const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), a = f3(x - X), b = f3(y - Y), c = f3(z - Z); let o = 0; for (let k = 0; k < 8; k++) { const i = k & 1, j = (k >> 1) & 1, l = k >> 2; o += hash(X + i, Y + j, Z + l, s) * (i ? a : 1 - a) * (j ? b : 1 - b) * (l ? c : 1 - c) } return o * 2 - 1 }
const cloud = (x: number, y: number, z: number, size: number, s: number) => noise(x / size, y / size, z / size, s) * 0.65 + noise((x / size) * 2.1, (y / size) * 2.1, (z / size) * 2.1, s + 1) * 0.35

interface At { x: number; y: number; z: number; ny: number; nz: number; nx: number; t: number; tail: number; head: number; ear: number; leg: number; u: number; v: number; right: boolean }
/** Positive inside the pattern, in units from its edge */
type Field = (p: At) => number
interface Pattern { file: string; name: string; field: Field; soft?: number; fray?: number; sides?: boolean; front?: boolean }

const wob = (p: At, size: number, amount: number, s = 7) => cloud(p.x, p.y, p.z, size, s) * amount
const line = (pts: number[][], width: number): Field => p => { let best = 1e9; for (let i = 0; i + 1 < pts.length; i++) { const [ax, ay] = pts[i], [bx, by] = pts[i + 1], dx = bx - ax, dy = by - ay, t = clamp(((p.u - ax) * dx + (p.v - ay) * dy) / (dx * dx + dy * dy)), d = Math.hypot(p.u - ax - dx * t, p.v - ay - dy * t), all = (i + t) / (pts.length - 1); best = Math.min(best, d - (width / 2) * Math.sqrt(Math.max(0, Math.sin(Math.PI * (0.06 + 0.88 * all))))) } return -best / 12 } // drawn on the coat map itself
const any = (...f: number[]) => Math.max(...f), both = (...f: number[]) => Math.min(...f)
/** Bands across a coordinate; `fill` is the share of each step that is dark */
const bands = (c: number, step: number, fill: number) => ((Math.cos((c / step) * TAU) - Math.cos(Math.PI * fill)) * step) / TAU

const foreheadM = [line([[392, 208], [420, 158], [470, 112], [560, 72]], 15), line([[352, 238], [372, 178], [408, 128], [470, 74], [560, 40]], 13)], cheeks = [line([[488, 292], [540, 296], [600, 318], [668, 372]], 13), line([[474, 338], [540, 344], [610, 376], [672, 432]], 13)]
const face: Field = p => (p.head > 0.4 ? any(...[...foreheadM, ...cheeks].map(f => f(p))) : -9)
const legBands: Field = p => (p.leg > 0.35 ? bands(p.z + p.x * 0.12 + wob(p, 7, 1.6), 6.4, 0.42) - (1 - sstep(0.35, 0.8, p.leg)) * 3 - sstep(30, 38, p.z) * 3 - (p.z < 5 ? 1 : 0) : -9)
const tailRings = (step: number, fill: number): Field => p => (p.tail > 0.3 ? any(bands(p.t + wob(p, 8, 0.1), step, fill) * 9, (p.t - 7.5) * 8) - (1 - sstep(0.3, 0.9, p.tail)) * 3 : -9)
const body = (p: At) => 1 - clamp(p.head * 1.4 + p.ear + p.tail * 1.2)

// spots are scattered evenly over the skin, not over the flat map, so they keep one size
type Dot = { p: V3; r: number; k: number }
function scatter(gap: (p: At) => number, seed: number, stretch = 1) {
  const cell = 8, grid = new Map<string, Dot[]>(), key = (x: number, y: number, z: number) => x + ',' + y + ',' + z, near = (x: number, y: number, z: number) => { const o: Dot[] = [], c = [x, y, z].map(q => Math.floor(q / cell)); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) o.push(...(grid.get(key(c[0] + i, c[1] + j, c[2] + k)) ?? [])); return o }
  for (let n = 0; n < 60000; n++) { const i = inside[Math.floor(hash(n, 1, 2, seed) * inside.length)], right = hash(n, 5, 2, seed) > 0.5, p = where(i, right), g = gap(p); if (!g) continue
    const pos: V3 = [p.x * stretch, p.y, p.z]; if (near(...pos).some(d => Math.hypot(d.p[0] - pos[0], d.p[1] - pos[1], d.p[2] - pos[2]) < (g + d.r) / 2)) continue
    const c = key(...(pos.map(q => Math.floor(q / cell)) as V3)); grid.set(c, [...(grid.get(c) ?? []), { p: pos, r: g, k: hash(n, 9, 9, seed) }]) }
  let lastKey = '', last: Dot[] = []
  /** The nearest spot: distance, its spacing, its own random number, and the angle around it */
  return (p: At) => { const x = p.x * stretch, k = key(Math.floor(x / cell), Math.floor(p.y / cell), Math.floor(p.z / cell)); if (k !== lastKey) { lastKey = k; last = near(x, p.y, p.z) } let b: Dot | null = null, m = 1e9; for (const d of last) { const q = Math.hypot(d.p[0] - x, d.p[1] - p.y, d.p[2] - p.z) / d.r; if (q < m) { m = q; b = d } } return b && { d: m * b.r, r: b.r, k: b.k, a: Math.atan2(p.z - b.p[2], x - b.p[0]) } }
}
function where(i: number, right: boolean): At { const o = src[i] * CH, s = right ? -1 : 1; return { x: at[o], y: at[o + 1] * s, z: at[o + 2], nx: at[o + 3], ny: at[o + 4], nz: at[o + 5], t: at[o + 6], tail: at[o + 7], head: at[o + 8], ear: at[o + 9], leg: at[o + 10], u: i % W, v: Math.floor(i / W), right } }

// ---- the patterns
const patches = (seed: number, size: number, bias: number): Field => p => (cloud(p.x, p.y * 1.3, p.z, size, seed) + bias) * size * 0.8 + wob(p, 4, 0.8, seed + 3)
const muzzle: Field = p => (p.head > 0.4 ? both(p.x - 52.5 + wob(p, 5, 1.2) - Math.max(0, p.z - 57) * 1.5, 62 - p.z) : -9)
const bib: Field = p => both(p.x - 24 - Math.max(0, p.z - 40) * 0.25 + wob(p, 7, 2), 53 - p.z + wob(p, 6, 2) - Math.max(0, Math.abs(p.y) - 6) * 1.2, 3 + p.nx * 5 - p.nz * 5)
const belly: Field = p => both(-p.nz * 9 - 2.2 + wob(p, 7, 2), 46 - p.z, p.x + 27, 50 - p.x)
const paws = (f: number, h: number): Field => p => (p.leg > 0.4 ? (p.x > 0 ? f : h) - p.z + wob(p, 5, 1.6) : -9)
const blaze: Field = p => (p.head > 0.4 ? 1.1 + Math.max(0, (p.x - 53) * 0.7) - Math.abs(p.y) + wob(p, 5, 0.6) - Math.max(0, 47 - p.x) * 0.25 : -9)

const spotGap = (p: At) => (p.ear > 0.3 ? 0 : p.head > 0.4 ? 0 : p.tail > 0.5 ? 0 : p.leg > 0.5 && p.z < 30 ? 4 : 5.2)
const rosette = scatter(p => (p.head > 0.35 || p.ear > 0.2 || p.tail > 0.5 ? 0 : p.leg > 0.5 && p.z < 32 ? 4 : 7.6), 21, 0.85), spots = scatter(spotGap, 33, 0.8), specks = scatter(p => 2.1 + hash(Math.round(p.x * 9), Math.round(p.y * 9), Math.round(p.z * 9), 4) * 2.4, 45), freckle = scatter(p => (p.head > 0.6 && p.x > 47 && p.z < 64 ? 1.7 : 0), 57)

const SETS: Record<string, Pattern[]> = {
  patterns: [
    { file: 'stripes', name: 'Tabby stripes', field: p => { const c = p.x + (48 - p.z) * 0.22 + wob(p, 11, 3.4), k = body(p) * (1 - sstep(0.4, 0.9, p.leg) * sstep(38, 30, p.z)); const side = k > 0.3 ? bands(c, 6.2, 0.44 - sstep(43, 34, p.z) * 0.2) + wob(p, 5, 0.75, 13) - (1 - k) * 2 - sstep(24, 34, p.x) * 1.5 : -9; return any(side, k > 0.3 ? 1.5 - Math.abs(p.y) - sstep(47, 50, 100 - p.z) * 9 : -9, legBands(p), tailRings(1.05, 0.46)(p), face(p)) } },
    { file: 'swirls', name: 'Swirled tabby', field: p => { const k = body(p) * (1 - sstep(0.4, 0.9, p.leg) * sstep(38, 30, p.z)), X = p.x + 3 + wob(p, 13, 4), Z = (p.z - 43.5) * 1.75 + wob(p, 13, 4, 19), r = Math.hypot(X, Z), a = Math.atan2(Z, X); const curl = bands(r + (a / TAU) * 9.5 - 1, 9.5, 0.52) - sstep(18, 27, r) * 1.2; return any(k > 0.3 ? curl - (1 - k) * 2 : -9, k > 0.3 ? 1.5 - Math.abs(p.y) - (p.z < 46 ? 9 : 0) : -9, p.leg > 0.35 ? bands(p.z + p.x * 0.15 + wob(p, 8, 2), 9.5, 0.45) - (1 - sstep(0.35, 0.8, p.leg)) * 3 - sstep(28, 36, p.z) * 4 : -9, tailRings(1.6, 0.52)(p), face(p)) } },
    { file: 'rings', name: 'Rings', field: p => any(legBands(p), tailRings(1.05, 0.46)(p)) },
    { file: 'cape', name: 'Cape', field: p => (p.tail > 0.5 ? 6 : p.head > 0.5 || p.ear > 0.3 ? both(p.z - 61 + wob(p, 6, 1.6), 53 - p.x + Math.abs(p.y) * 0.2 + wob(p, 5, 1)) : p.leg > 0.6 && p.z < 38 ? -5 : p.z - 43 + Math.sin(p.x / 7) * 1.4 + wob(p, 8, 3.4)) },
    { file: 'shaded', name: 'Shaded back', soft: 8, fray: 2.5, field: p => (p.tail > 0.5 ? 4 : p.z - (p.head > 0.5 ? 62 : 44) + wob(p, 10, 2)) },
    { file: 'points', name: 'Points', soft: 5, fray: 2, field: p => any((p.ear - 0.25) * 14, p.head > 0.4 ? 10.5 - Math.hypot(p.x - 57, p.y * 1.05, (p.z - 57.5) * 0.95) + wob(p, 7, 1.5) : -9, p.leg > 0.3 ? 17 - p.z + wob(p, 7, 2) : -9, p.tail > 0.2 ? (p.t - 1.6) * 6 : -9) },
    { file: 'dipped', name: 'Dipped', field: p => any(paws(15, 17)(p), p.tail > 0.3 ? (p.t - 5.2 + wob(p, 5, 0.35)) * 7 : -9, p.ear > 0.3 ? p.z - 72 + wob(p, 4, 1) : -9) },
    { file: 'patches', name: 'Big patches', sides: true, field: patches(90, 17, -0.07) },
    { file: 'patches2', name: 'More patches', sides: true, field: patches(149, 15, -0.12) },
    { file: 'tortie', name: 'Tortoiseshell', sides: true, fray: 1.5, field: p => cloud(p.x * 0.8, p.y, p.z, 5.5, 71) * 5 + noise(p.x / 14, p.y / 14, p.z / 14, 73) * 2.4 },
    { file: 'split', name: 'Split', sides: true, field: p => p.y + wob(p, 7, 1.2) },
  ],
  unders: [
    { file: 'locket', name: 'Chest spot', front: true, field: p => (p.head > 0.6 ? -9 : 4.6 - Math.hypot(p.y, (p.z - 39) * 0.8, Math.min(0, p.x - 30)) + wob(p, 5, 1.2)) },
    { file: 'bib', name: 'Bib', front: true, field: p => any(muzzle(p), bib(p)) },
    { file: 'belly', name: 'Belly', field: p => any(belly(p), p.head > 0.5 ? both(54 - p.z, p.x - 46) : -9) },
    { file: 'mittens', name: 'Mittens', field: paws(7, 8) },
    { file: 'tuxedo', name: 'Tuxedo', front: true, field: p => any(muzzle(p), bib(p), belly(p), paws(8, 10)(p)) },
    { file: 'blaze', name: 'Tux and blaze', front: true, field: p => any(muzzle(p), blaze(p), bib(p), belly(p), paws(12, 20)(p)) },
    { file: 'half', name: 'Half and half', front: true, field: p => any(blaze(p), p.head > 0.5 || p.ear > 0.3 ? 58 - p.z + Math.max(0, p.x - 50) * 1.4 - Math.abs(p.y) * 0.4 + wob(p, 5, 1.4) : p.tail > 0.5 ? -9 : 42 - p.z + sstep(12, 26, p.x) * 9 + wob(p, 9, 4)) },
    { file: 'van', name: 'Mostly white', front: true, field: p => (p.tail > 0.4 ? -6 : p.head > 0.5 || p.ear > 0.3 ? any(blaze(p) + 0.6, 63.5 - p.z + Math.max(0, p.x - 50) * 1.2 + wob(p, 5, 1.5)) : both(6, p.x + 26 + wob(p, 7, 3))) },
  ],
  markings: [
    { file: 'rosettes', name: 'Rosettes', sides: true, field: p => { const q = rosette(p); if (!q || p.head > 0.4 || p.ear > 0.3 || p.tail > 0.5) return any(tailRings(1.05, 0.4)(p), p.head > 0.4 ? any(...cheeks.map(f => f(p))) : -9); if (q.r < 5) return q.r * 0.3 - q.d + wob(p, 2.5, 0.5); const R = q.r * (0.33 + 0.06 * q.k), gap = Math.cos(q.a * (q.k > 0.5 ? 2 : 3) + q.k * 40); return 0.85 - Math.abs(q.d - R + wob(p, 3, 0.8, 27)) - Math.max(0, gap - 0.45) * 2.4 } },
    { file: 'spots', name: 'Spots', sides: true, field: p => { const q = spots(p); return any(p.head > 0.4 || p.ear > 0.3 || p.tail > 0.5 || !q ? -9 : q.r * (0.25 + 0.1 * q.k) - q.d + wob(p, 2.5, 0.6), tailRings(1.05, 0.4)(p), p.head > 0.4 ? any(...cheeks.map(f => f(p))) : -9) } },
    { file: 'speckles', name: 'Speckles', sides: true, fray: 0.25, field: p => { const q = specks(p); return q ? 0.12 + 0.42 * q.k ** 2 - q.d : -9 } },
    { file: 'freckles', name: 'Freckles', sides: true, front: true, fray: 0.1, field: p => { const q = freckle(p); return q ? 0.2 + 0.2 * q.k - q.d : -9 } },
    { file: 'ticking', name: 'Ticking', soft: 0.5, fray: 3.4, field: p => -1.7 - (p.head > 0.6 && p.x > 53 ? 1.5 : 0) + wob(p, 9, 0.5) + sstep(34, 48, p.z) * 0.5 },
    { file: 'dorsal', name: 'Back stripe', field: p => (p.ear > 0.3 ? -9 : p.tail > 0.5 ? 1.6 - Math.abs(p.y) - (p.nz < 0 && p.nx > 0 ? 9 : 0) : p.head > 0.5 ? both(1.3 - Math.abs(p.y), p.z - 66) : p.z < 46 ? -9 : 1.8 - Math.abs(p.y) + wob(p, 6, 0.8)) },
    { file: 'tailtip', name: 'Tail tip', field: p => (p.tail > 0.5 ? (p.t - 6.3 + wob(p, 5, 0.3)) * 7 : -9) },
    { file: 'eartips', name: 'Ear tips', field: p => (p.ear > 0.3 ? p.z - 71.5 + wob(p, 4, 1) : -9) },
    { file: 'facelines', name: 'Face stripes', field: p => face(p) },
  ],
}

// ---- drawing them
function draw(q: Pattern) {
  const h = q.sides ? COAT : H, m = new Uint8Array(W * h), soft = q.soft ?? 0.35, fray = q.fray ?? 0.9
  for (let i = 0; i < src.length; i++) if (src[i] >= 0) for (const right of q.sides ? [false, true] : [false]) { const v = sstep(-soft, soft, q.field(where(src[i], right)) + hair[src[i]] * fray); m[right ? (COAT - 1 - Math.floor(i / W)) * W + (i % W) : i] = Math.round(v * 255) }
  return m
}
function save(file: string, m: Uint8Array) { const h = m.length / W, c = createCanvas(W, h).getContext('2d'), d = c.createImageData(W, h); for (let i = 0; i < m.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = m[i]; d.data[i * 4 + 3] = 255 } c.putImageData(d, 0, 0); const b = c.canvas.toBuffer('image/webp', 78); writeFileSync(OUT + file + '.webp', b); return b.length }
/** The cat from the front right wearing one pattern. */
function wear(m: Uint8Array | null, deg: number, w: number, h: number, scale: number, ox: number, oy: number, on: number[], off: number[]) {
  const S = 2, c = createCanvas(w * S, h * S).getContext('2d'), im = c.createImageData(w * S, h * S), z = new Float32Array(w * S * h * S).fill(-1e9), V = B.pos.map(p => project(p, deg)), N = B.nrm.map(p => project(p, deg)), P = V.map(p => [(ox + p[0] * scale) * S, (oy + p[1] * scale) * S])
  for (let t = 0; t < B.tris.length; t += 3) { const [i, j, k] = [B.tris[t], B.tris[t + 1], B.tris[t + 2]], [A, D, C] = [P[i], P[j], P[k]], det = (D[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (D[1] - A[1]); if (!det) continue
    for (let y = Math.max(0, Math.floor(Math.min(A[1], D[1], C[1]))); y <= Math.min(h * S - 1, Math.max(A[1], D[1], C[1])); y++) for (let x = Math.max(0, Math.floor(Math.min(A[0], D[0], C[0]))); x <= Math.min(w * S - 1, Math.max(A[0], D[0], C[0])); x++) {
      const X = x + 0.5 - A[0], Y = y + 0.5 - A[1], u = (X * (C[1] - A[1]) - (C[0] - A[0]) * Y) / det, v = ((D[0] - A[0]) * Y - X * (D[1] - A[1])) / det; if (u < 0 || v < 0 || u + v > 1) continue
      const o = 1 - u - v, d = V[i][2] * o + V[j][2] * u + V[k][2] * v, q = y * w * S + x; if (d < z[q]) continue; z[q] = d
      const U = Math.min(W - 1, Math.floor(B.uv[i][0] * o + B.uv[j][0] * u + B.uv[k][0] * v)); let T = Math.min(COAT - 1, Math.floor(B.uv[i][1] * o + B.uv[j][1] * u + B.uv[k][1] * v)); if (m && T >= m.length / W) T = COAT - 1 - T
      const a = m ? m[T * W + U] / 255 : 0, l = 0.72 + 0.28 * clamp(N[i][2] * o + N[j][2] * u + N[k][2] * v); for (let e = 0; e < 3; e++) im.data[q * 4 + e] = (off[e] + (on[e] - off[e]) * a) * l; im.data[q * 4 + 3] = 255 } }
  c.putImageData(im, 0, 0); const s = createCanvas(w, h).getContext('2d'); s.imageSmoothingQuality = 'high'; s.drawImage(c.canvas, 0, 0, w, h); return s.canvas
}
mkdirSync(OUT, { recursive: true })
const TW = 144, TH = 100, all = Object.entries(SETS).flatMap(([set, l]) => l.map(q => ({ set, ...q }))), n = all.length + 1, thumbs = createCanvas(TW * n, TH).getContext('2d'), sheetFile = process.argv.find(a => a.startsWith('--sheet='))?.slice(8), sheet = sheetFile && createCanvas(1560, Math.ceil(all.length / 2) * 230).getContext('2d')
const FUR = [240, 214, 176], DARK: Record<string, number[]> = { patterns: [158, 84, 42], unders: [255, 252, 244], markings: [62, 42, 40] }, UNDER = [112, 104, 108], pic = (m: Uint8Array | null, q?: Pattern & { set: string }) => wear(m, q?.front ? 62 : 28, TW, TH, 1.12, q?.front ? 62 : 58, 92, DARK[q?.set ?? 'patterns'], q?.set === 'unders' ? UNDER : FUR)
thumbs.drawImage(pic(null), 0, 0)
for (const [i, q] of all.entries()) { const m = draw(q), size = save(q.file, m); thumbs.drawImage(pic(m, q), (i + 1) * TW, 0); console.log(q.file, (size / 1024).toFixed(0) + ' KB')
  if (sheet) { const x = (i % 2) * 780, y = Math.floor(i / 2) * 230; sheet.fillStyle = '#8b9a6e'; sheet.fillRect(x, y, 776, 226); [28, 152, 90, -90].forEach((d, k) => sheet.drawImage(wear(m, d, 195, 226, 1.75, 95, 200, DARK[q.set], q.set === 'unders' ? UNDER : FUR), x + k * 195, y)); sheet.fillStyle = '#fff'; sheet.font = '16px sans-serif'; sheet.fillText(q.name, x + 6, y + 18) } }
writeFileSync(OUT + 'thumbs.webp', thumbs.canvas.toBuffer('image/webp', 88)); if (sheet) writeFileSync(sheetFile!, sheet.canvas.toBuffer('image/png'))
writeFileSync('src/coat/patterns.json', JSON.stringify(Object.fromEntries(Object.entries(SETS).map(([k, l]) => [k, l.map(q => [q.file, q.name])])), null, 1) + '\n')
