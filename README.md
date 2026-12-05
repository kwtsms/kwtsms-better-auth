<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme-header-dark.png">
  <img alt="kwtSMS: SMS gateway for Kuwait" src=".github/assets/readme-header-light.png">
</picture>

# better-auth-kwtsms

[![CI](https://github.com/kwtsms/kwtsms-better-auth/actions/workflows/ci.yml/badge.svg)](https://github.com/kwtsms/kwtsms-better-auth/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

SMS one-time codes (OTP) for the [Better Auth](https://better-auth.com) `phoneNumber` plugin, sent through kwtSMS, the Kuwaiti SMS gateway. One config object, English and Arabic messages, test mode by default.

All kwtSMS integrations: [kwtsms.com/integrations](https://www.kwtsms.com/integrations/)

Setup guide and use cases: [kwtsms.com/integrations/better-auth.html](https://www.kwtsms.com/integrations/better-auth.html)

## About kwtSMS

kwtSMS is a Kuwaiti SMS gateway trusted by top businesses to deliver messages anywhere in the world, with private Sender ID, free API testing, non-expiring credits, and competitive flat-rate pricing. Secure, simple to integrate, built to last. Open a free account in under 1 minute, no paperwork or payment required. [Click here to get started](https://www.kwtsms.com/cportal/signup/?utm_source=better-auth&utm_medium=readme&utm_campaign=integrations)

## Install

```bash
npm install better-auth-kwtsms
```

Requires Node.js 18 or newer and Better Auth 1.3 or newer.

## Use

```ts
import { betterAuth } from "better-auth";
import { phoneNumber } from "better-auth/plugins";
import { kwtsmsOTP } from "better-auth-kwtsms";

const sms = kwtsmsOTP({
  username: process.env.KWTSMS_USERNAME,
  password: process.env.KWTSMS_PASSWORD,
  senderId: process.env.KWTSMS_SENDER_ID, // your own Sender ID, needed for live
  live: process.env.KWTSMS_LIVE === "1",
  appName: "Shop", // ASCII, cut to 16 characters
});

export const auth = betterAuth({
  plugins: [phoneNumber({ ...sms, otpLength: 6, expiresIn: 300, allowedAttempts: 3 })],
});
```

`kwtsmsOTP()` returns `{ sendOTP, sendPasswordResetOTP, phoneNumberValidator }`. Better Auth makes, stores and checks the code; this package only delivers it.

- Numbers: 8-digit Kuwait local numbers, `+965`, `00965`, Arabic and Persian digits are all accepted. Anything outside `allowedCountries` (default `["965"]`) is refused, and `phoneNumberValidator` rejects it before a code is made.
- The send starts and `sendOTP` returns at once (Better Auth advises not to await it). It never throws, so a failure cannot reveal whether a number exists.
- Logs hold only the kwtSMS `ERR` code and a masked number, never the code or the message text.
- Messages: `Shop: your code is 123456. Valid 5 min. Do not share it.` (English, one SMS part) and an Arabic text (one part).

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `username`, `password` | none | kwtSMS API credentials (not your account mobile number) |
| `senderId` | `"KWT-SMS"` | Sender ID; the shared `KWT-SMS` is for testing only |
| `live` | `false` | `false` = test mode (`test=1`), `true` = real delivery |
| `appName` | `"App"` | Name shown in the message, ASCII, 16 characters max |
| `lang` | auto | `"en"`, `"ar"`, or `(ctx) => "en" \| "ar"`. Auto picks Arabic when the `x-otp-lang` header is `ar` or `Accept-Language` starts with `ar` |
| `allowedCountries` | `["965"]` | Country codes allowed as destinations |
| `cooldownSeconds` | `60` | Resend cooldown per number, `0` disables. In memory, single instance only |
| `waitUntil` | none | `(promise) => void` for serverless, see below |
| `onError` | none | `({ code, description, phone }) => void`, phone is masked |
| `client` | kwtSMS | Injected sender `send(mobile, message)`, for tests |

### Rate limit (Better Auth)

The cooldown is per process. On more than one instance, use Better Auth's own rate limiter too:

```ts
betterAuth({
  rateLimit: {
    enabled: true,
    customRules: {
      "/phone-number/send-otp": { window: 60, max: 1 },
      "/phone-number/request-password-reset": { window: 60, max: 1 },
    },
  },
  plugins: [phoneNumber({ ...sms, allowedAttempts: 3 })],
});
```

### Serverless: waitUntil

Platforms can freeze the process once the response is sent, which would cut the SMS request short. Pass the platform's hook:

```ts
// Next.js
import { after } from "next/server";
const sms = kwtsmsOTP({ /* ... */ waitUntil: (p) => after(() => p) });

// Cloudflare Workers: build per request, with the request's ctx
const sms = kwtsmsOTP({ /* ... */ waitUntil: (p) => ctx.waitUntil(p) });
```

## Test mode and live mode

By default `live` is `false`: kwtSMS accepts and queues the message (`test=1`) but does not deliver it, and the first send prints one warning. Set `live: true` to deliver. Live mode throws when `kwtsmsOTP()` runs if credentials are missing or `senderId` is the shared `KWT-SMS`.

Sender ID: a private Sender ID is what recipients see as the sender. Register yours in the kwtSMS portal; for Kuwait numbers it must be approved before live delivery works. See https://www.kwtsms.com/support.html.

## Arabic (العربية)

ترسل هذه المكتبة رموز التحقق عبر رسائل SMS من kwtSMS لإضافة `phoneNumber` في Better Auth. اللغة تُختار تلقائيا: عربي إذا كان الترويسة `x-otp-lang: ar` أو كانت `Accept-Language` تبدأ بـ `ar`، وإلا فالإنجليزية. يمكنك تثبيتها بالخيار `lang`.

- الوضع الافتراضي هو وضع التجربة: الرسالة تدخل طابور الارسال ولا تُسلّم، ويُحجز الرصيد حتى تحذفها من طابور الارسال. فعّل `live: true` للإرسال الفعلي.
- في الوضع الفعلي يلزم اسم المرسل الخاص بحسابك، ولا يُقبل اسم المرسل التجريبي `KWT-SMS`.
- يُقبل الرقم الكويتي من 8 أرقام، أو `+965`، أو `00965`، بالأرقام العربية أو الفارسية أو الإنجليزية.
- للدعم: https://www.kwtsms.com/support.html

## FAQ

**Does it work with the email OTP or other plugins?** No, only the `phoneNumber` plugin.

**Why does it not tell me when sending fails?** Better Auth should not reveal whether a number exists, and awaiting the send leaks timing. Use `onError` or the server log (ERR code and masked number).

**Can I send to other countries?** Yes: `allowedCountries: ["965", "971"]`. The default is Kuwait only, so a bot cannot burn credits on foreign numbers.

**Is the cooldown shared between servers?** No. Use the Better Auth `rateLimit` example above with shared storage.

**Where do I find my API credentials and Sender ID?** In your kwtSMS account. Docs: https://www.kwtsms.com/api-documentation.html

## Support

- https://www.kwtsms.com/support.html
- https://www.kwtsms.com/api-documentation.html

## License

MIT, see [LICENSE](LICENSE).
