import '@fontsource/alegreya/latin-800.css'
import '@fontsource/alegreya-sans/latin-500.css'
import '@fontsource/alegreya-sans/latin-700.css'
import './style.css'
import 'pixi.js/unsafe-eval' // no runtime code generation, so strict hosts can serve the game
import { Application, Container, Graphics, Sprite, Texture } from 'pixi.js'
import { Cat, type Posed } from './character/Cat'
import { COMPASS, RigLibrary, type Compass } from './character/rig'
import { AGES, MUZZLES, TAILS, type Muzzle, type Body, type Age, type Tail } from './character/body'
import { RUN, TROT, WALK } from './character/motion'
import { deleteCat, listCats, newId, pack, saveCat, unpack, usable, type CharacterFile } from './character/store'
import { Coat, SIZE, hex, toHex } from './coat/Coat'
import { EYES, FURS, SKINS, randomLook } from './coat/random'
import { Painter, type Brush } from './coat/Painter'
import { PINK, choices, pictures, plain, type LayerName, type Look } from './coat/look'
import { loadLook, picture } from './coat/skins'
import { Input, type Pace } from './input'
import { drawOverlay } from './lab/overlay'
import { World } from './world/World'
import { shadow } from './world/scenery'

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const NAMES: Record<Compass, string> = { E: 'Right side', SE: 'Front right', S: 'Front', SW: 'Front left', W: 'Left side', NW: 'Back left', N: 'Back', NE: 'Back right' }
type Slot = 'body' | 'base' | LayerName
type Mode = 'coat' | 'paint' | 'roam' | 'inspect'
type Tool = 'brush' | 'pixel' | 'erase' | 'pick' | 'move'

const app = new Application()
try { await app.init({ preference: 'webgl', resizeTo: window, antialias: (devicePixelRatio || 1) < 2, autoDensity: true, resolution: Math.min(devicePixelRatio || 1, 2), background: '#8b9a6e' }) } catch { $('#status').textContent = 'This browser has no WebGL 2'; throw new Error('WebGL unavailable') }
$('#stage').append(app.canvas)

// ------------------------------------------------------------------ state
const FILES = import.meta.env.BASE_URL + 'cat/', lib = await RigLibrary.load(FILES), SK = lib.skeleton
const coat = new Coat(); coat.dress = look => loadLook(FILES, look)
const painter = new Painter(coat), input = new Input()
let mode: Mode = 'coat', slot: Slot = 'base', part: 'eyes' | 'ears' | 'nose' = 'eyes', tool: Tool = 'brush', gait: 'still' | 'walk' | 'trot' | 'run' | 'sit' = 'still', flat = false
let id: string = newId(), catName = 'Unnamed cat', playing = true, tempo = 1, bone = ''
const brush: Brush = { size: 34, hardness: 0.75, opacity: 1, colour: hex('#5b3426'), erase: false, mirror: true }
let block = 8
const show = { mesh: false, bones: false, ground: false, uv: false }
const colours = ['#fbf3e4', '#e9b87a', '#c9713a', '#8a4a2b', '#5b3426', '#2b2529', '#8d8c93', '#d98f99', '#6f86a6', '#7f9a5b']


// ------------------------------------------------------------------ scenes
const studio = new Container(), rig = new Container(), overlay = new Graphics(), ring = new Graphics(), map = new Container()
const cat = new Cat(lib, coat.source), shade = new Sprite({ texture: shadow(), anchor: 0.5 })
shade.width = 560; shade.height = 200; shade.y = -14; rig.addChild(shade, cat.container, overlay); studio.addChild(rig, map, ring)
const lines = new Graphics(); map.addChild(new Sprite(new Texture({ source: coat.source })), lines); map.visible = false
for (const pts of Object.values(SK.outlines)) lines.poly(pts.flat())
lines.stroke({ width: 4, color: 0x2b2529, alpha: 0.75 })
{ const c = document.createElement('canvas'), g = c.getContext('2d')!; c.width = c.height = SIZE / 2; g.scale(0.5, 0.5); g.fillStyle = '#8b9a6e'; g.fillRect(0, 0, SIZE, SIZE); g.globalCompositeOperation = 'destination-out'; for (const pts of Object.values(SK.outlines)) { g.beginPath(); pts.forEach(q => g.lineTo(...q)); g.fill() }
  const dim = new Sprite(Texture.from(c)); dim.scale.set(2); dim.alpha = 1; map.addChildAt(dim, 1) }

const K = 0.3, hero = new Cat(lib, coat.source), heroShade = new Sprite({ texture: shade.texture, anchor: 0.5 })
hero.container.scale.set(K); heroShade.width = 560 * K; heroShade.height = 200 * K
const at = { x: 0, y: 0 }; let world!: World // painted on the first visit to Roam, to keep opening light
function enterWorld() { if (world) return; world = new World(SK.scale * K, Math.sin(SK.pitch)); world.layer.addChild(heroShade, hero.container); at.x = world.width / 2; at.y = world.depth * 0.52; app.stage.addChild(world.container) }
let camZoom = 0, sitting = false
app.stage.addChild(studio)

// ------------------------------------------------------------------ view placement
let vw = 0, vh = 0, zoom = 1, pan = { x: 0, y: 0 }, fit = 1
const area = () => { const wide = innerWidth >= 900, short = !wide && innerHeight <= 480, p = $('#panel').getBoundingClientRect(), side = wide || short; const w = side ? p.left || innerWidth : innerWidth, h = side ? innerHeight : (p.top || innerHeight); return { x: 0, y: 60, w, h: h - 60, panel: side ? 0 : innerHeight - h } }
function layout() {
  const a = area(); vw = a.w; vh = a.h
  document.body.style.setProperty('--panel', a.panel + 'px'); document.body.style.setProperty('--view', mode === 'roam' ? '100%' : a.w + 'px')
  fit = flat ? Math.min(vw, vh) / (SIZE * 1.02) : Math.min(vw / 830, (vh - 60) / 800)
  const s = fit * zoom, cx = a.x + vw / 2 + pan.x, cy = a.y + vh / 2 + pan.y
  rig.scale.set(s * (cat.body.age === 'kitten' ? 0.8 : 1)); rig.position.set(cx, cy - 26 + (gaitSit() ? 230 : 265) * s); map.scale.set(s); map.position.set(cx - (SIZE / 2) * s, cy - (SIZE / 2) * s)
}
const gaitSit = () => gait === 'sit'
new ResizeObserver(layout).observe($('#panel')); addEventListener('resize', () => { layout(); setTimeout(layout, 300) })

// ------------------------------------------------------------------ painting
const quad: Posed = { pos: Float32Array.of(0, 0, SIZE, 0, SIZE, SIZE, 0, SIZE), coat: Float32Array.of(0, 0, SIZE, 0, SIZE, SIZE, 0, SIZE), fade: Float32Array.of(1, 1, 1, 1), tris: Uint32Array.of(0, 1, 2, 0, 2, 3), mirror: false }
const target = () => (flat ? quad : cat.posed())
const local = (x: number, y: number) => { const c = flat ? map : rig, m = !flat && cat.mirrored ? -1 : 1; return { x: ((x - c.x) / c.scale.x) * m, y: (y - c.y) / c.scale.y } }
let drawing = false, last = { x: 0, y: 0 }
const sized = (): Brush => ({ ...brush, size: brush.size / (flat ? map.scale.x : rig.scale.x), erase: tool === 'erase' })
function dab(x: number, y: number) { const p = local(x, y), b = sized(); tool === 'pixel' ? painter.pixels(last.x, last.y, p.x, p.y, block, b) : painter.stroke(last.x, last.y, p.x, p.y, b); last = p }

const touches = new Map<number, { x: number; y: number }>(); let gesture: null | { d: number; zoom: number; mx: number; my: number; px: number; py: number } = null, spin: null | { x: number; dir: number } = null, joy: null | { id: number; x: number; y: number } = null, mouse = false
const el = app.canvas
el.addEventListener('contextmenu', e => e.preventDefault())
el.addEventListener('pointerdown', e => {
  (document.activeElement as HTMLElement)?.blur?.(); settle(); try { el.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); hint('')
  if (touches.size === 2) { // second finger: this was a pinch, not a stroke
    if (drawing) { drawing = false; painter.end(); coat.undo() } spin = null; joy = null; input.stick = null; thumb()
    const [a, b] = [...touches.values()]; gesture = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: mode === 'roam' ? camZoom : zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, px: pan.x, py: pan.y }; return }
  if (touches.size > 2) return
  if (mode === 'roam') { if (e.pointerType === 'mouse') { mouse = true; steer(e) } else { joy = { id: e.pointerId, x: e.clientX, y: e.clientY }; thumb() } return }
  if (tool === 'move' || e.button > 0) { gesture = { d: 0, zoom, mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y }; return }
  const p = local(e.clientX, e.clientY), t = target(), h = t && painter.pick(t, p.x, p.y)
  const near = h || (t && tool !== 'pick' && mode === 'paint' && [0, 1, 2, 3, 4, 5, 6, 7].some(k => painter.pick(t, p.x + Math.cos(k * 0.785) * sized().size * 0.6, p.y + Math.sin(k * 0.785) * sized().size * 0.6)))
  if (mode === 'paint' && t && near) {
    if (tool === 'pick') { if (h) { setColour(toHex(coat.colourAt(h[0], h[1]))); tool = 'brush'; panel() } return }
    drawing = true; last = p; painter.begin(t); dab(e.clientX, e.clientY)
  } else if (!flat) spin = { x: e.clientX, dir: COMPASS.indexOf(cat.facing) }
})
el.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse' && mode === 'paint') { ring.visible = tool === 'brush' || tool === 'erase'; ring.clear().circle(e.clientX, e.clientY, brush.size / 2).stroke({ width: 1.5, color: 0xffffff }).circle(e.clientX, e.clientY, brush.size / 2 + 1.5).stroke({ width: 1, color: 0x1d2b24 }) }
  if (!touches.has(e.pointerId)) return
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (gesture) { const [a, b = a] = [...touches.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, f = gesture.d ? d / gesture.d : 1
    if (mode === 'roam') { camZoom = Math.min(3, Math.max(0.35, gesture.zoom * f)); return }
    const z = Math.min(12, Math.max(0.6, gesture.zoom * f)), cx = vw / 2, cy = 60 + vh / 2, r = z / gesture.zoom; pan = { x: mx - cx - (gesture.mx - cx - gesture.px) * r, y: my - cy - (gesture.my - cy - gesture.py) * r }; zoom = z; layout(); return }
  if (drawing) for (const q of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) dab(q.clientX, q.clientY)
  else if (spin) cat.face(COMPASS[(((spin.dir - Math.round((e.clientX - spin.x) / 45)) % 8) + 8) % 8])
  else if (joy?.id === e.pointerId) { const x = e.clientX - joy.x, y = e.clientY - joy.y, l = Math.hypot(x, y); const c = Math.min(1, 42 / (l || 1)); thumb(x * c, y * c); input.stick = l > 12 ? { x: x / l, y: y / l } : null }
  else if (mouse) steer(e)
})
const stick = $('#stick'), nub = $('#stick i')
const thumb = (x = 0, y = 0) => { stick.classList.toggle('on', !!joy); if (joy) { stick.style.transform = `translate(${joy.x - 60}px,${joy.y - 60}px)`; nub.style.transform = `translate(${x}px,${y}px)` } }
const steer = (e: PointerEvent) => { const x = e.clientX - (world.container.x + hero.container.x * world.container.scale.x), y = e.clientY - (world.container.y + (hero.container.y - 60) * world.container.scale.y), l = Math.hypot(x, y); input.stick = l > 30 ? { x: x / l, y: y / l } : null }
const lift = (e: PointerEvent) => { touches.delete(e.pointerId); if (gesture && touches.size === 0) gesture = null; if (drawing && !touches.size) { drawing = false; painter.end() } spin = null; if (!touches.size) { joy = null; mouse = false; input.stick = null; thumb() } }
el.addEventListener('pointerup', lift); el.addEventListener('pointercancel', lift); el.addEventListener('pointerleave', () => (ring.visible = false))
el.addEventListener('wheel', e => { e.preventDefault(); const f = Math.exp(-e.deltaY * 0.0015); if (mode === 'roam') { camZoom = Math.min(3, Math.max(0.35, camZoom * f)); return } const z = Math.min(12, Math.max(0.6, zoom * f)), r = z / zoom, cx = vw / 2, cy = 60 + vh / 2; pan = { x: e.clientX - cx - (e.clientX - cx - pan.x) * r, y: e.clientY - cy - (e.clientY - cy - pan.y) * r }; zoom = z; layout() }, { passive: false })

// ------------------------------------------------------------------ saving
/** Some browsers leave storage requests hanging in embedded pages. Never let that stop the game. */
const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('Storage did not answer')), 2500))])
let timer = 0, saving = Promise.resolve(), ready = false
const status = (s: string) => ($('#status').textContent = s)
const save = () => { clearTimeout(timer); timer = 0; return (saving = saving.then(async () => { status('Saving…'); try { await soon(saveCat(await pack(id, catName, coat))); try { localStorage.setItem('undergrowth-last', id) } catch { /* private mode */ } status('Saved on this device') } catch { status('Can’t save here') } })) }
coat.onChange = () => { sync(); if (!ready) return; status('Editing…'); clearTimeout(timer); timer = window.setTimeout(save, 900) }
document.addEventListener('visibilitychange', () => { if (document.hidden && timer) void save() })
async function load(f: CharacterFile, asNew = false) { if (timer) await save(); const c = await unpack(f); id = asNew ? newId() : c.id; catName = c.name; await coat.replace(c.paint, c.look, false); coat.clearHistory(); $('#name').textContent = catName; await save(); sync() }

declare global { interface Window { claude?: { use?: (n: string) => Promise<any> } } }
const embedded = (() => { try { return window.self !== window.top } catch { return true } })()
async function give(filename: string, data: Blob) {
  if (embedded || (!/^http/.test(location.protocol) && matchMedia('(pointer:coarse)').matches)) { // embedded pages and phone file viewers often cannot start downloads: offer what always works by hand
    const d = await Promise.race([window.claude?.use?.('downloads') ?? null, new Promise<null>(ok => setTimeout(() => ok(null), 800))]).catch(() => null)
    if (d) { try { await d.save({ filename, data }) } catch { note('The file was not saved.') } return }
    const pic = data.type === 'image/png', url = pic ? URL.createObjectURL(data) : ''
    box.innerHTML = pic ? `<h2>Your cat</h2><p>Press and hold the picture, then save it.</p><img src="${url}" alt="${esc(catName)}" style="width:100%;-webkit-touch-callout:default;-webkit-user-select:auto;user-select:auto"><button id="shut">Close</button>`
      : `<h2>Cat code</h2><p>Copy this and keep it somewhere safe, such as Notes. Paste it under Import cat to bring the cat back.</p><textarea id="code" readonly rows="4"></textarea><div class="grid"><button id="copy">Copy</button><button id="shut">Close</button></div>`
    if (!pic) { const t = $<HTMLTextAreaElement>('#code'); t.value = await data.text(); $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(t.value); $('#copy').textContent = 'Copied' } catch { t.focus(); t.select(); $('#copy').textContent = 'Selected: now copy it' } } }
    $('#shut').onclick = () => box.close(); return
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
const fileName = () => catName.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'cat'

// ------------------------------------------------------------------ interface
const icon = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`
const I = { cat: 'M5 4l4 4h6l4-4v9a7 6.5 0 0 1-14 0zM9.5 12.5h.01M14.5 12.5h.01M11 16h2', brush: 'M4 20c4 0 5-2 5-4l-2-2c-2 0-3 2-3 6zM9 14 19 4l1 1-10 10', pixel: 'M4 14h6v6H4zM10 8h6v6h-6zM16 4h4v4h-4z', erase: 'M9 20h11M5 14 14 5l6 6-9 9H8l-3-3z', pick: 'M4 20l1-4 8-8 3 3-8 8zM12 7l2-3 6 6-3 2', move: 'M12 3v18M3 12h18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3', mirror: 'M12 3v18M8 7 3 17h5zM16 7l5 10h-5z', undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3', dice: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01' }
const tl = (k: Tool, t: string) => `<button class="tool" data-tool="${k}" aria-pressed="${tool === k}">${icon(I[k])}${t}</button>`
const slider = (sid: string, label: string, min: number, max: number, val: number, step = 1) => `<label class="sl" for="${sid}">${label}<input type="range" id="${sid}" min="${min}" max="${max}" step="${step}" value="${val}"></label>`
const gaits = () => `<div class="row fill" role="group" aria-label="Movement">${(['still', 'walk', 'trot', 'run', 'sit'] as const).map(g => `<button data-gait="${g}" aria-pressed="${gait === g}">${{ still: 'Stand', walk: 'Walk', trot: 'Trot', run: 'Run', sit: 'Sit' }[g]}</button>`).join('')}</div>`

// The coat, layer by layer. The cat shows every change at once, and Undo steps back through them.
const TABS: [Slot, string][] = [['body', 'Body'], ['base', 'Base'], ['second', 'Second'], ['third', 'Third'], ['unders', 'Unders'], ['markings', 'Markings']]
/** The coat a new cat starts with. */
const starter = (): Look => ({ ...plain(hex('#e0a765')), second: { pattern: 'stripes', colour: hex('#b5642f') }, unders: { pattern: 'bib', colour: hex('#fdfaf3') } })
const chosen = () => (slot === 'body' ? '' : slot === 'base' ? coat.look.skin : coat.look[slot].pattern)
const tint = () => toHex(slot === 'body' ? (part === 'eyes' ? coat.look.body.eyes : coat.look[part] ?? PINK) : slot === 'base' ? coat.look.base : coat.look[slot].colour)
const swatches = () => (slot !== 'body' ? FURS : part === 'eyes' ? EYES : SKINS)
function coatPanel(p: HTMLElement) {
  const chip = (key: string, name: string, sheet: string, i: number, n: number) => `<button data-fur="${key}" aria-pressed="false"><i style="background-image:url(${sheet});background-size:${n * 100}% 100%;background-position:${(100 * i) / (n - 1)}% 0"></i>${name}</button>`
  const drawn = picture(FILES, 'patterns', 'thumbs'), ready = picture(FILES, 'coats', 'thumbs'), one = (k: string, name: string) => chip(k, name, drawn, pictures.indexOf(k), pictures.length)
  const body = slot === 'body', set = (kind: 'age' | 'muzzle' | 'tail', name: string, all: [string, string][]) => `<div class="set" role="group" aria-label="${name}"><small>${name}</small>${all.map(([k, n]) => `<button data-${kind}="${k}">${n}</button>`).join('')}</div>`
  p.innerHTML = `<div class="row fill tabs" role="group" aria-label="What to change">${TABS.map(([k, n]) => `<button class="tool" data-slot="${k}" aria-pressed="${k === slot}">${k === 'body' ? icon(I.cat) : '<i></i>'}${n}</button>`).join('')}</div>
    ${body ? `<div class="row sets">${set('age', 'Age', Object.entries(AGES).map(([k, f]) => [k, f.name]))}${set('muzzle', 'Muzzle', Object.entries(MUZZLES))}${set('tail', 'Tail', Object.keys(TAILS).map(k => [k, k[0].toUpperCase() + k.slice(1)]))}</div>
    <div class="row fill parts" role="group" aria-label="Which colour">${(['eyes', 'ears', 'nose'] as const).map(k => `<button data-part="${k}" aria-pressed="${k === part}"><i></i>${{ eyes: 'Eyes', ears: 'Inner ears', nose: 'Nose' }[k]}</button>`).join('')}</div>`
      : `<div class="row scroll chips" role="group" aria-label="Pattern">${slot === 'base' ? one('', 'Plain') + SK.coats.map(([k, name], i) => chip(k, name, ready, i, SK.coats.length)).join('') : one('', 'None') + choices(slot as LayerName).map(([k, name]) => one(k, name)).join('')}</div>`}
    <div class="row scroll"><input type="color" id="dye" aria-label="Colour">${swatches().map(c => `<button class="sw" style="background:${c}" data-dye="${c}" aria-label="Colour ${c}"></button>`).join('')}</div>
    ${body ? `<div class="row">${slider('pupil', 'Pupils', 0, 100, Math.round(coat.look.body.pupil * 100))}</div>` : ''}
    <div class="row fill"><button id="undo" class="mini" aria-label="Undo">${icon(I.undo)}</button><button id="redo" class="mini" aria-label="Redo">${icon(I.redo)}</button>${gaits().replace(/^<div[^>]*>|<\/div>$/g, '')}</div>`
  syncCoat(); p.querySelector('.chips [aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
}
function syncCoat() { // updates in place, so the rows keep their scroll position
  const k = coat.look, dye = $<HTMLInputElement>('#dye'); if (!dye) return
  document.querySelectorAll<HTMLElement>('[data-slot]').forEach(b => { const s = b.dataset.slot as Slot, dot = b.querySelector('i'); if (!dot || s === 'body') return; const none = s === 'base' ? !!k.skin : !k[s].pattern; dot.classList.toggle('none', none); dot.style.background = none ? '' : toHex(s === 'base' ? k.base : k[s].colour) })
  document.querySelectorAll<HTMLElement>('[data-fur]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fur === chosen())))
  const press = (n: 'age' | 'muzzle' | 'tail') => document.querySelectorAll<HTMLElement>(`[data-${n}]`).forEach(b => b.setAttribute('aria-pressed', String(b.dataset[n] === k.body[n]))); press('age'); press('muzzle'); press('tail')
  document.querySelectorAll<HTMLElement>('[data-part]').forEach(b => { const n = b.dataset.part as typeof part; b.setAttribute('aria-pressed', String(n === part)); b.querySelector('i')!.style.background = toHex(n === 'eyes' ? k.body.eyes : k[n] ?? PINK) })
  const pupil = $<HTMLInputElement>('#pupil'); if (pupil && !mixing) pupil.value = String(Math.round(k.body.pupil * 100))
  const c = tint(), off = slot === 'body' ? part !== 'eyes' && !k[part] : slot === 'base' ? !!k.skin : !k[slot].pattern; dye.value = c; document.querySelectorAll<HTMLElement>('[data-dye]').forEach(b => b.setAttribute('aria-pressed', String(!off && b.dataset.dye === c)))
}
/** Choosing a colour on an empty layer also gives it its first pattern, so the colour always shows. */
const shaped = (b: Partial<Body>): Look => ({ ...coat.look, body: { ...coat.look.body, ...b } })
const dyed = (c: string): Look => (slot === 'body' ? (part === 'eyes' ? shaped({ eyes: hex(c) }) : { ...coat.look, [part]: hex(c) }) : slot === 'base' ? { ...coat.look, skin: '', base: hex(c) } : { ...coat.look, [slot]: { pattern: coat.look[slot].pattern || choices(slot)[0][0], colour: hex(c) } })
async function change(look: Look) { coat.beginEdit(); const done = coat.setLook(look); coat.endEdit(); try { await done } catch (x) { if (coat.look === look) { coat.undo(); note((x as Error).message) } } }
const wear = (key: string) => slot !== 'body' && change(slot === 'base' ? { ...coat.look, skin: key } : { ...coat.look, [slot]: { ...coat.look[slot], pattern: key } })
const dye = (c: string) => void change(dyed(c))
// A colour picker or slider sends many values as it is dragged. They become one step of Undo.
let mixing = false, mixFrame = 0, mix = () => coat.look
const blend = () => { mixFrame = 0; coat.setLook(mix()).catch(() => {}) }
function dragging(next: () => Look) { if (!mixing) { mixing = true; coat.beginEdit() } mix = next; if (!mixFrame) mixFrame = requestAnimationFrame(() => { blend(); syncCoat() }) }
function settle() { if (!mixing) return; mixing = false; if (mixFrame) { cancelAnimationFrame(mixFrame); blend() } coat.endEdit() }
$('#random').innerHTML = icon(I.dice) + 'Random'; $('#random').onclick = () => { settle(); void change(randomLook()) }

function panel() {
  const p = $('#panel')
  if (mode === 'coat') coatPanel(p)
  else if (mode === 'paint') p.innerHTML = `
    <div class="row fill">${tl('brush', 'Brush')}${tl('pixel', 'Pixel')}${tl('erase', 'Erase')}${tl('pick', 'Pick')}${tl('move', 'Move')}<button class="tool" id="undo">${icon(I.undo)}Undo</button><button class="tool" id="redo">${icon(I.redo)}Redo</button></div>
    <div class="row scroll"><input type="color" id="colour" aria-label="Paint colour" value="${toHex(brush.colour)}">${colours.map(c => `<button class="sw" style="background:${c}" data-c="${c}" aria-label="Colour ${c}" aria-pressed="${c === toHex(brush.colour)}"></button>`).join('')}</div>
    <div class="row">${tool === 'pixel' ? slider('block', 'Square', 1, 32, block) : slider('size', 'Size', 2, 110, brush.size) + slider('soft', 'Softness', 0, 100, 100 - brush.hardness * 100)}${slider('opacity', 'Strength', 5, 100, brush.opacity * 100)}</div>
    <div class="row fill"><button id="mirror" aria-pressed="${brush.mirror}">Both sides</button><button id="flat" aria-pressed="${flat}">Flat map</button><button id="clear">Clear paint</button></div>${gaits()}`
  else if (mode === 'inspect') { const bones = cat.bones.map(b => b.name); p.innerHTML = `
    <div class="row fill">${(['mesh', 'bones', 'uv', 'ground'] as const).map(k => `<button data-show="${k}" aria-pressed="${show[k]}">${{ mesh: 'Mesh', bones: 'Bones', uv: 'Coat grid', ground: 'Paws' }[k]}</button>`).join('')}</div>
    <div class="row"><button id="play">${playing ? 'Pause' : 'Play'}</button><button id="step">Step</button>${slider('tempo', 'Speed', 5, 100, tempo * 100)}</div>
    <div class="row">${slider('phase', 'Stride', 0, 100, cat.motion.phase * 100)}</div>
    <div class="row"><select id="bone" aria-label="Bone"><option value="">Choose a bone…</option>${bones.map(b => `<option ${b === bone ? 'selected' : ''}>${b}</option>`).join('')}</select><button id="reset">Reset</button></div>
    <div class="row">${slider('angle', 'Bend', -60, 60, ((cat.tweak[bone] ?? 0) * 180) / Math.PI)}</div>${gaits()}` }
  sync(); layout()
}
function sync() {
  const u = $<HTMLButtonElement>('#undo'), r = $<HTMLButtonElement>('#redo'); if (u) u.disabled = !coat.canUndo; if (r) r.disabled = !coat.canRedo
  if (mode === 'coat') syncCoat()
  $('#turn').classList.toggle('flat', flat); $('#dir').textContent = flat ? 'Coat map' : NAMES[cat.facing]
}
function setColour(c: string) { brush.colour = hex(c); const i = $<HTMLInputElement>('#colour'); if (i) i.value = c; document.querySelectorAll<HTMLElement>('.sw').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === c))) }
let hintTimer = 0
function hint(t: string) { const h = $('#hint'); clearTimeout(hintTimer); if (t) { h.innerHTML = `<span>${t}</span>`; hintTimer = window.setTimeout(() => h.classList.remove('on'), 6000) } h.classList.toggle('on', !!t) }
const note = (t: string) => { box.close(); hint(esc(t)) }

function setMode(m: Mode) {
  mode = m; document.body.dataset.mode = m; joy = null; input.stick = null; thumb(); document.querySelectorAll<HTMLElement>('[data-mode]').forEach(b => { if (b !== document.body) b.setAttribute('aria-current', String(b.dataset.mode === m)) })
  settle(); if (m === 'roam') enterWorld(); studio.visible = m !== 'roam'; if (world) world.container.visible = m === 'roam'; ring.visible = false
  if (m !== 'paint') { flat = false; map.visible = false; rig.visible = true }
  if (m !== 'inspect') { playing = true; tempo = 1; cat.tweak = {}; for (const k in show) show[k as keyof typeof show] = false }
  if (m === 'roam') { void hero.preload('stand'); hero.face(cat.facing, true); if (!camZoom) camZoom = Math.min(1.25, Math.max(0.75, Math.min(innerWidth, innerHeight) / 560)) }
  panel(); hint({ coat: 'Choose below. Drag the cat to turn it.', paint: 'Paint on the cat. Drag beside it to turn it.', roam: matchMedia('(pointer:coarse)').matches ? 'Put a finger on the grass and slide it to walk.' : 'Arrow keys or WASD to walk, T to trot, Shift to run, Space to sit.', inspect: '' }[m])
}

$('#bar nav').addEventListener('click', e => { const m = (e.target as HTMLElement).dataset.mode as Mode; if (m) setMode(m) })
const step = (d: number) => cat.face(COMPASS[(COMPASS.indexOf(cat.facing) + d + 8) % 8]); $('#left').onclick = () => { step(1); sync() }; $('#right').onclick = () => { step(-1); sync() }
$('#panel').addEventListener('click', e => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return; const d = b.dataset; settle()
  if (d.tool) { tool = d.tool as Tool; panel() } else if (d.slot) { slot = d.slot as Slot; panel() } else if (d.fur !== undefined) void wear(d.fur); else if (d.dye) dye(d.dye)
  else if (d.c) setColour(d.c)
  else if (d.muzzle) void change(shaped({ muzzle: d.muzzle as Muzzle })); else if (d.tail) void change(shaped({ tail: d.tail as Tail })); else if (d.age) void change(shaped({ age: d.age as Age, pupil: AGES[d.age as Age].pupil })); else if (d.part) { part = d.part as typeof part; panel() }
  else if (d.gait) { gait = d.gait as typeof gait; document.querySelectorAll<HTMLElement>('[data-gait]').forEach(q => q.setAttribute('aria-pressed', String(q === b))); if (mode === 'inspect' && gait === 'sit') show.ground = show.ground && true; if (flat) { flat = false; map.visible = false; rig.visible = true; panel() } layout() }
  else if (d.show) { const k = d.show as keyof typeof show; show[k] = !show[k]; b.setAttribute('aria-pressed', String(show[k])) }
  else if (b.id === 'undo') coat.undo(); else if (b.id === 'redo') coat.redo()
  else if (b.id === 'mirror') { brush.mirror = !brush.mirror; b.setAttribute('aria-pressed', String(brush.mirror)) }
  else if (b.id === 'flat') { flat = !flat; map.visible = flat; rig.visible = !flat; zoom = 1; pan = { x: 0, y: 0 }; panel(); if (flat) hint('The whole coat, unrolled. Reach the belly and inner legs here.') }
  else if (b.id === 'clear') void coat.replace(null, coat.look)
  else if (b.id === 'play') { playing = !playing; b.textContent = playing ? 'Pause' : 'Play' } else if (b.id === 'step') { playing = false; $('#play').textContent = 'Play'; tick(1 / 24) }
  else if (b.id === 'reset') { cat.tweak = {}; panel() }
})
$('#panel').addEventListener('input', e => { const t = e.target as HTMLInputElement, v = +t.value
  if (t.id === 'dye') { const c = t.value; dragging(() => dyed(c)) } else if (t.id === 'pupil') dragging(() => shaped({ pupil: v / 100 }))
  else if (t.id === 'size') brush.size = v; else if (t.id === 'soft') brush.hardness = 1 - v / 100; else if (t.id === 'opacity') brush.opacity = v / 100; else if (t.id === 'block') block = v; else if (t.id === 'colour') setColour(t.value)
  else if (t.id === 'tempo') tempo = v / 100; else if (t.id === 'phase') { playing = false; $('#play').textContent = 'Play'; cat.motion.phase = (v / 100) % 1; cat.refresh() } else if (t.id === 'bone') { bone = t.value; show.bones = true; panel() } else if (t.id === 'angle' && bone) cat.tweak = { ...cat.tweak, [bone]: (v * Math.PI) / 180 } })
$('#panel').addEventListener('change', e => { if (/^(dye|pupil)$/.test((e.target as HTMLElement).id)) settle() })
const setPace = (p: Pace) => { input.pace = input.pace === p ? 'walk' : p; for (const q of ['trot', 'run']) $('#' + q).setAttribute('aria-pressed', String(input.pace === q)) }
$('#trot').onclick = () => setPace('trot'); $('#run').onclick = () => setPace('run')
const toggleSit = () => { sitting = !sitting; $('#sit').setAttribute('aria-pressed', String(sitting)) }; $('#sit').onclick = toggleSit
addEventListener('keydown', e => { if (/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName) || box.open) return
  if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') { e.preventDefault(); settle(); if (!drawing) e.shiftKey ? coat.redo() : coat.undo() } else if (e.code === 'KeyT' && mode === 'roam' && !e.repeat) setPace('trot'); else if (e.code === 'Space' && mode === 'roam') { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); toggleSit() }
  else if (mode !== 'roam' && e.code === 'ArrowLeft') $('#left').click(); else if (mode !== 'roam' && e.code === 'ArrowRight') $('#right').click() })

const box = $<HTMLDialogElement>('#box')
box.addEventListener('click', e => { if (e.target === box) box.close() })
async function cats() {
  if (timer) void save(); let all: CharacterFile[] = []; try { all = await soon(listCats()) } catch { /* storage blocked */ }
  box.innerHTML = `<h2>Your cats</h2><label for="nm">Name</label><input type="text" id="nm" maxlength="40" value="${esc(catName)}"><h3>Files</h3><div class="grid"><button id="exp">Export cat</button><button id="imp">Import cat</button><button id="png">Save picture</button><button id="new">New cat</button></div><div id="bring" hidden><p>Choose a cat file, or paste a cat code.</p><button id="pickfile">Choose file</button><textarea id="paste" rows="2" aria-label="Cat code" placeholder="Paste cat code"></textarea><input type="file" id="file" accept=".json,application/json" hidden></div><h3>On this device</h3>${all.map(c => `<div class="cat"><button data-id="${esc(c.id)}" aria-current="${c.id === id}">${esc(c.name)}</button><button data-del="${esc(c.id)}" ${c.id === id ? 'disabled' : ''}>Delete</button></div>`).join('') || '<p>None saved yet.</p>'}<p>Browsers can clear saved cats. Export the ones you care about.</p><button id="shut">Done</button>`
  const nm = $<HTMLInputElement>('#nm'); nm.onchange = () => { catName = nm.value.trim() || 'Unnamed cat'; $('#name').textContent = catName; void save() }
  $('#exp').onclick = async () => { const f = await pack(id, catName, coat); await give(fileName() + '.cat.json', new Blob([JSON.stringify(f)], { type: 'application/json' })) }
  $('#png').onclick = async () => { const was = overlay.visible; overlay.visible = false; const c = app.renderer.extract.canvas({ target: cat.container, resolution: 1.5 }) as HTMLCanvasElement; overlay.visible = was; c.toBlob(b => b && give(fileName() + '.png', b)) }
  const bring = async (t: string) => { try { await load(JSON.parse(t), true); box.close(); hint(`${esc(catName)} has arrived.`) } catch (x) { note(x instanceof SyntaxError ? 'That is not an Undergrowth cat.' : (x as Error).message) } }
  $('#imp').onclick = () => { $('#bring').hidden = !$('#bring').hidden }; $('#pickfile').onclick = () => $('#file').click(); $('#paste').oninput = e => { const t = (e.target as HTMLTextAreaElement).value.trim(); if (t.endsWith('}')) void bring(t) }
  $<HTMLInputElement>('#file').onchange = async e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) await bring(await f.text()) }
  $('#new').onclick = async () => { await save(); id = newId(); catName = 'Unnamed cat'; $('#name').textContent = catName; await coat.replace(null, plain(hex('#fdfaf3')), false); coat.clearHistory(); await save(); sync(); box.close() }
  box.querySelectorAll<HTMLElement>('[data-id]').forEach(b => (b.onclick = async () => { const c = all.find(q => q.id === b.dataset.id); if (c && c.id !== id) try { await load(c) } catch (x) { return note((x as Error).message) } box.close() }))
  box.querySelectorAll<HTMLElement>('[data-del]').forEach(b => (b.onclick = async () => { if (b.textContent !== 'Sure?') { b.textContent = 'Sure?'; return } await deleteCat(b.dataset.del!); void cats() }))
  $('#shut').onclick = () => box.close(); box.onclose = null; if (!box.open) box.showModal()
}
$('#cats').onclick = cats

// ------------------------------------------------------------------ loop
const speedOf = { still: 0, walk: WALK, trot: TROT, run: RUN, sit: 0 }
function tick(dt: number) { cat.uvView = show.uv; cat.wireView = show.mesh; cat.update(dt, speedOf[gait], gait === 'sit') }
let heading: Compass = 'S', shown = '', grown = ''
app.ticker.maxFPS = 60
app.ticker.add(t => {
  const dt = Math.min(0.05, t.deltaMS / 1000); cat.body = hero.body = coat.look.body; if (grown !== cat.body.age) { grown = cat.body.age; layout() }
  if (mode === 'roam') {
    const size = AGES[hero.body.age].size; hero.container.scale.set(K * size); heroShade.width = 560 * K * size; heroShade.height = 200 * K * size
    const i = input.read(), sq = world.squash, moving = !!(i.x || i.y)
    if (moving) { if (sitting) toggleSit(); const a = (Math.atan2(i.y / sq, i.x) * 180) / Math.PI, cur = COMPASS.indexOf(heading) * 45, diff = ((a - cur + 540) % 360) - 180; if (Math.abs(diff) > 30) heading = COMPASS[((Math.round(a / 45) % 8) + 8) % 8]; hero.face(heading) }
    hero.update(dt, moving ? speedOf[i.pace] : 0, sitting)
    const h = (COMPASS.indexOf(hero.dir) * Math.PI) / 4, v = hero.motion.speed * dt * size; [at.x, at.y] = world.settle(at.x + Math.cos(h) * v, at.y + Math.sin(h) * v, 22)
    hero.container.position.set(at.x * world.px, at.y * world.px * sq); hero.container.zIndex = hero.container.y + 8; heroShade.position.set(hero.container.x, hero.container.y - 4); heroShade.zIndex = hero.container.y - 14
    world.reveal(hero.container.x, hero.container.y)
    const c = world.container; c.scale.set(camZoom); c.position.set(innerWidth / 2 - hero.container.x * camZoom, innerHeight / 2 - (hero.container.y - 50 * size) * camZoom)
  } else if (!flat) {
    if (!drawing) { if (playing) tick(dt * tempo); else { cat.uvView = show.uv; cat.wireView = show.mesh; if (cat.dir !== cat.facing) cat.face(cat.facing, true); cat.refresh() } } // the pose holds still under the brush
    overlay.visible = mode === 'inspect'; if (overlay.visible) drawOverlay(overlay, cat, show, rig.scale.x, bone)
    const p = $<HTMLInputElement>('#phase'); if (p && playing) p.value = String(cat.motion.phase * 100)
    if (shown !== cat.facing) { shown = cat.facing; sync() }
  }
  coat.flush(app.renderer)
})

// ------------------------------------------------------------------ start
await Promise.all([lib.view('adult', 'normal', 'stand', 'SE'), Promise.race([document.fonts.ready, new Promise(ok => setTimeout(ok, 1500))])])
let back: CharacterFile | undefined
try { const all = await soon(listCats()); let lastId: string | null = null; try { lastId = localStorage.getItem('undergrowth-last') } catch { /* private mode */ } const fits = all.filter(usable); back = fits.find(c => c.id === lastId) ?? fits[0] } catch { /* storage blocked */ }
try { if (!back) throw 0; const c = await unpack(back); id = c.id; catName = c.name; await coat.replace(c.paint, c.look, false); status('Saved on this device') } catch { await coat.replace(null, starter(), false); status('Not saved yet') }
cat.body = hero.body = coat.look.body
$('#name').textContent = catName; ready = true; $('#oops').remove(); setMode('coat'); void cat.preload('stand')
;(window as any).__lab = { app, cat, hero, coat, painter, at, SK, layout, rig } // used by tools/verify.ts
