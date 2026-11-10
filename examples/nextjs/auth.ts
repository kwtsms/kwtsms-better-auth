/**
 * FILE:      examples/nextjs/auth.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Better Auth server instance with SMS login codes through kwtSMS.
 * WHY:       Shows the whole integration: spread kwtsmsPhoneNumber() into phoneNumber().
 */
import { betterAuth } from 'better-auth';
import { phoneNumber } from 'better-auth/plugins';
import { kwtsmsPhoneNumber } from 'kwtsms-better-auth/better-auth';

export const auth = betterAuth({
  // database: ... (your adapter)
  plugins: [
    phoneNumber({
      ...kwtsmsPhoneNumber({
        appName: 'MyApp',
        language: (phone) => (phone.startsWith('965') ? 'ar' : 'en'),
        testMode: process.env.KWTSMS_TEST_MODE === '1',
      }),
      signUpOnVerification: {
        getTempEmail: (phone) => `${phone}@phone.invalid`,
      },
    }),
  ],
});
