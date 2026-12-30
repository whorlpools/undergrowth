import { strFromU8, unzlibSync } from 'fflate'
import { ImageSource, Texture } from 'pixi.js'

export interface PartMesh { name: string; x: number[]; y: number[]; d: number[]; u: number[]; v: number[]; f: number[]; w: number[][]; skirt: number[]; tris: number[]; /** Eyelids only: where each point sits while the eye is open. */ open?: { x: number[]; y: number[]; d: number[] } }
export interface RigFile { face: string; pose: string; dir: string; parts: PartMesh[] }
export interface BoneDef { name: string; parent: string | null; rest: [number, number, number] }
export interface Skeleton {
  art: number; scale: number; origin: [number, number]; pitch: number; coat: number
  dirs: Record<string, number>; coats: [string, string][]; outlines: Record<string, [number, number][]>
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
declare global { interface Window { __cat?: { eye: string; rig: Record<string, string>; art: Record<string, string>; skeleton: Skeleton; sheets: Record<string, Sheet>; coats?: Record<string, string>; patterns?: Record<string, string> } } }
const bytes = (b: string) => Uint8Array.from(atob(b), c => c.charCodeAt(0))
export class RigLibrary {
  private iris?: Promise<Uint8ClampedArray>
  private views = new Map<string, Promise<View>>()
  private constructor(readonly base: string, readonly skeleton: Skeleton, readonly sheets: Record<string, Sheet>) {}
  static async load(base: string) {
    if (window.__cat) return new RigLibrary(base, window.__cat.skeleton, window.__cat.sheets)
    const get = async (f: string) => { const r = await fetch(base + f); if (!r.ok) throw new Error(`Could not load ${f} (${r.status})`); return r.json() }
    const [s, a] = await Promise.all([get('skeleton.json'), get('art/sheets.json')])
    return new RigLibrary(base, s, a)
  }
  /** The pixels of the model's eye picture, 256 x 256. */
  eye() {
    return (this.iris ??= (async () => { const img = new Image(), kept = window.__cat?.eye
      if (kept) { img.src = 'data:image/webp;base64,' + kept; await img.decode() } else { const r = await fetch(this.base + 'eye.webp'); if (!r.ok) throw new Error(`Could not load the eyes (${r.status})`); const u = URL.createObjectURL(await r.blob()); img.src = u; await img.decode(); URL.revokeObjectURL(u) }
      const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!; g.drawImage(img, 0, 0); return g.getImageData(0, 0, 256, 256).data })())
  }
  /** A short or long muzzle has its own sheet, and a rig file that holds only the parts of the face. */
  view(age: string, muzzle: string, pose: string, dir: string): Promise<View> {
    const plain = `${age}-${pose}-${dir}`, id = muzzle === 'normal' ? plain : `${age}-${muzzle}-${pose}-${dir}`; let v = this.views.get(id)
    if (!v) {
      const tex = async (k: string) => { // fetched as data, so it also works inside sandboxed pages
        const kept = window.__cat?.art[`${id}.${k}`]; const img = new Image()
        if (kept) { img.src = 'data:image/webp;base64,' + kept; await img.decode() } else {
        const r = await fetch(`${this.base}art/${id}.${k}.webp`); if (!r.ok) throw new Error(`Could not load ${id}.${k} (${r.status})`)
        const url = URL.createObjectURL(await r.blob()); img.src = url; await img.decode(); URL.revokeObjectURL(url) }
        return new Texture({ source: new ImageSource({ resource: img, autoGenerateMipmaps: true, mipmapFilter: 'linear' }) })
      }
      const file = async (n: string): Promise<RigFile> => { if (window.__cat) return JSON.parse(strFromU8(unzlibSync(bytes(window.__cat.rig[n])))); const r = await fetch(`${this.base}rig/${n}.json`); if (!r.ok) throw new Error(`Could not load ${n} (${r.status})`); return r.json() }
      const mesh = id === plain ? file(id) : Promise.all([file(plain), file(id)]).then(([a, b]) => ({ ...a, parts: a.parts.map(p => b.parts.find(q => q.name === p.name) ?? p) }))
      v = Promise.all([mesh, tex('shape'), tex('ink')]).then(([rig, shape, ink]) => ({ rig, sheet: this.sheets[id], shape, ink }))
      this.views.set(id, v)
    }
    return v
  }
}
