import { describe, expect, it, vi } from "vitest";
import { loadScreen } from "./lazyScreen";

// Found by the monkey (demo/monkey, seed 2): offline, a screen's chunk fails to load; React.lazy
// keeps that rejection, so the screen stays broken after the network is back, until a reload.
describe("loadScreen", () => {
  it("waits for the network and loads again after an offline failure", async () => {
    const online = new EventTarget();
    const env = {
      isOnline: () => false,
      onOnline: (f: () => void) => {
        online.addEventListener("online", f, { once: true });
      },
    };
    const load = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValueOnce(
        new TypeError("Failed to fetch dynamically imported module"),
      )
      .mockResolvedValueOnce({ default: "Borrow" });
    const result = loadScreen(load, env);
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    online.dispatchEvent(new Event("online"));
    await expect(result).resolves.toEqual({ default: "Borrow" });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("retries once when online, then rejects so RouteError offers a reload", async () => {
    const env = { isOnline: () => true, onOnline: () => undefined };
    const error = new TypeError("Failed to fetch dynamically imported module");
    const load = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValue(error);
    await expect(loadScreen(load, env, 0)).rejects.toBe(error);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a blip while online: the retry loads it", async () => {
    const env = { isOnline: () => true, onOnline: () => undefined };
    const load = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ default: "Lend" });
    await expect(loadScreen(load, env, 0)).resolves.toEqual({
      default: "Lend",
    });
  });
});
