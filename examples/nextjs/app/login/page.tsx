'use client';
/**
 * FILE:      examples/nextjs/app/login/page.tsx
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Phone + code form: step 1 requests the code, step 2 verifies it.
 * WHY:       Smallest working client for the Better Auth phone-number plugin.
 */
import { useState } from 'react';
import { createAuthClient } from 'better-auth/react';
import { phoneNumberClient } from 'better-auth/client/plugins';

const client = createAuthClient({ plugins: [phoneNumberClient()] });

export default function Login() {
  const [phone, setPhone] = useState(''); // e.g. +965XXXXXXXX
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState('');

  async function request() {
    const { error } = await client.phoneNumber.sendOtp({ phoneNumber: phone });
    // The SMS itself is fire-and-forget; a delivery failure is logged server-side by onError.
    if (error) setMsg(error.message ?? 'Could not send the code'); else setSent(true);
  }
  async function verify() {
    const { error } = await client.phoneNumber.verify({ phoneNumber: phone, code });
    setMsg(error ? error.message ?? 'Wrong code' : 'Signed in');
  }

  return (
    <main>
      <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+965XXXXXXXX" inputMode="tel" />
      {!sent ? (
        <button onClick={request}>Send code</button>
      ) : (
        <>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" inputMode="numeric" />
          <button onClick={verify}>Verify</button>
        </>
      )}
      <p>{msg}</p>
    </main>
  );
}
