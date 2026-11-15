/*
FILE:      src/index.ts
CREATED:   2026-11-16 00:00 +03
TASK:      int-better-auth (Boss msg 869)
AUTHOR:    M Alhassoun
WHAT:      kwtsmsOTP(options): sendOTP, sendPasswordResetOTP and phoneNumberValidator for the Better Auth phoneNumber plugin, sending through kwtSMS.
WHY:       One spreadable object so phoneNumber({ ...sms, otpLength: 6 }) works; the send never blocks or throws, and logs never hold the code or the full number.
*/

import { KwtSMS, maskPhone } from "kwtsms";
import { normalizePhone } from "./phone";
import { buildOtpMessage, type Lang } from "./template";

export type { Lang } from "./template";

export interface SendOutcome {
  result: string;
  code?: string;
  description?: string;
}

/** Injectable sender (tests). The default one wraps the kwtsms library. */
export interface SmsClient {
  send(mobile: string, message: string): Promise<SendOutcome>;
}

/** The slice of Better Auth's endpoint context that is read here (all optional). */
// 2026-11-16 00:30 +03: better-auth 1.3 passes the Request itself, 1.4+ passes the endpoint context; accept both. int-better-auth
type HeaderBag = { get(name: string): string | null };
export type OtpContext = { request?: { headers?: HeaderBag } | null } | { headers?: HeaderBag };

export interface KwtsmsOTPOptions {
  username?: string;
  password?: string;
  /** Default "KWT-SMS" (shared test Sender ID, refused in live mode). */
  senderId?: string;
  /** Default false: kwtSMS test mode (test=1), messages are queued, not delivered. */
  live?: boolean;
  /** Default "App"; ASCII only, cut to 16 characters. */
  appName?: string;
  lang?: Lang | ((ctx?: OtpContext) => Lang);
  /** Default ["965"]. */
  allowedCountries?: string[];
  /** Per-number resend cooldown, in-memory, single instance only. Default 60, 0 disables. */
  cooldownSeconds?: number;
  /** Serverless: receives the send promise (Next.js after(), Cloudflare ctx.waitUntil). */
  waitUntil?: (p: Promise<unknown>) => void;
  onError?: (info: { code?: string; description?: string; phone: string }) => void;
  client?: SmsClient;
}

export interface KwtsmsOTP {
  sendOTP: (data: { phoneNumber: string; code: string }, ctx?: OtpContext) => void;
  sendPasswordResetOTP: (data: { phoneNumber: string; code: string }, ctx?: OtpContext) => void;
  phoneNumberValidator: (phone: string) => boolean;
}

const TAG = "[better-auth-kwtsms]";
const DEFAULT_SENDER = "KWT-SMS";

function defaultLang(ctx?: OtpContext): Lang {
  try {
    const h = ctx && "headers" in ctx ? ctx.headers : ctx && "request" in ctx ? ctx.request?.headers : undefined;
    if (!h) return "en";
    if (h.get("x-otp-lang")?.trim().toLowerCase() === "ar") return "ar";
    if (/^\s*ar/i.test(h.get("accept-language") ?? "")) return "ar";
  } catch {
    // fall through to English
  }
  return "en";
}

export function kwtsmsOTP(options: KwtsmsOTPOptions = {}): KwtsmsOTP {
  const live = options.live === true;
  const senderId = options.senderId ?? DEFAULT_SENDER;
  const allowed = options.allowedCountries ?? ["965"];
  const cooldownMs = Math.max(0, options.cooldownSeconds ?? 60) * 1000;
  const appName = options.appName ?? "App";

  if (live) {
    if (!options.client && (!options.username || !options.password)) {
      throw new Error(`${TAG} live mode needs username and password`);
    }
    if (!senderId || senderId === DEFAULT_SENDER) {
      throw new Error(`${TAG} live mode needs your own senderId, not the shared ${DEFAULT_SENDER}`);
    }
  }

  // 2026-11-16 00:03 +03: client built lazily; the kwtsms constructor throws without credentials and test mode must construct anyway. int-better-auth
  let built: SmsClient | undefined = options.client;
  function getClient(): SmsClient {
    if (built) return built;
    const kwt = new KwtSMS(options.username ?? "", options.password ?? "", {
      senderId,
      testMode: !live,
      logFile: "", // the library would log message text (the code)
      appName: "better-auth-kwtsms",
    });
    built = {
      async send(mobile, message) {
        const r = await kwt.send(mobile, message);
        return { result: r.result, code: r.code, description: r.description };
      },
    };
    return built;
  }

  const lastSent = new Map<string, number>();
  let warned = false;

  function pickLang(ctx?: OtpContext): Lang {
    try {
      const l = typeof options.lang === "function" ? options.lang(ctx) : options.lang;
      if (l === "ar" || l === "en") return l;
    } catch {
      // fall through to the default
    }
    return defaultLang(ctx);
  }

  function report(info: { code?: string; description?: string; phone: string }): void {
    console.error(`${TAG} send failed: ${info.code ?? "NO_CODE"} for ${info.phone}`);
    try {
      options.onError?.(info);
    } catch {
      // a broken hook must not break sign in
    }
  }

  async function deliver(digits: string, message: string): Promise<void> {
    const phone = maskPhone(digits);
    try {
      const res = await getClient().send(digits, message);
      if (res.result !== "OK") report({ code: res.code, description: res.description, phone });
    } catch (e) {
      report({ code: e instanceof Error ? e.name : "ERROR", phone });
    }
  }

  function send(data: { phoneNumber: string; code: string }, ctx?: OtpContext): void {
    try {
      const p = normalizePhone(data?.phoneNumber, allowed);
      if (!p.ok) return;
      if (cooldownMs > 0) {
        const now = Date.now();
        for (const [k, t] of lastSent) if (now - t >= cooldownMs) lastSent.delete(k);
        if (lastSent.has(p.digits)) return;
        lastSent.set(p.digits, now);
      }
      if (!live && !warned) {
        warned = true;
        console.warn(
          `${TAG} test mode: messages are queued, not delivered. Set live: true (with your own senderId) to deliver them.`,
        );
      }
      const promise = deliver(p.digits, buildOtpMessage(pickLang(ctx), appName, String(data.code)));
      try {
        options.waitUntil?.(promise);
      } catch {
        // the send already started; ignore a broken waitUntil
      }
    } catch {
      // never throw into Better Auth: no "number exists" leak, no failed sign in
    }
  }

  return {
    sendOTP: (data, ctx) => send(data, ctx),
    sendPasswordResetOTP: (data, ctx) => send(data, ctx),
    phoneNumberValidator: (phone) => {
      try {
        return normalizePhone(phone, allowed).ok;
      } catch {
        return false;
      }
    },
  };
}
