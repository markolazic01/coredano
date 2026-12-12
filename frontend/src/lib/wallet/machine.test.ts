import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  pickerOpen,
  walletReducer,
  type WalletEvent,
  type WalletMachine,
} from "./machine";
import type { ConnectedWallet, WalletAdapter } from "./types";

const adapter: WalletAdapter = {
  id: "a",
  name: "A",
  kind: "demo",
  connect: () => Promise.reject(new Error("unused")),
};
const wallet = {
  id: "a",
  name: "A",
  kind: "demo",
  address: "addr",
} as ConnectedWallet;
const run = (
  events: WalletEvent[],
  from: WalletMachine = { kind: "disconnected" },
) => events.reduce(walletReducer, from);

describe("wallet machine (machines.json, Wallet connection)", () => {
  it("open → discovering → listed → connecting → connected", () => {
    const s = run([
      { type: "open", attempt: 1 },
      { type: "listed", attempt: 1, adapters: [adapter] },
      { type: "pick", attempt: 2, id: "a" },
      { type: "connected", attempt: 2, wallet },
    ]);
    expect(s).toEqual({ kind: "connected", wallet, issue: null });
    expect(pickerOpen(s)).toBe(false);
  });

  it("no adapters is none-found; a failed load is load-failed, not 'none installed' (WAL-3)", () => {
    expect(
      run([
        { type: "open", attempt: 1 },
        { type: "listed", attempt: 1, adapters: [] },
      ]).kind,
    ).toBe("none-found");
    const failed = run([
      { type: "open", attempt: 1 },
      { type: "list-failed", attempt: 1, error: "chunk" },
    ]);
    expect(failed).toEqual({ kind: "load-failed", error: "chunk" });
    expect(pickerOpen(failed)).toBe(true);
  });

  it("a connect error can be retried from the list", () => {
    const s = run([
      { type: "open", attempt: 1 },
      { type: "listed", attempt: 1, adapters: [adapter] },
      { type: "pick", attempt: 2, id: "a" },
      { type: "connect-failed", attempt: 2, error: "refused" },
      { type: "pick", attempt: 3, id: "a" },
    ]);
    expect(s).toMatchObject({ kind: "connecting", attempt: 3 });
  });

  it("closing the picker drops the attempt and its error (WAL-4, WAL-5)", () => {
    const s = run([
      { type: "open", attempt: 1 },
      { type: "listed", attempt: 1, adapters: [adapter] },
      { type: "pick", attempt: 2, id: "a" },
      { type: "close" },
      { type: "connected", attempt: 2, wallet },
    ]);
    expect(s.kind).toBe("disconnected");
  });

  it("a late answer from an older attempt changes nothing", () => {
    const listed = run([
      { type: "open", attempt: 1 },
      { type: "open", attempt: 2 },
      { type: "listed", attempt: 1, adapters: [] },
    ]);
    expect(listed).toEqual({ kind: "discovering", attempt: 2 });
  });

  it("restoring after a reload connects silently or falls back (TX-5)", () => {
    expect(
      run([
        { type: "restore", attempt: 1 },
        { type: "connected", attempt: 1, wallet },
      ]).kind,
    ).toBe("connected");
    expect(
      run([
        { type: "restore", attempt: 1 },
        { type: "restore-failed", attempt: 1 },
      ]).kind,
    ).toBe("disconnected");
    expect(pickerOpen({ kind: "restoring", attempt: 1 })).toBe(false);
  });

  it("issues attach to a connected wallet only, and clear (WAL-1, WAL-2)", () => {
    const c: WalletMachine = { kind: "connected", wallet, issue: null };
    expect(
      walletReducer(c, { type: "issue", issue: "wrong-network" }),
    ).toMatchObject({ issue: "wrong-network" });
    expect(walletReducer(c, { type: "issue", issue: "locked" })).toMatchObject({
      issue: "locked",
    });
    expect(
      run(
        [
          { type: "issue", issue: "account-changed" },
          { type: "issue", issue: null },
        ],
        c,
      ),
    ).toMatchObject({
      issue: null,
    });
    expect(
      walletReducer(
        { kind: "disconnected" },
        { type: "issue", issue: "locked" },
      ).kind,
    ).toBe("disconnected");
  });

  it("opening while connected does nothing; disconnect always disconnects", () => {
    const c: WalletMachine = { kind: "connected", wallet, issue: null };
    expect(walletReducer(c, { type: "open", attempt: 9 })).toBe(c);
    expect(walletReducer(c, { type: "close" })).toBe(c);
    expect(walletReducer(c, { type: "disconnect" }).kind).toBe("disconnected");
    expect(
      walletReducer(
        { kind: "none-found" },
        { type: "pick", attempt: 1, id: "a" },
      ).kind,
    ).toBe("none-found");
  });

  it("only the newest attempt can connect (property)", () => {
    const ev = fc.oneof(
      fc
        .integer({ min: 1, max: 6 })
        .map((attempt): WalletEvent => ({ type: "open", attempt })),
      fc.integer({ min: 1, max: 6 }).map((attempt): WalletEvent => ({
        type: "listed",
        attempt,
        adapters: [adapter],
      })),
      fc
        .integer({ min: 1, max: 6 })
        .map((attempt): WalletEvent => ({ type: "pick", attempt, id: "a" })),
      fc.integer({ min: 1, max: 6 }).map((attempt): WalletEvent => ({
        type: "connected",
        attempt,
        wallet,
      })),
      fc.integer({ min: 1, max: 6 }).map((attempt): WalletEvent => ({
        type: "connect-failed",
        attempt,
        error: 1,
      })),
      fc.constant<WalletEvent>({ type: "close" }),
    );
    fc.assert(
      fc.property(fc.array(ev, { maxLength: 30 }), (events) => {
        let s: WalletMachine = { kind: "disconnected" };
        for (const e of events) {
          const before = s;
          s = walletReducer(s, e);
          if (
            e.type === "connected" &&
            s.kind === "connected" &&
            before.kind !== "connected"
          ) {
            expect(
              before.kind === "connecting" || before.kind === "restoring",
            ).toBe(true);
            expect("attempt" in before && before.attempt).toBe(e.attempt);
          }
        }
      }),
    );
  });
});
