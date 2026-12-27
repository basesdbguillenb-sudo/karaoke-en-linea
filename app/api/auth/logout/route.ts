import { buildClearSessionCookie, verifySameOrigin } from '../../../../lib/serverSecurity';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return Response.json({ ok: false }, { status: 403 });
  }
  return Response.json(
    { ok: true },
    { headers: { 'Set-Cookie': buildClearSessionCookie() } }
  );
}
