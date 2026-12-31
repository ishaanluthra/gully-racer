/** All sounds are generated, so there are no audio files to load or license. */
export class Sound {
  private ctx?: AudioContext
  private out?: GainNode
  private engine?: { osc: OscillatorNode; sub: OscillatorNode; gain: GainNode }
  muted = localStorage.getItem('gully:muted') === '1'

  start() {
    if (this.ctx) { void this.ctx.resume(); return }
    const c = (this.ctx = new AudioContext())
    this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.5; this.out.connect(c.destination)
    const gain = c.createGain(), low = c.createBiquadFilter()
    gain.gain.value = 0; low.type = 'lowpass'; low.frequency.value = 520
    const osc = c.createOscillator(), sub = c.createOscillator()
    osc.type = 'sawtooth'; sub.type = 'square'
    osc.connect(low); sub.connect(low); low.connect(gain); gain.connect(this.out)
    osc.start(); sub.start()
    this.engine = { osc, sub, gain }
  }

  toggle() {
    this.muted = !this.muted
    localStorage.setItem('gully:muted', this.muted ? '1' : '0')
    if (this.out) this.out.gain.value = this.muted ? 0 : 0.5
  }

  drive(speed: number, gas: number, on: boolean) {
    if (!this.ctx || !this.engine) return
    const t = this.ctx.currentTime, f = 34 + Math.abs(speed) * 3.4 + gas * 6
    this.engine.osc.frequency.setTargetAtTime(f, t, 0.06)
    this.engine.sub.frequency.setTargetAtTime(f / 2, t, 0.06)
    this.engine.gain.gain.setTargetAtTime(on ? 0.1 + gas * 0.07 : 0, t, 0.08)
  }

  private note(type: OscillatorType, from: number, to: number, len: number, vol: number, delay = 0) {
    if (!this.ctx || !this.out) return
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain()
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len)
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.setValueAtTime(vol, t + len * 0.7); g.gain.linearRampToValueAtTime(0.0001, t + len)
    o.connect(g).connect(this.out); o.start(t); o.stop(t + len + 0.02)
  }
  horn() { for (const d of [0, 0.17]) { this.note('square', 440, 430, 0.13, 0.13, d); this.note('square', 554, 545, 0.13, 0.1, d) } }
  moo() { this.note('sawtooth', 165, 105, 0.9, 0.22) }
  bump(force: number) { this.note('triangle', 120, 45, 0.16, Math.min(0.5, force / 16)) }
  beep(high = false) { this.note('square', high ? 880 : 440, high ? 880 : 440, high ? 0.45 : 0.14, 0.14) }
  win() { [523, 659, 784, 1047].forEach((f, i) => this.note('square', f, f, 0.16, 0.13, i * 0.13)) }
}
