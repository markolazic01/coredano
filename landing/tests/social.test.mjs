import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const origin = 'https://coredano.onrender.com'
const root = new URL('../public/', import.meta.url)
for (const [file, path] of [
  ['index.html', '/'],
  ['../../frontend/index.html', '/app/'],
]) {
  test('UC1/UC2: ' + path + ' serves a complete social card without JavaScript', () => {
    const html = readFileSync(new URL(file, root), 'utf8')
    const head = html.split('<script')[0]
    const tags = new Map()
    for (const [, key, value] of head.matchAll(
      /<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]+)"/g,
    )) {
      assert.ok(!tags.has(key), 'duplicate metadata: ' + key)
      tags.set(key, value)
    }
    const title = head.match(/<title>([^<]+)<\/title>/)[1].trim()
    assert.equal(tags.get('og:type'), 'website')
    assert.equal(tags.get('og:site_name'), 'YieldLoan')
    assert.equal(tags.get('og:url'), origin + path)
    assert.equal(tags.get('twitter:card'), 'summary_large_image')
    assert.doesNotMatch(head, /—|&mdash;|&#8212;| -- /)
    for (const prefix of ['og:', 'twitter:']) {
      assert.equal(tags.get(prefix + 'title'), title)
      assert.equal(tags.get(prefix + 'description'), tags.get('description'))
      assert.match(tags.get(prefix + 'description'), /staking rewards/)
      assert.equal(tags.get(prefix + 'image'), tags.get('og:image'))
      assert.match(tags.get(prefix + 'image:alt'), /YieldLoan/)
    }
    const image = new URL(tags.get('og:image'))
    assert.equal(image.origin, origin)
    assert.match(image.pathname, /^\/media\/yieldloan-[a-z]+-v\d+\.jpg$/)
    assert.equal(tags.get('og:image:type'), 'image/jpeg')
    const jpg = readFileSync(new URL(image.pathname.slice(1), root))
    assert.ok(jpg.length < 500_000)
    assert.equal(jpg.readUInt16BE(0), 0xffd8)
    const sof = jpg.indexOf(Buffer.from([0xff, 0xc0]))
    assert.ok(sof > 0, 'baseline JPEG frame')
    assert.equal(jpg.readUInt16BE(sof + 5), 630)
    assert.equal(jpg.readUInt16BE(sof + 7), 1200)
    assert.equal(tags.get('og:image:width'), '1200')
    assert.equal(tags.get('og:image:height'), '630')
    if (path === '/') {
      assert.ok(head.includes('rel="canonical" href="' + origin + '/"'))
      assert.match(tags.get('og:description'), /Cardano/)
    } else {
      assert.match(tags.get('og:description'), /Test tokens/)
      assert.doesNotMatch(head, /\?amount=|positions\//)
    }
  })
}
