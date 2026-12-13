import test from 'node:test'
import assert from 'node:assert/strict'
import { estimate } from '../public/loan.mjs'
import { ribbon } from '../public/weave.mjs'
import { readFileSync, statSync } from 'node:fs'

test('UC1/UC3: default 90-day loan uses the demo price and rounds both obligations up', () => {
  const ex = estimate(1000, 300, 90, -50)
  assert.deepEqual(ex, {
    ada: 4838.709678,
    opening: 3000,
    value: 1500,
    coverage: 150,
    shortfall: 0,
    gross: 25.055236,
    fee: 2.505524,
    net: 22.549712,
  })
})

test('UC3: tiny reward withdrawal may cost more than it pays', () => {
  const ex = estimate(100, 250, 30, -100)
  assert.equal(ex.fee, 1)
  assert.ok(ex.net < 0)
  assert.equal(ex.value, 0)
  assert.equal(ex.shortfall, 100)
})

test('UC7: collateral coverage and principal shortfall cross at the proper prices', () => {
  assert.equal(estimate(1000, 250, 90, -60).shortfall, 0)
  assert.equal(estimate(1000, 250, 90, -61).shortfall, 25)
  assert.equal(estimate(1000, 300, 90, -67).shortfall, 10)
  assert.equal(estimate(1000, 400, 90, -75).shortfall, 0)
  assert.equal(estimate(1000, 400, 90, -76).shortfall, 40)
})

test('UC1/UC2: all presets preserve ADA quantities when prices move', () => {
  for (const p of [100, 815, 1000, 999999, 1000000])
    for (const ratio of [250, 300, 400])
      for (const days of [30, 90, 180]) {
        const ex = estimate(p, ratio, days, 0)
        const num = BigInt(p) * 1_000_000n * BigInt(ratio * 100) * 1_000_000n,
          den = 10000n * 620000n
        const collateral = BigInt(Math.round(ex.ada * 1e6))
        assert.ok(collateral * den >= num && (collateral - 1n) * den < num)
        assert.equal(ex.value, (p * ratio) / 100)
        assert.ok(Math.abs(ex.fee + ex.net - ex.gross) < 0.000001)
        for (let i = -100; i <= 100; i++) {
          const after = estimate(p, ratio, days, i)
          assert.equal(after.ada, ex.ada)
          assert.equal(after.net, ex.net)
          assert.ok(Math.abs(after.value - (ex.value * (100 + i)) / 100) < 0.00501)
        }
      }
})
test('UC1: invalid inputs never yield estimates', () => {
  for (const a of [
    [100.5, 300, 90, 0],
    [1000001, 300, 90, 0],
    [100, 220, 90, 0],
    [100, 300, 14, 0],
    [100, 300, 30, -101],
    [NaN, 300, 90, 0],
  ])
    assert.throws(() => estimate(...a), RangeError)
})
test('UC1/UC2: both poses, unfolding surface and split have finite vertices and fit 16-bit indices', () => {
  const { frame, mesh, indices } = ribbon(280, 16)
  assert.ok(indices instanceof Uint16Array)
  for (const index of indices) assert.ok(index < mesh.length / 6)
  for (const borrow of [0, 1])
    for (let n = 0; n < 15; n++) {
      frame(n, Math.min(n / 10, 1), 0.09, -0.08, borrow, Math.max(0, (n - 10) / 4))
      assert.ok(mesh.every(Number.isFinite))
    }
})
test('UC1/UC2: all referenced local media, pages, scripts and jump targets exist', () => {
  const root = new URL('../public/', import.meta.url)
  for (const file of ['index.html', 'style.css']) {
    const text = readFileSync(new URL(file, root), 'utf8')
    for (const [, path] of text.matchAll(/(?:src="|href="|url\(['"]?)([^'"\s)]+)/g)) {
      if (path.startsWith('#')) {
        assert.ok(text.includes('id="' + path.slice(1) + '"'), path)
        continue
      }
      if (path.includes('://')) continue
      if (path.startsWith('app/')) {
        assert.ok(['app/', 'app/lend'].includes(path), path)
        continue
      }
      const asset = path.replace(/^\//, '')
      assert.ok(statSync(new URL(asset, root)).size > 0, path)
    }
  }
})

test('FAQ is an accordion, without the price question; motion has no pause controls (owner, 13 Dec)', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const answers = html.slice(html.indexOf('<div class="answers">'), html.indexOf('</section>', html.indexOf('<div class="answers">')))
  const details = answers.match(/<details[^>]*>/g)
  assert.ok(details.length > 0)
  for (const d of details) assert.match(d, /name="faq"/)
  assert.doesNotMatch(html, /Who sets the ADA price/)
  const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8')
  assert.match(css, /\.motion,\s*\.preview-toggle\s*\{\s*display: none !important;/)
})
