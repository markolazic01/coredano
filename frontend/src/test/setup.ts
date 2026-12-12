import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import fc from "fast-check";
import { afterEach } from "vitest";

// A fixed seed, so every run explores the same cases (as the on-chain gate does).
fc.configureGlobal({ seed: 42, numRuns: 200 });

// The flows build, sign, submit and poll until indexed; under coverage on a busy
// machine that can pass 1 s. Waiting longer changes no assertion.
configure({ asyncUtilTimeout: 4_000 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
