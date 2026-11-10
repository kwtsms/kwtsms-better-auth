/**
 * FILE:      examples/nextjs/app/api/auth/[...all]/route.ts
 * CREATED:   2026-11-10 18:05 +03
 * WHAT:      Mounts Better Auth on /api/auth/*.
 * WHY:       Required by the client below.
 */
import { toNextJsHandler } from 'better-auth/next-js';
import { auth } from '../../../../auth';

export const { GET, POST } = toNextJsHandler(auth);
