#!/bin/sh
# `npm ci` in the current directory, skipped when node_modules was installed by this script
# from the same package.json and package-lock.json (their hash is kept in
# node_modules/.ci-stamp). A changed manifest or lockfile, or no node_modules, installs again;
# `just clean` in the component forces it.
set -eu
want=$(node -e 'const c=require("node:crypto").createHash("sha256");for(const f of ["package.json","package-lock.json"])c.update(require("node:fs").readFileSync(f));console.log(c.digest("hex"))')
stamp=node_modules/.ci-stamp
if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$want" ]; then
  echo "· node_modules matches package-lock.json, npm ci skipped"
  exit 0
fi
npm ci --no-fund --no-audit --loglevel=error
echo "$want" >"$stamp"
