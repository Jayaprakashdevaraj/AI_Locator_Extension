import { z } from 'zod';

export const HealthResponseSchema = z
  .object({
    status: z.literal('ok'),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const SystemInfoResponseSchema = z
  .object({
    name: z.string(),
    version: z.string(),
    contractVersion: z.string(),
    uptimeSeconds: z.number().int().nonnegative(),
    capabilities: z.array(z.string()),
  })
  .strict();
export type SystemInfoResponse = z.infer<typeof SystemInfoResponseSchema>;
