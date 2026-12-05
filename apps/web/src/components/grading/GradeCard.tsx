import type { GradeView, RiskLevel } from "@code-arena/shared";
import { ExternalLink, Lightbulb, Sparkles, ThumbsDown, ThumbsUp, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { ReviewStatusBadge } from "./ReviewStatusBadge";
import { SimilarityBadge, formatPercent } from "./SimilarityBadge";
import { VivaQuestions } from "./VivaQuestions";
import { GradeReviewActions } from "./GradeReviewDialog";

export type SimilarityInfo = {
  maxSimilarity: number;
  riskLevel: RiskLevel;
  reportUrl: string | null;
  matchedLines: { from_line: number; to_line: number }[];
  aiExplanation: string | null;
};

function FeedbackList({ title, icon, items }: { title: string; icon: ReactNode; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="grid gap-1.5">
      <h4 className="flex items-center gap-2 text-sm font-medium">{icon}{title}</h4>
      <ul className="grid list-disc gap-1 pl-9 text-sm">
        {items.map((t, i) => <li key={i}>{t}</li>)}
      </ul>
    </div>
  );
}

export function GradeCard({
  grade, teacher = false, submissionId, similarity, onChanged,
}: {
  grade: GradeView;
  teacher?: boolean;
  submissionId?: string;
  similarity?: SimilarityInfo | null;
  onChanged?: () => void;
}) {
  const overridden = grade.finalScore !== grade.aiTotalScore;
  const run = grade.run;
  return (
    <div className="grid gap-4">
      {teacher && grade.plagiarismFlag && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Nghi sao chép — chờ giảng viên duyệt</AlertTitle>
          <AlertDescription className="grid gap-2">
            {similarity ? (
              <>
                <p className="flex flex-wrap items-center gap-2">
                  Tương đồng tối đa <b>{formatPercent(similarity.maxSimilarity)}</b>
                  <SimilarityBadge risk={similarity.riskLevel} />
                  {similarity.matchedLines.length > 0 && (
                    <span>· Dòng trùng: {similarity.matchedLines.map((l) => `${l.from_line}–${l.to_line}`).join(", ")}</span>
                  )}
                </p>
                {similarity.aiExplanation && <p>{similarity.aiExplanation}</p>}
                {similarity.reportUrl && (
                  <Button asChild variant="outline" size="sm" className="w-fit">
                    <a href={similarity.reportUrl} target="_blank" rel="noreferrer"><ExternalLink />Báo cáo 1.1</a>
                  </Button>
                )}
              </>
            ) : (
              <p>Bài nộp bị gắn cờ theo luật phát hiện tương đồng.</p>
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Sparkles className="size-4" />Nhận xét của AI</CardTitle>
          <CardDescription>Chấm theo rubric của bài tập.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2">
              <span className="text-4xl font-bold">{grade.finalScore}</span>
              <span className="text-lg text-muted-foreground">/ {grade.maxScore}</span>
              {overridden && (
                <span className="text-sm text-muted-foreground line-through">AI: {grade.aiTotalScore}</span>
              )}
            </div>
            <ReviewStatusBadge status={grade.reviewStatus} />
          </div>
          {grade.teacherNote && (
            <Alert>
              <AlertTitle>Ghi chú của giảng viên</AlertTitle>
              <AlertDescription>{grade.teacherNote}</AlertDescription>
            </Alert>
          )}
          <Separator />
          <div className="grid gap-4">
            {grade.criteria.map((c) => (
              <div key={c.key} className="grid gap-1.5">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium">{c.name}</span>
                  <span className="text-muted-foreground">{c.score}/{c.maxScore}</span>
                </div>
                <Progress value={c.maxScore > 0 ? (c.score / c.maxScore) * 100 : 0} className="h-1.5" />
                <p className="text-sm text-muted-foreground">{c.reasoning}</p>
              </div>
            ))}
          </div>
          <Separator />
          <div className="grid gap-4">
            <FeedbackList title="Điểm mạnh" icon={<ThumbsUp className="size-4 text-emerald-600" />} items={grade.feedback.strengths} />
            <FeedbackList title="Điểm yếu" icon={<ThumbsDown className="size-4 text-destructive" />} items={grade.feedback.weaknesses} />
            <FeedbackList title="Gợi ý cải thiện" icon={<Lightbulb className="size-4 text-amber-600" />} items={grade.feedback.suggestions} />
          </div>
          {teacher && submissionId && onChanged && (
            <>
              <Separator />
              <GradeReviewActions key={`${grade.finalScore}-${grade.reviewStatus}`} submissionId={submissionId} grade={grade} onChanged={onChanged} />
            </>
          )}
          {teacher && run && (
            <p className="text-xs text-muted-foreground">
              Phương án {run.plan} · prompt {run.promptVersion} · {run.model} · {run.attempts} lần thử
              {run.latencyMs != null && ` · ${(run.latencyMs / 1000).toFixed(1)}s`}
            </p>
          )}
        </CardContent>
      </Card>

      {teacher && grade.vivaQuestions && <VivaQuestions questions={grade.vivaQuestions} />}
    </div>
  );
}

export function GradePlaceholder() {
  return (
    <Card className="border-dashed bg-muted/40 shadow-none">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Sparkles className="size-4" />Nhận xét của AI</CardTitle>
        <CardDescription>Bài làm chưa được chấm hoặc đang chờ giảng viên duyệt.</CardDescription>
      </CardHeader>
    </Card>
  );
}
