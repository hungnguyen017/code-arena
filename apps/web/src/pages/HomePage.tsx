import { useAuth } from "../lib/auth";
import { StudentAssignmentsPage } from "./student/StudentAssignmentsPage";
import { TeacherAssignmentsPage } from "./teacher/TeacherAssignmentsPage";

/** "/" — danh sách bài tập theo vai trò. */
export function HomePage() {
  const { me } = useAuth();
  return me?.role === "teacher" ? <TeacherAssignmentsPage /> : <StudentAssignmentsPage />;
}

/** "/assignments/:id" — GV: chi tiết + danh sách bài nộp; SV: đề + editor + nộp bài. */
export function AssignmentPage() {
  const { me } = useAuth();
  return me?.role === "teacher" ? <TeacherAssignmentPage /> : <StudentAssignmentPage />;
}

import { StudentAssignmentPage } from "./student/StudentAssignmentPage";
import { TeacherAssignmentPage } from "./teacher/TeacherAssignmentPage";
