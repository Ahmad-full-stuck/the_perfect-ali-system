/* ==========================================================================
   functions/api/ai/[[path]].js — خادم نظام رِباط للذكاء الاصطناعي (Cloudflare Pages)
   --------------------------------------------------------------------------
   - المفتاح يعيش على الخادم فقط: متغير بيئة OPENROUTER_API_KEY أو ربط KV.
     لا يُسجَّل ولا يُعاد إلى المتصفح أبداً.
   - على GitHub Pages (بدون خادم) تعود404 ويعمل النظام كاملاً بلا ذكاء.
   ========================================================================== */

var FREE_REGISTRY = [
  { id: 'deepseek/deepseek-chat-v3-1-turbo', free: true },
  { id: 'deepseek/deepseek-r1', free: true },
  { id: 'moonshotai/kimi-k2.6', free: true },
  { id: 'nvidia/nemotron-3-super-120b-a12b:free', free: true },
  { id: 'z-ai/glm-4.6-flash', free: true },
  { id: 'qwen/qwen3-coder', free: true }
];

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function getKey(env) {
  if (env.NOOR_KV) {
    try {
      var stored = await env.NOOR_KV.get('openrouter_key');
      if (stored) return stored;
    } catch (e) { /* تجاهل وانتقل إلى متغير البيئة */ }
  }
  return env.OPENROUTER_API_KEY || '';
}

export async function onRequest(context) {
  var request = context.request;
  var env = context.env;
  var url = new URL(request.url);
  var path = url.pathname.replace(/^\/api\/ai/, '') || '/status';

  var origin = request.headers.get('Origin') || '*';
  var cors = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  try {
    if (path === '/status' && request.method === 'GET') {
      var key = await getKey(env);
      return json({ ok: true, keyConfigured: !!key, models: FREE_REGISTRY }, 200);
    }

    if (path === '/models' && request.method === 'GET') {
      return json({ ok: true, models: FREE_REGISTRY }, 200);
    }

    if (path === '/key' && request.method === 'POST') {
      var body = await request.json();
      var candidate = String((body && body.key) || '').trim();
      if (!candidate) return json({ ok: false, error: 'مفتاح فارغ' }, 400);
      if (env.NOOR_KV) {
        await env.NOOR_KV.put('openrouter_key', candidate);
        return json({ ok: true, stored: true }, 200);
      }
      /* بلا KV: لا نخزّن في المتصفح إطلاقاً — نطلب ضبطه كمتغير بيئة */
      return json({
        ok: true, stored: false,
        hint: 'ضع المفتاح كمتغير بيئة OPENROUTER_API_KEY في إعدادات الخادم — لم يُخزَّن في المتصفح.'
      }, 200);
    }

    if (path === '/chat' && request.method === 'POST') {
      var chatBody = await request.json();
      var apiKey = await getKey(env);
      if (!apiKey) return json({ ok: false, error: 'لم يُضبط مفتاح الخدمة على الخادم' }, 402);
      var model = String(chatBody.model || FREE_REGISTRY[0].id);
      var paidOk = chatBody.paidApproved === true;
      var isFree = FREE_REGISTRY.some(function (m) { return m.id === model; }) || /:free$/.test(model);
      if (!isFree && !paidOk) return json({ ok: false, error: 'نموذج مدفوع يتطلب موافقة صريحة' }, 403);

      var upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
          'HTTP-Referer': url.origin,
          'X-Title': 'Ribat System'
        },
        body: JSON.stringify({
          model: model,
          messages: Array.isArray(chatBody.messages) ? chatBody.messages : [],
          max_tokens: 1200
        })
      });
      var data = await upstream.json();
      if (!upstream.ok || !data.choices || !data.choices[0]) {
        return json({ ok: false, error: (data.error && data.error.message) || 'فشل النموذج' }, 502);
      }
      return json({
        ok: true,
        content: data.choices[0].message && data.choices[0].message.content,
        model: data.model || model,
        usage: data.usage || null
      }, 200);
    }

    return json({ ok: false, error: 'مسار غير معروف' }, 404);
  } catch (e) {
    return json({ ok: false, error: 'خطأ داخلي في الخادم' }, 500);
  }
}
