import { z } from "zod";

/**
 * Enums shared between assignments.ts and grading.ts (kept separate so the two files do not import each other circularly).
 * Re-exported from assignments.ts.
 */

export const languageSchema = z.enum(["cpp", "python"]);
export type Language = z.infer<typeof languageSchema>;

export const verdictSchema = z.enum(["AC", "WA", "TLE", "MLE", "RE", "CE"]);
export type Verdict = z.infer<typeof verdictSchema>;

export const submissionStatusSchema = z.enum(["queued", "running", "judged", "error"]);
export type SubmissionStatus = z.infer<typeof submissionStatusSchema>;

/** Brief student info attached to a submission. */
export const studentRefSchema = z.object({ id: z.string(), name: z.string(), email: z.string() });
