/*
FILE:      tests/contract.test.ts
CREATED:   2026-11-16 00:01 +03
TASK:      int-better-auth (Boss msg 869)
AUTHOR:    M Alhassoun
WHAT:      Contract test: kwtsmsOTP() output type-checks when spread into better-auth's phoneNumber({...}).
WHY:       An upstream signature change must break CI here, not a user's sign in. Type check runs in `tsc --noEmit`; the runtime part builds the plugin.
*/
import { describe, expect, it } from "vitest";
import { phoneNumber } from "better-auth/plugins";
import { kwtsmsOTP } from "../src/index";

describe("better-auth phoneNumber contract", () => {
  it("accepts the spread output", () => {
    const sms = kwtsmsOTP({ client: { send: async () => ({ result: "OK" }) } });
    const plugin = phoneNumber({ ...sms, otpLength: 6, expiresIn: 300, allowedAttempts: 3 });
    expect(plugin.id).toBe("phone-number");
  });
  it("functions are destructure-safe", () => {
    const { sendOTP, sendPasswordResetOTP, phoneNumberValidator } = kwtsmsOTP({
      client: { send: async () => ({ result: "OK" }) },
    });
    expect(() => sendOTP({ phoneNumber: "51234567", code: "123456" })).not.toThrow();
    expect(() => sendPasswordResetOTP({ phoneNumber: "51234567", code: "123456" })).not.toThrow();
    expect(phoneNumberValidator("51234567")).toBe(true);
  });
});
