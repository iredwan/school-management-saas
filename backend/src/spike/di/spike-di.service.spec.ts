import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { SPIKE_GREETING } from "./spike-di.tokens.js";
import { SpikeDiService } from "./spike-di.service.js";

describe("P0-13 spike: unit DI with explicit @Inject(Token)", () => {
  it("resolves a string-token dependency declared with @Inject", async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        SpikeDiService,
        {
          provide: SPIKE_GREETING,
          useValue: { greet: (name: string) => `Hello, ${name}` },
        },
      ],
    }).compile();

    const service = moduleRef.get(SpikeDiService);
    expect(service.hello("vitest")).toBe("Hello, vitest");
  });
});
