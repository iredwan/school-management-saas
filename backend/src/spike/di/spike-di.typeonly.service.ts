import { Injectable } from "@nestjs/common";
import { SpikeInnerService } from "./spike-di.inner.service.js";

/**
 * P0-13 negative case: the dependency is declared ONLY through its TypeScript
 * type (no @Inject token). Under Vitest/esbuild no `design:paramtypes` metadata
 * is emitted, so Nest must fail to resolve `inner` at compile() time.
 */
@Injectable()
export class TypeOnlyService {
  constructor(private readonly inner: SpikeInnerService) {}

  value(): string {
    return this.inner.value();
  }
}
