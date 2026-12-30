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
export interface Face { head: number; eye: number; tall: number; apart: number; low: number; tilt: number; gaze: number; muzzle: number; cheek: number; smile: number; ear: number; pupil: [number, number]; shine: number; lash: number }
export const FACES: Record<string, Face> = {
  original: { head: 1, eye: 1, tall: 1, apart: 0, low: 0, tilt: 0, gaze: 0, muzzle: 0, cheek: 0, smile: 0, ear: 1, pupil: [39, 157], shine: 1, lash: 0 },
  sweet: { head: 1.07, eye: 1.18, tall: 1.12, apart: -0.1, low: 0.3, tilt: 0.22, gaze: 0.05, muzzle: 0.2, cheek: 0.6, smile: 0.9, ear: 1, pupil: [80, 158], shine: 1.4, lash: 2 },
  kitten: { head: 1.18, eye: 1.3, tall: 1.18, apart: 0, low: 0.8, tilt: 0.34, gaze: 0.06, muzzle: 0.42, cheek: 1.2, smile: 0.8, ear: 0.96, pupil: [124, 162], shine: 1.7, lash: 2.2 },
}
export let FACE = FACES.original
const HALF = SRC.eyes.pos.length / 2, mid = (a: number[][]) => [0, 1, 2].map(c => a.reduce((t, p) => t + p[c], 0) / a.length), EYES = [mid(SRC.eyes.pos.slice(0, HALF)), mid(SRC.eyes.pos.slice(HALF))]
const FACING = (() => { const n = mid(SRC.eyes.nrm.slice(0, HALF)), l = Math.hypot(n[0], n[2]); return [Math.abs(n[0]) / l, n[2] / l] })() // which way an eye looks: [outward, forward]
const gauss = (d: number, r: number) => Math.exp(-(d * d) / (r * r))
/** Works in the model's resting space, in metres: x to the side, y up, z forward. w holds the model's own bone weights. */
function reshape(q: number[], w: Record<string, number>, eyeball = -1): number[] {
  const F = FACE, U = 222, h = Object.entries(w).reduce((a, [n, v]) => a + (/^(head|ear|eye)/.test(n) ? v : n === 'neck2' ? v * 0.4 : 0), 0); if (!h) return q
  let p = q.map(x => x * U); const E = EYES.map(e => e.map(x => x * U)), s = Math.sign(p[0]) || 1
  const move = [0, 0, 0]; E.forEach((e, i) => { if (eyeball >= 0 && eyeball !== i) return; const d = p.map((x, c) => x - e[c]), k = eyeball >= 0 ? 1 : 1 - sstep(3.4, 8, Math.hypot(...d)); const o = Math.sign(e[0]), ca = Math.cos(F.tilt), sa = Math.sin(F.tilt), T = [o * FACING[1], -FACING[0]], t = d[0] * T[0] + d[2] * T[1], n = d[0] * o * FACING[0] + d[2] * FACING[1], t2 = (t * ca + d[1] * sa) * F.eye, v = [t2 * T[0] + n * F.eye * o * FACING[0], (d[1] * ca - t * sa) * F.eye * F.tall, t2 * T[1] + n * F.eye * FACING[1]]; for (let c = 0; c < 3; c++) move[c] += (v[c] - d[c]) * k; move[0] += Math.sign(e[0]) * F.apart * k; move[1] -= F.low * k })
  const front = E[0][2] + 1.2, t = Math.max(0, p[2] - front); if (eyeball < 0) move[2] -= (F.muzzle * t * t) / (t + 1.5)
  if (eyeball < 0) move[0] += s * F.cheek * gauss(Math.hypot(Math.abs(p[0]) - 7.5, p[1] - E[0][1] + 5.5, p[2] - E[0][2] + 4), 5)
  if (eyeball < 0) move[1] += F.smile * gauss(Math.hypot(Math.abs(p[0]) - 3, p[1] - E[0][1] + 6.2, (p[2] - E[0][2] - 2.5) / 2), 1.9)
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
export interface Posed { body: Mesh; eyes: Mesh; whiskers: Mesh; lids: Mesh; bones: Bone[] }

const POSES: Record<string, { clip: string | null; tail: number[]; shift: number }> = {
  stand: { clip: null, tail: [0.12, 0.3, 0.6, 0.95, 1.25, 1.4, 1.25, 1.0], shift: 5 },
  sit: { clip: 'Sit', tail: [-0.12, -0.05, 0, 0.04, 0.14, 0.28, 0.46, 0.65], shift: 23 },
}
export function build(pose: string, face = 'original'): Posed {
  FACE = FACES[face]
  const P = POSES[pose], W = worlds(P.clip, P.tail), name = (s: any, j: number): string => G.nodes[s.joints[j]].name
  shift = P.shift
  const skin = (m: typeof SRC.body, morph = false): Mesh => {
    const inv = read(m.skin.inverseBindMatrices), B = m.skin.joints.map((n: number, i: number) => mul(W[n], inv[i]))
    const pos: V3[] = [], nrm: V3[] = [], w: Record<string, number>[] = [], raw: Record<string, number>[] = []
    m.pos.forEach((p, i) => { const own: Record<string, number> = {}; m.w[i].forEach((f, k) => { if (f) own[name(m.skin, m.j[i][k])] = f })
      const q = reshape(morph ? p.map((x, c) => x + m.blink[i][c]) : p, own, m === SRC.eyes ? +(i >= HALF) : -1), a: V3 = [0, 0, 0], b: V3 = [0, 0, 0], o: Record<string, number> = {}, r: Record<string, number> = {}
      for (let k = 0; k < 4; k++) { const f = m.w[i][k]; if (!f) continue; const M = B[m.j[i][k]], x = at(M, q), y = at(M, m.nrm[i], 0), n = name(m.skin, m.j[i][k]); for (let c = 0; c < 3; c++) { a[c] += f * x[c]; b[c] += f * y[c] } r[n] = (r[n] ?? 0) + f; for (const [g, v] of Object.entries(FOLLOW[n])) o[g] = (o[g] ?? 0) + f * v }
      pos.push(cat(a)); nrm.push(norm([b[2], b[0], b[1]])); w.push(o); raw.push(r) })
    // The model keeps its two sides as separate islands. Turning the right one over makes the whole map symmetric about y=1024.
    const uv = m.uv.map(([u, v]) => (v < 0.5 ? [u * COAT, v * COAT] : [(1 - u) * COAT, (1.5 - v) * COAT]) as [number, number])
    return { pos, nrm, uv, w, raw, tris: m.tris }
  }
  const body = skin(SRC.body), eyes = skin(SRC.eyes), whiskers = skin(SRC.whiskers), shut = skin(SRC.body, true)
  const P0 = SRC.eyes.pos, inward = [0, 1].map(e => { const c = EYES[e][0]; let t = 0; for (let i = e * HALF; i < (e + 1) * HALF; i++) t += (SRC.eyes.uv[i][0] - 0.5) * (P0[i][0] - c) * Math.sign(c); return Math.sign(t) }) // which way along the eye picture leads away from the nose
  eyes.uv = SRC.eyes.uv.map((q, i) => [q[0] + inward[+(i >= HALF)] * FACE.gaze, q[1]])
  const moved = SRC.body.blink.map(d => Math.hypot(...d) > 2e-4), lids: Mesh = { ...shut, tris: [] }; for (let t = 0; t < body.tris.length; t += 3) if ([0, 1, 2].some(k => moved[body.tris[t + k]])) lids.tris.push(body.tris[t], body.tris[t + 1], body.tris[t + 2])
  const J = (n: string) => { const o = REST(n), k = /^ear/.test(n) ? FACE.head : 1, hd = REST('head'); return k === 1 ? cat(at(W[nodeId.get(n)!], [0, 0, 0])) : cat(at(mul(W[nodeId.get('head')!], inverse('head')), o.map((x, c) => (hd[c] + (x - hd[c]) * k) / UNIT))) }, bones: Bone[] = [], add = (n: string, parent: string | null, from: string) => bones.push({ name: n, parent, rest: J(from) })
  add('root', null, JOINT.root); add('pelvis', 'root', JOINT.pelvis); add('chest', 'root', JOINT.chest); add('neck', 'chest', JOINT.neck); add('head', 'neck', JOINT.head)
  for (const s of ['L', 'R']) { add('ear' + s, 'head', 'ear' + s)
    ;['upperarm', 'forearm', 'hand', 'ftoe'].forEach((n, i) => add('F' + s + i, i ? 'F' + s + (i - 1) : 'chest', n + s)); ['thigh', 'shin', 'foot', 'htoe'].forEach((n, i) => add('H' + s + i, i ? 'H' + s + (i - 1) : 'pelvis', n + s)) }
  for (let i = 1; i <= 5; i++) add('tail' + i, i > 1 ? 'tail' + (i - 1) : 'pelvis', JOINT['tail' + i])
  const low = Math.min(...body.pos.map(p => p[2])); for (const m of [body, eyes, whiskers, shut]) for (const p of m.pos) p[2] -= low; for (const b of bones) b.rest[2] -= low
  return { body, eyes, whiskers, lids, bones }
}
