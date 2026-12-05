import { formatCall, type FunctionSignature, type TestRunView } from "@code-arena/shared";
import { ChevronDown, CircleAlert } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { VerdictBadge } from "./VerdictBadge";

export function CompileErrorBox({ text }: { text: string }) {
  return (
    <Alert variant="destructive">
      <CircleAlert />
      <AlertTitle>Lỗi biên dịch</AlertTitle>
      <AlertDescription>
        <pre className="mt-1 max-h-72 w-full overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-xs text-destructive">{text}</pre>
      </AlertDescription>
    </Alert>
  );
}

function Block({ label, text }: { label: string; text?: string }) {
  if (text === undefined) return null;
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono text-xs">
        {text === "" ? "(trống)" : text}
      </pre>
    </div>
  );
}

function TestRow({ t, signature }: { t: TestRunView; signature?: FunctionSignature }) {
  const [open, setOpen] = useState(false);
  const detail = t.input !== undefined || t.expectedOutput !== undefined || t.stdout !== undefined || t.stderr !== undefined;
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <TableBody>
        <TableRow>
          <TableCell>{t.ord + 1}</TableCell>
          <TableCell>{t.isSample ? "Test mẫu" : "Test ẩn"}</TableCell>
          <TableCell><VerdictBadge verdict={t.verdict} short /></TableCell>
          <TableCell>{t.timeMs != null ? `${t.timeMs} ms` : "—"}</TableCell>
          <TableCell>{t.memoryKb != null ? `${(t.memoryKb / 1024).toFixed(1)} MB` : "—"}</TableCell>
          <TableCell className="text-right">
            {detail && (
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm">
                  Chi tiết
                  <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
                </Button>
              </CollapsibleTrigger>
            )}
          </TableCell>
        </TableRow>
        {detail && (
          <CollapsibleContent asChild>
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={6}>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Block label={signature ? "Lời gọi hàm" : "Input"} text={t.input === undefined ? undefined : signature ? formatCall(signature, t.input, 500) : t.input} />
                  <Block label="Kết quả trả về" text={t.stdout} />
                  <Block label="Kết quả mong đợi" text={t.expectedOutput} />
                  {t.stderr ? <Block label="Output in ra / lỗi" text={t.stderr} /> : null}
                </div>
              </TableCell>
            </TableRow>
          </CollapsibleContent>
        )}
      </TableBody>
    </Collapsible>
  );
}

/** Bảng kết quả từng test, bấm "Chi tiết" để xem lời gọi hàm, giá trị trả về, kết quả mong đợi và output in ra. */
export function CodeTestTable({ tests, signature }: { tests: TestRunView[]; signature?: FunctionSignature }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>#</TableHead>
          <TableHead>Loại</TableHead>
          <TableHead>Kết quả</TableHead>
          <TableHead>Thời gian</TableHead>
          <TableHead>Bộ nhớ</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      {tests.map((t) => (
        <TestRow key={t.testCaseId} t={t} signature={signature} />
      ))}
    </Table>
  );
}
