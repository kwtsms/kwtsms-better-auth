/*
FILE:      tests/kwtsms-otp.test.ts
CREATED:   2026-11-16 00:01 +03
TASK:      int-better-auth (Boss msg 869)
AUTHOR:    M Alhassoun
WHAT:      Unit tests for kwtsmsOTP with a fake client: normalization, country, cooldown, async send, waitUntil, errors, log hygiene, language, construction.
WHY:       Every behaviour in the design must be pinned without any network call or SMS.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { kwtsmsOTP, type SmsClient } from "../src/index";

const CODE = "482915";

function fake(result: Awaited<ReturnType<SmsClient["send"]>> = { result: "OK" }) {
  const sent: { mobile: string; message: string }[] = [];
  const client: SmsClient = {
    send: async (mobile, message) => {
      sent.push({ mobile, message });
      return result;
    },
  };
  return { client, sent };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const ctxWith = (h: Record<string, string>) => ({ request: { headers: new Headers(h) } });

let warn: ReturnType<typeof vi.spyOn>, error: ReturnType<typeof vi.spyOn>, log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("normalization", () => {
  it.each([
    ["96551234567", "96551234567"],
    ["+965 5123 4567", "96551234567"],
    ["0096551234567", "96551234567"],
    ["51234567", "96551234567"],
    ["٥١٢٣٤٥٦٧", "96551234567"],
    ["۵۱۲۳۴۵۶۷", "96551234567"],
    ["+٩٦٥٥١٢٣٤٥٦٧", "96551234567"],
  ])("%s -> %s", async (input, digits) => {
    const { client, sent } = fake();
    kwtsmsOTP({ client, cooldownSeconds: 0 }).sendOTP({ phoneNumber: input, code: CODE });
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].mobile).toBe(digits);
  });

  it("refuses a number outside allowedCountries and garbage", async () => {
    const { client, sent } = fake();
    const sms = kwtsmsOTP({ client });
    sms.sendOTP({ phoneNumber: "+971501234567", code: CODE });
    sms.sendOTP({ phoneNumber: "abc", code: CODE });
    await flush();
    expect(sent).toHaveLength(0);
  });

  it("phoneNumberValidator true only for valid numbers in allowed countries", () => {
    const sms = kwtsmsOTP({ client: fake().client });
    expect(sms.phoneNumberValidator("+96551234567")).toBe(true);
    expect(sms.phoneNumberValidator("٥١٢٣٤٥٦٧")).toBe(true);
    expect(sms.phoneNumberValidator("+971501234567")).toBe(false);
    expect(sms.phoneNumberValidator("123")).toBe(false);
    const wide = kwtsmsOTP({ client: fake().client, allowedCountries: ["965", "971"] });
    expect(wide.phoneNumberValidator("+971501234567")).toBe(true);
  });
});

describe("cooldown", () => {
  it("blocks a second send to the same number, other numbers pass, 0 disables", async () => {
    const { client, sent } = fake();
    const sms = kwtsmsOTP({ client, cooldownSeconds: 60 });
    sms.sendOTP({ phoneNumber: "51234567", code: CODE });
    sms.sendPasswordResetOTP({ phoneNumber: "+96551234567", code: CODE });
    sms.sendOTP({ phoneNumber: "61234567", code: CODE });
    await flush();
    expect(sent.map((s) => s.mobile)).toEqual(["96551234567", "96561234567"]);
    const off = fake();
    const sms0 = kwtsmsOTP({ client: off.client, cooldownSeconds: 0 });
    sms0.sendOTP({ phoneNumber: "51234567", code: CODE });
    sms0.sendOTP({ phoneNumber: "51234567", code: CODE });
    await flush();
    expect(off.sent).toHaveLength(2);
  });
});

describe("async behaviour", () => {
  it("returns before the send resolves and passes the promise to waitUntil", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let done = false;
    const client: SmsClient = {
      send: async () => {
        await gate;
        done = true;
        return { result: "OK" };
      },
    };
    const waitUntil = vi.fn();
    const out = kwtsmsOTP({ client, waitUntil }).sendOTP({ phoneNumber: "51234567", code: CODE });
    expect(out).toBeUndefined();
    expect(done).toBe(false);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const p = waitUntil.mock.calls[0][0] as Promise<unknown>;
    expect(p).toBeInstanceOf(Promise);
    release();
    await p;
    expect(done).toBe(true);
  });

  it("never throws when the client rejects, and reports via onError", async () => {
    const onError = vi.fn();
    const client: SmsClient = { send: () => Promise.reject(new Error("boom 96551234567 " + CODE)) };
    const sms = kwtsmsOTP({ client, onError });
    expect(() => sms.sendOTP({ phoneNumber: "51234567", code: CODE })).not.toThrow();
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].phone).not.toContain("96551234567");
  });

  it("never throws on bad input, broken hooks or a throwing waitUntil", async () => {
    const { client } = fake({ result: "ERROR", code: "ERR003" });
    const sms = kwtsmsOTP({
      client,
      cooldownSeconds: 0,
      onError: () => {
        throw new Error("hook");
      },
      waitUntil: () => {
        throw new Error("wu");
      },
    });
    // @ts-expect-error deliberately wrong input
    expect(() => sms.sendOTP(undefined)).not.toThrow();
    expect(() => sms.sendOTP({ phoneNumber: "51234567", code: CODE })).not.toThrow();
    await flush();
  });

  it("reports an API error code through onError", async () => {
    const onError = vi.fn();
    const { client } = fake({ result: "ERROR", code: "ERR003", description: "bad login" });
    kwtsmsOTP({ client, onError }).sendOTP({ phoneNumber: "51234567", code: CODE });
    await flush();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "ERR003" }));
  });
});

describe("log hygiene", () => {
  it("no code or full phone in any console output, success or failure", async () => {
    const failing: SmsClient = { send: () => Promise.reject(new Error(`x ${CODE} 96551234567`)) };
    const bad = fake({ result: "ERROR", code: "ERR010", description: `low ${CODE}` });
    kwtsmsOTP({ client: failing }).sendOTP({ phoneNumber: "51234567", code: CODE });
    kwtsmsOTP({ client: bad.client }).sendOTP({ phoneNumber: "61234567", code: CODE });
    kwtsmsOTP({ client: fake().client }).sendOTP({ phoneNumber: "41112222", code: CODE });
    await flush();
    const all = [warn, error, log].flatMap((s) => s.mock.calls).flat().map(String).join("\n");
    expect(all).toContain("ERR010");
    for (const secret of [CODE, "96551234567", "96561234567", "96541112222", "51234567", "61234567"]) {
      expect(all).not.toContain(secret);
    }
  });

  it("warns once in test mode, never in live mode", async () => {
    const sms = kwtsmsOTP({ client: fake().client, cooldownSeconds: 0 });
    sms.sendOTP({ phoneNumber: "51234567", code: CODE });
    sms.sendOTP({ phoneNumber: "51234567", code: CODE });
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("test mode");
    warn.mockClear();
    const live = kwtsmsOTP({ client: fake().client, live: true, senderId: "MyShop" });
    live.sendOTP({ phoneNumber: "51234567", code: CODE });
    await flush();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("language", () => {
  const text = async (opts: Parameters<typeof kwtsmsOTP>[0], ctx?: Parameters<ReturnType<typeof kwtsmsOTP>["sendOTP"]>[1]) => {
    const { client, sent } = fake();
    kwtsmsOTP({ client, appName: "Shop", ...opts }).sendOTP({ phoneNumber: "51234567", code: CODE }, ctx);
    await flush();
    return sent[0].message;
  };
  it("English by default, also without ctx or request", async () => {
    expect(await text({})).toBe(`Shop: your code is ${CODE}. Valid 5 min. Do not share it.`);
    expect(await text({}, {})).toContain("your code is");
    expect(await text({}, { request: null })).toContain("your code is");
  });
  it("Arabic from x-otp-lang or Accept-Language", async () => {
    expect(await text({}, ctxWith({ "x-otp-lang": "ar" }))).toContain("رمز التحقق");
    expect(await text({}, ctxWith({ "accept-language": "ar-KW,ar;q=0.9,en;q=0.5" }))).toContain("رمز التحقق");
    expect(await text({}, ctxWith({ "accept-language": "en-US,ar;q=0.5" }))).toContain("your code is");
  });
  // 2026-11-16 00:31 +03: better-auth 1.3 passes a Request, not a context. int-better-auth
  it("Arabic from a bare Request (better-auth 1.3)", async () => {
    const req = new Request("https://example.com", { headers: { "x-otp-lang": "ar" } });
    expect(await text({}, req)).toContain("رمز التحقق");
  });
  it("lang option: fixed value or function", async () => {
    expect(await text({ lang: "ar" })).toContain("رمز التحقق");
    expect(await text({ lang: () => "ar" })).toContain("رمز التحقق");
    expect(await text({ lang: "en" }, ctxWith({ "x-otp-lang": "ar" }))).toContain("your code is");
  });
  it("appName is ASCII and cut to 16 characters", async () => {
    expect(await text({ appName: "My Long Shop Name Here" })).toMatch(/^My Long Shop Nam: /);
    expect(await text({ appName: "متجر" })).toMatch(/^App: /);
  });
});

describe("construction", () => {
  it("live mode refuses the shared sender id and missing credentials", () => {
    expect(() => kwtsmsOTP({ live: true, username: "u", password: "p" })).toThrow(/senderId/);
    expect(() => kwtsmsOTP({ live: true, username: "u", password: "p", senderId: "KWT-SMS" })).toThrow(/senderId/);
    expect(() => kwtsmsOTP({ live: true, senderId: "MyShop" })).toThrow(/username and password/);
    expect(() => kwtsmsOTP({ live: true, username: "u", password: "p", senderId: "MyShop" })).not.toThrow();
  });
  it("test mode needs nothing to construct", () => {
    expect(() => kwtsmsOTP()).not.toThrow();
  });
});
