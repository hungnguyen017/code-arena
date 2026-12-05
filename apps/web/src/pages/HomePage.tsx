import { useAuth } from "../lib/auth";
import { StudentAssignmentsPage } from "./student/StudentAssignmentsPage";
import { TeacherAssignmentsPage } from "./teacher/TeacherAssignmentsPage";

/** "/" - assignment list by role. */
export function HomePage() {
  const { me } = useAuth();
  return me?.role === "teacher" ? <TeacherAssignmentsPage /> : <StudentAssignmentsPage />;
}

/** "/assignments/:id" - teacher: details + submission list; student: problem + editor + submit. */
export function AssignmentPage() {
  const { me } = useAuth();
  return me?.role === "teacher" ? <TeacherAssignmentPage /> : <StudentAssignmentPage />;
}

import { StudentAssignmentPage } from "./student/StudentAssignmentPage";
import { TeacherAssignmentPage } from "./teacher/TeacherAssignmentPage";
