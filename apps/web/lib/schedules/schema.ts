import { z } from "zod";
import { isValidTimeZone } from "./time";

export const scheduleInputSchema = z.object({
  title: z.string().trim().min(1, "Give the task a name").max(80),
  prompt: z.string().trim().min(5, "Write what Sahu should do").max(1000),
  search: z.boolean().default(true),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59).default(0),
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]).transform((d) => [...new Set(d)].sort()),
  timeZone: z.string().refine(isValidTimeZone, "Unknown time zone"),
  enabled: z.boolean().default(true),
});
