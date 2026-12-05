import Editor, { type OnMount } from "@monaco-editor/react";
import type { Language, LineRange } from "@code-arena/shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { ensureNonEmptyRegions, lockedBlocks, regionLayout, type RegionLayout } from "@/lib/starterRegions";
import "./CodeEditor.css";

type MonacoEditor = Parameters<OnMount>[0];
type Monaco = Parameters<OnMount>[1];
type Model = NonNullable<ReturnType<MonacoEditor["getModel"]>>;
type Selections = NonNullable<ReturnType<MonacoEditor["getSelections"]>>;
type Decorations = ReturnType<MonacoEditor["createDecorationsCollection"]>;

const BASE_OPTIONS = { minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false, automaticLayout: true } as const;

type Props = {
  value: string;
  onChange?: (v: string) => void;
  language: Language;
  readOnly?: boolean;
  height?: number | string;
  /**
   * Starter code with editable regions: when the value contains `@student-begin` / `@student-end` markers, only the
   * lines between them can be edited (everything else is shown greyed out and every edit touching it is undone).
   * Empty regions get one empty line (onChange is called with the normalized value).
   */
  lockedRegions?: boolean;
  /** Read-only views: lines to highlight as the student's own code (e.g. SubmissionDetail.editableRanges). */
  highlightLines?: LineRange[] | null;
};

export function CodeEditor(props: Props) {
  if (props.lockedRegions && !props.readOnly) return <LockedCodeEditor {...props} />;
  return <PlainCodeEditor {...props} />;
}

function PlainCodeEditor({ value, onChange, language, readOnly = false, height = 480, highlightLines }: Props) {
  const [ed, setEd] = useState<{ editor: MonacoEditor; monaco: Monaco } | null>(null);
  const decorations = useRef<Decorations | null>(null);
  useEffect(() => {
    if (!ed) return;
    decorations.current ??= ed.editor.createDecorationsCollection();
    decorations.current.set(
      (highlightLines ?? [])
        .filter((r) => r.to >= r.from)
        .map((r) => ({
          range: new ed.monaco.Range(r.from, 1, r.to, 1),
          options: { isWholeLine: true, className: "ca-student-line", linesDecorationsClassName: "ca-student-gutter" },
        })),
    );
  }, [ed, highlightLines, value]);

  return (
    <div className="overflow-hidden rounded-md border">
      <Editor
        height={height}
        language={language}
        value={value}
        onChange={(v) => onChange?.(v ?? "")}
        onMount={(editor, monaco) => setEd({ editor, monaco })}
        loading={<Skeleton className="h-full w-full rounded-none" />}
        options={{ ...BASE_OPTIONS, readOnly }}
      />
    </div>
  );
}

/** Smallest single edit turning the model's text into `target` (common prefix/suffix kept). */
function diffEdit(monaco: Monaco, model: Model, target: string) {
  const cur = model.getValue();
  let start = 0;
  while (start < cur.length && start < target.length && cur[start] === target[start]) start++;
  let end = 0;
  while (end < cur.length - start && end < target.length - start && cur[cur.length - 1 - end] === target[target.length - 1 - end]) end++;
  const a = model.getPositionAt(start);
  const b = model.getPositionAt(cur.length - end);
  return { range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column), text: target.slice(start, target.length - end) };
}

/**
 * Editor that only allows edits inside the starter code's editable regions.
 *
 * Monaco has no reliable "before edit" veto (typing, paste, drag-and-drop, multi-cursor, commands such as move line or
 * toggle comment, undo/redo all reach the model through different paths), so edits are validated after the fact on
 * the resulting text: the new value must have the same locked lines (markers included, compared exactly) as the last
 * accepted value, and every region must keep at least one line. That single check covers every path. A rejected change
 * is reverted in a microtask (after Monaco has finished its own cursor bookkeeping) by undoing it (or redoing, if the
 * rejected change was an undo), so it doesn't stay in the undo history; if that doesn't restore the accepted text
 * exactly (e.g. the rejected keystroke was merged into an undo step with earlier typing) the difference is re-applied as
 * a new undo step, and as a last resort the value is reset. onChange only ever sees accepted values.
 */
function LockedCodeEditor({ value, onChange, language, height = 480 }: Props) {
  const ref = useRef<{ editor: MonacoEditor; monaco: Monaco; decorations: Decorations } | null>(null);
  const s = useRef({
    accepted: value,
    layout: null as RegionLayout | null,
    pending: null as "edit" | "undo" | "redo" | null,
    reverting: false,
    selections: null as Selections | null,
  }).current;
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
    valueRef.current = value;
  });

  function paint() {
    const r = ref.current;
    if (!r) return;
    const layout = s.layout;
    r.decorations.set(
      layout
        ? lockedBlocks(layout.ranges, layout.lineCount).map((b) => ({
            range: new r.monaco.Range(b.from, 1, b.to, 1),
            options: { isWholeLine: true, className: "ca-locked-line", linesDecorationsClassName: "ca-locked-gutter" },
          }))
        : [],
    );
  }

  /** Takes a value from outside (initial value, reset, uploaded file, language switch): new baseline, fresh history. */
  function load(v: string) {
    const r = ref.current;
    const model = r?.editor.getModel();
    if (!r || !model) return;
    const normalized = regionLayout(v) ? ensureNonEmptyRegions(v) : v;
    if (model.getValue() !== normalized) {
      s.reverting = true;
      try {
        model.setValue(normalized); // also clears the undo stack
        model.setEOL(r.monaco.editor.EndOfLineSequence.LF);
      } finally {
        s.reverting = false;
      }
    }
    s.accepted = model.getValue();
    s.layout = regionLayout(s.accepted);
    s.pending = null;
    s.selections = r.editor.getSelections();
    paint();
    if (s.accepted !== v) onChangeRef.current?.(s.accepted);
  }

  async function revert() {
    const r = ref.current;
    const model = r?.editor.getModel();
    if (!r || !model) return;
    const kind = s.pending;
    s.reverting = true;
    try {
      const step = kind === "undo" ? model.redo() : model.undo();
      if (step) await step;
      if (model.getValue() !== s.accepted) {
        model.pushStackElement();
        model.pushEditOperations([], [diffEdit(r.monaco, model, s.accepted)], () => null);
        model.pushStackElement();
      }
    } catch {
      // fall through to the hard reset below
    } finally {
      if (model.getValue() !== s.accepted) model.setValue(s.accepted);
      s.reverting = false;
      s.pending = null;
    }
    if (s.selections) r.editor.setSelections(s.selections);
    paint();
    if (kind === "edit") toast.warning("Chỉ được sửa code trong vùng nền trắng.", { id: "locked-edit" });
  }

  const onMount: OnMount = (editor, monaco) => {
    ref.current = { editor, monaco, decorations: editor.createDecorationsCollection() };
    editor.onDidChangeCursorSelection(() => {
      if (!s.pending && !s.reverting) s.selections = editor.getSelections();
    });
    editor.onDidChangeModelContent((e) => {
      if (s.reverting || s.pending) return;
      const model = editor.getModel();
      if (!model) return;
      const v = model.getValue();
      if (s.layout) {
        const next = regionLayout(v);
        if (!next || next.lockedKey !== s.layout.lockedKey || next.ranges.some((x) => x.to < x.from)) {
          s.pending = e.isUndoing ? "undo" : e.isRedoing ? "redo" : "edit";
          queueMicrotask(() => void revert());
          return;
        }
        s.layout = next;
      }
      s.accepted = v;
      paint();
      onChangeRef.current?.(v);
    });
    load(valueRef.current);
  };

  // Values coming back from our own onChange equal `accepted`; anything else was set from outside. A layout effect
  // runs in the same task as the render, so no keystroke can slip in between.
  useLayoutEffect(() => {
    if (ref.current && value !== s.accepted) load(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <div className="overflow-hidden rounded-md border">
      <Editor
        height={height}
        language={language}
        defaultValue={value}
        onMount={onMount}
        loading={<Skeleton className="h-full w-full rounded-none" />}
        options={BASE_OPTIONS}
      />
    </div>
  );
}
