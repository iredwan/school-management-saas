import { describe, expect, it } from "vitest";

/**
 * P0-13 probe: module-level `const` circular imports under the Vitest/esbuild
 * transform. OBSERVED: the import does NOT throw (unlike native Node ESM,
 * which raises a TDZ ReferenceError) — the partially-initialized binding is
 * read as `undefined` and leaks into the exported value. The native-ESM
 * behavior is proven separately against the compiled dist with `node -e`
 * (evidence recorded in ADR-004).
 */
describe("P0-13 spike: ESM circular imports under the Vitest transform", () => {
  it("does not throw, but leaks `undefined` into the circular value", async () => {
    const mod = await import("./spike-di.circular-a.js");
    expect(mod.A_VALUE).toBe("A(<B(<undefined>)>)");
  });

  it("hoisted function declarations survive the same circle after restructuring", async () => {
    const mod = await import("./spike-di.circular-ok-a.js");
    expect(mod.aCallsB()).toBe("a-calls-b: B()");
  });
});
