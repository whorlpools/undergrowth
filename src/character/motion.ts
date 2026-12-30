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
export const WALK = 40, TROT = 115, RUN = 290 // cat units per second, for a cat with full-length legs

// The run is a rotary gallop, the gait cats use at speed. In stride order: hind paws land one just after the other, the back
// straightens and throws the cat forward, a short stretched flight, the front paws land one after the other, then a longer
// flight with the back rounded and all four paws gathered under the belly. Timings follow published measurements of cats
// (about 0.3 s a stride, 0.2 s of it with a given paw in the air; hips rising and falling three times as far as in a walk),
// slowed by a third so it reads well at the game's size.
// The trot lies between: the paws land in diagonal pairs, each pair taking half the stride, with a short bounce off the ground
// between pairs. The back stays level and the head still.
const trotness = (v: number) => ss(WALK * 1.15, TROT * 0.9, v)
const runness = (v: number) => ss(TROT * 1.1, RUN * 0.8, v)
/** Goes from a to b between walking and trotting, then on to c for running. */
const gait = (v: number, a: number, b: number, c: number) => { const q = a + (b - a) * trotness(v); return q + (c - q) * runness(v) }
const period = (v: number) => gait(v, 0.86, 0.5, 0.42)
const duty = (v: number) => gait(v, 0.64, 0.44, 0.26)
/** Share of the stride by which each paw runs ahead of the left hind paw: [walking, trotting, running]. */
const LEAD: Record<string, [number, number, number]> = { HL: [0, 0, 0], FL: [0.25, 0.5, 0.36], HR: [0.5, 0.5, 0.86], FR: [0.75, 1, 0.58] }
/** When running, one leg of each pair leads: it lands later and further ahead than the other, so the two never move as one. */
const AHEAD: Record<string, number> = { HL: -2, HR: 4, FR: -4, FL: 5 }
/** Hip height against the full-grown cat's. Speed and stride time both follow its square root, as they do between real animals of different sizes. */
export const legSize = (bones: BoneDef[]) => bones.find(b => b.name === 'HL0')!.rest[2] / 43.468

export function advance(m: MotionState, dt: number, target: number, sit: boolean, size = 1) {
  const q = Math.sqrt(size); target *= q
  m.time += dt
  m.speed += clamp(target - m.speed, -520 * dt, 340 * dt)
  if (m.speed < 0.5 && !target) m.speed = 0
  m.phase = (m.phase + dt / (period(m.speed / q) * q)) % 1
  if (!m.speed) m.phase = 0
  const want = sit && !m.speed ? 'sit' : 'stand'
  if (want !== m.pose) { m.crouch += dt / 0.16; if (m.crouch >= 1) { m.pose = want; m.crouch = 1 } } else m.crouch = Math.max(0, m.crouch - dt / 0.2)
}

/** Keeps x between a and b, easing into both. The drawings are flat, so a paw turned further than this would show its edge. */
const soft = (x: number, a: number, b: number) => { const m = (a + b) / 2, h = (b - a) / 2; return m + h * Math.tanh((x - m) / h) }
/** How far a hind leg's thigh may swing up from where it rests, in radians. */
const FOLD = 0.62
/** How far each tail joint drops when running, so the tail streams out behind. */
const TRAIL = [0.05, 0.22, 0.34, 0.22, 0.05]

const mulR = (a: number[], b: number[]) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]))
const app = (r: number[], v: V3): V3 => [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[3] * v[0] + r[4] * v[1] + r[5] * v[2], r[6] * v[0] + r[7] * v[1] + r[8] * v[2]]
const pitchR = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c] } // + lifts the nose
const yawR = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1] }
const rollR = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c] }
/** Shortens along the direction d and leaves the thickness alone. */
const along = (d: V3, k: number) => { const l = Math.hypot(...d) || 1, [x, y, z] = d.map(q => q / l), j = k - 1; return [1 + j * x * x, j * x * y, j * x * z, j * y * x, 1 + j * y * y, j * y * z, j * z * x, j * z * y, 1 + j * z * z] }
const mat = (r: number[], pos: V3, rest: V3): M34 => { const q = app(r, rest); return Float64Array.of(r[0], r[1], r[2], pos[0] - q[0], r[3], r[4], r[5], pos[1] - q[1], r[6], r[7], r[8], pos[2] - q[2]) }

const pulse = (t: number, every: number, len: number, seed: number) => { const k = Math.floor(t / every), h = Math.abs(Math.sin(k * 78.233 + seed) * 43758.5) % 1, u = t - (k + h * 0.7) * every; return u > 0 && u < len ? Math.sin((u / len) * Math.PI) : 0 }
/** How far the eyes are shut, 0 to 1: down, held a moment, then up. */
export const blinking = (t: number) => ss(0.1, 0.75, pulse(t, 3.7, 0.34, 3))

export interface Tweak { [bone: string]: number } // extra pitch per bone, radians

/** Solves the whole skeleton. `mirror` is set when the view is a flipped drawing, so left stays left. */
export function solve(bones: BoneDef[], m: MotionState, mirror: boolean, tweak: Tweak = {}, tail = 1): { mats: M34[]; joints: V3[]; grounded: Record<string, boolean> } {
  const idx = new Map(bones.map((b, i) => [b.name, i])), side = mirror ? -1 : 1
  const R: number[][] = [], Q: number[][] = [], P: V3[] = [], mats: M34[] = [], v = m.speed, g = legSize(bones), q0 = Math.sqrt(g), w = ss(0, WALK * 0.7, v / q0), r = runness(v / q0), jog = trotness(v / q0) * (1 - r), brisk = r + 0.6 * jog, t = m.time, ph = m.phase * TAU
  const sit = m.pose === 'sit', breath = Math.sin(t * 1.9) * (1 - 0.6 * w), crouch = Math.sin((clamp(m.crouch, 0, 1) * Math.PI) / 2)
  const local: Record<string, number[]> = {}
  const at = (p: number) => Math.cos(ph - p * TAU) // a wave that peaks at stride position p
  const round = r * at(0.94) // +1 back rounded and paws gathered, -1 stretched out
  const tilt = r * 0.08 * at(0.33), pelvis = 0.5 * round, chest = -0.25 * round
  const sway = side * w * (1 - r) * (1 - 0.4 * jog) * Math.sin(ph) * 0.05
  local.root = pitchR(tilt)
  local.pelvis = mulR(yawR(sway), mulR(pitchR(pelvis), rollR(side * w * (1 - r) * Math.sin(ph) * 0.05)))
  local.chest = mulR(yawR(-sway), pitchR(chest + (sit ? 0.012 * breath : 0)))
  const look = pulse(t, 6.1, 1.9, 11) - pulse(t, 7.7, 2.2, 5)
  local.neck = mulR(yawR(side * look * 0.08 * (1 - w)), pitchR(0.03 * breath - 0.07 * w - 0.22 * r - 0.04 * jog + 0.03 * w * (1 - brisk) * Math.sin(2 * ph + 0.6) - 0.75 * (tilt + chest)))
  local.head = mulR(yawR(side * look * 0.13 * (1 - w)), pitchR(0.05 * w + 0.16 * r + 0.03 * jog - 0.03 * w * (1 - brisk) * Math.sin(2 * ph) - 0.25 * (tilt + chest) - 0.12 * crouch))
  for (const s of ['L', 'R']) { const actual = (s === 'L') === !mirror ? 1 : 2, k = pulse(t, 4.3 + actual, 0.28, actual * 9), o = s === 'L' ? 1 : -1; local['ear' + s] = mulR(rollR(-o * (0.34 * k + 0.1 * r)), pitchR(0.12 * k + 0.24 * r)) }
  for (let i = 1; i <= 5; i++) { const lag = i * 0.62
    const y = side * (Math.sin(t * 1.25 - lag) * 0.1 * (1 - 0.4 * w) + w * (1 - 0.6 * r) * 0.07 * Math.sin(ph - lag)), p = sit ? 0.05 * Math.sin(t * 0.9 - lag) * (i > 2 ? 1.6 : 0.2) : 0.045 * Math.sin(t * 0.8 - lag) + (r + 0.3 * jog) * TRAIL[i - 1] + 0.12 * r * at(0.2 + i * 0.13) + 0.05 * jog * Math.cos(2 * ph - lag) + 0.05 * w - (i === 1 ? 0.8 * (pelvis + tilt) : 0)
    local['tail' + i] = mulR(yawR(y), pitchR(p)) }
  for (const b in tweak) local[b] = mulR(local[b] ?? pitchR(0), pitchR(tweak[b]))

  const bob = w * (1 - r - jog) * 0.8 * Math.cos(2 * ph + 0.4) + g * jog * (1.5 * Math.cos(2 * (ph - 0.97 * TAU)) - 0.6) + g * r * (4.2 * Math.cos(2 * ph - 0.86 * TAU) + 1.6 * at(0.92) - 1.5)
  // Rounding the back draws hips and shoulders together and lifts the middle; stretching does the opposite.
  const slide: Record<string, V3> = { root: [0, 0, 1.6 * g * round], pelvis: [7 * g * round, 0, -1.5 * g * round], chest: [-4 * g * round, 0, -2.4 * g * round] }
  bones.forEach((b, i) => {
    if (/^[FH][LR]/.test(b.name)) return
    const L = local[b.name] ?? pitchR(0)
    if (!b.parent) { R[i] = L; P[i] = [b.rest[0], b.rest[1], b.rest[2] + (sit ? -2.2 * crouch : bob - 9 * crouch)] }
    else { const p = idx.get(b.parent)!, o = app(Q[p], [b.rest[0] - bones[p].rest[0], b.rest[1] - bones[p].rest[1], b.rest[2] - bones[p].rest[2]]); R[i] = mulR(R[p], L); P[i] = [P[p][0] + o[0], P[p][1] + o[1], P[p][2] + o[2]] }
    Q[i] = R[i]; const s = slide[b.name]; if (s) P[i] = [P[i][0] + s[0], P[i][1], P[i][2] + s[2]]
    if (tail !== 1 && b.name.startsWith('tail')) { const n = bones[i + 1], [a, z] = n?.parent === b.name ? [b, n] : [bones[i - 1], b]; Q[i] = mulR(R[i], along([z.rest[0] - a.rest[0], z.rest[1] - a.rest[1], z.rest[2] - a.rest[2]], tail)) }
    mats[i] = mat(Q[i], P[i], b.rest)
    if (b.name === 'chest') { const k = 1 + 0.012 * breath; for (const q of [4, 5, 6, 8, 9, 10]) mats[i][q] *= k; mats[i][11] = P[i][2] - (mats[i][8] * b.rest[0] + mats[i][9] * b.rest[1] + mats[i][10] * b.rest[2]) }
  })

  // Legs: the paw is placed first (planted during stance, so it cannot slide), then the leg is solved above it.
  const grounded: Record<string, boolean> = {}, T = period(v / q0) * q0, D = duty(v / q0), stride = v * T * D
  for (const leg of ['FL', 'FR', 'HL', 'HR']) {
    const I = [0, 1, 2, 3].map(k => idx.get(leg + k)!), rest = I.map(i => bones[i].rest), front = leg[0] === 'F'
    if (sit) { grounded[leg] = true; I.forEach((i, k) => { P[i] = [...rest[k]] as V3; mats[i] = mat(pitchR(tweak[leg + k] ?? 0), P[i], rest[k]) }); continue }
    const own = mirror ? leg[0] + (leg[1] === 'L' ? 'R' : 'L') : leg, o = LEAD[own], p = (m.phase + gait(v / q0, ...o)) % 1, plant = p < D
    let dx = 0, dz = 0, foot = 0, toe = 0
    const U = plant ? 0 : (p - D) / (1 - D), free = ss(0, 0.25, U) * (1 - ss(0.7, 1, U)) // 1 in mid-air, easing to 0 at each touch of the ground
    const mid = r * g * (3 + AHEAD[own]), mix = (a: number, b: number) => a + (b - a) * brisk
    if (plant) { const u = p / D; dx = mid + stride * (0.5 - u); foot = mix(-0.42 * ss(0.62, 1, u) * w, front ? 0.3 * Math.sin(Math.PI * Math.min(1, u / 0.7)) - 0.8 * ss(0.5, 1, u) : 0.2 + 0.2 * Math.sin(Math.PI * Math.min(1, u / 0.6)) - 1.05 * ss(0.3, 1, u)) }
    else { const u = (p - D) / (1 - D), e = u * u * (3 - 2 * u), away = u * (1 - u) * (1 - 2 * u) * (1 - D) * v * T // leaves and meets the ground at the ground's own speed, so it trails behind, then reaches ahead and draws back
      dx = mid + stride * (e - 0.5) - (r * (front ? 1.6 : 1.7) + jog) * away
      dz = (1 - r) * Math.sin(Math.PI * Math.pow(u, 0.85)) * (3.6 + jog * (front ? 4.4 : 2.4)) * g * w + r * (Math.sin(Math.PI * Math.pow(u, front ? 0.75 : 0.85)) * (front ? 14 : 9) * g)
      const step = -w * (0.42 * (1 - ss(0, 0.5, u)) + (front ? 0.95 : 0.5) * Math.sin(Math.PI * u)) * (1 - ss(0.75, 1, u))
      foot = mix(step, front ? -0.8 + 0.8 * ss(0.3, 0.85, u) : -0.85 + 1.05 * ss(0.35, 0.95, u)); toe = foot }
    grounded[leg] = plant || !w
    const par = idx.get(front ? 'chest' : 'pelvis')!, h = app(R[par], [rest[0][0] - bones[par].rest[0], rest[0][1] - bones[par].rest[1], rest[0][2] - bones[par].rest[2]])
    const hip: V3 = [P[par][0] + h[0], P[par][1] + h[1], P[par][2] + h[2]], blade = front ? 0.1 * brisk * dx : 0, paw: V3 = [rest[3][0] + dx, rest[3][1], rest[3][2] + dz]
    const f = app(pitchR(foot), [rest[2][0] - rest[3][0], 0, rest[2][2] - rest[3][2]]), wrist: V3 = [paw[0] + f[0], rest[2][1], paw[2] + f[2]]
    hip[0] += blade // the shoulder blade swings with the leg
    const l1 = Math.hypot(rest[1][0] - rest[0][0], rest[1][2] - rest[0][2]), l2 = Math.hypot(rest[2][0] - rest[1][0], rest[2][2] - rest[1][2])
    const d = Math.hypot(wrist[0] - hip[0], wrist[2] - hip[2]), max = (l1 + l2) * 0.998
    if (d > max) { const ex = d - max, ux = (wrist[0] - hip[0]) / d, uz = (wrist[2] - hip[2]) / d, held = free * brisk // the shoulder gives for a planted paw; a paw in the air just reaches less far
      hip[0] += ux * ex * (1 - held); hip[2] += uz * ex * (1 - held); for (const q of [wrist, paw]) { q[0] -= ux * ex * held; q[2] -= uz * ex * held } }
    const D2 = Math.min(d, max), base = Math.atan2(wrist[2] - hip[2], wrist[0] - hip[0]), a = Math.acos(clamp((l1 * l1 + D2 * D2 - l2 * l2) / (2 * l1 * D2), -1, 1)) * (front ? -1 : 1)
    const knee: V3 = [hip[0] + Math.cos(base + a) * l1, rest[1][1], hip[2] + Math.sin(base + a) * l1]
    const ang = (A: V3, B: V3) => Math.atan2(B[2] - A[2], B[0] - A[0])
    if (!front && !plant) { // a folding thigh stops short of the back; the shin folds up behind it instead
      const most = ang(rest[0], rest[1]) + FOLD + 0.7 * Math.max(0, pelvis), a0 = ang(hip, knee), over = a0 - most + 0.2
      if (over > 0) { const a1 = a0 + (most - 0.2 + 0.2 * Math.tanh(over / 0.2) - a0) * free; knee[0] = hip[0] + Math.cos(a1) * l1; knee[2] = hip[2] + Math.sin(a1) * l1
        const x = knee[0] - Math.sqrt(Math.max(0, l2 * l2 - (knee[2] - wrist[2]) ** 2)); paw[0] += (x - wrist[0]) * free; wrist[0] += (x - wrist[0]) * free }
    }
    const rot = [ang(hip, knee) - ang(rest[0], rest[1]), ang(knee, wrist) - ang(rest[1], rest[2]), foot, toe], pos: V3[] = [hip, knee, wrist, paw]
    // In the air the paw hangs from the wrist: it rolls off over the toes, folds back under the leg, then opens to meet the ground.
    // Both ends ease into the planted paw, so nothing jumps when it lifts or lands.
    if (!plant) { const lift = ss(0, 0.16, U) * (1 - ss(0.8, 1, U)), fold = ss(0.02, 0.28, U) * (1 - ss(0.42, 0.78, U)), reach = ss(0.6, 0.82, U) * (1 - ss(0.88, 1, U)), amount = w * (0.45 + 0.55 * r - 0.25 * jog)
      rot[2] = foot + (soft(rot[1] + (front ? 0.1 - 1.75 * fold : 0.15 - 0.75 * fold), -1.6, 0.35) - foot) * lift * (r + 0.35 * jog)
      const bend = app(pitchR(rot[2]), [rest[3][0] - rest[2][0], 0, rest[3][2] - rest[2][2]]); pos[3] = [wrist[0] + bend[0], rest[3][1], Math.max(rest[3][2], wrist[2] + bend[2])]
      rot[3] = ss(0, 0.16, U) * (1 - ss(0.86, 1, U)) * soft(rot[2] - amount * (front ? 0.55 : 0.6) * fold, -1.75, 0.05) + 0.08 * brisk * reach }
    I.forEach((i, k) => { P[i] = pos[k]; mats[i] = mat(pitchR(rot[k] + (tweak[leg + k] ?? 0)), pos[k], rest[k]) })
  }
  return { mats, joints: P, grounded }
}
