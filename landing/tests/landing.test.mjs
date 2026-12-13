import test from 'node:test'
import assert from 'node:assert/strict'
import { estimate, openingPrice } from '../public/loan.mjs'
import { ribbon } from '../public/weave.mjs'
import { readFileSync, statSync } from 'node:fs'

test('UC1/UC2: the slider starts in the middle with unchanged price and coverage', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const shock = html.match(/<input[^>]*id="shock"[^>]*>/)[0]
  assert.match(shock, /min="-80"/)
  assert.match(shock, /max="80"/)
  assert.match(shock, /step="1"/)
  assert.match(shock, /value="0"/)
  assert.match(html, /<span>−80%<\/span><span>0%<\/span><span>\+80%<\/span>/)
  assert.match(html, /<output[^>]*for="shock">0%<\/output>/)
  const loan = estimate(1000, 300, 90, 0)
  assert.equal(loan.termPrice, openingPrice)
  assert.equal(loan.value, loan.opening)
  assert.equal(loan.coverage, 300)
})

test('UC1/UC3: a 50% price drop halves the valuation without changing rewards', () => {
  const ex = estimate(1000, 300, 90, -50)
  assert.deepEqual(ex, {
    ada: 4838.709678,
    termPrice: 0.31,
    opening: 3000,
    value: 1500,
    coverage: 150,
    shortfall: 0,
    gross: 25.055236,
    fee: 2.505524,
    net: 22.549712,
  })
})

test('UC2/UC7: locked ADA stays fixed from a total loss to a doubling of its price', () => {
  assert.equal(openingPrice, 0.62)
  for (const [move, price, worth, coverage] of [
    [-100, 0, 0, 0],
    [-80, 0.124, 600, 60],
    [-67, 0.2046, 990, 99],
    [-50, 0.31, 1500, 150],
    [0, 0.62, 3000, 300],
    [80, 1.116, 5400, 540],
    [100, 1.24, 6000, 600],
  ]) {
    const loan = estimate(1000, 300, 90, move)
    assert.equal(loan.ada, 4838.709678)
    assert.equal(loan.termPrice, price)
    assert.equal(loan.value, worth)
    assert.equal(loan.coverage, coverage)
    assert.equal(loan.shortfall, Math.max(1000 - worth, 0))
    assert.equal(loan.net, 22.549712)
  }
})

test('UC2/UC7: the calculator separates locked ADA from a USDCx valuation', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const calc = html.slice(html.indexOf('id="simulator"'), html.indexOf('id="faq"'))
  assert.match(calc, /Locked collateral/)
  assert.match(calc, /id="value"><\/span> <span class="denomination">ADA/)
  assert.match(calc, /id="term-value"/)
  assert.doesNotMatch(calc, /\$|\bUSD\b/)
  const locked = estimate(1000, 300, 90, 0).ada.toLocaleString('en-US', { maximumFractionDigits: 2 })
  assert.ok(html.includes(locked + ' ADA locked for 90 days'))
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
          assert.equal(after.value, Math.round(after.ada * after.termPrice * 100) / 100)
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
  for (const file of ['index.html', 'style.css', 'alpine.css']) {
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

test('UC4/UC5/UC6: one terms step distinguishes reposting from renewal, with details in the existing FAQ', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const chapters = html.match(/<ol class="chapters">([\s\S]*?)<\/ol>/)[1]
  assert.equal(chapters.match(/<li\b/g).length, 3)
  const loan = html.slice(html.indexOf('id="loan-step"'), html.indexOf('id="yield-step"'))
  assert.match(loan, /borrower locks ADA worth more than the loan/)
  assert.match(loan, /data-route="once">Pay back/)
  assert.match(loan, /data-route="repeat">Keep lending/)
  assert.match(loan, /data-route="renew">Auto-renew/)
  const routes = readFileSync(new URL('../public/alpine.mjs', import.meta.url), 'utf8')
  assert.match(routes, /reopens after each repayment until the lender’s end date.*needs a borrower/)
  assert.match(routes, /same loan continues until either side gives notice/)
  const faq = html.match(/<details name="faq"><summary>Can I keep lending automatically\?[\s\S]*?<\/details>/)[0]
  assert.match(faq, /Pay back<\/strong> ends the loan on repayment/)
  assert.match(faq, /Keep lending<\/strong>.*until your chosen date.*needs a borrower/)
  assert.match(faq, /Auto-renew<\/strong>.*same loan.*either side gives notice/)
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
