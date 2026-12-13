// Architecture rules (docs/stage1/QUALITY.md, Architecture), run by the root `just check`
// through `just arch`. Each message names the allowed path.
const APPS = "^(frontend|backend|demo)/";
const SDK = "^(off-chain/|node_modules/coredano-off-chain/)";
const TEST_HELPER = "(\\.test\\.tsx?$|(^|/)(test|test-devnet|e2e)/|/vitest[^/]*\\.ts$)";

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "frontend-sdk-types-only",
      severity: "error",
      comment:
        "The frontend imports only types from the SDK: `import type … from \"coredano-off-chain\"`. " +
        "The runtime SDK loads lazily, by dynamic import, in frontend/src/lib/tx/sdk.ts only.",
      from: { path: "^frontend/", pathNot: "^frontend/src/lib/tx/sdk\\.ts$" },
      to: { path: SDK, dependencyTypesNot: ["type-only"] },
    },
    {
      name: "frontend-sdk-lazy-load",
      severity: "error",
      comment:
        "frontend/src/lib/tx/sdk.ts loads the SDK with `await import(\"coredano-off-chain\")` " +
        "(a static import puts Mesh in the main chunk) or imports its types.",
      from: { path: "^frontend/src/lib/tx/sdk\\.ts$" },
      to: { path: SDK, dependencyTypesNot: ["type-only", "dynamic-import"] },
    },
    {
      name: "apps-not-each-other",
      severity: "error",
      comment:
        "frontend/ and demo/ never import another app's files: apps meet through the SDK " +
        "(coredano-off-chain) and the backend's HTTP API (docs/v1/INTERFACES.md).",
      from: { path: "^(frontend|demo)/" },
      to: { path: APPS, pathNot: "^$1/" },
    },
    {
      name: "backend-not-frontend",
      severity: "error",
      comment:
        "backend/ never imports frontend/: the frontend calls the backend over HTTP " +
        "(docs/v1/INTERFACES.md); shared shapes live in the SDK (coredano-off-chain).",
      from: { path: "^backend/" },
      to: { path: "^frontend/" },
    },
    {
      name: "backend-not-demo",
      severity: "error",
      comment: "backend/ never imports demo/: the demo drives the backend, not the other way round.",
      from: { path: "^backend/" },
      to: { path: "^demo/" },
    },
    {
      name: "sdk-not-apps",
      severity: "error",
      comment: "The SDK (off-chain/) sits below the apps and never imports frontend/, backend/ or demo/.",
      from: { path: "^off-chain/" },
      to: { path: APPS },
    },
    {
      name: "no-on-chain-imports",
      severity: "error",
      comment:
        "Nothing imports on-chain/: script bytes and shapes come from blueprint/plutus.json " +
        "(AGENTS.md, rule 4), which the SDK reads.",
      from: {},
      to: { path: "^on-chain/" },
    },
    {
      name: "blueprint-through-sdk",
      severity: "error",
      comment:
        "Only the SDK (off-chain/) reads blueprint/plutus.json; the apps get scripts, hashes " +
        "and addresses from the SDK (coredano-off-chain).",
      from: { pathNot: "^off-chain/" },
      to: { path: "^blueprint/" },
    },
    {
      name: "no-circular",
      severity: "error",
      comment: "No import cycles: move what both modules need into a third one they both import.",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-test-helpers-in-product",
      severity: "error",
      comment:
        "Product code never imports test code (*.test.ts, test/, test-devnet/, e2e/); " +
        "move what both need into a product module under src/.",
      from: { path: "^(off-chain|backend|frontend|demo)/src/", pathNot: TEST_HELPER },
      to: { path: TEST_HELPER },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    doNotFollow: { path: ["node_modules", "^off-chain/dist/"] },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "types", "default"],
      extensions: [".ts", ".tsx", ".d.ts", ".js", ".mjs", ".json"],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
