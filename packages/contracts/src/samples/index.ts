import { z } from "zod";

export const sampleEchoSchema = z.strictObject({
  name: z.string().min(2),
  age: z.number().int().positive(),
});

export type SampleEchoDto = z.infer<typeof sampleEchoSchema>;
