// Exact damped pendulum for small angles. The release follows the same arc
// at high refresh rates and on phones that occasionally miss a frame.
export function settle(angle, velocity, dt) {
  const decay = 3.6
  const frequency = 10
  const attenuation = Math.exp(-decay * dt)
  const c = Math.cos(frequency * dt)
  const s = Math.sin(frequency * dt) / frequency
  const next = attenuation * (angle * c + (velocity + decay * angle) * s)
  const speed = attenuation * (velocity * c - (decay * velocity + (frequency ** 2 + decay ** 2) * angle) * s)
  if (Math.abs(next) < 0.04 && Math.abs(speed) < 0.4) return [0, 0]
  return [next, speed]
}

export function suspendCabin(cabin, still, schedule) {
  let drag = null
  let angle = 0
  let velocity = 0

  function release(event) {
    if (!drag || (event && event.pointerId !== drag.id)) return
    const { id, moved } = drag
    drag = null
    if (cabin.hasPointerCapture(id)) cabin.releasePointerCapture(id)
    if (!moved && event?.type === 'pointerup') velocity = angle > 0 ? -82 : 82
    schedule()
  }
  function reset() {
    release()
    angle = velocity = 0
    cabin.style.removeProperty('--swing')
  }
  cabin.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'mouse' || drag || still()) return
    const box = cabin.getBoundingClientRect()
    velocity = event.clientX < box.left + box.width / 2 ? -68 : 68
    schedule()
  })
  cabin.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || drag || still()) return
    cabin.setPointerCapture(event.pointerId)
    drag = { id: event.pointerId, x: event.clientX, start: angle, width: cabin.offsetWidth, moved: false }
    velocity = 0
  })
  cabin.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    if (Math.abs(dx) > 3) drag.moved = true
    angle = Math.max(-14, Math.min(14, drag.start - (dx / drag.width) * 55))
    schedule()
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    cabin.addEventListener(type, release)
  }
  window.addEventListener('blur', reset)
  return {
    reset,
    get held() {
      return Boolean(drag)
    },
    tick(dt, sway) {
      if (!drag && (angle || velocity)) {
        ;[angle, velocity] = settle(angle, velocity, dt)
        if (angle || velocity) schedule()
      }
      const rotation = (sway + angle).toFixed(3) + 'deg'
      if (cabin.style.getPropertyValue('--swing') !== rotation) cabin.style.setProperty('--swing', rotation)
    },
  }
}
