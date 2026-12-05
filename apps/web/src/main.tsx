import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { Layout, TeacherOnly } from "./components/Layout";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "./lib/auth";
import { AssignmentPage, HomePage } from "./pages/HomePage";
import { LoginPage } from "./pages/LoginPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SubmissionPage } from "./pages/student/SubmissionPage";
import { ExperimentDetailPage } from "./pages/teacher/ExperimentDetailPage";
import { ExperimentsPage } from "./pages/teacher/ExperimentsPage";
import { AssignmentEditorPage } from "./pages/teacher/AssignmentEditorPage";
import "./styles.css";

const teacher = (el: React.ReactNode) => <TeacherOnly>{el}</TeacherOnly>;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <TooltipProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="settings" element={teacher(<SettingsPage />)} />
            <Route path="experiments" element={teacher(<ExperimentsPage />)} />
            <Route path="experiments/:id" element={teacher(<ExperimentDetailPage />)} />
            <Route path="assignments/new" element={teacher(<AssignmentEditorPage />)} />
            <Route path="assignments/:id/edit" element={teacher(<AssignmentEditorPage />)} />
            <Route path="assignments/:id" element={<AssignmentPage />} />
            {/* Shared by teachers and students; the API returns data by role. */}
            <Route path="submissions/:id" element={<SubmissionPage />} />
            <Route path="*" element={<HomePage />} />
          </Route>
        </Routes>
      </BrowserRouter>
      <Toaster richColors position="top-right" />
      </TooltipProvider>
    </AuthProvider>
  </StrictMode>,
);
