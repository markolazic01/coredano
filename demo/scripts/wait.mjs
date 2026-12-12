// Waits for a demo service. Exits 1 with the reason after the deadline.
//   node wait.mjs devnet            node, indexer and faucet are live
//   node wait.mjs url <url> [secs]  the URL answers 2xx
const [what, url, secs] = process.argv.slice(2);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const get = (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(20_000) });

async function devnet() {
  const api = `${process.env.DEMO_CHAIN_URL ?? "http://localhost:8080/api/v1"}/blocks/latest`;
  const admin = `${process.env.DEMO_ADMIN_URL ?? "http://localhost:10000"}/local-cluster/api`;
  // An all-zero key hash: nobody can spend the probe's ADA.
  const probe = "addr_test1vqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqd9tg5t";
  let first;
  for (;;) {
    const [block, tip] = await Promise.all([
      get(api).then((r) => (r.ok ? r.json() : null)),
      get(`${admin}/admin/devnet/tip`).then((r) => (r.ok ? r.json() : null)),
    ]).catch(() => [null, null]);
    const height = tip?.tips?.find((t) => t.nodeName === "node-1")?.blockNumber;
    if (Number.isInteger(height) && Number.isInteger(block?.height)) {
      first ??= height;
      // A genesis tip answers too; wait for forged blocks the indexer has caught up with.
      if (height > first && block.height >= first) break;
    }
    await sleep(2_000);
  }
  // On slow machines the first faucet top-ups fail; wait for one to land.
  for (;;) {
    const res = await get(`${admin}/addresses/topup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: probe, adaAmount: 2 }),
    }).catch(() => null);
    if (res?.ok) return;
    await sleep(3_000);
  }
}

async function answers(target) {
  for (;;) {
    if ((await get(target).catch(() => null))?.ok) return;
    await sleep(1_000);
  }
}

const deadline = Number(secs ?? 180) * 1000;
const timer = setTimeout(() => {
  process.stderr.write(`✗ timed out waiting for ${what === "devnet" ? "the devnet" : url}\n`);
  process.exit(1);
}, deadline);
await (what === "devnet" ? devnet() : answers(url));
clearTimeout(timer);
