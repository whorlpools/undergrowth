import { Texture } from 'pixi.js'
// Stand-in scenery, painted in code. Replace by loading images: World only ever sees textures.
type C = CanvasRenderingContext2D
export const rng = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647
const make = (w: number, h: number, f: (c: C) => void) => { const e = document.createElement('canvas'); e.width = w; e.height = h; f(e.getContext('2d')!); return Texture.from({ resource: e, autoGenerateMipmaps: true, mipmapFilter: 'linear' } as any) }
const INK = '#2c3327'
function blade(c: C, x: number, y: number, h: number, lean: number, w: number, col: string) { c.fillStyle = col; c.beginPath(); c.moveTo(x - w / 2, y); c.quadraticCurveTo(x - w / 3 + lean * 0.3, y - h * 0.6, x + lean, y - h); c.quadraticCurveTo(x + w / 2 + lean * 0.4, y - h * 0.5, x + w / 2, y); c.fill() }

export const grass = () => make(512, 512, c => {
  const r = rng(5), wrap = (x: number, y: number, f: (x: number, y: number) => void) => { for (const dx of [-512, 0, 512]) for (const dy of [-512, 0, 512]) f(x + dx, y + dy) }
  c.fillStyle = '#87a05a'; c.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 60; i++) { const R = 40 + r() * 70, col = ['142,168,92', '122,150,80', '152,172,100', '112,142,78'][i % 4]; wrap(r() * 512, r() * 512, (x, y) => { const g = c.createRadialGradient(x, y, 0, x, y, R); g.addColorStop(0, `rgba(${col},.55)`); g.addColorStop(1, `rgba(${col},0)`); c.fillStyle = g; c.beginPath(); c.ellipse(x, y, R, R * 0.55, 0, 0, 7); c.fill() }) }
  for (let i = 0; i < 620; i++) { const h = 6 + r() * 9, l = (r() - 0.5) * 9, col = ['#76934f', '#9ab568', '#6b8849', '#a7bd74'][Math.floor(r() * 4)]; wrap(r() * 512, r() * 512, (x, y) => blade(c, x, y, h, l, 2.4, col)) }
})
export const tuft = (s: number) => make(90, 70, c => { const r = rng(s * 91 + 3); for (let k = 0; k < 2; k++) for (let i = 0; i < 15; i++) blade(c, 45 + (r() - 0.5) * 38, 64 + r() * 4, 24 + r() * 32, (r() - 0.5) * 34, 5, k ? ['#8fb05b', '#7b9d4f', '#a5c26c'][i % 3] : '#55713e') })
export const flower = (col: string) => make(60, 80, c => { const r = rng(col.charCodeAt(2) + 7); for (let i = 0; i < 5; i++) blade(c, 30 + (r() - 0.5) * 14, 76, 20 + r() * 18, (r() - 0.5) * 24, 4, '#66854a')
  for (const [x, y] of [[20, 30], [38, 18], [44, 40]]) { c.strokeStyle = '#5d7a43'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(30, 76); c.quadraticCurveTo(28, 50, x, y); c.stroke(); for (let k = 0; k < 5; k++) { const a = k * 1.257; c.fillStyle = col; c.beginPath(); c.ellipse(x + Math.cos(a) * 5, y + Math.sin(a) * 4, 4.6, 3.8, a, 0, 7); c.fill() } c.fillStyle = '#f0d27a'; c.beginPath(); c.arc(x, y, 3, 0, 7); c.fill() } })
export const fern = () => make(240, 170, c => { for (const [i, tx, ty] of [[0, 14, 112], [1, 226, 112], [2, 38, 56], [3, 202, 56], [4, 84, 18], [5, 156, 18], [6, 120, 34]]) {
  const x0 = 120, y0 = 164, cx = 120 + (tx - 120) * 0.45, cy = ty - 34, P = (t: number) => [(1 - t) ** 2 * x0 + 2 * t * (1 - t) * cx + t * t * tx, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * cy + t * t * ty]
  const front = i > 3; for (let k = 2; k < 19; k++) { const t = k / 19, [x, y] = P(t), [u, v] = P(t + 0.02), a = Math.atan2(v - y, u - x), l = 21 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.16)) + 3; for (const q of [1.05, -1.05]) { c.fillStyle = front ? (q > 0 ? '#86ad58' : '#78a04f') : q > 0 ? '#5f8547' : '#6a914b'; c.beginPath(); c.ellipse(x + Math.cos(a + q) * l * 0.5, y + Math.sin(a + q) * l * 0.5, l * 0.52, 3.1, a + q, 0, 7); c.fill() } }
  c.strokeStyle = front ? '#5b7c40' : '#4a6a3a'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(cx, cy, tx, ty); c.stroke() } })
function clump(c: C, r: () => number, x: number, y: number, R: number) { // a leafy mass: ink edge, shadow, mid, light
  const lobes = Array.from({ length: 11 }, (_, i) => { const a = (i / 11) * 6.283; return [x + Math.cos(a) * R * 0.72, y + Math.sin(a) * R * 0.55, R * (0.34 + r() * 0.12)] }); lobes.push([x, y, R * 0.75])
  const layer = (col: string, g: number, dx: number, dy: number, k = 1) => { c.fillStyle = col; for (const [a, b, q] of lobes) { c.beginPath(); c.arc(x + (a - x) * k + dx, y + (b - y) * k + dy, Math.max(1, q * k + g), 0, 7); c.fill() } }
  layer(INK, 3.5, 0, 0); layer('#486a43', 0, 0, 0); layer('#5f8649', 0, -R * 0.04, -R * 0.13, 0.86); layer('#7ba354', 0, -R * 0.09, -R * 0.27, 0.6)
  for (let i = 0; i < R * 1.1; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * R * 0.95, X = x + Math.cos(a) * d, Y = y + Math.sin(a) * d * 0.8, up = (y - Y) / R; c.fillStyle = up > 0.25 ? '#98bd66' : up > -0.2 ? '#719850' : '#3d5b3b'; c.beginPath(); c.ellipse(X, Y, 5.5, 2.8, r() * 3, 0, 7); c.fill() }
}
export const tree = (s: number) => make(420, 520, c => { const r = rng(s * 77 + 1)
  c.beginPath(); c.moveTo(150, 512); c.quadraticCurveTo(188, 480, 186, 330); c.lineTo(236, 330); c.quadraticCurveTo(236, 480, 272, 512); c.quadraticCurveTo(240, 500, 214, 516); c.quadraticCurveTo(190, 500, 150, 512); c.fillStyle = '#7d6049'; c.fill(); c.lineWidth = 5; c.strokeStyle = INK; c.lineJoin = 'round'; c.stroke()
  c.save(); c.clip(); c.fillStyle = '#5a4439'; c.fillRect(222, 320, 60, 200); c.fillStyle = 'rgba(40,34,30,.45)'; c.fillRect(140, 320, 140, 44); c.strokeStyle = '#4d3a32'; c.lineWidth = 2.5; for (let i = 0; i < 12; i++) { const x = 184 + r() * 54, y = 350 + r() * 110; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + 4, y + 16, x - 1, y + 34); c.stroke() } c.restore()
  for (const [x, y, R] of [[118, 252, 86], [304, 246, 88], [210, 270, 92], [140, 150, 86], [282, 146, 88], [210, 106, 92]]) clump(c, r, x + (r() - 0.5) * 16, y + (r() - 0.5) * 12, R) })
export const bush = (s: number) => make(240, 170, c => { const r = rng(s * 53 + 9); for (const [x, y, R] of [[72, 104, 54], [168, 106, 54], [120, 84, 66]]) clump(c, r, x, y, R) })
export const stone = () => make(130, 90, c => { c.beginPath(); c.moveTo(12, 78); c.quadraticCurveTo(8, 38, 44, 20); c.quadraticCurveTo(84, 4, 108, 38); c.quadraticCurveTo(126, 66, 114, 80); c.quadraticCurveTo(60, 90, 12, 78); c.fillStyle = '#8f8f86'; c.fill(); c.strokeStyle = INK; c.lineWidth = 4; c.stroke(); c.clip(); c.fillStyle = '#b1b1a3'; c.beginPath(); c.ellipse(54, 26, 48, 24, -0.2, 0, 7); c.fill(); c.fillStyle = '#7d9a55'; c.beginPath(); c.ellipse(28, 34, 24, 13, -0.6, 0, 7); c.fill() })
export const shadow = () => make(256, 128, c => { c.scale(1, 0.5); const g = c.createRadialGradient(128, 128, 0, 128, 128, 126); g.addColorStop(0, 'rgba(34,44,34,.62)'); g.addColorStop(0.55, 'rgba(34,44,34,.4)'); g.addColorStop(1, 'rgba(34,44,34,0)'); c.fillStyle = g; c.fillRect(0, 0, 256, 256) })
