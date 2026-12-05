// Gom các Worker secret từ biến môi trường (GitHub Secrets) thành JSON cho `wrangler secret bulk`.
// Chỉ đưa các biến có giá trị; ONLINECOMPILER_API_KEY là tuỳ chọn (có thể nhập trong trang Cài đặt).
const REQUIRED = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SETTINGS_ENC_KEY", "BOOTSTRAP_TEACHER_EMAIL"];
const OPTIONAL = ["ONLINECOMPILER_API_KEY"];

const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Thiếu GitHub secret: ${missing.join(", ")}`);
  process.exit(1);
}
const out = {};
for (const k of [...REQUIRED, ...OPTIONAL]) if (process.env[k]) out[k] = process.env[k];
process.stdout.write(JSON.stringify(out));
