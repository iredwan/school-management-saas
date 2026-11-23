import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { SpikeInnerService } from "./spike-di.inner.service.js";
import { TypeOnlyService } from "./spike-di.typeonly.service.js";

/**
 * P0-13 negative-case probe: the dependency is declared ONLY through its
 * TypeScript type (no @Inject token).
 *
 * OBSERVED (2026-11-23, Vitest 5.0.5 / esbuild): compile() does NOT throw —
 * esbuild now emits `design:paramtypes` from the tsconfig
 * (experimentalDecorators + emitDecoratorMetadata), so type-only CLASS
 * injection happens to work under this runner. The finding and why the
 * `@Inject(Token)` rule stays anyway are recorded in ADR-004.
 */
describe("P0-13 spike: type-only injection without @Inject (observed behavior)", () => {
  it("compile() resolves and the service works under the current Vitest transform", async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [TypeOnlyService, SpikeInnerService],
    }).compile();

    const service = moduleRef.get(TypeOnlyService);
    expect(service.value()).toBe("inner-value");
  });
});
