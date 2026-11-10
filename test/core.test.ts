/**
 * FILE:      test/core.test.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Unit tests for the core sender, Better Auth adapter and Supabase hook with a mocked client (no network).
 * WHY:       The guards (allowlist, resend wait, IP cap, no code in errors) are the value of this package.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  createOtpSender, renderOtp, smsLength, DEFAULT_TEMPLATES, MemoryStore, _resetTestWarning,
  type SmsClient, type OtpError,
} from '../src/core.ts';
import { kwtsmsPhoneNumber } from '../src/better-auth.ts';
import { supabaseSendSmsHook, verifyStandardWebhook } from '../src/supabase.ts';

const NUM = '965XXXXXXXX'.replace(/X/g, '5'); // fake 96555555555
const CODE = '482916';

function mock(resp: { result?: string; code?: string; description?: string } = { result: 'OK' }) {
  const calls: { mobile: string; message: string }[] = [];
  const client: SmsClient = { send: async (mobile, message) => (calls.push({ mobile, message }), resp) };
  return { client, calls };
}
function setup(extra: object = {}, resp?: { result?: string; code?: string; description?: string }) {
  const m = mock(resp);
  const errors: OtpError[] = [];
  const send = createOtpSender({ client: m.client, onError: (e) => errors.push(e), ...extra });
  return { ...m, errors, send };
}

describe('send + errors', () => {
  test('success sends one SMS to the normalized number', async () => {
    const t = setup();
    const r = await t.send({ phoneNumber: NUM, code: CODE });
    assert.equal(r.ok, true);
    assert.equal(t.calls.length, 1);
    assert.equal(t.calls[0].mobile, NUM);
    assert.equal(t.calls[0].message, `Your code is ${CODE}`);
  });
  test('ERR path: onError called, never throws, code not leaked', async () => {
    const t = setup({}, { result: 'ERROR', code: 'ERR010', description: 'Account balance is zero.' });
    const r = await t.send({ phoneNumber: NUM, code: CODE });
    assert.equal(r.ok, false);
    assert.equal(t.errors[0].code, 'ERR010');
    assert.ok(!JSON.stringify(t.errors).includes(CODE));
  });
  test('client that throws never throws out; no secrets or code in error', async () => {
    const errors: OtpError[] = [];
    const send = createOtpSender({
      client: { send: async () => { throw new Error(`boom ${CODE} hunter2`); } },
      onError: (e) => errors.push(e),
    });
    const r = await send({ phoneNumber: NUM, code: CODE });
    assert.equal(r.ok, false);
    assert.equal(errors[0].code, 'UNEXPECTED');
    assert.ok(!JSON.stringify(errors).includes(CODE) && !JSON.stringify(errors).includes('hunter2'));
  });
  test('onError that throws does not break the sender', async () => {
    const send = createOtpSender({ client: mock().client, onError: () => { throw new Error('x'); } });
    const r = await send({ phoneNumber: 'abc', code: CODE });
    assert.equal(r.ok, false);
  });
  test('missing credentials reported, not thrown', async () => {
    const saved = [process.env.KWTSMS_USERNAME, process.env.KWTSMS_PASSWORD];
    delete process.env.KWTSMS_USERNAME; delete process.env.KWTSMS_PASSWORD;
    const errors: OtpError[] = [];
    const r = await createOtpSender({ onError: (e) => errors.push(e) })({ phoneNumber: NUM, code: CODE });
    if (saved[0] !== undefined) process.env.KWTSMS_USERNAME = saved[0];
    if (saved[1] !== undefined) process.env.KWTSMS_PASSWORD = saved[1];
    assert.equal(r.ok, false);
    assert.equal(errors[0].code, 'NO_CREDENTIALS');
  });
});

describe('normalization', () => {
  for (const [label, input] of [
    ['+965', `+${NUM}`],
    ['00965', `00${NUM}`],
    ['spaces', `+965 ${NUM.slice(3, 7)} ${NUM.slice(7)}`],
    ['Arabic-Indic digits', NUM.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)))],
  ] as const) {
    test(label, async () => {
      const t = setup();
      assert.equal((await t.send({ phoneNumber: input, code: CODE })).ok, true);
      assert.equal(t.calls[0].mobile, NUM);
    });
  }
  test('invalid number reported', async () => {
    const t = setup();
    await t.send({ phoneNumber: 'not a number', code: CODE });
    assert.equal(t.errors[0].code, 'INVALID_NUMBER');
    assert.equal(t.calls.length, 0);
  });
});

describe('guards', () => {
  test('allowlist blocks 966 by default', async () => {
    const t = setup();
    const r = await t.send({ phoneNumber: '966512345678', code: CODE });
    assert.equal(r.ok, false);
    assert.equal(t.errors[0].code, 'COUNTRY_BLOCKED');
    assert.equal(t.calls.length, 0);
  });
  test('allowlist opt-in allows 966', async () => {
    const t = setup({ allowedCountries: ['965', '966'] });
    assert.equal((await t.send({ phoneNumber: '966512345678', code: CODE })).ok, true);
  });
  test('resend wait blocks the second send to the same number', async () => {
    const t = setup();
    await t.send({ phoneNumber: NUM, code: CODE });
    const r = await t.send({ phoneNumber: `+${NUM}`, code: '111111' });
    assert.equal(r.ok, false);
    assert.equal(t.errors[0].code, 'RESEND_WAIT');
    assert.equal(t.calls.length, 1);
  });
  test('resend wait expires', async () => {
    const store = new MemoryStore();
    const t = setup({ store, resendWaitSeconds: 1 });
    await t.send({ phoneNumber: NUM, code: CODE });
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await t.send({ phoneNumber: NUM, code: CODE })).ok, true);
  });
  test('per-IP cap: 5th passes, 6th blocked', async () => {
    const t = setup({ resendWaitSeconds: 0 });
    for (let i = 0; i < 5; i++) assert.equal((await t.send({ phoneNumber: NUM, code: CODE, ip: '203.0.113.9' })).ok, true);
    const r = await t.send({ phoneNumber: NUM, code: CODE, ip: '203.0.113.9' });
    assert.equal(r.ok, false);
    assert.equal(t.errors[t.errors.length - 1].code, 'IP_LIMIT');
    assert.equal((await t.send({ phoneNumber: NUM, code: CODE, ip: '203.0.113.10' })).ok, true);
  });
});

describe('templates', () => {
  test('EN with app, one GSM-7 SMS', () => {
    const s = renderOtp(DEFAULT_TEMPLATES.en, CODE, 'MyApp')!;
    assert.equal(s, `Your MyApp code is ${CODE}`);
    const l = smsLength(s);
    assert.ok(!l.unicode && l.length <= 160);
  });
  test('AR with app, <= 70 chars (Unicode)', () => {
    const s = renderOtp(DEFAULT_TEMPLATES.ar, CODE, 'MyApp')!;
    assert.ok(Array.from(s).length <= 70);
    assert.ok(s.includes(CODE));
  });
  test('long app name is dropped to stay one SMS (AR)', () => {
    const s = renderOtp(DEFAULT_TEMPLATES.ar, CODE, 'A'.repeat(80))!;
    assert.ok(Array.from(s).length <= 70);
    assert.ok(!s.includes('AAAA'));
  });
  test('template that cannot fit returns null', () => {
    assert.equal(renderOtp('x'.repeat(200) + '{code}', CODE, ''), null);
  });
  test('language function picks AR; message sent in Arabic', async () => {
    const t = setup({ language: () => 'ar', appName: 'MyApp' });
    await t.send({ phoneNumber: NUM, code: CODE });
    assert.ok(/[؀-ۿ]/.test(t.calls[0].message));
    assert.ok(Array.from(t.calls[0].message).length <= 70);
  });
  test('over-long override template is refused, not sent', async () => {
    const t = setup({ templates: { en: 'y'.repeat(200) + ' {code}' } });
    await t.send({ phoneNumber: NUM, code: CODE });
    assert.equal(t.errors[0].code, 'TEMPLATE_TOO_LONG');
    assert.equal(t.calls.length, 0);
  });
});

describe('logging and test mode', () => {
  test('console never receives the code on any path', async () => {
    const seen: string[] = [];
    const orig = { e: console.error, w: console.warn, l: console.log };
    console.error = console.warn = console.log = (...a: unknown[]) => { seen.push(a.join(' ')); };
    try {
      const ok = createOtpSender({ client: mock().client });
      await ok({ phoneNumber: NUM, code: CODE });
      await ok({ phoneNumber: NUM, code: CODE }); // RESEND_WAIT through default onError
      await createOtpSender({ client: mock({ result: 'ERROR', code: 'ERR003', description: 'Wrong API username or password.' }).client })({ phoneNumber: NUM, code: CODE });
      await createOtpSender({ client: mock().client })({ phoneNumber: '966512345678', code: CODE });
    } finally { console.error = orig.e; console.warn = orig.w; console.log = orig.l; }
    assert.ok(seen.length >= 3);
    assert.ok(!seen.join('\n').includes(CODE));
  });
  test('testMode warns once, loudly', async () => {
    _resetTestWarning();
    const warns: string[] = [];
    const orig = console.warn;
    console.warn = (...a: unknown[]) => { warns.push(a.join(' ')); };
    try {
      const s1 = createOtpSender({ client: mock().client, testMode: true, resendWaitSeconds: 0 });
      await s1({ phoneNumber: NUM, code: CODE });
      await s1({ phoneNumber: NUM, code: CODE });
      await createOtpSender({ client: mock().client, testMode: true })({ phoneNumber: NUM, code: CODE });
    } finally { console.warn = orig; }
    assert.equal(warns.length, 1);
    assert.match(warns[0], /testMode is ON/);
  });
});

describe('better-auth adapter', () => {
  test('sendOTP returns void immediately and sends; validator uses allowlist', async () => {
    const m = mock();
    const p = kwtsmsPhoneNumber({ client: m.client });
    const ret = p.sendOTP({ phoneNumber: `+${NUM}`, code: CODE }, { headers: new Headers({ 'x-forwarded-for': '203.0.113.1, 10.0.0.1' }) });
    assert.equal(ret, undefined);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(m.calls.length, 1);
    assert.equal(p.phoneNumberValidator(`00${NUM}`), true);
    assert.equal(p.phoneNumberValidator('966512345678'), false);
    assert.equal(p.phoneNumberValidator('abc'), false);
  });
});

describe('supabase hook', () => {
  const secretB64 = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
  const secret = `v1,whsec_${secretB64}`;
  function signed(body: string, tsSec = Math.floor(Date.now() / 1000)) {
    const id = 'msg_1';
    const sig = createHmac('sha256', Buffer.from(secretB64, 'base64')).update(`${id}.${tsSec}.${body}`).digest('base64');
    return new Headers({ 'webhook-id': id, 'webhook-timestamp': String(tsSec), 'webhook-signature': `v1,${sig}` });
  }
  const body = JSON.stringify({ user: { phone: NUM }, sms: { otp: CODE } });

  test('valid signature: 200 {} and SMS sent', async () => {
    const m = mock();
    const h = supabaseSendSmsHook({ client: m.client, hookSecret: secret });
    const res = await h(new Request('http://x/hook', { method: 'POST', body, headers: signed(body) }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {});
    assert.equal(m.calls.length, 1);
  });
  test('bad signature: 401, nothing sent', async () => {
    const m = mock();
    const h = supabaseSendSmsHook({ client: m.client, hookSecret: secret });
    const hd = signed(body); hd.set('webhook-signature', 'v1,AAAA');
    const res = await h(new Request('http://x/hook', { method: 'POST', body, headers: hd }));
    assert.equal(res.status, 401);
    assert.equal(m.calls.length, 0);
  });
  test('no secret configured: refuses (401)', async () => {
    const h = supabaseSendSmsHook({ client: mock().client });
    const res = await h(new Request('http://x/hook', { method: 'POST', body, headers: signed(body) }));
    assert.equal(res.status, 401);
  });
  test('stale timestamp rejected', () => {
    const old = Math.floor(Date.now() / 1000) - 3600;
    assert.equal(verifyStandardWebhook(body, signed(body, old), secret), false);
  });
  test('ERR from gateway: error JSON, no OTP in body', async () => {
    const h = supabaseSendSmsHook({ client: mock({ result: 'ERROR', code: 'ERR010', description: 'x' }).client, hookSecret: secret, onError: () => {} });
    const res = await h(new Request('http://x/hook', { method: 'POST', body, headers: signed(body) }));
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.ok(text.includes('error') && !text.includes(CODE));
  });
});
