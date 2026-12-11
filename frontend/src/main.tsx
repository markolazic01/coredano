import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/700.css";
import "./styles.css";
import { routes } from "./app/routes";
import { readEnv } from "./lib/env";

async function start(): Promise<void> {
  const env = readEnv(import.meta.env);
  if (env.apiMocks) {
    const { startMockApi } = await import("./mocks/browser");
    await startMockApi(env.backendUrl);
  }
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={createBrowserRouter(routes)} />
    </StrictMode>,
  );
}

void start();
