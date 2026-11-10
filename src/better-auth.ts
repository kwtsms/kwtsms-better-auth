/**
 * FILE:      src/better-auth.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      kwtsmsPhoneNumber(opts): returns { sendOTP, phoneNumberValidator } to spread into Better Auth's phoneNumber().
 * WHY:       Better Auth makes and checks the code; it only needs a delivery callback. Per the Better Auth docs sendOTP must
 *            NOT be awaited (timing attacks, slow requests), so sendOTP returns void at once and failures go to onError.
 */
import { createOtpSender, isAllowedNumber, type KwtsmsOtpOptions } from './core.ts';

/** Reads the client IP from Better Auth's ctx (Headers or request.headers). x-forwarded-for is client-controlled unless your proxy sets it. */
function ipFromCtx(ctx: unknown): string | undefined {
  const c = ctx as { headers?: Headers; request?: { headers?: Headers } } | undefined;
  const h = c?.headers ?? c?.request?.headers;
  const get = (n: string): string | null => (h && typeof h.get === 'function' ? h.get(n) : null);
  const xff = get('x-forwarded-for');
  return (xff ? xff.split(',')[0].trim() : get('x-real-ip') ?? undefined) || undefined;
}

export function kwtsmsPhoneNumber(opts: KwtsmsOtpOptions & { getIp?: (ctx: unknown) => string | undefined } = {}) {
  const send = createOtpSender(opts);
  const allowed = opts.allowedCountries ?? ['965'];
  return {
    /** Fire-and-forget on purpose: returns void immediately. Errors reach opts.onError, never Better Auth. */
    sendOTP(data: { phoneNumber: string; code: string }, ctx?: unknown): void {
      const ip = (opts.getIp ?? ipFromCtx)(ctx);
      void send({ phoneNumber: data.phoneNumber, code: data.code, ip });
    },
    /** Same normalization and allowlist as the sender. Reject numbers we would never send to. */
    phoneNumberValidator(phoneNumber: string): boolean {
      return isAllowedNumber(phoneNumber, allowed);
    },
  };
}
