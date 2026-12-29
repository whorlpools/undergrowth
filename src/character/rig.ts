import { strFromU8, unzlibSync } from 'fflate'
import { ImageSource, Texture } from 'pixi.js'

export interface PartMesh { name: string; x: number[]; y: number[]; d: number[]; u: number[]; v: number[]; f: number[]; w: number[][]; skirt: number[]; tris: number[] }
export interface RigFile { pose: string; dir: string; parts: PartMesh[] }
export interface BoneDef { name: string; parent: string | null; rest: [number, number, number] }
export interface Chart { x: number; y: number; k: number; disc?: boolean; label: string }
export interface Skeleton {
  art: number; scale: number; origin: [number, number]; pitch: number; coat: number
  dirs: Record<string, number>; charts: Record<string, Chart>; outlines: Record<string, [number, number][]>
  poses: Record<string, { bones: BoneDef[] }>
}
export interface Sheet { w: number; h: number; parts: Record<string, [number, number, number, number]> }
export interface View { rig: RigFile; sheet: Sheet; shape: Texture; ink: Texture }

export const COMPASS = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'] as const
export type Compass = (typeof COMPASS)[number]
/** West-facing views reuse the east-facing drawings, flipped, with the coat's left and right swapped back. */
export const MIRROR: Partial<Record<Compass, Compass>> = { SW: 'SE', W: 'E', NW: 'NE' }

/** Everything needed to draw one kind of cat. Views load on demand and are shared by all cats. */
/** The single-file build embeds everything here; a normal build leaves it unset and loads files. */
declare global { interface Window { __cat?: { rig: Record<string, string>; art: Record<string, string>; skeleton: Skeleton; sheets: Record<string, Sheet> } } }
const bytes = (b: string) => Uint8Array.from(atob(b), c => c.charCodeAt(0))
export class RigLibrary {
  private views = new Map<string, Promise<View>>()
  private constructor(readonly base: string, readonly skeleton: Skeleton, readonly sheets: Record<string, Sheet>) {}
  static async load(base: string) {
    if (window.__cat) return new RigLibrary(base, window.__cat.skeleton, window.__cat.sheets)
    const get = async (f: string) => { const r = await fetch(base + f); if (!r.ok) throw new Error(`Could not load ${f} (${r.status})`); return r.json() }
    const [s, a] = await Promise.all([get('skeleton.json'), get('art/sheets.json')])
    return new RigLibrary(base, s, a)
  }
  view(pose: string, dir: string): Promise<View> {
    const id = `${pose}-${dir}`; let v = this.views.get(id)
    if (!v) {
      const tex = async (k: string) => { // fetched as data, so it also works inside sandboxed pages
        const kept = window.__cat?.art[`${id}.${k}`]; const img = new Image()
        if (kept) { img.src = 'data:image/webp;base64,' + kept; await img.decode() } else {
        const r = await fetch(`${this.base}art/${id}.${k}.webp`); if (!r.ok) throw new Error(`Could not load ${id}.${k} (${r.status})`)
        const url = URL.createObjectURL(await r.blob()); img.src = url; await img.decode(); URL.revokeObjectURL(url) }
        return new Texture({ source: new ImageSource({ resource: img, autoGenerateMipmaps: true, mipmapFilter: 'linear' }) })
      }
      const mesh: Promise<RigFile> = window.__cat ? Promise.resolve(JSON.parse(strFromU8(unzlibSync(bytes(window.__cat.rig[id]))))) : fetch(`${this.base}rig/${id}.json`).then(r => r.json())
      v = Promise.all([mesh, tex('shape'), tex('ink')]).then(([rig, shape, ink]) => ({ rig, sheet: this.sheets[id], shape, ink }))
      this.views.set(id, v)
    }
    return v
  }
}
