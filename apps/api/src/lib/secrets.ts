/**
 * Encrypts secrets (API keys) with AES-256-GCM before storing them in the DB.
 * The key comes from the Worker secret SETTINGS_ENC_KEY (32 bytes, base64).
 */

const b64 = {
  encode: (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)),
  decode: (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)),
};

let cached: { raw: string; key: CryptoKey } | null = null;

async function getKey(raw: string): Promise<CryptoKey> {
  if (cached?.raw === raw) return cached.key;
  const bytes = b64.decode(raw);
  if (bytes.length !== 32) throw new Error("SETTINGS_ENC_KEY must be 32 bytes (base64)");
  const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  cached = { raw, key };
  return key;
}

export type EncryptedValue = { $enc: string };

export function isEncrypted(v: unknown): v is EncryptedValue {
  return typeof v === "object" && v !== null && typeof (v as EncryptedValue).$enc === "string";
}

export async function encryptSecret(plain: string, rawKey: string): Promise<EncryptedValue> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await getKey(rawKey), new TextEncoder().encode(plain)),
  );
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv);
  out.set(cipher, iv.length);
  return { $enc: b64.encode(out) };
}

export async function decryptSecret(value: EncryptedValue, rawKey: string): Promise<string> {
  const data = b64.decode(value.$enc);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12) },
    await getKey(rawKey),
    data.slice(12),
  );
  return new TextDecoder().decode(plain);
}
