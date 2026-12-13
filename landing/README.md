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

## Link previews

The homepage and app each have a static Open Graph and large X card. Both point to
versioned images on `https://coredano.onrender.com`. Update both HTML heads and the
social test if the public domain changes. The app card is shared by all app routes
and does not include wallet addresses or loan amounts.

The exported JPEGs and icons are committed. To regenerate them locally with Node 24+
from the repository root, install the optional renderer with
`npm install --prefix landing --no-save --package-lock=false @napi-rs/canvas@0.1.80`
and run `node landing/scripts/share.ts`. For new artwork, bump the filename version
in the script and HTML so link preview caches see a new image.
