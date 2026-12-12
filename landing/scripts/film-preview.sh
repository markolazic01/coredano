#!/bin/sh
# Build the silent excerpts locally. The full film and its caption track stay intact.
set -eu
cd "$(dirname "$0")/../public/media"
ffmpeg -nostdin -loglevel error -y -i YieldLoan-Share.mp4 -an -sn \
  -vf "select='between(t,0.65,4.35)+between(t,35,38.75)+between(t,47.5,50)+between(t,53.35,57.4)',setpts=N/(48*TB),fps=24,scale=960:540:flags=lanczos" \
  -c:v libx264 -preset slow -crf 21 -pix_fmt yuv420p -movflags +faststart film-preview.mp4
ffmpeg -nostdin -loglevel error -y -ss 1.75 -i film-preview.mp4 -frames:v 1 -quality 91 film-preview.webp
