// ─── Isometric scene renderer ────────────────────────────────────────────────
// Renders a scene spec (entities + links) as SVG. Entities carry state
// (heat, dead, level...) that the renderer visualizes each frame.

const NS = 'http://www.w3.org/2000/svg'
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
let sceneSeq = 0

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

// Route a link as an L-shaped run along the two isometric grid axes. Bends are
// right angles in plant space (screen ±30°) instead of arbitrary bezier arcs.
function routeIso(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y
  const gu = (dx / 46 + dy / 26) / 2
  const gv = (dy / 26 - dx / 46) / 2
  if (Math.abs(gu) < 0.001 || Math.abs(gv) < 0.001)
    return { d: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, bend: null }
  const p = Math.abs(gu) >= Math.abs(gv)
    ? { x: a.x + 46 * gu, y: a.y + 26 * gu }
    : { x: a.x - 46 * gv, y: a.y + 26 * gv }
  return { d: `M ${a.x} ${a.y} L ${p.x} ${p.y} L ${b.x} ${b.y}`, bend: p }
}

export class Scene {
  constructor(container) {
    this.uid = `sc${++sceneSeq}`
    this._mql = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null
    this.reduced = !!this._mql?.matches
    this._onMotion = e => { this.reduced = e.matches }
    this._mql?.addEventListener?.('change', this._onMotion)
    this.root = svgEl('svg', {
      viewBox: '-520 -340 1060 690', class: 'scene',
      preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-hidden': 'true',
    }, container)
    this.defs = svgEl('defs', {}, this.root)
    this.buildDefs()

    this.layerBg = svgEl('g', { class: 'layer-bg' }, this.root)
    svgEl('rect', {
      x: '-560', y: '-420', width: '1140', height: '840',
      fill: `url(#${this.uid}-glow)`, class: 'scene-glow',
    }, this.layerBg)
    svgEl('rect', {
      x: '-560', y: '-420', width: '1140', height: '840',
      fill: `url(#${this.uid}-grid)`, mask: `url(#${this.uid}-mask)`, class: 'scene-grid-bg',
    }, this.layerBg)
    this.layerRings = svgEl('g', { class: 'layer-rings' }, this.root)
    this.linksLayer = svgEl('g', { class: 'links' }, this.root)
    this.flowsLayer = svgEl('g', { class: 'flows' }, this.root)
    this.entityLayer = svgEl('g', { class: 'entities' }, this.root)
    this.fxLayer = svgEl('g', { class: 'layer-fx' }, this.root)

    this.entities = new Map()   // id → {el, spec, center, body}
    this.links = new Map()
    this.flows = []             // active packets
  }

  buildDefs() {
    const uid = this.uid
    const defs = this.defs
    // faint isometric lattice (matches 46/26 projection basis)
    const pat = svgEl('pattern', { id: `${uid}-grid`, width: 92, height: 52, patternUnits: 'userSpaceOnUse' }, defs)
    svgEl('path', { d: 'M 0 26 L 46 0 L 92 26 M 0 26 L 46 52 L 92 26', class: 'scene-grid' }, pat)
    // radial fade so the grid dissolves toward the stage edges
    const fade = svgEl('radialGradient', { id: `${uid}-fade`, cx: '50%', cy: '48%', r: '62%' }, defs)
    svgEl('stop', { offset: '0%', 'stop-color': '#fff', 'stop-opacity': '.9' }, fade)
    svgEl('stop', { offset: '58%', 'stop-color': '#fff', 'stop-opacity': '.5' }, fade)
    svgEl('stop', { offset: '100%', 'stop-color': '#fff', 'stop-opacity': '0' }, fade)
    const mask = svgEl('mask', {
      id: `${uid}-mask`, maskUnits: 'userSpaceOnUse',
      x: '-560', y: '-420', width: '1140', height: '840',
    }, defs)
    svgEl('rect', { x: '-560', y: '-420', width: '1140', height: '840', fill: `url(#${uid}-fade)` }, mask)
    // warm ambient wash
    const glow = svgEl('radialGradient', { id: `${uid}-glow`, cx: '50%', cy: '46%', r: '55%' }, defs)
    svgEl('stop', { offset: '0%', class: 'scene-glow-a' }, glow)
    svgEl('stop', { offset: '100%', class: 'scene-glow-b' }, glow)
    // soft drop shadow for entities
    const sh = svgEl('filter', {
      id: `${uid}-shadow`, x: '-40%', y: '-40%', width: '180%', height: '190%',
    }, defs)
    svgEl('feDropShadow', {
      dx: '0', dy: '5', stdDeviation: '4', 'flood-color': '#5a3220', 'flood-opacity': '.22',
    }, sh)
    // glow for active packets / hot states
    const gl = svgEl('filter', {
      id: `${uid}-glowf`, x: '-80%', y: '-80%', width: '260%', height: '260%',
    }, defs)
    svgEl('feGaussianBlur', { stdDeviation: '2.6', result: 'b' }, gl)
    const merge = svgEl('feMerge', {}, gl)
    svgEl('feMergeNode', { in: 'b' }, merge)
    svgEl('feMergeNode', { in: 'SourceGraphic' }, merge)
  }

  // spec: {id, type: 'tank'|'pump'|'valve'|'plc'|'hmi'|'sensor'|'conveyor'|'filler', gx, gy, ...}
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
    for (const [key, l] of this.links) if (!seenL.has(key)) {
      l.el.remove(); l.casing?.remove(); l.node?.remove(); this.links.delete(key)
    }
  }

  pos(id) {
    const e = this.entities.get(id)
    return e ? e.center : { x: 0, y: 0 }
  }

  mountLink(l) {
    const casing = svgEl('path', { class: `link-casing ${l.kind || 'pipe'}` }, this.linksLayer)
    const el = svgEl('path', { class: `link ${l.kind || 'pipe'}` }, this.linksLayer)
    const node = svgEl('rect', { class: 'link-node', width: 10, height: 10, rx: 2.5, hidden: '' }, this.linksLayer)
    return { el, casing, node, spec: l }
  }

  updateLinks() {
    for (const [, l] of this.links) {
      const a = this.pos(l.spec.from), b = this.pos(l.spec.to)
      const { d, bend } = routeIso(a, b)
      l.el.setAttribute('d', d)
      l.casing?.setAttribute('d', d)
      const kind = l.spec.kind || 'pipe'
      const active = l.spec.active ? ' active' : ''
      l.el.setAttribute('class', `link ${kind}${active}`)
      l.casing?.setAttribute('class', `link-casing ${kind}${active}`)
      if (l.node) {
        if (bend) {
          l.node.removeAttribute('hidden')
          l.node.setAttribute('x', bend.x - 5)
          l.node.setAttribute('y', bend.y - 5)
          l.node.setAttribute('class', `link-node ${kind}${active}`)
        } else {
          l.node.setAttribute('hidden', '')
        }
      }
    }
  }

  destroy() {
    this._mql?.removeEventListener?.('change', this._onMotion)
    this.flows = []
    this.entities.clear()
    this.links.clear()
  }

  mount(s) {
    const g = svgEl('g', { class: `ent ent-${s.type}` }, this.entityLayer)
    // CSSOM assignment keeps CSP free of style-src 'unsafe-inline'
    g.style.setProperty('--i', String(Math.min(7, this.entities.size)))
    const center = iso(s.gx ?? 0, s.gy ?? 0)
    g.setAttribute('transform', `translate(${center.x},${center.y})`)
    const rx = s.type === 'conveyor' ? 72 : s.type === 'tank' ? 40 : 34
    svgEl('ellipse', { class: 'ent-shadow', cx: 0, cy: 26, rx, ry: 11 }, g)
    const body = svgEl('g', { class: 'ent-body' }, g)
    DRAW[s.type]?.(body, s, this.uid)
    const label = svgEl('text', { class: 'ent-label', y: 68 }, g)
    label.textContent = s.label || s.type
    return { el: g, spec: s, center, body }
  }

  // one animation frame; dt in seconds
  frame(dt, world) {
    for (const [id, e] of this.entities) {
      const st = world?.byName(id) ?? e.spec
      // state classes
      e.el.classList.toggle('is-hot', (st.heat ?? 0) > 0.55)
      e.el.classList.toggle('is-dead', !!st.dead)
      e.el.classList.toggle('is-running', !!st.running)
      e.el.classList.toggle('is-open', (st.open ?? 0) > 5)
      // tank fill: rises from the bottom (y=17) as level grows
      if (e.spec.type === 'tank' && st.level != null) {
        const fill = e.body.querySelector('.tank-fill')
        if (fill) {
          const h = 62 * clamp(st.level, 0, 1)
          fill.setAttribute('height', String(h))
          fill.setAttribute('y', String(17 - h))
          const surf = e.body.querySelector('.tank-surface')
          if (surf) {
            surf.setAttribute('cy', String(17 - h))
            surf.style.opacity = h > 1 ? '1' : '0'
          }
        }
      }
      // pump rotor
      if (e.spec.type === 'pump') {
        const rotor = e.body.querySelector('.rotor')
        if (rotor) {
          if (st.running && !this.reduced) rotor._a = (rotor._a || 0) + dt * 420
          rotor.setAttribute('transform', `rotate(${rotor._a || 0} 0 3)`)
        }
      }
      // valve handwheel turns with opening
      if (e.spec.type === 'valve' && st.open != null) {
        const wheel = e.body.querySelector('.valve-wheel')
        if (wheel) wheel.setAttribute('transform', `rotate(${(st.open || 0) * 1.8} 0 -26)`)
      }
      // conveyor: render bottles from live sim state (diff at the tail — FIFO line)
      if (e.spec.type === 'conveyor' && st.bottles) {
        let bl = e.body.querySelector('.bottles')
        if (!bl) bl = svgEl('g', { class: 'bottles' }, e.body)
        const list = st.bottles
        while (bl.children.length > list.length) bl.lastChild.remove()
        for (let i = 0; i < list.length; i++) {
          const b = list[i]
          let bg = bl.children[i]
          if (!bg) {
            bg = svgEl('g', { class: 'bottle' }, bl)
            svgEl('rect', { x: -5, y: -15, width: 10, height: 15, rx: 2.5, class: 'band bottle-body' }, bg)
            svgEl('rect', { x: -3.6, y: -2, width: 7.2, height: 1.8, rx: 0.9, class: 'bottle-liquid' }, bg)
            svgEl('rect', { x: -3, y: -18, width: 6, height: 3.2, rx: 1, class: 'band bottle-cap' }, bg)
          }
          bg.setAttribute('transform', `translate(${-58 + b.x * 116},-11)`)
          bg.classList.toggle('is-filled', !!b.filled)
          bg.classList.toggle('is-capped', !!b.capped)
        }
      }
    }
    this.updateLinks()
    this.updateFlows(dt)
  }

  updateFlows(dt) {
    if (this.reduced) return
    // spawn packets on active links
    for (const [, l] of this.links) {
      if (!l.spec.active) continue
      l._t = (l._t ?? Math.random()) + dt * (l.spec.rate ?? 1)
      while (l._t >= 1) {
        l._t -= 1
        const p = svgEl('circle', {
          r: l.spec.kind === 'wire' ? 3.2 : 4.6,
          class: `packet pk-${l.spec.packet || 'flow'}`,
        }, this.flowsLayer)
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

// ─── Glyph drawing (soft isometric, flat light/mid/dark bands) ───────────────

const DRAW = {
  tank(el, s, uid) {
    svgEl('ellipse', { cx: 0, cy: -46, rx: 34, ry: 12, class: 'band tank-top' }, el)
    svgEl('rect', { x: -34, y: -46, width: 68, height: 64, class: 'band tank-wall' }, el)
    svgEl('rect', { x: -28, y: -42, width: 6, height: 54, rx: 3, class: 'tank-shine' }, el)
    const cid = `clip-${String(s.id).replace(/[^\w-]/g, '_')}-${uid || 's'}`
    const clip = svgEl('clipPath', { id: cid }, el)
    svgEl('rect', { x: -33, y: -45, width: 66, height: 62, rx: 1 }, clip)
    const fillG = svgEl('g', { 'clip-path': `url(#${cid})` }, el)
    svgEl('rect', { x: -33, y: 17, width: 66, height: 62, class: 'tank-fill' }, fillG)
    svgEl('ellipse', { cx: 0, cy: 17, rx: 33, ry: 6, class: 'tank-surface' }, fillG)
    svgEl('path', { d: 'M -34 -46 L -34 17 A 34 12 0 0 0 34 17 L 34 -46', class: 'ink' }, el)
    svgEl('ellipse', { cx: 0, cy: -46, rx: 34, ry: 12, class: 'ink' }, el)
    for (let i = 1; i <= 3; i++)
      svgEl('path', { d: `M 38 ${-40 + i * 13} l 6 0`, class: 'ink thin tick' }, el)
  },
  pump(el) {
    svgEl('rect', { x: -27, y: 8, width: 54, height: 11, rx: 4, class: 'band pump-base' }, el)
    svgEl('rect', { x: -26, y: -10, width: 52, height: 26, rx: 7, class: 'band pump-body' }, el)
    svgEl('rect', { x: -12, y: -25, width: 24, height: 15, rx: 4, class: 'band pump-motor' }, el)
    for (let i = 0; i < 3; i++)
      svgEl('path', { d: `M -7 ${-21 + i * 3.4} h 14`, class: 'ink thin' }, el)
    svgEl('circle', { cx: 0, cy: 3, r: 13, class: 'band pump-face' }, el)
    const rotor = svgEl('g', { class: 'rotor' }, el)
    svgEl('path', { d: 'M 0 3 L 0 -8 M 0 3 L 9.5 8 M 0 3 L -9.5 8', class: 'ink rotor-blades' }, rotor)
    svgEl('circle', { cx: 0, cy: 3, r: 2.4, class: 'rotor-hub' }, rotor)
    svgEl('circle', { cx: 18, cy: -6, r: 2.4, class: 'pump-led' }, el)
    svgEl('path', { d: 'M 26 -6 h 7', class: 'ink thin' }, el)
  },
  valve(el) {
    svgEl('path', { d: 'M -25 8 L 25 8 L 14 -6 L -14 -6 Z', class: 'band valve-body' }, el)
    svgEl('ellipse', { cx: 0, cy: -6, rx: 14, ry: 5, class: 'band valve-top' }, el)
    svgEl('rect', { x: -3.2, y: -22, width: 6.4, height: 15, class: 'band valve-stem' }, el)
    const wheel = svgEl('g', { class: 'valve-wheel' }, el)
    svgEl('circle', { cx: 0, cy: -26, r: 8, class: 'band valve-hand' }, wheel)
    svgEl('path', { d: 'M -5 -26 H 5 M 0 -31 V -21', class: 'ink thin' }, wheel)
  },
  plc(el) {
    svgEl('rect', { x: -30, y: -28, width: 60, height: 51, rx: 6, class: 'band plc-box' }, el)
    svgEl('rect', { x: -30, y: -28, width: 60, height: 10, rx: 5, class: 'band plc-top' }, el)
    svgEl('rect', { x: -23, y: -15, width: 46, height: 15, rx: 3, class: 'band plc-screen' }, el)
    for (let i = 0; i < 3; i++)
      svgEl('rect', { x: -19, y: -11 + i * 3, width: 14 + (i % 2) * 8, height: 1.8, rx: 0.9, class: 'plc-code' }, el)
    for (let i = 0; i < 3; i++)
      svgEl('circle', { cx: -18 + i * 8, cy: 6, r: 2, class: `plc-led plc-led-${i}` }, el)
    for (let i = 0; i < 4; i++)
      svgEl('rect', { x: -18 + i * 10, y: 12, width: 6.5, height: 9, rx: 1.6, class: 'band plc-port' }, el)
  },
  hmi(el) {
    svgEl('rect', { x: -33, y: -42, width: 66, height: 48, rx: 7, class: 'band hmi-frame' }, el)
    svgEl('rect', { x: -27, y: -36, width: 54, height: 36, rx: 4, class: 'band hmi-screen' }, el)
    svgEl('path', { d: 'M -21 -8 H 21', class: 'hmi-grid' }, el)
    svgEl('path', { d: 'M -21 -14 L -10 -24 L 0 -17 L 10 -28 L 21 -22', class: 'spark' }, el)
    svgEl('circle', { cx: 19, cy: -31, r: 2.2, class: 'hmi-led' }, el)
    svgEl('rect', { x: -13, y: 6, width: 26, height: 6, rx: 3, class: 'band hmi-stand' }, el)
    svgEl('rect', { x: -22, y: 12, width: 44, height: 6, rx: 3, class: 'band hmi-base' }, el)
  },
  sensor(el) {
    svgEl('circle', { cx: 0, cy: -10, r: 12, class: 'sensor-ping' }, el)
    svgEl('rect', { x: -2.4, y: -6, width: 4.8, height: 21, rx: 2.4, class: 'band sensor-stem' }, el)
    svgEl('circle', { cx: 0, cy: -10, r: 9, class: 'band sensor-dot' }, el)
    svgEl('circle', { cx: -2.6, cy: -12.4, r: 2, class: 'sensor-glint' }, el)
  },
  conveyor(el) {
    svgEl('rect', { x: -64, y: -10, width: 128, height: 20, rx: 10, class: 'band conv-belt' }, el)
    svgEl('rect', { x: -58, y: -6, width: 116, height: 5, rx: 2.5, class: 'conv-track' }, el)
    for (let i = -2; i <= 2; i++)
      svgEl('circle', { cx: i * 25, cy: 2, r: 4.5, class: 'band conv-roller' }, el)
    svgEl('path', { d: 'M -50 10 v 9 M 50 10 v 9', class: 'ink thin' }, el)
  },
  filler(el) {
    svgEl('rect', { x: -16, y: -40, width: 32, height: 24, rx: 6, class: 'band filler-head' }, el)
    svgEl('rect', { x: -15, y: -16, width: 30, height: 8, rx: 4, class: 'band filler-neck' }, el)
    svgEl('path', { d: 'M -5 -8 L -3 2 L 0 6 L 3 2 L 5 -8 Z', class: 'band filler-nozzle' }, el)
    svgEl('circle', { cx: 0, cy: 9, r: 2.6, class: 'filler-drop' }, el)
    svgEl('path', { d: 'M 16 -28 v 10 M 16 -23 h 7', class: 'ink thin' }, el)
  },
  bottle(el) {
    svgEl('path', { d: 'M -8 0 L -8 -22 Q -8 -26 -4 -28 L -4 -38 Q -4 -42 0 -42 Q 4 -42 4 -38 L 4 -28 Q 8 -26 8 -22 L 8 0 Z', class: 'band bottle-body' }, el)
    svgEl('rect', { x: -6, y: -14, width: 12, height: 14, rx: 1, class: 'bottle-liquid' }, el)
  },
  crate(el) {
    svgEl('rect', { x: -18, y: -30, width: 36, height: 30, rx: 4, class: 'band crate-box' }, el)
    svgEl('path', { d: 'M -18 -18 L 18 -18 M 0 -30 L 0 0', class: 'ink thin' }, el)
  },
}
