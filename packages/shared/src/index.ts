import { z } from "zod";

export const roleSchema = z.enum(["teacher", "student"]);
export type Role = z.infer<typeof roleSchema>;

export const oauthProviderSchema = z.enum(["google"]);
export type OAuthProvider = z.infer<typeof oauthProviderSchema>;

export const meSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  avatarUrl: z.string().nullable(),
  role: roleSchema,
});
export type Me = z.infer<typeof meSchema>;
export * from "./settings";
export * from "./assignments";
export * from "./signature";
export * from "./grading";
export * from "./experiments";
