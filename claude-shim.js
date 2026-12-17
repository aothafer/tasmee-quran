/* طبقة توافق: بتخلّي الموقع يشتغل على أي متصفح عادي من غير سيرفر كلود.
   لو الموقع اتفتح جوه كلود (window.claude موجود) ما بتعمل حاجة. */
(function () {
  if (window.claude) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  function makeDictation() {
    if (!SR) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    const fns = { partial: [], final: [], state: [] };
    const sub = k => f => { fns[k].push(f); return () => { fns[k] = fns[k].filter(x => x !== f); }; };
    const emit = (k, e) => fns[k].slice().forEach(f => { try { f(e); } catch (_) {} });
    let rec = null, state = 'idle', reason;
    const setState = (s, r) => { state = s; emit('state', { state: s, reason: r }); };
    return {
      onPartial: sub('partial'), onFinal: sub('final'), onState: sub('state'),
      active: () => state !== 'idle',
      async start(opts = {}) {
        if (state !== 'idle') return;
        rec = new SR();
        rec.lang = opts.language || 'ar'; rec.continuous = true; rec.interimResults = true;
        reason = undefined;
        rec.onstart = () => setState('listening');
        rec.onresult = ev => {
          let interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const r = ev.results[i], txt = r[0].transcript;
            if (r.isFinal) emit('final', { text: ' ' + txt.trim() }); else interim += txt;
          }
          emit('partial', { text: interim });
        };
        rec.onerror = ev => {
          const e = ev.error;
          if (e === 'not-allowed' || e === 'service-not-allowed') reason = 'not_granted';
          else if (e === 'network') reason = 'upstream_error';
          else if (e === 'language-not-supported' || e === 'audio-capture') reason = 'unavailable';
          else if (e === 'no-speech') reason = 'no_speech';
          else if (e === 'aborted') reason = undefined;
        };
        rec.onend = () => { rec = null; setState('idle', reason); };
        setState('starting');
        try { rec.start(); }
        catch (err) { rec = null; setState('idle', 'unavailable'); }
      },
      async stop() { if (rec) { try { rec.stop(); } catch (_) {} } }
    };
  }

  /* الشرح المبسّط: Gemini بمفتاح المستخدمة (مجاني من aistudio.google.com/apikey)، والمفتاح بيتحفظ على الجهاز بس */
  const KEY = 'tasmee-gemini-key', MODEL = 'gemini-flash-latest';
  const getKey = () => { try { return localStorage.getItem(KEY) || ''; } catch (_) { return ''; } };
  window.TasmeeAI = {
    hasKey: () => !!getKey(), getKey,
    setKey: k => { try { k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY); } catch (_) {} }
  };
  const err = (code, message) => Object.assign(new Error(message), { code });
  const makeSample = () => ({
    async json(prompt) {
      const key = getKey();
      if (!key) throw err('nokey', 'يلزم إدخال المفتاح');
      let r;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.3 } })
        });
      } catch (_) { throw err('net', 'لا يوجد اتصال بالإنترنت'); }
      if (!r.ok) {
        if (r.status === 400 || r.status === 403) throw err('badkey', 'المفتاح غير صحيح أو لا يعمل');
        if (r.status === 429) throw err('rate', 'الخدمة مشغولة أو انتهى الحد المجاني، حاول بعد قليل');
        throw err('http', 'خطأ من الخدمة ' + r.status);
      }
      const j = await r.json();
      const t = (((j.candidates || [])[0] || {}).content || {}).parts;
      const txt = (t || []).map(x => x.text || '').join('').replace(/^```json|```$/g, '').trim();
      try { return JSON.parse(txt); } catch (_) { throw err('bad', 'رد غير مفهوم'); }
    }
  });

  const services = {
    sample: makeSample,
    dictation: makeDictation,
    /* حساب المستخدم وقاعدة البيانات مش متاحين برا كلود: الدفتر والملاحظات بتتحفظ على الجهاز */
    permissions: () => ({ manage: async () => alert('اضغط على أيقونة القفل بجوار عنوان الصفحة في المتصفح، واسمح باستخدام الميكروفون، ثم حدّث الصفحة.') })
  };
  window.claude = {
    use: async name => {
      if (!services[name]) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
      return services[name]();
    }
  };
})();
