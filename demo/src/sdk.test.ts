// DM-SDK-*: the demo binds the frozen SDK API or says exactly what is missing.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { bindSdk, SDK_FUNCTIONS, SdkMissing } from "./sdk.js";

const fn = () => Promise.resolve();
const full = Object.fromEntries(SDK_FUNCTIONS.map((n) => [n, fn]));

void describe("SDK seam", () => {
  void it("DM-SDK-01 passes: functions spread over both entry points bind", () => {
    const [first, ...rest] = SDK_FUNCTIONS;
    const browser = { [first ?? ""]: fn };
    const node = Object.fromEntries(rest.map((n) => [n, fn]));
    assert.equal(typeof bindSdk([browser, node]).buildCreate, "function");
    assert.equal(typeof bindSdk([full]).faucet, "function");
  });

  void it("DM-SDK-01 fails: a missing or non-function export is named", () => {
    const noRepay = Object.fromEntries(Object.entries(full).filter(([k]) => k !== "buildRepay"));
    assert.throws(
      () => bindSdk([noRepay]),
      (e: unknown) => e instanceof SdkMissing && /lacks buildRepay\b/.test(e.message),
    );
    assert.throws(() => bindSdk([{ ...full, faucet: "x" }]), /lacks faucet/);
    assert.throws(() => bindSdk([null, 3]), /lacks buildCreate, buildTake/);
  });
});
