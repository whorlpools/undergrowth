import { Buffer, BufferUsage, CanvasSource, Container, Geometry, GlProgram, Mesh, Shader, UniformGroup, type TextureSource } from 'pixi.js'
import { advance, blinking, legSize, newMotion, solve, type MotionState, type Tweak } from './motion'
import { drawEye, newBody, TAILS, type Body } from './body'
import { COMPASS, MIRROR, type Compass, type RigLibrary, type View } from './rig'

const vertex = `
in vec2 aPosition; in vec2 aArt; in vec2 aCoat;
out vec2 vArt; out vec2 vCoat;
uniform mat3 uProjectionMatrix; uniform mat3 uWorldTransformMatrix; uniform mat3 uTransformMatrix;
uniform float uMirror;
void main() {
  gl_Position = vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vArt = aArt; vCoat = vec2(aCoat.x, mix(aCoat.y, 1.0 - aCoat.y, aCoat.x > 1.5 ? 0.0 : uMirror));
}`
const fragment = `
precision highp float;
in vec2 vArt; in vec2 vCoat; out vec4 finalColor;
uniform sampler2D uShape; uniform sampler2D uInk; uniform sampler2D uCoat; uniform sampler2D uEye;
uniform float uMode;
void main() {
  vec4 s = texture(uShape, vArt), k = texture(uInk, vArt);
  vec3 c = mix(texture(uCoat, vCoat).rgb, texture(uEye, clamp(vCoat - vec2(2.0, 0.0), 0.0, 1.0)).rgb, step(1.5, vCoat.x)); // coordinates past 1.5 mean the eye picture
  if (uMode > 0.5) { vec2 g = floor(vCoat * 64.0); float q = mod(g.x + g.y, 2.0); c = mix(vec3(vCoat, 0.35), vec3(1.0), q * 0.45); }
  vec4 o = vec4(c * s.rgb, s.a) * step(-0.0001, vCoat.x); // below 0 means a piece that carries only ink
  finalColor = k + o * (1.0 - k.a);
}`

const wireFragment = `
precision highp float; in vec2 vArt; in vec2 vCoat; out vec4 finalColor;
void main() { finalColor = vec4(0.05, 0.14, 0.2, 1.0) * 0.6; }`

interface Built { lid?: { at: number; open: Float32Array; shut: Float32Array }; view: View; wire?: Mesh<Geometry, Shader>; mesh: Mesh<Geometry, Shader>; pos: Float32Array; buffer: Buffer; rest: Float32Array; bi: Uint8Array; bw: Float32Array; coat: Float32Array; fade: Float32Array; paintTris: Uint32Array; allTris: Uint32Array; ranges: { name: string; a: number; b: number }[]; uniforms: UniformGroup }

/** The current pose as flat triangles, in the cat's own drawing coordinates. This is all the painter needs. */
export interface Posed { pos: Float32Array; coat: Float32Array; fade: Float32Array; tris: Uint32Array; mirror: boolean }

/** Draws one cat. Knows nothing about the world, input or the interface. */
export class Cat {
  readonly container = new Container()
  motion: MotionState = newMotion()
  dir: Compass = 'SE'
  private want: Compass = 'SE'
  private turn = 0
  private built = new Map<string, Built>()
  private current: Built | null = null
  private wanted = ''
  tweak: Tweak = {}
  private looks: Body = newBody()
  private eyes = Object.assign(document.createElement('canvas'), { width: 256, height: 256 })
  private eyeSource: CanvasSource
  joints: { x: number; y: number; parent: number; name: string }[] = []
  grounded: Record<string, boolean> = {}
  uvView = false
  /** Holds the eyes this far shut, 0 to 1, instead of blinking. */
  shut: number | null = null
  wireView = false

  constructor(readonly lib: RigLibrary, private coat: TextureSource) { this.eyeSource = new CanvasSource({ resource: this.eyes, autoGenerateMipmaps: true, scaleMode: 'linear', mipmapFilter: 'linear' }); void this.drawEyes() }

  get body() { return this.looks }
  set body(b: Body) { const was = this.looks; if (b === was) return; this.looks = b; if (b.pupil !== was.pupil || b.eyes.join() !== was.eyes.join()) void this.drawEyes() }
  private async drawEyes() { const px = await this.lib.eye(); drawEye(this.eyes.getContext('2d')!, px, this.looks.eyes, this.looks.pupil); this.eyeSource.update() }
  /** The skeleton in use, for the current face and pose. */
  get bones() { return this.lib.skeleton.poses[`${this.looks.age}-${this.motion.pose}`].bones }

  face(d: Compass, instant = false) { this.want = d; if (instant) this.dir = d }
  get facing() { return this.want }
  get mirrored() { return !!MIRROR[this.dir] }

  preload(pose = 'stand') { return Promise.all(Object.keys(this.lib.skeleton.dirs).map(d => this.build(this.looks.age, this.looks.muzzle, pose, d))) }

  private async build(age: string, muzzle: string, pose: string, dir: string) {
    const id = `${age}-${muzzle}-${pose}-${dir}`, had = this.built.get(id); if (had) return had
    const view = await this.lib.view(age, muzzle, pose, dir), again = this.built.get(id); if (again) return again
    const parts = view.rig.parts, n = parts.reduce((a, p) => a + p.x.length, 0), C = this.lib.skeleton.coat, A = this.lib.skeleton
    const pos = new Float32Array(n * 2), rest = new Float32Array(n * 3), art = new Float32Array(n * 2), coat = new Float32Array(n * 2), uv = new Float32Array(n * 2), fade = new Float32Array(n), bi = new Uint8Array(n * 4), bw = new Float32Array(n * 4)
    let lid: Built['lid']; const paint: number[] = [], all: number[] = [], ranges: Built['ranges'] = []; let o = 0
    for (const p of parts) {
      const [rx, ry, sx, sy] = view.sheet.parts[p.name]
      for (let i = 0; i < p.x.length; i++) { const k = o + i
        rest.set([(p.x[i] - A.origin[0]) / A.scale, (p.y[i] - A.origin[1]) / A.scale, p.d[i] / A.scale], k * 3)
        art.set([(p.x[i] - rx + sx) / view.sheet.w, (p.y[i] - ry + sy) / view.sheet.h], k * 2)
        coat.set([p.u[i], p.v[i]], k * 2); uv.set([p.u[i] / C, p.v[i] / C], k * 2); fade[k] = p.f[i]
        for (let q = 0; q < p.w[i].length / 2; q++) { bi[k * 4 + q] = p.w[i][q * 2]; bw[k * 4 + q] = p.w[i][q * 2 + 1] } }
      for (const t of p.skirt) all.push(t + o); for (const t of p.tris) all.push(t + o)
      if (p.u[0] >= 0 && p.name !== 'eyes') for (const t of p.tris) paint.push(t + o)
      if (p.open) { const q = p.open; lid = { at: o * 3, open: Float32Array.from({ length: q.x.length * 3 }, (_, k) => { const i = Math.floor(k / 3); return (k % 3 === 0 ? q.x[i] - A.origin[0] : k % 3 === 1 ? q.y[i] - A.origin[1] : q.d[i]) / A.scale }), shut: rest.slice(o * 3, (o + p.x.length) * 3) } }
      ranges.push({ name: p.name, a: o, b: o + p.x.length }); o += p.x.length
    }
    const buffer = new Buffer({ data: pos, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST, shrinkToFit: false })
    const geometry = new Geometry({ attributes: { aPosition: { buffer, format: 'float32x2' }, aArt: { buffer: art, format: 'float32x2' }, aCoat: { buffer: uv, format: 'float32x2' } }, indexBuffer: new Uint32Array(all) })
    const uniforms = new UniformGroup({ uMirror: { value: 0, type: 'f32' }, uMode: { value: 0, type: 'f32' } })
    const shader = new Shader({ glProgram: GlProgram.from({ vertex, fragment, name: 'cat' }), resources: { uShape: view.shape.source, uInk: view.ink.source, uCoat: this.coat, uEye: this.eyeSource, own: uniforms } })
    const mesh = new Mesh({ geometry, shader }); mesh.visible = false; mesh.cullable = false
    this.container.addChild(mesh)
    const b: Built = { lid, view, mesh, pos, buffer, rest, bi, bw, coat, fade, paintTris: new Uint32Array(paint), allTris: new Uint32Array(all), ranges, uniforms }
    this.built.set(id, b); return b
  }

  /** speed in cat units per second */
  update(dt: number, speed: number, sit: boolean) {
    advance(this.motion, dt, speed, sit, legSize(this.bones))
    if (this.dir !== this.want) { this.turn += dt; if (this.turn > 0.07) { this.turn = 0; const a = COMPASS.indexOf(this.dir), b = COMPASS.indexOf(this.want), d = ((b - a + 12) % 8) - 4; this.dir = COMPASS[(a + (d < 0 ? 7 : 1)) % 8] } } else this.turn = 0.07
    this.refresh()
  }

  refresh() {
    const dir = MIRROR[this.dir] ?? this.dir, { age, muzzle } = this.looks, id = `${age}-${muzzle}-${this.motion.pose}-${dir}`
    this.wanted = id
    const b = this.built.get(id)
    if (b) this.show(b); else void this.build(age, muzzle, this.motion.pose, dir).then(x => { if (this.wanted === id) { this.show(x); this.skin(x) } })
    if (this.current) this.skin(this.current)
  }
  private show(b: Built) { if (this.current !== b) { if (this.current) { this.current.mesh.visible = false; if (this.current.wire) this.current.wire.visible = false } b.mesh.visible = true; this.current = b } }

  private skin(b: Built) {
    const S = this.lib.skeleton, bones = S.poses[`${b.view.rig.face}-${b.view.rig.pose}`].bones, a = (S.dirs[b.view.rig.dir] * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), cp = Math.cos(S.pitch), sp = Math.sin(S.pitch)
    const mirror = this.mirrored, m = { ...this.motion, pose: b.view.rig.pose as 'stand' | 'sit' }, { mats, joints, grounded } = solve(bones, m, mirror, this.tweak, TAILS[this.looks.tail]), K = S.scale
    // Collapse (view -> cat -> posed -> view) into one 2x4 matrix per bone, so skinning is a plain weighted sum.
    const A = mats.map(q => { const rx = [ca * q[0] + sa * q[4], ca * q[1] + sa * q[5], ca * q[2] + sa * q[6], ca * q[3] + sa * q[7]], gy = [sa * q[0] - ca * q[4], sa * q[1] - ca * q[5], sa * q[2] - ca * q[6], sa * q[3] - ca * q[7]]
      const ry = [0, 1, 2, 3].map(i => gy[i] * sp - q[8 + i] * cp)
      const back = (r: number[]) => [r[0] * ca + r[1] * sa, (r[0] * sa - r[1] * ca) * sp - r[2] * cp, (r[0] * sa - r[1] * ca) * cp + r[2] * sp, r[3]]
      return [...back(rx), ...back(ry)] })
    const { pos, rest, bi, bw } = b, lid = b.lid, shut = this.shut ?? blinking(this.motion.time)
    if (lid && shut) for (let i = 0; i < lid.open.length; i++) rest[lid.at + i] = lid.open[i] + (lid.shut[i] - lid.open[i]) * shut // the lids slide down over the eye
    for (let i = 0, n = pos.length / 2; i < n; i++) { const x = rest[i * 3], y = rest[i * 3 + 1], d = rest[i * 3 + 2]; let X = 0, Y = 0
      for (let k = 0; k < 4; k++) { const w = bw[i * 4 + k]; if (!w) break; const M = A[bi[i * 4 + k]]; X += w * (M[0] * x + M[1] * y + M[2] * d + M[3]); Y += w * (M[4] * x + M[5] * y + M[6] * d + M[7]) }
      pos[i * 2] = X * K; pos[i * 2 + 1] = Y * K }
    for (const r of b.ranges) if (r.name === 'lash' ? shut > 0.35 : r.name === 'blink' && !shut) pos.fill(0, r.a * 2, r.b * 2)
    b.buffer.update()
    b.mesh.scale.x = mirror ? -1 : 1
    b.uniforms.uniforms.uMirror = mirror ? 1 : 0; b.uniforms.uniforms.uMode = this.uvView ? 1 : 0
    if (this.wireView && !b.wire) { // same vertices, drawn as lines
      const l: number[] = []; for (let t = 0; t < b.paintTris.length; t += 3) { const [i, j, k] = [b.paintTris[t], b.paintTris[t + 1], b.paintTris[t + 2]]; l.push(i, j, j, k) }
      const at = b.mesh.geometry.attributes, geometry = new Geometry({ attributes: { aPosition: { buffer: b.buffer, format: 'float32x2' }, aArt: { buffer: at.aArt.buffer, format: 'float32x2' }, aCoat: { buffer: at.aCoat.buffer, format: 'float32x2' } }, indexBuffer: new Uint32Array(l), topology: 'line-list' })
      b.wire = new Mesh({ geometry, shader: new Shader({ glProgram: GlProgram.from({ vertex, fragment: wireFragment, name: 'cat-wire' }), resources: { own: b.uniforms } }) }); this.container.addChild(b.wire)
    }
    if (b.wire) { b.wire.visible = this.wireView; b.wire.scale.x = b.mesh.scale.x }
    this.joints = joints.map((p, i) => { const gx = p[0] * ca + p[1] * sa, g = p[0] * sa - p[1] * ca; return { x: gx * K * (mirror ? -1 : 1), y: (g * sp - p[2] * cp) * K, parent: bones[i].parent ? bones.findIndex(q => q.name === bones[i].parent) : -1, name: bones[i].name } })
    this.grounded = grounded
  }

  posed(): Posed | null { const b = this.current; return b && { pos: b.pos, coat: b.coat, fade: b.fade, tris: b.paintTris, mirror: this.mirrored } }
  destroy() { this.container.destroy({ children: true }) }
}
