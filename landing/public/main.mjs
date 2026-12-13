import { advance, approach, chapter, layers, passProgress, receiptProgress } from './scroll.mjs'
import { alpine } from './alpine.mjs'
import { setupTokens } from './tokens.mjs'
import { setupFilm } from './film.mjs'
import { estimate, openingPrice, rewardSnapshots } from './loan.mjs'
import { duration as transferDuration, transferAt } from './transfer.mjs'
import { sculpture } from './sculpt.mjs'
import { ease } from './weave.mjs'
import { landscape } from './relief.mjs'
import { animateValue, slideIn, setupRewardRibbon } from './motion.mjs'
const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)]
const root = document.documentElement
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const manual = matchMedia(
  '(prefers-reduced-motion: reduce), (max-height: 545px), (max-width: 720px) and (max-height: 615px)',
)
const menu = $('.menu'),
  nav = $('#nav'),
  movie = $('#movie')
let paused = false,
  borrow = false
function menuOpen(value) {
  nav.classList.toggle('open', value)
  menu.setAttribute('aria-expanded', String(value))
}
document.addEventListener('click', (event) =>
  menuOpen(menu.contains(event.target) && !nav.classList.contains('open')),
)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && nav.classList.contains('open')) {
    menuOpen(false)
    menu.focus()
  }
})
$('header').addEventListener('focusout', (event) => {
  if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget) menuOpen(false)
})
const syncPreviews = setupFilm(movie, reduced, () => paused, schedule)

const claim = $('.claim')
const lender = claim.innerHTML
const borrower =
  '<h1>Borrow USDCx<br><em>Keep your vote</em></h1><p>Lock ADA without selling it. Your lender gets a share of its <strong>staking rewards</strong>.</p>'
for (const b of all('.choose button'))
  b.onclick = () => {
    if (root.dataset.side === b.dataset.role) return
    root.dataset.side = b.dataset.role
    borrow = b.dataset.role === 'borrow'
    const url = new URL(location.href)
    if (borrow) url.searchParams.set('side', 'borrow')
    else url.searchParams.delete('side')
    history.replaceState(history.state, '', url)
    for (const item of all('.choose button')) item.setAttribute('aria-pressed', String(item === b))
    claim.innerHTML = borrow ? borrower : lender
    journey.chooseSide(borrow)
    $('#start span').textContent = borrow ? 'Borrow USDCx' : 'Lend USDCx'
    $('#start').href = $('[data-app]').href = borrow ? 'app/' : 'app/lend'
    if (!reduced.matches && !paused) {
      slideIn(claim, borrow ? 1 : -1)
      slideIn($('#start span'), borrow ? 1 : -1, 40)
    }
    schedule()
  }
const pause = $('.motion'),
  pauseIcon = pause.innerHTML
pause.onclick = () => {
  paused = !paused
  root.classList.toggle('paused', paused)
  syncPreviews()
  pause.innerHTML = paused ? '<svg><use href="#play"/></svg>' : pauseIcon
  pause.title = paused ? 'Resume motion' : 'Pause motion'
  pause.setAttribute('aria-label', pause.title)
  schedule()
}

// Identify the configured test asset without implying a live USDCx market.
function openAssets() {
  const details = $('#assets')
  details.open = true
  details.querySelector('summary').focus({ preventScroll: true })
}
$('.asset-help').addEventListener('click', openAssets)
if (location.hash === '#assets') openAssets()
window.addEventListener('hashchange', () => {
  if (location.hash === '#assets') openAssets()
})

// Loan simulator
const formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const number = (n) => formatter.format(n)
const usdcx = (n) => number(n) + '\u00a0USDCx'
const price = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
$('#opening-price').textContent = price.format(openingPrice) + ' USDCx'
const pick = (n) => $('input[name="' + n + '"]:checked').value
const amount = $('#amount'),
  shock = $('#shock'),
  readout = $('.readout')
const minMove = Number(shock.min)
const maxMove = Number(shock.max)
const principal = () =>
  /^([0-9]+|[0-9]{1,3}(,[0-9]{3})+)$/.test(amount.value.trim())
    ? Number(amount.value.replaceAll(',', ''))
    : NaN
setupRewardRibbon($('.reward-strands'))
let lastStatus
function update(event) {
  const p = principal(),
    ratio = +pick('ratio'),
    days = +pick('term'),
    percent = +shock.value,
    paid = pick('status') === 'paid'
  $('#pct').value = (percent < 0 ? '−' : percent > 0 ? '+' : '') + Math.abs(percent) + '%'
  shock.style.setProperty('--progress', (100 * (percent - minMove)) / (maxMove - minMove) + '%')
  shock.setAttribute('aria-valuetext', percent + ' percent')
  const ok = Number.isInteger(p) && p >= 100 && p <= 1e6
  amount.setAttribute('aria-invalid', String(!ok))
  readout.hidden = !ok
  $('#empty').hidden = ok
  $('.math').hidden = !ok
  if (!ok) {
    lastStatus = undefined
    return
  }
  const moved = event?.target
  const canMove = !paused && !reduced.matches
  const duration = canMove && lastStatus !== undefined && moved?.type === 'radio' ? 220 : 0
  const out = estimate(p, ratio, days, percent)
  const { ada, termPrice, value, coverage, shortfall, gross, fee, net } = out
  // The meter starts at zero collateral value, even at the slider's lowest price.
  // Its white tick always marks 100% coverage of the loan.
  const maxCoverage = (ratio * (100 + maxMove)) / 100
  readout.style.setProperty('--now', (100 * coverage) / maxCoverage + '%')
  readout.classList.toggle('direct', duration === 0)
  readout.style.setProperty('--principal', 10000 / maxCoverage + '%')
  readout.classList.toggle('under', shortfall > 0)
  $('#final-value').textContent = number(ada) + ' ADA'
  animateValue($('#value'), ada, duration, number)
  $('#unit-price').textContent = '1 ADA = ' + price.format(termPrice) + ' USDCx'
  $('#term-value').textContent = usdcx(value)
  $('#take-example').href = 'app/lend?' + new URLSearchParams({ amount: p, ratio, days })
  $('#cover').textContent = number(coverage) + '% of loan'
  $('#marker').textContent = usdcx(p) + ' loan'
  const adaText = (n) =>
    Math.abs(n) > 0 && Math.abs(n) < 0.01 ? '<0.01\u00a0ADA' : number(Math.abs(n)) + '\u00a0ADA'
  const repayment = usdcx(p)
  const rewardText =
    net <= 0
      ? 'The minimum fee consumes the estimated rewards.'
      : 'Earns a share of the borrower’s ADA staking rewards.'
  const showNet = net > 0
  $('.income').classList.toggle('no-income', !showNet)
  $('#earned-label').textContent = 'Estimated net staking rewards of ' + adaText(net)
  animateValue($('#earned'), Math.max(0, net), showNet ? duration : 0, (n) => '≈ ' + adaText(n))
  $('#l-out').textContent = paid
    ? 'Gets ' + repayment + ' back. ' + rewardText
    : 'Can claim ' +
      adaText(ada) +
      ' after grace. ' +
      (shortfall ? 'That’s ' + usdcx(shortfall) + ' short before rewards.' : rewardText)
  $('#b-out').textContent = paid
    ? 'Repays ' + repayment + ' to unlock ' + adaText(ada) + '.'
    : 'Loses the right to recover ' + adaText(ada) + ' after the grace period.'
  if (lastStatus !== undefined && paid !== lastStatus && canMove) {
    all('.settle').forEach((el, i) => slideIn(el, paid ? -1 : 1, i * 40))
  }
  lastStatus = paid
  $('#gross').textContent = adaText(gross)
  $('#fee').textContent = '−' + adaText(fee)
  $('#net-title').textContent = net < 0 ? 'Lender covers' : 'Lender receives'
  $('#net').textContent = adaText(net)
  $('.ledger').classList.toggle('deficit', net < 0)
  $('#basis').textContent = days + ' days at an assumed 2.1% a year.'
  $('#calculation').textContent = adaText(ada) + ' × 2.1% × ' + days + '/365'
  $('#collateral-math').textContent =
    repayment + ' × ' + ratio + '% ÷ (' + price.format(openingPrice) + ' USDCx per ADA) ≈ ' + adaText(ada)
}
$('.inputs').addEventListener('input', update)
$('.results').addEventListener('input', update)
amount.addEventListener('focus', () => {
  if (Number.isFinite(principal())) amount.value = String(principal())
})
amount.addEventListener('blur', () => {
  if (amount.getAttribute('aria-invalid') === 'false') amount.value = number(principal())
})
amount.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') amount.blur()
})
window.addEventListener('pageshow', update)
update()

// Banknote line engravings
for (const [i, seal] of all('.seal').entries()) {
  let lines = ''
  // Interlaced, phase-shifted petals. The two sides have different engravings.
  const petals = i ? 10 : 12
  for (let k = 0; k < 26; k++) {
    const phase = (k / 26) * 2 * Math.PI
    let d = ''
    for (let j = 0; j < 240; j++) {
      const t = (j / 240) * 2 * Math.PI
      const radius = 98 + 36 * Math.cos(phase) + 10 * Math.cos(t * petals + phase * 3)
      d += (j ? 'L' : 'M') + (Math.cos(t) * radius).toFixed(1) + ' ' + (Math.sin(t) * radius).toFixed(1)
    }
    lines += '<path d="' + d + 'Z"/>'
  }
  seal.innerHTML = '<svg viewBox="-150 -190 300 380">' + lines + '</svg>'
}

const mech = $('.mechanism'),
  story = $('.story'),
  copy = $('.story-text'),
  stage = $('.stage'),
  steps = all('.chapters li')
const captions = [$('.stage-foot').textContent, 'Day 0 of 90 · Estimated net rewards', '']
const lenderDisc = $('.disc.lender'),
  balance = $('#balance'),
  arc = $('#arc'),
  stageFoot = $('.stage-foot')
const setTokenScene = setupTokens($('.notes'), stageFoot, reduced, () => paused)
const journey = alpine(stage, reduced, () => paused, schedule)
const snapshots = rewardSnapshots.slice(1).map((s) => number(s.net) + ' ADA by day ' + s.days)
$('#reward-summary').textContent =
  ' Estimated net rewards for this example are ' + snapshots.join(', ') + '.'
let step = 0,
  rewardTime = 0,
  scene = 0
function paintReceipt(seconds) {
  const { pulse, amount, fraction, days, hit } = transferAt(seconds)
  const text = amount.toFixed(2)
  if (balance.textContent !== text) balance.textContent = text
  const caption =
    hit > 0.0001 ? 'Receiving ADA · Estimated net rewards' : 'Day ' + days + ' of 90 · Estimated net rewards'
  if (stageFoot.textContent !== caption) stageFoot.textContent = caption
  const offset = String(100 * (1 - fraction))
  if (arc.getAttribute('stroke-dashoffset') !== offset) {
    arc.setAttribute('stroke-dashoffset', offset)
    lenderDisc.style.transform = 'scale(' + (1 + 0.056 * hit) + ')'
  }
  return pulse
}
function showStep(index) {
  if (step === index) return
  step = index
  if (index === 0) rewardTime = 0
  else if (index === 2) rewardTime = transferDuration
  lenderDisc.style.transform = ''
  stage.dataset.step = String(index)
  steps.forEach((s, i) => {
    const on = i === index,
      button = s.querySelector('button')
    s.classList.toggle('on', on)
    if (on) button.setAttribute('aria-current', 'step')
    else button.removeAttribute('aria-current')
    button.setAttribute('aria-expanded', String(on))
  })
  $('.disc.borrower span').textContent = step !== 0 ? 'Locked ADA' : 'Borrower'
  $('.disc.lender span').textContent = step !== 0 ? 'Lender’s yield' : 'Lender'
  $('#flow-amount').textContent = step !== 0 ? 'ADA staking rewards' : '1,000 USDCx'
  stageFoot.textContent = captions[index]
  setTokenScene(index === 2, steps[index].querySelector('button'))
  journey.change(index)
}
steps.forEach((li, i) => {
  const button = li.querySelector('button')
  button.setAttribute('aria-expanded', String(i === 0))
  button.onclick = () => {
    history.replaceState(history.state, '', ['#mechanism', '#rewards', '#tokens'][i])
    goToStep(i, paused)
  }
})
function goToStep(i, instant) {
  const { top, height } = mech.getBoundingClientRect()
  const pinned = top <= 0 && top + height >= story.offsetHeight
  if (manual.matches) showStep(i)
  if (!manual.matches || instant)
    window.scrollTo({
      top: window.scrollY + top + (manual.matches ? 0 : (height - story.offsetHeight) * [0, 0.335, 0.76][i]),
      behavior: instant || pinned ? 'instant' : 'smooth',
    })
  schedule()
}

// Map the same surface onto two DOM anchors. No wheel events or virtual scroll.
const relief = $('#relief'),
  ridge = landscape(relief),
  coda = $('.coda')
function horizon(animate) {
  const a = relief.getBoundingClientRect()
  if (a.width && a.top < innerHeight && a.bottom > 0)
    ridge(animate ? clamp((innerHeight - a.top) / (innerHeight + a.height)) : 0.55)
  const b = coda.getBoundingClientRect()
  if (b.top < innerHeight)
    coda.style.setProperty(
      '--reach',
      animate ? clamp(1 - (innerHeight - b.top) / b.height) * 14 + '%' : '0%',
    )
}
const hero = $('#hero-mark'),
  flow = $('#flow-mark'),
  opening = $('.opening')
const bottomBar = $('.threshold'),
  sculpt = $('.sculpt'),
  canvas = $('.sculpt canvas'),
  pan = $('.panorama')
const clamp = (x) => Math.max(0, Math.min(1, x))
const mix = (a, b, t) => a + (b - a) * t
let pending = 0,
  previous = 0,
  time = 0,
  side = 0,
  x = 0,
  y = 0,
  tx = 0,
  ty = 0,
  draw = null
function schedule() {
  if (!pending && !document.hidden) pending = requestAnimationFrame(tick)
}
function resize() {
  const size = Math.max(700, Math.min(1760, Math.round(hero.offsetWidth * Math.max(devicePixelRatio, 1.9))))
  if (canvas.width !== size) {
    canvas.width = size
    canvas.height = Math.round((size * 9) / 11)
  }
  schedule()
}
function setup() {
  try {
    draw = sculpture(canvas)
  } catch (e) {
    console.warn('Using the still artwork', e)
    draw = null
  }
  root.classList.toggle('still', !draw)
  sculpt.classList.toggle('ready', Boolean(draw))
  resize()
}
function tick(now) {
  pending = 0
  // Count elapsed time even on slower displays, excluding gaps between animation runs.
  if (!document.hidden && !movie.open) render(previous ? (now - previous) / 1000 : 1 / 60)
  previous = pending ? now : 0
}
function render(dt) {
  const r = mech.getBoundingClientRect()
  if (r.bottom < 0) {
    sculpt.classList.remove('placed')
    horizon(!paused && !reduced.matches)
    return
  }
  const travel = r.height - story.offsetHeight
  const p = clamp(-r.top / (travel || 1))
  const entrance = clamp(1 - r.top / opening.offsetHeight)
  const animate = !paused && !reduced.matches
  const fixed = manual.matches || !draw
  const phone = innerWidth <= 720
  const { spread, arrival, cabin } = approach(entrance, phone, fixed)
  const move = ease(spread)
  if (!manual.matches) showStep(chapter(p))
  scene = animate && !manual.matches ? advance(scene, p, dt) : step
  if (scene !== step) schedule()
  const { cabin: suspended, wave, passes } = layers(scene)
  const cabinOpacity = cabin * suspended
  let pulse
  if (step === 1) {
    // At rest the three receipts play through. Scrolling can advance them, never undo them.
    const seek = !manual.matches ? transferDuration * receiptProgress(p) : 0
    rewardTime = animate ? Math.min(transferDuration, Math.max(rewardTime + dt, seek)) : transferDuration
    pulse = paintReceipt(rewardTime)
    if (rewardTime < transferDuration) schedule()
  }
  if (step === 2 || passes > 0) {
    const show = animate && !manual.matches ? passProgress(p) : 0.72
    stage.style.setProperty('--drift', ((0.5 - show) * 30 - (1 - passes) * 48) + 'px')
    stage.style.setProperty('--turn', (1 - show) * 22 + 'deg')
    stage.style.setProperty('--shine', (show * 2 - 1) * 127 + '%')
  }
  const docked = spread === 1
  const b = flow.getBoundingClientRect()
  const a = docked ? b : hero.getBoundingClientRect()
  const w = mix(a.width, b.width, move),
    left = mix(a.left, b.left, move),
    top = mix(a.top, b.top, move)
  // On phones, let the ribbon travel behind the copy and emerge below it.
  if (phone && spread > 0 && spread < 1) {
    const box = copy.getBoundingClientRect()
    const offset = (y) => ((y - top) / ((w * 9) / 11)) * 100 + '%'
    const above = 'black ' + offset(box.top - 48) + ', transparent ' + offset(box.top)
    const below = 'transparent ' + offset(box.bottom) + ', black ' + offset(box.bottom + 48)
    sculpt.style.maskImage = 'linear-gradient(' + above + ', ' + below + ')'
  } else sculpt.style.removeProperty('mask-image')
  const visible = (fixed || passes < 1) && top < innerHeight && top + (w * 9) / 11 > 0
  sculpt.classList.toggle('placed', visible)
  pan.style.transform = animate
    ? 'translateY(' + entrance * opening.offsetHeight * 0.115 + 'px) scale(1.02)'
    : 'none'
  const quiet = fixed ? 0 : ease((entrance - (phone ? 0.31 : 0.12)) / 0.24)
  bottomBar.style.setProperty('--quiet', 1 - quiet)
  bottomBar.classList.toggle('quiet', quiet > 0.85)
  stage.style.setProperty('--arrival', arrival * (1 - passes))
  stage.style.setProperty('--passes', passes)
  stage.style.setProperty('--caption', arrival)
  stage.style.setProperty('--cabin', cabinOpacity)
  stage.classList.toggle('rideable', cabinOpacity === 1)
  journey.tick(dt, animate, entrance, step === 0 && cabinOpacity > 0, fixed)
  // Dock the canvas in the sticky stage so native scrolling carries the wheels
  // and cable together, including between animation frames on touch devices.
  if (docked && sculpt.parentElement !== flow) flow.append(sculpt)
  if (!docked && sculpt.parentElement === flow) mech.before(sculpt)
  if (!visible) return
  const speed = animate ? 1 - Math.exp(-dt * 5.2) : 1
  x = mix(x, tx, speed)
  y = mix(y, ty, speed)
  side = mix(side, +borrow, speed)
  const inset = 11 * ease((move - 0.55) / 0.4)
  sculpt.style.clipPath = inset ? 'inset(0 ' + inset + '%)' : 'none'
  sculpt.style.opacity = fixed ? 1 : 1 - passes
  const position = docked ? '' : 'translate3d(' + left + 'px,' + top + 'px,0) '
  sculpt.style.transform = position + 'scale(' + w / 1100 + ')'
  if (draw) {
    if (animate) time += dt * 0.78
    draw(time, spread, x + 0.18 * Math.sin(move * Math.PI), y, side, passes * 0.32, wave, pulse)
    if (animate) schedule()
  }
}
window.addEventListener(
  'pointermove',
  (e) => {
    if (e.pointerType !== 'mouse' || paused || reduced.matches) return
    tx = (e.clientX / innerWidth - 0.5) * 0.24
    ty = (0.5 - e.clientY / innerHeight) * 0.18
  },
  { passive: true },
)
document.addEventListener('pointerleave', () => {
  tx = ty = 0
})
document.addEventListener('visibilitychange', () => {
  previous = 0
  schedule()
})
window.addEventListener('scroll', schedule, { passive: true })
window.addEventListener('resize', resize)
window.addEventListener('pageshow', schedule)
manual.addEventListener('change', resize)
reduced.addEventListener('change', schedule)
const observer = new ResizeObserver(resize)
for (const el of [hero, story, opening, relief, $('.answers')]) observer.observe(el)
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault()
  draw = null
  sculpt.classList.remove('ready')
  root.classList.add('still')
  schedule()
})
canvas.addEventListener('webglcontextrestored', setup)
setup()
if (new URLSearchParams(location.search).get('side') === 'borrow') {
  side = 1
  $('[data-role="borrow"]').click()
}
function openChapter() {
  if (location.hash === '#mechanism') goToStep(0, true)
  if (location.hash === '#rewards') goToStep(1, true)
  if (location.hash === '#tokens') goToStep(2, true)
}
window.addEventListener('hashchange', openChapter)
window.addEventListener('pageshow', () => {
  if (['#mechanism', '#rewards', '#tokens'].includes(location.hash))
    document.fonts.ready.then(() => requestAnimationFrame(openChapter))
})

// FAQ: one answer open at a time (owner, 13 Dec). <details name> does this natively; this
// covers browsers without it.
document.querySelectorAll('.answers details').forEach((d, _, all) =>
  d.addEventListener('toggle', () => {
    if (d.open) all.forEach((o) => o !== d && (o.open = false))
  }),
)
