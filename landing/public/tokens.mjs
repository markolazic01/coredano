import { example, principalExample } from './loan.mjs'

const instruction = 'Flip either token to see what the buyer gets.'
export function setupTokens(group, caption, reduced, paused) {
  const tokens = [...group.querySelectorAll('.note')]
  const status = group.querySelector('[role=status]')
  const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
  const principal = fmt.format(principalExample) + ' USDCx',
    collateral = fmt.format(example.ada) + ' ADA'
  const descriptions = [
    'With standard payouts, a new lender gets ' +
      principal +
      ' on repayment or can claim ' +
      collateral +
      ' after default. ADA rewards vary.',
    'A new borrower can repay ' +
      principal +
      ' during the repayment window to unlock ' +
      collateral +
      '. The deadline stays the same.',
  ]
  function updateCaption() {
    const any = tokens.some((el) => el.getAttribute('aria-pressed') === 'true')
    caption.textContent = any ? '90-day example · Standard payouts' : instruction
  }
  function clearTilt(token) {
    for (const prop of ['--yaw', '--pitch', '--light-x', '--light-y']) token.style.removeProperty(prop)
  }
  tokens.forEach((token, index) => {
    const sheet = token.querySelector('.stock')
    const reverse = token.querySelector('.reverse')
    reverse.querySelector('[data-principal]').textContent = principal
    reverse.querySelector('[data-collateral]').textContent = collateral
    token.addEventListener('pointermove', (event) => {
      if (
        event.pointerType !== 'mouse' ||
        reduced.matches ||
        paused() ||
        token.classList.contains('turning')
      )
        return
      const box = token.getBoundingClientRect()
      const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
      const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))
      token.style.setProperty('--pitch', (0.5 - y) * 10 + 'deg')
      token.style.setProperty('--yaw', (x - 0.5) * 12 + 'deg')
      token.style.setProperty(
        '--light-x',
        (token.getAttribute('aria-pressed') === 'true' ? 1 - x : x) * 100 + '%',
      )
      token.style.setProperty('--light-y', y * 100 + '%')
    })
    token.onpointerleave = () => clearTilt(token)
    sheet.ontransitionend = (event) => {
      if (event.target === sheet && event.propertyName === 'transform') token.classList.remove('turning')
    }
    token.onclick = () => {
      const open = token.getAttribute('aria-pressed') !== 'true'
      clearTilt(token)
      token.classList.toggle('turning', !paused() && !reduced.matches)
      token.setAttribute('aria-pressed', String(open))
      status.textContent = open ? descriptions[index] : ''
      updateCaption()
    }
  })
  return function setTokenScene(active, focusTarget) {
    if (!active && group.contains(document.activeElement)) focusTarget.focus({ preventScroll: true })
    group.inert = !active
    if (active) {
      status.textContent = ''
      for (const token of tokens) {
        clearTilt(token)
        token.classList.remove('turning')
        token.setAttribute('aria-pressed', 'false')
      }
      updateCaption()
    }
  }
}
