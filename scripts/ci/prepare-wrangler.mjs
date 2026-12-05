// Điền cấu hình production vào apps/api/wrangler.jsonc trước khi deploy (chạy trong GitHub Actions).
// Đọc từ biến môi trường: HYPERDRIVE_ID, APP_URL (GitHub → Settings → Secrets and variables → Actions → Variables).
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../../apps/api/wrangler.jsonc", import.meta.url);
const { HYPERDRIVE_ID, APP_URL } = process.env;
if (!HYPERDRIVE_ID || !/^[0-9a-f]{32}$/.test(HYPERDRIVE_ID)) throw new Error("HYPERDRIVE_ID thiếu hoặc sai định dạng");
if (!APP_URL || !/^https:\/\/[^/]+$/.test(APP_URL)) throw new Error("APP_URL thiếu hoặc sai (vd https://code-arena.<tên>.workers.dev, không có / cuối)");

let s = readFileSync(file, "utf8");
const replace = (re, value, name) => {
  if (!re.test(s)) throw new Error(`không tìm thấy ${name} trong wrangler.jsonc`);
  s = s.replace(re, value);
};
replace(/("binding":\s*"HYPERDRIVE",[\s\S]*?"id":\s*)"[0-9a-f]{32}"/, `$1"${HYPERDRIVE_ID}"`, "hyperdrive id");
replace(/("APP_URL":\s*)"[^"]*"/, `$1"${APP_URL}"`, "APP_URL");
writeFileSync(file, s);
console.log(`wrangler.jsonc: HYPERDRIVE_ID=${HYPERDRIVE_ID.slice(0, 6)}…, APP_URL=${APP_URL}`);
