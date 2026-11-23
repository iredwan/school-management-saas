import { A_VALUE } from "./spike-di.circular-a.js";

// See circular-a.ts: explicit annotation breaks the tsc type-inference cycle.
export const B_VALUE: string = `B(<${A_VALUE}>)`;
