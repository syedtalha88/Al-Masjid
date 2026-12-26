// `GET /health` of both APIs (03 §3, §4): for the container check, the uptime monitor and the admin app, which tells its
// people when the database is down (F88).
import { z } from 'zod';

const dependencyStateSchema = z.enum(['ok', 'down', 'unchecked']);

export const healthSchema = z
  .object({
    ok: z.boolean(),
    service: z.enum(['api-public', 'api-admin']),
    version: z.string(),
    db: dependencyStateSchema,
    redis: dependencyStateSchema,
  })
  .meta({ id: 'HealthResponse' });
export type HealthState = z.infer<typeof dependencyStateSchema>;
