/* Cloudflare Pages middleware — keep the secure vault API on its existing Worker.
   All browser-facing API requests stay same-origin; only the server-side hop is proxied. */
export async function onRequest(context) {
  const request = context.request;
  const incoming = new URL(request.url);
  const path = incoming.pathname;

  // The AI endpoint is implemented by this Pages project's own Functions route.
  if (!path.startsWith('/api/') || path === '/api/ai' || path.startsWith('/api/ai/')) {
    return context.next();
  }

  const origin = request.headers.get('Origin');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (origin) {
    try {
      if (new URL(origin).origin !== incoming.origin) {
        return new Response(JSON.stringify({ ok: false, error: 'طلب غير مسموح' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
    } catch (_) {
      return new Response(JSON.stringify({ ok: false, error: 'طلب غير مسموح' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }
  }
  if (fetchSite === 'cross-site') {
    return new Response(JSON.stringify({ ok: false, error: 'طلب غير مسموح' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  const upstream = new URL(request.url);
  upstream.protocol = 'https:';
  upstream.hostname = 'noor-secure.eva-store.workers.dev';
  upstream.port = '';

  const headers = new Headers(request.headers);
  // The secure Worker enforces same-origin on state-changing auth requests.
  // The incoming origin was validated above, then rewritten for this server-side hop.
  headers.set('Origin', upstream.origin);
  headers.delete('Host');

  const init = {
    method: request.method,
    headers,
    redirect: 'manual'
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
  }

  return fetch(new Request(upstream.toString(), init));
}
