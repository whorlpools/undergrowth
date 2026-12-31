// Turns the posed model into the game's 2D cat: rig/<face>-<pose>-<dir>.json (flat meshes, coat coordinates, weights),
// the shading and outline drawings in art/, and the coats.
//   node tools/bake.ts            meshes + skeleton only (never touches artwork)
//   node tools/bake.ts --art      also redraws art/ from the model. Overwrites files there.
//   node tools/bake.ts --coats    converts the coats in source/cat-model/coats to the game's coat map
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'
import { build, project, FACE, DIRS, COAT, PITCH, clamp, sstep, type Mesh, type Posed, MUZZLES } from './model.ts'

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
    S: ['tip', 'tail', 'legHL', 'legHR', 'torso', 'legFL', 'legFR', 'head', 'earL', 'earR'],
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

interface Vtx { x: number; y: number; d: number; u: number; v: number; nx: number; ny: number; nz: number; fade: number; w: Record<string, number>; ease?: (v: Vtx) => number; ink?: number; thin?: boolean; neck?: boolean; open?: Vtx }
interface M { name: string; v: Vtx[]; skirt: number[]; tris: number[] }
const place = (m: Mesh, deg: number): Vtx[] => m.pos.map((p, i) => { const q = project(p, deg), n = project(m.nrm[i], deg); return { x: OX + q[0] * SCALE, y: OY + q[1] * SCALE, d: q[2] * SCALE, u: m.uv[i]?.[0] ?? -1, v: m.uv[i]?.[1] ?? -1, nx: n[0], ny: n[1], nz: n[2], fade: 1, w: m.w[i] } })
const area = (V: Vtx[], a: number, b: number, c: number) => (V[b].x - V[a].x) * (V[c].y - V[a].y) - (V[c].x - V[a].x) * (V[b].y - V[a].y)
/** Slender parts turn a long way. Easing their relief towards the bone keeps their drawn edge an edge as they turn. */
const HEAD = 0.6 // how much of the head's relief is eased away, so its far side stays hidden when it looks around
const middle = (G: Posed, reg: ReturnType<typeof regions>, deg: number) => { const d = G.body.pos.filter((_, i) => reg.label[i] === 'head').map(p => project(p, deg)[2] * SCALE); return d.reduce((a, b) => a + b, 0) / d.length }
function easing(G: Posed, reg: ReturnType<typeof regions>, deg: number, mid: number) {
  const at = new Map(G.bones.map(b => { const q = project(b.rest, deg); return [b.name, [OX + q[0] * SCALE, OY + q[1] * SCALE, q[2] * SCALE] as number[]] })), line = (n: string) => (n === 'tail' || n === 'tip' ? [1, 2, 3, 4, 5].map(i => 'tail' + i) : n.startsWith('leg') ? [0, 1, 2, 3].map(i => n.slice(3) + i) : [])
  const D = Math.abs(deg) === 90 ? 0.6 : 0.15 // depth counts for little here, so neighbours on the page also agree about depth
  return (i: number) => { if (/^(head|ear)/.test(reg.label[i])) { const k = HEAD * sstep(0, 7, reg.far.torso[i]); return (v: Vtx) => v.d + (mid - v.d) * k }
    const L = line(reg.label[i]).map(n => at.get(n)!), k = sstep(0, 7, reg.far.torso[i]); if (!L.length || !k) return undefined
    return (v: Vtx) => { let best = 1e18, d = v.d; for (let q = 0; q < L.length - 1; q++) { const [a, b] = [L[q], L[q + 1]], e = [b[0] - a[0], b[1] - a[1], (b[2] - a[2]) * D], p = [v.x - a[0], v.y - a[1], (v.d - a[2]) * D], t = Math.min(q === L.length - 2 ? 1.6 : 1, Math.max(0, (p[0] * e[0] + p[1] * e[1] + p[2] * e[2]) / (e[0] ** 2 + e[1] ** 2 + e[2] ** 2 || 1))), r = (p[0] - e[0] * t) ** 2 + (p[1] - e[1] * t) ** 2 + (p[2] - e[2] * t) ** 2; if (r < best) { best = r; d = a[2] + (b[2] - a[2]) * t } }
      return v.d + (d - v.d) * k } }
}
let PROFILE = false // drawn from the side, where the line under the jaw runs on down the throat
let FRONT = 0 // sign of the projected area of a triangle that faces the viewer

const NEAR = new Float32Array(ART * ART) // depth of the nearest skin at each pixel, for the whole cat
function cover(V: Vtx[], t: number[], f: (i: number, d: number) => void) {
  const [a, b, c] = t.map(i => V[i]), D = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y); if (!D) return
  for (let y = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))); y <= Math.min(ART - 1, Math.max(a.y, b.y, c.y)); y++) for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))); x <= Math.min(ART - 1, Math.max(a.x, b.x, c.x)); x++) { const X = x + 0.5 - a.x, Y = y + 0.5 - a.y, u = (X * (c.y - a.y) - (c.x - a.x) * Y) / D, v = ((b.x - a.x) * Y - X * (b.y - a.y)) / D; if (u >= 0 && v >= 0 && u + v <= 1) f(y * ART + x, a.d + (b.d - a.d) * u + (c.d - a.d) * v) }
}
let WHOLE = new Set<string>() // edges in the middle of the whole skin as seen from here. A part that ends at one was cut there, so it has no outline
const spot = (v: Vtx) => Math.round(v.x * 20) + ',' + Math.round(v.y * 20) + ',' + Math.round(v.d * 4), link = (a: string, b: string) => (a < b ? a + '|' + b : b + '|' + a)
function whole(V: Vtx[], T: number[][]) { const n = new Map<string, number>(); for (const t of T) if (area(V, t[0], t[1], t[2]) * FRONT > 0.02) for (let k = 0; k < 3; k++) { const q = link(spot(V[t[k]]), spot(V[t[(k + 1) % 3]])); n.set(q, (n.get(q) ?? 0) + 1) } WHOLE = new Set([...n].filter(e => e[1] > 1).map(e => e[0])); NEAR.fill(-1e9); for (const t of T) if (area(V, t[0], t[1], t[2]) * FRONT > 0.02) cover(V, t, (i, d) => (NEAR[i] = Math.max(NEAR[i], d))) }
const EAR: P2[] = [[491, 172], [499, 152], [510, 137], [528, 121], [552, 106], [580, 98], [610, 97], [634, 107], [648, 126], [655, 148], [656, 175], [653, 200], [643, 225], [627, 246], [610, 256], [588, 257], [560, 249], [535, 234], [514, 213], [499, 191]]
const inEar = (p: Vtx) => { const y = Math.min(p.v, COAT - p.v); let odd = false; EAR.forEach(([x1, y1], i) => { const [x2, y2] = EAR[(i + 1) % EAR.length]; if (y1 > y !== y2 > y && p.u < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1)) odd = !odd }); return odd } // on the coat map, inside the hollow of either ear
let LEVELS: string[] = [] // the parts, from the back to the front
const TOP = new Int8Array(ART * ART) // which of them the nearest skin belongs to, at each pixel
let UNDER: string[] = [] // ears drawn before the head
function part(name: string, V: Vtx[], T: number[][], skirted = true): M {
  const live = T.filter(t => area(V, t[0], t[1], t[2]) * FRONT > 0.02).sort((a, b) => V[a[0]].d + V[a[1]].d + V[a[2]].d - V[b[0]].d - V[b[1]].d - V[b[2]].d)
  // weld by position to find true boundary edges, then extrude a skirt so outlines have mesh under them
  const key = (i: number) => spot(V[i]), all = [...V]
  const E = new Map<string, [number, number, number]>()
  for (const t of live) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], ka = key(a), kb = key(b); if (ka === kb) continue; const q = link(ka, kb), e = E.get(q); e ? e[2]++ : E.set(q, [a, b, 1]) }
  const out = new Map<string, { i: number; nx: number; ny: number }>(), edges = skirted ? [...E].filter(([q, e]) => e[2] === 1 && !WHOLE.has(q)).map(e => e[1]) : []
  for (const [a, b] of edges) { const dx = V[b].x - V[a].x, dy = V[b].y - V[a].y, l = Math.hypot(dx, dy) || 1; for (const i of [a, b]) { const k = key(i), o = out.get(k) ?? { i, nx: 0, ny: 0 }; o.nx += (FRONT * dy) / l; o.ny -= (FRONT * dx) / l; out.set(k, o) } }
  const ext = new Map<string, number>(); for (const [k, o] of out) { const l = Math.hypot(o.nx, o.ny); if (l < 0.05) continue; const s = V[o.i]; ext.set(k, all.length); all.push({ ...s, x: s.x + (o.nx / l) * SKIRT, y: s.y + (o.ny / l) * SKIRT }) }
  // An ear's edge that is itself behind other skin (the hollow, seen from the back) has no outline to carry.
  const behind = (a: number, b: number) => (name.startsWith('ear') || inEar(V[a]) || inEar(V[b])) && [0.25, 0.5, 0.75].every(t => NEAR[Math.round(V[a].y + (V[b].y - V[a].y) * t) * ART + Math.round(V[a].x + (V[b].x - V[a].x) * t)] > V[a].d + (V[b].d - V[a].d) * t + 2)
  const sk: number[][] = []; for (const [a, b] of edges) { if (behind(a, b)) continue
    const p = ext.get(key(a)), q = ext.get(key(b)); if (p === undefined || q === undefined) continue; sk.push([a, p, b], [b, p, q]) }
  // Where an ear fades into the head, whatever lies hidden behind the skin there would shine through. Drop those pieces.
  const buried = (t: number[], most: number, head = false, any0 = false) => { if (!head && !any0 && !t.some(i => all[i].thin)) return false; let any = 0, under = 0; cover(all, t, (i, d) => { any++; if (head ? NEAR[i] > -1e8 : NEAR[i] > d + 5) under++ }); return any > 0 && under / any > most }
  // Skin in the fold of an ear faces just away from here, and comes into view when the cat looks round. It goes underneath everything else.
  const fold = T.filter(t => /^(ear|head)/.test(name) && t.every(i => V[i].thin && !inEar(V[i]) && (name !== 'head' || V[i].fade > 0.99)) && area(V, t[0], t[1], t[2]) * FRONT <= 0.02 && V[t[0]].nz + V[t[1]].nz + V[t[2]].nz > -2.6 && !(name === 'head' && UNDER.includes(V[t[0]].v < COAT / 2 ? 'earL' : 'earR') && buried(t, 0.2)))
  // Skin that faces away while the cat stands comes into view when it runs: the far side of a shoulder, the soles, the throat. It lies underneath, so nothing tears open.
  const solid = new Uint8Array(ART * ART), mine = LEVELS.indexOf(name), shows = (t: number[]) => { let n = 0, bare = 0; cover(V, t, i => { n++; if (!solid[i] && TOP[i] < mine) bare++ }); return bare > n * 0.04 }; for (const t of live) if (t.every(i => V[i].fade > 0.99)) cover(V, t, i => (solid[i] = 1))
  if (!name.startsWith('ear')) fold.push(...T.filter(t => !t.some(i => V[i].thin) && !shows(t) && area(V, t[0], t[1], t[2]) * FRONT <= 0.02).sort((a, b) => V[a[0]].d + V[a[1]].d + V[a[2]].d - V[b[0]].d - V[b[1]].d - V[b[2]].d))
  const keep = fold.concat(live.filter(t => !(t.some(i => all[i].fade < 0.99) && t.some(i => inEar(all[i])) && buried(t, 0.5)))), rim = sk.filter(t => !(t.some(i => all[i].neck) && (!PROFILE || buried(t, 0.4, true))) && !(name === 'torso' && buried(t, 0.6, false, true)) && !(name === 'head' && !t.some(i => all[i].thin) ? !(t.reduce((s, i) => s + (i >= V.length ? all[i].y : -all[i].y) * (t.filter(j => (j >= V.length) === (i >= V.length)).length === 2 ? 0.5 : 1), 0) < -SKIRT * 0.5) && buried(t, 0.4, true) : name === 'head' && UNDER.includes(all[t[0]].v < COAT / 2 ? 'earL' : 'earR') ? buried(t, 0.3, true) : buried(t, t.some(i => inEar(all[i])) ? 0.3 : 0.75)))
  const used = new Map<number, number>(), v: Vtx[] = [], re = (i: number) => { let k = used.get(i); if (k === undefined) { used.set(i, (k = v.length)); v.push(all[i]) } return k }
  // The skirt carries only ink. With fur on it too, it would show as a loose flap once the cat moves.
  const inked = new Map<number, number>(), line = (i: number) => { let k = inked.get(i); if (k === undefined) { inked.set(i, (k = v.length)); v.push({ ...all[i], u: -1, v: -1 }) } return k }
  return { name, v, tris: keep.flat().map(re), skirt: rim.flat().map(line) }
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
  shape.globalCompositeOperation = 'destination-in'; shape.beginPath(); for (const l of lines) { l.forEach((p, i) => (i ? shape.lineTo(...p) : shape.moveTo(...p))); shape.closePath() } shape.fill()
  const mesh = createCanvas(ART, ART).getContext('2d'); for (const T of [m.skirt, m.tris]) for (let t = 0; t < T.length; t += 3) { mesh.beginPath(); for (let k = 0; k < 3; k++) mesh.lineTo(m.v[T[t + k]].x, m.v[T[t + k]].y); mesh.closePath(); mesh.fill(); mesh.stroke() }
  // The skirt has small gaps where one fold of the body passes behind another. Close them, so the outline has no nicks.
  const I = ink.getImageData(0, 0, ART, ART).data, M = mesh.getImageData(0, 0, ART, ART).data, bare = (i: number) => I[i * 4 + 3] > 40 && M[i * 4 + 3] < 200, done = new Uint8Array(n), base = m.v.length
  for (let i = 0; i < n; i++) { if (done[i] || !bare(i)) continue; const gap = [i]; done[i] = 1; for (let h = 0; h < gap.length; h++) for (const d of [-1, 1, -ART, ART, 1 - ART, ART - 1, -1 - ART, ART + 1]) { const j = gap[h] + d; if (j >= 0 && j < n && !done[j] && bare(j)) { done[j] = 1; gap.push(j) } }
    if (gap.length > 90) continue
    const X = gap.map(j => j % ART), Y = gap.map(j => Math.floor(j / ART)), [x0, x1, y0, y1] = [Math.min(...X) - 2, Math.max(...X) + 3, Math.min(...Y) - 2, Math.max(...Y) + 3]; let near = m.v[0], best = 1e9; for (let k = 0; k < base; k++) { const v = m.v[k], d = Math.hypot(v.x - (x0 + x1) / 2, v.y - (y0 + y1) / 2); if (d < best) { best = d; near = v } }
    if (near.thin || near.neck || best > 24 || (m.name === 'torso' && NEAR[Math.round((y0 + y1) / 2) * ART + Math.round((x0 + x1) / 2)] > near.d + 5)) continue
    const a = m.v.length; for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) { let o = near, e = 1e9; for (let k = 0; k < base; k++) { const q = m.v[k], d = Math.hypot(q.x - x, q.y - y); if (d < e) { e = d; o = q } } m.v.push({ ...o, x, y, u: -1, v: -1 }) } m.skirt.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); mesh.fillRect(x0, y0, x1 - x0, y1 - y0) }
  ink.globalCompositeOperation = 'destination-in'; ink.drawImage(mesh.canvas, 0, 0); ink.globalCompositeOperation = 'source-over'
  shape.drawImage(mesh.canvas, 0, 0); shape.globalCompositeOperation = 'source-over' // never paint where there is no mesh to carry it
}

/** The lids, drawn shut: the fur just above and just below each opening, stretched to meet at the closed line. Each point also carries where it sits when the eye is open, so the game can slide the lids over the eye. */
type Rim = { x: number; top: number; bot: number; line: number }[]
const LID = 3.4 // how far the upper lid's dark edge hangs below the line, in pixels
function eyelids(V: Vtx[], T: number[][], rims: Rim[]): M {
  const front = T.filter(t => area(V, t[0], t[1], t[2]) * FRONT > 0.02), v: Vtx[] = [], tris: number[] = []
  const skin = (x: number, y: number): Vtx | null => { let best: Vtx | null = null
    for (const [a, b, c] of front) { const A = V[a], B = V[b], C = V[c]; if (Math.max(A.x, B.x, C.x) < x || Math.min(A.x, B.x, C.x) > x || Math.max(A.y, B.y, C.y) < y || Math.min(A.y, B.y, C.y) > y) continue
      const D = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y), p = ((B.x - x) * (C.y - y) - (C.x - x) * (B.y - y)) / D, q = ((C.x - x) * (A.y - y) - (A.x - x) * (C.y - y)) / D, r = 1 - p - q; if (p < -1e-4 || q < -1e-4 || r < -1e-4) continue
      const mix = (k: 'd' | 'u' | 'v' | 'nx' | 'ny' | 'nz') => A[k] * p + B[k] * q + C[k] * r, d = mix('d'); if (best && best.d >= d) continue
      const w: Record<string, number> = {}; for (const [o, m] of [[A, p], [B, q], [C, r]] as [Vtx, number][]) for (const n in o.w) w[n] = (w[n] ?? 0) + o.w[n] * m
      best = { ...A, x, y, d, u: mix('u'), v: mix('v'), nx: mix('nx'), ny: mix('ny'), nz: mix('nz'), w, fade: 1, ink: 0 } } return best }
  for (const rim of rims) { const h = Math.max(...rim.map(p => p.bot - p.top)), n = rim.length
    for (const up of [false, true]) { const s = up ? -1 : 1, most = h * (up ? 0.9 : 0.5), rows = 7, edge = rim.map(p => (up ? p.top - 1.5 : p.bot + 1.5))
      const reach = rim.map((p, i) => { let m = 0, was = skin(p.x, edge[i]); while (m < most) { const q = skin(p.x, edge[i] + s * (m + 1)); if (!q || !was || Math.abs(q.d - was.d) > 14 || Math.abs(q.v - was.v) > 60) break; was = q; m++ } return m }), even = reach.map((_, i) => { let a = 1e9; for (let d = -1; d <= 1; d++) a = Math.min(a, reach[i + d] ?? 1e9); return a }), good = even.flatMap((m, i) => (m > 3 && i && i < n - 1 ? [i] : []))
      const at: number[][] = rim.map((p, i) => { const out: number[] = [], far = edge[i] + s * even[i]; let last: Vtx | null = null
        for (let r = 0; r < rows; r++) { const y = far + (edge[i] - far) * (r / (rows - 1)), own: Vtx | null = skin(p.x, y) ?? last, j = even[i] <= 3 && good.length ? good.reduce((a, b) => (Math.abs(b - i) < Math.abs(a - i) ? b : a)) : -1
          const o: Vtx | null = (j >= 0 && skin(rim[j].x, edge[j] + s * even[j] * (1 - (0.7 * r) / (rows - 1)))) || own; if (!o) return []; last = o // at the edge of the face there is no fur to stretch, so it borrows the next strip's
           out.push(v.length); v.push({ ...o, x: p.x, y: far + (p.line - far) * (r / (rows - 1)), open: { ...o, x: p.x, y } }) }
        if (up && last) { const hang = LID * Math.sin((Math.PI * (i + 0.5)) / n); out.push(v.length); v.push({ ...last, x: p.x, y: p.line + hang, open: { ...last, x: p.x, y: edge[i] + hang } }) } return out })
      for (let i = 0; i + 1 < n; i++) for (let r = 0; r + 1 < Math.min(at[i].length, at[i + 1].length); r++) { const [a, b, c, d] = [at[i][r], at[i + 1][r], at[i][r + 1], at[i + 1][r + 1]]; for (const t of [[a, b, c], [b, d, c]]) tris.push(...(area(v, t[0], t[1], t[2]) * FRONT < 0 ? [t[0], t[2], t[1]] : t)) } } }
  return { name: 'blink', v, skirt: [], tris }
}

/** Eyes, whiskers and the closed-eye line, each hidden by whatever stands in front of it on the head. */
function features(G: Posed, body: Vtx[], front: number[], deg: number, L: Record<string, SKRSContext2D>) {
  const K = 3, N = ART * K, z = new Float32Array(N * N).fill(-1e9); scan(body, front, K, () => {}, z)
  const layer = (m: Mesh, to: SKRSContext2D, bias: number, colour: (s: (f: (v: Vtx) => number) => number) => number[], V: Vtx[]) => { const T = m.tris, c = createCanvas(N, N).getContext('2d'), im = c.createImageData(N, N), zz = z.slice(); let any = false, sum = 0, cnt = 0
    for (let i = 0; i < zz.length; i++) zz[i] -= bias
    scan(V, T, K, (i, w, t, d) => { const o = colour(f => f(V[t[0]]) * w[0] + f(V[t[1]]) * w[1] + f(V[t[2]]) * w[2]); for (let q = 0; q < 4; q++) im.data[i * 4 + q] = o[q]; any = true; sum += d; cnt++ }, zz)
    if (any) { c.putImageData(im, 0, 0); to.imageSmoothingEnabled = true; to.imageSmoothingQuality = 'high'; to.drawImage(c.canvas, 0, 0, ART, ART) } return any ? sum / cnt : 0 }
  const eyes = place(G.eyes, deg), half = eyes.length / 2, seen = [new Map<number, [number, number]>(), new Map<number, [number, number]>()]
  const depth = layer(G.eyes, L.eyes, 0, () => [255, 255, 255, 255], eyes) // only the opening between the lids. The game paints the eye itself, so its colour and pupil can change
  const wv = place(G.whiskers, deg), wd = layer(G.whiskers, L.whiskers, 6, () => [255, 252, 244, 235], wv)
  if (depth) { const A = L.eyes.getImageData(0, 0, ART, ART).data
    for (const k of [0, 1]) { const e = eyes.slice(k * half, (k + 1) * half), other = eyes.slice((1 - k) * half, (2 - k) * half), mx = (q: Vtx[], j: 'x' | 'd') => q.reduce((a, v) => a + v[j], 0) / q.length, cx = mx(e, 'x'), side = Math.abs(cx - mx(other, 'x')) < 16, ox = side ? cx + (deg === 90 ? -1 : 1) * 1e3 : mx(other, 'x'), x0 = Math.floor(Math.min(...e.map(v => v.x))), x1 = Math.ceil(Math.max(...e.map(v => v.x))), y0 = Math.floor(Math.min(...e.map(v => v.y))), y1 = Math.ceil(Math.max(...e.map(v => v.y)))
      if (side && mx(e, 'd') < mx(other, 'd')) continue // from the side only the near eye shows
      for (let x = x0; x <= x1; x++) { if (Math.abs(x - cx) > Math.abs(x - ox)) continue; let a = -1, b = -1; for (let y = y0; y <= y1; y++) if (A[(y * ART + x) * 4 + 3] > 120) { if (a < 0) a = y; b = y } if (a >= 0) seen[k].set(x, [a, b]) }
      const X = [...seen[k].keys()]; if (X.length < 7) continue
      const l = X[0], r = X[X.length - 1], top = Math.min(...X.map(x => seen[k].get(x)![0])), bot = Math.max(...X.map(x => seen[k].get(x)![1])), w = r - l, h = bot - top
      // a soft shadow under the lid, then a tapering line along it, a little longer at the outer corner
      L.eyes.save(); L.eyes.globalCompositeOperation = 'source-atop'; const g = L.eyes.createLinearGradient(0, top, 0, top + h * 0.5); g.addColorStop(0, 'rgba(30,18,26,0.5)'); g.addColorStop(1, 'rgba(30,18,26,0)'); L.eyes.fillStyle = g; L.eyes.fillRect(l - 1, top - 1, w + 2, h + 2); L.eyes.restore()
      const outer = cx > ox ? 1 : -1, cut = X.length * 0.2, line = X.filter((_, i) => (outer > 0 ? i : X.length - 1 - i) >= cut).map(x => { let a = 0, n = 0; for (let d = -3; d <= 3; d++) { const q = seen[k].get(x + d); if (q) { a += q[0]; n++ } } return [x + 0.5, a / n] as P2 }), end = outer > 0 ? line[line.length - 1] : line[0], tip: P2 = [end[0] + outer * FACE.lash * 0.9, end[1] - FACE.lash * 0.2]; outer > 0 ? line.push(tip) : line.unshift(tip)
      ribbon(L.lash, line, t => { const q = outer > 0 ? t : 1 - t; return FACE.lash * Math.min(1, 0.15 + q * 1.4, (1 - q) * 5 + 0.2) }, `rgb(${INK})`)
      const R = Math.max(1.9, h * 0.105) * FACE.shine; L.lash.fillStyle = '#fffdf2'; L.lash.beginPath(); L.lash.ellipse(l + w * 0.64, top + h * 0.3, Math.min(R, w * 0.2), R, 0, 0, 7); L.lash.fill()
      L.lash.globalAlpha = 0.75; L.lash.beginPath(); L.lash.ellipse(l + w * 0.36, top + h * 0.72, Math.min(R * 0.5, w * 0.1), R * 0.5, 0, 0, 7); L.lash.fill(); L.lash.globalAlpha = 1 } }
  // shut, the lids meet towards the lower rim
  const rims: Rim[] = seen.filter(m => m.size > 6).map(m => { const X = [...m.keys()], l = X[0], r = X[X.length - 1], mean = (x: number, j: 0 | 1) => { let a = 0, n = 0; for (let d = -3; d <= 3; d++) { const q = m.get(x + d); if (q) { a += q[j]; n++ } } return a / n }, end = (x: number, by: number) => { const y = (m.get(x)![0] + m.get(x)![1] + 1) / 2; return { x: x + 0.5 + by, top: y, bot: y, line: y } }
    return [end(l, -1.5), ...X.filter((x, i) => i % 2 === 0 || x === r).map(x => { const top = Math.min(mean(x, 0), m.get(x)![0]), bot = Math.max(mean(x, 1), m.get(x)![1]) + 1; return { x: x + 0.5, top, bot, line: top + (bot - top) * 0.74 } }), end(r, 1.5)] })
  for (const R of rims) for (let k = 0; k < 2; k++) { const L0 = R.map(p => p.line); for (let i = 1; i + 1 < R.length; i++) R[i].line = (L0[i - 1] + L0[i] * 2 + L0[i + 1]) / 4 }
  return { depth, rims, whiskers: wd, box: [Math.min(...wv.map(v => v.x)) - 4, Math.min(...eyes.map(v => v.y), ...wv.map(v => v.y)) - 4, Math.max(...wv.map(v => v.x)) + 4, Math.max(...wv.map(v => v.y)) + 4], eyeBox: [Math.min(...eyes.map(v => v.x)) - 8, Math.min(...eyes.map(v => v.y)) - 8, Math.max(...eyes.map(v => v.x)) + 8, Math.max(...eyes.map(v => v.y)) + 4] }
}

const R1 = (x: number) => Math.round(x * 10) / 10
const dump = (m: M, bones: string[]) => ({
  name: m.name, x: m.v.map(v => R1(v.x)), y: m.v.map(v => R1(v.y)), d: m.v.map(v => R1(v.ease ? v.ease(v) : v.d)), u: m.v.map(v => R1(v.u)), v: m.v.map(v => R1(v.v)), f: m.v.map(v => Math.round(v.fade * 100) / 100),
  w: m.v.map(v => { const e = Object.entries(v.w).filter(e => e[1] > 0.02).sort((a, b) => b[1] - a[1]).slice(0, 4), t = e.reduce((a, q) => a + q[1], 0); return e.flatMap(([b, w]) => [bones.indexOf(b), Math.round((w / t) * 1000) / 1000]) }),
  skirt: m.skirt, tris: m.tris, ...(m.name === 'blink' && { open: { x: m.v.map(v => R1(v.open!.x)), y: m.v.map(v => R1(v.open!.y)), d: m.v.map(v => R1(v.ease!(v.open!))) } }),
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
/** The hollow of the left ear on the coat map, traced along the ridge of the model's ear. The model's pink runs well past it onto the forehead. */
const SPILL: P2[] = [[428, 150], [440, 96], [500, 66], [600, 62], [668, 92], [690, 150], [682, 215], [655, 262], [600, 278], [548, 270], [508, 240], [478, 200], [440, 178]]
const soft = (pts: P2[], blur: number) => { const n = pts.length, c = createCanvas(COAT, COAT / 2).getContext('2d'); c.fillStyle = '#fff'; c.filter = `blur(${blur}px)`; c.beginPath(); pts.forEach((p, i) => { const q = pts[(i + 1) % n], m: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; if (!i) { const l = pts[n - 1]; c.moveTo((l[0] + p[0]) / 2, (l[1] + p[1]) / 2) } c.quadraticCurveTo(p[0], p[1], m[0], m[1]) }); c.closePath(); c.fill(); return c.getImageData(0, 0, COAT, COAT / 2).data }
const BOX = [400, 40, 720, 300] // part of the map that holds the ear
function furOverSpill(d: Uint8ClampedArray) { // puts fur where the pink ran past the ear, on both sides
  const hollow = soft(EAR, 1), area = soft(SPILL, 5), [X0, Y0, X1, Y1] = BOX, W = X1 - X0, H = Y1 - Y0
  for (const flip of [false, true]) { const at = (x: number, y: number) => ((flip ? COAT - 1 - y : y) * COAT + x) * 4, k = new Float32Array(W * H), v = new Float32Array(W * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, g = ((y + Y0) * COAT + x + X0) * 4 + 3; k[i] = hollow[g] > 100 ? -1 : area[g] / 255; for (let c = 0; c < 3; c++) v[i * 3 + c] = d[at(x + X0, y + Y0) + c] }
    for (let r = 0; r < 1500; r++) for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (k[i] < 0.02 && k[i] >= 0) continue; for (let c = 0; c < 3; c++) { const s = (v[(i - 1) * 3 + c] + v[(i + 1) * 3 + c] + v[(i - W) * 3 + c] + v[(i + W) * 3 + c]) / 4; v[i * 3 + c] += (s - v[i * 3 + c]) * 1.7 } } // smooth colour from the fur all around
    const lum = (x: number, y: number) => { const i = at(x, y); return d[i] + d[i + 1] + d[i + 2] + 1 }, grain = (x: number, y: number) => { const a = x + 60, b = y + 330; let s = 0; for (let j = -6; j <= 6; j += 2) for (let i = -6; i <= 6; i += 2) s += lum(a + i, b + j); return clamp((lum(a, b) * 49) / s, 0.7, 1.35) } // strands borrowed from the neck
    const G = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) G[y * W + x] = grain(x + X0, y + Y0)
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x, a = clamp(k[i]); if (k[i] <= 0) continue; for (let c = 0; c < 3; c++) { const j = at(x + X0, y + Y0) + c; d[j] += (v[i * 3 + c] * G[i] - d[j]) * a } } }
}
/** The nose. The model has a plain round patch there. This is a small, soft triangle in the same simple style as the eyes: one highlight and no hard detail. */
const SEAM: P2[] = [[309.2, 270.3], [304, 283.9], [296.9, 303.7], [288.2, 322.4], [286.9, 336.6], [292, 356.9], [294.3, 375.2]] // the middle of the face on the coat map
const NOSE = { top: 304, foot: 339, wide: 17, corner: 0.42 }
const across = (x: number, y: number) => { let i = 0; while (i < SEAM.length - 2 && y > SEAM[i + 1][1]) i++; const [a, b] = [SEAM[i], SEAM[i + 1]]; return x + 0.5 - (a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])) }
const down = (y: number) => (y - NOSE.top) / (NOSE.foot - NOSE.top)
const breadth = (t: number) => { if (t <= 0 || t >= 1) return -4; const c = NOSE.corner; return NOSE.wide * (t < c ? Math.sqrt(1 - (1 - t / c) ** 2) : Math.cos(((t - c) / (1 - c)) * (Math.PI / 2)) ** 0.8) }
const leather = (x: number, y: number) => sstep(-1.6, 1.6, breadth(down(y)) - across(x, y)) * sstep(-1.2, 1.2, y - NOSE.top)
const noseLight = (x: number, y: number) => 1.04 + 0.42 * (1 - sstep(0.35, 1, Math.hypot(Math.max(0, across(x, y)) / 9, ((down(y) - 0.3) * (NOSE.foot - NOSE.top)) / 5))) - 0.16 * sstep(0.4, 1, down(y))
function furRoundNose(d: Uint8ClampedArray) { // fur where the round patch reached past the new shape
  for (const flip of [false, true]) { const at = (x: number, y: number) => ((flip ? COAT - 1 - y : y) * COAT + x) * 4, mean = (x: number, y: number, c: number) => { let s = 0; for (let j = -3; j <= 3; j++) for (let i = 0; i < 7; i++) s += d[at(Math.round(x) + i, Math.round(y) + j) + c]; return s / 49 }
    const put: [number, number[], number][] = []
    for (let y = 286; y < 353; y++) for (let x = 240; x < 330; x++) { const a = across(x, y), k = (1 - leather(x, y)) * (1 - sstep(28, 34, a)) * sstep(286, 290, y) * (1 - sstep(349, 353, y)) * (y > 343 && a < 7 ? 0 : 1); if (k < 0.01) continue
      const edge = x + 0.5 - a, rw = 1 / Math.max(2, 36 - Math.max(0, a)), tw = 1 / Math.max(2, y - 282), grain = clamp((d[at(x + 44, y)] + d[at(x + 44, y) + 1]) / (mean(x + 41, y, 0) + mean(x + 41, y, 1) + 1), 0.8, 1.2)
      put.push([at(x, y), [0, 1, 2].map(c => ((mean(edge + 35, y, c) * rw + mean(edge + Math.max(2, a), 280, c) * tw) / (rw + tw)) * grain), k]) }
    for (const [i, v, k] of put) for (let c = 0; c < 3; c++) d[i + c] += (v[c] - d[i + c]) * k }
}
/** Where bare skin shows, so its colour can be chosen: red for the inner ear, green for the nose, blue for how light the skin is. */
function bare(white: Uint8ClampedArray) {
  const ear = soft(EAR, 2), deep = soft(EAR, 22), c = createCanvas(COAT, COAT / 2).getContext('2d'), o = c.createImageData(COAT, COAT / 2)
  for (let y = 0; y < COAT / 2; y++) for (let x = 0; x < COAT; x++) { const i = (y * COAT + x) * 4, r = white[i], lum = (r + white[i + 1] + white[i + 2]) / 3
    const e = ear[i + 3] / 255, n = x < 330 && y > 280 && y < 356 ? leather(x, y) : 0
    o.data[i] = 255 * e; o.data[i + 1] = 255 * n; o.data[i + 2] = e ? 128 * (1.12 - 0.5 * sstep(0.45, 1, deep[i + 3] / 255)) : n ? 128 * noseLight(x, y) : 128 * clamp(lum / 172, 0.6, 1.25); o.data[i + 3] = 255 }
  c.putImageData(o, 0, 0); writeFileSync('public/cat/coats/bare.webp', c.canvas.toBuffer('image/webp', 96))
}
async function coats(lines: Record<string, [number, number][]>) {
  mkdirSync('public/cat/coats', { recursive: true })
  const mask = createCanvas(COAT, COAT).getContext('2d'); mask.lineWidth = 3; for (const l of Object.values(lines)) { mask.beginPath(); l.forEach(p => mask.lineTo(...p)); mask.closePath(); mask.fill(); mask.stroke() }
  const inside = mask.getImageData(0, 0, COAT, COAT).data, src = new Int32Array(COAT * COAT).fill(-1), q: number[] = []; for (let i = 0; i < src.length; i++) if (inside[i * 4 + 3] > 200) { src[i] = i; q.push(i) }
  for (let h = 0; h < q.length; h++) { const i = q[h], x = i % COAT; for (const j of [x ? i - 1 : -1, x < COAT - 1 ? i + 1 : -1, i - COAT, i + COAT]) if (j >= 0 && j < src.length && src[j] < 0) { src[j] = src[i]; q.push(j) } } // nearest fur, so nothing else bleeds in at the seams
  const TW = 160, thumbs = createCanvas(TW * COATS.length, 100).getContext('2d')
  for (const [k, [f]] of COATS.entries()) { const im = await loadImage(`source/cat-model/coats/${f}.jpg`), c = createCanvas(COAT, COAT).getContext('2d'); c.drawImage(im, 0, 0, COAT, COAT / 2, 0, 0, COAT, COAT / 2)
    c.save(); c.translate(COAT, COAT); c.rotate(Math.PI); c.drawImage(im, 0, COAT / 2, COAT, COAT / 2, 0, 0, COAT, COAT / 2); c.restore()
    const d = c.getImageData(0, 0, COAT, COAT), o = c.createImageData(COAT, COAT), A = new Uint32Array(d.data.buffer, d.data.byteOffset, COAT * COAT), B = new Uint32Array(o.data.buffer, o.data.byteOffset, COAT * COAT); for (let i = 0; i < A.length; i++) B[i] = A[src[i]]; if (f === 'White') bare(o.data); furOverSpill(o.data); furRoundNose(o.data); c.putImageData(o, 0, 0)
    writeFileSync(`public/cat/coats/${f}.webp`, c.canvas.toBuffer('image/webp', 82)); 
    c.globalCompositeOperation = 'destination-in'; c.beginPath(); lines.left.forEach(p => c.lineTo(...p)); c.closePath(); c.fill(); thumbs.drawImage(c.canvas, 220, 0, 1600, 1000, k * TW, 0, TW, 100) }
  writeFileSync('public/cat/coats/thumbs.webp', thumbs.canvas.toBuffer('image/webp', 88))
}

mkdirSync('public/cat/rig', { recursive: true })
const cfg: any = { art: ART, scale: SCALE, origin: [OX, OY], pitch: PITCH, coat: COAT, dirs: DIRS, coats: COATS, faces: { kitten: 'Kitten', adult: 'Adult' }, poses: {} }
{ const c = createCanvas(256, 256).getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(await loadImage('source/cat-model/Eyes_Green.jpg'), 0, 0, 256, 256); writeFileSync('public/cat/eye.webp', c.canvas.toBuffer('image/webp', 92)) }
const rest = build('stand'); cfg.outlines = outlines(rest.body); if (Object.keys(cfg.outlines).length !== 2) throw new Error('Coat map: expected a left and a right side')
// A short or long muzzle has its own drawings of the face. The rest of the cat is shared with the normal one.
const faceParts = (m: string) => MUZZLES[m].wedge ? [...FACE_PARTS, 'earL', 'earR', 'torso'] : FACE_PARTS
const FACE_PARTS = ['head', 'eyes', 'lash', 'blink', 'whiskers']; cfg.muzzles = Object.keys(MUZZLES).filter(m => m !== 'normal')
for (const age of Object.keys(cfg.faces)) for (const muzzle of ['normal', ...cfg.muzzles]) for (const pose of ['stand', 'sit']) {
  const plain = muzzle === 'normal', face = plain ? age : `${age}-${muzzle}`
  const reg = regions(build('stand', age, muzzle).body), G = build(pose, age, muzzle), names = G.bones.map(b => b.name), id = `${face}-${pose}`; if (plain) cfg.poses[id] = { bones: G.bones }
  for (const dir of Object.keys(DIRS)) {
    if (only && only !== `${id}-${dir}`) continue
    PROFILE = dir === 'E'; const deg = DIRS[dir], V = place(G.body, deg)
    // seen from the front the chest hangs forward and would be a dark band above the legs, and from behind the raised tail shows only its underside. Light them more softly
    const soft = dir === 'S' ? 1 : dir === 'SE' ? 0.5 : dir === 'E' ? 0 : 0.8
    for (const v of V) { const k = v.ny > 0 ? soft * clamp(Object.entries(v.w).reduce((a, [b, f]) => a + ((dir === 'S' || dir === 'SE' ? /^(chest|neck|F.[01])/ : /^tail/).test(b) ? f : 0), 0)) : 0; if (k) { v.ny *= 1 - 0.8 * k; const l = Math.hypot(v.nx, v.ny, v.nz) || 1; v.nx /= l; v.ny /= l; v.nz /= l } }
    const T: number[][] = []; for (let t = 0; t < G.body.tris.length; t += 3) T.push(G.body.tris.slice(t, t + 3))
    FRONT = Math.sign(T.reduce((a, t) => a + area(V, t[0], t[1], t[2]) * Math.sign(V[t[0]].nz + V[t[1]].nz + V[t[2]].nz), 0))
    const order = ORDER[pose][dir], rank = (n: string) => order.indexOf(n), parts: M[] = [], out = `art/${face}/${pose}/${dir}`; if (wantArt) mkdirSync(out, { recursive: true })
    const C = () => createCanvas(ART, ART).getContext('2d'), save = (n: string, k: string, c: SKRSContext2D) => (plain || faceParts(muzzle).includes(n)) && writeFileSync(`${out}/${n}.${k}.png`, c.canvas.toBuffer('image/png'))
    const L = { eyes: C(), lash: C(), whiskers: C() }, F = features(G, V, T.filter(t => area(V, t[0], t[1], t[2]) * FRONT > 0).flat(), deg, L)
    whole(V, T)
    const mid = middle(G, reg, deg), ease = easing(G, reg, deg, mid), onHead = (m: M) => { m.v.forEach(v => (v.ease = q => q.d + (mid - q.d) * HEAD)); return m }
    UNDER = order.slice(0, rank('head')); LEVELS = order; TOP.fill(99); for (const t of T) if (area(V, t[0], t[1], t[2]) * FRONT > 0.02) cover(V, t, (i, d) => { if (d > NEAR[i] - 0.01) TOP[i] = Math.max(...t.map(k => rank(reg.label[k]))) })
    for (const n of order) {
      if (!plain && n !== 'head' && !faceParts(muzzle).includes(n)) continue
      const far = reg.far[n], R = over(n), Q = V.map((v, i) => ({ ...v, thin: reg.far.earL[i] < 8 || reg.far.earR[i] < 8, neck: n === 'head' && reg.far.torso[i] < 22, ease: ease(i), fade: !far[i] ? 1 : rank(reg.label[i]) < rank(n) ? 1 - sstep(0.1, 0.95, far[i] / R) : 1, ink: far[i] ? 1 - (n === 'head' && PROFILE ? sstep(0.45, 1, far[i] / R) : sstep(0.1, 0.7, far[i] / R)) : 1 }))
      if (n === 'tail' && dir === 'N') Q.forEach((v, i) => { v.fade = far[i] ? 0 : sstep(0.05, 0.55, reg.far.torso[i] / over('torso')); v.ink = sstep(0.3, 0.8, v.fade) }) // from behind, the folds where the tail turns up stay under the rump
      const m = part(n, Q, T.filter(t => t.some(i => !far[i]) || t.every(i => far[i] < R))); if (n === 'tip' && pose === 'sit' && dir === 'N') m.skirt = [] // this tail points straight at the viewer, and its line would tear when it swings
      parts.push(m)
      { const sh = C(), ink = C(); drawPart(m, n.startsWith('leg') && rank(n) < rank('torso') && dir !== 'S' && dir !== 'N', sh, ink)
        for (const t of G.toes) if (t.leg === n) { const run: P2[] = []; for (const p of t.line) { const q = project(p, deg), x = OX + q[0] * SCALE, y = OY + q[1] * SCALE; if (NEAR[Math.round(y) * ART + Math.round(x)] < q[2] * SCALE + 2.5) run.push([x, y]) }
          if (run.length < 4) continue; ink.save(); ink.globalCompositeOperation = 'source-over'; ribbon(ink, run, u => 7 * Math.sin(Math.PI * (0.05 + 0.75 * u)), `rgba(${INK},0.16)`); ribbon(ink, run, u => 2.8 * Math.min(1, u * 2.2 + 0.1), `rgba(${INK},0.85)`); ink.restore() }
        if (wantArt) { save(n, 'shape', sh); save(n, 'ink', ink) } }
      if (n !== 'head') continue
      if (F.depth) { { const e = place(G.eyes, deg), t: number[][] = []; for (let q = 0; q < G.eyes.tris.length; q += 3) t.push(G.eyes.tris.slice(q, q + 3)); e.forEach(v => { v.u = (v.u + 2) * COAT; v.v *= COAT }) // u from 2 to 3 means the eye picture, not the coat
        parts.push(onHead(part('eyes', e, t, false)), onHead(overlay('lash', F.eyeBox, F.depth, 'head'))) }; const lid = onHead(eyelids(V, T, F.rims)); if (lid.tris.length) parts.push(lid)
        if (wantArt) { save('eyes', 'shape', L.eyes); save('eyes', 'ink', C()); save('lash', 'ink', L.lash); const sh = C(), none = C(), ink = C(); if (lid.tris.length) { drawPart(lid, false, sh, none); save('blink', 'shape', sh)
          for (const l of F.rims) ribbon(ink, l.map(p => [p.x, p.line + 1.2] as P2), t => 3.8 * Math.sin(Math.PI * (0.1 + 0.8 * t)), `rgb(${INK})`)
          ink.globalCompositeOperation = 'destination-in'; ink.beginPath(); for (let t = 0; t < lid.tris.length; t += 3) { const q = lid.tris.slice(t, t + 3).map(i => lid.v[i]); if ((q[1].x - q[0].x) * (q[2].y - q[0].y) < (q[2].x - q[0].x) * (q[1].y - q[0].y)) q.reverse(); q.forEach((v, k) => (k ? ink.lineTo(v.x, v.y) : ink.moveTo(v.x, v.y))); ink.closePath() } ink.fill()
          save('blink', 'ink', ink) } } }
      if (F.whiskers) { parts.push(onHead(overlay('whiskers', F.box, F.whiskers, 'head'))); if (wantArt) save('whiskers', 'ink', L.whiskers) }
    }
    writeFileSync(`public/cat/rig/${id}-${dir}.json`, JSON.stringify({ face, pose, dir, parts: parts.filter(p => plain || faceParts(muzzle).includes(p.name)).map(p => dump(p, names)) }))
    console.log(face, pose, dir, 'verts', parts.reduce((a, p) => a + p.v.length, 0), 'tris', parts.reduce((a, p) => a + p.tris.length / 3, 0))
  }
}
writeFileSync('public/cat/skeleton.json', JSON.stringify(cfg))
if (process.argv.includes('--coats')) await coats(cfg.outlines)
