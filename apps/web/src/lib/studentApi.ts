import type {
  AssignmentDetail,
  Language,
  AssignmentSummary,
  RunResult,
  SubmissionDetail,
  SubmissionListItem,
} from "@code-arena/shared";
import { request } from "./api";

export const listAssignments = () => request<AssignmentSummary[]>("/assignments");
export const getAssignment = (id: string) => request<AssignmentDetail>(`/assignments/${id}`);
export const runSamples = (id: string, language: Language, sourceCode: string) =>
  request<RunResult>(`/assignments/${id}/run`, { method: "POST", body: JSON.stringify({ language, sourceCode }) });
export const submitCode = (id: string, language: Language, sourceCode: string) =>
  request<{ id: string }>(`/assignments/${id}/submissions`, { method: "POST", body: JSON.stringify({ language, sourceCode }) });
export const listSubmissions = (id: string) => request<SubmissionListItem[]>(`/assignments/${id}/submissions`);
export const getSubmission = (id: string) => request<SubmissionDetail>(`/submissions/${id}`);

export function formatDeadline(iso: string | null): { text: string; past: boolean } {
  if (!iso) return { text: "Không hạn", past: false };
  const d = new Date(iso);
  return { text: d.toLocaleString("vi-VN"), past: d.getTime() < Date.now() };
}
