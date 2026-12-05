import type {
  AssignmentDetail, AssignmentGradingState, AssignmentInput, AssignmentSummary, GradeUpdateInput, GradeView,
  GradebookRow, SubmissionListItem,
} from "@code-arena/shared";
import { request } from "./api";

export const listAssignments = () => request<AssignmentSummary[]>("/assignments");
export const getAssignment = (id: string) => request<AssignmentDetail>(`/assignments/${id}`);
export const createAssignment = (body: AssignmentInput) =>
  request<AssignmentDetail>("/assignments", { method: "POST", body: JSON.stringify(body) });
export const updateAssignment = (id: string, body: AssignmentInput) =>
  request<AssignmentDetail>(`/assignments/${id}`, { method: "PUT", body: JSON.stringify(body) });
export const deleteAssignment = (id: string) => request<unknown>(`/assignments/${id}`, { method: "DELETE" });
export const listSubmissions = (id: string) => request<SubmissionListItem[]>(`/assignments/${id}/submissions`);

export const LANGUAGE_LABEL = { cpp: "C++", python: "Python" } as const;
export const GRADING_LABEL = { open: "Đang mở", grading: "Đang chấm", graded: "Đã chấm xong" } as const;

export function formatDateTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString("vi-VN") : "Không hạn";
}
export const GRADING_VARIANT = {
  open: "outline",
  grading: "secondary",
  graded: "default",
} as const;

export const startGrading = (id: string) =>
  request<{ instanceId: string }>(`/assignments/${id}/grade`, { method: "POST" });
export const getGradingState = (id: string) => request<AssignmentGradingState>(`/assignments/${id}/grading`);
export const getGradebook = (id: string) => request<GradebookRow[]>(`/assignments/${id}/gradebook`);
export const updateGrade = (submissionId: string, body: GradeUpdateInput) =>
  request<GradeView>(`/grades/${submissionId}`, { method: "PATCH", body: JSON.stringify(body) });
