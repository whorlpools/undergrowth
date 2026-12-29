// Builds rig/<pose>-<dir>.json (meshes, UVs, weights) and stand-in artwork from the anatomical guide.
//   node tools/bake.ts            meshes + skeleton only (never touches artwork)
//   node tools/bake.ts --art      also regenerates the STAND-IN artwork in art/. Overwrites files there.
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'
import { build, project, DIRS, COAT, CHARTS, PITCH, clamp, sstep, type Grid, type V3, type Guide } from './guide.ts'

export const ART = 1024, SCALE = 6, OX = 512, OY = 800
const SKIRT = 14
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7)
const wantArt = process.argv.includes('--art')
const INK = [58, 40, 44]

// Back-to-front order of parts per direction. Edit freely: this is the only place draw order lives.
const ORDER: Record<string, Record<string, string[]>> = {
  stand: {
    E: ['legHL', 'legFL', 'tail', 'torso', 'legHR', 'legFR', 'earL', 'head', 'earR'],
    SE: ['tail', 'legHL', 'legHR', 'legFL', 'torso', 'legHR+', 'legFR', 'earL', 'head', 'earR'],
    S: ['tail', 'legHL', 'legHR', 'torso', 'legFL', 'legFR', 'head', 'earL', 'earR'],
    NE: ['legFL', 'earL', 'head', 'earR', 'legFR', 'legHL', 'torso', 'legFR+', 'legHR', 'tail'],
    N: ['head', 'earL', 'earR', 'legFL', 'legFR', 'torso', 'legHL', 'legHR', 'tail'],
  },
  sit: {
    E: ['legHL', 'legFL', 'tail', 'torso', 'legFR', 'legHR', 'earL', 'head', 'earR'],
    SE: ['tail', 'legHL', 'torso', 'legHR', 'legFL', 'legFR', 'earL', 'head', 'earR'],
    S: ['tail', 'torso', 'legHL', 'legHR', 'legFL', 'legFR', 'head', 'earL', 'earR'],
    NE: ['legFL', 'legFR', 'legHL', 'earL', 'head', 'earR', 'torso', 'legHR', 'tail'],
    N: ['legFL', 'legFR', 'legHL', 'legHR', 'head', 'earL', 'earR', 'torso', 'tail'],
  },
}
// Entries ending in "+" mark an alternative slot and are dropped for the plain name earlier in the list.
const order = (pose: string, d: string) => { const l = ORDER[pose][d]; return l.filter(n => !l.includes(n + '+')).map(n => n.replace('+', '')) }
let POSE = 'stand'
// A leg is "far" when the torso is drawn over it: it stays solid at the top and sits in shadow.
const FAR = (n: string, d: string) => { const o = order(POSE, d); return n.startsWith('leg') && o.indexOf(n) < o.indexOf('torso') }

interface Vtx { x: number; y: number; d: number; u: number; v: number; nx: number; ny: number; nz: number; s: number; th: number; fade: number; w: Record<string, number> }
interface M { name: string; v: Vtx[]; skirt: number[]; tris: number[] }

function fadeOf(name: string, s: number, far: boolean) {
  if (name.startsWith('leg')) return far ? 1 : name.startsWith('legF') ? sstep(0.06, 0.24, s) : sstep(0.05, 0.2, s)
  if (name === 'torso') return 1 - sstep(0.88, 0.965, s)
  if (name.startsWith('ear')) return sstep(0.02, 0.24, s)
  if (name === 'tail') return sstep(0.06, 0.16, s)
  return 1
}
// Outlines start lower than the fill does, so a near leg grows out of the body instead of being stuck on it.
const inkFade = (name: string, s: number, f: number, far: boolean) => !name.startsWith('leg') || far ? f : name.startsWith('legF') ? sstep(0.24, 0.42, s) : sstep(0.17, 0.3, s)
const lerpV = (a: Vtx, b: Vtx, t: number): Vtx => {
  const o: any = { w: {} }
  for (const k of ['x', 'y', 'd', 'u', 'v', 'nx', 'ny', 'nz', 's', 'th', 'fade'] as const) o[k] = a[k] + (b[k] - a[k]) * t
  for (const k of new Set([...Object.keys(a.w), ...Object.keys(b.w)])) o.w[k] = (a.w[k] ?? 0) * (1 - t) + (b.w[k] ?? 0) * t
  return o
}

function mesh(g: Grid, dir: string): M {
  const deg = DIRS[dir], far = FAR(g.name, dir)
  const V: Vtx[] = g.pos.map((p, i) => { const q = project(p, deg), n = project(g.nrm[i], deg)
    return { x: OX + q[0] * SCALE, y: OY + q[1] * SCALE, d: q[2] * SCALE, u: g.uv[i][0], v: g.uv[i][1], nx: n[0], ny: n[1], nz: n[2], s: g.s[i], th: g.th[i], fade: fadeOf(g.name, g.s[i], far), w: g.w[i] } })
  const cut = new Map<string, number>(), T: number[][] = []
  const mid = (a: number, b: number) => { const k = a < b ? a + '_' + b : b + '_' + a; let i = cut.get(k)
    if (i === undefined) { const [p, q] = a < b ? [a, b] : [b, a]; i = V.length; V.push(lerpV(V[p], V[q], V[p].nz / (V[p].nz - V[q].nz))); cut.set(k, i) } return i }
  for (let i = 0; i < g.R; i++) for (let j = 0; j < g.N; j++) {
    const a = i * (g.N + 1) + j
    for (const t of [[a, a + 1, a + g.N + 1], [a + 1, a + g.N + 2, a + g.N + 1]]) {
      const f = t.map(k => V[k].nz > 0), n = f.filter(Boolean).length
      if (n === 3) T.push(t)
      else if (n) { let r = 0; while (!(n === 1 ? f[r] : !f[r])) r++
        const [p, q, s] = [t[r], t[(r + 1) % 3], t[(r + 2) % 3]], pq = mid(p, q), ps = mid(p, s)
        n === 1 ? T.push([p, pq, ps]) : T.push([pq, q, s], [pq, s, ps]) }
    }
  }
  const area = (t: number[]) => (V[t[1]].x - V[t[0]].x) * (V[t[2]].y - V[t[0]].y) - (V[t[2]].x - V[t[0]].x) * (V[t[1]].y - V[t[0]].y)
  const turn = Math.sign(T.reduce((a, t) => a + area(t), 0)) // slivers folded over the silhouette wind the other way: drop them
  const live = T.filter(t => area(t) * turn > 0.02).map(t => area(t) < 0 ? [t[0], t[2], t[1]] : t)
  live.sort((a, b) => V[a[0]].d + V[a[1]].d + V[a[2]].d - V[b[0]].d - V[b[1]].d - V[b[2]].d)
  // weld by position to find true boundary edges, then extrude a skirt so outlines and tufts have mesh under them
  const key = (i: number) => Math.round(V[i].x * 20) + ',' + Math.round(V[i].y * 20) + ',' + Math.round(V[i].d * 4)
  const E = new Map<string, [number, number, number]>()
  for (const t of live) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], ka = key(a), kb = key(b); if (ka === kb) continue
    const id = ka < kb ? ka + '|' + kb : kb + '|' + ka, e = E.get(id); e ? e[2]++ : E.set(id, [a, b, 1]) }
  const out = new Map<string, { i: number; nx: number; ny: number }>(), edges = [...E.values()].filter(e => e[2] === 1)
  for (const [a, b] of edges) { const dx = V[b].x - V[a].x, dy = V[b].y - V[a].y, l = Math.hypot(dx, dy) || 1
    for (const i of [a, b]) { const k = key(i), o = out.get(k) ?? { i, nx: 0, ny: 0 }; o.nx += dy / l; o.ny -= dx / l; out.set(k, o) } }
  const ext = new Map<string, number>()
  for (const [k, o] of out) { const l = Math.hypot(o.nx, o.ny); if (l < 0.05) continue; const s = V[o.i]
    ext.set(k, V.length); V.push({ ...s, x: s.x + (o.nx / l) * SKIRT, y: s.y + (o.ny / l) * SKIRT }) }
  const sk: number[][] = []
  for (const [a, b] of edges) { const p = ext.get(key(a)), q = ext.get(key(b)); if (p === undefined || q === undefined) continue; sk.push([a, p, b], [b, p, q]) }
  const used = new Map<number, number>(), v: Vtx[] = [], re = (i: number) => { let k = used.get(i); if (k === undefined) { k = v.length; used.set(i, k); v.push(V[i]) } return k }
  return { name: g.name, v, skirt: sk.flat().map(re), tris: live.flat().map(re) }
}

function overlay(name: string, box: number[], depth: number, bone: string): M { // flat grid carrying ink only
  const v: Vtx[] = [], t: number[] = [], n = 4
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) v.push({ x: box[0] + (box[2] - box[0]) * j / n, y: box[1] + (box[3] - box[1]) * i / n, d: depth, u: -1, v: -1, nx: 0, ny: 0, nz: 1, s: 0, th: 0, fade: 1, w: { [bone]: 1 } })
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j; t.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1) }
  return { name, v, skirt: [], tris: t }
}

// ------------------------------------------------------------------ stand-in artwork
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const noise1 = (x: number) => { const h = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s) }; const i = Math.floor(x), f = x - i; return h(i) + (h(i + 1) - h(i)) * f * f * (3 - 2 * f) }
type P2 = [number, number]

function ribbon(c: SKRSContext2D, pts: P2[], width: (t: number) => number, style: string) {
  if (pts.length < 2) return
  const L: P2[] = [], R: P2[] = []
  pts.forEach((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, w = width(i / (pts.length - 1)) / 2
    L.push([p[0] - ((b[1] - a[1]) / l) * w, p[1] + ((b[0] - a[0]) / l) * w]); R.push([p[0] + ((b[1] - a[1]) / l) * w, p[1] - ((b[0] - a[0]) / l) * w]) })
  c.fillStyle = style; c.beginPath(); [...L, ...R.reverse()].forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); c.closePath(); c.fill()
}

function raster(m: M) {
  const n = ART * ART, id = new Uint8Array(n), nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n), s = new Float32Array(n), th = new Float32Array(n), fade = new Float32Array(n)
  for (let t = 0; t < m.tris.length; t += 3) {
    const [a, b, c] = [m.v[m.tris[t]], m.v[m.tris[t + 1]], m.v[m.tris[t + 2]]]
    const D = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y); if (!D) continue
    for (let y = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))); y <= Math.min(ART - 1, Math.max(a.y, b.y, c.y)); y++)
      for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))); x <= Math.min(ART - 1, Math.max(a.x, b.x, c.x)); x++) {
        const u = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (y - a.y)) / D, v = ((b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y)) / D
        if (u < -0.001 || v < -0.001 || u + v > 1.001) continue
        const i = y * ART + x, w = 1 - u - v; id[i] = 1
        nx[i] = a.nx * w + b.nx * u + c.nx * v; ny[i] = a.ny * w + b.ny * u + c.ny * v; nz[i] = a.nz * w + b.nz * u + c.nz * v
        s[i] = a.s * w + b.s * u + c.s * v; th[i] = a.th * w + b.th * u + c.th * v; fade[i] = a.fade * w + b.fade * u + c.fade * v
      }
  }
  return { id, nx, ny, nz, s, th, fade }
}

function contour(id: Uint8Array): P2[] { // Moore boundary trace, smoothed
  let st = id.indexOf(1); if (st < 0) return []
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < ART && y < ART && id[y * ART + x]
  const D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
  let x = st % ART, y = Math.floor(st / ART), d = 0; const x0 = x, y0 = y, p: P2[] = []
  for (let k = 0; k < 20000; k++) { p.push([x, y]); let f = false
    for (let i = 0; i < 8; i++) { const e = (d + 6 + i) % 8; if (at(x + D[e][0], y + D[e][1])) { x += D[e][0]; y += D[e][1]; d = e; f = true; break } }
    if (!f || (x === x0 && y === y0 && k > 2)) break }
  const n = p.length, W = 5, q: P2[] = []
  for (let i = 0; i < n; i += 2) { let a = 0, b = 0, w = 0; for (let k = -W; k <= W; k++) { const g = Math.exp(-(k * k) / 10), r = p[(i + k + n) % n]; a += r[0] * g; b += r[1] * g; w += g } q.push([a / w + 0.5, b / w + 0.5]) }
  return q
}

const tuftAmp = (n: string, s: number, th: number) => {
  const a = Math.abs(th)
  if (n === 'head') return 8 * sstep(0.42, 0.5, s) * (1 - sstep(0.66, 0.74, s)) * sstep(1.45, 1.8, a) * (1 - sstep(2.5, 2.9, a)) + 3 * sstep(0.45, 0.6, s) * (1 - sstep(0.3, 0.8, a))
  if (n === 'torso') return 8 * sstep(0.62, 0.72, s) * (1 - sstep(0.84, 0.9, s)) * sstep(1.9, 2.5, a) + 5 * sstep(0.2, 0.3, s) * (1 - sstep(0.5, 0.6, s)) * sstep(2, 2.6, a) + 4 * (1 - sstep(0.06, 0.14, s)) + 2.5 * sstep(0.6, 0.75, s) * (1 - sstep(0.2, 0.9, a))
  if (n === 'tail') return 1.5 + 4.5 * sstep(0.45, 0.95, s)
  if (n.startsWith('legH')) return 6 * (1 - sstep(0.34, 0.44, s)) * sstep(0.15, 0.24, s)
  if (n.startsWith('legF')) return 5 * sstep(0.34, 0.4, s) * (1 - sstep(0.5, 0.56, s)) * (th < 0 ? 1 : 0.15)
  return n.startsWith('ear') ? 1.5 * (1 - s) : 0
}

function drawPart(m: M, g: Grid, dir: string, G: Guide, shape: SKRSContext2D, ink: SKRSContext2D, pose: string) {
  seed = 7 + m.name.length * 31 + dir.length * 7
  const deg = DIRS[dir], far = FAR(m.name, dir), B = raster(m), base = contour(B.id); if (!base.length) return
  const n = base.length
  // outward normals, attributes just inside the edge, tufts
  const at = (p: P2, nx: number, ny: number) => { for (let k = 1; k < 9; k++) { const i = Math.round(p[1] - ny * k) * ART + Math.round(p[0] - nx * k); if (B.id[i]) return i } return -1 }
  let run = 0; const E = base.map((p, i) => {
    const a = base[(i + n - 2) % n], b = base[(i + 2) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l, q = at(p, nx, ny), q2 = q < 0 ? at(p, -nx, -ny) : q
    const s = q2 < 0 ? 0 : B.s[q2], th = q2 < 0 ? 0 : B.th[q2], f = q2 < 0 ? 0 : inkFade(m.name, s, B.fade[q2], far)
    run += Math.hypot(p[0] - base[(i + n - 1) % n][0], p[1] - base[(i + n - 1) % n][1])
    const per = 24 + 14 * noise1(run / 70), ph = (run / per) % 1, saw = ph < 0.72 ? ph / 0.72 : (1 - ph) / 0.28
    const amp = tuftAmp(m.name, s, th) * 1.15 * sstep(0.25, 0.7, noise1(run / 34 + 9)), o = (q < 0 ? -1 : 1) * (amp * saw + 0.8 * (noise1(run / 26) - 0.5))
    return { p: [p[0] + nx * o, p[1] + ny * o] as P2, f, ny: ny * (q < 0 ? -1 : 1) }
  })
  // painted shading: two soft-edged tones lit from above, extended past the edge so nothing thins out
  const px = new Float32Array(ART * ART).fill(-1)
  for (let i = 0; i < px.length; i++) if (B.id[i]) {
    const x = i % ART, y = Math.floor(i / ART), wob = (noise1(x / 46 + y / 71) + noise1(y / 39 - x / 90 + 50) - 1) * 0.07
    const up = -B.ny[i] * Math.cos(PITCH) + B.nz[i] * Math.sin(PITCH), l = up * 0.75 + B.nz[i] * 0.5 + wob
    let t = 0.5 * sstep(-0.02, 0.13, l) + 0.5 * sstep(0.42, 0.62, l)
    if (far) t *= 0.45
    if (m.name === 'torso') t *= 1 - 0.55 * sstep(0.8, 0.9, B.s[i]) * sstep(0.9, 1.6, Math.abs(B.th[i]))
    px[i] = t
  }
  for (let r = 0; r < SKIRT + 3; r++) { const add: [number, number][] = []
    for (let y = 1; y < ART - 1; y++) for (let x = 1; x < ART - 1; x++) { const i = y * ART + x; if (px[i] >= 0) continue; const v = Math.max(px[i - 1], px[i + 1], px[i - ART], px[i + ART]); if (v >= 0) add.push([i, v]) }
    for (const [i, v] of add) { px[i] = v; if (!B.id[i]) { const k = [i - 1, i + 1, i - ART, i + ART].find(q => B.fade[q] > 0); if (k !== undefined) B.fade[i] = B.fade[k] } } }
  const img = shape.createImageData(ART, ART), LO = [150, 126, 158], MI = [212, 196, 212]
  for (let i = 0; i < px.length; i++) if (px[i] >= 0) { const t = px[i]
    for (let c = 0; c < 3; c++) img.data[i * 4 + c] = t < 0.5 ? LO[c] + (MI[c] - LO[c]) * t * 2 : MI[c] + (255 - MI[c]) * (t - 0.5) * 2
    img.data[i * 4 + 3] = 255 * clamp(B.fade[i]) }
  shape.putImageData(img, 0, 0)
  shape.globalCompositeOperation = 'destination-in'; shape.beginPath(); E.forEach((e, i) => i ? shape.lineTo(...e.p) : shape.moveTo(...e.p)); shape.closePath(); shape.fill(); shape.globalCompositeOperation = 'source-over'

  // ink: outline as tapering ribbons, broken where the part melts into its neighbour
  const k0 = Math.max(0, E.findIndex(e => e.f < 0.35)); let seg: typeof E = []
  const flush = () => { if (seg.length > 5) { const s = seg, whole = s.length >= n
    ribbon(ink, s.map(e => e.p), t => { const e = s[Math.round(t * (s.length - 1))]; return (3.1 + 1.5 * clamp(e.ny) + 1.3 * (noise1(t * s.length / 14) - 0.4)) * (whole ? 1 : Math.min(1, t * s.length / 16, (1 - t) * s.length / 16)) * sstep(0.2, 0.8, e.f) }, `rgb(${INK})`) } seg = [] }
  for (let i = 0; i <= n; i++) { const e = E[(k0 + i) % n]; e.f < 0.22 ? flush() : seg.push(e) } flush()

  // short fur strokes that follow the coat direction
  const sf = (s: number, th: number) => { const fi = clamp(s) * g.R, i = Math.min(g.R - 1, Math.floor(fi)), fj = ((th + Math.PI) / (2 * Math.PI)) * g.N, j = clamp(Math.floor(fj), 0, g.N - 1), a = fi - i, b = fj - j, I = i * (g.N + 1) + j
    const mix = (A: V3[]) => [0, 1, 2].map(c => (A[I][c] * (1 - b) + A[I + 1][c] * b) * (1 - a) + (A[I + g.N + 1][c] * (1 - b) + A[I + g.N + 2][c] * b) * a) as V3
    const q = project(mix(g.pos), deg), nn = project(mix(g.nrm), deg); return { p: [OX + q[0] * SCALE, OY + q[1] * SCALE] as P2, z: nn[2] } }
  const strokes: Record<string, [number, number, number, number]> = { torso: [70, 0.05, 0.84, -1], head: [26, 0.5, 0.9, 1], tail: [26, 0.12, 0.92, 1], legHL: [16, 0.2, 0.5, 1], legHR: [16, 0.2, 0.5, 1], legFL: [9, 0.3, 0.6, 1], legFR: [9, 0.3, 0.6, 1] }
  const st = strokes[m.name]
  if (st) for (let i = 0; i < st[0]; i++) { const s0 = st[1] + rnd() * (st[2] - st[1]), t0 = (rnd() * 2 - 1) * Math.PI, len = (0.022 + rnd() * 0.02) * st[3] * (m.name === 'torso' ? 1 : 2), be = (rnd() - 0.5) * 0.2
    const pts = Array.from({ length: 8 }, (_, k) => sf(s0 + (len * k) / 7, t0 + be * (k / 7) ** 2)); if (pts.some(p => p.z < 0.25) || m.name === 'head' && Math.abs(t0) > 2.2) continue
    ribbon(ink, pts.map(p => p.p), t => 2.4 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.2)), rnd() < 0.3 ? 'rgba(255,250,240,.34)' : `rgba(${INK},.26)`) }

  if (m.name.startsWith('leg')) for (const o of [-0.42, 0.36]) { // toes
    const pts = Array.from({ length: 9 }, (_, k) => sf((pose === 'sit' && m.name.startsWith('legH') ? 0.79 : 0.73) + k * 0.014, Math.PI / 2 + o)); if (pts.filter(p => p.z > 0).length > 6) ribbon(ink, pts.map(p => p.p), t => 2.8 * Math.sin(Math.PI * (0.15 + 0.8 * t)), `rgba(${INK},.8)`) }
  if (m.name.startsWith('ear')) { // inner ear
    const pts: P2[] = []; let vis = 0; const edge = [...Array.from({ length: 12 }, (_, k) => [0.1 + k * 0.066, -1.95]), ...Array.from({ length: 12 }, (_, k) => [0.83 - k * 0.066, 1.95])]
    for (const [s, t] of edge) { const q = sf(s, t); pts.push(q.p); if (q.z > 0) vis++ }
    if (sf(0.4, Math.PI * 0.98).z > 0.05) { const gr = ink.createLinearGradient(0, Math.max(...pts.map(p => p[1])), 0, Math.min(...pts.map(p => p[1]))); gr.addColorStop(0, 'rgba(120,66,78,.9)'); gr.addColorStop(1, 'rgba(228,158,158,.85)')
      ink.save(); ink.beginPath(); E.forEach((e, i) => i ? ink.lineTo(...e.p) : ink.moveTo(...e.p)); ink.clip(); ink.globalCompositeOperation = 'destination-over'; ink.fillStyle = gr; ink.beginPath(); pts.forEach((p, i) => i ? ink.lineTo(...p) : ink.moveTo(...p)); ink.fill(); ink.restore()
      for (let k = 0; k < 4; k++) { const a = sf(0.06, -2 + k * 0.35).p, b = sf(0.42 + 0.08 * (k % 2), -2.5 + k * 0.42).p; ribbon(ink, [a, [(a[0] + b[0]) / 2 + 2, (a[1] + b[1]) / 2], b], t => 3.4 * (1 - t) + 0.4, 'rgba(255,246,236,.75)') } } }
}

function face(G: Guide, dir: string, layers: Record<string, SKRSContext2D>) {
  const deg = DIRS[dir], S = (y: number, z: number) => { const f = G.faceAt(y, z); if (!f) return null; const q = project(f.p, deg); return { p: [OX + q[0] * SCALE, OY + q[1] * SCALE] as P2, z: project(f.n, deg)[2], d: q[2] * SCALE } }
  const poly = (c: SKRSContext2D, pts: P2[], f: string) => { c.fillStyle = f; c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); c.closePath(); c.fill() }
  let depth = 0
  const { head, eyes, blink, whiskers } = layers
  // muzzle: nose, mouth
  const line = (c: SKRSContext2D, a: number[][], w: (t: number) => number, st = `rgb(${INK})`) => { const pts: P2[] = []; for (let i = 0; i < a.length - 1; i++) for (let k = 0; k < 6; k++) { const t = k / 6, q = S(a[i][0] + (a[i + 1][0] - a[i][0]) * t, a[i][1] + (a[i + 1][1] - a[i][1]) * t); if (q && q.z > -0.02) pts.push(q.p) } ribbon(c, pts, w, st) }
  if (dir === 'S' || dir === 'SE' || dir === 'E') {
    line(head, [[0, -4], [0, -5.6], [0.9, -6.5], [2.2, -6.9], [3.5, -6.3]], t => 2.8 - 1.4 * t); line(head, [[0, -5.6], [-0.9, -6.5], [-2.2, -6.9], [-3.5, -6.3]], t => 2.6 - 1.2 * t)
    const nose = [[-1.9, -1.7], [-1, -1.2], [0, -1.35], [1, -1.2], [1.9, -1.7], [1.3, -2.8], [0, -4], [-1.3, -2.8]].map(p => S(p[0], p[1])).filter(q => q && q.z > -0.15).map(q => q!.p)
    if (nose.length > 2) { poly(head, nose, '#c9717c'); ribbon(head, [...nose, nose[0]], () => 1.8, `rgb(${INK})`) }
    for (const sgn of [1, -1]) {
      const cy = 5.7 * sgn, cz = 1.7, R = (k: number, sq = 1) => Array.from({ length: 28 }, (_, i) => { const a = (i / 28) * 2 * Math.PI, y = Math.cos(a) * 3.3 * k, z = Math.sin(a) * 3.35 * k * (Math.sin(a) > 0 ? 0.92 : 0.86) * sq; return S(cy + sgn * y, cz + z + y * 0.16) })
      const c0 = S(cy, cz); if (!c0 || c0.z < 0.02) continue; depth = Math.max(depth, c0.d)
      const ok = (k: number, sq = 1) => R(k, sq).filter(q => q && q.z > -0.12).map(q => q!.p)
      poly(eyes, ok(1.2), `rgb(${INK})`)
      const ir = ok(0.98), ys = ir.map(p => p[1]), gr = eyes.createLinearGradient(0, Math.min(...ys), 0, Math.max(...ys)); gr.addColorStop(0, '#6d8a2c'); gr.addColorStop(0.55, '#b9c84a'); gr.addColorStop(1, '#eee58a')
      eyes.fillStyle = gr; eyes.beginPath(); ir.forEach((p, i) => i ? eyes.lineTo(...p) : eyes.moveTo(...p)); eyes.fill()
      eyes.save(); eyes.clip()
      const pu = Array.from({ length: 20 }, (_, i) => { const a = (i / 20) * 2 * Math.PI; return S(cy - sgn * 0.2 + Math.cos(a) * 1.35, cz + 0.1 + Math.sin(a) * 2.35) }).filter(Boolean).map(q => q!.p); poly(eyes, pu, '#1d1518')
      const hl = S(cy + 0.9, cz + 1.2); if (hl) { eyes.fillStyle = '#fffdf2'; eyes.beginPath(); eyes.ellipse(hl.p[0], hl.p[1], 4.6 * Math.max(0.5, c0.z), 5, 0, 0, 7); eyes.fill() }
      eyes.fillStyle = `rgba(${INK},.35)`; const top = Math.min(...ys); eyes.fillRect(0, top, ART, 5); eyes.restore()
      // closed eye covers the open one with nothing: it is simply a curved lash line
      const lid = Array.from({ length: 14 }, (_, i) => { const t = i / 13 * 2 - 1; return S(cy + sgn * t * 3.3, cz - 1.4 + t * t * 1.5 + t * 0.7) }).filter(q => q && q.z > -0.1).map(q => q!.p); ribbon(blink, lid, t => 4.6 * Math.sin(Math.PI * (0.12 + 0.76 * t)), `rgb(${INK})`)
      // whiskers and brow
      for (const [k, dz] of [[0, 1.2], [1, 0], [2, -1.3]]) { const a = S(sgn * 3.7, -3.7 + dz * 0.75); if (!a || a.z < 0) continue
        const v = project([-0.35, sgn * 1, 0.12 * (1 - k) - 0.1], deg), l = 78 + 10 * (k === 1 ? 1 : 0), pts: P2[] = Array.from({ length: 12 }, (_, i) => { const t = i / 11; return [a.p[0] + v[0] * l * t, a.p[1] + v[1] * l * t + 12 * t * t - 6 * t] })
        ribbon(whiskers, pts, t => 2.6 * (1 - t) + 0.5, 'rgba(74,56,58,.55)'); ribbon(whiskers, pts.map(p => [p[0], p[1] - 1.4] as P2), t => 1.8 * (1 - t) + 0.4, 'rgba(255,252,244,.95)') }
    }
  }
  return depth
}

const R1 = (x: number) => Math.round(x * 10) / 10
const dump = (m: M, bones: string[]) => ({
  name: m.name, x: m.v.map(v => R1(v.x)), y: m.v.map(v => R1(v.y)), d: m.v.map(v => R1(v.d)), u: m.v.map(v => R1(v.u)), v: m.v.map(v => R1(v.v)), f: m.v.map(v => Math.round(v.fade * 100) / 100),
  w: m.v.map(v => Object.entries(v.w).filter(e => e[1] > 0.004).sort((a, b) => b[1] - a[1]).slice(0, 4).flatMap(([b, w]) => [bones.indexOf(b), Math.round(w * 1000) / 1000])),
  skirt: m.skirt, tris: m.tris,
})

if (process.argv[1]?.endsWith('bake.ts')) {
  mkdirSync('public/cat/rig', { recursive: true })
  const cfg: any = { art: ART, scale: SCALE, origin: [OX, OY], pitch: PITCH, coat: COAT, dirs: DIRS, charts: CHARTS, poses: {} }
  for (const pose of ['stand', 'sit']) {
    POSE = pose; const G = build(pose), names = G.bones.map(b => b.name); cfg.poses[pose] = { bones: G.bones }
    for (const dir of Object.keys(DIRS)) {
      if (only && only !== `${pose}-${dir}`) continue
      const parts: M[] = [], out = `art/${pose}/${dir}`; if (wantArt) mkdirSync(out, { recursive: true })
      const C = () => createCanvas(ART, ART).getContext('2d'), save = (n: string, k: string, c: SKRSContext2D) => writeFileSync(`${out}/${n}.${k}.png`, c.canvas.toBuffer('image/png'))
      const layers = { head: C(), eyes: C(), blink: C(), whiskers: C() }, depth = face(G, dir, layers)
      const hv = mesh(G.grids.find(g => g.name === 'head')!, dir), hx = hv.v.map(v => v.x), hy = hv.v.map(v => v.y), box = [Math.min(...hx), Math.min(...hy), Math.max(...hx), Math.max(...hy)]
      for (const n of order(pose, dir)) {
        const g = G.grids.find(g => g.name === n)!, m = mesh(g, dir); parts.push(m)
        if (wantArt) { const sh = C(), ink = C(); drawPart(m, g, dir, G, sh, ink, pose); if (n === 'head') ink.drawImage(layers.head.canvas, 0, 0); save(n, 'shape', sh); save(n, 'ink', ink) }
        if (n === 'head' && depth) for (const [o, b] of [['eyes', box], ['blink', box], ['whiskers', [box[0] - 60, box[1], box[2] + 60, box[3] + 30]]] as const) { parts.push(overlay(o, b as number[], depth, 'head')); if (wantArt) save(o, 'ink', layers[o]) }
      }
      const file = { pose, dir, parts: parts.map(p => dump(p, names)) }
      writeFileSync(`public/cat/rig/${pose}-${dir}.json`, JSON.stringify(file))
      console.log(pose, dir, 'verts', parts.reduce((a, p) => a + p.v.length, 0), 'tris', parts.reduce((a, p) => a + p.tris.length / 3, 0))
    }
  }
  // chart outlines, used by the flat coat map and the UV template
  cfg.outlines = Object.fromEntries(build('stand').grids.map(g => { const at = (i: number, j: number) => g.uv[i * (g.N + 1) + j].map(R1), disc = g.name === 'head'
    return [g.name, disc ? Array.from({ length: g.N }, (_, j) => at(g.R, j)) : [...Array.from({ length: g.R + 1 }, (_, i) => at(i, 0)), ...Array.from({ length: g.R + 1 }, (_, i) => at(g.R - i, g.N))]] }))
  { // the coat map must never share a pixel between two parts
    const own = new Uint8Array(COAT * COAT), names = Object.keys(cfg.outlines), M = 8
    names.forEach((n, k) => { const c = createCanvas(COAT, COAT).getContext('2d'); c.lineWidth = M; c.beginPath(); for (const [x, y] of cfg.outlines[n]) { if (x < M || y < M || x > COAT - M || y > COAT - M) throw new Error(`Coat map: ${n} runs off the atlas at ${x},${y}`); c.lineTo(x, y) } c.closePath(); c.fill(); c.stroke()
      const d = c.getImageData(0, 0, COAT, COAT).data; for (let i = 0; i < own.length; i++) if (d[i * 4 + 3]) { if (own[i]) throw new Error(`Coat map: ${n} overlaps ${names[own[i] - 1]}`); own[i] = k + 1 } })
  }
  writeFileSync('public/cat/skeleton.json', JSON.stringify(cfg, null, 1))
}
