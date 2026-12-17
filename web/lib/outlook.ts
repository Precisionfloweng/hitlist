// Sending email through a person's own Microsoft 365 mailbox ("Connect my Outlook").
// Delegated Mail.Send through the Hitlist Entra app (MS_CLIENT_ID / MS_TENANT_ID / MS_CLIENT_SECRET): Hitlist can
// send as that person and nothing else (no reading mail). The refresh token is kept encrypted in private Blob storage.
import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { del, get, put } from "@vercel/blob";

const SCOPE = "offline_access Mail.Send User.Read";
export const CALLBACK_PATH = "/api/outlook/callback";

export function outlookConfigured() {
  return !!(process.env.MS_CLIENT_ID && process.env.MS_TENANT_ID && process.env.MS_CLIENT_SECRET);
}
const tenant = () => process.env.MS_TENANT_ID!;
const authBase = () => `https://login.microsoftonline.com/${tenant()}/oauth2/v2.0`;

// ---- small crypto helpers (key from SESSION_SECRET) ----
const key = () => createHash("sha256").update(`outlook:${process.env.SESSION_SECRET ?? ""}`).digest();
function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString("base64");
}
function decrypt(b64: string) {
  const buf = Buffer.from(b64, "base64");
  const d = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}
const sign = (s: string) => createHmac("sha256", key()).update(s).digest("base64url");

/** The state sent to Microsoft and back: who started it, when, signed. */
export function makeState(email: string) {
  const body = Buffer.from(JSON.stringify({ e: email, t: Date.now(), n: randomBytes(8).toString("hex") })).toString("base64url");
  return `${body}.${sign(body)}`;
}
export function readState(state: string): string | null {
  const [body, mac] = state.split(".");
  if (!body || !mac) return null;
  const good = sign(body);
  if (good.length !== mac.length || !timingSafeEqual(Buffer.from(good), Buffer.from(mac))) return null;
  const v = JSON.parse(Buffer.from(body, "base64url").toString()) as { e: string; t: number };
  return Date.now() - v.t < 15 * 60e3 ? v.e : null;         // 15 minutes to finish signing in
}

export function authorizeUrl(origin: string, email: string, state: string) {
  const q = new URLSearchParams({ client_id: process.env.MS_CLIENT_ID!, response_type: "code", response_mode: "query",
    redirect_uri: origin + CALLBACK_PATH, scope: SCOPE, state, login_hint: email, prompt: "select_account" });
  return `${authBase()}/authorize?${q}`;
}

// ---- stored connection, one per Hitlist user ----
export type Connection = { email: string; mailbox: string; name: string; refresh: string; connected_at: string; saved_at: string };
const pathFor = (email: string) => `outlook/${createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 32)}.json`;

export async function loadConnection(email: string): Promise<Connection | null> {
  try {
    const r = await get(pathFor(email), { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    const raw = await new Response(r.stream).text();
    return JSON.parse(decrypt(JSON.parse(raw).data)) as Connection;
  } catch {
    return null;
  }
}
async function saveConnection(c: Connection) {
  await put(pathFor(c.email), JSON.stringify({ data: encrypt(JSON.stringify(c)) }),
    { access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json" });
}
export async function removeConnection(email: string) {
  try { await del(pathFor(email)); } catch { /* already gone */ }
  tokens.delete(email.toLowerCase());
}

async function tokenCall(params: Record<string, string>) {
  const r = await fetch(`${authBase()}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.MS_CLIENT_ID!, client_secret: process.env.MS_CLIENT_SECRET!, scope: SCOPE, ...params }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Microsoft sign-in: ${data.error_description?.split("\r\n")[0] || data.error || r.status}`);
  return data as { access_token: string; refresh_token?: string; expires_in: number };
}

/** Finish "Connect my Outlook": swap the code for tokens, read who signed in, keep the refresh token. */
export async function connect(email: string, code: string, origin: string): Promise<Connection> {
  const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: origin + CALLBACK_PATH });
  const me = await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName",
    { headers: { authorization: `Bearer ${t.access_token}` } }).then((r) => r.json());
  const now = new Date().toISOString();
  const c: Connection = { email: email.toLowerCase(), mailbox: String(me.mail || me.userPrincipalName || "").toLowerCase(),
    name: String(me.displayName || ""), refresh: t.refresh_token || "", connected_at: now, saved_at: now };
  if (!c.refresh) throw new Error("Microsoft didn't allow staying connected (offline_access)");
  await saveConnection(c);
  tokens.set(c.email, { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000 });
  return c;
}

const tokens = new Map<string, { token: string; until: number }>();
async function accessToken(email: string): Promise<{ token: string; conn: Connection }> {
  const conn = await loadConnection(email);
  if (!conn) throw new Error(`${email} hasn't connected their Outlook`);
  const cached = tokens.get(conn.email);
  if (cached && cached.until > Date.now()) return { token: cached.token, conn };
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: conn.refresh });
  tokens.set(conn.email, { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000 });
  // Microsoft hands out a new refresh token each time; keep the newest (at most once a day, to spare storage writes)
  if (t.refresh_token && t.refresh_token !== conn.refresh && Date.now() - Date.parse(conn.saved_at) > 86400e3) {
    await saveConnection({ ...conn, refresh: t.refresh_token, saved_at: new Date().toISOString() });
  }
  return { token: t.access_token, conn };
}

export type Attachment = { name: string; contentType: string; base64: string };
/** Outlook takes attachments in the send request up to about 3 MB (bigger ones would need mailbox access). */
export const MAX_ATTACH_BYTES = 3_000_000;
/** Send as `fromEmail` (their own mailbox; a copy lands in their Sent Items). Throws with Microsoft's reason. */
export async function sendAs(fromEmail: string, to: string[], subject: string, html: string, attachments: Attachment[] = [],
  cc: string[] = []) {
  const { token } = await accessToken(fromEmail);
  const r = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ saveToSentItems: true, message: {
      subject, body: { contentType: "HTML", content: html },
      toRecipients: to.map((address) => ({ emailAddress: { address } })),
      ccRecipients: cc.map((address) => ({ emailAddress: { address } })),
      attachments: attachments.map((a) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: a.name, contentType: a.contentType, contentBytes: a.base64 })),
    } }),
  });
  if (r.status !== 202) {
    const data = await r.json().catch(() => ({}));
    throw new Error(`Outlook refused the email: ${data.error?.message || r.status}`);
  }
}
