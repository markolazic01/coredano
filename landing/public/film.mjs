// The preview file has no audio stream. Only the viewer’s play or chapter click starts the soundtrack.
export function setupFilm(dialog, reduced, motionPaused, resumePage) {
  const film = dialog.querySelector('video')
  const clip = document.querySelector('.preview')
  const toggle = document.querySelector('.preview-toggle')
  const pauseIcon = toggle.innerHTML
  const canObserve = 'IntersectionObserver' in window
  let hold = false,
    inView = false
  function sync() {
    toggle.hidden = !canObserve || motionPaused() || reduced.matches
    if (toggle.hidden || document.hidden || dialog.open || !inView || hold) {
      clip.pause()
    } else {
      clip.play().catch(() => {}) // The local poster stays in place if autoplay is blocked.
    }
  }
  toggle.onclick = () => {
    hold = !hold
    toggle.innerHTML = hold ? '<svg><use href="#play"/></svg>' : pauseIcon
    toggle.setAttribute('aria-label', hold ? 'Resume preview' : 'Pause preview')
    sync()
  }
  if (canObserve) {
    new IntersectionObserver((entries) => {
      inView = entries.at(-1).isIntersecting
      sync()
    }).observe(clip)
  }
  document.addEventListener('visibilitychange', sync)
  reduced.addEventListener('change', sync)
  for (const button of document.querySelectorAll('[data-film]')) {
    button.onclick = () => {
      dialog.showModal()
      film.muted = false
      sync()
      film.currentTime = Number(button.dataset.film)
      film.play().catch(() => {}) // Native controls work even if playback needs another gesture.
    }
  }
  dialog.querySelector('.dismiss').onclick = () => dialog.close()
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener('close', () => {
    film.pause()
    sync()
    resumePage()
  })
  sync()
  return sync
}
