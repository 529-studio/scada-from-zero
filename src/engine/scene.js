// ─── Isometric scene renderer ────────────────────────────────────────────────
// Renders a scene spec (entities + links) as SVG. Entities carry state
// (heat, dead, level...) that the renderer visualizes each frame.

const NS = 'http://www.w3.org/2000/svg'
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

// escape user-facing strings interpolated into innerHTML (DoD: no XSS)
export const esc = s => String(s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function svgEl(tag, attrs = {}, parent) {
  const el = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  if (parent) parent.appendChild(el)
  return el
}

// isometric projection: grid (x, y) → screen
export function iso(x, y, z = 0) {
  return {
    x: (x - y) * 46,
    y: (x + y) * 26 - z * 30,
  }
}

export class Scene {
  constructor(container) {
    this.root = svgEl('svg', { viewBox: '-460 -330 920 660', class: 'scene' }, container)
    this.linksLayer = svgEl('g', { class: 'links' }, this.root)
    this.flowsLayer = svgEl('g', { class: 'flows' }, this.root)
    this.entityLayer = svgEl('g', { class: 'entities' }, this.root)
    this.entities = new Map()   // id → {el, spec, state}
    this.links = new Map()
    this.flows = []             // active packets
  }

  // spec: {id, type: 'tank'|'pump'|'valve'|'plc'|'hmi'|'pipe'|'wire'|'sensor', gx, gy, ...}
  sync(specs, links = []) {
    const seen = new Set()
    for (const s of specs) {
      seen.add(s.id)
      let e = this.entities.get(s.id)
      if (!e) { e = this.mount(s); this.entities.set(s.id, e) }
      e.spec = s
    }
    for (const [id, e] of this.entities) if (!seen.has(id)) { e.el.remove(); this.entities.delete(id) }

    const seenL = new Set()
    for (const l of links) {
      const key = `${l.from}->${l.to}`
      seenL.add(key)
      if (!this.links.has(key)) this.links.set(key, this.mountLink(l))
      this.links.get(key).spec = l
    }
    for (const [key, l] of this.links) if (!seenL.has(key)) { l.el.remove(); this.links.delete(key) }
  }

  pos(id) {
    const e = this.entities.get(id)
    return e ? e.center : { x: 0, y: 0 }
  }

  mountLink(l) {
    const el = svgEl('path', { class: `link ${l.kind || 'pipe'}` }, this.linksLayer)
    return { el, spec: l }
  }

  updateLinks() {
    for (const [, l] of this.links) {
      const a = this.pos(l.spec.from), b = this.pos(l.spec.to)
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - 26
      l.el.setAttribute('d', `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`)
      l.el.setAttribute('class', `link ${l.spec.kind || 'pipe'}${l.spec.active ? ' active' : ''}`)
    }
  }

  mount(s) {
    const g = svgEl('g', { class: `ent ent-${s.type}` }, this.entityLayer)
    const center = iso(s.gx ?? 0, s.gy ?? 0)
    g.setAttribute('transform', `translate(${center.x},${center.y})`)
    const body = svgEl('g', { class: 'ent-body' }, g)
    DRAW[s.type]?.(body, s)
    const label = svgEl('text', { class: 'ent-label', y: 64 }, g)
    label.textContent = s.label || s.type
    return { el: g, spec: s, center, body }
  }

  // one animation frame; dt in seconds
  frame(dt, world) {
    for (const [id, e] of this.entities) {
      const st = world?.get(id) ?? e.spec
      // state classes
      e.el.classList.toggle('is-hot', (st.heat ?? 0) > 0.55)
      e.el.classList.toggle('is-dead', !!st.dead)
      e.el.classList.toggle('is-running', !!st.running)
      // tank fill: rises from the bottom (y=17) as level grows
      if (e.spec.type === 'tank' && st.level != null) {
        const fill = e.body.querySelector('.tank-fill')
        if (fill) {
          const h = 62 * clamp(st.level, 0, 1)
          fill.setAttribute('height', String(h))
          fill.setAttribute('y', String(17 - h))
        }
      }
      // pump rotor
      if (e.spec.type === 'pump') {
        const rotor = e.body.querySelector('.rotor')
        if (rotor) {
          const spin = st.running ? (rotor._a = (rotor._a || 0) + dt * 420) : (rotor._a || 0)
          rotor.setAttribute('transform', `rotate(${spin})`)
        }
      }
      // conveyor: render bottles from live sim state
      if (e.spec.type === 'conveyor' && st.bottles) {
        let bl = e.body.querySelector('.bottles')
        if (!bl) bl = svgEl('g', { class: 'bottles' }, e.body)
        bl.innerHTML = ''
        for (const b of st.bottles) {
          const bx = -58 + b.x * 116
          const g = svgEl('g', { transform: `translate(${bx},-12)` }, bl)
          svgEl('rect', { x: -5, y: -14, width: 10, height: 14, rx: 2, class: 'band bottle-body' }, g)
          if (b.filled) svgEl('rect', { x: -4, y: -8, width: 8, height: 7, class: 'bottle-liquid' }, g)
          if (b.capped) svgEl('rect', { x: -3, y: -17, width: 6, height: 3, class: 'band' }, g)
        }
      }
    }
    this.updateLinks()
    this.updateFlows(dt)
  }

  updateFlows(dt) {
    // spawn packets on active links
    for (const [key, l] of this.links) {
      if (!l.spec.active) continue
      l._t = (l._t ?? Math.random()) + dt * (l.spec.rate ?? 1)
      while (l._t >= 1) {
        l._t -= 1
        const p = svgEl('circle', { r: l.spec.kind === 'wire' ? 3.4 : 5, class: `packet pk-${l.spec.packet || 'flow'}` }, this.flowsLayer)
        this.flows.push({ el: p, path: l.el, t: 0, speed: l.spec.speed ?? 0.9 })
      }
    }
    // advance packets
    this.flows = this.flows.filter(p => {
      p.t += dt * p.speed
      if (p.t >= 1) { p.el.remove(); return false }
      const len = p.path.getTotalLength?.() ?? 0
      if (!len) { p.el.remove(); return false }
      const pt = p.path.getPointAtLength(p.t * len)
      p.el.setAttribute('cx', pt.x); p.el.setAttribute('cy', pt.y)
      return true
    })
  }
}

// ─── Glyph drawing (hand-inked isometric, flat bands like the reference) ────

const DRAW = {
  tank(el, s) {
    svgEl('ellipse', { cx: 0, cy: -46, rx: 34, ry: 12, class: 'band tank-top' }, el)
    svgEl('rect', { x: -34, y: -46, width: 68, height: 64, class: 'band tank-wall' }, el)
    const clip = svgEl('clipPath', { id: `clip-${s.id}` })
    svgEl('rect', { x: -33, y: -45, width: 66, height: 62 }, clip)
    el.appendChild(clip)
    const fillG = svgEl('g', { 'clip-path': `url(#clip-${s.id})` }, el)
    svgEl('rect', { x: -33, y: 17, width: 66, height: 64, class: 'tank-fill' }, fillG)
    svgEl('path', { d: 'M -34 -46 L -34 18 A 34 12 0 0 0 34 18 L 34 -46', class: 'ink' }, el)
  },
  pump(el) {
    svgEl('rect', { x: -26, y: -8, width: 52, height: 30, rx: 4, class: 'band pump-body' }, el)
    svgEl('circle', { cx: 0, cy: 6, r: 13, class: 'band pump-face' }, el)
    const rotor = svgEl('g', { class: 'rotor' }, el)
    svgEl('path', { d: 'M 0 6 L 0 -5 M 0 6 L 10 11 M 0 6 L -10 11', class: 'ink thin' }, rotor)
    svgEl('rect', { x: -10, y: -20, width: 20, height: 12, rx: 3, class: 'band pump-motor' }, el)
  },
  valve(el) {
    svgEl('path', { d: 'M -24 8 L 24 8 L 14 -6 L -14 -6 Z', class: 'band valve-body' }, el)
    svgEl('rect', { x: -3, y: -22, width: 6, height: 16, class: 'band valve-stem' }, el)
    svgEl('circle', { cx: 0, cy: -25, r: 7, class: 'band valve-hand' }, el)
  },
  plc(el) {
    svgEl('rect', { x: -30, y: -24, width: 60, height: 48, rx: 5, class: 'band plc-box' }, el)
    svgEl('rect', { x: -22, y: -16, width: 44, height: 14, rx: 2, class: 'band plc-screen' }, el)
    for (let i = 0; i < 4; i++)
      svgEl('rect', { x: -22 + i * 12, y: 6, width: 8, height: 10, rx: 1.5, class: 'band plc-port' }, el)
  },
  hmi(el) {
    svgEl('rect', { x: -32, y: -40, width: 64, height: 46, rx: 4, class: 'band hmi-frame' }, el)
    svgEl('rect', { x: -26, y: -34, width: 52, height: 34, rx: 2, class: 'band hmi-screen' }, el)
    svgEl('path', { d: 'M -18 -14 L -6 -22 L 6 -16 L 18 -26', class: 'spark' }, el)
    svgEl('rect', { x: -12, y: 6, width: 24, height: 6, rx: 2, class: 'band hmi-stand' }, el)
  },
  sensor(el) {
    svgEl('circle', { cx: 0, cy: -8, r: 9, class: 'band sensor-dot' }, el)
    svgEl('rect', { x: -2, y: 0, width: 4, height: 14, class: 'band sensor-stem' }, el)
  },
  conveyor(el) {
    svgEl('path', { d: 'M -60 -6 L 60 -6 L 60 8 L -60 8 Z', class: 'band conv-belt' }, el)
    for (let i = -2; i <= 2; i++)
      svgEl('circle', { cx: i * 24, cy: 1, r: 4, class: 'band conv-roller' }, el)
  },
  bottle(el, s) {
    svgEl('path', { d: 'M -8 0 L -8 -22 Q -8 -26 -4 -28 L -4 -38 Q -4 -42 0 -42 Q 4 -42 4 -38 L 4 -28 Q 8 -26 8 -22 L 8 0 Z', class: 'band bottle-body' }, el)
    svgEl('rect', { x: -8, y: -14, width: 16, height: 14, class: 'bottle-liquid' }, el)
  },
  crate(el) {
    svgEl('rect', { x: -18, y: -30, width: 36, height: 30, rx: 3, class: 'band crate-box' }, el)
    svgEl('path', { d: 'M -18 -18 L 18 -18 M 0 -30 L 0 0', class: 'ink thin' }, el)
  },
}
