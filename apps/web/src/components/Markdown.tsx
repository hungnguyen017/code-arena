import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const components: Components = {
  h1: ({ node: _n, ...p }) => <h1 className="mb-2 mt-4 text-xl font-semibold first:mt-0" {...p} />,
  h2: ({ node: _n, ...p }) => <h2 className="mb-2 mt-4 text-lg font-semibold first:mt-0" {...p} />,
  h3: ({ node: _n, ...p }) => <h3 className="mb-1 mt-3 font-semibold first:mt-0" {...p} />,
  p: ({ node: _n, ...p }) => <p className="my-2 first:mt-0 last:mb-0" {...p} />,
  a: ({ node: _n, ...p }) => <a className="text-primary underline underline-offset-2" target="_blank" rel="noreferrer" {...p} />,
  ul: ({ node: _n, ...p }) => <ul className="my-2 list-disc pl-6" {...p} />,
  ol: ({ node: _n, ...p }) => <ol className="my-2 list-decimal pl-6" {...p} />,
  li: ({ node: _n, ...p }) => <li className="my-0.5" {...p} />,
  blockquote: ({ node: _n, ...p }) => <blockquote className="my-2 border-l-4 pl-3 text-muted-foreground" {...p} />,
  hr: () => <hr className="my-4 border-border" />,
  pre: ({ node: _n, ...p }) => <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs [&_code]:bg-transparent [&_code]:p-0" {...p} />,
  code: ({ node: _n, ...p }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" {...p} />,
  table: ({ node: _n, ...p }) => <Table className="my-2" {...p} />,
  thead: ({ node: _n, ...p }) => <TableHeader {...p} />,
  tbody: ({ node: _n, ...p }) => <TableBody {...p} />,
  tr: ({ node: _n, ...p }) => <TableRow {...p} />,
  th: ({ node: _n, ...p }) => <TableHead {...(p as object)} />,
  td: ({ node: _n, ...p }) => <TableCell {...(p as object)} />,
};

/** Render markdown safely (raw HTML is not enabled). */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="text-sm leading-relaxed">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
