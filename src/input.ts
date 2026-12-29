/** Local input only. Produces an intent; knows nothing about cats or the world. */
export class Input {
  private keys = new Set<string>()
  stick: { x: number; y: number } | null = null
  runToggle = false
  constructor() {
    addEventListener('keydown', e => { if (/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) return; this.keys.add(e.code); if (/^Arrow/.test(e.code)) e.preventDefault() })
    addEventListener('keyup', e => this.keys.delete(e.code)); addEventListener('blur', () => this.keys.clear())
  }
  read(): { x: number; y: number; run: boolean } {
    const k = (...c: string[]) => (c.some(q => this.keys.has(q)) ? 1 : 0)
    const x = k('ArrowRight', 'KeyD') - k('ArrowLeft', 'KeyA'), y = k('ArrowDown', 'KeyS') - k('ArrowUp', 'KeyW')
    if (x || y) return { x, y, run: this.runToggle !== !!k('ShiftLeft', 'ShiftRight') }
    return this.stick ? { ...this.stick, run: this.runToggle } : { x: 0, y: 0, run: false }
  }
}
