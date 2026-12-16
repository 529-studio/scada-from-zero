import './style.css'
import { modules, findLesson, nextLesson } from './course/index.js'
import { progress } from './progress.js'
import { Scene } from './engine/scene.js'
import { rich, esc } from './engine/sanitize.js'
import { World } from './engine/sim.js'
export { World, tank, pump, valve, plc, sensor, hysteresisLogic } from './engine/sim.js'

// every lesson exports makeWorld() + steps[].run(world)

import vi from './i18n/vi.js'
import en from './i18n/en.js'

const t = () => (document.documentElement.dataset.lang === 'en' ? en : vi)
const $ = s => document.querySelector(s)
const app = $('#app')

// lang toggle also updates <html lang> for a11y
const setLang = l => {
  document.documentElement.dataset.lang = l
  document.documentElement.lang = l
}

// ─── boot ────────────────────────────────────────────────────────────────────
function boot() {
  if (renderLesson?._cleanup) { renderLesson._cleanup(); renderLesson._cleanup = null }
  const route = parseHash()
  if (route.name === 'lesson') renderLesson(route.id)
  else if (route.name === 'map') renderMap()
  else renderLanding()
  themeBtn()
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '')
  if (h.startsWith('lesson/')) return { name: 'lesson', id: h.slice(7) }
  if (h === 'map') return { name: 'map' }
  return { name: 'landing' }
}

addEventListener('hashchange', boot)

function themeBtn() {
  let btn = $('#theme-btn')
  if (!btn) {
    btn = document.createElement('button')
    btn.id = 'theme-btn'; btn.textContent = t().theme; btn.title = 'theme'
    btn.onclick = () => {
      const el = document.documentElement
      const dark = el.dataset.theme === 'dark'
      if (dark) delete el.dataset.theme; else el.dataset.theme = 'dark'
      try { localStorage.setItem('sc:theme', JSON.stringify(dark ? 'light' : 'dark')) } catch {}
    }
    document.body.appendChild(btn)
    Object.assign(btn.style, { position: 'fixed', top: '58px', right: '14px', zIndex: 50, padding: '6px 10px', fontSize: '15px' })
  }
  // language toggle (DoD: en reachable)
  let lang = $('#lang-btn')
  if (!lang) {
    lang = document.createElement('button')
    lang.id = 'lang-btn'; lang.className = 'lang-btn'
    lang.onclick = () => {
      const next = document.documentElement.dataset.lang === 'en' ? 'vi' : 'en'
      setLang(next)
      try { localStorage.setItem('sc:lang', JSON.stringify(next)) } catch {}
      renderMetrics._prevKey = null
      boot()
    }
    document.body.appendChild(lang)
  }
  lang.textContent = document.documentElement.dataset.lang === 'en' ? '🇻🇳 VI' : '🇬🇧 EN'
}

function go(hash) { location.hash = hash; }

// ─── landing ─────────────────────────────────────────────────────────────────
function renderLanding() {
  const T = t()
  app.innerHTML = `
    <div class="shell"><div class="hero" style="display:grid;place-items:center;height:100%;text-align:center;padding:24px">
      <div style="max-width:640px">
        <div style="font-size:52px;margin-bottom:8px">🏭</div>
        <h1 style="font-size:40px;line-height:1.15;margin-bottom:14px">${esc(T.hero.title)}</h1>
        <p style="color:var(--muted);font-size:17px;margin-bottom:28px">${esc(T.hero.sub)}</p>
        <button class="primary" id="start">${esc(progress.totalPct() ? T.continue : T.startCourse)}</button>
      </div>
    </div></div>`
  $('#start').onclick = () => go('#/map')
}

// ─── course map ──────────────────────────────────────────────────────────────
function renderMap() {
  const T = t()
  app.innerHTML = `
    <div class="shell"><div class="map">
      <h1>${esc(T.courseMap)}</h1>
      <p class="sub">${esc(T.mapSub(modules.length, modules.reduce((a, m) => a + m.lessons.filter(l => l.ready).length, 0)))}</p>
      <div class="mods">${modules.map(m => `
        <div class="mod" data-mod="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(m.title)}">
          <div class="num">${esc(m.num)}</div>
          <div><h2>${esc(m.title)}</h2>
            <div class="meta">${m.lessons.map(l => l.ready ? esc(l.title) : `<s>${esc(l.title)}</s>`).join(' · ')}</div>
          </div>
          <div class="ring" style="--p:${progress.modulePct(m)}"></div>
        </div>`).join('')}
      </div>
    </div></div>`
  for (const m of modules)
    app.querySelector(`[data-mod="${m.id}"]`).onclick = () => {
      const first = m.lessons.find(l => l.ready)
      if (first) go(`#/lesson/${first.id}`)
    }
}

// ─── lesson runner ───────────────────────────────────────────────────────────
function renderLesson(id) {
  const T = t()
  if (renderLesson._cleanup) renderLesson._cleanup()   // stop previous rAF loop
  const meta = findLesson(id)
  if (!meta?.ready) { go('#/map'); return }
  const gen = Symbol('lesson-gen')   // guards against stale async resolution
  renderLesson._gen = gen
  const stale = () => renderLesson._gen !== gen
  const mod = import(`./course/lessons/${id}.js`).catch(() => null)
  app.innerHTML = `
    <div class="shell">
      <div class="topbar">
        <span class="brand">${T.brand}</span>
        <span class="crumb" id="crumb"></span>
        <span class="spacer"></span>
        <button id="map-btn">☰ ${T.courseMap}</button>
      </div>
      <div class="stage" id="stage">
        <div class="textpanel">
          <span class="chapter-tag" id="chap"></span>
          <h1 id="steptitle"></h1>
          <div class="body" id="stepbody"></div>
          <div class="callout" id="callout" style="display:none"></div>
          <ul class="changes" id="changes"></ul>
          <ul class="goals" id="goals"></ul>
          <div class="stepnav">
            <button id="prev">${T.prevStep}</button>
            <button class="primary" id="next">${T.nextStep}</button>
            <span class="pos" id="pos"></span>
          </div>
        </div>
        <div class="simwrap">
          <div class="metrics" id="metrics"></div>
          <div id="sim" style="position:absolute;inset:0"></div>
        </div>
      </div>
    </div>`
  $('#map-btn').onclick = () => go('#/map')

  let lesson, scene, world, step = progress.get(id), raf, running = true
  let lastT = 0

  mod.then(loaded => {
    if (stale()) return
    if (!loaded) { go('#/map'); return }
    const L = loaded.default
    lesson = L
    scene = new Scene($('#sim'))
    // defensive: clamp restored step into the actual step range
    applyStep(Math.min(Math.max(0, Math.floor(step)), L.steps.length - 1))
    loop()
  })

  function loop(ts = 0) {
    if (!running) return
    const dt = Math.min(0.05, (ts - lastT) / 1000 || 0.016)
    lastT = ts
    if (world && lesson) {
      world.step(dt)
      const cur = lesson.steps[stepIdx]
      if (!cur || !document.contains($('#sim'))) { running = false; return }
      const spec = cur.scene(world)
      const specs = spec.entities.map(e => {
        const live = world.byName(e.id)
        // keep the scene id (links resolve by it); take live state for rendering
        return live ? { ...live, ...e } : e
      })
      const links = spec.links.map(l => ({ ...l, active: l.when ? !!l.when(world) : true }))
      scene.sync(specs, links)
      scene.frame(dt, world)
      renderMetrics(cur)
    }
    raf = requestAnimationFrame(loop)
  }

  let stepIdx = 0
  function applyStep(i) {
    stepIdx = i
    const S = lesson.steps[i]
    const ch = T.chapters[S.chapter] ?? S.chapter
    const chap = $('#chap')
    chap.textContent = ch
    chap.className = `chapter-tag chapter-${S.chapter}`
    $('#steptitle').textContent = S.title
    $('#stepbody').innerHTML = S.body.map(p => `<p>${rich(p)}</p>`).join('')
    const co = $('#callout')
    if (S.callout) { co.style.display = ''; co.className = `callout ${S.callout.kind}`; co.innerHTML = rich(S.callout.text) }
    else co.style.display = 'none'
    $('#changes').innerHTML = (S.changes ?? []).map(c => `<li>${rich(c)}</li>`).join('')
    $('#goals').innerHTML = lesson.goals.map(g =>
      `<li class="${i + 1 >= g.step ? 'done' : ''}">${rich(g.text)}</li>`).join('')
    $('#pos').textContent = `${T.step} ${i + 1} ${T.of} ${lesson.steps.length}`
    $('#prev').disabled = i === 0
    $('#next').textContent = i === lesson.steps.length - 1 ? '✓' : T.nextStep

    // rebuild world fresh from the step's own factory — no cross-step leakage
    world = (S.world ?? lesson.makeWorld)()
    S.run?.(world)            // optional imperative hook (legacy contract)
    progress.set(id, i)
    // responsive
    $('#stage').classList.toggle('stack', innerWidth < 960)
  }

  function renderMetrics(cur) {
    if (!cur.metrics) { $('#metrics').innerHTML = ''; renderMetrics._prev = null; return }
    const next = cur.metrics(world)
    // update text only when values changed — avoids innerHTML rebuild at 60fps.
    // keyed by lesson+step+lang so a fresh mount always renders its first frame.
    const key = `${id}:${stepIdx}:${document.documentElement.dataset.lang}`
    if (key === renderMetrics._prevKey && JSON.stringify(next) === renderMetrics._prev) return
    renderMetrics._prevKey = key
    renderMetrics._prev = JSON.stringify(next)
    $('#metrics').innerHTML = next.map(m =>
      `<div class="metric"><div class="k">${esc(T.metrics[m.k] ?? m.k)}</div><div class="v ${esc(m.cls ?? '')}">${esc(m.v)}</div></div>`).join('')
  }

  const onResize = () => $('#stage')?.classList.toggle('stack', innerWidth < 960)
  addEventListener('resize', onResize)

  $('#next').onclick = () => {
    if (!lesson) return
    if (stepIdx < lesson.steps.length - 1) applyStep(stepIdx + 1)
    else {
      const nxt = nextLesson(id)
      // only navigate to lessons that actually exist & are ready
      if (nxt?.ready) go(`#/lesson/${nxt.id}`)
      else go('#/map')
    }
  }
  $('#prev').onclick = () => lesson && stepIdx > 0 && applyStep(stepIdx - 1)

  const cleanup = () => {
    running = false
    cancelAnimationFrame(raf)
    removeEventListener('resize', onResize)
    renderLesson._gen = null
  }
  renderLesson._cleanup = cleanup
  return cleanup
}

boot()
