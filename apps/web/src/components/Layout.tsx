import { NavLink, Navigate, Outlet } from "react-router";
import { useAuth } from "../lib/auth";

export function Layout() {
  const { me, loading, logout } = useAuth();
  if (loading) return null;
  if (!me) return <Navigate to="/login" replace />;

  return (
    <>
      <header className="topbar">
        <strong>Code Arena</strong>
        <nav className="nav">
          <NavLink to="/" end>
            Bài tập
          </NavLink>
          {me.role === "teacher" && <NavLink to="/settings">Cài đặt</NavLink>}
        </nav>
        <span className="spacer" />
        {me.avatarUrl && <img className="avatar" src={me.avatarUrl} alt="" />}
        <span>{me.name}</span>
        <span className="badge">{me.role === "teacher" ? "Giảng viên" : "Sinh viên"}</span>
        <button className="link" onClick={logout}>
          Đăng xuất
        </button>
      </header>
      <main className="container">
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
