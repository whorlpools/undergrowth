import type { Graphics } from 'pixi.js'
import type { Cat } from '../character/Cat'
export interface Show { mesh: boolean; bones: boolean; ground: boolean }
export function drawOverlay(g: Graphics, cat: Cat, show: Show, zoom: number, bone: string) {
  g.clear(); const w = 1 / zoom
  if (show.ground) { g.moveTo(-460, 0).lineTo(460, 0).stroke({ width: 1.5 * w, color: 0xffffff, alpha: 0.6 }); for (const j of cat.joints) if (/3$/.test(j.name) && /^[FH]/.test(j.name)) g.ellipse(j.x, j.y + 10, 30, 13).stroke({ width: 2.5 * w, color: cat.grounded[j.name.slice(0, 2)] ? 0xffffff : 0xe58fa0 }) }
  if (show.bones) { for (const j of cat.joints) if (j.parent >= 0) { const q = cat.joints[j.parent]; g.moveTo(q.x, q.y).lineTo(j.x, j.y) } g.stroke({ width: 3.5 * w, color: 0xfffbe8 }); for (const j of cat.joints) g.circle(j.x, j.y, (j.name === bone ? 8 : 4.5) * w).fill(j.name === bone ? 0xe58fa0 : 0x1d2b24).stroke({ width: 2 * w, color: 0xfffbe8 }) }
}
