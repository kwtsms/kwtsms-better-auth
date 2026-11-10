/**
 * FILE:      src/core.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Framework-neutral kwtSMS OTP sender: number normalization, country allowlist, per-number resend wait,
 *            per-IP hourly cap, EN/AR one-SMS templates, test mode, error reporting through onError.
 * WHY:       Better Auth and Supabase generate and check the code; they only need a safe "deliver this code" call.
 *            Keeping the guards here keeps the two adapters thin (plan docs/plans/otp-nextjs.md, v2).
 */
import { KwtSMS, validatePhoneInput, maskPhone } from 'kwtsms';

export type Lang = 'en' | 'ar';

export interface OtpError {
  /** kwtSMS ERRxxx code, or one of: INVALID_NUMBER, COUNTRY_BLOCKED, RESEND_WAIT, IP_LIMIT, NO_CREDENTIALS, NETWORK, UNEXPECTED */
  code: string;
  /** Human text. Never contains the OTP code or credentials. */
  message: string;
}

/** Minimal store: values are strings, ttl in seconds. Implement with Redis/KV for multi-server use. */
export interface OtpStore {
  get(key: string): string | undefined | Promise<string | undefined>;
  set(key: string, value: string, ttlSeconds: number): void | Promise<void>;
}

/** In-process store. Single server only: serverless instances and multiple servers do not share it. */
export class MemoryStore implements OtpStore {
  private m = new Map<string, { v: string; exp: number }>();
  get(key: string): string | undefined {
    const e = this.m.get(key);
    if (!e) return undefined;
    if (e.exp <= Date.now()) {
      this.m.delete(key);
      return undefined;
    }
    return e.v;
  }
  set(key: string, value: string, ttlSeconds: number): void {
    this.m.set(key, { v: value, exp: Date.now() + ttlSeconds * 1000 });
  }
}

/** The one client method we use; lets tests (and custom clients) stand in for KwtSMS. */
export interface SmsClient {
  send(mobile: string, message: string, sender?: string): Promise<{ result?: string; code?: string; description?: string }>;
}

export interface KwtsmsOtpOptions {
  /** API username/password; default from env KWTSMS_USERNAME / KWTSMS_PASSWORD. API credentials, not the account mobile. */
  username?: string;
  password?: string;
  /** Sender ID (max 11 chars). Default from KWTSMS_SENDER_ID, else KWT-SMS (the shared test sender; use your own in production). */
  senderId?: string;
  /** Inject a client (tests, custom transport). Overrides username/password. */
  client?: SmsClient;
  /** Allowed country codes. Default ['965'] (Kuwait only) to limit SMS pumping. */
  allowedCountries?: string[];
  /** Seconds before the same number may get another code. Default 60. 0 disables. */
  resendWaitSeconds?: number;
  /** Max codes per IP per hour. Default 5. 0 disables. Needs an ip (see KwtsmsOtpInput). */
  maxPerIpPerHour?: number;
  /** Rate-limit state. Default MemoryStore (single server only). */
  store?: OtpStore;
  /** 'en', 'ar', or a function of the normalized number. Default 'en'. */
  language?: Lang | ((phone: string) => Lang);
  /** Product name in the SMS. Optional; dropped automatically if the SMS would no longer fit one segment. */
  appName?: string;
  /** Override templates. {code} required, {app} optional. Must stay one SMS or the send is refused. */
  templates?: Partial<Record<Lang, string>>;
  /** Send with test=1 (kwtSMS queues it but does not deliver). A loud warning prints once. */
  testMode?: boolean;
  /** Called on every failure. Default console.error. Never receives the code or credentials. */
  onError?: (err: OtpError) => void;
}

export interface KwtsmsOtpInput {
  phoneNumber: string;
  code: string;
  /** Client IP for the per-IP cap. Without it the IP cap is skipped. */
  ip?: string;
}

export interface SendOtpResult {
  ok: boolean;
  error?: OtpError;
}

export const DEFAULT_TEMPLATES: Record<Lang, string> = {
  en: 'Your {app} code is {code}',
  ar: 'رمز التحقق {app}: {code}',
};
// One SMS: GSM-7 up to 160 chars, Unicode (Arabic) up to 70.
const LIMIT: Record<Lang, number> = { en: 160, ar: 70 };
// Characters of the GSM 7-bit default alphabet that cost 1 septet (extension chars cost 2).
const GSM7 =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXT = '^{}\\[~]|€';

export function smsLength(text: string): { length: number; unicode: boolean } {
  let n = 0;
  for (const ch of text) {
    if (GSM7.includes(ch)) n += 1;
    else if (GSM7_EXT.includes(ch)) n += 2;
    else return { length: Array.from(text).length, unicode: true };
  }
  return { length: n, unicode: false };
}

/** Render a template; returns null when it cannot fit one SMS even without {app}. */
export function renderOtp(template: string, code: string, app: string): string | null {
  const build = (a: string): string =>
    template
      .replace(/\{app\}/g, a)
      .replace(/\{code\}/g, code)
      .replace(/\s+/g, ' ')
      .replace(/ ([:,.])/g, '$1')
      .trim();
  const fits = (s: string): boolean => {
    const { length, unicode } = smsLength(s);
    return length <= (unicode ? LIMIT.ar : LIMIT.en);
  };
  for (const a of [app, '']) {
    const s = build(a);
    if (fits(s)) return s;
  }
  return null;
}

/** Normalize with the kwtsms library (+965, 00965, Arabic-Indic digits...). null when invalid. */
export function normalizeNumber(raw: string): string | null {
  const [ok, , normalized] = validatePhoneInput(String(raw ?? ''));
  return ok ? normalized : null;
}

/** True when the number is valid and its country code is in the allowlist. */
export function isAllowedNumber(raw: string, allowed: string[] = ['965']): boolean {
  const n = normalizeNumber(raw);
  return n !== null && allowed.some((cc) => n.startsWith(cc));
}

let warnedTest = false;
/** Test hook only. */
export function _resetTestWarning(): void {
  warnedTest = false;
}

export type OtpSender = (input: KwtsmsOtpInput) => Promise<SendOtpResult>;

/** Build a sender with its own client and store. Never throws from the returned function. */
export function createOtpSender(opts: KwtsmsOtpOptions = {}): OtpSender {
  const allowed = opts.allowedCountries ?? ['965'];
  const waitS = opts.resendWaitSeconds ?? 60;
  const ipMax = opts.maxPerIpPerHour ?? 5;
  const store = opts.store ?? new MemoryStore();
  const onError = opts.onError ?? ((e: OtpError) => console.error(`[kwtsms-otp] ${e.code}: ${e.message}`));
  const app = opts.appName ?? '';
  const sender = opts.senderId ?? process.env.KWTSMS_SENDER_ID ?? 'KWT-SMS';

  let client: SmsClient | undefined = opts.client;
  let testWarnedHere = false;
  const getClient = (): SmsClient | null => {
    if (client) return client;
    const u = opts.username ?? process.env.KWTSMS_USERNAME;
    const p = opts.password ?? process.env.KWTSMS_PASSWORD;
    if (!u || !p) return null;
    // logFile '' = library file logging OFF (it would write OTP codes to disk; serverless disks are read-only).
    client = new KwtSMS(u, p, {
      senderId: sender,
      testMode: opts.testMode ?? false,
      logFile: '',
      appName: 'kwtsms-better-auth/0.1.0',
    }) as unknown as SmsClient;
    return client;
  };

  return async function send(input: KwtsmsOtpInput): Promise<SendOtpResult> {
    const fail = (code: string, message: string): SendOtpResult => {
      const error = { code, message };
      try {
        onError(error);
      } catch {
        /* an onError that throws must not break login */
      }
      return { ok: false, error };
    };
    try {
      if (opts.testMode && !warnedTest && !testWarnedHere) {
        warnedTest = testWarnedHere = true;
        console.warn('[kwtsms-otp] WARNING: testMode is ON. Codes are NOT delivered to handsets. Turn it off in production.');
      }
      const number = normalizeNumber(input.phoneNumber);
      if (!number) return fail('INVALID_NUMBER', 'Phone number is not valid.');
      const masked = maskPhone(number);
      if (!allowed.some((cc) => number.startsWith(cc))) {
        return fail('COUNTRY_BLOCKED', `Country not allowed for ${masked}. Allowed: ${allowed.join(', ')}.`);
      }
      const lang: Lang = typeof opts.language === 'function' ? opts.language(number) : opts.language ?? 'en';
      const template = opts.templates?.[lang] ?? DEFAULT_TEMPLATES[lang];
      const text = renderOtp(template, String(input.code), app);
      if (text === null) return fail('TEMPLATE_TOO_LONG', `The ${lang} template does not fit one SMS.`);

      const c = getClient();
      if (!c) return fail('NO_CREDENTIALS', 'Set KWTSMS_USERNAME and KWTSMS_PASSWORD (API credentials).');

      const now = Date.now();
      if (waitS > 0) {
        const k = `kwtsms:otp:num:${number}`;
        if ((await store.get(k)) !== undefined) {
          return fail('RESEND_WAIT', `Resend wait active for ${masked} (${waitS} s).`);
        }
      }
      let ipKey = '';
      let ipState = { count: 0, resetAt: now + 3600_000 };
      if (ipMax > 0 && input.ip) {
        ipKey = `kwtsms:otp:ip:${input.ip}`;
        const raw = await store.get(ipKey);
        if (raw) {
          try {
            const p = JSON.parse(raw) as { count: number; resetAt: number };
            if (p.resetAt > now) ipState = p;
          } catch {
            /* corrupt entry: start over */
          }
        }
        if (ipState.count >= ipMax) return fail('IP_LIMIT', `Too many codes from this IP (max ${ipMax} per hour).`);
      }
      // Count the attempt before the network call so a slow gateway cannot be used to bypass the guards.
      if (waitS > 0) await store.set(`kwtsms:otp:num:${number}`, '1', waitS);
      if (ipKey) {
        ipState.count += 1;
        await store.set(ipKey, JSON.stringify(ipState), Math.max(1, Math.ceil((ipState.resetAt - now) / 1000)));
      }

      const r = await c.send(number, text, sender);
      if (r.result === 'OK') return { ok: true };
      return fail(r.code ?? 'UNEXPECTED', r.description ?? 'kwtSMS returned an error.');
    } catch (e) {
      return fail('UNEXPECTED', `Unexpected error: ${(e as Error).name}`);
    }
  };
}

const cache = new WeakMap<object, OtpSender>();
/** One-call form: state (client, store) is kept per opts object. */
export function sendKwtsmsOtp(opts: KwtsmsOtpOptions, input: KwtsmsOtpInput): Promise<SendOtpResult> {
  let s = cache.get(opts);
  if (!s) {
    s = createOtpSender(opts);
    cache.set(opts, s);
  }
  return s(input);
}
