import {z} from "zod";

export const themeSchema=z.enum(["system","light","dark"]);
export const accountPreferencesSchema=z.object({
  displayName:z.string(),
  theme:themeSchema,
  optionalReviewReminderEmail:z.boolean(),
  updatedAt:z.string(),
  guard:z.string().regex(/^[a-f0-9]{64}$/),
  themeVersion:z.string().regex(/^[a-f0-9]{64}$/).nullable(),
});
export type AccountPreferences=z.infer<typeof accountPreferencesSchema>;
export const accountUpdateSchema=z.strictObject({
  displayName:z.string().trim().min(2).max(120),
  theme:themeSchema,
  optionalReviewReminderEmail:z.boolean(),
  guard:z.string().regex(/^[a-f0-9]{64}$/),
  intent:z.uuid(),
});
export type AccountUpdate=z.infer<typeof accountUpdateSchema>;
