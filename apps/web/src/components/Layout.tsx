import { NavLink, Navigate, Outlet } from "react-router";
import { useAuth } from "../lib/auth";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2.5 py-1.5 text-sm no-underline ${isActive ? "bg-slate-100 font-medium text-slate-900" : "text-slate-600 hover:bg-slate-50"}`;

export function Layout() {
  const { me, loading, logout } = useAuth();
  if (loading) return null;
  if (!me) return <Navigate to="/login" replace />;

  return (
    <>
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-6 py-3">
        <strong>Code Arena</strong>
        <nav className="ml-4 flex gap-1">
          <NavLink to="/" end className={navClass}>
            Bài tập
          </NavLink>
          {me.role === "teacher" && <NavLink to="/settings" className={navClass}>Cài đặt</NavLink>}
        </nav>
        <span className="flex-1" />
        {me.avatarUrl && <img className="h-7 w-7 rounded-full" src={me.avatarUrl} alt="" />}
        <span>{me.name}</span>
        <span className="badge">{me.role === "teacher" ? "Giảng viên" : "Sinh viên"}</span>
        <button className="link text-sm" onClick={logout}>
          Đăng xuất
        </button>
      </header>
      <main className="mx-auto max-w-7xl p-6">
        <Outlet />
      </main>
    </>
  );
}

export function TeacherOnly({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  if (me?.role !== "teacher") return <Navigate to="/" replace />;
  return <>{children}</>;
}
