import { Inject, Injectable } from "@nestjs/common";
import {
  SPIKE_GREETING,
  type SpikeGreetingProvider,
} from "./spike-di.tokens.js";

@Injectable()
export class SpikeDiService {
  constructor(
    @Inject(SPIKE_GREETING)
    private readonly greetingProvider: SpikeGreetingProvider,
  ) {}

  hello(name: string): string {
    return this.greetingProvider.greet(name);
  }
}
