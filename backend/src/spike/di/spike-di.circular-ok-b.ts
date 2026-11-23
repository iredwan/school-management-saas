import { aCallsB } from "./spike-di.circular-ok-a.js";

export function bFn(): string {
  return "B()";
}

export function bCallsA(): string {
  return `b-calls-a via ${typeof aCallsB}`;
}
