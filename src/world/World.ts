import { Container, Sprite, TilingSprite, type Texture } from 'pixi.js'
import * as art from './scenery'

export const COLS = 25, ROWS = 35, TILE = 96
/** World units are the cat's own units on flat ground, so paw placement and travel always agree. */
export class World {
  readonly container = new Container()
  readonly layer = new Container({ sortableChildren: true })
  readonly width: number; readonly depth: number
  private solid: { x: number; y: number; r: number }[] = []
  private tall: { s: Sprite; x: number; y: number }[] = []
  /** px: pixels per unit across. squash: how much the camera angle flattens the ground. */
  constructor(readonly px: number, readonly squash: number) {
    this.width = (COLS * TILE) / px; this.depth = (ROWS * TILE * squash) / (px * squash)
    const W = COLS * TILE, H = ROWS * TILE * squash, r = art.rng(42)
    this.container.addChild(new TilingSprite({ texture: art.grass(), x: -900, y: -900, width: W + 1800, height: H + 1800 }), this.layer)
    const sh = art.shadow(), put = (t: Texture, x: number, y: number, s: number, solid = 0, tall = false) => {
      if (solid) { const q = new Sprite({ texture: sh, anchor: 0.5, x: x * px, y: y * px * squash, zIndex: -1e6 }); q.width = solid * px * 5; q.height = q.width * squash * 0.8; this.layer.addChild(q); this.solid.push({ x, y, r: solid }) }
      const e = new Sprite({ texture: t, x: x * px, y: y * px * squash }); e.anchor.set(0.5, 0.97); e.scale.set(r() < 0.5 && !tall ? -s : s, s); e.zIndex = e.y; this.layer.addChild(e); if (tall) this.tall.push({ s: e, x: e.x, y: e.y }) }
    const trees = [1, 2, 3].map(art.tree), bushes = [1, 2].map(art.bush), tufts = [1, 2, 3].map(art.tuft), fl = ['#f4ecf6', '#dfa3c4', '#b9a7e0'].map(art.flower), fern = art.fern(), stone = art.stone()
    // a ring of woodland closes the clearing
    for (let k = 0, n = 46; k < n; k++) for (const ring of [1.0, 1.2]) { const a = ((k + (ring > 1 ? 0.5 : 0)) / n) * 6.283, x = this.width * (0.5 + 0.53 * ring * Math.cos(a) + (r() - 0.5) * 0.02), y = this.depth * (0.5 + 0.52 * ring * Math.sin(a) + (r() - 0.5) * 0.015); k % 4 === 1 && ring === 1 ? put(bushes[k % 2], x, y, 1 + r() * 0.3, 26) : put(trees[k % 3], x, y, 0.95 + r() * 0.3, 24, true) }
    const inside = () => { for (;;) { const x = r(), y = r(); if (((x - 0.5) / 0.46) ** 2 + ((y - 0.5) / 0.46) ** 2 < 1) return [x * this.width, y * this.depth] } }
    for (const [t, x, y, s] of [[trees[1], 0.27, 0.3, 1.05], [trees[0], 0.74, 0.62, 1.1], [bushes[0], 0.68, 0.24, 1], [stone, 0.33, 0.68, 1.15], [stone, 0.41, 0.7, 0.7]] as [Texture, number, number, number][]) put(t, x * this.width, y * this.depth, s, 20 * s, trees.includes(t))
    for (let i = 0; i < 170; i++) { const [x, y] = inside(); put(i % 9 === 0 ? fern : i % 4 === 0 ? fl[i % 3] : tufts[i % 3], x, y, 0.55 + r() * 0.35) }
  }
  /** Keeps a round body inside the clearing and out of trunks. */
  settle(x: number, y: number, r: number): [number, number] {
    for (const s of this.solid) { const dx = x - s.x, dy = y - s.y, d = Math.hypot(dx, dy) || 1, m = s.r + r; if (d < m) { x = s.x + (dx / d) * m; y = s.y + (dy / d) * m } }
    const ex = (x / this.width - 0.5) / 0.51, ey = (y / this.depth - 0.5) / 0.5, e = Math.hypot(ex, ey); if (e > 1) { x = (ex / e * 0.51 + 0.5) * this.width; y = (ey / e * 0.5 + 0.5) * this.depth }
    return [x, y]
  }
  /** Trees in front of the cat turn see-through. */
  reveal(x: number, y: number) { for (const t of this.tall) { const hide = y < t.y && y > t.y - 430 && Math.abs(x - t.x) < 190; t.s.alpha += ((hide ? 0.4 : 1) - t.s.alpha) * 0.15 } }
}
