import { NextResponse } from 'next/server';
import { sessionUserHeader } from './lib/session-header.js';
const recordLinkPattern = /^\/(?:clients|invoices)\/\d+$/;

const apiBaseUrl = (
  process.env.API_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://api:3000'
).replace(/\/$/, '');

// { user } for a valid session (user is undefined if the API sent no body), false for a rejected one, and null when the
// API could not be reached or failed, so a blip never signs anyone out.
async function checkSession(token) {
  try {
    const response = await fetch(`${apiBaseUrl}/v1/auth/session`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });
    if (response.ok) return { user: (await response.json().catch(() => null))?.user };
    if (response.status === 401 || response.status === 403) return false;
    return null;
  } catch {
    return null;
  }
}

async function isValidRecordLink(request) {
  if (request.method !== 'GET') return false;
  const path = request.nextUrl.pathname;
  if (!recordLinkPattern.test(path)) return false;
  const accessToken = request.nextUrl.searchParams.get('access_token');
  if (!accessToken) return false;

  try {
    const response = await fetch(`${apiBaseUrl}/v1${path}?access_token=${encodeURIComponent(accessToken)}`, {
      cache: 'no-store'
    });
    return response.ok;
  } catch {
    return false;
  }
}

// Passes the request on with the signed-in user (or nothing) in a header the layout reads, so it does not ask the API
// again. A header the browser sent itself is always dropped first.
function nextWithUser(request, user) {
  const headers = new Headers(request.headers);
  headers.delete(sessionUserHeader);
  if (user) headers.set(sessionUserHeader, encodeURIComponent(JSON.stringify({
    email: user.email, first_name: user.first_name, last_name: user.last_name
  })));
  return NextResponse.next({ request: { headers } });
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;
  // The Apple app association file must be public and must never redirect: Apple's servers fetch it without a session.
  if (['/healthz', '/login', '/forgot-password', '/reset-password', '/payment', '/payments', '/.well-known/apple-app-site-association'].includes(pathname) || pathname.startsWith('/api/')) {
    return nextWithUser(request);
  }

  const sessionToken = request.cookies.get('biz_session')?.value;
  if (sessionToken) {
    const session = await checkSession(sessionToken);
    if (session) return nextWithUser(request, session.user);
    if (session === null) {
      return new NextResponse('Service temporarily unavailable. Please try again shortly.', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': '5'
        }
      });
    }
  }
  if (await isValidRecordLink(request)) return nextWithUser(request);

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = '/login';
  loginUrl.search = '';
  loginUrl.searchParams.set('next', `${pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|images/|favicon.ico|robots.txt).*)']
};
