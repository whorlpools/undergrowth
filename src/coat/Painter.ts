import { Coat, SIZE, TILE, type RGB } from './Coat'
import type { Posed } from '../character/Cat'

export interface Brush { size: number; hardness: number; opacity: number; colour: RGB; erase: boolean; mirror: boolean }
const N = SIZE / TILE, CELL = 2

/**
 * Projects brush strokes from the screen, through the bent mesh, onto the coat atlas.
 * Works in the cat's drawing coordinates, so it does not care which direction or pose is showing.
 */
export class Painter {
  private cover = new Uint8Array(SIZE * SIZE)
  private used = new Set<number>()
  private P!: Posed
  private tol!: Float32Array
  private x0 = 0; private y0 = 0; private w = 0; private h = 0
  private top = new Int32Array(0); private tu = new Float32Array(0); private tv = new Float32Array(0)
  constructor(readonly coat: Coat) {}

  /** Records what is visible right now, so hidden fur behind a leg is never painted by accident. */
  begin(p: Posed) {
    this.P = { ...p, pos: p.pos.slice() }
    const { pos, coat, tris, fade } = this.P
    let a = 1e9, b = 1e9, c = -1e9, d = -1e9
    for (const t of tris) { const x = pos[t * 2], y = pos[t * 2 + 1]; if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y }
    this.x0 = a - CELL; this.y0 = b - CELL; this.w = Math.ceil((c - a) / CELL) + 3; this.h = Math.ceil((d - b) / CELL) + 3
    const n = this.w * this.h; this.top = new Int32Array(n).fill(-1); this.tu = new Float32Array(n); this.tv = new Float32Array(n); this.tol = new Float32Array(tris.length / 3)
    for (let t = 0; t < tris.length; t += 3) {
      const [i, j, k] = [tris[t], tris[t + 1], tris[t + 2]], ax = (pos[i * 2] - this.x0) / CELL, ay = (pos[i * 2 + 1] - this.y0) / CELL, bx = (pos[j * 2] - this.x0) / CELL, by = (pos[j * 2 + 1] - this.y0) / CELL, cx = (pos[k * 2] - this.x0) / CELL, cy = (pos[k * 2 + 1] - this.y0) / CELL
      const D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (Math.abs(D) < 1e-7) continue
      const du1 = coat[j * 2] - coat[i * 2], dv1 = coat[j * 2 + 1] - coat[i * 2 + 1], du2 = coat[k * 2] - coat[i * 2], dv2 = coat[k * 2 + 1] - coat[i * 2 + 1]
      // how many coat pixels one cell spans on this triangle
      this.tol[t / 3] = 12 + 1.6 * Math.min(60, Math.hypot(du1 * (cy - ay) - du2 * (by - ay), dv1 * (cy - ay) - dv2 * (by - ay)) / Math.abs(D) + Math.hypot(du2 * (bx - ax) - du1 * (cx - ax), dv2 * (bx - ax) - dv1 * (cx - ax)) / Math.abs(D))
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)); y + 0.5 <= Math.max(ay, by, cy) + 1e-6 && y < this.h; y++) for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)); x + 0.5 <= Math.max(ax, bx, cx) + 1e-6 && x < this.w; x++) {
        const px = x + 0.5 - ax, py = y + 0.5 - ay, u = (px * (cy - ay) - (cx - ax) * py) / D, v = ((bx - ax) * py - px * (by - ay)) / D; if (u < 0 || v < 0 || u + v > 1) continue
        if (fade[i] * (1 - u - v) + fade[j] * u + fade[k] * v < 0.5) continue
        const q = y * this.w + x; this.top[q] = t / 3; this.tu[q] = coat[i * 2] + du1 * u + du2 * v; this.tv[q] = coat[i * 2 + 1] + dv1 * u + dv2 * v
      }
    }
    this.coat.beginEdit()
  }

  private seen(t: number, x: number, y: number, u: number, v: number, f: number) {
    const cx = Math.floor((x - this.x0) / CELL), cy = Math.floor((y - this.y0) / CELL)
    let any = false
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = cx + i, Y = cy + j; if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue
      const q = Y * this.w + X, o = this.top[q]; if (o < 0) continue; any = true
      if (f < 0.5 ? o <= t : Math.abs(this.tu[q] - u) + Math.abs(this.tv[q] - v) < this.tol[t]) return true }
    return !any
  }

  /** Paints from (ax,ay) to (bx,by) with a round brush, in unmirrored drawing coordinates. */
  stroke(ax: number, ay: number, bx: number, by: number, b: Brush) {
    const { pos, coat, tris, fade } = this.P, r = b.size / 2, r2 = (r + 0.7) ** 2, lx = bx - ax, ly = by - ay, L = lx * lx + ly * ly
    const inner = r * b.hardness, touched = new Set<number>()
    for (let t = 0; t < tris.length; t += 3) {
      const i = tris[t] * 2, j = tris[t + 1] * 2, k = tris[t + 2] * 2, X0 = pos[i], Y0 = pos[i + 1], X1 = pos[j], Y1 = pos[j + 1], X2 = pos[k], Y2 = pos[k + 1]
      if (Math.min(X0, X1, X2) > Math.max(ax, bx) + r + 1 || Math.max(X0, X1, X2) < Math.min(ax, bx) - r - 1 || Math.min(Y0, Y1, Y2) > Math.max(ay, by) + r + 1 || Math.max(Y0, Y1, Y2) < Math.min(ay, by) - r - 1) continue
      const u0 = coat[i], v0 = coat[i + 1], u1 = coat[j], v1 = coat[j + 1], u2 = coat[k], v2 = coat[k + 1], D = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0); if (Math.abs(D) < 1e-6) continue
      const G = 2.6, A = Math.abs(D), e0 = -G * Math.hypot(u2 - u1, v2 - v1) / A, e1 = -G * Math.hypot(u2 - u0, v2 - v0) / A, e2 = -G * Math.hypot(u1 - u0, v1 - v0) / A // paint slightly past each edge so seams stay closed
      for (let y = Math.max(0, Math.floor(Math.min(v0, v1, v2) - G)), ye = Math.min(SIZE - 1, Math.max(v0, v1, v2) + G); y <= ye; y++) for (let x = Math.max(0, Math.floor(Math.min(u0, u1, u2) - G)), xe = Math.min(SIZE - 1, Math.max(u0, u1, u2) + G); x <= xe; x++) {
        const px = x + 0.5 - u0, py = y + 0.5 - v0, p = (px * (v2 - v0) - (u2 - u0) * py) / D, q = ((u1 - u0) * py - px * (v1 - v0)) / D, o = 1 - p - q
        if (o < e0 || p < e1 || q < e2) continue
        const P = Math.min(1, Math.max(0, p)), Q = Math.min(1 - P, Math.max(0, q)), O = 1 - P - Q, sx = X0 * O + X1 * P + X2 * Q, sy = Y0 * O + Y1 * P + Y2 * Q
        const h = L ? Math.min(1, Math.max(0, ((sx - ax) * lx + (sy - ay) * ly) / L)) : 0, dx = sx - ax - lx * h, dy = sy - ay - ly * h, d2 = dx * dx + dy * dy; if (d2 > r2) continue
        const d = Math.sqrt(d2), soft = r - inner, a = soft > 0.8 ? 1 - Math.min(1, Math.max(0, (d - inner) / soft)) : Math.min(1, Math.max(0, r - d + 0.5)), c = Math.round((soft > 0.8 ? a * a * (3 - 2 * a) : a) * 255); if (!c) continue
        const f = fade[i / 2] * O + fade[j / 2] * P + fade[k / 2] * Q
        const at = y * SIZE + x, y2 = SIZE - 1 - y, first = this.P.mirror ? y2 * SIZE + x : at
        if (this.cover[first] >= c && !b.mirror) continue
        if (!this.seen(t / 3, sx, sy, x + 0.5, y + 0.5, f)) continue
        this.mark(first, c, touched); if (b.mirror) this.mark(this.P.mirror ? at : y2 * SIZE + x, c, touched)
      }
    }
    this.apply(touched, b)
  }

  /** The exact coat pixel under a point, or null. */
  pick(p: Posed, x: number, y: number): [number, number] | null {
    const { pos, coat, tris, fade } = p
    for (let t = tris.length - 3; t >= 0; t -= 3) { const i = tris[t] * 2, j = tris[t + 1] * 2, k = tris[t + 2] * 2, D = (pos[j] - pos[i]) * (pos[k + 1] - pos[i + 1]) - (pos[k] - pos[i]) * (pos[j + 1] - pos[i + 1]); if (Math.abs(D) < 1e-7) continue
      const u = ((x - pos[i]) * (pos[k + 1] - pos[i + 1]) - (pos[k] - pos[i]) * (y - pos[i + 1])) / D, v = ((pos[j] - pos[i]) * (y - pos[i + 1]) - (x - pos[i]) * (pos[j + 1] - pos[i + 1])) / D
      if (u < 0 || v < 0 || u + v > 1 || fade[i / 2] * (1 - u - v) + fade[j / 2] * u + fade[k / 2] * v < 0.5) continue
      const U = coat[i] * (1 - u - v) + coat[j] * u + coat[k] * v, V = coat[i + 1] * (1 - u - v) + coat[j + 1] * u + coat[k + 1] * v
      return [U, p.mirror ? SIZE - V : V] }
    return null
  }

  /** Pixel tool: fills whole squares on the coat grid. `block` is the square's side in coat pixels. */
  pixels(ax: number, ay: number, bx: number, by: number, block: number, b: Brush) {
    const touched = new Set<number>(), n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(1, block * 0.4)))
    for (let s = 0; s <= n; s++) { const h = this.pick(this.P, ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n); if (!h) continue
      const x0 = Math.floor(h[0] / block) * block, y0 = Math.floor(h[1] / block) * block
      for (let y = y0; y < Math.min(SIZE, y0 + block); y++) for (let x = x0; x < Math.min(SIZE, x0 + block); x++) { this.mark(y * SIZE + x, 255, touched); if (b.mirror) this.mark((SIZE - 1 - y) * SIZE + x, 255, touched) } }
    this.apply(touched, b)
  }

  private mark(at: number, c: number, touched: Set<number>) {
    if (this.cover[at] >= c) return
    const t = Math.floor(at / SIZE / TILE) * N + Math.floor((at % SIZE) / TILE)
    if (!touched.has(t)) { touched.add(t); this.used.add(t); this.coat.touch(t) }
    this.cover[at] = c
  }
  private apply(tiles: Set<number>, b: Brush) { // always recomposed from the pre-stroke pixels, so a stroke never darkens itself
    const p = this.coat.paint, [r, g, bl] = b.colour
    for (const t of tiles) { const src = this.coat.original(t), x0 = (t % N) * TILE, y0 = Math.floor(t / N) * TILE
      for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) { const at = (y0 + y) * SIZE + x0 + x, c = this.cover[at]; if (!c) continue
        const s = (y * TILE + x) * 4, a = (c / 255) * b.opacity, sa = src[s + 3] / 255, i = at * 4
        if (b.erase) { p[i + 3] = src[s + 3] * (1 - a); continue }
        const oa = a + sa * (1 - a), k = a / oa; p[i] = src[s] + (r - src[s]) * k; p[i + 1] = src[s + 1] + (g - src[s + 1]) * k; p[i + 2] = src[s + 2] + (bl - src[s + 2]) * k; p[i + 3] = oa * 255 } }
  }
  end() {
    for (const t of this.used) for (let y = 0; y < TILE; y++) { const s = (Math.floor(t / N) * TILE + y) * SIZE + (t % N) * TILE; this.cover.fill(0, s, s + TILE) }
    this.used.clear(); this.coat.endEdit()
  }
}
