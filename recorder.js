/* تسجيل صوت القارئة أثناء التلاوة، مقسّمًا بحسب «الوحدة» (آية أو صفحة).
   الميكروفون يفضل شغّالًا بين الآيات والصفحات، لكن كل مقطع صوتي يُحفظ تحت وحدته،
   فيبدأ التشغيل من الآية أو الصفحة الواقفة عندها مهما كان قبلها من تلاوة. */
(function () {
  const SUPPORTED = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const PREF = 'tasmee-record-voice';
  const MIN_LEN = 0.8;       /* أقصر مقطع يُحفظ (بالثواني) */
  const MIN_VOICED = 0.6;    /* أقل مقدار كلام داخل المقطع ليُعدّ تلاوة وليس صمتًا */
  const VOICE_RMS = 0.015;   /* شدة الصوت التي نعدّها كلامًا */
  const KEEP = 3;            /* عدد المقاطع المحفوظة لكل وحدة */

  const clips = new Map();   /* الوحدة ← مقاطعها بالترتيب الزمني */
  const listeners = new Set();
  let sid = null, unit = null;
  let stream = null, streamPromise = null, releaseTimer = 0;
  let cur = null, wanted = false;
  let audioCtx = null, analyser = null, srcNode = null, vadTimer = 0;
  let audio = null, stopCb = null;

  const enabled = () => { try { return localStorage.getItem(PREF) !== '0'; } catch (_) { return true; } };
  const emit = () => listeners.forEach(f => { try { f(); } catch (_) {} });

  /* قياس الكلام: نعرف هل في المقطع تلاوة فعلًا أم صمت فقط */
  function setupVad(s) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
      if (audioCtx.resume) audioCtx.resume();
      srcNode = audioCtx.createMediaStreamSource(s);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      srcNode.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      vadTimer = setInterval(() => {
        if (!cur || !analyser) return;
        try {
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          if (Math.sqrt(sum / buf.length) > VOICE_RMS) cur.voiced += 0.1;
        } catch (_) {}
      }, 100);
    } catch (_) { audioCtx = analyser = srcNode = null; }
  }

  function release() {
    clearTimeout(releaseTimer);
    clearInterval(vadTimer); vadTimer = 0;
    try { if (srcNode) srcNode.disconnect(); } catch (_) {}
    try { if (audioCtx) audioCtx.close(); } catch (_) {}
    audioCtx = analyser = srcNode = null;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
  }

  /* فتح الميكروفون للتسجيل (بإذن الصفحة نفسه المستخدم في التفريغ الصوتي) */
  function acquire() {
    if (!SUPPORTED || !enabled()) return Promise.resolve(null);
    clearTimeout(releaseTimer);
    if (stream && stream.active) return Promise.resolve(stream);
    if (!streamPromise) {
      streamPromise = navigator.mediaDevices.getUserMedia({ audio: true })
        .then(s => { stream = s; setupVad(s); return s; })
        .catch(() => null)
        .then(s => { streamPromise = null; return s; });
    }
    return streamPromise;
  }

  /* نفتح الميكروفون مبكرًا عند الضغط على الزر حتى لا يضيع أول الكلام؛ ونتركه إن لم يبدأ التفريغ */
  function prepare() {
    if (!SUPPORTED || !enabled()) return;
    acquire().then(() => { clearTimeout(releaseTimer); releaseTimer = setTimeout(() => { if (!cur && !wanted) release(); }, 15000); });
  }

  function saveClip(clip) {
    if (!clip.chunks.length || !(clip.dur >= MIN_LEN)) return;
    const blob = new Blob(clip.chunks, { type: clip.mr.mimeType || clip.chunks[0].type || 'audio/webm' });
    const list = clips.get(clip.key) || [];
    list.push({ blob, url: URL.createObjectURL(blob), dur: clip.dur, voiced: clip.voiced, vad: clip.vad });
    while (list.length > KEEP) URL.revokeObjectURL(list.shift().url);
    clips.set(clip.key, list);
    emit();
  }

  function startClip() {
    if (cur || !stream || !unit || !wanted || !enabled()) return;
    let mr;
    try {
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
      mr = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    } catch (_) { return; }
    const clip = { key: unit, mr, chunks: [], t0: performance.now(), voiced: 0, dur: 0, vad: !!audioCtx && audioCtx.state === 'running' };
    mr.ondataavailable = e => { if (e.data && e.data.size) clip.chunks.push(e.data); };
    clip.done = new Promise(resolve => { mr.onstop = () => { saveClip(clip); resolve(); }; mr.onerror = () => resolve(); });
    try { mr.start(1000); } catch (_) { return; }
    cur = clip;
  }

  /* إنهاء المقطع الجاري وحفظه؛ تُرجع وعدًا يكتمل بعد حفظ كل المقاطع التي لم يكتمل حفظها بعد */
  let pending = Promise.resolve();
  function flush() {
    const clip = cur; cur = null;
    if (clip) {
      clip.dur = (performance.now() - clip.t0) / 1000;
      try { if (clip.mr.state !== 'inactive') { clip.mr.stop(); pending = Promise.all([pending, clip.done]); } } catch (_) {}
    }
    return pending;
  }

  async function begin() {
    wanted = true;
    if (!SUPPORTED || !enabled() || cur) return;
    await acquire();
    if (wanted) startClip();
  }

  async function end() {
    wanted = false;
    await flush();
    if (!wanted) release();
  }

  /* تغيّرت الآية أو الصفحة: نقطع المقطع ونبدأ آخر للوحدة الجديدة دون إيقاف الميكروفون */
  function setContext(sessionId, key) {
    if (sessionId !== sid) {
      clips.forEach(list => list.forEach(c => URL.revokeObjectURL(c.url)));
      clips.clear(); sid = sessionId;
    }
    if (key === unit) return;
    unit = key || null;
    if (cur) { flush(); if (wanted && unit) startClip(); }
    emit();
  }

  /* قطع بين محاولتين لنفس الوحدة (عند «مراجعة التلاوة») حتى يُسمَع آخر ما قيل وحده */
  function cut() { if (cur) { flush(); if (wanted && unit) startClip(); } }

  /* خرجنا من شاشات التلاوة: لا نسجّل شيئًا بعد الآن، وتبقى المقاطع المحفوظة كما هي */
  function leave() { unit = null; if (cur) flush(); emit(); }

  /* أحدث مقطع فيه كلام لهذه الوحدة */
  function best(key) {
    const list = clips.get(key) || [];
    for (let i = list.length - 1; i >= 0; i--) if (!list[i].vad || list[i].voiced >= MIN_VOICED) return list[i];
    return null;
  }

  /* إيقاف التشغيل من خارجه (زر الإيقاف أو بدء تلاوة الحصري أو تغيير الشاشة) */
  function stopPlayback() {
    const a = audio, onStop = stopCb; audio = null; stopCb = null;
    if (a) { a.onended = a.onerror = null; try { a.pause(); } catch (_) {} }
    if (a && onStop) onStop();
    emit();
  }

  function play(key, cb = {}) {
    stopPlayback();
    const c = best(key);
    if (!c) return false;
    const a = new Audio(c.url);
    audio = a; stopCb = cb.onStop || null;
    const over = fn => () => { if (audio !== a) return; audio = null; stopCb = null; if (fn) fn(); emit(); };
    a.onended = over(cb.onEnd);
    a.onerror = over(cb.onError);
    a.play().catch(over(cb.onError));
    emit();
    return true;
  }

  window.TasmeeRecorder = {
    supported: SUPPORTED,
    enabled,
    setEnabled(v) {
      try { localStorage.setItem(PREF, v ? '1' : '0'); } catch (_) {}
      if (!v) { flush().then(() => { if (!wanted) release(); }); } else if (wanted) begin();
      emit();
    },
    /* حالة التفريغ الصوتي: يبدأ التسجيل مع الاستماع ويتوقف معه */
    dictState(state) { if (state === 'idle') end(); else if (state === 'starting') prepare(); else begin(); },
    prepare, setContext, cut, leave, flush, play, stopPlayback,
    has: key => !!best(key),
    info: key => { const c = best(key); return c ? { dur: c.dur } : null; },
    playing: () => !!audio,
    recording: () => !!cur,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); }
  };
})();
