/**
 * FILE:      src/index.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Public exports.
 * WHY:       One import path for the core; adapters also have their own subpaths.
 */
export * from './core.ts';
export { kwtsmsPhoneNumber } from './better-auth.ts';
export { supabaseSendSmsHook, verifyStandardWebhook, type SupabaseHookOptions } from './supabase.ts';
