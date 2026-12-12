# YieldLoan landing page

The hosted homepage uses the static files in `public/` and links to the React app at
`/app/` and `/app/lend`. The app is built from this repository's `frontend/`.
No compiled wallet or mock application is kept here.

Run `just -f landing/Justfile check` from the repository root. For a combined preview,
see [hosting](../hosting/README.md).

- The USDCx examples use a fixed opening price and illustrative rewards. The form in
  the app uses the configured network's asset, presets and protocol price.
- The full film, English captions and silent excerpt are in `public/media/`.
  Run `sh landing/scripts/film-preview.sh` with FFmpeg to regenerate the excerpt.
- The only actions that request sound are explicit film and chapter plays.
