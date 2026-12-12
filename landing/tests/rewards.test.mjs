import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { estimate, rewardSnapshots } from '../public/loan.mjs'
import { duration, transferAt } from '../public/transfer.mjs'
import { ribbon } from '../public/weave.mjs'
import { RIBBON_PATHS, RIBBON_VIEWBOX } from '../public/ribbon-paths.mjs'

test('UC3: example is cumulative, with one fee at each hypothetical withdrawal date', () => {
  assert.deepEqual(
    rewardSnapshots.map((s) => [s.days, s.net.toFixed(2)]),
    [
      [0, '0.00'],
      [30, '7.35'],
      [60, '15.03'],
      [90, '22.55'],
    ],
  )
  for (const days of [30, 90]) {
    const balance = rewardSnapshots.find((s) => s.days === days).net
    assert.equal(balance, estimate(1000, 300, days, 0).net)
  }
})
test('UC3: three light passes from right to left precede the three receipts and the result holds', () => {
  let prior = transferAt(0)
  const days = [],
    crossings = []
  for (let f = 1; f <= Math.ceil((duration + 2) * 120); f++) {
    const current = transferAt(f / 120)
    assert.ok(current.amount >= prior.amount && current.fraction >= prior.fraction)
    if (current.pulse < 0 && prior.pulse >= 0) crossings.push(f)
    if (current.days !== prior.days) {
      days.push(current.days)
      assert.equal(crossings.length, days.length)
      assert.ok(crossings.at(-1) < f)
      assert.equal(current.amount.toFixed(2), rewardSnapshots[days.length].net.toFixed(2))
    }
    prior = current
  }
  assert.deepEqual(days, [30, 60, 90])
  assert.deepEqual(prior, transferAt(duration))
  assert.equal(prior.fraction, 1)
  assert.equal(transferAt(0).amount, 0)
})
test('UC3: direction determines the color of the transfer from either landing view', () => {
  const { frame } = ribbon(96, 10)
  function blueMinusGreen(spread, role, rewards) {
    const mesh = frame(0, spread, 0, 0, role, 0, rewards)
    let diff = 0
    for (let i = 0; i < mesh.length; i += 6) diff += mesh[i + 5] - mesh[i + 4]
    return diff / (mesh.length / 6)
  }
  assert.ok(blueMinusGreen(0, 0, 0) > 0.2)
  assert.ok(blueMinusGreen(0, 1, 0) < 0.05)
  for (const side of [0, 1]) {
    assert.ok(blueMinusGreen(1, side, 0) > 0.2)
    assert.ok(blueMinusGreen(1, side, 1) < 0.05)
  }
})
test('UC3: all endpoints fit the reward SVG and no fixed dashes can truncate it', () => {
  const [, , width, height] = RIBBON_VIEWBOX.split(' ').map(Number)
  assert.equal(RIBBON_PATHS.length, 9)
  for (const d of RIBBON_PATHS) {
    const coords = d.match(/[\d.]+/g).map(Number)
    assert.equal(coords[0], 0)
    assert.equal(coords.at(-2), width)
    for (let k = 0; k < coords.length; k += 2) {
      assert.ok(coords[k] <= width && coords[k + 1] <= height)
    }
  }
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /\.strand-(?:base|light)[^{]*\{[^}]*stroke-dasharray/)
})
test('UC1/UC2: landing examples use USDCx and the linked app has its native header', () => {
  for (const file of ['index.html', 'main.mjs']) {
    const source = readFileSync(new URL('../public/' + file, import.meta.url), 'utf8')
    assert.match(source, /USDCx/)
    assert.doesNotMatch(source, /tUSDC|Simulated funds/i)
  }
  const app = readFileSync(new URL('../../frontend/index.html', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /Simulated funds|roles\.css/)
})
test('UC1/UC2: landing copy, silent preview and user-initiated film playback', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  assert.doesNotMatch(html, /\bdemo\b|\bautoplay\b/i)
  assert.match(html, /Launch app/)
  const videos = [...html.matchAll(/<video[^>]*>/g)]
  assert.equal(videos.length, 2)
  assert.match(videos[0][0], /\bmuted\b/)
  assert.doesNotMatch(videos[1][0], /\bmuted\b/)
  assert.match(videos[1][0], /\bcontrols\b/)
  assert.match(html, /<track[^>]+kind="captions"/)
  assert.deepEqual(
    [...html.matchAll(/data-film="(\d+)"[^>]*><time/g)].map(([, s]) => Number(s)),
    [0, 20, 52, 65],
  )
})
