// Anatomical guide: a proportion model used ONLY at build time to place meshes, coat UVs, weights and
// stand-in artwork consistently in every direction. Nothing here ships to the browser.
// Cat space: x forward, y left, z up, ground z=0. Units ~ half a centimetre.
export type V3 = [number, number, number]
export const COAT = 2048
export const PITCH = (28 * Math.PI) / 180
export const DIRS: Record<string, number> = { E: 0, SE: 45, S: 90, NE: -45, N: -90 }

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const norm = (a: V3): V3 => mul(a, 1 / (Math.hypot(...a) || 1))
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }

/** Cat space -> [screen x, screen y (down), depth towards viewer] */
export function project(p: V3, deg: number): V3 {
  const a = (deg * Math.PI) / 180, gx = p[0] * Math.cos(a) + p[1] * Math.sin(a), gy = p[0] * Math.sin(a) - p[1] * Math.cos(a)
  return [gx, gy * Math.sin(PITCH) - p[2] * Math.cos(PITCH), gy * Math.cos(PITCH) + p[2] * Math.sin(PITCH)]
}

export interface Grid { name: string; R: number; N: number; pos: V3[]; nrm: V3[]; uv: [number, number][]; s: number[]; th: number[]; w: Record<string, number>[] }
type Frame = { c: V3; up: V3; side: V3; ru: number; rd: number; rs: number }

function cr(keys: number[][], t: number) { // Catmull-Rom through key rows
  const n = keys.length - 1, i = Math.min(n - 1, Math.floor(t)), f = t - i
  const P = (k: number) => keys[clamp(k, 0, n)]
  return P(0).map((_, j) => { const [a, b, c, d] = [P(i - 1)[j], P(i)[j], P(i + 1)[j], P(i + 2)[j]]
    return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f * f * f) })
}

function tube(name: string, R: number, N: number, frame: (t: number) => Frame, sharp = 0): Omit<Grid, 'uv' | 'w'> {
  const pos: V3[] = [], s: number[] = [], th: number[] = []
  for (let i = 0; i <= R; i++) {
    const f = frame(i / R)
    for (let j = 0; j <= N; j++) {
      const a = -Math.PI + (2 * Math.PI * j) / N, c = Math.cos(a), q = Math.sin(a)
      const r = c > 0 ? f.ru : f.rd
      pos.push(add(f.c, add(mul(f.up, c * r), mul(f.side, q * f.rs * (1 - sharp * Math.max(0, c) ** 3)))))
      s.push(i / R); th.push(a)
    }
  }
  const at = (i: number, j: number) => pos[clamp(i, 0, R) * (N + 1) + ((j + N) % N)]
  const cen: V3[] = []
  for (let i = 0; i <= R; i++) { let m: V3 = [0, 0, 0]; for (let j = 0; j < N; j++) m = add(m, at(i, j)); cen.push(mul(m, 1 / N)) }
  const nrm: V3[] = []
  for (let i = 0; i <= R; i++) for (let j = 0; j <= N; j++) {
    const du = sub(at(i + 1, j), at(i - 1, j)), dv = sub(at(i, j + 1), at(i, j - 1))
    let n = cross(du, dv)
    if (i === 0 || i === R) n = i === 0 ? sub(cen[0], cen[1]) : sub(cen[R], cen[R - 1])
    else if (dot(n, sub(at(i, j), cen[i])) < 0) n = mul(n, -1)
    nrm.push(norm(n))
  }
  return { name, R, N, pos, nrm, s, th }
}

/** Tube along a curve in the sagittal plane. keys: [x, z, up, down, side] */
function sagittal(name: string, R: number, N: number, keys: number[][], scale = 1, o: V3 = [0, 0, 0], tilt = 0, flip = false) {
  const K = keys.length - 1, ct = Math.cos(tilt), st = Math.sin(tilt)
  return tube(name, R, N, t => {
    const k = cr(keys, t * K), a = cr(keys, clamp(t * K - 0.12, 0, K)), b = cr(keys, clamp(t * K + 0.12, 0, K))
    let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l
    if (flip) { tx = -tx; tz = -tz }
    const rot = (x: number, z: number): V3 => [x * ct - z * st, 0, x * st + z * ct]
    return { c: add(o, mul(rot(k[0], k[1]), scale)), up: rot(-tz, tx), side: [0, 1, 0], ru: Math.max(0, k[2]) * scale, rd: Math.max(0, k[3]) * scale, rs: Math.max(0, k[4]) * scale }
  })
}

/** Leg from horizontal rings. keys: [z, x, rx, ry, y]. theta 0 faces outward, +90deg faces forward. */
function leg(name: string, keys: number[][]) {
  const K = keys.length - 1
  return tube(name, 26, 16, t => { const k = cr(keys, t * K); const rx = Math.max(0, k[2]), ry = Math.max(0, k[3])
    return { c: [k[1], k[4], Math.max(0, k[0])], up: [0, 1, 0], side: [1, 0, 0], ru: ry, rd: ry, rs: rx } })
}

export interface Bone { name: string; parent: string | null; rest: V3 }
const TAILN = 5
interface PoseKeys { torso: number[][]; head: V3; headTilt: number; front: number[][]; hind: number[][]; tail: number[][]; bones: Record<string, V3> }

const POSES: Record<string, PoseKeys> = {
  stand: {
    torso: [[-43, 46, 0, 0, 0], [-41.5, 46, 8, 8, 7.5], [-37, 46.5, 11.5, 12, 10.5], [-28, 46.5, 12.5, 12.5, 11.5], [-15, 45, 12, 10.5, 11], [-1, 44, 12, 10.5, 11.5], [12, 44, 12.5, 12, 12], [23, 46.5, 12, 13.5, 12], [32, 53.5, 11.5, 13.5, 11.8], [39, 61, 10, 11, 10.8], [44, 68, 8.6, 8.6, 9.4], [46, 71, 0, 0, 0]],
    head: [47, 0, 73], headTilt: 0.1,
    front: [[54, 22, 0, 0, 6], [51, 22.5, 6, 3.5, 6.5], [44, 23, 8, 5, 7.2], [35, 23.5, 6.6, 4.8, 7.4], [26, 22.5, 4.9, 4.2, 7.4], [16, 24, 4.1, 3.7, 7.2], [8, 24.8, 4, 3.7, 7], [4, 26.4, 5.6, 4.7, 7], [1.6, 27.3, 6.3, 5, 7], [0, 27.3, 5.6, 4.4, 7], [0, 27.3, 0, 0, 7]],
    hind: [[56, -27, 0, 0, 5], [53, -27.5, 7, 3.5, 5.6], [45, -28, 12, 5.8, 6.6], [36, -27, 12.2, 6.4, 7.2], [28, -26.5, 9, 5.6, 7.4], [21, -30, 6, 4.5, 7.4], [15, -33.6, 4.4, 3.8, 7.2], [8, -33, 3.8, 3.6, 7], [4, -30.4, 6, 4.6, 7], [1.6, -29, 7, 5, 7], [0, -29, 6.2, 4.4, 7], [0, -29, 0, 0, 7]],
    tail: [[-38, 50, 0, 0, 0], [-40, 50.5, 3.6, 3.6, 3.6], [-49, 51.5, 3.9, 3.9, 3.9], [-58, 56, 4.3, 4.3, 4.3], [-64.5, 64, 4.8, 4.8, 4.8], [-67.5, 74, 5, 5, 5], [-67, 84, 4.6, 4.6, 4.6], [-63.5, 92, 3, 3, 3], [-62, 94.5, 0, 0, 0]],
    bones: { root: [-4, 0, 45], pelvis: [-18, 0, 47], chest: [10, 0, 46], neck: [29, 0, 54], head: [42, 0, 66], F0: [23, 7, 44], F1: [21.5, 7.4, 27], F2: [24.6, 7, 9], F3: [26, 7, 3], H0: [-26, 7, 45], H1: [-21, 7.4, 28], H2: [-34.5, 7, 14], H3: [-31, 7, 3] },
  },
  sit: {
    torso: [[-25, 7, 0, 0, 0], [-24, 8.5, 8, 7, 9], [-21, 12.5, 11, 11, 13], [-15.5, 19, 13, 14.5, 14.5], [-9, 28, 13.5, 14, 14], [-3, 37.5, 13, 12.5, 13], [2.5, 46.5, 12.5, 12.5, 12.4], [7.5, 54.5, 12, 12.5, 11.8], [12, 61.5, 10.5, 11, 10.5], [16, 67.5, 9, 9.5, 9.5], [19.5, 73, 8, 8, 8.5], [21, 76, 0, 0, 0]],
    head: [23, 0, 78.5], headTilt: 0.06,
    front: [[52, 6, 0, 0, 5], [49, 7, 6, 3.5, 5.6], [42, 9, 7.6, 4.8, 6.2], [33, 10.5, 6.2, 4.6, 6.2], [25, 11, 4.9, 4.2, 6], [16, 11.6, 4.2, 3.8, 5.7], [8, 12.2, 4.1, 3.8, 5.5], [4, 13.6, 5.7, 4.7, 5.5], [1.6, 14.5, 6.4, 5, 5.5], [0, 14.5, 5.7, 4.4, 5.5], [0, 14.5, 0, 0, 5.5]],
    hind: [[30, -10, 0, 0, 9], [28.5, -10, 6, 3, 9.4], [25, -9, 11, 5.4, 10], [20, -8, 13.5, 6.8, 10.6], [15, -7, 14, 7.2, 11], [11, -6, 13.2, 7, 11.2], [8, -4, 12.4, 6.4, 11.3], [6, -1, 12.6, 5.8, 11.3], [4, 1.5, 13.2, 5.3, 11.2], [1.6, 3, 13.4, 5.2, 11.2], [0, 3, 12.6, 4.6, 11.2], [0, 3, 0, 0, 11.2]],
    tail: [[-19, 8, 0, 0, 0], [-22, 7, 3.6, 3.6, 3.6], [-31, 5, 3.9, 3.9, 3.9], [-41, 4.6, 4.3, 4.3, 4.3], [-51, 5, 4.8, 4.8, 4.8], [-60, 7, 5, 5, 5], [-68, 11.5, 4.6, 4.6, 4.6], [-73, 18, 3, 3, 3], [-74, 20.5, 0, 0, 0]],
    bones: { root: [-4, 0, 34], pelvis: [-16, 0, 12], chest: [0, 0, 42], neck: [12, 0, 60], head: [18, 0, 71], F0: [9, 6, 42], F1: [10.6, 6, 27], F2: [12, 5.5, 9], F3: [13.4, 5.5, 3], H0: [-10, 10, 18], H1: [2, 10, 16], H2: [-8, 11, 5], H3: [2, 11, 3] },
  },
}

const HEAD = [[17.2, -3.4, 0, 0, 0], [16.6, -3.4, 2, 2.4, 2.6], [14.6, -3.5, 3.6, 4.4, 5], [11.2, -2.6, 5.8, 6, 7.4], [7, -0.8, 8.8, 8, 11], [1.5, 0, 11, 9.4, 13.6], [-4, 0.2, 11.8, 9.6, 14], [-9.5, 0, 10.2, 8.6, 12], [-13.6, -0.6, 6.4, 5.6, 7.4], [-15.2, -0.8, 0, 0, 0]]
const HS = 1.24

export interface Guide { grids: Grid[]; bones: Bone[]; faceAt: (y: number, z: number) => { p: V3; n: V3 } | null; head: V3 }

// Normalised weight falloff: each bone owns a centre along s; neighbours blend linearly-smoothly.
function chain(s: number, stops: [string, number][]) {
  const o: Record<string, number> = {}
  if (s <= stops[0][1]) return { [stops[0][0]]: 1 }
  for (let i = 0; i < stops.length - 1; i++) { const [a, sa] = stops[i], [b, sb] = stops[i + 1]
    if (s <= sb) { const t = sstep(0, 1, (s - sa) / (sb - sa)); o[a] = (o[a] ?? 0) + 1 - t; o[b] = (o[b] ?? 0) + t; return o } }
  return { [stops[stops.length - 1][0]]: 1 }
}

// Overall proportions: how long and how sturdy the cat is, applied to the pose keys below in one place.
const LONG = 0.87, STURDY = 1.09
for (const n in POSES) { const P = POSES[n], kx = n === 'stand' ? LONG : 1
  for (const k of P.torso) { k[0] *= kx; for (const i of [2, 3, 4]) k[i] *= STURDY }
  for (const k of [...P.front, ...P.hind]) { k[1] *= kx; k[2] *= STURDY; k[3] *= STURDY; k[4] *= 1.06 }
  for (const k of P.tail) { k[0] *= kx; for (const i of [2, 3, 4]) k[i] *= 1.12 }
  P.head[0] *= kx; for (const b in P.bones) P.bones[b][0] *= kx }

function raw(pose: string) {
  const K = POSES[pose]
  const torso = sagittal('torso', 40, 28, K.torso)
  const head = sagittal('head', 24, 32, HEAD, HS, K.head, K.headTilt, true)
  const tail = sagittal('tail', 28, 12, K.tail, 1, [0, 0, 0], 0, true)
  const ct = Math.cos(K.headTilt), st = Math.sin(K.headTilt)
  const hl = (x: number, y: number, z: number): V3 => add(K.head, mul([x * ct - z * st, y, x * st + z * ct], HS))
  const base = hl(-2.5, 7.6, 7), tip = hl(-3.5, 12.2, 22.5), ax = norm(sub(tip, base)), len = Math.hypot(...sub(tip, base))
  const face = norm([0.86, 0.42, 0.1]); const wide = norm(cross(ax, face)), thick = norm(cross(wide, ax))
  const earL = tube('earL', 12, 16, t => { const w = (6.9 * Math.pow(1 - t, 0.8)) * HS * (t > 0.985 ? 0 : 1)
    return { c: add(base, add(mul(ax, t * len), mul(thick, -1.2 * Math.sin(t * Math.PI)))), up: mul(thick, -1), side: mul(wide, 1), ru: w * 0.42, rd: w * 0.16, rs: w } })
  return { torso, head, tail, earL, legFL: leg('legFL', K.front), legHL: leg('legHL', K.hind) }
}

const arc = (g: Omit<Grid, 'uv' | 'w'>) => { // mean arc length along s, and half circumference per ring
  const L = [0], C: number[] = [], P = (i: number, j: number) => g.pos[i * (g.N + 1) + j]
  for (let i = 0; i <= g.R; i++) {
    let c = 0, l = 0
    for (let j = 0; j < g.N; j++) { c += Math.hypot(...sub(P(i, j + 1), P(i, j))); if (i) l += Math.hypot(...sub(P(i, j), P(i - 1, j))) }
    C.push(c / 2); if (i) L.push(L[i - 1] + l / g.N)
  }
  return { L, C }
}

// Coat layout, in atlas pixels. The atlas is mirror-symmetric about y=1024, which is what lets
// west-facing views and the symmetry brush work by flipping one coordinate.
export const CHARTS: Record<string, { x: number; y: number; k: number; disc?: boolean; label: string }> = {
  torso: { x: 26, y: 1024, k: 5.9, label: 'Torso' }, head: { x: 1072, y: 1024, k: 6.6, disc: true, label: 'Head' }, tail: { x: 1490, y: 1024, k: 5.6, label: 'Tail' },
  legHL: { x: 60, y: 300, k: 8.4, label: 'Left hind leg' }, legFL: { x: 780, y: 290, k: 9, label: 'Left front leg' }, earL: { x: 1500, y: 330, k: 13, label: 'Left ear' },
}
let UV: Record<string, [number, number][]> | null = null
function uvs() { // computed once, from the standing pose, and reused by every pose
  if (UV) return UV
  UV = {}
  for (const [n, g] of Object.entries(raw('stand'))) {
    const { L, C } = arc(g), ch = CHARTS[n]
    UV[n] = g.pos.map((_, k) => { const i = Math.floor(k / (g.N + 1)), a = g.th[k]
      return ch.disc ? [ch.x + L[i] * ch.k * Math.cos(a), ch.y - L[i] * ch.k * Math.sin(a)] : [ch.x + L[i] * ch.k, ch.y - (a / Math.PI) * C[i] * ch.k] })
  }
  return UV
}

const WEIGHTS: Record<string, (s: number, th: number) => Record<string, number>> = {
  torso: s => chain(s, [['pelvis', 0.2], ['root', 0.42], ['chest', 0.6], ['chest', 0.68], ['neck', 0.82], ['head', 0.97]]),
  head: () => ({ head: 1 }), earL: s => chain(s, [['head', 0], ['earL', 0.35]]),
  tail: s => chain(s, [['pelvis', 0.02], ['tail1', 0.14], ['tail2', 0.32], ['tail3', 0.5], ['tail4', 0.68], ['tail5', 0.86]]),
  legFL: s => chain(s, [['chest', 0.02], ['FL0', 0.2], ['FL0', 0.33], ['FL1', 0.46], ['FL1', 0.54], ['FL2', 0.66], ['FL3', 0.74]]),
  legHL: s => chain(s, [['pelvis', 0.04], ['HL0', 0.24], ['HL0', 0.33], ['HL1', 0.44], ['HL1', 0.5], ['HL2', 0.58], ['HL2', 0.64], ['HL3', 0.74]]),
}

export function build(pose: string): Guide {
  const r = raw(pose), uv = uvs(), grids: Grid[] = []
  for (const [n, g] of Object.entries(r)) {
    const G: Grid = { ...g, uv: uv[n], w: g.s.map((s, i) => WEIGHTS[n](s, g.th[i])) }
    grids.push(G)
    if (/L$/.test(n)) {
      const rn = (x: string) => x.replace(/^(F|H)L/, '$1R').replace('earL', 'earR')
      grids.push({ ...G, name: n.replace(/L$/, 'R'), pos: G.pos.map(p => [p[0], -p[1], p[2]]), nrm: G.nrm.map(p => [p[0], -p[1], p[2]]), uv: G.uv.map(p => [p[0], COAT - p[1]]), w: G.w.map(w => Object.fromEntries(Object.entries(w).map(([k, v]) => [rn(k), v]))) })
    }
  }
  const K = POSES[pose], B = K.bones, bones: Bone[] = [{ name: 'root', parent: null, rest: B.root }]
  const b = (name: string, parent: string, rest: V3) => bones.push({ name, parent, rest })
  b('pelvis', 'root', B.pelvis); b('chest', 'root', B.chest); b('neck', 'chest', B.neck); b('head', 'neck', B.head)
  for (const [q, y] of [['L', 1], ['R', -1]] as const) {
    const ear = r.earL.pos[0]; b('ear' + q, 'head', [ear[0], ear[1] * y, ear[2]])
    for (const [l, par] of [['F', 'chest'], ['H', 'pelvis']]) for (let i = 0; i < 4; i++) { const p = B[l + i]; b(l + q + i, i ? l + q + (i - 1) : par, [p[0], p[1] * y, p[2]]) }
  }
  for (let i = 1; i <= TAILN; i++) { const k = cr(K.tail, (0.06 + (i - 1) * 0.18) * (K.tail.length - 1)); b('tail' + i, i > 1 ? 'tail' + (i - 1) : 'pelvis', [k[0], 0, k[1]]) }

  const hg = grids.find(g => g.name === 'head')!
  const faceAt = (y: number, z: number) => { // hit the front of the head at face-plane coordinates
    const ct = Math.cos(K.headTilt), st = Math.sin(K.headTilt)
    const loc = (p: V3): V3 => { const q = mul(sub(p, K.head), 1 / HS); return [q[0] * ct + q[2] * st, q[1], -q[0] * st + q[2] * ct] }
    let best: { p: V3; n: V3 } | null = null, bx = -1e9
    for (let i = 0; i < hg.R; i++) for (let j = 0; j < hg.N; j++) for (const t of [[0, 1, hg.N + 1], [1, hg.N + 2, hg.N + 1]]) {
      const I = t.map(o => i * (hg.N + 1) + j + o), P = I.map(k => loc(hg.pos[k]))
      const d = (P[1][1] - P[0][1]) * (P[2][2] - P[0][2]) - (P[2][1] - P[0][1]) * (P[1][2] - P[0][2]); if (Math.abs(d) < 1e-9) continue
      const u = ((y - P[0][1]) * (P[2][2] - P[0][2]) - (P[2][1] - P[0][1]) * (z - P[0][2])) / d, v = ((P[1][1] - P[0][1]) * (z - P[0][2]) - (y - P[0][1]) * (P[1][2] - P[0][2])) / d
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue
      const x = P[0][0] + u * (P[1][0] - P[0][0]) + v * (P[2][0] - P[0][0])
      if (x > bx) { bx = x; const m = (A: V3[]) => add(A[I[0]], add(mul(sub(A[I[1]], A[I[0]]), u), mul(sub(A[I[2]], A[I[0]]), v))); best = { p: m(hg.pos), n: norm(m(hg.nrm)) } }
    }
    return best
  }
  return { grids, bones, faceAt, head: K.head }
}
