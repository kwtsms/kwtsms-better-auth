/**
 * FILE:      src/supabase.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Handler for the Supabase Auth "Send SMS" hook (HTTP hook). Verifies the standardwebhooks signature, sends
 *            user.phone + sms.otp through kwtSMS, answers 200 {} or an error JSON.
 * WHY:       Supabase generates and checks the code; the hook is the only place a custom SMS provider plugs in.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createOtpSender, type KwtsmsOtpOptions } from './core.ts';

export interface SupabaseHookOptions extends KwtsmsOtpOptions {
  /** Hook secret from the Supabase dashboard ("v1,whsec_..."). Required unless insecureSkipVerify. */
  hookSecret?: string;
  /** Local development only. Never in production. */
  insecureSkipVerify?: boolean;
  /** Allowed clock skew for webhook-timestamp, seconds. Default 300. */
  toleranceSeconds?: number;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** standardwebhooks: HMAC-SHA256 over `${id}.${timestamp}.${body}` with the base64 secret; header lists "v1,<b64>" entries. */
export function verifyStandardWebhook(
  body: string,
  headers: Headers,
  secret: string,
  toleranceSeconds = 300,
  nowMs = Date.now(),
): boolean {
  const id = headers.get('webhook-id');
  const ts = headers.get('webhook-timestamp');
  const sigs = headers.get('webhook-signature');
  if (!id || !ts || !sigs) return false;
  if (Math.abs(nowMs / 1000 - Number(ts)) > toleranceSeconds || Number.isNaN(Number(ts))) return false;
  const key = Buffer.from(secret.replace(/^v1,/, '').replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest();
  return sigs.split(' ').some((part) => {
    const [ver, b64] = part.split(',');
    if (ver !== 'v1' || !b64) return false;
    const got = Buffer.from(b64, 'base64');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

export function supabaseSendSmsHook(opts: SupabaseHookOptions = {}): (req: Request) => Promise<Response> {
  const send = createOtpSender(opts);
  return async function handler(req: Request): Promise<Response> {
    const body = await req.text();
    if (!opts.insecureSkipVerify) {
      if (!opts.hookSecret || !verifyStandardWebhook(body, req.headers, opts.hookSecret, opts.toleranceSeconds)) {
        return json(401, { error: { http_code: 401, message: 'Invalid hook signature.' } });
      }
    }
    let phone: unknown;
    let otp: unknown;
    try {
      const p = JSON.parse(body) as { user?: { phone?: unknown }; sms?: { otp?: unknown } };
      phone = p.user?.phone;
      otp = p.sms?.otp;
    } catch {
      /* falls through to the 400 below */
    }
    if (typeof phone !== 'string' || typeof otp !== 'string') {
      return json(400, { error: { http_code: 400, message: 'Bad payload.' } });
    }
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || undefined;
    const r = await send({ phoneNumber: phone, code: otp, ip });
    if (r.ok) return json(200, {});
    // Only the code and a generic message go back: details are in onError, not in the HTTP body.
    return json(r.error?.code === 'RESEND_WAIT' || r.error?.code === 'IP_LIMIT' ? 429 : 500, {
      error: { http_code: r.error?.code === 'RESEND_WAIT' || r.error?.code === 'IP_LIMIT' ? 429 : 500, message: `SMS not sent (${r.error?.code}).` },
    });
  };
}
