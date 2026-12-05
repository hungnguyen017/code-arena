import type { VivaQuestion } from "@code-arena/shared";
import { ChevronDown, MessageCircleQuestion } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export function VivaQuestions({ questions }: { questions: VivaQuestion[] }) {
  if (questions.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><MessageCircleQuestion className="size-4" />Câu hỏi vấn đáp</CardTitle>
        <CardDescription>Gợi ý câu hỏi để giảng viên hỏi trực tiếp sinh viên về đoạn code của mình.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="grid gap-4">
          {questions.map((q, i) => (
            <li key={i} className="grid gap-2 rounded-md border p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium"><span className="mr-2 text-muted-foreground">{i + 1}.</span>{q.question}</p>
                <Badge variant="secondary" className="font-mono">
                  Dòng {q.target_lines.from_line}–{q.target_lines.to_line}
                </Badge>
              </div>
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm" className="-ml-2 group">
                    <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />Đáp án kỳ vọng
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <p className="mt-1 rounded-md bg-muted/50 p-3 text-sm">{q.expected_answer}</p>
                </CollapsibleContent>
              </Collapsible>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
