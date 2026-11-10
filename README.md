# kwtsms-better-auth

SMS login codes for [Better Auth](https://www.better-auth.com/docs/plugins/phone-number) and Supabase Auth, delivered through [kwtSMS](https://www.kwtsms.com). Better Auth or Supabase creates and checks the code; this package only delivers it, with the guards a code-by-SMS endpoint needs.

## Install

```bash
npm install kwtsms-better-auth
```

Set `KWTSMS_USERNAME` and `KWTSMS_PASSWORD` (API credentials, not your account mobile) and optionally `KWTSMS_SENDER_ID`.

## Better Auth

```ts
import { phoneNumber } from 'better-auth/plugins';
import { kwtsmsPhoneNumber } from 'kwtsms-better-auth/better-auth';

phoneNumber({ ...kwtsmsPhoneNumber({ appName: 'MyApp', language: 'ar' }) });
```

`sendOTP` is fire-and-forget, as Better Auth recommends (awaiting it slows the request and leaks timing). So a gateway error cannot reach Better Auth: it goes to `onError` (default `console.error`, with the `ERRxxx` code, never the OTP or credentials). On serverless, wrap the send in your platform's `waitUntil` if the function can freeze early.

The validator rejects numbers the sender would refuse. It does not rewrite the stored number: ask the client for the international format (`+965XXXXXXXX`) so one phone is one account.

## Supabase (Send SMS hook)

```ts
import { supabaseSendSmsHook } from 'kwtsms-better-auth/supabase';
export const POST = supabaseSendSmsHook({ hookSecret: process.env.SEND_SMS_HOOK_SECRET });
```

Enable the hook in the Supabase dashboard (Authentication, Hooks, Send SMS, HTTPS) and paste its secret. The signature (standardwebhooks) is verified; without a secret every request gets 401. It answers `200 {}` on success and an error JSON otherwise.

## Options

| Option | Default | Meaning |
|---|---|---|
| `username`, `password` | env | kwtSMS API credentials |
| `senderId` | env or `KWT-SMS` | Sender ID (use your own in production) |
| `allowedCountries` | `['965']` | Country codes allowed; anything else is blocked (SMS pumping) |
| `resendWaitSeconds` | `60` | Wait before the same number gets another code |
| `maxPerIpPerHour` | `5` | Codes per IP per hour (needs the IP; auto-read from `x-forwarded-for`) |
| `store` | `MemoryStore` | `{get, set(key, value, ttl)}`. Memory is single server only: use Redis/KV on serverless or several servers |
| `language` | `'en'` | `'en'`, `'ar'` or `(phone) => lang` |
| `appName` | none | `{app}` in the text; dropped if it would not fit one SMS |
| `templates` | EN/AR built in | Your own text with `{code}` and `{app}`; refused if longer than one SMS |
| `testMode` | `false` | Sends with `test=1` |
| `onError` | `console.error` | `({code, message})` for every failure |

## Cost

One code = one SMS = 1 credit in Kuwait. Both built-in templates are a single SMS (English up to 160 characters, Arabic up to 70). The resend wait, IP cap and Kuwait-only default exist so a bot cannot spend your credits.

## Test mode

`testMode: true` sends with `test=1`: kwtSMS accepts the request but does not deliver it, and no credits are kept. A warning prints once at startup. Do not ship it on: users will never receive codes.

## Security notes

- The library's file logging is forced off: its log would store every OTP.
- The OTP and the password never appear in errors or console output.
- `x-forwarded-for` is client-controlled unless your proxy sets it: pass `getIp` for a trusted source.
- The per-number and per-IP checks are not atomic; a shared store narrows but does not remove the race. They limit abuse, they are not a replacement for CAPTCHA on public signup.
- Phone numbers in messages are masked.

## Example

`examples/nextjs/` has an App Router setup (auth instance, route handler, login page, Supabase hook route). Placeholder number: `965XXXXXXXX`.

## License

MIT
