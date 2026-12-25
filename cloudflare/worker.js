/* Serve one verified immutable source revision. Pinning avoids stale/mixed branch
   responses while GitHub's raw-content edge caches propagate updates. */
const STATIC_ORIGIN = 'https://raw.githubusercontent.com';
const STATIC_BASE = '/Ahmad-full-stuck/the_perfect-ali-system/813aeaaeb120b655cb62e03375c7a42e2fe77c7b';
const VAULT_ORIGIN = 'https://noor-secure.eva-store.workers.dev';
const CLOUDFLARE_AI_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
const AI_NEURON_DAILY_CAP = 8500; // keep a safety margin below Cloudflare's 10,000 free daily neurons
const AI_RATE_LIMIT_PER_MINUTE = 24;
const aiRateFallback = new Map();

const FREE_MODELS = [
  { id: CLOUDFLARE_AI_MODEL, free: true, tools: true },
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

async function allowAIChatRequest(request, env) {
  const ip = String(request.headers.get('CF-Connecting-IP') || 'unknown').slice(0, 80);
  if (env.AI_CHAT_LIMITER && typeof env.AI_CHAT_LIMITER.limit === 'function') {
    try {
      const result = await env.AI_CHAT_LIMITER.limit({ key: ip });
      return !!result.success;
    } catch (_) {
      // Fail to the local per-isolate limiter if the optional binding is unavailable.
    }
  }
  const now = Date.now();
  let item = aiRateFallback.get(ip);
  if (!item || now - item.startedAt >= 60000) item = { startedAt: now, count: 0 };
  if (item.count >= AI_RATE_LIMIT_PER_MINUTE) return false;
  item.count += 1;
  aiRateFallback.set(ip, item);
  if (aiRateFallback.size > 5000) {
    for (const [key, value] of aiRateFallback) {
      if (now - value.startedAt >= 60000) aiRateFallback.delete(key);
    }
  }
  return true;
}

async function dailyNeuronUsage(env) {
  if (!env.NOOR_AI_KEYS) return { key: null, used: 0 };
  const day = new Date().toISOString().slice(0, 10);
  const key = 'workers_ai_neurons:' + day;
  const used = Number(await env.NOOR_AI_KEYS.get(key) || 0);
  return { key, used: Number.isFinite(used) && used > 0 ? used : 0 };
}

async function recordNeuronUsage(env, usageInfo, data) {
  if (!env.NOOR_AI_KEYS || !usageInfo || !usageInfo.key) return;
  const neurons = Number(data && data.usage && data.usage.neurons || 0);
  if (!Number.isFinite(neurons) || neurons <= 0) return;
  await env.NOOR_AI_KEYS.put(usageInfo.key, String(usageInfo.used + neurons), { expirationTtl: 172800 });
}

async function aiApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.slice('/api/ai'.length) || '/status';
  const key = env.NOOR_AI_KEYS ? await env.NOOR_AI_KEYS.get('openrouter_key') : '';

  if (path === '/status' && request.method === 'GET') {
    return json({
      ok: true,
      keyConfigured: !!key,
      workersAIAvailable: !!env.AI,
      provider: env.AI ? 'Cloudflare Workers AI' : (key ? 'OpenRouter' : 'unconfigured'),
      defaultModel: CLOUDFLARE_AI_MODEL,
      models: FREE_MODELS
    });
  }
  if (path === '/models' && request.method === 'GET') {
    return json({ ok: true, models: FREE_MODELS });
  }
  if (!sameSite(request)) return json({ ok: false, error: 'طلب غير مسموح' }, 403);

  if (path === '/key' && request.method === 'POST') {
    if (!(await isSignedIn(request))) return json({ ok: false, error: 'تسجيل الدخول مطلوب لتغيير مفتاح المزود الخارجي' }, 401);
    if (!env.NOOR_AI_KEYS) return json({ ok: false, error: 'تخزين مفتاح الذكاء غير مهيأ' }, 503);
    const body = await request.json().catch(() => ({}));
    const candidate = String(body.key || '').trim();
    if (!candidate) return json({ ok: false, error: 'مفتاح فارغ' }, 400);
    await env.NOOR_AI_KEYS.put('openrouter_key', candidate);
    return json({ ok: true, stored: true });
  }

  if (path === '/chat' && request.method === 'POST') {
    if (Number(request.headers.get('Content-Length') || 0) > 96000) {
      return json({ ok: false, error: 'حجم الطلب أكبر من الحد المسموح' }, 413);
    }
    if (!(await allowAIChatRequest(request, env))) {
      return json({ ok: false, error: 'وصلت إلى حد المحادثات المؤقت. انتظر دقيقة ثم أعد المحاولة.' }, 429);
    }
    if (!env.AI && !key) {
      return json({ ok: false, error: 'خدمة الذكاء غير مهيأة بعد على هذا العامل.' }, 503);
    }

    const body = await request.json().catch(() => ({}));
    const model = String(body.model || CLOUDFLARE_AI_MODEL);
    const paidApproved = body.paidApproved === true;
    const free = FREE_MODELS.some(item => item.id === model) || /:free$/.test(model);
    if (!free && !paidApproved) return json({ ok: false, error: 'نموذج مدفوع يتطلب موافقة صريحة' }, 403);

    const messages = Array.isArray(body.messages) ? body.messages.slice(-40) : [];
    if (!messages.length || messages.some(item => !item || typeof item !== 'object' ||
        !['system','user','assistant','tool'].includes(item.role))) {
      return json({ ok: false, error: 'بنية رسائل المحادثة غير صالحة' }, 400);
    }
    const messageSize = JSON.stringify(messages).length;
    if (messageSize > 72000 || messages.some(item => typeof item.content === 'string' && item.content.length > 24000)) {
      return json({ ok: false, error: 'المحادثة أطول من الحد المسموح للطلب الواحد' }, 413);
    }

    const useWorkersAI = !!env.AI && (!key || model === CLOUDFLARE_AI_MODEL);
    if (useWorkersAI) {
      const usageInfo = await dailyNeuronUsage(env);
      if (usageInfo.used >= AI_NEURON_DAILY_CAP) {
        return json({
          ok: false,
          error: 'اكتمل سقف الاستخدام المجاني اليومي للنموذج. أعد المحاولة بعد إعادة ضبط الحصة اليومية.'
        }, 429);
      }
      const requestBody = {
        messages,
        max_tokens: Math.max(128, Math.min(1200, Number(body.max_tokens) || 900)),
        temperature: 0.25
      };
      if (Array.isArray(body.tools) && body.tools.length) {
        requestBody.tools = body.tools.slice(0, 24);
        requestBody.tool_choice = body.tool_choice || 'auto';
      }
      try {
        const data = await env.AI.run(CLOUDFLARE_AI_MODEL, requestBody);
        const choice = data && data.choices && data.choices[0];
        const message = choice && choice.message ? choice.message : {};
        let calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
        if (!calls.length && Array.isArray(data && data.tool_calls)) {
          calls = data.tool_calls.map((call, index) => ({
            id: 'cf-tool-' + index + '-' + Date.now(),
            type: 'function',
            function: {
              name: String(call.name || ''),
              arguments: JSON.stringify(call.arguments || {})
            }
          }));
        }
        const content = typeof message.content === 'string' ? message.content :
          (typeof (data && data.response) === 'string' ? data.response : '');
        if (!content && !calls.length) {
          return json({ ok: false, error: 'أعاد نموذج Cloudflare استجابة فارغة' }, 502);
        }
        await recordNeuronUsage(env, usageInfo, data);
        return json({
          ok: true,
          content,
          tool_calls: calls,
          finish_reason: choice && choice.finish_reason || null,
          model: CLOUDFLARE_AI_MODEL,
          provider: 'Cloudflare Workers AI',
          usage: data && data.usage || null
        });
      } catch (error) {
        const detail = String(error && error.message || error);
        return json({ ok: false, error: 'تعذر تشغيل نموذج Cloudflare AI: ' + detail }, 502);
      }
    }

    if (!key) return json({ ok: false, error: 'لم يُضبط مفتاح أي مزود ذكاء' }, 503);
    const requestBody = { model, messages, max_tokens: 2400 };
    if (Array.isArray(body.tools) && body.tools.length) {
      if (!FREE_MODELS.some(item => item.id === model && item.tools) && !paidApproved) {
        return json({ ok: false, error: 'النموذج المحدد لا يدعم أدوات النظام؛ اختر نموذجاً يدعم استدعاء الأدوات.' }, 400);
      }
      requestBody.tools = body.tools.slice(0, 24);
      requestBody.tool_choice = body.tool_choice || 'auto';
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
      provider: 'OpenRouter',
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
