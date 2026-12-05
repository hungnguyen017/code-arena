import { AlertCircle, SquareCode } from "lucide-react";
import { Navigate, useSearchParams } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "../lib/auth";

const ERRORS: Record<string, string> = {
  invalid_state: "Phiên đăng nhập đã hết hạn, vui lòng thử lại.",
  access_denied: "Bạn đã huỷ đăng nhập với Google.",
  no_verified_email: "Tài khoản Google chưa có email đã xác minh.",
  oauth_failed: "Đăng nhập thất bại, vui lòng thử lại.",
  oauth_not_configured: "Máy chủ chưa cấu hình đăng nhập Google (GOOGLE_CLIENT_ID/SECRET).",
};

export function LoginPage() {
  const { me, loading } = useAuth();
  const [params] = useSearchParams();
  const error = params.get("error");

  if (loading) return null;
  if (me) return <Navigate to="/" replace />;

  return (
    <main className="grid min-h-screen place-items-center bg-muted/40 p-6">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <SquareCode className="size-5" />
          </div>
          <CardTitle className="text-xl">Code Arena</CardTitle>
          <CardDescription>Nộp bài lập trình, chạy test tự động và nhận đánh giá từ AI.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {error && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertDescription>{ERRORS[error] ?? "Đăng nhập thất bại."}</AlertDescription>
            </Alert>
          )}
          <Button asChild>
            <a href="/api/auth/google">Đăng nhập với Google</a>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
