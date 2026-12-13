import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, approach, chapter, layers, passProgress, receiptProgress } from '../public/scroll.mjs'

test('UC1/UC2: the gondola only appears on a fully extended cable in either direction', () => {
  for (const phone of [false, true]) {
    const poses = Array.from({ length: 1001 }, (_, i) => approach(i / 1000, phone, false))
    assert.deepEqual(poses[0], { spread: 0, arrival: 0, cabin: 0 })
    assert.deepEqual(poses.at(-1), { spread: 1, arrival: 1, cabin: 1 })
    assert.ok(poses.some(({ spread, cabin }) => spread === 1 && cabin === 0))
    assert.ok(poses.some(({ cabin }) => cabin > 0 && cabin < 1))
    for (const { spread, cabin, arrival } of poses) {
      if (cabin > 0) assert.equal(spread, 1)
      assert.ok(arrival >= cabin)
    }
    // Reduced motion and the static fallback have a separate, straight cable.
    assert.deepEqual(approach(0, phone, true), { spread: 0, arrival: 1, cabin: 1 })
  }
})

test('UC2/UC3: cabin clears before the yield wave and the passes replace the discs without a gap', () => {
  assert.deepEqual(layers(0), { cabin: 1, wave: 0, passes: 0 })
  assert.deepEqual(layers(1), { cabin: 0, wave: 1, passes: 0 })
  assert.deepEqual(layers(2), { cabin: 0, wave: 1, passes: 1 })
  for (let i = 0; i <= 200; i++) {
    const { cabin, wave, passes } = layers(i / 100)
    assert.equal(cabin * wave, 0)
    if (passes > 0) assert.equal(wave, 1)
    assert.ok(passes >= 0 && passes <= 1)
  }
  assert.equal(layers(1.5).passes, 0.5)
})

test('UC1/UC2/UC3: scrolling back reverses in place, stopping settles, and a fling catches up', () => {
  for (const [from, boundary] of [
    [0, 0.31],
    [1, 0.66],
  ]) {
    const before = boundary - 0.001
    assert.equal(chapter(before), from)
    assert.equal(chapter(boundary), from + 1)
    const mid = advance(from, boundary, 0.18)
    assert.equal(mid, from + 0.5)
    assert.equal(advance(mid, before, 0.09), from + 0.25)
    for (const fps of [20, 60, 120]) {
      let scene = from
      for (let i = 0; i < fps * 0.4; i++) scene = advance(scene, boundary, 1 / fps)
      assert.equal(scene, from + 1)
      for (let i = 0; i < fps * 0.4; i++) scene = advance(scene, before, 1 / fps)
      assert.equal(scene, from)
    }
    assert.equal(advance(from, boundary, 0.6), from + 1)
    assert.equal(advance(from, boundary + 0.1, 0.01), from + 1)
    assert.equal(advance(from + 1, boundary - 0.1, 0.01), from)
  }
  assert.equal(advance(0, 0.9, 0.01), 2)
  assert.equal(advance(2, 0, 0.01), 0)
})

test('UC3: rewards progress through the yield chapter and hold before the pass handoff', () => {
  assert.equal(receiptProgress(0.31), 0)
  assert.ok(receiptProgress(0.43) > 0 && receiptProgress(0.43) < 1)
  assert.equal(receiptProgress(0.56), 1)
  assert.equal(receiptProgress(0.65), 1)
  assert.equal(passProgress(0.65), 0)
  assert.equal(passProgress(1), 1)
})
