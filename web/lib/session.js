import 'server-only';
import { cookies, headers } from 'next/headers';
import { getApiData } from './api-server.js';
import { sessionUserHeader } from './session-header.js';

// The signed-in user, or undefined for a visitor. proxy.js has already checked the session and passes the user along;
// the API is only asked on the few public pages the proxy lets through unchecked (a signed-in user still gets the full app there).
export async function getSessionUser() {
  const passed = (await headers()).get(sessionUserHeader);
  if (passed) {
    try {
      return JSON.parse(decodeURIComponent(passed));
    } catch {
      return undefined;
    }
  }
  if (!(await cookies()).get('biz_session')?.value) return undefined;
  return (await getApiData('/auth/session')).data?.user;
}
