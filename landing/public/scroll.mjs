import { ease } from './weave.mjs'

const clamp = (x) => Math.min(1, Math.max(0, x))
const loanEnd = 0.31
const yieldEnd = 0.66

export function chapter(p) {
  return p < loanEnd ? 0 : p < yieldEnd ? 1 : 2
}

// Finish the fold before revealing anything suspended from the cable.
// On narrow screens the ribbon has to pass behind a full column of text.
export function approach(entrance, phone, fixed) {
  if (fixed) return { spread: 0, arrival: 1, cabin: 1 }
  const start = phone ? 0.4 : 0.04
  const dock = phone ? 0.86 : 0.78
  const spread = clamp((entrance - start) / (dock - start))
  return {
    spread,
    arrival: ease((entrance - dock + 0.045) / 0.09),
    cabin: ease((entrance - dock - 0.025) / (phone ? 0.11 : 0.15)),
  }
}

// A reversal continues from the current frame. Finish in 360 ms at rest,
// or within 9% of the pinned scroll distance on a faster swipe.
export function advance(scene, p, dt) {
  const target = chapter(p)
  if (scene === target || Math.abs(target - scene) > 1) return target
  const forward = target > scene
  const boundary = scene > 1 || target === 2 ? yieldEnd : loanEnd
  const remaining = Math.min(Math.abs(target - scene) - dt / 0.36, 1 - Math.abs(p - boundary) / 0.09)
  return target + (forward ? -1 : 1) * Math.max(0, remaining)
}

export function layers(scene) {
  // The cabin must be gone before the reward wave bends the cable, in either direction.
  return {
    cabin: 1 - ease(scene / 0.4),
    wave: ease((scene - 0.4) / 0.6),
    passes: ease(scene - 1),
  }
}

export function passProgress(p) {
  return clamp((p - yieldEnd) / (1 - yieldEnd))
}

export function receiptProgress(p) {
  return ease((p - loanEnd) / 0.24)
}
