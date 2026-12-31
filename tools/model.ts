// Reads the cat model (source/cat-model/cat.glb) at build time and poses it. The proportions, coat map and joint
// positions of the game's cat all come from here, unchanged. The browser never loads the 3D model, only the 2D
// meshes that bake.ts draws from it.
// Cat space: x forward, y left, z up, ground z=0. Units ~ half a centimetre.
import { readFileSync } from 'node:fs'
export type V3 = [number, number, number]
export const COAT = 2048, PITCH = (28 * Math.PI) / 180
export const DIRS: Record<string, number> = { E: 0, SE: 45, S: 90, NE: -45, N: -90 }
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
/** Cat space -> [screen x, screen y (down), depth towards viewer] */
export function project(p: V3, deg: number): V3 {
  const a = (deg * Math.PI) / 180, gx = p[0] * Math.cos(a) + p[1] * Math.sin(a), gy = p[0] * Math.sin(a) - p[1] * Math.cos(a)
  return [gx, gy * Math.sin(PITCH) - p[2] * Math.cos(PITCH), gy * Math.cos(PITCH) + p[2] * Math.sin(PITCH)]
}

// ---- glTF, just enough of it
type M4 = number[] // column-major
const mul = (a: M4, b: M4): M4 => { const o = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o }
const at = (m: M4, p: readonly number[], w = 1): V3 => [0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r] * w) as V3
const trs = (t: number[], q: number[], s: number[]): M4 => { const [x, y, z, w] = q
  return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1] }
const about = (p: V3, a: number): M4 => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, p[1] - c * p[1] + s * p[2], p[2] - s * p[1] - c * p[2], 1] } // turn about the side-to-side axis
const file = readFileSync(new URL('../source/cat-model/cat.glb', import.meta.url)), jl = file.readUInt32LE(12), G = JSON.parse(file.toString('utf8', 20, 20 + jl)), bin = file.subarray(28 + jl)
function read(i: number): number[][] {
  const a = G.accessors[i], n = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as any)[a.type], out: number[][] = Array.from({ length: a.count }, () => Array(n).fill(0))
  const [size, get] = ({ 5126: [4, (o: number) => bin.readFloatLE(o)], 5125: [4, (o: number) => bin.readUInt32LE(o)], 5123: [2, (o: number) => bin.readUInt16LE(o)], 5121: [1, (o: number) => bin.readUInt8(o)] } as any)[a.componentType], unit = a.normalized ? (size === 1 ? 255 : 65535) : 1
  const fill = (view: number, off: number, count: number, sz: number, g: (o: number) => number, k: number, put: (j: number, v: number[]) => void) => { const v = G.bufferViews[view], st = v.byteStride ?? sz * k; for (let j = 0; j < count; j++) put(j, Array.from({ length: k }, (_, c) => g((v.byteOffset ?? 0) + off + j * st + c * sz))) }
  if (a.bufferView !== undefined) fill(a.bufferView, a.byteOffset ?? 0, a.count, size, get, n, (j, v) => (out[j] = v.map(x => x / unit)))
  if (a.sparse) { const s = a.sparse, ix: number[] = [], w = s.indices.componentType === 5125 ? 4 : s.indices.componentType === 5123 ? 2 : 1
    fill(s.indices.bufferView, s.indices.byteOffset ?? 0, s.count, w, o => bin.readUIntLE(o, w), 1, (_, v) => ix.push(v[0])); fill(s.values.bufferView, s.values.byteOffset ?? 0, s.count, size, get, n, (j, v) => (out[ix[j]] = v)) }
  return out
}
const meshOf = (r: RegExp) => { const node = G.nodes.find((n: any) => n.mesh !== undefined && r.test(n.name)), P = G.meshes[node.mesh].primitives[0], names: string[] = G.meshes[node.mesh].extras?.targetNames ?? []
  return { skin: G.skins[node.skin], pos: read(P.attributes.POSITION), nrm: read(P.attributes.NORMAL), uv: P.attributes.TEXCOORD_0 !== undefined ? read(P.attributes.TEXCOORD_0) : [], j: read(P.attributes.JOINTS_0), w: read(P.attributes.WEIGHTS_0), tris: read(P.indices).flat(), blink: names.includes('Blink') ? read(P.targets[names.indexOf('Blink')].POSITION) : [] } }
const SRC = { body: meshOf(/Body/), eyes: meshOf(/Eyes/), whiskers: meshOf(/Whiskers/) }

// ---- the face
/** Gentle reshaping of the model's head. Everything else about the model stays as supplied. 1 or 0 means unchanged. */
export interface Face { head: number; eye: number; tall: number; apart: number; low: number; tilt: number; gaze: number; muzzle: number; cheek: number; smile: number; ear: number; pupil: [number, number]; shine: number; lash: number; /** how far the loose jaw is taken up */ jowl?: number }
export const FACES: Record<string, Face> = {
  original: { head: 1, eye: 1, tall: 1, apart: 0, low: 0, tilt: 0, gaze: 0, muzzle: 0, cheek: 0, smile: 0, ear: 1, pupil: [39, 157], shine: 1, lash: 0 },
  adult: { head: 1.07, eye: 1.18, tall: 1.12, apart: -0.1, low: 0.3, tilt: 0.22, gaze: 0.05, muzzle: 0.2, cheek: 0.6, smile: 0.9, ear: 1, pupil: [80, 158], shine: 1.4, lash: 2 },
  kitten: { head: 1.18, eye: 1.3, tall: 1.18, apart: 0, low: 0.8, tilt: 0.34, gaze: 0.06, muzzle: 0.42, cheek: 1.2, smile: 0.8, ear: 0.96, pupil: [124, 162], shine: 1.7, lash: 2.2, jowl: 0.36 },
}
export let FACE = FACES.original
/** Muzzle lengths, on either head. `reach` lengthens the muzzle by that share, `lift` raises the nose, `broad` widens the muzzle `cheek` fills the cheeks, `chin` raises the chin and `smile` the corners of the mouth. */
export interface Muzzle { reach: number; lift: number; broad: number; cheek: number; chin: number; smile: number; /** Turns the whole head into an even wedge: a flat brow, slim cheeks, and no pinch behind the whiskers. */ wedge?: number; }
export const MUZZLES: Record<string, Muzzle> = {
  normal: { reach: 0, lift: 0, broad: 0, cheek: 0, chin: 0, smile: 0 },
  short: { reach: -0.37, lift: 0.4, broad: 0.08, cheek: 0.7, chin: 1.3, smile: 0.8 },
  long: { reach: 0.48, lift: 0, broad: 0, cheek: 0, chin: 0, smile: 0, wedge: 1 },
}
let MUZZLE = MUZZLES.normal, chin = 0 // chin: how far the point just reshaped belongs to a raised chin
const HALF = SRC.eyes.pos.length / 2, mid = (a: number[][]) => [0, 1, 2].map(c => a.reduce((t, p) => t + p[c], 0) / a.length), EYES = [mid(SRC.eyes.pos.slice(0, HALF)), mid(SRC.eyes.pos.slice(HALF))]
const FACING = (() => { const n = mid(SRC.eyes.nrm.slice(0, HALF)), l = Math.hypot(n[0], n[2]); return [Math.abs(n[0]) / l, n[2] / l] })() // which way an eye looks: [outward, forward]
const gauss = (d: number, r: number) => Math.exp(-(d * d) / (r * r))
const along = (T: number[][], z: number) => { if (z <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (z < T[i][0]) return T[i - 1][1] + (T[i][1] - T[i - 1][1]) * (z - T[i - 1][0]) / (T[i][0] - T[i - 1][0]); return T[T.length - 1][1] }
// The line of the head from the crown to the nose, measured from the eyes: [forward, up]. First with only the muzzle drawn out, then as one long slope.
const DOME = [[-17, 5], [-14, 6], [-10, 7.6], [-7, 7.8], [-4, 7.4], [-2, 6.6], [0, 5.6], [1.7, 4.1], [3.8, 2.4], [5.7, 0.7], [8.2, -1], [11, -2.6]], SLOPE = [[-17, 5], [-14, 5.8], [-10, 6.5], [-7, 6], [-4, 5.1], [-2, 4.5], [0, 3.8], [1.7, 2.9], [3.8, 1.7], [5.7, 0.5], [8.2, -1.5], [11, -3.6]]
// Half the width of the lower face, going forward: first the model's, which drops suddenly behind the whiskers, then one even taper.
const CHEEK = [[-11, 9], [-8, 9.8], [-5, 10], [-3.5, 9.9], [-2, 9.5], [-0.5, 8.7], [1, 7.4], [2.5, 5.3], [4, 4.2], [5.5, 3.9], [7, 3.9], [8.5, 3.1], [10, 1.6]], TAPER = [[-11, 9], [-8, 8.7], [-5, 7.9], [-3.5, 7.5], [-2, 7], [-0.5, 6.5], [1, 6], [2.5, 5.4], [4, 4.8], [5.5, 4.1], [7, 3.3], [8.5, 2.5], [10, 1.4]]
// The same along the jaw, below the mouth.
const JAW = [[-11, 8.7], [-6.5, 9.3], [-3.5, 9], [-2, 8.3], [-0.5, 7.4], [1, 5.2], [2.5, 3], [4, 2.6], [5.5, 2.4], [7, 2.2], [8.5, 1.1]], SLIM = [[-11, 8.7], [-6.5, 8], [-3.5, 7.1], [-2, 6.6], [-0.5, 6.1], [1, 5.5], [2.5, 4.7], [4, 4], [5.5, 3.3], [7, 2.6], [8.5, 1.4]]
/** Turns the whole head into one long wedge. Adds to move. */
function wedge(p: number[], move: number[], w: Record<string, number>, E: number[][], eyeball: number) {
  const own = eyeball >= 0 ? 1 : sstep(0.3, 1, (w.head ?? 0) + (w.earL ?? 0) + (w.earR ?? 0) + (w.eyeL ?? 0) + (w.eyeR ?? 0)), ear = Math.min(1, (w.earL ?? 0) + (w.earR ?? 0))
  const drop = (y: number, z: number) => { const top = along(DOME, z); return (top - along(SLOPE, z)) * sstep(-3, top, y) }, eye = drop(0, 0)
  if (eyeball >= 0) { move[1] -= eye; return }
  const y = p[1] - E[0][1], z = p[2] - E[0][2] + Math.max(0, p[2] - E[0][2] - 1.2) * MUZZLE.reach, near = Math.max(...E.map(e => 1 - sstep(3, 6.5, Math.hypot(...p.map((x, c) => x - e[c])))))
  const d = drop(y, z) * (1 - ear) + 1.5 * ear
  move[1] -= (d + (eye - d) * near) * own
  move[2] += 0.8 * sstep(-6, -8.5, y) * sstep(2, 5, z) * own // a firm chin, under the nose
  if (y < -6.5) move[1] -= (y + 6.5) * 0.5 * sstep(-1, 8.5, z) * own // a light chin
  const low = sstep(-6, -7.8, y), slim = (to: number[][], from: number[][]) => along(to, z) / along(from, z)
  move[0] += p[0] * ((slim(TAPER, CHEEK) * (1 - low) + slim(SLIM, JAW) * low - 1) * (1 - sstep(-5.5, -2, y)) * (1 - 0.8 * near)) * own }
/** Works in the model's resting space, in metres: x to the side, y up, z forward. w holds the model's own bone weights. */
function reshape(q: number[], w: Record<string, number>, eyeball = -1): number[] {
  chin = 0; const F = FACE, U = 222, h = Object.entries(w).reduce((a, [n, v]) => a + (/^(head|ear|eye)/.test(n) ? v : n === 'neck2' ? v * 0.4 : 0), 0); if (!h) return q
  let p = q.map(x => x * U); const E = EYES.map(e => e.map(x => x * U)), s = Math.sign(p[0]) || 1
  const move = [0, 0, 0]; E.forEach((e, i) => { if (eyeball >= 0 && eyeball !== i) return; const d = p.map((x, c) => x - e[c]), k = eyeball >= 0 ? 1 : 1 - sstep(3.4, 8, Math.hypot(...d)); const o = Math.sign(e[0]), ca = Math.cos(F.tilt), sa = Math.sin(F.tilt), T = [o * FACING[1], -FACING[0]], t = d[0] * T[0] + d[2] * T[1], n = d[0] * o * FACING[0] + d[2] * FACING[1], t2 = (t * ca + d[1] * sa) * F.eye, v = [t2 * T[0] + n * F.eye * o * FACING[0], (d[1] * ca - t * sa) * F.eye * F.tall, t2 * T[1] + n * F.eye * FACING[1]]; for (let c = 0; c < 3; c++) move[c] += (v[c] - d[c]) * k; move[0] += Math.sign(e[0]) * F.apart * k; move[1] -= F.low * k })
  const front = E[0][2] + 1.2, t = Math.max(0, p[2] - front); if (eyeball < 0) move[2] -= (F.muzzle * (MUZZLE.wedge ? 0.3 : 1) * t * t) / (t + 1.5)
  if (eyeball < 0) move[0] += s * F.cheek * (MUZZLE.wedge ? 0.3 : 1) * gauss(Math.hypot(Math.abs(p[0]) - 7.5, p[1] - E[0][1] + 5.5, p[2] - E[0][2] + 4), 5)
  if (eyeball < 0) move[1] += F.smile * gauss(Math.hypot(Math.abs(p[0]) - 3, p[1] - E[0][1] + 6.2, (p[2] - E[0][2] - 2.5) / 2), 1.9)
  if (eyeball < 0) { const M = MUZZLE, k = sstep(0, 5, t); chin = sstep(-2, 3, p[2] - front) * (1 - sstep(-9.5, -6.5, p[1] - E[0][1])) * Math.min(1, M.chin) * gauss(p[0], 5.5); move[2] += M.reach * (FACE.muzzle > 0.3 ? 0.75 : 1) * t; move[1] += M.lift * k + M.chin * chin + M.smile * gauss(Math.hypot(Math.abs(p[0]) - 3, p[1] - E[0][1] + 6.2, (p[2] - E[0][2] - 2.5) / 2), 1.9); move[0] += p[0] * M.broad * k + s * M.cheek * gauss(Math.hypot(Math.abs(p[0]) - 6.5, p[1] - E[0][1] + 5, p[2] - E[0][2] + 1.5), 4) }
  if (MUZZLE.wedge) wedge(p, move, w, E, eyeball)
  // The model's jaw hangs well below the chin behind it. On the kitten's big head that reads as a double chin.
  if (eyeball < 0 && F.jowl) { const y = p[1] - E[0][1]; if (y < -6.5) move[1] -= (y + 6.5) * F.jowl * sstep(0.35, 1, w.head ?? 0) * (1 - 0.55 * sstep(-1, 4.5, p[2] - E[0][2])) }
  p = p.map((x, c) => x + move[c])
  for (const e of ['earL', 'earR']) if (w[e]) { const o = REST(e); p = p.map((x, c) => o[c] + (x - o[c]) * (1 + (F.ear - 1) * w[e])) }
  const o = REST('head'); return p.map((x, c) => (o[c] + (x - o[c]) * (1 + (F.head - 1) * h)) / U)
}

// ---- poses
const nodeId = new Map<string, number>(G.nodes.map((n: any, i: number) => [n.name, i])), parent = new Map<number, number>(); G.nodes.forEach((n: any, i: number) => n.children?.forEach((c: number) => parent.set(c, i)))
/** First frame of one of the model's own animations, or its resting pose. */
function worlds(clip: string | null, tail: number[]) {
  const L = G.nodes.map((n: any) => ({ t: n.translation ?? [0, 0, 0], q: n.rotation ?? [0, 0, 0, 1], s: n.scale ?? [1, 1, 1] }))
  if (clip) { const a = G.animations.find((q: any) => q.name === clip); for (const c of a.channels) { if (/^tail/.test(G.nodes[c.target.node].name)) continue; const v = read(a.samplers[c.sampler].output)[0], k = ({ translation: 't', rotation: 'q', scale: 's' } as any)[c.target.path]; if (k) L[c.target.node][k] = v } }
  const W: M4[] = [], go = (i: number): M4 => (W[i] ??= parent.has(i) ? mul(go(parent.get(i)!), trs(L[i].t, L[i].q, L[i].s)) : trs(L[i].t, L[i].q, L[i].s))
  G.nodes.forEach((_: any, i: number) => go(i))
  // The tail stays exactly as long and thick as the model's. Only its angle at each joint is chosen here (radians above level).
  const T = Array.from({ length: 8 }, (_, i) => nodeId.get('tail' + (i + 1))!)
  T.forEach((n, i) => { const p = at(W[n], [0, 0, 0]), q = i < 7 ? at(W[T[i + 1]], [0, 0, 0]) : null, now = q ? Math.atan2(q[1] - p[1], -(q[2] - p[2])) : 0, turn = about(p, q || !i ? tail[i] - now : tail[i] - tail[i - 1]); for (const m of T.slice(i)) W[m] = mul(turn, W[m]) })
  return W
}

const resting = worlds(null, Array(8).fill(0)), REST = (n: string) => at(resting[nodeId.get(n)!], [0, 0, 0]).map(x => x * 222)
export const UNIT = 222 // metres to game units
let shift = 0 // centres each pose over the origin
const cat = (p: V3): V3 => [p[2] * UNIT + shift, p[0] * UNIT, p[1] * UNIT]
// Which game bone each of the model's joints follows
const side = (s: string) => ({ ['ear' + s]: { ['ear' + s]: 1 }, ['eye' + s]: { head: 1 }, ['scapula' + s]: { chest: 1 }, ['upperarm' + s]: { ['F' + s + 0]: 1 }, ['forearm' + s]: { ['F' + s + 1]: 1 }, ['hand' + s]: { ['F' + s + 2]: 1 }, ['ftoe' + s]: { ['F' + s + 3]: 1 }, ['thigh' + s]: { ['H' + s + 0]: 1 }, ['shin' + s]: { ['H' + s + 1]: 1 }, ['foot' + s]: { ['H' + s + 2]: 1 }, ['htoe' + s]: { ['H' + s + 3]: 1 } })
const FOLLOW: Record<string, Record<string, number>> = { root: { root: 1 }, hips: { pelvis: 1 }, spine1: { root: 0.6, pelvis: 0.4 }, spine2: { root: 0.5, chest: 0.5 }, chest: { chest: 1 }, neck1: { neck: 0.7, chest: 0.3 }, neck2: { neck: 0.6, head: 0.4 }, head: { head: 1 }, tail1: { tail1: 1 }, tail2: { tail1: 0.5, tail2: 0.5 }, tail3: { tail2: 1 }, tail4: { tail3: 1 }, tail5: { tail3: 0.4, tail4: 0.6 }, tail6: { tail4: 1 }, tail7: { tail5: 1 }, tail8: { tail5: 1 }, ...side('L'), ...side('R') }
const JOINT: Record<string, string> = { root: 'spine1', pelvis: 'hips', chest: 'chest', neck: 'neck1', head: 'head', tail1: 'tail1', tail2: 'tail3', tail3: 'tail4', tail4: 'tail6', tail5: 'tail7' }

const inverse = (n: string): M4 => read(SRC.body.skin.inverseBindMatrices)[SRC.body.skin.joints.indexOf(nodeId.get(n)!)]
export interface Bone { name: string; parent: string | null; rest: V3 }
export interface Mesh { pos: V3[]; nrm: V3[]; uv: [number, number][]; w: Record<string, number>[]; tris: number[]; raw: Record<string, number>[] }
export interface Posed { body: Mesh; eyes: Mesh; whiskers: Mesh; toes: { leg: string; line: V3[] }[]; bones: Bone[] }

// ---- the tail
// Bent joint by joint, the model's tail creases at every joint. Here the straight tail is swept along a smooth curve instead, with its small bulges evened out.
const TAIL = Array.from({ length: 8 }, (_, i) => at(resting[nodeId.get('tail' + (i + 1))!], [0, 0, 0])), TS = TAIL.map(p => TAIL[0][2] - p[2])
const TB = SRC.body.skin.joints.map((n: number, i: number) => mul(resting[n], read(SRC.body.skin.inverseBindMatrices)[i]))
const LEVEL = SRC.body.pos.map((p, i) => { let a: V3 = [0, 0, 0], t = 0; for (let k = 0; k < 4; k++) { const f = SRC.body.w[i][k], n: string = G.nodes[SRC.body.skin.joints[SRC.body.j[i][k]]].name; if (!f || !/^tail/.test(n)) continue; const x = at(TB[SRC.body.j[i][k]], p); t += f; a = a.map((v, c) => v + f * x[c]) as V3 } return t ? { t, s: TAIL[0][2] - a[2] / t, x: a[0] / t, y: a[1] / t - TAIL[0][1] } : null })
const TL = Math.max(...LEVEL.map(v => v?.s ?? 0)), TN = 40
const bell = (at: number, xs: number[], vs: number[], r: number) => { let a = 0, b = 0; xs.forEach((x, i) => { if (Number.isNaN(vs[i])) return; const g = Math.exp(-(((x - at) / r) ** 2)); a += g * vs[i]; b += g }); return a / b }
const RING = Array.from({ length: TN }, (_, i) => { const c = ((i + 0.5) / TN) * TL, near = LEVEL.filter(v => v && v.t > 0.95 && Math.abs(v.s - c) < TL * 0.03).map(v => v!.y); return near.length > 3 ? [c, (Math.max(...near) + Math.min(...near)) / 2, (Math.max(...near) - Math.min(...near)) / 2] : [c, NaN, NaN] })
const ringAt = (s: number, k: number, r: number) => bell(s, RING.map(q => q[0]), RING.map(q => q[k]), TL * r)
const EVEN = LEVEL.map(v => { if (!v) return null; const b = sstep(0.04 * TL, 0.18 * TL, v.s) * (1 - sstep(0.86 * TL, 0.95 * TL, v.s)), r0 = ringAt(v.s, 2, 0.025), r1 = ringAt(v.s, 2, 0.14), c0 = ringAt(v.s, 1, 0.025), c1 = ringAt(v.s, 1, 0.2), k = 1 + (r1 / r0 - 1) * b; return { x: v.x * k, y: c0 + (c1 - c0) * b + (v.y - c0) * k } })
/** The tail's curve for a pose: [height, back] in metres at a distance along it, and the way it points there. */
function curve(from: V3, tail: number[]) {
  const mids = TS.map((s, i) => (i < 7 ? (s + TS[i + 1]) / 2 : (s + TL) / 2)), turn = (s: number) => bell(s, mids, tail, TL * 0.13), N = 400, P = [[from[1], from[2]]]
  for (let i = 0; i < N; i++) { const a = turn(((i + 0.5) / N) * TL); P.push([P[i][0] + (Math.sin(a) * TL) / N, P[i][1] - (Math.cos(a) * TL) / N]) }
  return (s: number, x: number, y: number): V3 => { const q = clamp(s / TL) * N, i = Math.min(N - 1, Math.floor(q)), f = q - i, a = turn(clamp(s, 0, TL)), over = s - clamp(s, 0, TL); return [from[0] + x, P[i][0] + (P[i + 1][0] - P[i][0]) * f + Math.sin(a) * over + Math.cos(a) * y, P[i][1] + (P[i + 1][1] - P[i][1]) * f - Math.cos(a) * over + Math.sin(a) * y] }
}

const POSES: Record<string, { clip: string | null; tail: number[]; shift: number }> = {
  stand: { clip: null, tail: [0.12, 0.3, 0.6, 0.95, 1.25, 1.4, 1.25, 1.0], shift: 5 },
  sit: { clip: 'Sit', tail: [-0.12, -0.05, 0, 0.04, 0.14, 0.28, 0.46, 0.65], shift: 23 },
}
/** Takes up the loose skin under the kitten's jaw, so one line runs from the back of the chin to the neck. The neck itself is left alone. */
const TIP = 0.45 // the game looks down on the cat, so skin on the near side hangs lower on screen
function throat(body: Mesh, bones: Bone[]) {
  const [N, H] = ['neck', 'head'].map(n => bones.find(b => b.name === n)!.rest), L = Math.hypot(H[0] - N[0], H[2] - N[2]), u = [(H[0] - N[0]) / L, (H[2] - N[2]) / L], along = (p: V3) => [(p[0] - N[0]) * u[0] + (p[2] - N[2]) * u[1], (p[2] - N[2]) * u[0] - (p[0] - N[0]) * u[1] - Math.abs(p[1]) * TIP]
  const A = -4, n = Math.ceil(2.6 * L), bend = body.w.map(w => Object.entries(w).some(([b, v]) => /^[FH][LR]/.test(b) && v > 0.3))
  const under = (q: number[][]) => { const low = Array(n).fill(0)
    for (let t = 0; t < body.tris.length; t += 3) for (let k = 0; k < 3; k++) { const i = body.tris[t + k], j = body.tris[t + (k + 1) % 3]; if (bend[i] || bend[j]) continue; for (let s = 0; s <= 6; s++) { const f = s / 6, b = Math.round(q[i][0] + (q[j][0] - q[i][0]) * f - A); if (b >= 0 && b < n) low[b] = Math.min(low[b], q[i][1] + (q[j][1] - q[i][1]) * f) } }
    return low.map((_, i) => { const a = low.slice(Math.max(0, i - 1), i + 2); return a.reduce((s, x) => s + x, 0) / a.length }) }
  const line = under(body.pos.map(along)), from = (a: number, b: number, better: (x: number, y: number) => boolean) => { let r = Math.round(a); for (let i = r; i <= b; i++) if (better(line[i], line[r])) r = i; return r }
  const chin = from(1.1 * L - A, 1.9 * L - A, (x, y) => x < y), jaw = from(0.75 * L - A, chin, (x, y) => x >= y), top = Math.round(0.3 * L - A), neck = line[top], end = line[jaw] // top: where the neck itself begins, and stays as it is
  const want = (t: number) => neck + (end - neck) * ((t - top) / (jaw - top))
  for (let pass = 0; pass < 3; pass++) { const q = body.pos.map(along), line = under(q)
    q.forEach(([t0, h], i) => { const t = t0 - A; if (t <= top || t >= jaw || h >= 0) return
      const j = Math.floor(t), now = line[j] + (line[j + 1] - line[j]) * (t - j), legs = clamp(Object.entries(body.w[i]).reduce((a, [b, v]) => a + (/^[FH][LR]/.test(b) ? v : 0), 0) * 2), d = Math.max(0, want(t) - now) * sstep(0, 0.7, h / now) * (1 - legs)
      body.pos[i][0] -= u[1] * d; body.pos[i][2] += u[0] * d }) }
  // The model hands the throat from neck to head in uneven steps, which bulges when the head tips. Pass it over evenly.
  body.pos.map(along).forEach(([t0, h], i) => { const t = t0 - A, w = body.w[i]; if (t <= top || t >= jaw || h >= 0 || bend[i]) return
    const all = (w.head ?? 0) + (w.neck ?? 0) + (w.chest ?? 0), now = (w.head ?? 0), to = all * sstep(0.25 * jaw, jaw, t), k = sstep(0.1, 0.7, h / want(t)), head = now + (to - now) * k, rest = (w.neck ?? 0) + (w.chest ?? 0); if (!all) return
    if (rest > 1e-6) { for (const n of ['neck', 'chest']) if (w[n]) w[n] *= (all - head) / rest } else if (all - head > 1e-6) w.neck = all - head
    if (head > 1e-6) w.head = head; else delete w.head }) }
export function build(pose: string, face = 'original', muzzle = 'normal'): Posed {
  MUZZLE = MUZZLES[muzzle]; FACE = FACES[face]
  const P = POSES[pose], W = worlds(P.clip, P.tail), name = (s: any, j: number): string => G.nodes[s.joints[j]].name
  shift = P.shift
  const sweep = curve(at(W[nodeId.get('tail1')!], [0, 0, 0]), P.tail), JS = [1, 2, 3, 4, 5].map(i => TS[+JOINT['tail' + i].slice(4) - 1]), JM = JS.map((s, i) => (s + (JS[i + 1] ?? TL)) / 2)
  // on a long muzzle the whiskers move along in one piece, or they would stretch
  const ROOT = [1, -1].map(g => { const at = SRC.whiskers.pos.filter(p => p[0] * g > 0).reduce((a, p) => (Math.abs(p[0]) < Math.abs(a[0]) ? p : a)), to = reshape(at, { head: 1 }); return { by: to.map((x, c) => x - at[c]) } })
  const skin = (m: typeof SRC.body): Mesh => {
    const inv = read(m.skin.inverseBindMatrices), B = m.skin.joints.map((n: number, i: number) => mul(W[n], inv[i]))
    const pos: V3[] = [], nrm: V3[] = [], w: Record<string, number>[] = [], raw: Record<string, number>[] = []
    m.pos.forEach((p, i) => { const own: Record<string, number> = {}; m.w[i].forEach((f, k) => { if (f) own[name(m.skin, m.j[i][k])] = f })
      const q = m === SRC.whiskers && MUZZLE.wedge ? p.map((x, c) => x + ROOT[+(p[0] < 0)].by[c]) : reshape(p, own, m === SRC.eyes ? +(i >= HALF) : -1), N = chin ? norm([m.nrm[i][0], m.nrm[i][1] + 0.35 * chin, m.nrm[i][2] + 0.5 * chin]) : m.nrm[i], a: V3 = [0, 0, 0], b: V3 = [0, 0, 0], o: Record<string, number> = {}, r: Record<string, number> = {}
      for (let k = 0; k < 4; k++) { const f = m.w[i][k]; if (!f) continue; const M = B[m.j[i][k]], x = at(M, q), y = at(M, N, 0), n = name(m.skin, m.j[i][k]); for (let c = 0; c < 3; c++) { a[c] += f * x[c]; b[c] += f * y[c] } r[n] = (r[n] ?? 0) + f; for (const [g, v] of Object.entries(FOLLOW[n])) o[g] = (o[g] ?? 0) + f * v }
      const T = m === SRC.body ? LEVEL[i] : null
      if (T) { // the part of this vertex that follows the tail rides the smooth curve, and passes gently from one game bone to the next
        for (let k = 0; k < 4; k++) { const f = m.w[i][k], n = name(m.skin, m.j[i][k]); if (!f || !/^tail/.test(n)) continue; const x = at(B[m.j[i][k]], q); for (let c = 0; c < 3; c++) a[c] -= f * x[c]; for (const [g, v] of Object.entries(FOLLOW[n])) o[g] -= f * v }
        const x = sweep(T.s, EVEN[i]!.x, EVEN[i]!.y); for (let c = 0; c < 3; c++) a[c] += T.t * x[c]
        let j = 0; while (j < 4 && T.s > JM[j + 1]) j++; const f = j > 3 ? 0 : sstep(JM[j], JM[j + 1], T.s); for (const [g, v] of [['tail' + (j + 1), 1 - f], ['tail' + (j + 2), f]] as [string, number][]) if (v) o[g] = (o[g] ?? 0) + T.t * v
        for (const g in o) if (o[g] < 1e-6) delete o[g] }
      pos.push(cat(a)); nrm.push(norm([b[2], b[0], b[1]])); w.push(o); raw.push(r) })
    // The model keeps its two sides as separate islands. Turning the right one over makes the whole map symmetric about y=1024.
    const uv = m.uv.map(([u, v]) => (v < 0.5 ? [u * COAT, v * COAT] : [(1 - u) * COAT, (1.5 - v) * COAT]) as [number, number])
    return { pos, nrm, uv, w, raw, tris: m.tris }
  }
  const body = skin(SRC.body), eyes = skin(SRC.eyes), whiskers = skin(SRC.whiskers)
  const P0 = SRC.eyes.pos, inward = [0, 1].map(e => { const c = EYES[e][0]; let t = 0; for (let i = e * HALF; i < (e + 1) * HALF; i++) t += (SRC.eyes.uv[i][0] - 0.5) * (P0[i][0] - c) * Math.sign(c); return Math.sign(t) }) // which way along the eye picture leads away from the nose
  eyes.uv = SRC.eyes.uv.map((q, i) => [q[0] + inward[+(i >= HALF)] * FACE.gaze, q[1]])
  const J = (n: string) => { const o = REST(n), k = /^ear/.test(n) ? FACE.head : 1, hd = REST('head'); return k === 1 ? cat(at(W[nodeId.get(n)!], [0, 0, 0])) : cat(at(mul(W[nodeId.get('head')!], inverse('head')), o.map((x, c) => (hd[c] + (x - hd[c]) * k) / UNIT))) }, bones: Bone[] = [], add = (n: string, parent: string | null, from: string) => bones.push({ name: n, parent, rest: J(from) })
  add('root', null, JOINT.root); add('pelvis', 'root', JOINT.pelvis); add('chest', 'root', JOINT.chest); add('neck', 'chest', JOINT.neck); add('head', 'neck', JOINT.head)
  for (const s of ['L', 'R']) { add('ear' + s, 'head', 'ear' + s)
    ;['upperarm', 'forearm', 'hand', 'ftoe'].forEach((n, i) => add('F' + s + i, i ? 'F' + s + (i - 1) : 'chest', n + s)); ['thigh', 'shin', 'foot', 'htoe'].forEach((n, i) => add('H' + s + i, i ? 'H' + s + (i - 1) : 'pelvis', n + s)) }
  for (let i = 1; i <= 5; i++) add('tail' + i, i > 1 ? 'tail' + (i - 1) : 'pelvis', JOINT['tail' + i])
  for (let i = 1; i <= 5; i++) bones.find(b => b.name === 'tail' + i)!.rest = cat(sweep(JS[i - 1], 0, 0))
  const low = Math.min(...body.pos.map(p => p[2])); for (const m of [body, eyes, whiskers]) for (const p of m.pos) p[2] -= low; for (const b of bones) b.rest[2] -= low
  // The model's paws end in a round knob. Draw them out a little and slope them down to the toes.
  const LEGS = ['FL', 'FR', 'HL', 'HR'], joint = (n: string) => bones.find(b => b.name === n)!.rest, holds = (w: Record<string, number>, l: string) => clamp(((w[l + 2] ?? 0) + (w[l + 3] ?? 0)) * 1.5)
  for (const l of LEGS) { const T = [...joint(l + 3)]; body.pos.forEach((p, i) => { const a = p[0] - T[0], k = holds(body.w[i], l) * (1 - sstep(6, 11, p[2])) * sstep(-6, -1, a); if (!k) return; const toe = sstep(-1, 5, a); p[0] += 2.4 * toe * k; p[1] += (p[1] - T[1]) * 0.16 * sstep(-3, 4, a) * k; p[2] *= 1 - 0.3 * toe * k }) }
  if (face === 'kitten') { // a kitten is not a small cat: shorter legs and back, and a big head
    const knee = bones.find(b => b.name === 'FL1')!.rest[2], small = (p: V3): V3 => [p[0] * 0.84, p[1] * 0.94, p[2] < knee ? p[2] * 0.76 : knee * 0.76 + (p[2] - knee) * 0.92], from = [...bones.find(b => b.name === 'head')!.rest] as V3, to = small(from)
    const grow = (p: V3, h: number) => { const q = small(p); for (let c = 0; c < 3; c++) p[c] = q[c] + (to[c] + (p[c] - from[c]) * 1.1 - q[c]) * h }, share = (w: Record<string, number>) => clamp((w.head ?? 0) + (w.earL ?? 0) + (w.earR ?? 0) + (w.neck ?? 0) * 0.3)
    for (const m of [body, eyes, whiskers]) m.pos.forEach((p, i) => grow(p, share(m.w[i]))); for (const b of bones) grow(b.rest, share({ [b.name]: 1 })) }
  if (face === 'kitten') throat(body, bones)
  // Three lines on each paw part its four toes, running over the front of the paw to the ground.
  const toes: Posed['toes'] = []
  for (const l of LEGS) { const T = joint(l + 3), own: number[] = [], low = T[2] * 2.6; for (let t = 0; t < body.tris.length; t += 3) if ([0, 1, 2].every(k => { const i = body.tris[t + k]; return holds(body.w[i], l) > 0.5 && body.pos[i][2] < low && body.pos[i][0] > T[0] - 4 })) own.push(t)
    const half = Math.max(...own.map(t => Math.abs(body.pos[body.tris[t]][1] - T[1])))
    for (const s of [-0.52, 0, 0.52]) { const line: V3[] = [], O: V3 = [T[0] + 2, T[1] + s * half, T[2] * 0.3]
      for (let n = 0; n <= 14; n++) { const th = ((s ? 60 : 66) - (n / 14) * 58) * (Math.PI / 180), D: V3 = [Math.cos(th), s * 0.25, Math.sin(th)]; let far = 0
        for (const t of own) { const [A, B, C] = [0, 1, 2].map(k => body.pos[body.tris[t + k]]), e = B.map((x, c) => x - A[c]), f = C.map((x, c) => x - A[c]), h = [D[1] * f[2] - D[2] * f[1], D[2] * f[0] - D[0] * f[2], D[0] * f[1] - D[1] * f[0]], det = e[0] * h[0] + e[1] * h[1] + e[2] * h[2]; if (Math.abs(det) < 1e-9) continue
          const q = O.map((x, c) => x - A[c]), u = (q[0] * h[0] + q[1] * h[1] + q[2] * h[2]) / det, r = [q[1] * e[2] - q[2] * e[1], q[2] * e[0] - q[0] * e[2], q[0] * e[1] - q[1] * e[0]], v = (D[0] * r[0] + D[1] * r[1] + D[2] * r[2]) / det; if (u < 0 || v < 0 || u + v > 1) continue; far = Math.max(far, (f[0] * r[0] + f[1] * r[1] + f[2] * r[2]) / det) }
        if (far) line.push(O.map((x, c) => x + D[c] * far) as V3) }
      toes.push({ leg: 'leg' + l, line }) } }
  return { body, eyes, whiskers, toes, bones }
}
