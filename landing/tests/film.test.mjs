import test from 'node:test'
import assert from 'node:assert/strict'
import { setupFilm } from '../public/film.mjs'

test('UC1/UC2: only explicit play actions start the soundtrack, including after a prior mute', (t) => {
  const sources = [0, 0, 20, 52, 65].map((seconds) => ({ dataset: { film: String(seconds) } }))
  const player = {
    muted: true,
    paused: true,
    play: async function () {
      this.paused = false
    },
    pause() {
      this.paused = true
    },
  }
  const clip = {
    pause() {},
    play() {
      throw Error('preview must wait until visible')
    },
  }
  const dialog = Object.assign(new EventTarget(), {
    open: false,
    querySelector(selector) {
      return selector === 'video' ? player : {}
    },
    showModal() {
      this.open = true
    },
    close() {
      this.open = false
      this.dispatchEvent(new Event('close'))
    },
  })
  globalThis.window = {}
  globalThis.document = Object.assign(new EventTarget(), {
    querySelector(selector) {
      return selector === '.preview' ? clip : {}
    },
    querySelectorAll() {
      return sources
    },
  })
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
  })
  const sync = setupFilm(
    dialog,
    new EventTarget(),
    () => false,
    () => {},
  )
  assert.equal(player.paused, true)
  for (const button of sources) {
    player.muted = true
    button.onclick()
    assert.equal(player.currentTime, Number(button.dataset.film))
    assert.equal(player.paused, false)
    assert.equal(player.muted, false)
    player.muted = true
    sync()
    assert.equal(player.muted, true)
    dialog.close()
    assert.equal(player.paused, true)
  }
})
