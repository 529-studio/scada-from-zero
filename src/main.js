import './style.css'
import { modules, findLesson, nextLesson, modTitle, lesTitle } from './course/index.js'
import { localizeLesson } from './course/localize.js'
import { progress } from './progress.js'
import { Scene } from './engine/scene.js'
import { rich, esc } from './engine/sanitize.js'
import { World } from './engine/sim.js'
import { makeSandbox, applyControl, sandboxMetrics, sandboxScene } from './engine/sandbox.js'
export { World, tank, pump, valve, plc, sensor, hysteresisLogic } from './engine/sim.js'

// every lesson exports makeWorld() + steps[].run(world)

import vi from './i18n/vi.js'
import en from './i18n/en.js'

const lang = () => (document.documentElement.dataset.lang === 'en' ? 'en' : 'vi')
const t = () => (lang() === 'en' ? en : vi)
const mTitle = m => modTitle(m, lang())
const lTitle = l => lesTitle(l, lang())
const $ = s => document.querySelector(s)
const app = $('#app')

const setLang = l => {
  document.documentElement.dataset.lang = l
  document.documentElement.lang = l
}

const CUBE = `<svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
  <path d="M20 3 35 11.5v17L20 37 5 28.5v-17Z" fill="#cf7b57"/>
  <path d="M20 3 35 11.5 20 20 5 11.5Z" fill="#e9a27e"/>
  <path d="M20 20v17L5 28.5v-17Z" fill="#b86643"/>
  <path d="M20 20 35 11.5v17L20 37Z" fill="#d98b65"/>
  <path d="M12 15.5 20 11l8 4.5M20 20v8" fill="none" stroke="#fff5ed" stroke-width="1.8" stroke-linecap="round" opacity=".85"/>
</svg>`

const ICON_MENU = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`
const ICON_FLASK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6M10 3v6.2L5.6 17.4A2 2 0 0 0 7.3 20.5h9.4a2 2 0 0 0 1.7-3.1L14 9.2V3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.2 15h7.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`
const ICON_CHECK = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`

const MOON = `<svg class="ico ico-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 13.5a7 7 0 1 0-6.5 9.2A7.5 7.5 0 0 1 20 13.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`
const SUN = `<svg class="ico ico-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`

function headerHtml(route) {
  const T = t()
  const learn = route === 'map' || route === 'lesson'
  return `<header class="app-header">
    ${route === 'lesson' ? `<button class="tool-btn icon-btn menu-btn" id="menu-btn" aria-label="${esc(T.menuTitle)}" title="${esc(T.menuTitle)}" aria-controls="sidebar" aria-expanded="false">${ICON_MENU}</button>` : ''}
    <a class="brand" href="#/" aria-label="${esc(T.brand)}">
      ${CUBE}
      <span class="brand__text">
        <span class="brand__name">${esc(T.brand)}</span>
        <span class="brand__sub">${esc(T.brandSub)}</span>
      </span>
    </a>
    <nav class="topnav">
      <a class="topnav__link${learn ? ' is-active' : ''}" id="map-btn" href="#/map"${learn ? ' aria-current="page"' : ''}>${esc(T.navLearn)}</a>
      <a class="topnav__link${route === 'sandbox' ? ' is-active' : ''}" id="nav-sandbox" href="#/sandbox"${route === 'sandbox' ? ' aria-current="page"' : ''}>${esc(T.navSandbox)}</a>
    </nav>
    <div class="header__tools">
      <button class="tool-btn" id="lang-btn" title="${esc(T.langTitle)}" aria-label="${esc(T.langTitle)}"></button>
      <button class="tool-btn icon-btn" id="theme-btn" title="${esc(T.themeTitle)}" aria-label="${esc(T.themeTitle)}">${MOON}${SUN}</button>
    </div>
  </header>`
}

// Mobile TOC drawer: one controller owns aria-expanded, inert background,
// focus move/restore and the Tab trap; Escape closes it. Below 1100px the
// sidebar is off-canvas, so it must also be inert/hidden while closed and
// when the viewport crosses back to desktop the open drawer must be reset.
let menuReturnFocus = null
const mobileMenu = typeof matchMedia !== 'undefined' ? matchMedia('(max-width: 1100px)') : null
const menuFocusables = root => [...root.querySelectorAll('a[href],button:not([disabled]),summary,input:not([disabled]),[tabindex]:not([tabindex="-1"])')]
  .filter(el => el.getClientRects().length > 0)

function setMenuOpen(open, restoreFocus = true) {
  const layout = $('#lesson-layout')
  if (!layout) return
  const isOpen = layout.classList.contains('is-menu-open')
  const btn = $('#menu-btn'), side = $('#sidebar')
  const mobile = !!mobileMenu?.matches
  // Keep the off-canvas panel out of the Tab order / accessibility tree even
  // when it is merely translated off screen.
  if (side) {
    side.toggleAttribute('inert', mobile && !open)
    if (mobile && !open) side.setAttribute('aria-hidden', 'true')
    else side.removeAttribute('aria-hidden')
  }
  if (open === isOpen) return
  if (open) menuReturnFocus = document.activeElement
  layout.classList.toggle('is-menu-open', open)
  btn?.setAttribute('aria-expanded', String(open))
  for (const sel of ['#lesson-main', '.rail', '#lessonbar']) {
    const el = $(sel)
    if (el) el.toggleAttribute('inert', open)
  }
  if (open) (side?.querySelector('.sidebar__back') ?? menuFocusables(side)[0])?.focus()
  else if (restoreFocus && menuReturnFocus) { menuReturnFocus.focus?.(); menuReturnFocus = null }
}

function syncMenuViewport() {
  const layout = $('#lesson-layout')
  if (!layout) return
  if (!mobileMenu?.matches) {
    setMenuOpen(false, false)
    const side = $('#sidebar')
    side?.removeAttribute('inert')
    side?.removeAttribute('aria-hidden')
  } else {
    setMenuOpen(false, false)
  }
}
mobileMenu?.addEventListener?.('change', syncMenuViewport)

addEventListener('keydown', e => {
  const layout = document.querySelector('#lesson-layout.is-menu-open')
  if (!layout) return
  if (e.key === 'Escape') { e.preventDefault(); setMenuOpen(false); return }
  if (e.key !== 'Tab') return
  const side = $('#sidebar')
  const list = side ? menuFocusables(side) : []
  if (!list.length) { e.preventDefault(); return }
  const first = list[0], last = list[list.length - 1], active = document.activeElement
  if (e.shiftKey && (active === first || !side.contains(active))) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && (active === last || !side.contains(active))) { e.preventDefault(); first.focus() }
})

function wireHeader() {
  const T = t()
  const lang = $('#lang-btn')
  if (lang) {
    lang.textContent = document.documentElement.dataset.lang === 'en' ? 'VI' : 'EN'
    lang.onclick = () => {
      const next = document.documentElement.dataset.lang === 'en' ? 'vi' : 'en'
      setLang(next)
      try { localStorage.setItem('sc:lang', JSON.stringify(next)) } catch {}
      boot()
    }
  }
  const theme = $('#theme-btn')
  if (theme) {
    theme.onclick = () => {
      const el = document.documentElement
      const dark = el.dataset.theme === 'dark'
      if (dark) delete el.dataset.theme; else el.dataset.theme = 'dark'
      try { localStorage.setItem('sc:theme', JSON.stringify(dark ? 'light' : 'dark')) } catch {}
    }
  }
  const menu = $('#menu-btn')
  if (menu) {
    menu.onclick = () => setMenuOpen(!$('#lesson-layout')?.classList.contains('is-menu-open'))
  }
  syncMenuViewport()
}

// CSP has no 'unsafe-inline' for styles: progress rings/bars get their dynamic
// values through CSSOM (allowed) instead of inline style="" attributes.
function applyDynamicStyles() {
  for (const el of app.querySelectorAll('.ring[data-p]')) el.style.setProperty('--p', el.dataset.p)
  for (const el of app.querySelectorAll('.bar > i[data-w]')) el.style.width = `${el.dataset.w}%`
}

// ─── boot ────────────────────────────────────────────────────────────────────
function boot() {
  const T0 = t()
  document.title = T0.docTitle
  document.querySelector('meta[name="description"]')?.setAttribute('content', T0.metaDesc)
  if (renderLesson?._cleanup) { renderLesson._cleanup(); renderLesson._cleanup = null }
  if (renderSandbox?._cleanup) { renderSandbox._cleanup(); renderSandbox._cleanup = null }
  const route = parseHash()
  if (route.name === 'lesson') renderLesson(route.id)
  else if (route.name === 'map') renderMap()
  else if (route.name === 'sandbox') renderSandbox()
  else renderLanding()
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '')
  if (h.startsWith('lesson/')) return { name: 'lesson', id: h.slice(7) }
  if (h === 'map') return { name: 'map' }
  if (h === 'sandbox') return { name: 'sandbox' }
  return { name: 'landing' }
}

addEventListener('hashchange', boot)

function go(hash) { location.hash = hash }

// ─── landing ─────────────────────────────────────────────────────────────────
const HERO_ART = `<svg class="hero-art" viewBox="0 0 560 520" role="img" aria-hidden="true">
  <defs>
    <clipPath id="hero-tank-clip"><path d="M170 180v116a78 30 0 0 0 156 0V180Z"/></clipPath>
  </defs>
  <g class="ha-grid-lines">
    <path class="ha-grid-line" d="M22 180 280 52l258 128M-10 280 280 135l290 145M22 380 280 250l258 130M60 460 280 345l220 112"/>
    <path class="ha-grid-line" d="M90 60 430 460M280 30v460M470 60 130 460M20 230 520 350M540 230 40 350"/>
  </g>
  <ellipse class="ha-bg" cx="282" cy="300" rx="226" ry="144"/>
  <g class="ha-float">
    <polygon class="ha-floor" points="280,262 516,382 280,502 44,382"/>
    <polygon class="ha-floor" points="280,286 474,384 280,482 86,384" opacity=".55"/>
  </g>
  <g class="ha-wires">
    <path class="ha-wire-soft" d="M150 300 Q190 250 240 236"/>
    <path class="ha-wire" d="M240 236 Q320 208 392 226"/>
    <path class="ha-wire" d="M420 252 Q470 290 466 330"/>
    <path class="ha-wire-soft" d="M420 252 Q380 300 330 330"/>
    <circle class="ha-packet ha-float" cx="334" cy="217" r="4"/>
    <circle class="ha-packet-data ha-float" cx="466" cy="300" r="3.6"/>
    <circle class="ha-packet ha-float" cx="192" cy="260" r="3.4"/>
  </g>
  <g class="ha-pipes">
    <path class="ha-pipe" d="M138 384 Q148 336 194 316"/>
    <path class="ha-pipe" d="M312 352 Q352 388 380 406"/>
    <path class="ha-pipe" d="M356 440 Q300 462 250 466" opacity=".8"/>
  </g>
  <g class="ha-pump">
    <rect class="ha-orange-dark" x="88" y="386" width="94" height="20" rx="8"/>
    <rect class="ha-orange" x="94" y="342" width="82" height="48" rx="14"/>
    <rect class="ha-orange-dark" x="112" y="322" width="46" height="24" rx="8"/>
    <circle class="ha-cream" cx="135" cy="366" r="21"/>
    <g class="ha-rotor">
      <path class="ha-stroke" d="M135 366v-14M135 366l12 7M135 366l-12 7" fill="none"/>
      <circle class="ha-dark" cx="135" cy="366" r="4"/>
    </g>
    <path class="ha-stroke" d="M88 386h94M112 322h46" fill="none"/>
  </g>
  <g class="ha-tank">
    <ellipse class="ha-stroke" cx="248" cy="180" rx="78" ry="30" fill="#fff7f0"/>
    <path class="ha-tank-wall" d="M170 180v116a78 30 0 0 0 156 0V180Z"/>
    <g clip-path="url(#hero-tank-clip)">
      <rect class="ha-liquid" x="170" y="236" width="156" height="120"/>
      <ellipse cx="248" cy="236" rx="78" ry="28" fill="#c8e0e9" opacity=".85"/>
      <path class="ha-wave" d="M170 236q20-9 39 0t39 0 39 0 39 0v10H170Z"/>
    </g>
    <path class="ha-stroke" d="M170 180v116a78 30 0 0 0 156 0V180" fill="none"/>
    <ellipse class="ha-stroke" cx="248" cy="180" rx="78" ry="30" fill="none"/>
    <path class="ha-stroke" d="M198 172v20M248 164v28M298 172v20" stroke-width="1.4" opacity=".55" fill="none"/>
    <rect class="ha-cream" x="258" y="146" width="30" height="20" rx="5"/>
    <circle class="ha-led" cx="283" cy="152" r="3"/>
  </g>
  <g class="ha-valve">
    <path class="ha-valve" d="M352 398 398 398 384 378 366 378Z"/>
    <ellipse cx="375" cy="378" rx="18" ry="7" fill="#f6d3b8" stroke="var(--scene-ink)" stroke-width="2.2"/>
    <rect class="ha-valve-hand" x="370" y="346" width="10" height="26" rx="4"/>
    <circle cx="375" cy="336" r="13" fill="#cf9b78" stroke="var(--scene-ink)" stroke-width="2.2"/>
    <path class="ha-stroke" d="M366 336h18M375 327v18" stroke-width="1.8" fill="none"/>
  </g>
  <g class="ha-plc">
    <rect class="ha-steel" x="382" y="170" width="86" height="74" rx="10"/>
    <rect class="ha-steel-2" x="382" y="170" width="86" height="16" rx="8"/>
    <rect class="ha-dark" x="392" y="190" width="52" height="24" rx="5"/>
    <path class="ha-spark" d="M398 205l8-7 7 4 8-7 9 6"/>
    <circle class="ha-led" cx="454" cy="198" r="3.2"/>
    <circle class="ha-led-2" cx="454" cy="208" r="3.2"/>
    <rect x="394" y="220" width="10" height="18" rx="3" fill="#fbf1e7" stroke="var(--scene-ink)" stroke-width="1.8"/>
    <rect x="408" y="220" width="10" height="18" rx="3" fill="#fbf1e7" stroke="var(--scene-ink)" stroke-width="1.8"/>
    <rect x="422" y="220" width="10" height="18" rx="3" fill="#fbf1e7" stroke="var(--scene-ink)" stroke-width="1.8"/>
    <path class="ha-stroke" d="M382 170h86v74h-86Z" fill="none"/>
  </g>
  <g class="ha-hmi">
    <rect class="ha-steel-2" x="422" y="320" width="92" height="66" rx="10"/>
    <rect class="ha-dark" x="432" y="330" width="72" height="46" rx="6"/>
    <path class="ha-spark" d="M438 362l12-12 10 6 12-16 10 10 12-8"/>
    <circle class="ha-pulse" cx="490" cy="340" r="6"/>
    <circle class="ha-led" cx="490" cy="340" r="2.6"/>
    <rect class="ha-valve-hand" x="456" y="386" width="24" height="8" rx="4"/>
    <rect class="ha-valve-hand" x="444" y="394" width="48" height="8" rx="4"/>
  </g>
  <g class="ha-conveyor">
    <rect x="80" y="458" width="160" height="22" rx="11" fill="#d9b79c" stroke="var(--scene-ink)" stroke-width="2.2"/>
    <rect x="88" y="462" width="144" height="6" rx="3" fill="#f1e2d5"/>
    <circle class="ha-led-2" cx="98" cy="469" r="3.6"/>
    <circle class="ha-led-2" cx="222" cy="469" r="3.6"/>
    <g class="ha-bottles">
      <path d="M120 458v-26q0-5 5-8v-12q0-5 7-5t7 5v12q5 3 5 8v26Z" fill="#eaf2f5" stroke="var(--scene-ink)" stroke-width="2"/>
      <rect x="124" y="438" width="16" height="18" rx="2" fill="#9ec9d8"/>
      <path d="M162 458v-26q0-5 5-8v-12q0-5 7-5t7 5v12q5 3 5 8v26Z" fill="#eaf2f5" stroke="var(--scene-ink)" stroke-width="2"/>
      <rect x="166" y="438" width="16" height="18" rx="2" fill="#9ec9d8"/>
    </g>
  </g>
  <g class="ha-sensor">
    <path d="M330 292v38" stroke="var(--scene-ink)" stroke-width="4" stroke-linecap="round"/>
    <circle cx="330" cy="286" r="17" fill="none" stroke="var(--accent)" stroke-width="2.2" opacity=".5" class="ha-pulse"/>
    <circle cx="330" cy="286" r="12" fill="#e48a5c" stroke="var(--scene-ink)" stroke-width="2.2"/>
    <circle cx="326" cy="282" r="3.5" fill="#fff" opacity=".75"/>
  </g>
</svg>`

function renderLanding() {
  const T = t()
  const lessonCount = modules.reduce((a, m) => a + m.lessons.filter(l => l.ready).length, 0)
  app.innerHTML = `
    <div class="shell">
      ${headerHtml('landing')}
      <div class="landing">
        <div class="hero2">
          <div class="hero2__copy">
            <div class="eyebrow">${esc(T.hero.kicker)}</div>
            <h1 class="hero2__title">${esc(T.hero.title)}</h1>
            <p class="hero2__sub">${esc(T.hero.sub)}</p>
            <div class="hero2__actions">
              <button class="btn btn--primary" id="start">${esc(progress.totalPct() ? T.continue : T.startCourse)}</button>
              <a class="btn btn--ghost" href="#/map">${esc(T.hero.ctaMap)}</a>
              <button class="btn btn--ghost" id="open-sandbox">${esc(T.sb.open)}</button>
            </div>
            <div class="hero2__stats">
              <div class="stat"><b>${modules.length}</b><span>${esc(T.modulesWord)}</span></div>
              <div class="stat"><b>${lessonCount}</b><span>${esc(T.lessonsWord)}</span></div>
              <div class="stat"><b>1</b><span>${esc(T.sandboxWord)}</span></div>
            </div>
          </div>
          <div class="hero2__art">${HERO_ART}</div>
        </div>
        <section class="scope" aria-labelledby="scope-title">
          <h2 id="scope-title">${esc(T.scope.title)}</h2>
          <p>${esc(T.scope.body)}</p>
          <p class="scope__refs">${esc(T.scope.list)}</p>
          <p class="scope__note">${esc(T.scope.disclaimer)}</p>
        </section>
      </div>
    </div>`
  wireHeader()
  $('#start').onclick = () => {
    let last = null
    try { last = JSON.parse(localStorage.getItem('sc:last')) } catch {}
    const target = (typeof last === 'string' && findLesson(last)?.ready ? findLesson(last)
      : null) ?? modules.flatMap(m => m.lessons).find(l => l.ready)
    go(target ? `#/lesson/${target.id}` : '#/map')
  }
  $('#open-sandbox').onclick = () => go('#/sandbox')
}

// ─── course map ──────────────────────────────────────────────────────────────
function renderMap() {
  const T = t()
  const readyTotal = modules.reduce((a, m) => a + m.lessons.filter(l => l.ready).length, 0)
  const doneTotal = progress.totalPct()
  const pct = readyTotal ? Math.min(100, Math.round((doneTotal / readyTotal) * 100)) : 0
  app.innerHTML = `
    <div class="shell">
      ${headerHtml('map')}
      <div class="map-page">
        <div class="map-wrap">
          <div class="map-head">
            <div>
              <h1>${esc(T.courseMap)}</h1>
              <p class="map-lead">${esc(T.mapLead)}</p>
              <p class="map-sub">${esc(T.mapSub(modules.length, readyTotal))}</p>
            </div>
            <div class="map-progress">
              <div class="ring" data-p="${pct}"><span>${pct}%</span></div>
              <div>
                <div class="k">${esc(T.courseProgress)}</div>
                <div class="v">${doneTotal} / ${readyTotal} ${esc(T.lessonsWord)}</div>
              </div>
            </div>
          </div>
          <div class="mods">
            ${modules.map(m => {
              const mp = progress.modulePct(m)
              return `<div class="mod" data-mod="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(mTitle(m))}">
                <div class="mod__head">
                  <div class="mod__num">${esc(m.num)}</div>
                  <div class="mod__titles">
                    <h2>${esc(mTitle(m))}</h2>
                    <div class="mod__meta">${m.lessons.filter(l => l.ready).length} ${esc(T.lessonsWord)}</div>
                  </div>
                  <div class="ring" data-p="${mp}"><span>${mp}%</span></div>
                </div>
                <ul class="mod__lessons">
                  ${m.lessons.map((l, i) => l.ready
                    ? `<li><a class="mod__lesson${progress.done(l.id) ? ' is-done' : ''}" href="#/lesson/${esc(l.id)}">
                        <span class="mod__lesson-num">${i + 1}</span>
                        <span class="mod__lesson-title">${esc(lTitle(l))}</span>
                        <span class="mod__lesson-arrow">→</span>
                      </a></li>`
                    : `<li><span class="mod__lesson is-locked">
                        <span class="mod__lesson-num">${i + 1}</span>
                        <span class="mod__lesson-title">${esc(lTitle(l))}</span>
                      </span></li>`).join('')}
                </ul>
              </div>`
            }).join('')}
            <div class="mod mod--sandbox" id="sandbox-link" role="button" tabindex="0" aria-label="${esc(T.sb.title)}">
              <div class="mod__head">
                <div class="mod__num">${ICON_FLASK}</div>
                <div class="mod__titles">
                  <h2>${esc(T.sb.title)}</h2>
                  <div class="mod__meta">${esc(T.sb.mapDesc)}</div>
                </div>
                <div class="mod__lesson-arrow">→</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  applyDynamicStyles()
  wireHeader()
  $('#sandbox-link').onclick = () => go('#/sandbox')
  $('#sandbox-link').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go('#/sandbox') } }
  for (const m of modules) {
    const card = app.querySelector(`[data-mod="${m.id}"]`)
    card.onclick = e => {
      if (e.target.closest('a')) return
      const first = m.lessons.find(l => l.ready)
      if (first) go(`#/lesson/${first.id}`)
    }
    card.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        const first = m.lessons.find(l => l.ready)
        if (first) go(`#/lesson/${first.id}`)
      }
    }
  }
}

// ─── lesson runner ───────────────────────────────────────────────────────────
function renderLesson(id) {
  const T = t()
  if (renderLesson._cleanup) renderLesson._cleanup()
  const meta = findLesson(id)
  if (!meta?.ready) { go('#/map'); return }
  const gen = Symbol('lesson-gen')
  renderLesson._gen = gen
  const stale = () => renderLesson._gen !== gen
  const mod = import(`./course/lessons/${id}.js`).catch(() => null)

  const readyTotal = modules.reduce((a, m) => a + m.lessons.filter(l => l.ready).length, 0)
  const doneTotal = progress.totalPct()
  const coursePct = readyTotal ? Math.min(100, Math.round((doneTotal / readyTotal) * 100)) : 0

  const toc = modules.map(m => {
    const mp = progress.modulePct(m)
    const current = m.id === meta.module.id
    return `<details class="toc-mod"${current ? ' open' : ''}>
      <summary>
        <span class="toc-mod__num">${esc(m.num)}</span>
        <span class="toc-mod__title">${esc(mTitle(m))}</span>
        <span class="toc-mod__pct">${mp}%</span>
      </summary>
      <ul class="toc-list">
        ${m.lessons.map(l => l.ready
          ? `<li><a class="toc-link${l.id === id ? ' is-current' : ''}${progress.done(l.id) ? ' is-done' : ''}" href="#/lesson/${esc(l.id)}"${l.id === id ? ' aria-current="page"' : ''}>
              <span class="toc-link__dot"></span>
              <span class="toc-link__title">${esc(lTitle(l))}</span>
            </a></li>`
          : `<li class="toc-link is-locked">
              <span class="toc-link__dot"></span>
              <span class="toc-link__title">${esc(lTitle(l))}</span>
            </li>`).join('')}
      </ul>
    </details>`
  }).join('')

  app.innerHTML = `
    <div class="shell">
      ${headerHtml('lesson')}
      <div class="lesson-layout" id="lesson-layout">
        <div class="scrim" id="scrim"></div>
        <aside class="sidebar" id="sidebar">
          <div class="sidebar__head">
            <a class="sidebar__back" href="#/map">← ${esc(T.courseMap)}</a>
            <div class="sidebar__title">${esc(T.sidebarTitle)}</div>
          </div>
          <nav class="toc" aria-label="${esc(T.sidebarTitle)}">${toc}</nav>
          <div class="sidebar__foot">
            <div class="progress-card">
              <div class="progress-card__row">
                <span>${esc(T.courseProgress)}</span>
                <b id="sidebar-pct">${coursePct}%</b>
              </div>
              <div class="bar"><i id="sidebar-bar" data-w="${coursePct}"></i></div>
              <div class="progress-card__sub" id="sidebar-count">${doneTotal}/${readyTotal} ${esc(T.lessonsWord)}</div>
            </div>
          </div>
        </aside>

        <main class="lesson-main" id="lesson-main">
          <div class="lesson-head">
            <div class="lesson-head__eyebrow">
              <span class="module-chip">${esc(T.modulesWord)} ${esc(meta.module.num)}</span>
              <span>${esc(mTitle(meta.module))}</span>
            </div>
            <h1 class="lesson-title">${esc(lTitle(meta))}</h1>
            <p class="lesson-summary">${esc(T.lessonSummary)}</p>
            <div class="lesson-meta">
              <span class="meta-chip" id="meta-minutes"></span>
              <span class="meta-chip" id="meta-level">${esc(T.beginner)}</span>
            </div>
          </div>
          <div class="stage-wrap">
            <div class="stage-head">
              <span class="live-dot"></span>
              <span>${esc(T.previewLabel)}</span>
            </div>
            <div class="stage" id="stage">
              <div class="metrics" id="metrics"></div>
              <div class="simwrap" id="sim"></div>
            </div>
          </div>
        </main>

        <aside class="rail">
          <section class="step-card" id="step-card" role="tabpanel" aria-labelledby="step-tab-0">
            <div class="step-card__head">
              <span class="step-count" id="pos"></span>
              <span class="chapter-tag" id="chap"></span>
            </div>
            <h2 class="step-title" id="steptitle"></h2>
            <div class="body" id="stepbody"></div>
            <div class="callout" id="callout" hidden></div>
            <div class="changes-wrap" id="changes-wrap">
              <div class="rail-title">${esc(T.changesTitle)}</div>
              <ul class="changes" id="changes"></ul>
            </div>
          </section>
          <section class="learn-card">
            <div class="rail-title">${esc(T.goalsTitle)}</div>
            <ul class="goals" id="goals"></ul>
          </section>
        </aside>

        <div class="lessonbar" id="lessonbar">
          <div class="lessonbar__meta">
            <span class="lessonbar__num">${esc(meta.module.num)}.${meta.index}</span>
            <span class="lessonbar__title">${esc(lTitle(meta))}</span>
          </div>
          <div class="stepper" id="stepper" role="tablist" aria-label="${esc(T.stepNavTitle)}"></div>
          <div class="lessonbar__nav">
            <button class="btn btn--ghost btn--sm" id="prev">${esc(T.prevStep)}</button>
            <button class="btn btn--primary btn--sm" id="next">${esc(T.nextStep)}</button>
          </div>
        </div>
      </div>
    </div>`

  applyDynamicStyles()
  wireHeader()
  $('#scrim').onclick = () => setMenuOpen(false)

  let lesson, scene, world, raf, running = true, lastT = 0
  let stepIdx = 0
  let lastMetricsKey = '', lastMetricsJson = ''

  mod.then(loaded => {
    if (stale()) return
    if (!loaded) { go('#/map'); return }
    const L = loaded.default
    lesson = localizeLesson(L, lang())
    const mm = $('#meta-minutes'), ml = $('#meta-level')
    if (mm) mm.textContent = `${L.minutes} ${T.minutes}`
    if (ml) ml.textContent = T[L.level] ?? L.level ?? T.beginner
    scene = new Scene($('#sim'))
    const first = Math.min(Math.max(0, Math.floor(progress.get(id))), L.steps.length - 1)
    renderStepper()
    applyStep(first)
    loop()
  })

  function renderStepper() {
    const el = $('#stepper')
    el.innerHTML = lesson.steps.map((S, i) =>
      `<button class="step-pill chapter-${esc(S.chapter)}" data-step="${i}" id="step-tab-${i}" role="tab" aria-selected="false" aria-controls="step-card" tabindex="-1" title="${esc(S.title)}">
        <span class="step-pill__num">${i + 1}</span>
        <span class="step-pill__short">${esc(S.short ?? '')}</span>
      </button>`).join('')
    for (const btn of el.querySelectorAll('[data-step]'))
      btn.onclick = () => applyStep(+btn.dataset.step)
    el.onkeydown = e => {
      const keys = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }
      if (!(e.key in keys)) return
      e.preventDefault()
      const n = lesson.steps.length
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1
        : (stepIdx + keys[e.key] + n) % n
      applyStep(next)
      app.querySelector(`#step-tab-${next}`)?.focus()
    }
  }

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
        return live ? { ...live, ...e } : e
      })
      const links = spec.links.map(l => ({ ...l, active: l.when ? !!l.when(world) : true }))
      scene.sync(specs, links)
      scene.frame(dt, world)
      renderMetrics(cur)
    }
    raf = requestAnimationFrame(loop)
  }

  function applyStep(i) {
    if (!lesson) return
    i = Math.min(Math.max(0, i), lesson.steps.length - 1)
    stepIdx = i
    const S = lesson.steps[i]
    const ch = T.chapters[S.chapter] ?? S.chapter
    const chap = $('#chap')
    chap.textContent = ch
    chap.className = `chapter-tag chapter-${S.chapter}`
    $('#steptitle').textContent = S.title
    $('#stepbody').innerHTML = S.body.map(p => `<p>${rich(p)}</p>`).join('')
    const co = $('#callout')
    if (S.callout) {
      co.hidden = false
      co.className = `callout ${S.callout.kind}`
      co.innerHTML = rich(S.callout.text)
    } else {
      co.hidden = true
      co.className = 'callout'
      co.innerHTML = ''
    }
    const changes = S.changes ?? []
    $('#changes-wrap').hidden = changes.length === 0
    $('#changes').innerHTML = changes.map(c => `<li>${rich(c)}</li>`).join('')
    $('#goals').innerHTML = lesson.goals.map(g =>
      `<li class="${i + 1 >= g.step ? 'done' : ''}">${rich(g.text)}</li>`).join('')
    $('#pos').textContent = `${T.step} ${i + 1} ${T.of} ${lesson.steps.length}`
    $('#prev').disabled = i === 0
    const nextBtn = $('#next')
    const lastStep = i === lesson.steps.length - 1
    nextBtn.innerHTML = lastStep
      ? `${ICON_CHECK}<span>${esc(nextLesson(id)?.ready ? T.nextLesson : T.finish)}</span>`
      : esc(T.nextStep)
    $('#step-card')?.setAttribute('aria-labelledby', `step-tab-${i}`)

    for (const btn of app.querySelectorAll('#stepper [data-step]')) {
      const on = +btn.dataset.step === i
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-selected', on ? 'true' : 'false')
      btn.tabIndex = on ? 0 : -1
    }
    const activePill = app.querySelector('#stepper .step-pill.is-active')
    const strip = $('#stepper')
    if (activePill && strip && strip.scrollWidth > strip.clientWidth) {
      strip.scrollTo({
        left: activePill.offsetLeft - (strip.clientWidth - activePill.offsetWidth) / 2,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      })
    }
    const card = $('#step-card')
    card.classList.remove('is-entering')
    void card.offsetWidth
    card.classList.add('is-entering')

    world = (S.world ?? lesson.makeWorld)()
    S.run?.(world)
    progress.set(id, i)
    try { localStorage.setItem('sc:last', JSON.stringify(id)) } catch {}
    lastMetricsKey = ''
    lastMetricsJson = ''
    const metrics = $('#metrics')
    if (metrics) metrics.innerHTML = ''

    const pct = readyTotal ? Math.min(100, Math.round((progress.totalPct() / readyTotal) * 100)) : 0
    const sp = $('#sidebar-pct'), sb = $('#sidebar-bar'), sc = $('#sidebar-count')
    if (sp) sp.textContent = `${pct}%`
    if (sb) sb.style.width = `${pct}%`
    if (sc) sc.textContent = `${progress.totalPct()}/${readyTotal} ${T.lessonsWord}`
  }

  function renderMetrics(cur) {
    if (!cur.metrics) {
      if (lastMetricsJson !== '[]') { $('#metrics').innerHTML = ''; lastMetricsJson = '[]'; lastMetricsKey = '' }
      return
    }
    const next = cur.metrics(world)
    const key = `${stepIdx}:${document.documentElement.dataset.lang}`
    const json = JSON.stringify(next)
    if (key === lastMetricsKey && json === lastMetricsJson) return
    lastMetricsKey = key
    lastMetricsJson = json
    $('#metrics').innerHTML = next.map(m =>
      `<div class="metric"><div class="k">${esc(T.metrics[m.k] ?? m.k)}</div><div class="v ${esc(m.cls ?? '')}">${esc(m.v)}</div></div>`).join('')
  }

  $('#next').onclick = () => {
    if (!lesson) return
    if (stepIdx < lesson.steps.length - 1) applyStep(stepIdx + 1)
    else {
      const nxt = nextLesson(id)
      if (nxt?.ready) go(`#/lesson/${nxt.id}`)
      else go('#/map')
    }
  }
  $('#prev').onclick = () => lesson && stepIdx > 0 && applyStep(stepIdx - 1)

  const cleanup = () => {
    running = false
    cancelAnimationFrame(raf)
    scene?.destroy?.()
    renderLesson._gen = null
  }
  renderLesson._cleanup = cleanup
  return cleanup
}

// ─── sandbox (S4: free-play plant) ───────────────────────────────────────────
// The plant world survives a UI re-render (language switch, route bounce) so
// the learner's manual state, level, spills and counters are not reset.
let sandboxWorld = null

function renderSandbox() {
  const T = t()
  if (renderSandbox._cleanup) renderSandbox._cleanup()
  app.innerHTML = `
    <div class="shell">
      ${headerHtml('sandbox')}
      <div class="sandbox-layout">
        <aside class="sb-side">
          <div class="sb-head">
            <span class="chapter-tag chapter-technique">${esc(T.sb.tag)}</span>
            <h1>${esc(T.sb.title)}</h1>
            <p>${esc(T.sb.intro)}</p>
          </div>

          <section class="sb-card">
            <div class="sb-card__title">${esc(T.sb.controls)}</div>
            <div class="sb-group">
              <div class="sb-label">${esc(T.sb.mode)}</div>
              <div class="sb-row">
                <button id="mode-auto" class="sb-mode" aria-pressed="false">${esc(T.sb.auto)}</button>
                <button id="mode-manual" class="sb-mode" aria-pressed="false">${esc(T.sb.manual)}</button>
              </div>
            </div>
            <div class="sb-group">
              <button id="sb-pump" class="sb-toggle" aria-pressed="false"></button>
            </div>
            <div class="sb-group">
              <label class="sb-label" for="sb-valve">${esc(T.sb.valve)} <span id="sb-valve-v" aria-live="polite"></span></label>
              <input type="range" id="sb-valve" min="0" max="100" step="5">
            </div>
            <div class="sb-group">
              <label class="sb-label" for="sb-lo">${esc(T.sb.lo)} <span id="sb-lo-v" aria-live="polite"></span></label>
              <input type="range" id="sb-lo" min="5" max="85" step="5">
              <label class="sb-label" for="sb-hi">${esc(T.sb.hi)} <span id="sb-hi-v" aria-live="polite"></span></label>
              <input type="range" id="sb-hi" min="10" max="95" step="5">
            </div>
            <div class="sb-group">
              <div class="sb-label">${esc(T.sb.faults)}</div>
              <div class="sb-row sb-faults">
                <button data-fault="relayStuck" aria-pressed="false">${esc(T.sb.relayStuck)}</button>
                <button data-fault="pumpDead" aria-pressed="false">${esc(T.sb.pumpDead)}</button>
                <button data-fault="sensorStuck" aria-pressed="false">${esc(T.sb.sensorStuck)}</button>
                <button data-fault="valveStuck" aria-pressed="false">${esc(T.sb.valveStuck)}</button>
              </div>
            </div>
            <div class="sb-group sb-row">
              <button class="btn btn--primary" id="sb-reset">${esc(T.sb.reset)}</button>
            </div>
          </section>

          <section class="sb-card sb-card--tip">
            <div class="sb-card__title">${esc(T.sb.tips)}</div>
            <p class="sb-hint">${esc(T.sb.hint)}</p>
          </section>
        </aside>

        <main class="sb-main">
          <div class="stage-wrap">
            <div class="stage-head">
              <span class="live-dot"></span>
              <span>${esc(T.sb.status)}</span>
            </div>
            <div class="stage" id="stage">
              <div class="metrics" id="metrics"></div>
              <div class="simwrap" id="sim"></div>
            </div>
          </div>
        </main>
      </div>
    </div>`

  wireHeader()

  const scene = new Scene($('#sim'))
  let world = sandboxWorld ?? makeSandbox()
  sandboxWorld = world
  let raf, running = true, lastT = 0
  let uiKey = ''
  let lastMetricsKey = '', lastMetricsJson = ''

  function syncControls() {
    const sb = world.sb
    const P = world.byName('P101')
    const key = JSON.stringify([sb.mode, sb.lo, sb.hi, sb.valveTarget, sb.pumpDead, sb.relayStuck, sb.sensorStuck, sb.valveStuck, P.running])
    if (key === uiKey) return
    uiKey = key
    const mA = $('#mode-auto'), mM = $('#mode-manual')
    if (sb.mode === 'auto') { mA.classList.add('on'); mA.setAttribute('aria-pressed', 'true') }
    else { mA.classList.remove('on'); mA.setAttribute('aria-pressed', 'false') }
    if (sb.mode === 'manual') { mM.classList.add('on'); mM.setAttribute('aria-pressed', 'true') }
    else { mM.classList.remove('on'); mM.setAttribute('aria-pressed', 'false') }
    const pumpBtn = $('#sb-pump')
    pumpBtn.textContent = `${T.sb.pump}: ${P.running ? T.sb.on : T.sb.off}`
    pumpBtn.classList.toggle('on', P.running)
    pumpBtn.setAttribute('aria-pressed', P.running ? 'true' : 'false')
    pumpBtn.disabled = sb.mode !== 'manual' || sb.pumpDead
    $('#sb-valve').value = String(sb.valveTarget)
    $('#sb-valve-v').textContent = `${Math.round(sb.valveTarget)}%`
    $('#sb-lo').value = String(Math.round(sb.lo * 100))
    $('#sb-lo-v').textContent = `${Math.round(sb.lo * 100)}%`
    $('#sb-hi').value = String(Math.round(sb.hi * 100))
    $('#sb-hi-v').textContent = `${Math.round(sb.hi * 100)}%`
    for (const btn of app.querySelectorAll('[data-fault]')) {
      const on = !!sb[btn.dataset.fault]
      btn.classList.toggle('on', on)
      btn.setAttribute('aria-pressed', on ? 'true' : 'false')
    }
  }

  function renderMetrics() {
    const next = sandboxMetrics(world)
    const key = document.documentElement.dataset.lang
    const json = JSON.stringify(next)
    if (key === lastMetricsKey && json === lastMetricsJson) return
    lastMetricsKey = key
    lastMetricsJson = json
    $('#metrics').innerHTML = next.map(m =>
      `<div class="metric"><div class="k">${esc(T.metrics[m.k] ?? m.k)}</div><div class="v ${esc(m.cls ?? '')}">${esc(m.v)}</div></div>`).join('')
  }

  $('#mode-auto').onclick = () => { applyControl(world, { mode: 'auto' }); syncControls() }
  $('#mode-manual').onclick = () => { applyControl(world, { mode: 'manual' }); syncControls() }
  $('#sb-pump').onclick = () => {
    applyControl(world, { pumpOn: !world.byName('P101').running })
    syncControls()
  }
  $('#sb-valve').oninput = e => { applyControl(world, { valve: +e.target.value }); syncControls() }
  $('#sb-lo').oninput = e => { applyControl(world, { lo: +e.target.value / 100 }); syncControls() }
  $('#sb-hi').oninput = e => { applyControl(world, { hi: +e.target.value / 100 }); syncControls() }
  for (const btn of app.querySelectorAll('[data-fault]'))
    btn.onclick = () => {
      const k = btn.dataset.fault
      applyControl(world, { [k]: !world.sb[k] })
      syncControls()
    }
  $('#sb-reset').onclick = () => {
    world = sandboxWorld = makeSandbox()
    uiKey = ''
    lastMetricsKey = ''
    lastMetricsJson = ''
    $('#metrics').innerHTML = ''
    syncControls()
  }

  syncControls()

  function loop(ts = 0) {
    if (!running) return
    const dt = Math.min(0.05, (ts - lastT) / 1000 || 0.016)
    lastT = ts
    if (!document.contains($('#sim'))) { running = false; return }
    world.step(dt)
    const spec = sandboxScene(world)
    const specs = spec.entities.map(e => {
      const live = world.byName(e.id)
      return live ? { ...live, ...e } : e
    })
    const links = spec.links.map(l => ({ ...l, active: l.when ? !!l.when(world) : true }))
    scene.sync(specs, links)
    scene.frame(dt, world)
    renderMetrics()
    syncControls()
    raf = requestAnimationFrame(loop)
  }
  loop()

  const cleanup = () => {
    running = false
    cancelAnimationFrame(raf)
    scene.destroy()
  }
  renderSandbox._cleanup = cleanup
}

boot()
