/* ==========================================================================
   js/ai.js — نظام المساعدين الشخصيين لنظام رِباط (نواة العمل)
   --------------------------------------------------------------------------
   مبادئ ثابتة (لا تُخترَق بتعديل أي موجّه):
   1) لا كتابة في قاعدة البيانات قبل موافقة صريحة (بوابة الموافقة).
   2) المفتاح يُدخله المستخدم في الإعدادات ويُرسل إلى الخادم فقط — لا يُخزَّن
      في المتصفح ولا في المفاتيح المحلية ولا في GitHub ولا في السجلات.
   3) لا نموذج مدفوع دون موافقة صريحة؛ السجل المجاني فقط افتراضياً.
   4) لا اختراع في الأحاديث أو الآيات أو أقوال السلف — لكل نص مصدر موثّق.
   5) حافظ لا يحذف الأصول أبداً؛ التلخيص إضافة لا استبدال.
   6) مُمَحِص مراجع جوهري (ليس تدقيق إملاء) بمعايير قابلة للتعديل.
   7) النظام يعمل كاملاً بدون ذكاء اصطناعي أو مفتاح.
   ========================================================================== */
(function (global) {
  'use strict';

  /* خريطة المكوّنات العشرين (مخطط معماري) — مواقعها في هذا الملف وجواره:
     1 واجهة المحادثة · 2 مُحوِّل النص إلى أحداث · 3 منسّق المخرجات ·
     4 مُفسِّر النية · 5 مُنسّق المساعدين (الدليل) · 6 مُفوَّض المهام ·
     7 مدير الأولويات · 8 مُنسّق الأدوار · 9 مُنسّق الذكريات (ذاكرة) ·
     10 فهرس المعرفة · 11 قارئ البيانات · 12 مُنسّق الملفات (بيان) ·
     13 مُنسّق الأتمتة · 14 مُنسّق المراجعة (مُمَحِص) · 15 مدير القوالب ·
     16 مُنسّق السياق · 17 مُنسّق الملفات الشخصية · 18 مُنسّق الإحصاءات ·
     19 مدير التكلفة · 20 واجهة الإعدادات.
     التوزيع:1–8 و14 و18→ ai-ui.js (واجهة) · 5 و6 و7 و9–11 و13 و15–17 و19→
     ai.js (نواة) · 12 و20→ ai-ui.js + إعدادات · المزود الخادمي→
     functions/api/ai/[[path]].js · التخزين→ localStorage عبر الذاكرة
     المركزية والسجلات. */

  var K = {
    config: 'noor.ai.config.v1',
    memory: 'noor.ai.memory.v1',
    activity: 'noor.ai.activity.v1',
    advice: 'noor.ai.advice.v1',
    narrations: 'noor.ai.narrations.v1'
  };

  function lsGet(key, fallback) {
    try { var raw = global.localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch (e) { return fallback; }
  }
  function lsSet(key, value) {
    try { global.localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  /* ---------------- سجل النماذج (مجاني مُعتمد قبل الاستخدام) ---------------- */
  var MODEL_REGISTRY = [
    { id: 'deepseek/deepseek-chat-v3-1-turbo', label: 'DeepSeek V3.1 Turbo', free: true, verified: false },
    { id: 'deepseek/deepseek-r1', label: 'DeepSeek R1', free: true, verified: false },
    { id: 'moonshotai/kimi-k2.6', label: 'Kimi K2.6', free: true, verified: false },
    { id: 'nvidia/nemotron-3-super-120b-a12b:free', label: 'NVIDIA Nemotron 3 Super', free: true, verified: false },
    { id: 'z-ai/glm-4.6-flash', label: 'GLM 4.6 Flash', free: true, verified: false },
    { id: 'qwen/qwen3-coder', label: 'Qwen3 Coder', free: true, verified: false },
    { id: 'openai/gpt-5-nano', label: 'GPT-5 Nano (مدفوع)', free: false, verified: false }
  ];

  /* ---------------- المساعدون (11 مساعداً + الدليل) ---------------- */
  var STAGES = ['مُراغمة', 'مُجاهدة ومُكابدة', 'مُصابرة', 'مُقارعة']; /* الأسماء معتمدة — لا تُغيَّر */

  /* أدوات القراءة المتاحة تُضبط لكل مسار (قراءة فقط — الكتابة ببوابة الموافقة) */
  var TOOLS = ['المهام واليوميات', 'الأهداف والمشاريع', 'المكتبة والتجارب', 'الإحصائيات والمراجعات'];
  var DELEGATE_POLICIES = { manual: 'عند الطلب فقط', auto: 'يستعين بالمساعد المناسب تلقائياً', never: 'لا يستعين بمساعد آخر' };

  function baseRules(name, tools, delegatePolicy) {
    var t = (tools && tools.length ? tools : TOOLS).join('، ');
    return 'أنت «' + name + '» مساعد شخصي داخل نظام رِباط. تكلّم بالعربية الفصحى الواضحة. ' +
      'مصادر قراءتك المتاحة: ' + t + ' (قراءة فقط). ' +
      'سياسة الاستعانة بمساعدين آخرين: ' + (delegatePolicy || DELEGATE_POLICIES.manual) + '. ' +
      'لا تخترع أحاديث أو آيات أو أقوالاً؛ إن نقلت فاذكر المصدر الموثّق، وإلا قل ' +
      '«لا أملك مصدراً موثقاً لهذا النص». لا تكتب في بيانات المستخدم إطلاقاً — ' +
      'أي تغيير يمرّ بطلب يعرض على المستخدم للموافقة. إن لم تملك معلومات كافية فقل ذلك بصراحة.';
  }

  var AGENTS = {
    daleel: { id: 'daleel', name: 'الدليل', role: 'موجّه داخلي يحدد المساعد الأنسب لكل طلب و يستعين بالمتخصص عند الحاجة (ليس ضرورياً ظاهراً للمستخدم)', temp: 0.2,
      keywords: [] },
    amin: { id: 'amin', name: 'أمين', role: 'المساعد الأقرب للمستخدم: يفهم سياقه وتاريخه وذكرياته واحتياجاته، ويساعده في التفكير والأسئلة والحياة الشخصية واسترجاع المعلومات المسجلة سابقاً',
      keywords: ['أنا', 'شخصي', 'يومي', 'تفاصيل', 'نسّق', 'خطوة أولى', 'مشاعري', 'حياتي'] },
    sadeed: { id: 'sadeed', name: 'سديد', role: 'المعرفة العامة والبحث والتفسير والتحليل والمقارنة والإجابة عن الأسئلة المختلفة، بسداد واستقامة في الرأي',
      keywords: ['اشرح', 'بسط', 'رتّب', 'خطة أولية', 'صياغة', 'عام', 'وضّح'] },
    mubin: { id: 'mubin', name: 'مُبين', role: 'الكتابة والتدوين واليوميات والمشاعر والقرارات وصياغة الأفكار — يساعد على التعبير بوضوح وتنظيم ما يُكتب دون تحريف المقصود',
      keywords: ['اكتب', 'حرّر', 'تحرير', 'صياغة', 'نص', 'مقال', 'رسالة', 'تدوينة', 'عنوان'] },
    azm: { id: 'azm', name: 'عَزم', role: 'تحويل الخطط الطويلة والأفكار إلى بنية منظمة تشمل القيم والأهداف والمشاريع والمهام والمهام الفرعية والعلاقات والمدد؛ يكشف الغموض والتكرار والتعارض ويعرض الهيكل المقترح للمراجعة قبل إدخاله إلى النظام',
      keywords: ['خطة', 'هدف', 'خطوات', 'مراحل', 'تنظيم', 'جدول', 'وزّع', 'أعدّ الخطة'] },
    baseer: { id: 'baseer', name: 'بصير', role: 'تحليل الإنجاز والعقبات والمشاعر والقرارات والأهداف والفجوة بين التخطيط والتنفيذ؛ يستند إلى السجلات والأدلة، ويميّز بوضوح بين الحقائق والاستنتاجات والاحتمالات',
      keywords: ['حلّل', 'تحليل', 'أرقام', 'مؤشرات', 'إحصاء', 'مقارنة', 'أنماط', 'اتجاه'] },
    nasih: { id: 'nasih', name: 'ناصح', role: 'التحليل اليومي والإحصائي: يعرض حالة نوعية (إنجاز وتقصير وعادات وعقبات) ونصيحة عملية بمأثور موثق؛ الأرقام تُحسب برمجياً وتحليل اليوميات والمشاعر والقرارات بالمراجعة الذكية، ويظهر في لوحة المعلومات والإحصائيات',
      keywords: ['نصيحة', 'نصيحت', 'أرشدني', 'ماذا أفعل', 'استشارتي', 'نصّحني', 'إحصاءاتي'] },
    rasekh: { id: 'rasekh', name: 'راسخ', role: 'الكتب والفيديوهات والدورات والمصادر التعليمية: التلخيص واستخراج الفوائد وتنظيم المعرفة وربطها بالأهداف والمشاريع والتجارب السابقة',
      keywords: ['مصدر', 'مرجع', 'اقتباس', 'أثر', 'سلف', 'حديث', 'آية', 'كتاب', 'وثّق'] },
    bayan: { id: 'bayan', name: 'بيان', role: 'قراءة الملفات والمستندات والجداول والصور ولقطات الشاشة والمحتوى المرئي والصوتي، واستخراج المعلومات منها وتنظيمها وعرض نتائجها',
      keywords: ['ملف', 'صورة', 'مرفق', 'وسائط', 'صوت', 'فيديو', 'تصنيف ملف'] },
    mupayyan: { id: 'mupayyan', name: 'مُتقن', role: 'صيانة النظام وتطويره: مراجعة الكود والواجهات والوظائف، واكتشاف الأخطاء والتعارضات ومشاكل الأداء وتجربة الاستخدام، واقتراح الإصلاحات — لا يغيّر ملفات النظام أو ينشر تعديلات دون موافقة صريحة',
      keywords: ['كود', 'برمج', 'دالة', 'جافاسكربت', 'css', 'خطأ برمجي', 'أصلح الكود', 'واجهة'] },
    hafiz: { id: 'hafiz', name: 'حافظ', role: 'تنظيم المحادثات والمعلومات والملخصات زمنياً وموضوعياً وتخصصياً، واكتشاف التكرار وربط الملخصات بمصادرها الأصلية وتسهيل استرجاع القديم — لا يحذف السجلات الأصلية أبداً',
      keywords: ['تذكّر', 'ذاكرة', 'احفظ', 'سابقاً', 'ما قلت', 'استرجع', 'تلخيص'] },
    mummahhis: { id: 'mummahhis', name: 'مُمَحِص', role: 'مراجعة إجابات المساعدين الآخرين قبل عرضها أو عند طلب المستخدم: فهم الطلب، اكتمال الإجابة، دقة المعلومات، التناقضات، الادعاءات غير المدعومة، المصادر، اللغة والنبرة، والالتزام باختصاص المساعد — يعرض معايير الفحص والنتيجة والملاحظات والتعديلات المهمة فقط',
      keywords: ['راجع', 'دقّق', 'تحقّق', 'صحّح', 'مراجعة'] }
  };

  /* ---------------- الإعدادات (بلا مفتاح في المتصفح أبداً) ---------------- */
  var DEFAULT_CONFIG = {
    serverUrl: '',            /* فارغ = المسار النسبي /api/ai */
    model: MODEL_REGISTRY[0].id,
    paidApproved: false,      /* موافقة صريحة على النماذج المدفوعة */
    agents: {},               /* تعديل الموجّهات: {id:{prompt, temp, model?}} */
    reviewer: {
      criteria: [
        { id: 'c1', text: 'فهم الطلب', on: true, w: 3 },
        { id: 'c2', text: 'اكتمال الإجابة', on: true, w: 3 },
        { id: 'c3', text: 'دقة المعلومات', on: true, w: 3 },
        { id: 'c4', text: 'خلو النص من التناقضات', on: true, w: 2 },
        { id: 'c5', text: 'الادعاءات غير المدعومة', on: true, w: 3 },
        { id: 'c6', text: 'ذكر المصادر عند النقل', on: true, w: 2 },
        { id: 'c7', text: 'سلامة اللغة والنبرة', on: true, w: 1 },
        { id: 'c8', text: 'الالتزام باختصاص المساعد', on: true, w: 2 },
        { id: 'c9', text: 'عدم اختراع نصوص شرعية أو تاريخية', on: true, w: 3 }
      ],
      scope: 'all',           /* all | agent | task | manual */
      maxRounds: 2
    },
    delegationMaxDepth: 2
  };

  function cfg() {
    var saved = lsGet(K.config, null);
    if (!saved) return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    /* دمج آمن مع الافتراضي */
    var out = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    Object.keys(saved).forEach(function (k) {
      if (k === 'reviewer' && saved.reviewer) Object.assign(out.reviewer, saved.reviewer);
      else if (k === 'agents' && saved.agents) Object.assign(out.agents, saved.agents);
      else out[k] = saved[k];
    });
    return out;
  }
  function saveCfg(patch) {
    var c = cfg();
    Object.keys(patch || {}).forEach(function (k) {
      if (k === 'reviewer') Object.assign(c.reviewer, patch.reviewer);
      else if (k === 'agents') Object.assign(c.agents, patch.agents);
      else c[k] = patch[k];
    });
    lsSet(K.config, c);
    return c;
  }

  /* ---------------- الذاكرة المركزية ---------------- */
  function mem() {
    return lsGet(K.memory, { conversations: {}, summaries: [], shared: [], specialized: {} });
  }
  function saveMem(m) { lsSet(K.memory, m); }

  function pushMessage(agentId, role, content, meta) {
    var m = mem();
    if (!m.conversations[agentId]) m.conversations[agentId] = [];
    var msg = {
      id: 'm' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      role: role, content: content, t: Date.now(), summarized: false
    };
    if (meta) Object.assign(msg, meta);
    m.conversations[agentId].push(msg); /* الأصل يبقى ولا يُحذف */
    saveMem(m);
    return msg;
  }

  function getMessages(agentId) { return mem().conversations[agentId] || []; }

  /* التلخيص: يضيف ملخصاً ولا يحذف الأصول أبداً */
  function summarize(agentId, uptoId) {
    var m = mem();
    var list = m.conversations[agentId] || [];
    var upto = list.length - 1;
    if (uptoId) {
      upto = list.findIndex(function (x) { return x.id === uptoId; });
      if (upto < 0) upto = list.length - 1;
    }
    var originals = list.slice(0, upto + 1);
    if (!originals.length) return { ok: false, reason: 'لا رسائل' };
    var before = list.length;
    var text = originals.map(function (x) {
      return (x.role === 'user' ? 'المستخدم: ' : 'المساعد: ') + String(x.content).slice(0, 160);
    }).join(' | ').slice(0, 900);
    m.summaries.push({
      id: 's' + Date.now(), agentId: agentId, t: Date.now(),
      range: { from: originals[0].t, to: originals[originals.length - 1].t },
      derivedFrom: originals.map(function (x) { return x.id; }),
      text: text
    });
    originals.forEach(function (x) { x.summarized = true; }); /* العلامة فقط */
    saveMem(m);
    return { ok: true, originalsKept: (mem().conversations[agentId] || []).length === before };
  }

  /* مشاركة بمؤشرات — النص الأصلي يبقى عند مالكه */
  function shareToMemory(msgId, title, tags) {
    var m = mem();
    var found = null, owner = null;
    Object.keys(m.conversations).forEach(function (aid) {
      var hit = m.conversations[aid].find(function (x) { return x.id === msgId; });
      if (hit) { found = hit; owner = aid; }
    });
    if (!found) return { ok: false, reason: 'الرسالة غير موجودة' };
    m.shared.push({ msgId: msgId, owner: owner, title: title || found.content.slice(0, 40),
      tags: tags || [], t: Date.now() });
    saveMem(m);
    return { ok: true };
  }

  /* معرفة متخصّصة: استخراج موضوعي يُضاف ولا يحلّ محل الأصل */
  function specialize(topic, text, source) {
    if (!topic || !text) return { ok: false, reason: 'موضوع ونص إلزاميان' };
    var m = mem();
    if (!m.specialized[topic]) m.specialized[topic] = [];
    m.specialized[topic].push({ text: text, source: source || 'user', t: Date.now() });
    saveMem(m);
    return { ok: true, count: m.specialized[topic].length };
  }
  function getSpecialized(topic) {
    var m = mem();
    return topic ? (m.specialized[topic] || []) : m.specialized;
  }

  function memoryContext(agentId) {
    var m = mem();
    var parts = [];
    (m.summaries.filter(function (s) { return s.agentId === agentId; }).slice(-3)).forEach(function (s) {
      parts.push('ملخص سابق: ' + s.text);
    });
    m.shared.slice(-5).forEach(function (s) {
      parts.push('معلومة مشتركة (' + s.title + ')');
    });
    return parts.join('\n');
  }

  /* ---------------- سجل النشاط (عمليات وطلبات — بلا سلاسل تفكير) ---------------- */
  function logActivity(entry) {
    var a = lsGet(K.activity, []);
    a.push(Object.assign({ t: Date.now(), id: 'a' + Date.now() + Math.random().toString(36).slice(2, 5) }, entry));
    if (a.length > 300) a = a.slice(-300);
    lsSet(K.activity, a);
    return a[a.length - 1];
  }
  function getActivity() { return lsGet(K.activity, []); }

  /* ---------------- بوابة الموافقة قبل أي تغيير في البيانات ---------------- */
  var PERMISSIONS = {
    addTask: 1, updateTask: 1, addGoal: 1, updateGoal: 1, addValue: 1, updateValue: 1,
    addProject: 1, addExperience: 1, addJournal: 1, addHabit: 1, addLibrary: 1
  };
  var pending = lsGet('noor.ai.proposals.v1', []);
  function savePending() { lsSet('noor.ai.proposals.v1', pending); }

  function requestChange(req) {
    if (!req || !PERMISSIONS[req.permission]) {
      logActivity({ agent: req && req.agent, action: 'طلب مرفوض مسبقاً', status: 'blocked',
        detail: 'صلاحية غير مسموحة: ' + (req && req.permission) });
      return { ok: false, reason: 'صلاحية غير مسموحة' };
    }
    var proposal = {
      id: 'p' + Date.now() + Math.random().toString(36).slice(2, 5),
      agent: req.agent || 'daleel',
      permission: req.permission,
      args: req.args || [],
      label: req.label || 'تغيير في البيانات',
      current: req.current || null,
      proposed: req.proposed || null,
      reason: req.reason || '',
      status: 'pending',
      t: Date.now()
    };
    pending.push(proposal); savePending();
    logActivity({ agent: proposal.agent, action: 'طلب موافقة: ' + proposal.label, status: 'pending',
      proposalId: proposal.id });
    return { ok: true, proposal: proposal };
  }
  function getProposals(status) {
    return pending.filter(function (p) { return !status || p.status === status; });
  }
  function decideProposal(id, decision, editedLabel) {
    var p = pending.find(function (x) { return x.id === id; });
    if (!p) return { ok: false, reason: 'غير موجود' };
    if (p.status !== 'pending') return { ok: false, reason: 'سُبقت المعالجة' };
    if (decision === 'reject') {
      p.status = 'rejected'; savePending();
      logActivity({ agent: p.agent, action: 'رفض: ' + p.label, status: 'rejected', proposalId: p.id });
      return { ok: true, status: 'rejected' };
    }
    if (decision === 'edit') {
      p.label = editedLabel || p.label; p.status = 'edited'; savePending();
      logActivity({ agent: p.agent, action: 'تعديل الطلب: ' + p.label, status: 'edited', proposalId: p.id });
      return { ok: true, status: 'edited', proposal: p };
    }
    /* الموافقة: تنفيذ عبر القائمة البيضاء فقط */
    var S = global.NoorStore;
    if (!S || typeof S[p.permission] !== 'function') {
      p.status = 'error'; savePending();
      return { ok: false, reason: 'الوظيفة غير متاحة' };
    }
    try {
      S[p.permission].apply(null, p.args);
      p.status = 'approved'; savePending();
      logActivity({ agent: p.agent, action: 'تنفيذ بعد موافقة: ' + p.label, status: 'approved',
        proposalId: p.id });
      if (typeof global.NoorApp !== 'undefined' && global.NoorApp.refreshPage) global.NoorApp.refreshPage();
      return { ok: true, status: 'approved' };
    } catch (e) {
      p.status = 'error'; savePending();
      logActivity({ agent: p.agent, action: 'فشل التنفيذ: ' + p.label, status: 'error' });
      return { ok: false, reason: String(e && e.message || e) };
    }
  }

  /* ---------------- التوجيه (الدليل) ---------------- */
  function route(text) {
    var explicit = null;
    Object.keys(AGENTS).forEach(function (id) {
      var profile = getAgent(id);
      if (explicit || !profile.enabled) return;
      var n = profile.name;
      if (text.indexOf('تحدث مع ' + n) >= 0 || text.indexOf('مع ' + n + ':') >= 0 ||
          text.indexOf('[' + n + ']') >= 0) explicit = id;
    });
    if (explicit) return { agent: explicit, by: 'explicit' };
    var best = null, bestScore = 0;
    Object.keys(AGENTS).forEach(function (id) {
      var a = AGENTS[id];
      if (!getAgent(id).enabled || !a.keywords || !a.keywords.length) return;
      var score = 0;
      a.keywords.forEach(function (kw) { if (text.indexOf(kw) >= 0) score += kw.length; });
      if (score > bestScore) { bestScore = score; best = id; }
    });
    if (best) return { agent: best, by: 'keywords', score: bestScore };
    return { agent: 'daleel', by: 'fallback' };
  }

  /* ---------------- المزود (الخادم فقط — بلا مفتاح في المتصفح) ---------------- */
  function apiUrl(path) {
    var base = (cfg().serverUrl || '').replace(/\/$/, '');
    return (base || '') + path;
  }
  /* استدعاء شبكي آمن: غياب fetch أو أي خطأ = وضع عدم الاتصال بصدق */
  function safeFetch(url, opts) {
    try {
      if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
      return Promise.resolve().then(function () { return fetch(url, opts); });
    } catch (e) { return Promise.reject(e); }
  }
  function serverStatus() {
    return safeFetch(apiUrl('/api/ai/status'), { method: 'GET' })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, data: j }; }); })
      .catch(function () { return { ok: false, offline: true }; });
  }
  function sendKeyToServer(key) {
    return safeFetch(apiUrl('/api/ai/key'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: key })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, data: j }; }); })
      .catch(function () { return { ok: false, offline: true }; });
  }

  function activeModel(agentId) {
    var c = cfg();
    var profile = agentId && AGENTS[agentId] ? getAgent(agentId) : null;
    var selected = profile && profile.model && profile.model !== 'auto' ? profile.model : c.model;
    var m = MODEL_REGISTRY.find(function (x) { return x.id === selected; }) || MODEL_REGISTRY[0];
    if (!m.free && !c.paidApproved) return { ok: false, reason: 'نموذج مدفوع — يتطلب موافقة صريحة' };
    return { ok: true, model: m };
  }

  function callLLM(messages, opts) {
    var am = activeModel(opts && opts.agentId);
    if (!am.ok) return Promise.resolve({ ok: false, reason: am.reason });
    return safeFetch(apiUrl('/api/ai/chat'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: am.model.id, messages: messages, agentId: opts && opts.agentId,
        paidApproved: cfg().paidApproved === true
      })
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j.content) {
          return { ok: false, offline: r.status === 404 || r.status === 402,
            reason: j.error || 'استجابة غير صالحة' };
        }
        var reg = MODEL_REGISTRY.find(function (x) { return x.id === (j.model || am.model.id); });
        if (reg) reg.verified = true; /* تحقق فعلي بعد نجاح حقيقي */
        return { ok: true, content: j.content, model: j.model || am.model.id };
      });
    }).catch(function () { return { ok: false, offline: true, reason: 'الخادم غير متاح على هذا الاستضافة' }; });
  }

  /* ---------------- محادثة المساعد (مع تفويض محدود) ---------------- */
  function buildMessages(agentId, userText, depth) {
    var a = getAgent(agentId);
    var system = (a.prompt || baseRules(a.name, a.tools, DELEGATE_POLICIES[a.delegate])) +
      '\n\nدورك: ' + a.desc + '.';
    var ctx = memoryContext(agentId);
    if (ctx) system += '\n\nسياق من ذاكرتك:\n' + ctx;
    if (depth > 0) system += '\nأنت الآن تُفوَّض من مساعد آخر (عمق ' + depth + ').';
    var hist = getMessages(agentId).slice(-8).map(function (m) {
      return { role: m.role === 'user' ? 'user' : 'assistant', content: m.content };
    });
    return [{ role: 'system', content: system }].concat(hist, [{ role: 'user', content: userText }]);
  }

  function chat(agentId, userText, opts) {
    opts = opts || {};
    if (!userText || !String(userText).trim()) return Promise.resolve({ ok: false, reason: 'نص فارغ' });
    var r = route(String(userText));
    var target = agentId && agentId !== 'auto' ? agentId : r.agent;
    if (!AGENTS[target] || !getAgent(target).enabled) {
      return Promise.resolve({ ok: false, reason: 'هذا المساعد متوقف حالياً. فعّله من قسم المساعد الشخصي أولاً.' });
    }
    var depth = opts.depth || 0;
    if (depth > cfg().delegationMaxDepth) {
      logActivity({ agent: target, action: 'تجاوز حد التفويض', status: 'blocked' });
      return Promise.resolve({ ok: false, reason: 'تجاوز حد التفويض المسموح' });
    }
    pushMessage(target, 'user', userText, { routedBy: r.by, depth: depth });
    logActivity({ agent: target, action: 'طلب مستخدم', status: 'sent' });
    var msgs = buildMessages(target, userText, depth);
    return callLLM(msgs, { agentId: target }).then(function (res) {
      if (!res.ok) {
        logActivity({ agent: target, action: 'فشل الاتصال بالنموذج', status: 'offline',
          detail: res.reason || '' });
        return { ok: false, offline: !!res.offline, reason: res.reason || 'تعذّر التوليد',
          agent: target, routedBy: r.by };
      }
      pushMessage(target, 'assistant', res.content, { model: res.model });
      logActivity({ agent: target, action: 'استجابة من ' + res.model, status: 'done' });
      var proposalInText = null;
      try {
        var idx = res.content.indexOf('{"change"');
        if (idx >= 0) {
          var end = res.content.lastIndexOf('}');
          var parsed = JSON.parse(res.content.slice(idx, end + 1)).change;
          if (parsed && parsed.permission) {
            proposalInText = requestChange({
              agent: target, permission: parsed.permission, args: parsed.args || [],
              label: parsed.label || 'تغيير مقترح', reason: 'اقتراح من المساعد'
            });
          }
        }
      } catch (e) { /* تجاهل اقتراحات غير صالحة */ }
      return { ok: true, content: res.content, agent: target, routedBy: r.by,
        proposal: proposalInText && proposalInText.proposal ? proposalInText.proposal : null };
    });
  }

  function delegate(fromAgent, toAgent, task, depth) {
    depth = depth || 1;
    if (!AGENTS[toAgent]) return Promise.resolve({ ok: false, reason: 'مساعد غير معروف' });
    logActivity({ agent: fromAgent, action: 'تفويض إلى ' + AGENTS[toAgent].name, status: 'delegate',
      detail: 'عمق ' + depth });
    return chat(toAgent, '[تفويض من ' + (AGENTS[fromAgent] || {}).name + '] ' + task, { depth: depth });
  }

  /* ---------------- مُمَحِص: مراجعة جوهرية بمعايير قابلة للتعديل ---------------- */
  function reviewConfig() { return cfg().reviewer; }
  function setReviewConfig(patch) { return saveCfg({ reviewer: Object.assign({}, reviewConfig(), patch) }).reviewer; }

  var FORBIDDEN_CLAIM = /(قال رسول الله|روى عن|أخبرنا|عن عمر بن|قال ابن عباس|قال الشافعي)/;
  var SOURCE_MARK = /(متفق عليه|صحيح البخاري|صحيح مسلم|رواه|سنن|مسند|المغني|زاد المعاد|سورة |القرآن|قال تعالى)/;

  function localReview(text, round, maxRounds) {
    var failures = [];
    var t = String(text || '');
    if (!t.trim()) failures.push('النص فارغ');
    if (FORBIDDEN_CLAIM.test(t) && !SOURCE_MARK.test(t)) {
      failures.push('ادعاء نقل بلا مصدر موثّق (فحص محلي أولي)');
    }
    if (t.length > 12000) failures.push('إسهاب مفرط');
    var rc = reviewConfig();
    if (!rc.scope || rc.scope === 'manual') {
      /* النطاق اليدوي: لا مراجعة تلقائية — تُمرَّر للمراجعة عند الطلب */
      return { pass: true, skipped: true, round: round, failures: [] };
    }
    return { pass: failures.length === 0, failures: failures, round: round,
      local: true, capped: round >= maxRounds };
  }

  /* مراجعة كاملة عبر الجولات حتى السقف */
  function runReview(text, agentId) {
    var rc = reviewConfig();
    var max = Math.max(1, Math.min(5, Number(rc.maxRounds) || 2));
    var results = [];
    var pass = false;
    for (var round = 1; round <= max; round++) {
      var r = localReview(text, round, max);
      results.push(r);
      if (r.pass) { pass = true; break; }
      if (round === max) break;
      /* الجولة التالية: يعيد المساعد الأصلي صياغته — هنا نُسجّل أن الجولة جارية */
      logActivity({ agent: agentId || 'mummahhis', action: 'جولة مراجعة ' + round + ': ' +
        r.failures.join('، '), status: 'review' });
    }
    var last = results[results.length - 1];
    return { pass: pass, rounds: results.length, failures: last.failures || [],
      skipped: !!last.skipped, maxRounds: max, capped: !pass && results.length >= max };
  }

  /* ---------------- مكتبة المأثورات (لا اختراع — بمصدر موثّق فقط) ---------------- */
  var NARR_CATS = ['آية', 'حديث', 'قول صحابي', 'قول سلف'];
  function getNarrations() { return lsGet(K.narrations, []); }
  function addNarration(item) {
    if (!item || !item.text || !item.source) {
      return { ok: false, reason: 'النص والمصدر معاً إلزاميان — لا يُضاف نص بلا مصدر' };
    }
    var list = getNarrations();
    var entry = { id: 'n' + Date.now(), text: item.text, category: item.category || 'قول سلف',
      source: item.source, verified: false, t: Date.now() };
    list.push(entry);
    lsSet(K.narrations, list);
    logActivity({ agent: 'rasekh', action: 'إضافة نص إلى المأثورات (بانتظار التحقق)', status: 'narration' });
    return { ok: true, entry: entry };
  }
  function verifyNarration(id, ok) {
    var list = getNarrations();
    var e = list.find(function (x) { return x.id === id; });
    if (!e) return { ok: false };
    e.verified = !!ok;
    lsSet(K.narrations, list);
    return { ok: true, entry: e };
  }

  /* ---------------- ناصح: نصيحة مستقلة تُحدَّث مرة واحدة يومياً ---------------- */
  function adviceState() { return lsGet(K.advice, { date: '', text: '', status: 'none', requests: 0 }); }
  function saveAdvice(a) { lsSet(K.advice, a); }

  function refreshAdvice(force) {
    var today = new Date().toISOString().slice(0, 10);
    if (!getAgent('nasih').enabled) {
      var disabled = { date: today, text: '', status: 'disabled', requests: adviceState().requests || 0 };
      saveAdvice(disabled);
      return Promise.resolve(disabled);
    }
    var a = adviceState();
    if (!force && a.date === today && (a.text || a.status === 'offline')) {
      return Promise.resolve(a); /* لا استهلاك للطلبات دون داعٍ */
    }
    var st = serverStatus();
    return st.then(function (s) {
      if (!s.ok) {
        var off = { date: today, text: '', status: 'offline', requests: a.requests };
        saveAdvice(off);
        return off;
      }
      var rc = cfg().reviewer;
      var verified = getNarrations().filter(function (n) { return n.verified; });
      var picked = verified.length ? verified[new Date().getDate() % verified.length] : null;
      var prompt = 'أنت «ناصح» في نظام رِباط. أعطني نصيحة اليوم في سطرين كحد أقصى، عملية وواضحة، ' +
        'مع مراعاة مراحل الطريق الأربع: ' + STAGES.join('، ') + '. لا تذكر معلومات غير موثقة.' +
        (picked ? ' استعمل هذا المأثور الموثق مصدره: «' + picked.text + '» (' + picked.source + ').' : '');
      return callLLM([{ role: 'system', content: baseRules('ناصح') }, { role: 'user', content: prompt }],
        { agentId: 'nasih' }).then(function (res) {
        if (!res.ok) {
          var off2 = { date: today, text: '', status: 'offline', requests: a.requests };
          saveAdvice(off2); return off2;
        }
        var next = { date: today, text: res.content, status: 'ready', requests: (a.requests || 0) + 1 };
        saveAdvice(next);
        pushMessage('nasih', 'user', '(نصيحة اليوم التلقائية)', { auto: true });
        pushMessage('nasih', 'assistant', res.content, { auto: true, model: res.model });
        logActivity({ agent: 'nasih', action: 'نصيحة اليوم جاهزة', status: 'done' });
        return next;
      });
    });
  }

  /* ---------------- إعدادات الموجّهات ---------------- */
  function getAgent(id) {
    var a = AGENTS[id] || AGENTS.daleel;
    var custom = cfg().agents[id] || {};
    return Object.assign({}, a, {
      name: custom.name || a.name,
      desc: custom.desc || a.role,
      enabled: custom.enabled !== false,
      prompt: custom.prompt || null,
      temp: custom.temp != null ? custom.temp : a.temp,
      model: custom.model || 'auto',
      tools: custom.tools || TOOLS.slice(),
      delegate: custom.delegate || 'manual'
    });
  }
  /* تخصيص كامل: الاسم والوصف والأدوات والنموذج وسياسة التفويض —
     التعديل لا يتجاوز ضوابط الأمان والموافقة أبداً */
  function setAgentProfile(id, patch) {
    if (!AGENTS[id]) return { ok: false, reason: 'مساعد غير معروف' };
    var c = cfg();
    if (!c.agents[id]) c.agents[id] = {};
    var a = c.agents[id];
    if (patch.name != null) a.name = String(patch.name).trim().slice(0, 40) || AGENTS[id].name;
    if (patch.desc != null) a.desc = String(patch.desc).trim().slice(0, 300);
    if (patch.enabled != null) a.enabled = !!patch.enabled;
    if (patch.prompt != null) a.prompt = String(patch.prompt || '');
    if (patch.tools != null) a.tools = Array.isArray(patch.tools) ? patch.tools : TOOLS.slice();
    if (patch.delegate != null && DELEGATE_POLICIES[patch.delegate]) a.delegate = patch.delegate;
    if (patch.model != null) {
      var selectedModel = MODEL_REGISTRY.find(function (m) { return m.id === patch.model; });
      a.model = selectedModel && (selectedModel.free || c.paidApproved) ? selectedModel.id : 'auto';
    }
    lsSet(K.config, c);
    logActivity({ agent: id, action: 'تعديل تخصيص المساعد', status: 'config' });
    return { ok: true };
  }
  function setAgentEnabled(id, enabled) {
    if (!AGENTS[id]) return { ok: false, reason: 'مساعد غير معروف' };
    var c = cfg();
    if (!c.agents[id]) c.agents[id] = {};
    c.agents[id].enabled = !!enabled;
    lsSet(K.config, c);
    logActivity({ agent: id, action: enabled ? 'تفعيل المساعد' : 'إيقاف المساعد', status: 'config' });
    return { ok: true, enabled: !!enabled };
  }

  function setAgentPrompt(id, prompt, temp) {
    if (!AGENTS[id]) return { ok: false };
    var c = cfg();
    if (!c.agents[id]) c.agents[id] = {};
    c.agents[id].prompt = prompt;
    if (temp != null) c.agents[id].temp = temp;
    lsSet(K.config, c);
    logActivity({ agent: id, action: 'تعديل موجّه المساعد', status: 'config' });
    return { ok: true }; /* التعديل لا يتجاوز بوابة الموافقة أبداً */
  }

  global.NoorAI = {
    STAGES: STAGES, NARR_CATS: NARR_CATS, MODEL_REGISTRY: MODEL_REGISTRY, AGENTS: AGENTS,
    config: cfg, saveConfig: saveCfg,
    getAgent: getAgent, setAgentPrompt: setAgentPrompt, setAgentProfile: setAgentProfile, setAgentEnabled: setAgentEnabled,
    TOOLS: TOOLS, DELEGATE_POLICIES: DELEGATE_POLICIES,
    route: route, chat: chat, delegate: delegate,
    getMessages: getMessages, pushMessage: pushMessage, summarize: summarize,
    shareToMemory: shareToMemory, memoryContext: memoryContext,
    specialize: specialize, getSpecialized: getSpecialized,
    requestChange: requestChange, getProposals: getProposals, decideProposal: decideProposal,
    logActivity: logActivity, getActivity: getActivity,
    reviewConfig: reviewConfig, setReviewConfig: setReviewConfig, runReview: runReview,
    getNarrations: getNarrations, addNarration: addNarration, verifyNarration: verifyNarration,
    serverStatus: serverStatus, sendKeyToServer: sendKeyToServer, callLLM: callLLM,
    refreshAdvice: refreshAdvice, adviceState: adviceState,
    activeModel: activeModel, apiUrl: apiUrl
  };
})(window);
