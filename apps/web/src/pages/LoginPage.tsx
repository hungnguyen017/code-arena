import { Navigate, useSearchParams } from "react-router";
import { useAuth } from "../lib/auth";

const ERRORS: Record<string, string> = {
  invalid_state: "Phiên đăng nhập đã hết hạn, vui lòng thử lại.",
  no_verified_email: "Tài khoản chưa có email đã xác minh.",
  oauth_failed: "Đăng nhập thất bại, vui lòng thử lại.",
};

export function LoginPage() {
  const { me, loading } = useAuth();
  const [params] = useSearchParams();
  const error = params.get("error");

  if (loading) return null;
  if (me) return <Navigate to="/" replace />;

  return (
    <main className="grid min-h-screen place-items-center">
      <div className="card flex w-90 flex-col gap-3 text-center">
        <h1>Code Arena</h1>
        <p className="muted">Nộp bài lập trình, chạy test tự động và nhận đánh giá từ AI.</p>
        {error && <p className="error">{ERRORS[error] ?? "Đăng nhập thất bại."}</p>}
        <a className="btn" href="/api/auth/google">Đăng nhập với Google</a>
        <a className="btn btn-dark" href="/api/auth/github">Đăng nhập với GitHub</a>
      </div>
    </main>
  );
}
