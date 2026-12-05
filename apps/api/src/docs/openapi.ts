import type { Hono } from "hono";
import { generateSpecs } from "hono-openapi";

/**
 * OpenAPI is generated automatically from registered routes (hono-openapi): paths, methods, parameters,
 * body (from the jsonBody validator). Tags are taken from the first path segment.
 */
export async function buildOpenApi<A extends Hono<any, any, any>>(app: A) {
  const spec = await generateSpecs(app, {
    includeEmptyPaths: true,
    exclude: ["/api/docs", "/api/openapi.json"],
    documentation: { info: { title: "Code Arena API", version: "1.0.0", description: "Auto-generated from the API routes." } },
  });
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    const tag = path.split("/")[2] ?? "api";
    for (const op of Object.values(item ?? {})) {
      if (op && typeof op === "object" && "responses" in op) (op as { tags?: string[] }).tags ??= [tag];
    }
  }
  return spec;
}

export const DOCS_HTML = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Code Arena API</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css" />
    <style>body { margin: 0 } .swagger-ui .topbar { display: none }</style>
  </head>
  <body>
    <div id="docs"></div>
    <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({
        url: "/api/openapi.json",
        dom_id: "#docs",
        withCredentials: true,
        docExpansion: "list",
        defaultModelsExpandDepth: -1,
        tryItOutEnabled: false,
        persistAuthorization: true,
      });
    </script>
  </body>
</html>`;
