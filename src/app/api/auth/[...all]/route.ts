import { getAuthService } from '@/modules/access';

// Authentication endpoints (sign-in, sign-out, second factor, passkeys) under /api/auth. The access
// module's port decides which endpoints answer; this file only forwards the request.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return getAuthService().handle(request);
}

export function POST(request: Request): Promise<Response> {
  return getAuthService().handle(request);
}
