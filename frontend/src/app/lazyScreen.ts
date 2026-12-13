import { lazy, type ComponentType } from "react";

export interface Network {
  isOnline(): boolean;
  onOnline(f: () => void): void;
}

const browserNetwork: Network = {
  isOnline: () => navigator.onLine,
  onOnline: (f) => {
    window.addEventListener("online", f, { once: true });
  },
};

/**
 * Loads a screen's chunk; a failure offline waits for the network and loads again, a failure
 * online retries once. React.lazy keeps a rejection for the life of the tab, so without this a
 * network blip leaves the screen broken until a reload.
 */
export async function loadScreen<T>(
  load: () => Promise<T>,
  network: Network = browserNetwork,
  retryMs = 1_000,
): Promise<T> {
  try {
    return await load();
  } catch {
    if (!network.isOnline()) {
      await new Promise<void>((resolve) => {
        network.onOnline(resolve);
      });
    } else {
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
    return load();
  }
}

/** React.lazy for a route's screen, through loadScreen. */
export function lazyScreen<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
) {
  return lazy(() => loadScreen(load));
}
