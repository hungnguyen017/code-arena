// Collect Worker secrets from environment variables (GitHub Secrets) into JSON for `wrangler secret bulk`.
// Only variables with a value are included; ONLINECOMPILER_API_KEY is optional (it can be entered on the Settings page).
const REQUIRED = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SETTINGS_ENC_KEY", "BOOTSTRAP_TEACHER_EMAIL"];
const OPTIONAL = ["ONLINECOMPILER_API_KEY"];

const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing GitHub secret: ${missing.join(", ")}`);
  process.exit(1);
}
const out = {};
for (const k of [...REQUIRED, ...OPTIONAL]) if (process.env[k]) out[k] = process.env[k];
process.stdout.write(JSON.stringify(out));
