/* تسجيل صوت القارئة أثناء التلاوة، مقسّمًا بحسب «الوحدة» (آية أو صفحة).
   الميكروفون يفضل شغّالًا بين الآيات والصفحات، لكن كل مقطع صوتي يُحفظ تحت وحدته،
   فيبدأ التشغيل من الآية أو الصفحة الواقفة عندها مهما كان قبلها من تلاوة. */
(function () {
  /* أندرويد يعطي الميكروفون لجهة واحدة فقط: لو فتحناه للتسجيل مع التفريغ الصوتي قد يبقى التفريغ «يسمع» بلا أي نص.
     لذلك يكون تسجيل الصوت مقفولًا افتراضيًا على أندرويد ليعمل التفريغ، ويستطيع المستخدم تفعيله من الخانة بنفسه. */
  const ANDROID = /Android/i.test(navigator.userAgent || '');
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
  let cur = null, wanted = false, manual = false; /* manual: تسجيل بزر «سجّل تلاوتي» بلا تفريغ صوتي */
  let audioCtx = null, analyser = null, srcNode = null, vadTimer = 0;

  /* التسجيل المصاحب للتفريغ: مقفول دائمًا على أندرويد (الميكروفون لا يُشارَك)، وعلى باقي الأجهزة حسب خيار المستخدم */
  const enabled = () => { if (ANDROID) return false; try { return localStorage.getItem(PREF) !== '0'; } catch (_) { return true; } };
  const active = () => enabled() || manual;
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
    if (!SUPPORTED || !active()) return Promise.resolve(null);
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
    if (!SUPPORTED || !active()) return;
    acquire().then(() => { clearTimeout(releaseTimer); releaseTimer = setTimeout(() => { if (!cur && !wanted) release(); }, 15000); });
  }

  const free = c => { URL.revokeObjectURL(c.url); if (c.prep) c.prep.then(x => { if (x) URL.revokeObjectURL(x.url); }); };
  function saveClip(clip) {
    if (!clip.chunks.length || !(clip.dur >= MIN_LEN)) return;
    const blob = new Blob(clip.chunks, { type: clip.mr.mimeType || clip.chunks[0].type || 'audio/webm' });
    const list = clips.get(clip.key) || [];
    list.push({ blob, url: URL.createObjectURL(blob), dur: clip.dur, voiced: clip.voiced, vad: clip.vad });
    while (list.length > KEEP) free(list.shift());
    clips.set(clip.key, list);
    emit();
  }

  function startClip() {
    if (cur || !stream || !unit || !wanted || !active()) return;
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
    if (!SUPPORTED || !active() || cur) return;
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
      clips.forEach(list => list.forEach(free));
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
  function leave() { unit = null; if (cur) flush(); if (manual) { manual = false; wanted = false; flush().then(() => { if (!wanted) release(); }); } emit(); }

  /* أحدث مقطع فيه كلام لهذه الوحدة */
  function best(key) {
    const list = clips.get(key) || [];
    for (let i = list.length - 1; i >= 0; i--) if (!list[i].vad || list[i].voiced >= MIN_VOICED) return list[i];
    return null;
  }

  /* ====== تجهيز المقطع: حذف الصمت ======
     نفكّ ترميز المقطع ونقيس الكلام، ثم نبني ملف WAV جديدًا من مقاطع الكلام فقط:
     يُحذف الفراغ في أوله وآخره، وتُختصر الوقفات الطويلة داخله.
     ولأن الملف الجديد معروف المدة فيمكن سحب الشريط والتقدّم والرجوع فيه بدقة.
     وإن كانت بين الكلام وقفة طويلة (محاولة ثم تصحيح) نسجّل بداية كل محاولة لزر «آخر محاولة». */
  const FRAME = 0.02;     /* طول إطار القياس بالثواني */
  const JOIN = 0.7;       /* وقفة أقصر من هذا تبقى كما هي لأنها جزء من التلاوة */
  const PAD = 0.2;        /* هامش يبقى قبل الكلام وبعده حتى لا يُقتطع الحرف الأول أو الأخير */
  const NEW_TRY = 2.5;    /* وقفة بهذا الطول أو أكثر تُعدّ بداية محاولة جديدة */
  const GAP = 0.3;        /* فاصل قصير يُترك بين مقطعين بعد حذف الصمت */

  function wavOf(samples, rate) {
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const str = (o, t) => { for (let k = 0; k < t.length; k++) v.setUint8(o + k, t.charCodeAt(k)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let k = 0; k < n; k++) { const x = Math.max(-1, Math.min(1, samples[k])); v.setInt16(44 + k * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    return new Blob([buf], { type: 'audio/wav' });
  }

  async function decode(blob) {
    const Ctx = window.AudioContext || window.webkitAudioContext, ctx = new Ctx();
    try {
      const bytes = await blob.arrayBuffer();
      return await new Promise((ok, fail) => { const r = ctx.decodeAudioData(bytes, ok, fail); if (r && r.then) r.then(ok, fail); });
    } finally { try { ctx.close(); } catch (_) {} }
  }

  /* يُرجع { url, dur, tries: [بداية كل محاولة بالثواني] } أو null إن تعذّر التجهيز */
  function prepare_(clip) {
    if (clip.prep) return clip.prep;
    clip.prep = (async () => {
      const buf = await decode(clip.blob), rate = buf.sampleRate, len = buf.length, ch = buf.numberOfChannels;
      const mono = new Float32Array(len);
      for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let k = 0; k < len; k++) mono[k] += d[k] / ch; }
      const size = Math.max(1, Math.round(rate * FRAME)), levels = [];
      for (let k = 0; k < len; k += size) {
        const end = Math.min(len, k + size); let sum = 0;
        for (let m = k; m < end; m++) sum += mono[m] * mono[m];
        levels.push(Math.sqrt(sum / (end - k)));
      }
      const sorted = [...levels].sort((x, y) => x - y), peak = sorted[sorted.length - 1] || 0;
      const floor = sorted[Math.floor(sorted.length * 0.1)] || 0;
      const thr = Math.max(floor * 3, peak * 0.06, 0.004);
      /* مقاطع الكلام بالثواني */
      let segs = [], start = -1;
      levels.forEach((l, k) => {
        if (l > thr) { if (start < 0) start = k; }
        else if (start >= 0) { segs.push([start * FRAME, k * FRAME]); start = -1; }
      });
      if (start >= 0) segs.push([start * FRAME, levels.length * FRAME]);
      /* نضمّ المقاطع القريبة ونحذف النقرات القصيرة جدًا */
      const merged = [];
      segs.forEach(g => { const last = merged[merged.length - 1]; if (last && g[0] - last[1] < JOIN) last[1] = g[1]; else merged.push([...g]); });
      let voiced = merged.filter(g => g[1] - g[0] >= 0.25);
      if (!voiced.length) voiced = [[0, len / rate]];
      const total = len / rate;
      voiced = voiced.map(g => [Math.max(0, g[0] - PAD), Math.min(total, g[1] + PAD)]);
      /* ركّب الملف الجديد */
      const out = [], tries = [], gapN = Math.round(rate * GAP);
      let pos = 0;
      voiced.forEach((g, idx) => {
        const prev = voiced[idx - 1], realGap = prev ? g[0] - prev[1] : 0;
        if (prev) { out.push(new Float32Array(gapN)); pos += gapN; }
        if (!prev || realGap >= NEW_TRY) tries.push(pos / rate);
        const a = Math.floor(g[0] * rate), b = Math.min(len, Math.ceil(g[1] * rate)), part = mono.subarray(a, b);
        out.push(part); pos += part.length;
      });
      const all = new Float32Array(pos); let o = 0; out.forEach(x => { all.set(x, o); o += x.length; });
      return { url: URL.createObjectURL(wavOf(all, rate)), dur: pos / rate, tries };
    })().catch(() => null);
    return clip.prep;
  }

  /* ====== شريط تشغيل تلاوتها ====== */
  const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
  const clock = t => { t = Math.max(0, Math.floor(t)); return AR(Math.floor(t / 60)) + ':' + AR(String(t % 60).padStart(2, '0')); };
  let mine = null; /* { audio, bar, frame, token, cb, ended } */

  function closeMine(full) {
    const m = mine; if (!m) return;
    mine = null; m.token.cancel = true;
    cancelAnimationFrame(m.frame);
    if (m.audio) { m.audio.onended = m.audio.onerror = null; try { m.audio.pause(); } catch (_) {} }
    m.bar?.remove();
    document.body.classList.remove('mine-open');
    if (full !== false && m.cb.onStop && !m.ended) m.cb.onStop();
  }

  /* إيقاف التشغيل من خارجه (زر الإيقاف أو تغيير الشاشة): يقفل الشريط */
  function stopPlayback() { const had = !!mine; closeMine(true); if (had) emit(); }
  /* بدء تلاوة الحصري: نوقف صوتها مؤقتًا ويبقى شريطها ظاهرًا فوق شريط الحصري */
  function pausePlayback() { if (mine && mine.audio) { try { mine.audio.pause(); } catch (_) {} mine.paint?.(); } }

  function play(key, cb = {}) {
    closeMine(true);
    const c = best(key);
    if (!c) return false;
    const token = { cancel: false }, m = mine = { audio: null, bar: null, frame: 0, token, cb, ended: false };
    emit();
    prepare_(c).then(prep => {
      if (token.cancel) return;
      const a = new Audio(prep ? prep.url : c.url);
      m.audio = a;
      const bar = m.bar = document.createElement('div');
      bar.id = 'mineBar'; bar.dir = 'rtl';
      bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'مشغّل تلاوتك');
      bar.innerHTML = `<div class="hz-head"><span class="hz-title">تلاوتك</span><button type="button" class="hz-close" aria-label="إغلاق المشغّل">×</button></div>
        <div class="hz-seek-row"><span class="hz-now">٠:٠٠</span><input type="range" class="hz-seek" min="0" step="0.1" value="0" aria-label="موضع تلاوتك"><span class="hz-total"></span></div>
        <div class="hz-controls"><button type="button" class="mz-last" hidden>آخر محاولة فقط</button><button type="button" class="hz-play">إيقاف مؤقت</button></div>
        <p class="hz-status" role="status"></p>`;
      document.body.append(bar); document.body.classList.add('mine-open');
      const q = s => bar.querySelector(s), seek = q('.hz-seek'), playBtn = q('.hz-play'), last = q('.mz-last');
      let dragging = false;
      const total = () => (prep && prep.dur) || (Number.isFinite(a.duration) ? a.duration : c.dur);
      const paint = m.paint = () => {
        const t = total(), now = dragging ? +seek.value : Math.min(a.currentTime, t);
        seek.max = t; if (!dragging) seek.value = now;
        seek.style.setProperty('--hz-done', (t ? now / t * 100 : 0) + '%');
        q('.hz-now').textContent = clock(now); q('.hz-total').textContent = clock(t);
        playBtn.textContent = a.paused ? (m.ended ? 'إعادة الاستماع' : 'تشغيل') : 'إيقاف مؤقت';
      };
      const loop = () => { if (mine !== m) return; paint(); m.frame = requestAnimationFrame(loop); };
      if (prep && prep.tries.length > 1) { last.hidden = false; last.onclick = () => { a.currentTime = prep.tries[prep.tries.length - 1]; m.ended = false; a.play().catch(() => {}); }; }
      playBtn.onclick = () => {
        if (a.paused) { if (m.ended) { a.currentTime = 0; m.ended = false; } a.play().catch(() => {}); cb.onResume?.(); } else a.pause();
        paint();
      };
      seek.oninput = () => { dragging = true; q('.hz-now').textContent = clock(+seek.value); };
      seek.onchange = () => { a.currentTime = +seek.value; dragging = false; m.ended = false; paint(); };
      q('.hz-close').onclick = () => { closeMine(true); emit(); };
      a.onended = () => { if (mine !== m) return; m.ended = true; paint(); emit(); if (cb.onEnd) cb.onEnd(); };
      a.onerror = () => { if (mine !== m) return; m.ended = true; q('.hz-status').textContent = 'تعذّر تشغيل التسجيل.'; if (cb.onError) cb.onError(); emit(); };
      a.play().catch(() => { if (mine === m && !m.ended) q('.hz-status').textContent = 'تعذّر تشغيل التسجيل. اضغط «تشغيل».'; });
      loop();
    });
    return true;
  }

  window.TasmeeRecorder = {
    supported: SUPPORTED,
    enabled, android: ANDROID, active,
    setEnabled(v) {
      try { localStorage.setItem(PREF, v ? '1' : '0'); } catch (_) {}
      if (!v) { flush().then(() => { if (!wanted) release(); }); } else if (wanted) begin();
      emit();
    },
    /* حالة التفريغ الصوتي: يبدأ التسجيل مع الاستماع ويتوقف معه */
    dictState(state) { if (manual) return; if (state === 'idle') end(); else if (state === 'starting') prepare(); else begin(); },
    /* تسجيل بزر «سجّل تلاوتي»: الميكروفون للتسجيل وحده، فلا يتعارض مع التفريغ على أندرويد */
    async startManual() {
      if (!SUPPORTED) return false;
      manual = true; wanted = true;
      await begin();
      if (!cur) { manual = false; wanted = false; release(); emit(); return false; }
      emit(); return true;
    },
    async stopManual() { if (!manual) return; manual = false; await end(); emit(); },
    isManual: () => manual,
    prepare, setContext, cut, leave, flush, play, stopPlayback, pausePlayback,
    has: key => !!best(key),
    info: key => { const c = best(key); return c ? { dur: c.dur } : null; },
    playing: () => !!(mine && mine.audio && !mine.audio.paused),
    recording: () => !!cur,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); }
  };
})();
