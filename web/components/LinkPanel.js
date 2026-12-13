'use client';

import { useState, useSyncExternalStore } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '../lib/api-client.js';
import { Alert, AlertDescription } from './ui/alert.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';

const subscribeToNothing = () => () => {};
// The address of this site, known only in the browser: empty while the page is rendered on the server.
const useOrigin = () => useSyncExternalStore(subscribeToNothing, () => window.location.origin, () => '');

// A shareable link to a record, made on request. The link is `linkPath` plus the record's access token.
//   noun: what the link is called, e.g. "client invoice link"   createPath: the API call that makes the token
export default function LinkPanel({ title, note, noun, createPath, linkPath, initialAccessToken }) {
  const origin = useOrigin();
  const [accessToken, setAccessToken] = useState(initialAccessToken || '');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const link = accessToken && origin ? `${origin}${linkPath}?access_token=${encodeURIComponent(accessToken)}` : '';
  const sentence = `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`;

  async function createLink() {
    setStatus('creating');
    setError('');
    try {
      const body = await apiRequest(createPath, { method: 'POST', failure: 'Could not create link' });
      if (!body?.access_token) throw new Error('Could not create link.');
      setAccessToken(body.access_token);
      toast.success(`${sentence} created.`);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setStatus('');
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setStatus('copied');
      setTimeout(() => setStatus(''), 2000);
      toast.success(`${sentence} copied to clipboard.`);
    } catch {
      setError('Copy failed. Select the link and copy it manually.');
    }
  }

  return (
    <section className="detail-section client-link-panel">
      <div className="section-heading"><h2>{title}</h2><span className="section-note">{note}</span></div>
      {accessToken ? (
        <div className="flex min-w-0 items-center gap-2">
          <Input className="flex-1" aria-label={sentence} readOnly value={link} onFocus={(event) => event.target.select()} />
          <Button className="shrink-0" size="icon" variant="outline" type="button" title={status === 'copied' ? `${sentence} copied` : `Copy ${noun}`} aria-label={status === 'copied' ? `${sentence} copied` : `Copy ${noun}`} disabled={!link} onClick={copyLink}>
            {status === 'copied' ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          </Button>
        </div>
      ) : (
        <Button variant="outline" type="button" disabled={status === 'creating'} onClick={createLink}>
          {status === 'creating' ? <Spinner /> : <Link2 className="size-4" aria-hidden="true" />}
          {status === 'creating' ? 'Creating...' : `Create ${noun}`}
        </Button>
      )}
      {error && <Alert className="mt-2" variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    </section>
  );
}
