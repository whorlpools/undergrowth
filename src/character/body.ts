import { hex, toHex, type RGB } from '../coat/Coat'

/** Tail lengths, as a share of the drawn tail. */
export const TAILS = { short: 0.36, normal: 0.68, long: 1 } as const
export type Tail = keyof typeof TAILS
/** Muzzle lengths: short as in a Persian, long as in an Oriental. */
export const MUZZLES = { short: 'Short', normal: 'Normal', long: 'Long' } as const
export type Muzzle = keyof typeof MUZZLES
export type Age = 'kitten' | 'adult'
/** Each age has its own body and head. `size` is how big it is beside an adult. `pupil` is how wide the pupils are until the player changes them, from 0 (a slit) to 1. */
export const AGES: Record<Age, { name: string; pupil: number; size: number }> = { kitten: { name: 'Kitten', pupil: 0.65, size: 0.62 }, adult: { name: 'Adult', pupil: 0.4, size: 1 } }
/** Everything about a cat that is not its coat. Treat as immutable, like Look. */
export interface Body { age: Age; muzzle: Muzzle; tail: Tail; eyes: RGB; pupil: number }
export const newBody = (): Body => ({ age: 'adult', muzzle: 'normal', tail: 'normal', eyes: hex('#9dbf3f'), pupil: AGES.adult.pupil })

export interface SavedBody { age: string; muzzle?: string; tail: string; eyes: string; pupil: number }
export const packBody = (b: Body): SavedBody => ({ age: b.age, muzzle: b.muzzle, tail: b.tail, eyes: toHex(b.eyes), pupil: Math.round(b.pupil * 100) / 100 })
/** Cats saved before there were kittens are adults, whichever face they had. */
export function unpackBody(s?: Partial<SavedBody>): Body {
  const b = newBody(); if (!s) return b
  if (s.age && Object.hasOwn(AGES, s.age)) { b.age = s.age as Age; b.pupil = AGES[b.age].pupil }
  if (s.muzzle && Object.hasOwn(MUZZLES, s.muzzle)) b.muzzle = s.muzzle as Muzzle
  if (s.tail && Object.hasOwn(TAILS, s.tail)) b.tail = s.tail as Tail
  if (/^#[0-9a-f]{6}$/i.test(s.eyes ?? '')) b.eyes = hex(s.eyes!)
  if (typeof s.pupil === 'number' && s.pupil >= 0 && s.pupil <= 1) b.pupil = s.pupil
  return b
}

const N = 256
/** Colours the model's eye picture and opens or narrows its pupil. The iris around the pupil is squeezed to fit. */
export function drawEye(to: CanvasRenderingContext2D, from: Uint8ClampedArray, colour: RGB, pupil: number) {
  const out = to.createImageData(N, N), o = out.data, reach = (a: number, w: number, h: number) => 1 / Math.hypot(Math.cos(a) / w, Math.sin(a) / h), pw = 10 + pupil * 80, ph = 66 + pupil * 24
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = x + 0.5 - N / 2, dy = y + 0.5 - N / 2, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx), p0 = reach(a, 20.5, 80), p1 = reach(a, pw, ph), q = r > 114 ? r : r < p1 ? (r * p0) / p1 : p0 + ((r - p1) / (114 - p1)) * (114 - p0)
    const i = (y * N + x) * 4, s = (Math.min(N - 1, Math.max(0, Math.floor(N / 2 + Math.sin(a) * q))) * N + Math.min(N - 1, Math.max(0, Math.floor(N / 2 + Math.cos(a) * q)))) * 4
    const R = from[s], G = from[s + 1], light = Math.min(1.35, (0.35 * R + 0.65 * G) / 150), warm = Math.max(0, Math.min(1, (R - G + 45) / 60)) * 0.35 // the ring around the pupil stays warmer and paler than the rest
    o[i] = (colour[0] + (235 - colour[0]) * warm) * light; o[i + 1] = (colour[1] + (190 - colour[1]) * warm) * light; o[i + 2] = (colour[2] + (90 - colour[2]) * warm * 0.8) * light; o[i + 3] = 255
  }
  to.putImageData(out, 0, 0)
}
