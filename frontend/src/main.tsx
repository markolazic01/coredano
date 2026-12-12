import "./polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import "@fontsource/inter-tight/400.css";
import "@fontsource/inter-tight/500.css";
import "@fontsource/inter-tight/600.css";
import "@fontsource/inter-tight/700.css";
import "@fontsource/jetbrains-mono/500.css";
import "./tokens.css";
import "./styles.css";
import "./design.css";
import { defaultDeps } from "./app/defaultDeps";
import { DepsProvider } from "./app/deps";
import { RefreshProvider } from "./app/refresh";
import { routes } from "./app/routes";
import { WalletProvider } from "./app/wallet";
import { readEnv } from "./lib/env";

async function start(): Promise<void> {
  const env = readEnv(import.meta.env);
  let deps = defaultDeps(env);
  // A literal check, so a real build drops the mock API and wallet chunks.
  if (import.meta.env.VITE_API_MOCKS === "true") {
    const [{ startMockApi }, { mockDeps }] = await Promise.all([
      import("./mocks/browser"),
      import("./app/mockDeps"),
    ]);
    await startMockApi(env.backendUrl);
    deps = mockDeps(env);
  }
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <DepsProvider deps={deps}>
        <RefreshProvider>
          <WalletProvider>
            <RouterProvider
              router={createBrowserRouter(routes, {
                basename: import.meta.env.BASE_URL,
              })}
            />
          </WalletProvider>
        </RefreshProvider>
      </DepsProvider>
    </StrictMode>,
  );
}

void start();
