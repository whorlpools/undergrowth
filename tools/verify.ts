// Proves in a real browser that painted markings persist. Run `npm run build && npx vite preview` first.
//   node tools/verify.ts [url]     CHROME=/path/to/chrome to choose the browser
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
const url = process.argv[2] ?? 'http://localhost:4173/'
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const p = await (await b.newContext({ viewport: { width: 900, height: 800 } })).newPage(), errors: string[] = []
p.on('pageerror', e => errors.push(e.message)); await p.goto(url); await p.waitForFunction('window.__lab')
let bad = 0; const say = (ok: boolean, t: string) => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + t) }

const r = await p.evaluate(async () => {
  const { app, cat, coat, painter, SK } = (window as any).__lab, sleep = (n: number) => new Promise(q => setTimeout(q, n))
  const wear = (b: any) => { cat.body = { ...cat.body, ...b } }; for (const age of ['kitten', 'adult']) { wear({ age }); await cat.preload('stand'); await cat.preload('sit') } app.ticker.stop()
  const spots: any = { leftFlank: [901, 562], rightFlank: [901, 1486], back: [950, 505], leftThigh: [1155, 763], rightShoulder: [742, 1423], tail: [1516, 435], forehead: [392, 175], leftCheek: [498, 350], rightThigh: [1155, 1285], leftShoulder: [742, 625] }
  const colours = [[255, 0, 255], [0, 255, 255], [0, 0, 255], [255, 255, 0], [0, 255, 0], [255, 0, 0], [0, 128, 255], [128, 0, 255], [128, 255, 0], [0, 255, 128]]
  coat.beginEdit(); Object.values(spots).forEach((s: any, i) => { for (let y = s[1] - 30; y < s[1] + 30; y++) for (let x = s[0] - 30; x < s[0] + 30; x++) { coat.touch(Math.floor(y / 64) * 32 + Math.floor(x / 64)); coat.paint.set([...colours[i], 255], (y * 2048 + x) * 4) } }); coat.endEdit(); coat.flush(app.renderer)
  // where on the drawing does a coat point land, if it is visible?
  const find = (P: any, u: number, v: number) => { if (P.mirror) v = 2048 - v; const { pos, coat: C, tris } = P; for (let t = 0; t < tris.length; t += 3) { const [i, j, k] = [tris[t] * 2, tris[t + 1] * 2, tris[t + 2] * 2], D = (C[j] - C[i]) * (C[k + 1] - C[i + 1]) - (C[k] - C[i]) * (C[j + 1] - C[i + 1]); if (Math.abs(D) < 1e-6) continue; const a = ((u - C[i]) * (C[k + 1] - C[i + 1]) - (C[k] - C[i]) * (v - C[i + 1])) / D, q = ((C[j] - C[i]) * (v - C[i + 1]) - (u - C[i]) * (C[j + 1] - C[i + 1])) / D; if (a >= 0 && q >= 0 && a + q <= 1) return [pos[i] + (pos[j] - pos[i]) * a + (pos[k] - pos[i]) * q, pos[i + 1] + (pos[j + 1] - pos[i + 1]) * a + (pos[k + 1] - pos[i + 1]) * q] } return null }
  const gl = app.renderer.gl, seen: Record<string, Set<string>> = {}; let checks = 0, miss: string[] = []
  const frames: [string, string, number, number][] = []; for (const d of ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE']) { for (const ph of [0, 0.2, 0.4, 0.6, 0.8]) frames.push([d, 'stand', 40, ph], [d, 'stand', 115, ph], [d, 'stand', 290, ph]); frames.push([d, 'sit', 0, 0]) }
  for (const [age, tail, muzzle] of [['kitten', 'normal', 'normal'], ['kitten', 'short', 'short'], ['adult', 'long', 'short'], ['adult', 'normal', 'normal']]) for (const [d, pose, speed, phase] of frames) {
    wear({ age, tail, muzzle })
    cat.face(d, true); Object.assign(cat.motion, { pose, speed, phase, crouch: 0, time: 1.2 }); cat.refresh(); await sleep(0); cat.refresh(); app.render()
    const P = cat.posed(), m = P.mirror ? -1 : 1, res = app.renderer.resolution
    Object.entries(spots).forEach(([n, s]: any, i) => { const q = find(P, s[0], s[1]); if (!q) return; const h = painter.pick(P, q[0], q[1]); if (!h || Math.hypot(h[0] - s[0], h[1] - s[1]) > 6) return
      if ([[9, 0], [-9, 0], [0, 9], [0, -9]].some(k => { const g = painter.pick(P, q[0] + k[0], q[1] + k[1]); return !g || Math.abs(g[0] - s[0]) > 30 || Math.abs(g[1] - s[1]) > 30 })) return // edge-on to the viewer or mostly behind something: only a sliver of the mark shows
      const o = cat.container.toGlobal({ x: q[0] * m, y: q[1] }), c = colours[i], tc = c[0] + c[1] + c[2]; let err = 9, got = ''
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      // the ink outline may legitimately cross one sample, so look at a small cross; the 60px mark is far larger than it
      for (const [ox, oy] of [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]]) { const px = new Uint8Array(4); gl.readPixels(Math.floor(o.x * res) + ox, gl.drawingBufferHeight - 1 - Math.floor(o.y * res) + oy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const tot = px[0] + px[1] + px[2] || 1, e = Math.abs(px[0] / tot - c[0] / tc) + Math.abs(px[1] / tot - c[1] / tc) + Math.abs(px[2] / tot - c[2] / tc); if (e < err) { err = e; got = [...px].join() } }
      checks++; (seen[n] ??= new Set()).add(pose === 'sit' ? d + '(sit)' : d); if (err > 0.3) miss.push(`${n} ${age} ${tail} tail ${d} ${pose} ${speed} ${phase} got ${got}`) })
  }
  // planted paws: ground travel must cancel the paw's own movement
  let slip = 0; const K = SK.scale
  for (const age of ['kitten', 'adult']) for (const v of [40, 115, 290]) { wear({ age, tail: 'normal', muzzle: 'normal' }); cat.face('E', true); cat.refresh(); await sleep(0); Object.assign(cat.motion, { pose: 'stand', speed: v, phase: 0, crouch: 0 }); let prev: any = null, x = 0, go = 0; for (let i = 0; i < 240; i++) { cat.update(1 / 240, v, false); const was = go; go = cat.motion.speed; if (go !== was) prev = null; x += go / 240; const now = Object.fromEntries(['FL', 'FR', 'HL', 'HR'].map(l => [l, cat.grounded[l] ? cat.joints.find((j: any) => j.name === l + 3).x / K + x : null])); if (prev) for (const l in now) if (now[l] !== null && prev[l] !== null) slip = Math.max(slip, Math.abs(now[l]! - prev[l]!) * 240 / go); prev = now } }
  let strokes = 0; painter.begin(cat.posed()); const s0 = performance.now(); for (let i = 0; i < 60; i++) { painter.stroke(-150 + i * 5, -280, -145 + i * 5, -280, { size: 60, hardness: 0.7, opacity: 1, colour: [9, 9, 9], erase: false, mirror: true }); coat.flush(app.renderer) } strokes = (performance.now() - s0) / 60; painter.end(); coat.undo(); coat.flush(app.renderer)
  let skin = 0; for (let i = 0; i < 100; i++) { const t = performance.now(); cat.refresh(); skin += performance.now() - t }
  Object.assign(cat.motion, { speed: 0 }); app.ticker.start()
  return { checks, miss, seen: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v].join(' ')])), slip, skin: skin / 100, strokes }
})
say(r.miss.length === 0 && r.checks > 800, `${r.checks} marking checks across 8 directions, walking, running and sitting, at both ages and all three tails and both muzzles; ${r.miss.length} wrong`); r.miss.slice(0, 12).forEach(m => console.log('   ', m)); console.log(r.seen)
say(r.slip < 0.02, `planted paws drift ${(r.slip * 100).toFixed(2)}% of travel speed`); console.log(`     skinning takes ${r.skin.toFixed(2)} ms a frame here, a large mirrored brush step ${r.strokes.toFixed(1)} ms`)

// a real brush stroke, saved, survives a reload byte for byte
const hash = () => p.evaluate(async () => { const { coat } = (window as any).__lab; return [...new Uint8Array(await crypto.subtle.digest('SHA-256', coat.paint))].join() + JSON.stringify(coat.look) })
const body = () => p.evaluate(() => { const { cat, hero, coat } = (window as any).__lab; return JSON.stringify([cat.body, hero.body, coat.look.body].map(b => [b.age, b.muzzle, b.tail, b.eyes, b.pupil])) }), same = (want: unknown[]) => JSON.stringify([want, want, want])
const slide = (id: string, vs: string[]) => p.locator(id).evaluate((i: HTMLInputElement, vs) => { for (const v of vs) { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })) } i.dispatchEvent(new Event('change', { bubbles: true })) }, vs)
await p.click('[data-mode=coat]'); await p.click('[data-slot=body]'); await p.click('[data-tail=short]'); await p.click('[data-age=kitten]'); await p.click('[data-muzzle=short]'); await p.click('[data-part=eyes]'); await slide('#dye', ['#808080', '#4060c0']); await slide('#pupil', ['50', '80']); await p.waitForTimeout(500)
say(await body() === same(['kitten', 'short', 'short', [64, 96, 192], 0.8]), 'age, muzzle, tail, eye colour and pupils change on both screens')
for (const [k, c] of [['ears', '#2040e0'], ['nose', '#20c040']]) { await p.click(`[data-part=${k}]`); await slide('#dye', ['#808080', c]); await p.waitForTimeout(700) }
say(await p.evaluate(() => { const k = (window as any).__lab.coat.look; return k.ears.join() === '32,64,224' && k.nose.join() === '32,192,64' }), 'inner ears and nose take separate colours')
await p.click('[data-mode=paint]')
const dirty = await hash(); await p.click('#left'); await p.waitForTimeout(400)
const c = await p.evaluate(() => { const { rig } = (window as any).__lab; return { x: rig.x, y: rig.y - 230 * rig.scale.y } })
await p.mouse.move(c.x - 40, c.y); await p.mouse.down(); await p.mouse.move(c.x + 40, c.y + 12, { steps: 8 }); await p.mouse.up(); const painted = await hash(); say(painted !== dirty, 'mouse stroke changes the coat')
await p.keyboard.press('Control+z'); say(await hash() === dirty, 'undo restores it exactly'); await p.keyboard.press('Control+Shift+z'); say(await hash() === painted, 'redo restores it exactly')
await p.waitForFunction(() => document.querySelector('#status')!.textContent === 'Saved on this device', null, { timeout: 20000 }); await p.reload(); await p.waitForFunction('window.__lab'); say(await hash() === painted, 'coat, age, muzzle, tail, eyes, ears and nose are identical after closing and reopening')
await p.click('#cats'); const dl = p.waitForEvent('download'); await p.click('#exp'); const f = await (await dl).path(); await p.click('#new'); await p.waitForFunction(() => !(document.querySelector('#box') as HTMLDialogElement).open); say(await hash() !== painted, 'new cat starts clean')
await p.click('#cats'); await p.setInputFiles('#file', f); await p.waitForFunction(() => !(document.querySelector('#box') as HTMLDialogElement).open, null, { timeout: 20000 }); say(await hash() === painted, 'exported file imports identically')
// the coat layers: every one shows its own colour, in order, and all of it is saved with the cat
const tap = async (q: string) => { await p.locator(q).evaluate((b: HTMLElement) => b.click()); await p.waitForTimeout(900) }
await p.click('[data-mode=coat]'); await p.click('[data-gait=sit]'); await p.click('[data-gait=still]')
const spot = (u: number, v: number) => p.evaluate(([u, v]) => (window as any).__lab.coat.colourAt(u, v), [u, v]), most = (c: number[], i: number) => c[i] > c[(i + 1) % 3] * 1.5 && c[i] > c[(i + 2) % 3] * 1.5
const pick = async (slot: string, fur: string | null, colour: string) => { await tap(`[data-slot=${slot}]`); if (fur !== null) await tap(`[data-fur="${fur}"]`); await p.locator('#dye').evaluate((i: HTMLInputElement, c) => { for (const x of ['#808080', c]) { i.value = x; i.dispatchEvent(new Event('input', { bubbles: true })) } i.dispatchEvent(new Event('change', { bubbles: true })) }, colour); await p.waitForTimeout(900) }
await p.evaluate(() => (window as any).__lab.coat.replace(null, (window as any).__lab.coat.look, false)); const flank: [number, number] = [901, 562], other: [number, number] = [901, 1486], clean = await hash()
await pick('base', null, '#ff0000'); say(most(await spot(...flank), 0), 'base colour shows'); await p.click('#undo'); await p.waitForTimeout(900); say(await hash() === clean, 'a dragged colour is one step of undo'); await p.click('#redo'); await p.waitForTimeout(900)
await pick('second', 'split', '#00ff00'); const [a1, a2] = [await spot(...flank), await spot(...other)]; say(most(a1, 1) !== most(a2, 1) && (most(a1, 0) || most(a2, 0)), 'second layer covers one side only, base shows on the other')
await pick('third', 'cape', '#0000ff'); say(most(await spot(950, 505), 2), 'third layer lies over the second')
await pick('unders', 'van', '#00ff00'); say(most(await spot(...flank), 1) && most(await spot(...other), 1), 'unders lie over the third layer')
await pick('markings', 'dorsal', '#0000ff'); say(most(await spot(990, 462), 2) || most(await spot(990, 470), 2), 'markings lie on top')
const layered = await hash(); await p.waitForFunction(() => document.querySelector('#status')!.textContent === 'Saved on this device', null, { timeout: 20000 }); await p.reload(); await p.waitForFunction('window.__lab'); say(await hash() === layered && most(await spot(...flank), 1), 'every layer survives a reload')
await p.click('#cats'); await p.setInputFiles('#file', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from((() => { const o = JSON.parse(readFileSync(f, 'utf8')); delete o.coat.layers; o.coat.skin = 'GingerTabby'; return JSON.stringify(o) })()) }); await p.waitForFunction(() => !(document.querySelector('#box') as HTMLDialogElement).open, null, { timeout: 20000 }); say(await p.evaluate(() => { const k = (window as any).__lab.coat.look; return k.skin === 'GingerTabby' && !k.second.pattern && !k.markings.pattern }), 'a cat saved before layers existed still opens')
// the randomiser changes everything it should, never the painting, and one undo brings the old cat back
await p.click('[data-mode=coat]'); const before = await hash(), paint = () => p.evaluate(async () => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (window as any).__lab.coat.paint))].join()), kept = await paint(), met: Record<string, Set<string>> = {}
await p.evaluate(() => { let s = 7; Math.random = () => { s = (s * 16807) % 2147483647; return s / 2147483647 } }) // the same cats on every run
// fur is anything from black through brown, red and cream to white, or a grey that leans slightly blue. Never green, pink, purple or a clear blue.
const natural = (c: number[]) => { const [r, g, b] = c, spread = Math.max(...c) - Math.min(...c); return spread < 20 || (r >= g && g >= b && g - b < (r - b) * 0.85) }, odd: string[] = []
for (let i = 0; i < 24; i++) { await p.click('#random'); await p.waitForTimeout(700); const k = await p.evaluate(() => (window as any).__lab.coat.look); for (const l of ['base', 'second', 'third', 'unders', 'markings']) { const c = l === 'base' ? k.base : k[l].colour; if (!natural(c)) odd.push(`${l} ${c}`) } for (const [n, v] of Object.entries({ ...k, ...k.body })) (met[n] ??= new Set()).add(JSON.stringify(v)) }
say(['age', 'muzzle', 'tail', 'eyes', 'pupil', 'ears', 'nose', 'base', 'second', 'third', 'unders', 'markings'].every(n => met[n]?.size > 1), 'random changes every option'); say(!odd.length, 'random only uses natural fur colours ' + odd.join('; ')); say(await paint() === kept, 'random leaves the painting alone')
for (let i = 0; i < 24; i++) { await p.click('#undo'); await p.waitForTimeout(300) } await p.waitForTimeout(700); say(await hash() === before, 'undo steps back to the cat from before')
await p.click('#cats'); await p.setInputFiles('#file', { name: 'older.json', mimeType: 'application/json', buffer: Buffer.from((() => { const o = JSON.parse(readFileSync(f, 'utf8')); delete o.body; delete o.coat.ears; delete o.coat.nose; return JSON.stringify(o) })()) }); await p.waitForFunction(() => !(document.querySelector('#box') as HTMLDialogElement).open, null, { timeout: 20000 }); await p.waitForTimeout(500)
say(await body() === same(['adult', 'normal', 'normal', [157, 191, 63], 0.4]), 'a cat saved before bodies could be changed opens as an adult')
await p.click('#cats'); await p.setInputFiles('#file', { name: 'faces.json', mimeType: 'application/json', buffer: Buffer.from((() => { const o = JSON.parse(readFileSync(f, 'utf8')); o.body = { face: 'kitten', tail: 'long', eyes: '#4060c0', pupil: 0.9 }; return JSON.stringify(o) })()) }); await p.waitForFunction(() => !(document.querySelector('#box') as HTMLDialogElement).open, null, { timeout: 20000 }); await p.waitForTimeout(500)
say(await body() === same(['adult', 'normal', 'long', [64, 96, 192], 0.9]), 'a cat saved with a face instead of an age opens as an adult and keeps the rest')
await p.click('[data-slot=base]'); say(await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-dye]')].map(b => b.dataset.dye!)).then(l => l.length > 9 && l.every(h => natural([1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))))), 'only natural fur colours are offered')
await p.click('#cats'); await p.setInputFiles('#file', { name: 'green.json', mimeType: 'application/json', buffer: Buffer.from((() => { const o = JSON.parse(readFileSync(f, 'utf8')); o.coat.layers.second = { pattern: 'stripes', colour: '#7f9a5b' }; return JSON.stringify(o) })()) }); await p.waitForFunction(() => !(document.querySelector('#box') as HTMLDialogElement).open, null, { timeout: 20000 }); say(await p.evaluate(() => (window as any).__lab.coat.look.second.colour.join()) === '127,154,91', 'a cat saved with a colour no longer offered keeps it')
say(!errors.length, 'no page errors ' + errors.join('; ')); await b.close(); process.exit(bad ? 1 : 0)
