// DM-WAL-*: demo wallets are stable per namespace and never shared across namespaces.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { validateMnemonic } from "bip39";

import { MAIN_NAMESPACE } from "./config.js";
import {
  allWallets,
  demoMnemonic,
  demoWallets,
  e2eLabel,
  e2eWallets,
  E2E_SPECS,
  viteDemoWallets,
  walletByLabel,
} from "./wallets.js";

void describe("demo wallets", () => {
  void it("DM-WAL-01 passes: the default namespace keeps the stage 1 addresses", () => {
    // Stage 1 derived sha256("yieldloan-demo:" + label); the live demo depends on it.
    // The first words below were produced by the stage 1 code (master:demo/src/wallets.ts).
    const stage1: Record<string, string> = {
      Borrower: "bubble garment tuition above",
      "Lender A": "law orient small hire",
      "Lender B": "pink match two orphan",
      "Lender C": "aerobic frozen multiply nephew",
    };
    for (const [label, start] of Object.entries(stage1)) {
      assert.ok(demoMnemonic(label, MAIN_NAMESPACE).startsWith(`${start} `), label);
    }
    assert.equal(demoWallets()[0]?.words, demoMnemonic("Borrower"));
    for (const w of demoWallets()) assert.ok(validateMnemonic(w.words), w.label);
  });

  void it("DM-WAL-01 fails: another label or namespace never gives the same words", () => {
    assert.notEqual(demoMnemonic("Lender A"), demoMnemonic("Lender B"));
    assert.ok(!demoMnemonic("Borrower", "yieldloan-side").startsWith("bubble garment tuition"));
  });

  void it("DM-WAL-02 passes: a side namespace shares no mnemonic with the live demo", () => {
    const live = new Set(allWallets(MAIN_NAMESPACE, true).map((w) => w.words));
    for (const w of allWallets("yieldloan-side", true)) assert.ok(!live.has(w.words), w.label);
  });

  void it("DM-WAL-03 passes: labels are unique and each e2e spec has its own wallets", () => {
    const all = allWallets("x", true);
    assert.equal(new Set(all.map((w) => w.label)).size, all.length);
    assert.equal(e2eWallets("x").length, E2E_SPECS.length * 3 + 1);
    assert.equal(walletByLabel(all, e2eLabel("uc4", "borrower")).role, "borrower");
    assert.equal(walletByLabel(all, "Buyer").role, "buyer");
  });

  void it("DM-WAL-03 fails: an unknown label, or an e2e label without the e2e set", () => {
    assert.throws(() => walletByLabel(allWallets("x", true), "Nobody"), /no demo wallet/);
    assert.throws(() => walletByLabel(allWallets("x", false), "UC4 borrower"), /no demo wallet/);
  });

  void it("DM-WAL-04 passes: the frontend gets labels and words only", () => {
    const parsed = JSON.parse(viteDemoWallets(demoWallets())) as Record<string, unknown>[];
    assert.deepEqual(Object.keys(parsed[0] ?? {}), ["label", "words"]);
    assert.equal(parsed.length, 6);
  });
});
