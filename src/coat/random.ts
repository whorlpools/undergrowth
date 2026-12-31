import { type Body, type Age, type Muzzle, type Tail } from '../character/body'
import { hex, type RGB } from './Coat'
import { LAYERS, plain, type LayerName, type Look } from './look'

// Every colour offered here is one real cats have. The colour picker beside them still allows anything.
const WHITE = '#fdfaf3', CREAM = '#f0d9b5', GOLD = '#e0a765', GINGER = '#c9713a', CINNAMON = '#9a5a35', CHOCOLATE = '#5b3426', BLACK = '#2b2529', CHARCOAL = '#5d5c64', BLUE = '#7b7f88', SILVER = '#9c9ca4', PALE = '#cbc8c5', FAWN = '#c9b8a8', SAND = '#b59472', BROWN = '#8a6f58'
export const FURS = [WHITE, CREAM, GOLD, GINGER, CINNAMON, CHOCOLATE, BLACK, CHARCOAL, BLUE, SILVER, PALE, FAWN, SAND, BROWN]
const GREEN = '#9dbf3f', MOSS = '#7f9a4e', YELLOW = '#d9b43a', AMBER = '#d98a2b', COPPER = '#a8602c', HAZEL = '#8a7a3c', SKY = '#8fb8d4', SAPPHIRE = '#5b86bd', SEA = '#8db5a4'
export const EYES = [GREEN, MOSS, SEA, YELLOW, AMBER, COPPER, HAZEL, SKY, SAPPHIRE]
const SHELL = '#f0c9b8', PINK = '#e2a8a0', ROSE = '#d98f99', BRICK = '#c87870', TAN = '#b0705c', LIVER = '#7a4a3e', DARK = '#4a3634', COAL = '#2b2529', SLATE = '#8d8c93', MAUVE = '#b08f92'
export const SKINS = [SHELL, PINK, ROSE, BRICK, TAN, LIVER, DARK, COAL, SLATE, MAUVE]

const chance = (p: number) => Math.random() < p
const any = <T>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)]
/** Picks a key by its share. */
const odds = <T extends string>(o: Partial<Record<T, number>>) => { const all = Object.entries(o) as [T, number][]; let r = Math.random() * all.reduce((s, e) => s + e[1], 0); for (const [k, n] of all) if ((r -= n) < 0) return k; return all[0][0] }

/** What goes with each main fur colour: [inner ears and nose, eyes]. */
const SUITS: Record<string, [string[], string[]]> = {
  [WHITE]: [[SHELL, PINK, ROSE], [SKY, SAPPHIRE, YELLOW, AMBER, GREEN]], [CREAM]: [[SHELL, PINK, ROSE], [AMBER, COPPER, YELLOW, HAZEL]], [GOLD]: [[PINK, BRICK, ROSE], [AMBER, YELLOW, GREEN, HAZEL]], [GINGER]: [[PINK, BRICK], [AMBER, COPPER, GREEN, YELLOW]],
  [CINNAMON]: [[TAN, BRICK], [AMBER, GREEN, HAZEL]], [CHOCOLATE]: [[LIVER, TAN], [GREEN, MOSS, AMBER]], [BLACK]: [[COAL, DARK], [YELLOW, AMBER, GREEN, COPPER]], [CHARCOAL]: [[SLATE, DARK], [YELLOW, COPPER, GREEN]], [BLUE]: [[SLATE], [COPPER, AMBER, GREEN, YELLOW]],
  [SILVER]: [[BRICK, SLATE], [GREEN, MOSS, SEA]], [PALE]: [[BRICK, PINK], [GREEN, SEA, MOSS]], [FAWN]: [[PINK, SLATE], [AMBER, GREEN, HAZEL]], [SAND]: [[BRICK, TAN], [GREEN, YELLOW, HAZEL]], [BROWN]: [[BRICK, LIVER], [GREEN, HAZEL, YELLOW]],
}
/** Ground, the shade over the back, and the stripes or spots, light to dark, as they go together on real tabbies. */
const TABBIES = [[GOLD, GINGER, GINGER], [CREAM, GOLD, GOLD], [GINGER, CINNAMON, CINNAMON], [SAND, BROWN, CHOCOLATE], [SAND, BROWN, BLACK], [BROWN, CHOCOLATE, BLACK], [PALE, SILVER, CHARCOAL], [PALE, SILVER, BLACK], [SILVER, BLUE, CHARCOAL], [SILVER, CHARCOAL, BLACK], [FAWN, SAND, CINNAMON], [FAWN, SILVER, BLUE]]
const SPOTTED = [[GOLD, GINGER, CHOCOLATE], [GOLD, SAND, BLACK], [SAND, BROWN, BLACK], [CREAM, SAND, CINNAMON], [PALE, SILVER, BLACK], [PALE, SILVER, CHARCOAL], [FAWN, SAND, CHOCOLATE]]
/** Coat and point colours of the Siamese kind. They always have blue eyes. */
const POINTED = [[CREAM, CHOCOLATE], [CREAM, BLACK], [WHITE, GINGER], [CREAM, CINNAMON], [PALE, CHARCOAL], [PALE, BLUE], [FAWN, CHOCOLATE], [WHITE, SILVER]]
/** The two colours of a tortoiseshell, then its darker stripes. */
const TORTIES = [[BLACK, GINGER, BLACK], [BLACK, GOLD, BLACK], [CHOCOLATE, GINGER, CHOCOLATE], [BLUE, CREAM, CHARCOAL], [CHARCOAL, CREAM, CHARCOAL], [BROWN, GINGER, BLACK]]
const SMOKES = [[PALE, CHARCOAL], [PALE, BLACK], [SILVER, BLACK], [SILVER, CHARCOAL], [CREAM, GINGER], [FAWN, CHOCOLATE], [FAWN, BLUE], [CREAM, CINNAMON]]

/** A whole new cat of a kind that exists: its colours, pattern, white, eyes and nose belong together. */
export function randomLook(): Look {
  const kind = odds({ tabby: 30, plain: 22, tortie: 13, spotted: 11, pointed: 10, smoke: 8, ready: 8 })
  const on: Partial<Record<LayerName, [string, string]>> = {}; let base = WHITE, skin = '', main = '', white = 0.45, blue = false
  if (kind === 'tabby') {
    const [ground, back, dark] = any(TABBIES), pattern = odds({ stripes: 5, swirls: 3, rings: 1 }); base = ground
    if (back !== dark && chance(0.3)) { on.second = ['shaded', back]; on.third = [pattern, dark] } else on.second = [pattern, dark]
    if (pattern === 'rings') on.markings = ['ticking', dark]; else if (chance(0.7)) on.markings = [odds({ facelines: 6, dorsal: 2, ticking: 1, freckles: 1 }), dark]
  } else if (kind === 'plain') { base = odds({ [BLACK]: 4, [CHARCOAL]: 2, [BLUE]: 3, [WHITE]: 3, [GINGER]: 2, [CREAM]: 2, [CHOCOLATE]: 2, [FAWN]: 1, [CINNAMON]: 1 }); white = 0.6 }
  else if (kind === 'tortie') {
    const [dark, warm, lines] = any(TORTIES); base = dark; on.second = [odds({ tortie: 5, patches2: 2, patches: 2, split: 1 }), warm]; white = 0.6
    if (dark === BROWN || chance(0.2)) on.third = ['stripes', lines]
    if (chance(0.15)) on.markings = ['freckles', lines]
  } else if (kind === 'spotted') { const [ground, back, dark] = any(SPOTTED); base = ground; if (chance(0.4)) on.second = ['shaded', back]; if (chance(0.7)) on[on.second ? 'third' : 'second'] = ['rings', dark]; on.markings = [any(['rosettes', 'spots', 'spots']), dark]; white = 0.12 }
  else if (kind === 'pointed') { const [ground, dark] = any(POINTED); base = ground; on.second = ['points', dark]; main = dark; blue = true; white = 0.15; if (chance(0.2)) on.markings = ['facelines', dark] }
  else if (kind === 'smoke') { const [ground, dark] = any(SMOKES); base = ground; on.second = [any(['shaded', 'shaded', 'cape']), dark]; if (chance(0.3)) on.markings = [any(['eartips', 'tailtip', 'dorsal']), dark]; white = 0.3 }
  else { skin = any(Object.keys(READY)); base = READY[skin]; white = 0; blue = skin === 'SnowBengal' }
  // white fur grows from the chest and paws upwards, so a little is common and a lot is rare
  if (base !== WHITE && chance(white)) { on.unders = [kind === 'pointed' ? 'mittens' : odds({ bib: 4, tuxedo: 4, mittens: 3, locket: 2, belly: 2, blaze: 3, half: 2, van: 1 }), WHITE]; if (!on.markings && chance(0.15)) on.markings = ['tailtip', WHITE] }
  const look = plain(hex(base), skin), spare: Record<LayerName, string> = { second: GINGER, third: BLACK, unders: WHITE, markings: CHOCOLATE }
  for (const l of LAYERS) { const [pattern, colour] = on[l] ?? ['', spare[l]]; look[l] = { pattern, colour: hex(colour) } }
  const [skins, eyes] = SUITS[main || base], bare = any(skins), whiteFace = !!on.unders && /^(blaze|half|van)$/.test(on.unders[0]), pink = hex(any([SHELL, PINK, ROSE]))
  // flat faces go with plain, smoky and pointed coats, long ones with pointed, spotted and plain coats, as in Persians and Orientals
  const muzzle = odds<Muzzle>(kind === 'pointed' ? { normal: 5, long: 4, short: 2 } : kind === 'plain' || kind === 'smoke' ? { normal: 6, long: 1, short: 2 } : kind === 'spotted' ? { normal: 7, long: 2, short: 0 } : { normal: 9, long: 1, short: 1 })
  const body: Body = { muzzle, age: odds<Age>({ adult: 6, kitten: 4 }), tail: odds<Tail>({ normal: 6, long: 3, short: 1 }), eyes: hex(blue ? any([SKY, SAPPHIRE]) : any(eyes)), pupil: 0.2 + Math.random() * 0.6 }
  const ears: RGB = hex(main || base === BLACK || base === CHARCOAL || base === BLUE || base === CHOCOLATE ? bare : any(skins)), soft: RGB = bare === SLATE && ears.join() === hex(SLATE).join() ? hex(MAUVE) : ears
  return { ...look, ears: soft, nose: whiteFace ? pink : hex(bare), body }
}
/** The ready-made coats, and the fur colour each is nearest to. */
const READY: Record<string, string> = { GingerTabby: GINGER, BrownTabby: BROWN, SilverTabby: SILVER, TabbyWhite: BROWN, Bengal: GOLD, SnowBengal: CREAM, Tortoiseshell: CHOCOLATE, BlackWhite: BLACK, Black: BLACK, Grey: BLUE, White: WHITE }
