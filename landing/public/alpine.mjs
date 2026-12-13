import { suspendCabin } from './swing.mjs'
import { ease } from './weave.mjs'

const terms = {
  once: 'Repayment returns the USDCx to the lender.',
  repeat: 'The offer reopens after each repayment until the lender’s end date. Each offer needs a borrower.',
  renew: 'The same loan continues until either side gives notice.',
}

// Progress along the span between the two discs. A repost stops at the
// lender until someone accepts. Renewal never shows a second disbursement.
export function trip(route, seconds) {
  if (!route) return { x: 0.13 + 0.37 * ease(seconds / 2.45), label: '1,000 USDCx', back: false }
  if (route === 'renew') return { x: 0.5 + 0.22 * ease(seconds / 1.65), label: 'Same borrower', back: false }
  const done = seconds >= 2.15
  const label = route === 'repeat' ? 'Offer reopened' : 'USDCx returned'
  return {
    x: 0.78 - 0.56 * ease(seconds / 2.15),
    label: done ? label : '1,000 USDCx',
    back: !done || route === 'once',
  }
}

export function alpine(stage, reduced, paused, schedule) {
  const find = (selector) => document.querySelector(selector)
  const panels = [...document.querySelectorAll('.chapter-copy')]
  const routes = [...document.querySelectorAll('[data-route]')]
  const cabin = find('.cabin')
  const sky = find('.sky-lift')
  const cars = sky.querySelectorAll('img')
  const caption = find('#flow-amount')
  const direction = find('.message use')
  const foot = find('.stage-foot')
  const openingTerms = foot.textContent
  const deck = find('.notes')
  let pass = deck.querySelector('.note')
  const handoff = find('#handoff')
  const feedback = find('#transfer-status')
  const initial = feedback.textContent
  let borrowing = false
  const parts = ['#loan-step p', '#yield-step h3', '#yield-step p', '#transfer-step > p'].map(find)
  const lenderText = parts.map((part) => part.innerHTML)
  const borrowerText = [
    'You lock ADA worth more than the loan and keep your vote. The lender sends you 1,000 USDCx.',
    'Your stake<br><em>Their yield</em>',
    'You repay the USDCx you borrowed. Your lender gets a share of the staking rewards on your locked ADA.',
    'You and the lender each get a token. Either of you can sell your position to a willing buyer.',
  ]
  let clock = 0,
    seconds = 0,
    route = '',
    holder = false
  let flight = null
  const still = () => paused() || reduced.matches
  const swing = suspendCabin(cabin, still, schedule)
  function change(index) {
    swing.reset()
    for (const [i, panel] of panels.entries()) {
      if (i !== index && panel.contains(document.activeElement))
        find('.chapters .on button').focus({ preventScroll: true })
      panel.hidden = i !== index
    }
    if (index === 0) seconds = 0
    direction.setAttribute('href', '#right')
    if (index !== 2) {
      flight?.cancel()
      flight = null
      holder = false
      updateHolder()
    }
  }
  function updateHolder() {
    pass.classList.toggle('changed', holder)
    const role = borrowing ? 'borrower' : 'lender'
    pass.querySelector('.front small').textContent = holder ? 'Position transferred' : 'Position token'
    pass.querySelector('.front strong').textContent = holder
      ? 'New ' + role
      : borrowing
        ? 'Borrower'
        : 'Lender'
    feedback.textContent = holder
      ? 'New ' + role + ', same 1,000 USDCx loan. The repayment deadline hasn’t moved.'
      : initial
    handoff.querySelector('span').textContent = holder ? 'Reset transfer' : 'See a transfer'
    handoff.querySelector('use').setAttribute('href', holder ? '#turn' : '#right')
  }
  handoff.onclick = () => {
    if (flight) return
    if (pass.getAttribute('aria-pressed') === 'true') pass.click()
    if (still() || holder) {
      holder = !holder
      updateHolder()
      return
    }
    // Draw the old pass up through the clip, then let its new owner arrive.
    flight = pass.animate(
      [
        { translate: '0 0', opacity: 1 },
        { translate: '-9% -56%', opacity: 0, offset: 0.42 },
        { translate: '8% -48%', opacity: 0, offset: 0.51 },
        { translate: '0 2%', opacity: 1, offset: 0.85 },
        { translate: '0 0', opacity: 1 },
      ],
      { duration: 1050, easing: 'ease-in-out' },
    )
    flight.onfinish = () => {
      holder = true
      updateHolder()
      flight = null
    }
    schedule()
  }
  routes.forEach((button, index) => {
    button.onclick = () => {
      route = button.dataset.route
      seconds = 0
      routes.forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
      button.parentElement.style.setProperty('--route', index)
      find('#outcome').textContent = terms[route]
      schedule()
    }
  })
  change(0)
  return {
    change,
    chooseSide(borrow) {
      flight?.cancel()
      flight = null
      holder = false
      updateHolder()
      borrowing = borrow
      pass = deck.querySelectorAll('.note')[+borrow]
      parts.forEach((part, i) => {
        part.innerHTML = (borrow ? borrowerText : lenderText)[i]
      })
      updateHolder()
    },
    tick(dt, animate, entrance, riding, fixed) {
      if (flight && !holder) {
        if (flight.currentTime >= 485 || !animate) {
          holder = true
          updateHolder()
          if (!animate) flight.finish()
        } else schedule()
      }
      if (entrance < 1) {
        if (animate) clock += dt
        sky.style.opacity = 1 - ease(entrance / 0.44)
        cars.forEach((car, i) => {
          const t = (0.225 + i / 2 + clock / 56) % 1
          // The same quadratic as the cable, with smaller cabins in the distance.
          const scale = 0.18 + 0.82 * t ** 1.8
          car.style.left = t * 100 + '%'
          car.style.top = 94 - 20 * t - 68 * t * t + '%'
          car.style.opacity = ease(t / 0.09)
          car.style.transform =
            'translate(-52%,-7%) scale(' + scale + ') rotate(' + Math.sin(t * 48) * 1.6 + 'deg)'
        })
        if (animate && entrance < 0.44) schedule()
      }
      if (!riding || !animate) swing.reset()
      if (!riding) return
      if (!swing.held) seconds = animate ? Math.min(seconds + dt, 3) : 3
      const { x, label, back } = trip(route, seconds)
      const loop = route === 'renew' || (route === 'repeat' && !back)
      const icon = loop ? '#turn' : '#right'
      if (direction.getAttribute('href') !== icon) direction.setAttribute('href', icon)
      const details =
        route === 'renew'
          ? 'Next term · The same ADA stays locked'
          : route && seconds >= 2.15
            ? route === 'repeat'
              ? 'Waiting for a borrower'
              : 'Loan closed · ADA unlocked'
            : openingTerms
      if (foot.textContent !== details) foot.textContent = details
      if (caption.textContent !== label) caption.textContent = label
      stage.classList.toggle('returning', back)
      const sag = fixed ? 0 : (54 / 1100) * 4 * x * (1 - x)
      cabin.style.left = 11 + 78 * x + '%'
      cabin.style.top = 'calc(50% + ' + sag * 100 + 'cqw)'
      if (animate) swing.tick(dt, 2.4 * Math.sin(seconds * 3) * (1 - seconds / 3))
      if (seconds < 3 && !swing.held) schedule()
    },
  }
}
