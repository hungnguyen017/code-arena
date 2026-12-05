import { z } from "zod";

/**
 * Enum dùng chung giữa assignments.ts và grading.ts (tách riêng để hai file không import vòng lẫn nhau).
 * Được re-export từ assignments.ts.
 */

export const languageSchema = z.enum(["cpp", "python"]);
export type Language = z.infer<typeof languageSchema>;

export const verdictSchema = z.enum(["AC", "WA", "TLE", "MLE", "RE", "CE"]);
export type Verdict = z.infer<typeof verdictSchema>;

export const submissionStatusSchema = z.enum(["queued", "running", "judged", "error"]);
export type SubmissionStatus = z.infer<typeof submissionStatusSchema>;

/** Thông tin rút gọn của sinh viên kèm theo bài nộp. */
export const studentRefSchema = z.object({ id: z.string(), name: z.string(), email: z.string() });
