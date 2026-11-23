import { Module } from "@nestjs/common";
import {
  SPIKE_GREETING,
  type SpikeGreetingProvider,
} from "./spike-di.tokens.js";
import { SpikeDiController } from "./spike-di.controller.js";
import { SpikeDiService } from "./spike-di.service.js";

@Module({
  controllers: [SpikeDiController],
  providers: [
    SpikeDiService,
    {
      provide: SPIKE_GREETING,
      useValue: {
        greet: (name: string) => `Hello, ${name}`,
      } satisfies SpikeGreetingProvider,
    },
  ],
})
export class SpikeDiModule {}
