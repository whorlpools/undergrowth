import { BufferImageSource, type Renderer, type WebGLRenderer } from 'pixi.js'

export const SIZE = 2048, TILE = 64
const N = SIZE / TILE
type Tiles = Map<number, Uint8ClampedArray>
type Edit = { tiles: Tiles; base: RGB; skin: string }
export type RGB = [number, number, number]
export const hex = (h: string): RGB => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as RGB
export const toHex = (c: ArrayLike<number>) => '#' + [0, 1, 2].map(i => c[i].toString(16).padStart(2, '0')).join('')

/**
 * The coat: fur underneath, plus one transparent painting over it, stored in atlas space.
 * It has no knowledge of animation, direction or pose, which is why markings persist through all of them.
 */
export class Coat {
  readonly paint = new Uint8ClampedArray(SIZE * SIZE * 4)
  private flat = new Uint8ClampedArray(SIZE * SIZE * 4)
  readonly source = new BufferImageSource({ resource: this.flat, width: SIZE, height: SIZE, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', autoGenerateMipmaps: true, scaleMode: 'linear', mipmapFilter: 'linear' })
  private dirty = new Set<number>()
  private mips = false
  private undoStack: Edit[] = []
  private redoStack: Edit[] = []
  private open: Edit | null = null
  /** Ready-made fur by name, or '' for plain fur in the `base` colour. */
  skin = ''
  private under: Uint8ClampedArray | null = null
  /** Fetches fur again when undo needs it, so old fur is not kept in memory. */
  fetchSkin: (skin: string, base: RGB) => Promise<Uint8ClampedArray> = async () => { throw new Error('No fur loader') }
  onChange = () => {}

  constructor(public base: RGB = [217, 154, 91]) { this.flattenAll() }

  // ---- history: only the touched 64px tiles are kept
  beginEdit() { this.open = { tiles: new Map(), base: [...this.base], skin: this.skin } }
  touch(t: number) { if (this.open && !this.open.tiles.has(t)) this.open.tiles.set(t, this.readTile(t)); this.dirty.add(t) }
  original(t: number) { return this.open!.tiles.get(t)! }
  endEdit() {
    if (!this.open) return
    if (this.open.tiles.size || this.furDiffers(this.open)) { this.undoStack.push(this.open); this.redoStack = []
      let n = this.undoStack.reduce((a, e) => a + e.tiles.size, 0); while (n > 3072 && this.undoStack.length > 1) n -= this.undoStack.shift()!.tiles.size }
    this.open = null; this.mips = true; this.onChange()
  }
  get canUndo() { return this.undoStack.length > 0 } get canRedo() { return this.redoStack.length > 0 }
  undo() { this.swap(this.undoStack, this.redoStack) } redo() { this.swap(this.redoStack, this.undoStack) }
  clearHistory() { this.undoStack = []; this.redoStack = [] }
  private swap(from: typeof this.undoStack, to: typeof this.undoStack) {
    const e = from.pop(); if (!e) return
    const back: Edit = { tiles: new Map(), base: [...this.base], skin: this.skin }
    for (const [t, d] of e.tiles) { back.tiles.set(t, this.readTile(t)); this.writeTile(t, d); this.dirty.add(t) }
    if (this.furDiffers(e)) { this.base = e.base; this.skin = e.skin; void this.refur() }
    to.push(back); this.mips = true; this.onChange()
  }
  private furDiffers(e: Edit) { return e.skin !== this.skin || (!e.skin && e.base.some((v, i) => v !== this.base[i])) }
  private async refur() { const skin = this.skin, base = this.base, px = await this.fetchSkin(skin, base); if (skin === this.skin && base === this.base) { this.under = px; this.flattenAll() } }
  private readTile(t: number) { const o = new Uint8ClampedArray(TILE * TILE * 4), x = (t % N) * TILE, y = Math.floor(t / N) * TILE; for (let r = 0; r < TILE; r++) { const s = ((y + r) * SIZE + x) * 4; o.set(this.paint.subarray(s, s + TILE * 4), r * TILE * 4) } return o }
  private writeTile(t: number, d: Uint8ClampedArray) { const x = (t % N) * TILE, y = Math.floor(t / N) * TILE; for (let r = 0; r < TILE; r++) this.paint.set(d.subarray(r * TILE * 4, (r + 1) * TILE * 4), ((y + r) * SIZE + x) * 4) }

  // ---- whole-coat edits
  setBase(c: RGB) { this.base = [...c]; this.skin = ''; return this.refur() }
  /** Swaps the fur and the painting together. Pass no painting for a clean coat. */
  async replace(paint: Uint8ClampedArray | Uint8Array | null, skin: string, base: RGB, undoable = true) {
    const px = await this.fetchSkin(skin, base); paint ??= new Uint8ClampedArray(SIZE * SIZE * 4)
    if (undoable) this.beginEdit()
    this.base = [...base]; this.skin = skin; this.under = px
    for (let t = 0; t < N * N; t++) { let diff = false; const x = (t % N) * TILE, y = Math.floor(t / N) * TILE
      for (let r = 0; r < TILE && !diff; r++) for (let i = ((y + r) * SIZE + x) * 4, e = i + TILE * 4; i < e; i++) if (paint[i] !== this.paint[i]) { diff = true; break }
      if (diff) this.touch(t) }
    this.paint.set(paint); this.flattenAll(); if (undoable) this.endEdit()
  }

  // ---- flattening and upload
  private flattenRect(x: number, y: number, w: number, h: number) {
    const p = this.paint, f = this.flat, n = this.under; let [r, g, b] = this.base
    for (let j = y; j < y + h; j++) for (let i = (j * SIZE + x) * 4, e = i + w * 4; i < e; i += 4) { if (n) { r = n[i]; g = n[i + 1]; b = n[i + 2] } const a = p[i + 3] / 255; f[i] = r + (p[i] - r) * a; f[i + 1] = g + (p[i + 1] - g) * a; f[i + 2] = b + (p[i + 2] - b) * a; f[i + 3] = 255 }
  }
  private flattenAll() { this.flattenRect(0, 0, SIZE, SIZE); this.dirty.clear(); this.mips = false; this.source.update() }
  colourAt(u: number, v: number): RGB { const i = (Math.floor(v) * SIZE + Math.floor(u)) * 4; return [this.flat[i], this.flat[i + 1], this.flat[i + 2]] }

  /** Sends only what changed to the graphics card. Call once per frame, before rendering. */
  flush(renderer: Renderer) {
    if (!this.dirty.size && !this.mips) return
    const r = renderer as WebGLRenderer, gl = r.gl as WebGL2RenderingContext
    r.texture.bindSource(this.source, 0); gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, r.texture.getGlSource(this.source).texture)
    if (this.dirty.size) {
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, SIZE); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      const bytes = new Uint8Array(this.flat.buffer)
      for (const t of this.dirty) { const x = (t % N) * TILE, y = Math.floor(t / N) * TILE; this.flattenRect(x, y, TILE, TILE)
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y); gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, TILE, TILE, gl.RGBA, gl.UNSIGNED_BYTE, bytes) }
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0)
      this.dirty.clear()
    }
    gl.generateMipmap(gl.TEXTURE_2D); this.mips = false
    r.texture.resetState()
  }
}
