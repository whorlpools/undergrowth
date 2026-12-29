// Writes illustrator templates from the rig, so they always match what the game will accept.
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const cfg = JSON.parse(readFileSync('public/cat/skeleton.json', 'utf8')), A: number = cfg.art, [OX, OY] = cfg.origin
const JOINT: Record<string, string> = { F0: 'shoulder', F1: 'elbow', F2: 'wrist', F3: 'paw', H0: 'hip', H1: 'knee', H2: 'hock', H3: 'paw' }
const bonesFor = (n: string) => n.startsWith('leg') ? [0, 1, 2, 3].map(i => n.slice(3) + i) : n === 'torso' ? ['pelvis', 'root', 'chest', 'neck'] : n === 'tail' ? [1, 2, 3, 4, 5].map(i => 'tail' + i) : n.startsWith('ear') ? [n] : ['head']
await Promise.all(Object.keys(cfg.poses).flatMap(pose => Object.keys(cfg.dirs).map(async dir => {
  const out = `templates/${pose}/${dir}`; mkdirSync(out, { recursive: true })
  const rig = JSON.parse(readFileSync(`public/cat/rig/${pose}-${dir}.json`, 'utf8')), a = cfg.dirs[dir] * Math.PI / 180, sp = Math.sin(cfg.pitch), cp = Math.cos(cfg.pitch), all = createCanvas(A, A).getContext('2d')
  for (const [k, p] of rig.parts.entries()) {
    const c = createCanvas(A, A).getContext('2d'), tri = (T: number[], f: (t: number) => string) => { for (let t = 0; t < T.length; t += 3) { c.fillStyle = c.strokeStyle = f(t); c.lineWidth = 1; c.beginPath(); for (let q = 0; q < 3; q++) c.lineTo(p.x[T[t + q]], p.y[T[t + q]]); c.closePath(); c.fill(); c.stroke() } }
    tri(p.skirt, () => '#f6c9cf'); tri(p.tris, t => (p.f[p.tris[t]] + p.f[p.tris[t + 1]] + p.f[p.tris[t + 2]]) / 3 < 0.98 ? '#ffe08a' : '#a8d5e8')
    const f = `art/${pose}/${dir}/${p.name}.ink.png`; if (existsSync(f)) { c.globalAlpha = 0.45; c.drawImage(await loadImage(f), 0, 0); c.globalAlpha = 1 }
    c.strokeStyle = '#d2445a'; c.lineWidth = 1.5; c.setLineDash([8, 6]); c.beginPath(); c.moveTo(0, OY); c.lineTo(A, OY); c.moveTo(OX, OY - 14); c.lineTo(OX, OY + 14); c.stroke(); c.setLineDash([])
    c.font = '15px sans-serif'; const notes: string[] = []
    for (const b of cfg.poses[pose].bones) if (bonesFor(p.name).includes(b.name)) { const [x, y, z] = b.rest, gx = x * Math.cos(a) + y * Math.sin(a), gy = x * Math.sin(a) - y * Math.cos(a), X = OX + gx * cfg.scale, Y = OY + (gy * sp - z * cp) * cfg.scale, n = JOINT[b.name[0] + b.name.slice(2)] ?? b.name
      c.fillStyle = '#d2445a'; c.beginPath(); c.arc(X, Y, 5, 0, 7); c.fill(); c.fillStyle = '#222'; c.fillText(n, X + 9, Y + 5); notes.push(`${n} (${Math.round(X)}, ${Math.round(Y)})`) }
    c.fillStyle = '#222'; c.fillText(`${pose} / ${dir} / ${p.name}   layer ${k + 1} of ${rig.parts.length}, back to front`, 16, 26); c.fillText('blue: part   yellow: fades under its neighbour, keep it drawn   pink: spare edge, outlines and tufts may reach here', 16, 48); c.fillText('anchors: ' + notes.join('  '), 16, 70)
    writeFileSync(`${out}/${String(k + 1).padStart(2, '0')}-${p.name}.template.png`, c.canvas.toBuffer('image/png'))
    for (const q of ['shape', 'ink']) { const g = `art/${pose}/${dir}/${p.name}.${q}.png`; if (existsSync(g) && p.name !== 'blink') { all.drawImage(await loadImage(g), 0, 0) } }
  }
  writeFileSync(`${out}/00-assembled.png`, all.canvas.toBuffer('image/png'))
})))
const S = cfg.coat, c = createCanvas(S, S).getContext('2d')
for (const [n, pts] of Object.entries(cfg.outlines) as [string, number[][]][]) { c.beginPath(); pts.forEach(p => c.lineTo(p[0], p[1])); c.closePath(); c.fillStyle = '#a8d5e8'; c.fill(); c.strokeStyle = '#d2445a'; c.lineWidth = 3; c.stroke()
  const ch = cfg.charts[n.replace(/R$/, 'L')], y = /R$/.test(n) ? S - ch.y : ch.y; c.fillStyle = '#222'; c.font = '26px sans-serif'; c.fillText(/R$/.test(n) ? ch.label.replace('Left', 'Right') : ch.label, ch.x + 60, y - 14); c.font = '18px sans-serif'; c.fillText(ch.disc ? 'centre: nose, right: forehead, left: chin' : n === 'torso' ? 'rump to neck, spine on the centre line' : n === 'tail' ? 'base to tip' : n.startsWith('ear') ? 'base to tip' : 'top to paw, outside on the centre line', ch.x + 60, y + 14) }
c.setLineDash([14, 10]); c.strokeStyle = '#888'; c.beginPath(); c.moveTo(0, S / 2); c.lineTo(S, S / 2); c.stroke(); writeFileSync('templates/coat-map.png', c.canvas.toBuffer('image/png'))
