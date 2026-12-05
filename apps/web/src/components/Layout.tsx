import { FlaskConical, LogOut, Settings, SquareCode } from "lucide-react";
import { Link, NavLink, Navigate, Outlet } from "react-router";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useAuth } from "../lib/auth";

function NavItem({ to, end, children }: { to: string; end?: boolean; children: React.ReactNode }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <NavLink to={to} end={end} className={({ isActive }) => cn(isActive ? "bg-accent text-accent-foreground" : "text-muted-foreground")}>
        {children}
      </NavLink>
    </Button>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

export function Layout() {
  const { me, loading, logout } = useAuth();
  if (loading) return null;
  if (!me) return <Navigate to="/login" replace />;
  const isTeacher = me.role === "teacher";

  return (
    <div className="min-h-screen bg-muted/40">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-6">
          <Link to="/" className="flex items-center gap-2 font-semibold">
            <SquareCode className="size-5" />
            Code Arena
          </Link>
          <nav className="flex items-center gap-1">
            <NavItem to="/" end>
              Bài tập
            </NavItem>
            {isTeacher && <NavItem to="/experiments"><FlaskConical />Thực nghiệm</NavItem>}
            {isTeacher && <NavItem to="/settings">Cài đặt</NavItem>}
          </nav>
          <div className="ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-9 gap-2 px-2">
                  <Avatar className="size-7">
                    {me.avatarUrl && <AvatarImage src={me.avatarUrl} alt="" />}
                    <AvatarFallback className="text-xs">{initials(me.name)}</AvatarFallback>
                  </Avatar>
                  <span className="hidden text-sm sm:inline">{me.name}</span>
                  <Badge variant="secondary">{isTeacher ? "Giảng viên" : "Sinh viên"}</Badge>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="text-sm font-medium">{me.name}</div>
                  <div className="text-xs text-muted-foreground">{me.email}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {isTeacher && (
                  <DropdownMenuItem asChild>
                    <Link to="/settings">
                      <Settings />
                      Cài đặt
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => void logout()}>
                  <LogOut />
                  Đăng xuất
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-6">
        <Outlet />
      </main>
    </div>
  );
}

export function TeacherOnly({ children }: { children: React.ReactNode }) {
  const { me } = useAuth();
  if (me?.role !== "teacher") return <Navigate to="/" replace />;
  return <>{children}</>;
}
