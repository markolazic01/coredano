import test from 'node:test'
import assert from 'node:assert/strict'
import { trip } from '../public/alpine.mjs'

test('Principal goes to the borrower, repayment goes back, and renewal keeps the same borrower', () => {
  for (let i = 1; i <= 180; i++) {
    const t = i / 60
    const before = (i - 1) / 60
    assert.ok(trip('', t).x >= trip('', before).x)
    for (const route of ['once', 'repeat']) {
      assert.ok(trip(route, t).x <= trip(route, before).x)
      assert.ok(trip(route, t).x > 0 && trip(route, t).x < 1)
    }
    assert.equal(trip('renew', t).back, false)
    assert.equal(trip('renew', t).label, 'Same borrower')
  }
  assert.equal(trip('once', 3).label, 'USDCx returned')
  assert.equal(trip('repeat', 3).label, 'Offer reopened')
  assert.deepEqual(trip('repeat', 3), trip('repeat', 30))
})

test('A released gondola swings back and settles independently of refresh rate', async () => {
  const { settle } = await import('../public/swing.mjs')
  const [angle] = settle(-14, 0, 0.3)
  assert.ok(angle > 0 && angle < 6)
  for (const fps of [20, 60, 120]) {
    let v = [-14, 0]
    for (let i = 0; i < fps * 2; i++) {
      v = settle(...v, 1 / fps)
      assert.ok(Math.abs(v[0]) <= 14)
      if (i + 1 === fps * 0.3) assert.ok(Math.abs(v[0] - angle) < 1e-8)
    }
    assert.deepEqual(v, [0, 0])
  }
})

test('The Yield chapter has one link to the calculator and retains the accessible summary', async () => {
  const { readFileSync } = await import('node:fs')
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const yieldStep = html.slice(html.indexOf('id="yield-step"'), html.indexOf('id="transfer-step"'))
  assert.match(yieldStep, /href="#simulator"/)
  assert.match(yieldStep, /id="reward-summary"/)
  assert.doesNotMatch(yieldStep, /<button|Rewards vary and can be zero|Replay/)
})
