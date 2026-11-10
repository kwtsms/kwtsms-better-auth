/**
 * FILE:      examples/nextjs/app/api/supabase-sms/route.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Supabase "Send SMS" HTTP hook endpoint backed by kwtSMS.
 * WHY:       Alternative to Better Auth for projects on Supabase Auth.
 */
import { supabaseSendSmsHook } from 'kwtsms-better-auth/supabase';

export const POST = supabaseSendSmsHook({
  hookSecret: process.env.SEND_SMS_HOOK_SECRET, // "v1,whsec_..." from the Supabase dashboard
  appName: 'MyApp',
});
