import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import fc from "fast-check";
import { afterEach } from "vitest";

// A fixed seed, so every run explores the same cases (as the on-chain gate does).
fc.configureGlobal({ seed: 42, numRuns: 200 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
