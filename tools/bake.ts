// Turns the posed model into the game's 2D cat: rig/<pose>-<dir>.json (flat meshes, coat coordinates, weights),
// the shading and outline drawings in art/, and the coats.
//   node tools/bake.ts            meshes + skeleton only (never touches artwork)
//   node tools/bake.ts --art      also redraws art/ from the model. Overwrites files there.
//   node tools/bake.ts --coats    converts the coats in source/cat-model/coats to the game's coat map
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'
import { build, project, DIRS, COAT, PITCH, clamp, sstep, type Mesh, type Posed } from './model.ts'

const ART = 1024, SCALE = 6, OX = 512, OY = 800, SKIRT = 14
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7), wantArt = process.argv.includes('--art')
const INK = [52, 36, 38]

// Back-to-front order of parts per direction. Edit freely: this is the only place draw order lives.
const ORDER: Record<string, Record<string, string[]>> = {
  stand: {
    E: ['legHL', 'legFL', 'tip', 'tail', 'torso', 'legHR', 'legFR', 'earL', 'head', 'earR'],
    SE: ['tip', 'tail', 'legHL', 'legFL', 'torso', 'legHR', 'legFR', 'earL', 'head', 'earR'],
    S: ['tip', 'tail', 'legHL', 'legHR', 'torso', 'legFL', 'legFR', 'head', 'earL', 'earR'],
    NE: ['legFL', 'earL', 'head', 'earR', 'legHL', 'torso', 'legFR', 'legHR', 'tail', 'tip'],
    N: ['legFL', 'legFR', 'head', 'earL', 'earR', 'torso', 'legHL', 'legHR', 'tail', 'tip'],
  },
  sit: {
    E: ['legHL', 'legFL', 'tip', 'tail', 'torso', 'legFR', 'legHR', 'earL', 'head', 'earR'],
    SE: ['tip', 'tail', 'legHL', 'legFL', 'torso', 'legHR', 'legFR', 'earL', 'head', 'earR'],
    S: ['tip', 'tail', 'torso', 'legHL', 'legHR', 'legFL', 'legFR', 'head', 'earL', 'earR'],
    NE: ['legFL', 'legFR', 'legHL', 'earL', 'head', 'earR', 'torso', 'legHR', 'tail', 'tip'],
    N: ['legFL', 'legFR', 'legHL', 'legHR', 'head', 'earL', 'earR', 'torso', 'tail', 'tip'],
  },
}
const NAMES = ['torso', 'head', 'tail', 'tip', 'earL', 'earR', 'legFL', 'legFR', 'legHL', 'legHR']
// The model's body is one unbroken skin. It is cut into parts so near legs can pass in front of far ones. Parts
// overlap by a few units and carry the same skin there, so a joint never opens and a marking never breaks at it.
const OVER: Record<string, number> = { torso: 3, head: 5, tail: 4, tip: 4, ear: 2.5, leg: 3 }
const over = (n: string) => OVER[n] ?? OVER[n.slice(0, 3)]
const OWN: Record<string, RegExp> = { head: /^(head|eye.)$/, tail: /^tail[123]/, tip: /^tail[4-8]/, earL: /^earL/, earR: /^earR/, legFL: /^(upperarm|forearm|hand|ftoe)L/, legFR: /^(upperarm|forearm|hand|ftoe)R/, legHL: /^(thigh|shin|foot|htoe)L/, legHR: /^(thigh|shin|foot|htoe)R/ }

/** Which part each vertex belongs to, and how far it is over the skin from every other part. */
function regions(m: Mesh) {
  const weld = new Map<string, number>(), id = m.pos.map(p => { const k = p.map(x => Math.round(x * 500)).join(); let i = weld.get(k); if (i === undefined) weld.set(k, (i = weld.size)); return i })
  const label: string[] = [], P: number[][] = []; m.pos.forEach((p, i) => { P[id[i]] = p; label[id[i]] = Object.keys(OWN).find(n => Object.entries(m.raw[i]).reduce((a, [b, w]) => a + (OWN[n].test(b) ? w : 0), 0) > 0.5) ?? 'torso' })
  const near: Map<number, number>[] = P.map(() => new Map()); for (let t = 0; t < m.tris.length; t += 3) for (let k = 0; k < 3; k++) { const a = id[m.tris[t + k]], b = id[m.tris[t + (k + 1) % 3]]; if (a === b) continue; const d = Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]); near[a].set(b, d); near[b].set(a, d) }
  const far: Record<string, number[]> = {}
  for (const n of NAMES) { const d: number[] = P.map((_, i) => (label[i] === n ? 0 : 1e9)), q = d.flatMap((x, i) => (x ? [] : [i])); for (let h = 0; h < q.length; h++) for (const [b, l] of near[q[h]]) if (d[q[h]] + l < d[b] - 1e-6 && d[q[h]] + l < 9) { d[b] = d[q[h]] + l; q.push(b) } far[n] = id.map(i => d[i]) }
  return { label: id.map(i => label[i]), far }
}

interface Vtx { x: number; y: number; d: number; u: number; v: number; nx: number; ny: number; nz: number; fade: number; w: Record<string, number>; ease?: (v: Vtx) => number; ink?: number }
interface M { name: string; v: Vtx[]; skirt: number[]; tris: number[] }
const place = (m: Mesh, deg: number): Vtx[] => m.pos.map((p, i) => { const q = project(p, deg), n = project(m.nrm[i], deg); return { x: OX + q[0] * SCALE, y: OY + q[1] * SCALE, d: q[2] * SCALE, u: m.uv[i]?.[0] ?? -1, v: m.uv[i]?.[1] ?? -1, nx: n[0], ny: n[1], nz: n[2], fade: 1, w: m.w[i] } })
const area = (V: Vtx[], a: number, b: number, c: number) => (V[b].x - V[a].x) * (V[c].y - V[a].y) - (V[c].x - V[a].x) * (V[b].y - V[a].y)
/** Slender parts turn a long way. Easing their relief towards the bone keeps their drawn edge an edge as they turn. */
function easing(G: Posed, reg: ReturnType<typeof regions>, deg: number) {
  const at = new Map(G.bones.map(b => { const q = project(b.rest, deg); return [b.name, [OX + q[0] * SCALE, OY + q[1] * SCALE, q[2] * SCALE] as number[]] })), line = (n: string) => (n === 'tail' || n === 'tip' ? [1, 2, 3, 4, 5].map(i => 'tail' + i) : n.startsWith('leg') ? [0, 1, 2, 3].map(i => n.slice(3) + i) : [])
  const D = Math.abs(deg) === 90 ? 0.6 : 0.15 // depth counts for little here, so neighbours on the page also agree about depth
  return (i: number) => { const L = line(reg.label[i]).map(n => at.get(n)!), k = sstep(0, 7, reg.far.torso[i]); if (!L.length || !k) return undefined
    return (v: Vtx) => { let best = 1e18, d = v.d; for (let q = 0; q < L.length - 1; q++) { const [a, b] = [L[q], L[q + 1]], e = [b[0] - a[0], b[1] - a[1], (b[2] - a[2]) * D], p = [v.x - a[0], v.y - a[1], (v.d - a[2]) * D], t = Math.min(q === L.length - 2 ? 1.6 : 1, Math.max(0, (p[0] * e[0] + p[1] * e[1] + p[2] * e[2]) / (e[0] ** 2 + e[1] ** 2 + e[2] ** 2 || 1))), r = (p[0] - e[0] * t) ** 2 + (p[1] - e[1] * t) ** 2 + (p[2] - e[2] * t) ** 2; if (r < best) { best = r; d = a[2] + (b[2] - a[2]) * t } }
      return v.d + (d - v.d) * k } }
}
let FRONT = 0 // sign of the projected area of a triangle that faces the viewer

function part(name: string, V: Vtx[], T: number[][], skirted = true): M {
  const live = T.filter(t => area(V, t[0], t[1], t[2]) * FRONT > 0.02).sort((a, b) => V[a[0]].d + V[a[1]].d + V[a[2]].d - V[b[0]].d - V[b[1]].d - V[b[2]].d)
  // weld by position to find true boundary edges, then extrude a skirt so outlines have mesh under them
  const key = (i: number) => Math.round(V[i].x * 20) + ',' + Math.round(V[i].y * 20) + ',' + Math.round(V[i].d * 4), all = [...V]
  const E = new Map<string, [number, number, number]>()
  for (const t of live) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], ka = key(a), kb = key(b); if (ka === kb) continue; const q = ka < kb ? ka + '|' + kb : kb + '|' + ka, e = E.get(q); e ? e[2]++ : E.set(q, [a, b, 1]) }
  const out = new Map<string, { i: number; nx: number; ny: number }>(), edges = skirted ? [...E.values()].filter(e => e[2] === 1) : []
  for (const [a, b] of edges) { const dx = V[b].x - V[a].x, dy = V[b].y - V[a].y, l = Math.hypot(dx, dy) || 1; for (const i of [a, b]) { const k = key(i), o = out.get(k) ?? { i, nx: 0, ny: 0 }; o.nx += (FRONT * dy) / l; o.ny -= (FRONT * dx) / l; out.set(k, o) } }
  const ext = new Map<string, number>(); for (const [k, o] of out) { const l = Math.hypot(o.nx, o.ny); if (l < 0.05) continue; const s = V[o.i]; ext.set(k, all.length); all.push({ ...s, x: s.x + (o.nx / l) * SKIRT, y: s.y + (o.ny / l) * SKIRT }) }
  const sk: number[][] = []; for (const [a, b] of edges) { const p = ext.get(key(a)), q = ext.get(key(b)); if (p === undefined || q === undefined) continue; sk.push([a, p, b], [b, p, q]) }
  const used = new Map<number, number>(), v: Vtx[] = [], re = (i: number) => { let k = used.get(i); if (k === undefined) { used.set(i, (k = v.length)); v.push(all[i]) } return k }
  return { name, v, skirt: sk.flat().map(re), tris: live.flat().map(re) }
}
function overlay(name: string, box: number[], depth: number, bone: string): M { // flat grid carrying ink only
  const v: Vtx[] = [], t: number[] = [], n = 4
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) v.push({ x: box[0] + ((box[2] - box[0]) * j) / n, y: box[1] + ((box[3] - box[1]) * i) / n, d: depth, u: -1, v: -1, nx: 0, ny: 0, nz: 1, fade: 1, w: { [bone]: 1 } })
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j; t.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1) }
  return { name, v, skirt: [], tris: t }
}

// ------------------------------------------------------------------ drawing
type P2 = [number, number]
const noise1 = (x: number) => { const h = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s) }, i = Math.floor(x), f = x - i; return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f) }
function ribbon(c: SKRSContext2D, pts: P2[], width: (t: number) => number, style: string) {
  if (pts.length < 2) return
  const L: P2[] = [], R: P2[] = []
  pts.forEach((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, w = width(i / (pts.length - 1)) / 2; L.push([p[0] - ((b[1] - a[1]) / l) * w, p[1] + ((b[0] - a[0]) / l) * w]); R.push([p[0] + ((b[1] - a[1]) / l) * w, p[1] - ((b[0] - a[0]) / l) * w]) })
  c.fillStyle = style; c.beginPath(); [...L, ...R.reverse()].forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.closePath(); c.fill()
}
/** Fills `put` for every pixel of every triangle, back to front, or nearest first when given a depth buffer. */
function scan(V: Vtx[], T: number[], k: number, put: (i: number, w: number[], t: number[], d: number) => void, zbuf?: Float32Array) {
  const N = ART * k
  for (let t = 0; t < T.length; t += 3) { const I = [T[t], T[t + 1], T[t + 2]], [a, b, c] = I.map(i => V[i]), D = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y); if (!D) continue
    for (let y = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y) * k)); y <= Math.min(N - 1, Math.max(a.y, b.y, c.y) * k); y++) for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x) * k)); x <= Math.min(N - 1, Math.max(a.x, b.x, c.x) * k); x++) {
      const X = (x + 0.5) / k, Y = (y + 0.5) / k, u = ((X - a.x) * (c.y - a.y) - (c.x - a.x) * (Y - a.y)) / D, v = ((b.x - a.x) * (Y - a.y) - (X - a.x) * (b.y - a.y)) / D; if (u < -1e-3 || v < -1e-3 || u + v > 1.001) continue
      const w = 1 - u - v, d = a.d * w + b.d * u + c.d * v, i = y * N + x; if (zbuf) { if (d < zbuf[i]) continue; zbuf[i] = d } put(i, [w, u, v], I, d) } }
}
function contours(id: Uint8Array): P2[][] { // every outer boundary, traced and smoothed
  const left = id.slice(), all: P2[][] = [], D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
  for (let st = left.indexOf(1); st >= 0; st = left.indexOf(1, st)) {
    const q = [st], own = new Uint8Array(id.length); own[st] = 1; left[st] = 0; for (let h = 0; h < q.length; h++) for (const e of [1, -1, ART, -ART]) { const j = q[h] + e; if (left[j]) { left[j] = 0; own[j] = 1; q.push(j) } }
    if (q.length < 60) continue
    const at = (x: number, y: number) => x >= 0 && y >= 0 && x < ART && y < ART && own[y * ART + x]
    let x = st % ART, y = Math.floor(st / ART), d = 0; const x0 = x, y0 = y, p: P2[] = []
    for (let k = 0; k < 20000; k++) { p.push([x, y]); let f = false; for (let i = 0; i < 8; i++) { const e = (d + 6 + i) % 8; if (at(x + D[e][0], y + D[e][1])) { x += D[e][0]; y += D[e][1]; d = e; f = true; break } } if (!f || (x === x0 && y === y0 && k > 2)) break }
    const n = p.length, o: P2[] = []; for (let i = 0; i < n; i += 2) { let a = 0, b = 0, w = 0; for (let k = -9; k <= 9; k++) { const g = Math.exp(-(k * k) / 32), r = p[(i + k + 9 * n) % n]; a += r[0] * g; b += r[1] * g; w += g } o.push([a / w + 0.5, b / w + 0.5]) }
    all.push(o)
  }
  return all
}

const lit = (nx: number, ny: number, nz: number) => { const up = -ny * Math.cos(PITCH) + nz * Math.sin(PITCH), l = up * 0.75 + nz * 0.5; return 0.5 * sstep(-0.25, 0.25, l) + 0.5 * sstep(0.2, 0.75, l) } // soft light from above
const LO = [128, 108, 132], MI = [214, 200, 212]
function drawPart(m: M, far: boolean, shape: SKRSContext2D, ink: SKRSContext2D) {
  const n = ART * ART, id = new Uint8Array(n), px = new Float32Array(n).fill(-1), fade = new Float32Array(n), pen = new Float32Array(n)
  scan(m.v, m.tris, 1, (i, w, t) => { const s = (k: 'nx' | 'ny' | 'nz' | 'fade') => m.v[t[0]][k] * w[0] + m.v[t[1]][k] * w[1] + m.v[t[2]][k] * w[2]; id[i] = 1; px[i] = lit(s('nx'), s('ny'), s('nz')) * (far ? 0.6 : 1); fade[i] = s('fade'); pen[i] = (m.v[t[0]].ink ?? 1) * w[0] + (m.v[t[1]].ink ?? 1) * w[1] + (m.v[t[2]].ink ?? 1) * w[2] })
  const lines = contours(id); if (!lines.length) return
  // outline: a tapering brush line, broken where the part melts into its neighbour
  const at = (p: P2, a: P2, b: P2) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, x = (b[1] - a[1]) / l, y = -(b[0] - a[0]) / l; for (const s of [-1, 1]) for (let k = 1; k < 8; k++) { const i = Math.round(p[1] + y * k * s) * ART + Math.round(p[0] + x * k * s); if (id[i]) return { f: pen[i], ny: y * -s } } return { f: 0, ny: 0 } }
  for (const base of lines) { const c = base.length, E = base.map((p, i) => ({ p, ...at(p, base[(i + c - 2) % c], base[(i + 2) % c]) })), k0 = Math.max(0, E.findIndex(e => e.f < 0.9)); let seg: typeof E = []
    const flush = () => { if (seg.length > 6) { const s = seg, whole = s.length >= c; ribbon(ink, s.map(e => e.p), t => { const e = s[Math.round(t * (s.length - 1))]; return (2.7 + 1.2 * clamp(e.ny) + (noise1((t * s.length) / 14) - 0.4)) * (whole ? 1 : Math.min(1, (t * s.length) / 14, ((1 - t) * s.length) / 14)) }, `rgb(${INK})`) } seg = [] }
    for (let i = 0; i <= c; i++) { const e = E[(k0 + i) % c]; e.f < 0.9 ? flush() : seg.push(e) } flush() }
  // carry the shading into the skirt so nothing thins out at the edge
  for (let r = 0; r < SKIRT + 3; r++) { const add: [number, number][] = []; for (let y = 1; y < ART - 1; y++) for (let x = 1; x < ART - 1; x++) { const i = y * ART + x; if (px[i] < 0) { const q = [i - 1, i + 1, i - ART, i + ART].find(j => px[j] >= 0); if (q !== undefined) add.push([i, q]) } } for (const [i, q] of add) { px[i] = px[q]; fade[i] = fade[q] } }
  const img = shape.createImageData(ART, ART); for (let i = 0; i < n; i++) if (px[i] >= 0) { const t = px[i]; for (let c = 0; c < 3; c++) img.data[i * 4 + c] = t < 0.5 ? LO[c] + (MI[c] - LO[c]) * t * 2 : MI[c] + (255 - MI[c]) * (t - 0.5) * 2; img.data[i * 4 + 3] = 255 * clamp(fade[i]) }
  shape.putImageData(img, 0, 0)
  shape.globalCompositeOperation = 'destination-in'; shape.beginPath(); for (const l of lines) { l.forEach((p, i) => (i ? shape.lineTo(...p) : shape.moveTo(...p))); shape.closePath() } shape.fill(); shape.globalCompositeOperation = 'source-over'
}

/** Eyes, whiskers and the closed-eye line, each hidden by whatever stands in front of it on the head. */
function face(G: Posed, body: Vtx[], front: number[], deg: number, L: Record<string, SKRSContext2D>, iris: Uint8ClampedArray) {
  const K = 3, N = ART * K, z = new Float32Array(N * N).fill(-1e9); scan(body, front, K, () => {}, z)
  const layer = (m: Mesh, to: SKRSContext2D, bias: number, colour: (s: (f: (v: Vtx) => number) => number) => number[], V: Vtx[]) => { const T = m.tris, c = createCanvas(N, N).getContext('2d'), im = c.createImageData(N, N), zz = z.slice(); let any = false, sum = 0, cnt = 0
    for (let i = 0; i < zz.length; i++) zz[i] -= bias
    scan(V, T, K, (i, w, t, d) => { const o = colour(f => f(V[t[0]]) * w[0] + f(V[t[1]]) * w[1] + f(V[t[2]]) * w[2]); for (let q = 0; q < 4; q++) im.data[i * 4 + q] = o[q]; any = true; sum += d; cnt++ }, zz)
    if (any) { c.putImageData(im, 0, 0); to.imageSmoothingEnabled = true; to.imageSmoothingQuality = 'high'; to.drawImage(c.canvas, 0, 0, ART, ART) } return any ? sum / cnt : 0 }
  const eyes = place(G.eyes, deg), depth = layer(G.eyes, L.eyes, 0, s => { const x = clamp(Math.floor(s(v => v.u) * 512), 0, 511), y = clamp(Math.floor(s(v => v.v) * 512), 0, 511), i = (y * 512 + x) * 4; return [iris[i], iris[i + 1], iris[i + 2], 255] }, eyes)
  const wv = place(G.whiskers, deg), wd = layer(G.whiskers, L.whiskers, 6, () => [255, 252, 244, 235], wv)
  if (depth) { const half = eyes.length / 2
    for (const [a, b] of [[0, half], [half, eyes.length]]) { const e = eyes.slice(a, b).filter(v => v.nz > 0.55 && z[Math.round(v.y * K) * N + Math.round(v.x * K)] < v.d + 1), xs = e.map(v => v.x), ys = e.map(v => v.y); if (e.length < 12) continue
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
      L.eyes.fillStyle = '#fffdf2'; L.eyes.beginPath(); L.eyes.ellipse(x0 + (x1 - x0) * 0.64, y0 + (y1 - y0) * 0.3, Math.max(2, (x1 - x0) * 0.12), 3.6, 0, 0, 7); L.eyes.fill() } }
  return { depth, whiskers: wd, box: [Math.min(...wv.map(v => v.x)) - 4, Math.min(...eyes.map(v => v.y), ...wv.map(v => v.y)) - 4, Math.max(...wv.map(v => v.x)) + 4, Math.max(...wv.map(v => v.y)) + 4], eyeBox: [Math.min(...eyes.map(v => v.x)) - 4, Math.min(...eyes.map(v => v.y)) - 4, Math.max(...eyes.map(v => v.x)) + 4, Math.max(...eyes.map(v => v.y)) + 4] }
}

const R1 = (x: number) => Math.round(x * 10) / 10
const dump = (m: M, bones: string[]) => ({
  name: m.name, x: m.v.map(v => R1(v.x)), y: m.v.map(v => R1(v.y)), d: m.v.map(v => R1(v.ease ? v.ease(v) : v.d)), u: m.v.map(v => R1(v.u)), v: m.v.map(v => R1(v.v)), f: m.v.map(v => Math.round(v.fade * 100) / 100),
  w: m.v.map(v => { const e = Object.entries(v.w).filter(e => e[1] > 0.02).sort((a, b) => b[1] - a[1]).slice(0, 4), t = e.reduce((a, q) => a + q[1], 0); return e.flatMap(([b, w]) => [bones.indexOf(b), Math.round((w / t) * 1000) / 1000]) }),
  skirt: m.skirt, tris: m.tris,
})

/** The outline of each side of the coat map, in atlas pixels. */
function outlines(m: Mesh) {
  const id = new Map<string, number>(), P: [number, number][] = [], k = m.uv.map(q => { const s = q.map(x => Math.round(x * 8)).join(); let i = id.get(s); if (i === undefined) { id.set(s, (i = P.length)); P.push([R1(q[0]), R1(q[1])]) } return i }), E = new Map<string, [number, number, number]>()
  for (let t = 0; t < m.tris.length; t += 3) for (let c = 0; c < 3; c++) { const a = k[m.tris[t + c]], b = k[m.tris[t + (c + 1) % 3]], q = Math.min(a, b) + '_' + Math.max(a, b), e = E.get(q); e ? e[2]++ : E.set(q, [a, b, 1]) }
  const next = new Map<number, number[]>(); for (const [a, b, n] of E.values()) if (n === 1) next.set(a, [...(next.get(a) ?? []), b])
  const loops: [number, number][][] = []; for (const s of [...next.keys()]) { const l: [number, number][] = []; let i = s; while (next.get(i)?.length) { l.push(P[i]); i = next.get(i)!.pop()! } if (l.length > 40) loops.push(l) }
  loops.sort((a, b) => b.length - a.length); const o: Record<string, [number, number][]> = {}; for (const l of loops) { const n = l.reduce((a, q) => a + q[1], 0) / l.length < COAT / 2 ? 'left' : 'right'; o[n] ??= l } return o
}

const COATS: [string, string][] = [['GingerTabby', 'Ginger tabby'], ['BrownTabby', 'Brown tabby'], ['SilverTabby', 'Silver tabby'], ['TabbyWhite', 'Tabby and white'], ['Bengal', 'Bengal'], ['SnowBengal', 'Snow Bengal'], ['Tortoiseshell', 'Tortoiseshell'], ['BlackWhite', 'Black and white'], ['Black', 'Black'], ['Grey', 'Grey'], ['White', 'White']]
async function coats(lines: Record<string, [number, number][]>) {
  mkdirSync('public/cat/coats', { recursive: true })
  const mask = createCanvas(COAT, COAT).getContext('2d'); mask.lineWidth = 3; for (const l of Object.values(lines)) { mask.beginPath(); l.forEach(p => mask.lineTo(...p)); mask.closePath(); mask.fill(); mask.stroke() }
  const inside = mask.getImageData(0, 0, COAT, COAT).data, src = new Int32Array(COAT * COAT).fill(-1), q: number[] = []; for (let i = 0; i < src.length; i++) if (inside[i * 4 + 3] > 200) { src[i] = i; q.push(i) }
  for (let h = 0; h < q.length; h++) { const i = q[h], x = i % COAT; for (const j of [x ? i - 1 : -1, x < COAT - 1 ? i + 1 : -1, i - COAT, i + COAT]) if (j >= 0 && j < src.length && src[j] < 0) { src[j] = src[i]; q.push(j) } } // nearest fur, so nothing else bleeds in at the seams
  const TW = 160, thumbs = createCanvas(TW * COATS.length, 100).getContext('2d')
  for (const [k, [f]] of COATS.entries()) { const im = await loadImage(`source/cat-model/coats/${f}.jpg`), c = createCanvas(COAT, COAT).getContext('2d'); c.drawImage(im, 0, 0, COAT, COAT / 2, 0, 0, COAT, COAT / 2)
    c.save(); c.translate(COAT, COAT); c.rotate(Math.PI); c.drawImage(im, 0, COAT / 2, COAT, COAT / 2, 0, 0, COAT, COAT / 2); c.restore()
    const d = c.getImageData(0, 0, COAT, COAT), o = c.createImageData(COAT, COAT), A = new Uint32Array(d.data.buffer, d.data.byteOffset, COAT * COAT), B = new Uint32Array(o.data.buffer, o.data.byteOffset, COAT * COAT); for (let i = 0; i < A.length; i++) B[i] = A[src[i]]; c.putImageData(o, 0, 0)
    writeFileSync(`public/cat/coats/${f}.webp`, c.canvas.toBuffer('image/webp', 82)); 
    c.globalCompositeOperation = 'destination-in'; c.beginPath(); lines.left.forEach(p => c.lineTo(...p)); c.closePath(); c.fill(); thumbs.drawImage(c.canvas, 220, 0, 1600, 1000, k * TW, 0, TW, 100) }
  writeFileSync('public/cat/coats/thumbs.webp', thumbs.canvas.toBuffer('image/webp', 88))
}

mkdirSync('public/cat/rig', { recursive: true })
const cfg: any = { art: ART, scale: SCALE, origin: [OX, OY], pitch: PITCH, coat: COAT, dirs: DIRS, coats: COATS, poses: {} }
const ic = createCanvas(512, 512).getContext('2d'); ic.drawImage(await loadImage('source/cat-model/Eyes_Green.jpg'), 0, 0, 512, 512); const iris = ic.getImageData(0, 0, 512, 512).data
const rest = build('stand'); cfg.outlines = outlines(rest.body); if (Object.keys(cfg.outlines).length !== 2) throw new Error('Coat map: expected a left and a right side')
for (const pose of ['stand', 'sit']) {
  const G = build(pose), names = G.bones.map(b => b.name), reg = regions(rest.body); cfg.poses[pose] = { bones: G.bones }
  for (const dir of Object.keys(DIRS)) {
    if (only && only !== `${pose}-${dir}`) continue
    const deg = DIRS[dir], V = place(G.body, deg), T: number[][] = []; for (let t = 0; t < G.body.tris.length; t += 3) T.push(G.body.tris.slice(t, t + 3))
    FRONT = Math.sign(T.reduce((a, t) => a + area(V, t[0], t[1], t[2]) * Math.sign(V[t[0]].nz + V[t[1]].nz + V[t[2]].nz), 0))
    const order = ORDER[pose][dir], rank = (n: string) => order.indexOf(n), parts: M[] = [], out = `art/${pose}/${dir}`; if (wantArt) mkdirSync(out, { recursive: true })
    const C = () => createCanvas(ART, ART).getContext('2d'), save = (n: string, k: string, c: SKRSContext2D) => writeFileSync(`${out}/${n}.${k}.png`, c.canvas.toBuffer('image/png'))
    const L = { eyes: C(), whiskers: C() }, F = face(G, V, T.filter(t => area(V, t[0], t[1], t[2]) * FRONT > 0).flat(), deg, L, iris)
    const ease = easing(G, reg, deg)
    for (const n of order) {
      const far = reg.far[n], R = over(n), Q = V.map((v, i) => ({ ...v, ease: ease(i), fade: !far[i] ? 1 : rank(reg.label[i]) < rank(n) ? 1 - sstep(0.1, 0.95, far[i] / R) : 1 - sstep(0.35, 0.8, far[i] / R), ink: far[i] ? 1 - sstep(0.1, 0.7, far[i] / R) : 1 }))
      const m = part(n, Q, T.filter(t => t.some(i => !far[i]) || t.every(i => far[i] < R))); parts.push(m)
      if (wantArt) { const sh = C(), ink = C(); drawPart(m, n.startsWith('leg') && rank(n) < rank('torso') && dir !== 'S' && dir !== 'N', sh, ink); save(n, 'shape', sh); save(n, 'ink', ink) }
      if (n !== 'head') continue
      if (F.depth) { parts.push(overlay('eyes', F.eyeBox, F.depth, 'head')); const lv = place(G.lids, deg), lt: number[][] = []; for (let t = 0; t < G.lids.tris.length; t += 3) lt.push(G.lids.tris.slice(t, t + 3)); const lid = part('blink', lv, lt); parts.push(lid)
        if (wantArt) { save('eyes', 'ink', L.eyes); const sh = C(), none = C(), ink = C(); drawPart(lid, false, sh, none); save('blink', 'shape', sh)
          const ev = place(G.eyes, deg), half = ev.length / 2; for (const [a, b] of [[0, half], [half, ev.length]]) { const e = ev.slice(a, b).filter(v => v.nz > 0.6); if (e.length < 12) continue; const x0 = Math.min(...e.map(v => v.x)), x1 = Math.max(...e.map(v => v.x)), y = e.reduce((s, v) => s + v.y, 0) / e.length; ribbon(ink, Array.from({ length: 12 }, (_, i) => { const t = i / 11; return [x0 + (x1 - x0) * t, y + 5 * Math.sin(Math.PI * t)] as P2 }), t => 4 * Math.sin(Math.PI * (0.12 + 0.76 * t)), `rgb(${INK})`) } save('blink', 'ink', ink) } }
      if (F.whiskers) { parts.push(overlay('whiskers', F.box, F.whiskers, 'head')); if (wantArt) save('whiskers', 'ink', L.whiskers) }
    }
    writeFileSync(`public/cat/rig/${pose}-${dir}.json`, JSON.stringify({ pose, dir, parts: parts.map(p => dump(p, names)) }))
    console.log(pose, dir, 'verts', parts.reduce((a, p) => a + p.v.length, 0), 'tris', parts.reduce((a, p) => a + p.tris.length / 3, 0))
  }
}
writeFileSync('public/cat/skeleton.json', JSON.stringify(cfg))
if (process.argv.includes('--coats')) await coats(cfg.outlines)
