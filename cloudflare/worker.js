const STATIC_ORIGIN = 'https://ahmad-full-stuck.github.io';
const STATIC_BASE = '/the_perfect-ali-system';
const VAULT_ORIGIN = 'https://noor-secure.eva-store.workers.dev';

const FREE_MODELS = [
  { id: 'deepseek/deepseek-chat-v3-1-turbo', free: true },
  { id: 'deepseek/deepseek-r1', free: true },
  { id: 'moonshotai/kimi-k2.6', free: true },
  { id: 'nvidia/nemotron-3-super-120b-a12b:free', free: true },
  { id: 'z-ai/glm-4.6-flash', free: true },
  { id: 'qwen/qwen3-coder', free: true }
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

    const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        'HTTP-Referer': url.origin,
        'X-Title': 'Ribat System'
      },
      body: JSON.stringify({
        model,
        messages: Array.isArray(body.messages) ? body.messages : [],
        max_tokens: 1200
      })
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || !data.choices || !data.choices[0]) {
      return json({ ok: false, error: (data.error && data.error.message) || 'فشل النموذج' }, 502);
    }
    return json({
      ok: true,
      content: data.choices[0].message && data.choices[0].message.content,
      model: data.model || model,
      usage: data.usage || null
    });
  }
  return json({ ok: false, error: 'مسار غير معروف' }, 404);
}

async function staticAsset(request) {
  const incoming = new URL(request.url);
  const target = new URL(STATIC_BASE + (incoming.pathname === '/' ? '/' : incoming.pathname) + incoming.search, STATIC_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete('Cookie');
  headers.delete('Authorization');
  headers.set('Cache-Control', 'no-cache');
  const upstream = await fetch(new Request(target.toString(), {
    method: request.method,
    headers,
    redirect: 'follow'
  }));
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set('Cache-Control', 'no-store');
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
