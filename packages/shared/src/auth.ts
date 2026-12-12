import { z } from "zod";

/** Auth request contracts, shared by the API routes and the login/signup forms. */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

const email = z
  .string()
  .trim()
  .max(254, "Email is too long")
  .pipe(z.email("That doesn't look like a valid email"));

export const signupSchema = z.object({
  name: z.string().trim().min(1, "Please enter a name").max(60, "Name can be up to 60 characters"),
  email,
  password: z
    .string()
    .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
    .max(PASSWORD_MAX, `Password can be up to ${PASSWORD_MAX} characters`),
  inviteCode: z.string().trim().max(64).optional(),
});

export const loginSchema = z.object({
  email,
  // No min length here: wrong passwords should just fail, not leak the rules.
  password: z.string().min(1, "Please enter your password").max(PASSWORD_MAX),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export type UserRole = "user" | "admin";

/** What the browser may know about the logged-in user. */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type SignupMode = "open" | "invite" | "closed";
