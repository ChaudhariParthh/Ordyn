import { z } from "zod";

export const organizationSettingsSchema = z.object({
  name: z.string(),
  slug: z.string(),
  timezone: z.string(),
  defaultCurrency: z.enum(["USD", "INR"]),
  guard: z.string().regex(/^[a-f0-9]{64}$/),
});
export type OrganizationSettings = z.infer<typeof organizationSettingsSchema>;

export const organizationUpdateSchema = z.strictObject({
  orgId: z.uuid(),
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().toLowerCase().max(63).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  timezone: z.string().max(80).refine(value => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return value === "UTC" || Intl.supportedValuesOf("timeZone").includes(value); }
    catch { return false; }
  }),
  defaultCurrency: z.enum(["USD", "INR"]),
  guard: z.string().regex(/^[a-f0-9]{64}$/),
  intent: z.uuid(),
});
export type OrganizationUpdate = z.infer<typeof organizationUpdateSchema>;
export type OrganizationActionResult =
  | { ok: true; settings: OrganizationSettings; intent: string }
  | { ok: false; message: string };
