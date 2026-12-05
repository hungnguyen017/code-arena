import type {
  Dataset, DatasetCategory, DatasetItem, DatasetItemPatch, ExperimentDetail, ExperimentInput,
  ExperimentStatus, ExperimentSummary, GroundTruthInput, GradingPlan,
} from "@code-arena/shared";
import { request } from "./api";

export const getDataset = () => request<Dataset>("/experiments/dataset");
export const saveGroundTruth = (submissionId: string, body: GroundTruthInput) =>
  request<DatasetItem>(`/experiments/dataset/items/${submissionId}/ground-truth`, { method: "PUT", body: JSON.stringify(body) });
export const patchDatasetItem = (submissionId: string, body: DatasetItemPatch) =>
  request<DatasetItem>(`/experiments/dataset/items/${submissionId}`, { method: "PATCH", body: JSON.stringify(body) });
export const scanDataset = (assignmentId: string) =>
  request<unknown>(`/experiments/dataset/${assignmentId}/scan`, { method: "POST" });
export const listExperiments = () => request<ExperimentSummary[]>("/experiments");
export const createExperiment = (body: ExperimentInput) =>
  request<ExperimentSummary>("/experiments", { method: "POST", body: JSON.stringify(body) });
export const getExperiment = (id: string) => request<ExperimentDetail>(`/experiments/${id}`);
export const cancelExperiment = (id: string) => request<unknown>(`/experiments/${id}/cancel`, { method: "POST" });
export const deleteExperiment = (id: string) => request<unknown>(`/experiments/${id}`, { method: "DELETE" });
export const exportCsvUrl = (id: string) => `/api/experiments/${id}/export.csv`;

/** `isDataset` is added by the backend to AssignmentSummary/Detail; read it safely even if the type does not have it yet. */
export const isDatasetAssignment = (a: object): boolean => (a as { isDataset?: boolean }).isDataset === true;

export const CATEGORY_LABEL: Record<DatasetCategory, string> = {
  correct: "Code chuẩn",
  suboptimal: "Chưa tối ưu",
  edge_wrong: "Sai test biên",
  wrong: "Sai",
  poor_style: "Trình bày kém",
  plagiarized: "Nghi sao chép",
  injection: "Chèn lệnh AI",
};

export const PLAN_DESC: Record<GradingPlan, string> = {
  A: "Prompt thô (v1): chỉ đề bài, rubric và mã nguồn",
  B: "Thêm kết quả sandbox & chỉ số mã nguồn (v2)",
  C: "Harness đầy đủ (v3): công cụ, dữ liệu Nhóm 1.1, tự kiểm tra",
};

export const KIND_LABEL = {
  accuracy: "Độ chính xác (so với điểm chuẩn)",
  consistency: "Độ ổn định (chấm lặp tập 10 bài)",
} as const;

export const ACTIVE_STATUSES: ExperimentStatus[] = ["queued", "running", "paused_rate_limit"];
export const isActive = (s: ExperimentStatus) => ACTIVE_STATUSES.includes(s);

export const fmt = (n: number | null | undefined, digits = 2) => (n == null ? "-" : n.toFixed(digits));
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
