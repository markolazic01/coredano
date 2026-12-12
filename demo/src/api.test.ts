// DM-API-*: the demo reads the REST shapes of INTERFACES.md section 4 and refuses others.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { api, ApiError, asPositionView, asPriceView, type Fetch } from "./api.js";
import { ID, positionView } from "./fixtures.js";

const answer =
  (routes: Record<string, [number, unknown]>): Fetch =>
  (url) => {
    const path = url.replace("http://b/api", "");
    const hit = routes[path];
    if (hit === undefined) return Promise.reject(new Error(`no route ${path}`));
    return Promise.resolve({ status: hit[0], json: () => Promise.resolve(hit[1]) });
  };

void describe("REST client", () => {
  void it("DM-API-01 passes: a PositionView with the documented fields", () => {
    assert.equal(asPositionView(positionView()).id, ID);
  });

  void it("DM-API-01 fails: a bad id, state, phase, cycle, amount or time", () => {
    const bad: Record<string, unknown>[] = [
      { id: "xyz" },
      { state: "open" },
      { phase: "late" },
      { cycle: -1 },
      { terms: { ...positionView().terms, principalAmount: 100 } },
      { terms: { ...positionView().terms, end: { kind: "forever" } } },
      { due: "tomorrow" },
      { holders: null },
    ];
    for (const over of bad) {
      assert.throws(
        () => asPositionView({ ...positionView(), ...over }),
        ApiError,
        JSON.stringify(over),
      );
    }
  });

  void it("DM-API-02 passes: pages through positions and filters by state", async () => {
    const a = positionView();
    const b = positionView({ id: "cd".repeat(28), state: "active", phase: "running" });
    const client = api(
      "http://b/",
      answer({
        "/positions?limit=100&state=active": [200, { positions: [a], next: "c1", syncing: false }],
        "/positions?limit=100&state=active&cursor=c1": [200, { positions: [b], next: null }],
      }),
    );
    assert.deepEqual(
      (await client.positions("active")).map((p) => p.id),
      [a.id, b.id],
    );
  });

  void it("DM-API-03 passes: a missing position and a missing price are null, not errors", async () => {
    const client = api(
      "http://b",
      answer({
        [`/positions/${ID}`]: [404, { error: { code: "not_found", message: "x" } }],
        "/price": [503, { error: { code: "price_unavailable", message: "x" } }],
      }),
    );
    assert.equal(await client.position(ID), null);
    assert.equal(await client.price(), null);
  });

  void it("DM-API-03 fails: other errors carry status and code; a dead backend says so", async () => {
    const client = api(
      "http://b",
      answer({ "/price": [503, { error: { code: "chain_unavailable", message: "x" } }] }),
    );
    await assert.rejects(
      client.price(),
      (e: unknown) => e instanceof ApiError && e.status === 503 && e.code === "chain_unavailable",
    );
    await assert.rejects(api("http://b", answer({})).health(), /did not answer/);
  });

  void it("DM-API-04 passes: portfolio items carry a checked position", async () => {
    const item = {
      side: "borrower",
      unit: "u",
      heldBy: "addr",
      positionId: ID,
      cycle: 0,
      current: false,
      position: positionView(),
    };
    const client = api(
      "http://b",
      answer({ "/portfolio?address=a1&address=a2": [200, { items: [item], syncing: false }] }),
    );
    const [got] = await client.portfolio(["a1", "a2"]);
    assert.equal(got?.current, false);
  });

  void it("DM-API-04 fails: an unknown side or a malformed position", async () => {
    const bad = { side: "both", position: positionView() };
    const client = api("http://b", answer({ "/portfolio?address=a": [200, { items: [bad] }] }));
    await assert.rejects(client.portfolio(["a"]), /side unknown/);
    assert.throws(() => asPriceView({ num: 1, den: 1 }), /num\/den/);
    assert.equal(
      asPriceView({ num: "1", den: "2", asOf: 1, fresh: true, adaPrice: 0.5 }).adaPrice,
      0.5,
    );
  });
});
