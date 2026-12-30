import { FACES, TAILS, type Face, type Tail } from '../character/body'
import { hex, type RGB } from './Coat'
import { LAYERS, choices, plain, type Look } from './look'

export const EYES = ['#9dbf3f', '#5f9f58', '#d9b43a', '#d98a2b', '#a8602c', '#8a7a3c', '#7fb8dc', '#4a78c0', '#6cc7b8', '#8f7fc4', '#9aa3a8']
export const SKINS = ['#e2a8a0', '#d98f99', '#c87870', '#b0705c', '#7a4a3e', '#4a3634', '#2b2529', '#8d8c93', '#f0c9b8']

const any = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)], far = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
/** A whole new cat: face, tail, eyes, skin and all five coat layers. Neighbouring layers never share a colour, so every pattern shows. */
export function randomLook(furs: string[], ready: string[]): Look {
  const base = hex(any(furs)), k = plain(base, Math.random() < 0.15 ? any(ready) : ''), odds = { second: 0.8, third: 0.4, unders: 0.6, markings: 0.4 }; let under = base
  for (const l of LAYERS) { const fits = furs.map(hex).filter(c => far(c, under) > 70 && far(c, base) > 50), colour = l === 'unders' && Math.random() < 0.7 && far(base, hex('#fdfaf3')) > 60 ? hex('#fdfaf3') : any(fits), on = Math.random() < odds[l]; k[l] = { pattern: on ? any(choices(l))[0] : '', colour }; if (on && l !== 'unders') under = colour }
  const skin = hex(any(SKINS))
  return { ...k, ears: skin, nose: Math.random() < 0.6 ? skin : hex(any(SKINS)), body: { face: any(Object.keys(FACES) as Face[]), tail: any(Object.keys(TAILS) as Tail[]), eyes: hex(any(EYES)), pupil: 0.1 + Math.random() * 0.8 } }
}
