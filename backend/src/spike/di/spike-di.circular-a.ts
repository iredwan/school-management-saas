import { B_VALUE } from "./spike-di.circular-b.js";

// The explicit annotation is deliberate: an inferred type here makes the
// template-literal types of A_VALUE/B_VALUE recurse until tsc overflows its
// stack (RangeError: Maximum call stack size exceeded) — P0-13 spike finding.
export const A_VALUE: string = `A(<${B_VALUE}>)`;
