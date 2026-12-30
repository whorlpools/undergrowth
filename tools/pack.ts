// Checks artwork in art/ against the rig and packs it for the browser. Never rescales or repaints anything:
// a file that does not fit is reported and the build stops.
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const cfg = JSON.parse(readFileSync('public/cat/skeleton.json', 'utf8')), A: number = cfg.art, W = 1024, PAD = 3
const checkOnly = process.argv.includes('--check'), OVER = ['lash', 'whiskers']
const problems: string[] = [], rects: any = {}
mkdirSync('public/cat/art', { recursive: true })
// A short or long muzzle brings its own face. Everything else comes from the normal cat's drawings.
const kinds = Object.keys(cfg.poses).flatMap(k => { const [age, pose] = k.split('-'); return ['', ...cfg.muzzles.map((m: string) => '-' + m)].map(m => ({ base: k, pose: `${age}${m}-${pose}`, from: `art/${age}/${pose}`, own: `art/${age}${m}/${pose}` })) })
await Promise.all(kinds.flatMap(({ base, pose, from, own }) => Object.keys(cfg.dirs).map(async dir => {
  const id = `${pose}-${dir}`, read = (i: string) => JSON.parse(readFileSync(`public/cat/rig/${i}.json`, 'utf8')), rig = read(`${base}-${dir}`), items: any[] = [], mine = new Set<string>()
  if (base !== pose) { const o = read(id).parts; rig.parts = rig.parts.map((p: any) => { const q = o.find((x: any) => x.name === p.name); if (q) mine.add(p.name); return q ?? p }) }
  for (const p of rig.parts) {
    const im: any = {}
    for (const k of ['shape', 'ink']) {
      const f = `${mine.has(p.name) ? own : from}/${dir}/${p.name}.${k}.png`
      if (k === 'shape' && OVER.includes(p.name)) continue
      if (!existsSync(f)) { problems.push(`${f}: missing`); continue }
      const i = await loadImage(f)
      if (i.width !== A || i.height !== A) { problems.push(`${f}: is ${i.width}x${i.height}, must be ${A}x${A}. Re-export on the full template canvas, without trimming.`); continue }
      im[k] = i
    }
    // which pixels does the mesh cover?
    const m = createCanvas(A, A).getContext('2d'); m.fillStyle = m.strokeStyle = '#fff'
    for (const T of [p.skirt, p.tris]) for (let t = 0; t < T.length; t += 3) { m.beginPath(); for (let k = 0; k < 3; k++) m.lineTo(p.x[T[t + k]], p.y[T[t + k]]); m.closePath(); m.fill(); m.stroke() }
    const cov = m.getImageData(0, 0, A, A).data
    for (const k in im) { const c = createCanvas(A, A).getContext('2d'); c.drawImage(im[k], 0, 0); const d = c.getImageData(0, 0, A, A).data
      let out = 0, any = 0, minA = 255; for (let i = 3; i < d.length; i += 4) { if (d[i] > 40) { any++; if (!cov[i]) out++ } if (d[i] < minA) minA = d[i] }
      const f = `${mine.has(p.name) ? own : from}/${dir}/${p.name}.${k}.png`
      if (minA === 255) problems.push(`${f}: background is not transparent.`)
      if (k === 'shape' && !any) problems.push(`${f}: is empty.`)
      if (any && out / any > 0.03) problems.push(`${f}: ${out} painted pixels (${(100 * out / any).toFixed(1)}%) fall outside the mesh and would be cut off. Bring the drawing inside the template guide, or the mesh needs redoing.`) }
    const x0 = Math.max(0, Math.floor(Math.min(...p.x)) - 1), y0 = Math.max(0, Math.floor(Math.min(...p.y)) - 1), x1 = Math.min(A, Math.ceil(Math.max(...p.x)) + 1), y1 = Math.min(A, Math.ceil(Math.max(...p.y)) + 1)
    if (Math.min(...p.x, ...p.y) < 0 || Math.max(...p.x, ...p.y) > A) problems.push(`rig ${id} ${p.name}: mesh leaves the canvas`)
    items.push({ name: p.name, im, x: x0, y: y0, w: x1 - x0, h: y1 - y0, sx: 0, sy: 0 })
  }
  if (checkOnly) return
  let cx = PAD, cy = PAD, row = 0
  for (const i of [...items].sort((a, b) => b.h - a.h)) { if (cx + i.w + PAD > W) { cx = PAD; cy += row + PAD; row = 0 } i.sx = cx; i.sy = cy; cx += i.w + PAD; row = Math.max(row, i.h) }
  const H = cy + row + PAD
  for (const k of ['shape', 'ink']) { const c = createCanvas(W, H).getContext('2d'); for (const i of items) if (i.im[k]) c.drawImage(i.im[k], i.x, i.y, i.w, i.h, i.sx, i.sy, i.w, i.h); writeFileSync(`public/cat/art/${id}.${k}.webp`, c.canvas.toBuffer('image/webp', 90)) }
  rects[id] = { w: W, h: H, parts: Object.fromEntries(items.map(i => [i.name, [i.x, i.y, i.sx, i.sy]])) }
})))
if (problems.length) { console.error(`${problems.length} artwork problem(s):\n- ` + problems.join('\n- ')); process.exit(1) }
if (!checkOnly) writeFileSync('public/cat/art/sheets.json', JSON.stringify(rects))
console.log(checkOnly ? 'Artwork fits the rig.' : 'Packed ' + Object.keys(rects).length + ' sheets.')
