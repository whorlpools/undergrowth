import type { BoneDef } from './rig'

// Logical skeleton in cat space (x forward, y left, z up). One solver feeds every direction.
export type M34 = Float64Array // row-major 3x4: maps rest coordinates to posed coordinates
type V3 = [number, number, number]
const TAU = Math.PI * 2
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const ss = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

/** Plain, serialisable movement state. Safe to send over a network later. */
export interface MotionState { speed: number; phase: number; time: number; pose: 'stand' | 'sit'; crouch: number }
export const newMotion = (): MotionState => ({ speed: 0, phase: 0, time: Math.random() * 20, pose: 'stand', crouch: 0 })
export const WALK = 40, RUN = 135 // cat units per second

const runness = (v: number) => ss(WALK * 1.25, RUN * 0.85, v)
const period = (v: number) => 0.86 + (0.43 - 0.86) * ss(WALK * 0.6, RUN, v)
const duty = (v: number) => 0.64 + (0.42 - 0.64) * runness(v)

export function advance(m: MotionState, dt: number, target: number, sit: boolean) {
  m.time += dt
  m.speed += clamp(target - m.speed, -260 * dt, 170 * dt)
  if (m.speed < 0.5 && !target) m.speed = 0
  m.phase = (m.phase + dt / period(m.speed)) % 1
  if (!m.speed) m.phase = 0
  const want = sit && !m.speed ? 'sit' : 'stand'
  if (want !== m.pose) { m.crouch += dt / 0.16; if (m.crouch >= 1) { m.pose = want; m.crouch = 1 } } else m.crouch = Math.max(0, m.crouch - dt / 0.2)
}

const mulR = (a: number[], b: number[]) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]))
const app = (r: number[], v: V3): V3 => [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[3] * v[0] + r[4] * v[1] + r[5] * v[2], r[6] * v[0] + r[7] * v[1] + r[8] * v[2]]
const pitchR = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c] } // + lifts the nose
const yawR = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1] }
const rollR = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c] }
/** Shortens along the direction d and leaves the thickness alone. */
const along = (d: V3, k: number) => { const l = Math.hypot(...d) || 1, [x, y, z] = d.map(q => q / l), j = k - 1; return [1 + j * x * x, j * x * y, j * x * z, j * y * x, 1 + j * y * y, j * y * z, j * z * x, j * z * y, 1 + j * z * z] }
const mat = (r: number[], pos: V3, rest: V3): M34 => { const q = app(r, rest); return Float64Array.of(r[0], r[1], r[2], pos[0] - q[0], r[3], r[4], r[5], pos[1] - q[1], r[6], r[7], r[8], pos[2] - q[2]) }

const pulse = (t: number, every: number, len: number, seed: number) => { const k = Math.floor(t / every), h = Math.abs(Math.sin(k * 78.233 + seed) * 43758.5) % 1, u = t - (k + h * 0.7) * every; return u > 0 && u < len ? Math.sin((u / len) * Math.PI) : 0 }
export const blinking = (t: number) => pulse(t, 3.7, 0.16, 3) > 0.1

export interface Tweak { [bone: string]: number } // extra pitch per bone, radians

/** Solves the whole skeleton. `mirror` is set when the view is a flipped drawing, so left stays left. */
export function solve(bones: BoneDef[], m: MotionState, mirror: boolean, tweak: Tweak = {}, tail = 1): { mats: M34[]; joints: V3[]; grounded: Record<string, boolean> } {
  const idx = new Map(bones.map((b, i) => [b.name, i])), side = mirror ? -1 : 1
  const R: number[][] = [], Q: number[][] = [], P: V3[] = [], mats: M34[] = [], v = m.speed, w = ss(0, WALK * 0.7, v), r = runness(v), t = m.time, ph = m.phase * TAU
  const sit = m.pose === 'sit', breath = Math.sin(t * 1.9) * (1 - 0.6 * w), crouch = Math.sin((clamp(m.crouch, 0, 1) * Math.PI) / 2)
  const local: Record<string, number[]> = {}
  const flex = r * Math.sin(ph + 0.5) * 0.17
  const sway = side * w * (1 - r) * Math.sin(ph) * 0.05
  local.root = pitchR(r * 0.07 * Math.sin(ph + 2.3))
  local.pelvis = mulR(yawR(sway), mulR(pitchR(-flex), rollR(side * w * (1 - r) * Math.sin(ph) * 0.05)))
  local.chest = mulR(yawR(-sway), pitchR(flex + (sit ? 0.012 * breath : 0)))
  const look = pulse(t, 6.1, 1.9, 11) - pulse(t, 7.7, 2.2, 5)
  local.neck = mulR(yawR(side * look * 0.08 * (1 - w)), pitchR(0.03 * breath - 0.07 * w - 0.06 * r + 0.03 * w * (1 - r) * Math.sin(2 * ph + 0.6) - flex * 0.7))
  local.head = mulR(yawR(side * look * 0.13 * (1 - w)), pitchR(0.05 * w + 0.05 * r - 0.03 * w * Math.sin(2 * ph) - flex * 0.3 - 0.12 * crouch))
  for (const s of ['L', 'R']) { const actual = (s === 'L') === !mirror ? 1 : 2, k = pulse(t, 4.3 + actual, 0.28, actual * 9), o = s === 'L' ? 1 : -1; local['ear' + s] = mulR(rollR(-o * (0.34 * k + 0.1 * r)), pitchR(0.12 * k + 0.14 * r)) }
  for (let i = 1; i <= 5; i++) { const lag = i * 0.62
    const y = side * (Math.sin(t * 1.25 - lag) * 0.1 * (1 - 0.4 * w) + w * 0.07 * Math.sin(ph - lag)), p = sit ? 0.05 * Math.sin(t * 0.9 - lag) * (i > 2 ? 1.6 : 0.2) : 0.045 * Math.sin(t * 0.8 - lag) + r * (0.04 + 0.05 * Math.sin(ph - lag)) + 0.05 * w
    local['tail' + i] = mulR(yawR(y), pitchR(p)) }
  for (const b in tweak) local[b] = mulR(local[b] ?? pitchR(0), pitchR(tweak[b]))

  const bob = w * (1 - r) * 0.8 * Math.cos(2 * ph + 0.4) + r * 3.2 * Math.sin(ph + 1.2) + r * 1.2
  bones.forEach((b, i) => {
    if (/^[FH][LR]/.test(b.name)) return
    const L = local[b.name] ?? pitchR(0)
    if (!b.parent) { R[i] = L; P[i] = [b.rest[0], b.rest[1], b.rest[2] + (sit ? -2.2 * crouch : bob - 9 * crouch)] }
    else { const p = idx.get(b.parent)!, o = app(Q[p], [b.rest[0] - bones[p].rest[0], b.rest[1] - bones[p].rest[1], b.rest[2] - bones[p].rest[2]]); R[i] = mulR(R[p], L); P[i] = [P[p][0] + o[0], P[p][1] + o[1], P[p][2] + o[2]] }
    Q[i] = R[i]
    if (tail !== 1 && b.name.startsWith('tail')) { const n = bones[i + 1], [a, z] = n?.parent === b.name ? [b, n] : [bones[i - 1], b]; Q[i] = mulR(R[i], along([z.rest[0] - a.rest[0], z.rest[1] - a.rest[1], z.rest[2] - a.rest[2]], tail)) }
    mats[i] = mat(Q[i], P[i], b.rest)
    if (b.name === 'chest') { const k = 1 + 0.012 * breath; for (const q of [4, 5, 6, 8, 9, 10]) mats[i][q] *= k; mats[i][11] = P[i][2] - (mats[i][8] * b.rest[0] + mats[i][9] * b.rest[1] + mats[i][10] * b.rest[2]) }
  })

  // Legs: the paw is placed first (planted during stance, so it cannot slide), then the leg is solved above it.
  const grounded: Record<string, boolean> = {}, T = period(v), D = duty(v), stride = v * T * D
  const off: Record<string, [number, number]> = { HL: [0, 0], FL: [0.25, 0.52], HR: [0.5, 0.1], FR: [0.75, 0.63] }
  for (const leg of ['FL', 'FR', 'HL', 'HR']) {
    const I = [0, 1, 2, 3].map(k => idx.get(leg + k)!), rest = I.map(i => bones[i].rest), front = leg[0] === 'F'
    if (sit) { grounded[leg] = true; I.forEach((i, k) => { P[i] = [...rest[k]] as V3; mats[i] = mat(pitchR(tweak[leg + k] ?? 0), P[i], rest[k]) }); continue }
    const o = off[mirror ? leg[0] + (leg[1] === 'L' ? 'R' : 'L') : leg], p = (m.phase + o[0] + (o[1] - o[0]) * r) % 1, plant = p < D
    let dx = 0, dz = 0, foot = 0, toe = 0
    if (plant) { const u = p / D; dx = stride * (0.5 - u); foot = -0.42 * ss(0.62, 1, u) * w; dz = 0; toe = 0 }
    else { const u = (p - D) / (1 - D), e = u * u * (3 - 2 * u); dx = stride * (e - 0.5); dz = Math.sin(Math.PI * Math.pow(u, 0.85)) * (3.6 + 5.5 * r) * w; foot = -w * (0.42 * (1 - ss(0, 0.5, u)) + (front ? 0.95 : 0.5) * Math.sin(Math.PI * u) * (1 + 0.35 * r)) * (1 - ss(0.75, 1, u)); toe = foot * 0.75 }
    grounded[leg] = plant || !w
    const par = idx.get(front ? 'chest' : 'pelvis')!, h = app(R[par], [rest[0][0] - bones[par].rest[0], rest[0][1] - bones[par].rest[1], rest[0][2] - bones[par].rest[2]])
    const hip: V3 = [P[par][0] + h[0], P[par][1] + h[1], P[par][2] + h[2]], paw: V3 = [rest[3][0] + dx, rest[3][1], rest[3][2] + dz]
    const f = app(pitchR(foot), [rest[2][0] - rest[3][0], 0, rest[2][2] - rest[3][2]]), wrist: V3 = [paw[0] + f[0], rest[2][1], paw[2] + f[2]]
    const l1 = Math.hypot(rest[1][0] - rest[0][0], rest[1][2] - rest[0][2]), l2 = Math.hypot(rest[2][0] - rest[1][0], rest[2][2] - rest[1][2])
    const d = Math.hypot(wrist[0] - hip[0], wrist[2] - hip[2]), max = (l1 + l2) * 0.998
    if (d > max) { const ex = d - max, ux = (wrist[0] - hip[0]) / d, uz = (wrist[2] - hip[2]) / d; hip[0] += ux * ex; hip[2] += uz * ex } // shoulder gives, paw stays planted
    const D2 = Math.min(d, max), base = Math.atan2(wrist[2] - hip[2], wrist[0] - hip[0]), a = Math.acos(clamp((l1 * l1 + D2 * D2 - l2 * l2) / (2 * l1 * D2), -1, 1)) * (front ? -1 : 1)
    const knee: V3 = [hip[0] + Math.cos(base + a) * l1, rest[1][1], hip[2] + Math.sin(base + a) * l1]
    const ang = (A: V3, B: V3) => Math.atan2(B[2] - A[2], B[0] - A[0])
    const rot = [ang(hip, knee) - ang(rest[0], rest[1]), ang(knee, wrist) - ang(rest[1], rest[2]), foot, toe], pos: V3[] = [hip, knee, wrist, paw]
    I.forEach((i, k) => { P[i] = pos[k]; mats[i] = mat(pitchR(rot[k] + (tweak[leg + k] ?? 0)), pos[k], rest[k]) })
  }
  return { mats, joints: P, grounded }
}
