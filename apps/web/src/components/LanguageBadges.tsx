import type { Language } from "@code-arena/shared";
import { Badge } from "@/components/ui/badge";
import { LANGUAGE_LABEL } from "@/lib/teacherApi";

export function LanguageBadges({ languages, variant = "secondary" }: { languages: Language[]; variant?: "secondary" | "outline" }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {languages.map((l) => <Badge key={l} variant={variant}>{LANGUAGE_LABEL[l]}</Badge>)}
    </span>
  );
}
