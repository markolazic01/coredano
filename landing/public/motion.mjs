import { RIBBON_PATHS, RIBBON_VIEWBOX } from './ribbon-paths.mjs'

// Shared v1 motion. Rebase interrupted tweens on what was actually painted.
// Calculations and accessible labels always use the precise final figure.
const numbers = new WeakMap()
const entrances = new WeakMap()
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const still = () => reduced.matches || document.documentElement.classList.contains('paused')

export function animateValue(element, value, ms, format) {
  const prior = numbers.get(element)
  if (prior?.frame) cancelAnimationFrame(prior.frame)
  const from = prior?.shown ?? value
  const state = { shown: from, frame: 0 }
  numbers.set(element, state)
  const paint = (n) => {
    state.shown = n
    const text = format(n)
    if (element.textContent !== text) element.textContent = text
  }
  if (!ms || still() || value === from) {
    paint(value)
    return
  }
  const start = performance.now()
  function update(now) {
    const p = Math.min(1, Math.max(0, (now - start) / ms))
    if (p === 1 || still()) {
      state.frame = 0
      paint(value)
      return
    }
    paint(from + (value - from) * (1 - (1 - p) ** 3))
    state.frame = requestAnimationFrame(update)
  }
  state.frame = requestAnimationFrame(update)
}

export function slideIn(element, direction, delay = 0) {
  entrances.get(element)?.cancel()
  if (still() || !element.animate) return
  const animation = element.animate(
    [
      { opacity: 0.05, transform: 'translateX(' + 28 * direction + 'px)' },
      { opacity: 1, transform: 'translateX(0px)' },
    ],
    { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards', delay },
  )
  entrances.set(element, animation)
}

// Reuse the app's nine paths. The highlight travels only on the reward line.
export function setupRewardRibbon(svg) {
  svg.setAttribute('viewBox', RIBBON_VIEWBOX)
  const paths = RIBBON_PATHS.map((d) => '<path d="' + d + '"/>').join('')
  svg.innerHTML = '<g class="strand-base">' + paths + '</g><g class="strand-light">' + paths + '</g>'
  if (!window.IntersectionObserver) {
    svg.classList.add('visible', 'drawn')
    return
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) svg.classList.add('drawn')
      svg.classList.toggle('visible', entry.isIntersecting)
    }
  })
  observer.observe(svg)
}
