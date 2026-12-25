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
    <radialGradient id="hero-glow" cx="50%" cy="46%" r="58%">
      <stop offset="0%" class="ha-glow-a"/><stop offset="100%" class="ha-glow-b"/>
    </radialGradient>
  </defs>
  <rect class="ha-backdrop" x="0" y="0" width="560" height="520" fill="url(#hero-glow)"/>
  <g class="ha-slab">
  <polygon class="ha-pad-left" points="33.8,280.8 346.9,437.4 346.9,454 33.8,297.4"/><polygon class="ha-pad-right" points="346.9,437.4 526.2,347.7 526.2,364.3 346.9,454"/><polygon class="ha-pad-top" points="33.8,280.8 346.9,437.4 526.2,347.7 213.1,191.1"/>
  <path class="ha-grid" d="M 252.6 210.9 L 73.3 300.6"/>
  <path class="ha-grid" d="M 292.2 230.6 L 112.8 320.3"/>
  <path class="ha-grid" d="M 331.7 250.4 L 152.3 340.1"/>
  <path class="ha-grid" d="M 371.2 270.2 L 191.8 359.8"/>
  <path class="ha-grid" d="M 410.7 289.9 L 231.4 379.6"/>
  <path class="ha-grid" d="M 450.2 309.7 L 270.9 399.4"/>
  <path class="ha-grid" d="M 489.8 329.4 L 310.4 419.1"/>
  <path class="ha-grid" d="M 173.6 210.9 L 486.7 367.4"/>
  <path class="ha-grid" d="M 134.1 230.6 L 447.2 387.2"/>
  <path class="ha-grid" d="M 94.6 250.4 L 407.7 407"/>
  <path class="ha-grid" d="M 55 270.2 L 368.2 426.7"/>
  <path class="ha-edge-soft" d="M 33.8 280.8 L 213.1 191.1 L 526.2 347.7 L 526.2 364.3 L 346.9 454 L 33.8 297.4 Z M 33.8 280.8 L 346.9 437.4 L 526.2 347.7 M 346.9 437.4 L 346.9 454"/>
  </g>
  <g class="ha-pump">
  <polygon class="ha-pbase-left" points="100.6,253.3 141.7,273.8 141.7,283.1 100.6,262.6"/><polygon class="ha-pbase-right" points="141.7,273.8 178.2,255.6 178.2,264.8 141.7,283.1"/><polygon class="ha-pbase-top" points="100.6,253.3 141.7,273.8 178.2,255.6 137.1,235.1"/><path class="ha-edge-slim" d="M 100.6 253.3 L 137.1 235.1 L 178.2 255.6 L 178.2 264.8 L 141.7 283.1 L 100.6 262.6 Z M 100.6 253.3 L 141.7 273.8 L 178.2 255.6 M 141.7 273.8 L 141.7 283.1"/>
  <polygon class="ha-pbody-left" points="109.8,208.9 141.7,224.9 141.7,269.3 109.8,253.3"/><polygon class="ha-pbody-right" points="141.7,224.9 169,211.2 169,255.6 141.7,269.3"/><polygon class="ha-pbody-top" points="109.8,208.9 141.7,224.9 169,211.2 137.1,195.2"/><path class="ha-edge" d="M 109.8 208.9 L 137.1 195.2 L 169 211.2 L 169 255.6 L 141.7 269.3 L 109.8 253.3 Z M 109.8 208.9 L 141.7 224.9 L 169 211.2 M 141.7 224.9 L 141.7 269.3"/>
  <circle class="ha-face" cx="126" cy="239" r="12.5"/>
  <g class="ha-rotor"><path class="ha-blade" d="M 126 239 l 0 -8.6 M 126 239 l 7.4 4.3 M 126 239 l -7.4 4.3"/><circle class="ha-hub" cx="126" cy="239" r="2.6"/></g>
  </g>
  <g class="ha-tank">
  <polygon class="ha-pl-left" points="219.2,276.1 283,308 283,317.3 219.2,285.4"/><polygon class="ha-pl-right" points="283,308 340.8,279.2 340.8,288.4 283,317.3"/><polygon class="ha-pl-top" points="219.2,276.1 283,308 340.8,279.2 277,247.2"/><path class="ha-edge-slim" d="M 219.2 276.1 L 277 247.2 L 340.8 279.2 L 340.8 288.4 L 283 317.3 L 219.2 285.4 Z M 219.2 276.1 L 283 308 L 340.8 279.2 M 283 308 L 283 317.3"/>
  <polygon class="ha-wall" points="225.3,130 283,158.8 283,305 225.3,276.1"/>
  <polygon class="ha-wall-r" points="283,158.8 334.7,133 334.7,279.2 283,305"/>
  <polygon class="ha-liquid" points="225.3,187.3 283,216.2 283,305 225.3,276.1"/>
  <polygon class="ha-liquid-r" points="283,216.2 334.7,190.3 334.7,279.2 283,305"/>
  <path class="ha-waterline" d="M 225.3 187.3 L 283 216.2 L 334.7 190.3"/>
  <polygon class="ha-tank-top" points="225.3,130 283,158.8 334.7,133 277,104.1"/>
  <path class="ha-seam" d="M 225.3 167 L 283 195.8 L 334.7 170"/>
  <path class="ha-seam" d="M 225.3 146.6 L 283 175.5 L 334.7 149.6"/>
  <path class="ha-edge" d="M 225.3 130 L 277 104.1 L 334.7 133 L 334.7 279.2 L 283 305 L 225.3 276.1 Z M 225.3 130 L 283 158.8 L 334.7 133 M 283 158.8 L 283 305"/>
  <ellipse class="ha-hatch" cx="280" cy="131.5" rx="13.4" ry="6.7"/>
  <ellipse class="ha-hatch-in" cx="280" cy="131.5" rx="6.2" ry="3.1"/>
  <ellipse class="ha-sbase" cx="272.4" cy="115.5" rx="6.4" ry="3.2"/>
  <path class="ha-stem" d="M 272.4 115.5 L 272.4 85.9"/>
  <circle class="ha-sdot" cx="272.4" cy="85.9" r="5.6"/>
  <circle class="ha-shine" cx="270.7" cy="84" r="1.8"/>
  <circle class="ha-pulse" cx="272.4" cy="85.9" r="9.6"/>
  </g>
  <g class="ha-pipes"><path class="ha-pipe-case" d="M 147 206.2 L 147 86 L 178.9 70 L 258.7 109.9 L 258.7 128.4"/><path class="ha-pipe" d="M 147 206.2 L 147 86 L 178.9 70 L 258.7 109.9 L 258.7 128.4"/></g>
  <ellipse class="ha-coll" cx="147" cy="206.2" rx="7.6" ry="3.8"/>
  <ellipse class="ha-coll" cx="258.7" cy="128.4" rx="8.4" ry="4.2"/>
  <path class="ha-flange" d="M 218.8 85.8 L 210.4 90"/>
  <g class="ha-plc">
  <polygon class="ha-plc-left" points="403.1,190.5 439.6,208.8 439.6,327.2 403.1,308.9"/><polygon class="ha-plc-right" points="439.6,208.8 451.8,202.7 451.8,321.1 439.6,327.2"/><polygon class="ha-plc-top" points="403.1,190.5 439.6,208.8 451.8,202.7 415.3,184.4"/><path class="ha-edge" d="M 403.1 190.5 L 415.3 184.4 L 451.8 202.7 L 451.8 321.1 L 439.6 327.2 L 403.1 308.9 Z M 403.1 190.5 L 439.6 208.8 L 451.8 202.7 M 439.6 208.8 L 439.6 327.2"/>
  <polygon class="ha-scr" points="406.9,203.5 435.8,218 435.8,258.7 406.9,244.2"/>
  <path class="ha-code" d="M 410.7 214.7 L 429.7 224.2"/>
  <path class="ha-code" d="M 410.7 223 L 422.9 229.1"/>
  <path class="ha-code" d="M 410.7 231.3 L 426.7 239.3"/>
  <path class="ha-port-case" d="M 410 265.2 L 410 255.9 M 415.3 267.8 L 415.3 258.6 M 420.6 270.5 L 420.6 261.2 M 425.9 273.1 L 425.9 263.9"/>
  <path class="ha-port" d="M 410 265.2 L 410 255.9 M 415.3 267.8 L 415.3 258.6 M 420.6 270.5 L 420.6 261.2 M 425.9 273.1 L 425.9 263.9"/>
  <circle class="ha-led" cx="431.2" cy="222.2" r="2.4"/>
  </g>
  <g class="ha-hmi">
  <polygon class="ha-hmi-left" points="457.8,208.6 500.4,229.9 500.4,357.6 457.8,336.3"/><polygon class="ha-hmi-right" points="500.4,229.9 512.6,223.8 512.6,351.5 500.4,357.6"/><polygon class="ha-hmi-top" points="457.8,208.6 500.4,229.9 512.6,223.8 470,202.5"/><path class="ha-edge" d="M 457.8 208.6 L 470 202.5 L 512.6 223.8 L 512.6 351.5 L 500.4 357.6 L 457.8 336.3 Z M 457.8 208.6 L 500.4 229.9 L 512.6 223.8 M 500.4 229.9 L 500.4 357.6"/>
  <polygon class="ha-scr-hmi" points="462.4,223.9 495.8,240.6 495.8,283.1 462.4,266.4"/>
  <path class="ha-spark" d="M 466.2 256.3 L 470.8 247.5 L 475.3 256.2 L 479.9 242.8 L 484.4 252.5 L 489 241.8 L 492.5 250"/>
  <circle class="ha-led-2" cx="491.3" cy="242" r="2.4"/>
  <polygon class="ha-strip" points="462.4,269.7 495.8,286.5 495.8,292.4 462.4,275.7"/>
  </g>
  <g class="ha-post"><polygon class="ha-post-left" points="379.7,328.3 386.4,331.6 386.4,351 379.7,347.7"/><polygon class="ha-post-right" points="386.4,331.6 393.1,328.3 393.1,347.7 386.4,351"/><polygon class="ha-post-top" points="379.7,328.3 386.4,331.6 393.1,328.3 386.4,324.9"/><path class="ha-edge-slim" d="M 379.7 328.3 L 386.4 324.9 L 393.1 328.3 L 393.1 347.7 L 386.4 351 L 379.7 347.7 Z M 379.7 328.3 L 386.4 331.6 L 393.1 328.3 M 386.4 331.6 L 386.4 351"/></g>
  <g class="ha-pipes"><path class="ha-pipe-case" d="M 301.3 282.9 L 386.4 325.5 L 340.8 348.3 L 340.8 274.3 L 305.8 291.8"/><path class="ha-pipe" d="M 301.3 282.9 L 386.4 325.5 L 340.8 348.3 L 340.8 274.3 L 305.8 291.8"/></g>
  <path class="ha-flange" d="M 306.2 280.5 L 296.4 285.4"/>
  <path class="ha-flange" d="M 363.9 309.4 L 354.1 314.3"/>
  <path class="ha-flange" d="M 367 340.1 L 357.2 335.2"/>
  <path class="ha-flange" d="M 335.9 312.5 L 345.7 317.4"/>
  <g class="ha-valve"><polygon class="ha-vl" points="354.5,307.2 369.7,314.8 369.7,342.6 354.5,335"/><polygon class="ha-vr" points="369.7,314.8 391,304.2 391,331.9 369.7,342.6"/><polygon class="ha-vtop" points="354.5,307.2 369.7,314.8 391,304.2 375.8,296.6"/><path class="ha-edge" d="M 354.5 307.2 L 375.8 296.6 L 391 304.2 L 391 331.9 L 369.7 342.6 L 354.5 335 Z M 354.5 307.2 L 369.7 314.8 L 391 304.2 M 369.7 314.8 L 369.7 342.6"/>
  <path class="ha-vstem" d="M 372.7 305.7 L 372.7 282.6"/>
  </g>
  <ellipse class="ha-wheel" cx="372.7" cy="282.6" rx="13.2" ry="6.6"/>
  <path class="ha-spoke" d="M 363.3 277.9 L 382.1 287.3 M 382.1 277.9 L 363.3 287.3"/>
  <circle class="ha-hub" cx="372.7" cy="282.6" r="2.3"/>
  <g class="ha-conv">
  <polygon class="ha-cv-left" points="255.7,357.4 346.9,403 346.9,425.2 255.7,379.6"/><polygon class="ha-cv-right" points="346.9,403 377.3,387.8 377.3,410 346.9,425.2"/><polygon class="ha-cv-top" points="255.7,357.4 346.9,403 377.3,387.8 286.1,342.2"/><path class="ha-edge" d="M 255.7 357.4 L 286.1 342.2 L 377.3 387.8 L 377.3 410 L 346.9 425.2 L 255.7 379.6 Z M 255.7 357.4 L 346.9 403 L 377.3 387.8 M 346.9 403 L 346.9 425.2"/>
  <path class="ha-slat" d="M 292.9 347.9 L 267.1 360.8"/>
  <path class="ha-slat" d="M 302 352.5 L 276.2 365.4"/>
  <path class="ha-slat" d="M 311.2 357 L 285.3 369.9"/>
  <path class="ha-slat" d="M 320.3 361.6 L 294.4 374.5"/>
  <path class="ha-slat" d="M 329.4 366.1 L 303.6 379.1"/>
  <path class="ha-slat" d="M 338.5 370.7 L 312.7 383.6"/>
  <path class="ha-slat" d="M 347.6 375.3 L 321.8 388.2"/>
  <path class="ha-slat" d="M 356.8 379.8 L 330.9 392.7"/>
  <path class="ha-slat" d="M 365.9 384.4 L 340 397.3"/>
  <polygon class="ha-belt-stripe" points="260.2,366.3 342.3,407.4 342.3,413.7 260.2,372.6"/>
  </g>
  <path class="ha-bottle" d="M 277.3 355.5 L 277.3 327 Q 277.3 323.6 279.9 321 L 279.9 315.5 L 284.7 315.5 L 284.7 321 Q 287.3 323.6 287.3 327 L 287.3 355.5 Z"/>
  <rect class="ha-bliq" x="278.4" y="327.6" width="7.8" height="26.3" rx="1.2"/>
  <rect class="ha-bcap" x="278.9" y="311.1" width="6.8" height="5" rx="1.4"/>
  <path class="ha-bottle" d="M 296.3 365 L 296.3 336.5 Q 296.3 333.1 298.9 330.5 L 298.9 325 L 303.7 325 L 303.7 330.5 Q 306.3 333.1 306.3 336.5 L 306.3 365 Z"/>
  <rect class="ha-bliq" x="297.4" y="348.1" width="7.8" height="15.3" rx="1.2"/>
  <path class="ha-bottle" d="M 315.3 374.5 L 315.3 346 Q 315.3 342.6 317.9 340 L 317.9 334.5 L 322.7 334.5 L 322.7 340 Q 325.3 342.6 325.3 346 L 325.3 374.5 Z"/>
  <path class="ha-bottle" d="M 334.3 384 L 334.3 355.5 Q 334.3 352.1 336.9 349.5 L 336.9 344 L 341.7 344 L 341.7 349.5 Q 344.3 352.1 344.3 355.5 L 344.3 384 Z"/>
  <path class="ha-bottle" d="M 353.3 393.5 L 353.3 365 Q 353.3 361.6 355.9 359 L 355.9 353.5 L 360.7 353.5 L 360.7 359 Q 363.3 361.6 363.3 365 L 363.3 393.5 Z"/>
  <path class="ha-nozzle" d="M 301.3 301.1 L 301.3 315.9"/>
  <ellipse class="ha-ntip" cx="301.3" cy="315.9" rx="3.4" ry="1.7"/>
  <circle class="ha-drop" cx="301.3" cy="319.6" r="2.1"/>
  <g class="ha-filler"><polygon class="ha-fh-left" points="287.6,281 302.8,288.6 302.8,303.4 287.6,295.8"/><polygon class="ha-fh-right" points="302.8,288.6 315,282.5 315,297.3 302.8,303.4"/><polygon class="ha-fh-top" points="287.6,281 302.8,288.6 315,282.5 299.8,274.9"/><path class="ha-edge" d="M 287.6 281 L 299.8 274.9 L 315 282.5 L 315 297.3 L 302.8 303.4 L 287.6 295.8 Z M 287.6 281 L 302.8 288.6 L 315 282.5 M 302.8 288.6 L 302.8 303.4"/></g>
  <ellipse class="ha-ncoll" cx="301.3" cy="303.7" rx="4.8" ry="2.4"/>
  <path class="ha-wire-case" d="M 278.2 83 L 308.9 67.7 L 430.5 128.5 L 430.5 195.1"/><path class="ha-wire" d="M 278.2 83 L 308.9 67.7 L 430.5 128.5 L 430.5 195.1"/>
  <path class="ha-wire-case" d="M 438.1 201.9 L 438.1 185.3 L 473 202.7 L 473 210.1"/><path class="ha-wire" d="M 438.1 201.9 L 438.1 185.3 L 473 202.7 L 473 210.1"/>
  <circle class="ha-term" cx="430.5" cy="195.1" r="2.6"/>
  <circle class="ha-term" cx="438.1" cy="201.9" r="2.2"/>
  <circle class="ha-term" cx="473" cy="210.1" r="2.2"/>
  <circle class="ha-pkt-data" cx="381.8" cy="104.2" r="3"/>
  <circle class="ha-pkt" cx="455.6" cy="194" r="2.7"/>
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
