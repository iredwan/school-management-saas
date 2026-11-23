import { bFn } from "./spike-di.circular-ok-b.js";

export function aCallsB(): string {
  return `a-calls-b: ${bFn()}`;
}
