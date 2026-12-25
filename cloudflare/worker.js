/* Serve one verified immutable source revision. Pinning avoids stale/mixed branch
   responses while GitHub's raw-content edge caches propagate updates. */
const STATIC_ORIGIN = 'https://raw.githubusercontent.com';
const STATIC_BASE = '/Ahmad-full-stuck/the_perfect-ali-system/7feb5c89cde909f3b4f54142cafca237a0c212a1';
const VAULT_ORIGIN = 'https://noor-secure.eva-store.workers.dev';

const FREE_MODELS = [
  { id: 'prime-intellect/intellect-4:free', free: true, tools: true },
  { id: 'deepseek/deepseek-chat-v3-1-turbo', free: true, tools: false },
  { id: 'deepseek/deepseek-r1', free: true, tools: false },
  { id: 'moonshotai/kimi-k2.6', free: true, tools: false },
  { id: 'nvidia/nemotron-3-super-120b-a12b:free', free: true, tools: false },
  { id: 'z-ai/glm-4.6-flash', free: true, tools: false },
  { id: 'qwen/qwen3-coder', free: true, tools: false }
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function sameSite(request) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== url.origin) return false;
    } catch (_) { return false; }
  }
  return request.headers.get('Sec-Fetch-Site') !== 'cross-site';
}

async function vaultFetch(path, request) {
  const target = new URL(path, VAULT_ORIGIN);
  const headers = new Headers(request.headers);
  headers.set('Origin', VAULT_ORIGIN);
  headers.delete('Host');
  const init = { method: request.method, headers, redirect: 'manual' };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = request.body;
  return fetch(new Request(target.toString(), init));
}

async function isSignedIn(request) {
  try {
    const response = await vaultFetch('/api/auth/status', new Request(request.url, {
      method: 'GET',
      headers: { Cookie: request.headers.get('Cookie') || '', Origin: VAULT_ORIGIN }
    }));
    const result = await response.json();
    return result.authenticated === true;
  } catch (_) { return false; }
}

async function aiApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.slice('/api/ai'.length) || '/status';
  const key = env.NOOR_AI_KEYS ? await env.NOOR_AI_KEYS.get('openrouter_key') : '';

  if (path === '/status' && request.method === 'GET') {
    return json({ ok: true, keyConfigured: !!key, models: FREE_MODELS });
  }
  if (path === '/models' && request.method === 'GET') {
    return json({ ok: true, models: FREE_MODELS });
  }
  if (!sameSite(request)) return json({ ok: false, error: 'طلب غير مسموح' }, 403);

  if (path === '/key' && request.method === 'POST') {
    if (!(await isSignedIn(request))) return json({ ok: false, error: 'سجّل الدخول أولاً' }, 401);
    if (!env.NOOR_AI_KEYS) return json({ ok: false, error: 'تخزين مفتاح الذكاء غير مهيأ' }, 503);
    const body = await request.json().catch(() => ({}));
    const candidate = String(body.key || '').trim();
    if (!candidate) return json({ ok: false, error: 'مفتاح فارغ' }, 400);
    await env.NOOR_AI_KEYS.put('openrouter_key', candidate);
    return json({ ok: true, stored: true });
  }

  if (path === '/chat' && request.method === 'POST') {
    if (!(await isSignedIn(request))) return json({ ok: false, error: 'سجّل الدخول أولاً' }, 401);
    if (!key) return json({ ok: false, error: 'لم يُضبط مفتاح الخدمة على الخادم' }, 402);
    const body = await request.json().catch(() => ({}));
    const model = String(body.model || FREE_MODELS[0].id);
    const paidApproved = body.paidApproved === true;
    const free = FREE_MODELS.some(item => item.id === model) || /:free$/.test(model);
    if (!free && !paidApproved) return json({ ok: false, error: 'نموذج مدفوع يتطلب موافقة صريحة' }, 403);

    const messages = Array.isArray(body.messages) ? body.messages.slice(-40) : [];
    if (!messages.length || messages.some(item => !item || typeof item !== 'object' ||
        !['system','user','assistant','tool'].includes(item.role))) {
      return json({ ok: false, error: 'بنية رسائل المحادثة غير صالحة' }, 400);
    }
    const requestBody = { model, messages, max_tokens: 2400 };
    if (Array.isArray(body.tools) && body.tools.length) {
      if (!FREE_MODELS.some(item => item.id === model && item.tools) && !paidApproved) {
        return json({ ok: false, error: 'النموذج المجاني المحدد لا يدعم أدوات النظام؛ اختر نموذجاً يدعم استدعاء الأدوات.' }, 400);
      }
      requestBody.tools = body.tools.slice(0, 24);
      requestBody.tool_choice = 'auto';
    }
    const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'HTTP-Referer': url.origin,
        'X-Title': 'Ribat System'
      },
      body: JSON.stringify(requestBody)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || !data.choices || !data.choices[0] || !data.choices[0].message) {
      return json({ ok: false, error: (data.error && data.error.message) || 'فشل النموذج' }, 502);
    }
    const message = data.choices[0].message;
    return json({
      ok: true,
      content: typeof message.content === 'string' ? message.content : '',
      tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
      finish_reason: data.choices[0].finish_reason || null,
      model: data.model || model,
      usage: data.usage || null
    });
  }
  return json({ ok: false, error: 'مسار غير معروف' }, 404);
}

async function staticAsset(request) {
  const incoming = new URL(request.url);
  const path = incoming.pathname === '/' ? '/index.html' : incoming.pathname;
  if (/(^|\/)\.{1,2}(\/|$)|%2e/i.test(path)) {
    return new Response('Bad Request', { status: 400 });
  }
  const target = new URL(STATIC_BASE + path + incoming.search, STATIC_ORIGIN);
  const headers = new Headers();
  headers.set('Accept', '*/*');
  headers.set('Cache-Control', 'no-cache');
  const upstream = await fetch(new Request(target.toString(), {
    method: request.method,
    headers,
    redirect: 'follow'
  }));
  const responseHeaders = new Headers(upstream.headers);
  const contentTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon'
  };
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase();
  if (contentTypes[extension]) responseHeaders.set('Content-Type', contentTypes[extension]);

  /* raw.githubusercontent.com deliberately returns a sandboxing CSP
     (default-src 'none'; style-src 'unsafe-inline'; sandbox). That policy
     is appropriate for displaying source files on GitHub, not for serving
     this application: it blocks the linked CSS, JavaScript, fonts and forms.
     Never forward that upstream policy to the app. Replace it with a policy
     that matches this same-origin app and its existing inline handlers. */
  for (const name of [
    'Content-Security-Policy',
    'Content-Security-Policy-Report-Only',
    'X-Content-Security-Policy',
    'X-WebKit-CSP'
  ]) {
    responseHeaders.delete(name);
  }
  responseHeaders.set(
    'Content-Security-Policy',
    "default-src 'self' https: data: blob:; " +
    "base-uri 'self'; object-src 'none'; frame-ancestors 'self'; " +
    "form-action 'self' https:; " +
    "script-src 'self' 'unsafe-inline'; " +
    "style-src 'self' 'unsafe-inline'; " +
    "font-src 'self' data: https:; " +
    "img-src 'self' data: blob: https:; " +
    "connect-src 'self' https: wss:; " +
    "media-src 'self' blob: https:; worker-src 'self' blob:"
  );

  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  responseHeaders.set('X-Ribat-Edge', 'Cloudflare Worker');
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (!sameSite(request)) return json({ ok: false, error: 'طلب غير مسموح' }, 403);
      if (url.pathname === '/api/ai' || url.pathname.startsWith('/api/ai/')) {
        return aiApi(request, env);
      }
      return vaultFetch(url.pathname + url.search, request);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    return staticAsset(request);
  }
};
