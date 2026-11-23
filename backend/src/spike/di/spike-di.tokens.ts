export const SPIKE_GREETING = "SPIKE_GREETING";

export interface SpikeGreetingProvider {
  greet(name: string): string;
}
