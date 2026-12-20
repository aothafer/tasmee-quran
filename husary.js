/* مشغّل تلاوة الحصري: تلوين الكلمة المتلوّة وشريط تحكم سفلي */
(function () {
  const url = a => `https://everyayah.com/data/Husary_Muallim_128kbps/${String(a[0]).padStart(3, '0')}${String(a[1]).padStart(3, '0')}.mp3`;
  const ar = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
  const clock = s => { s = Math.max(0, Math.floor(s)); return ar(Math.floor(s / 60)) + ':' + ar(String(s % 60).padStart(2, '0')); };
  const refOf = a => a[0] + ':' + a[1];
  const isWord = w => /[ء-يٱ]/.test(w);

  /* تخطّي الصمت في آخر الآية: نقيسه من ملف الصوت نفسه حتى لا يُقتطع شيء من التلاوة.
     وإن تعذّر القياس تُشغَّل الآية كاملة كما هي. */
  const cuts = new Map(); /* رابط الآية ← الثانية التي ينتهي عندها الصوت المسموع */
  const TAIL = .5;        /* مهلة قصيرة تبقى بعد آخر صوت */
  async function measure(link) {
    if (cuts.has(link)) return;
    cuts.set(link, 0);
    try {
      const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const bytes = await (await fetch(link)).arrayBuffer();
      const sound = await new Promise((ok, fail) => new Ctx(1, 1, 44100).decodeAudioData(bytes, ok, fail));
      const data = sound.getChannelData(0), size = Math.round(sound.sampleRate * .02), levels = [];
      for (let i = 0; i < data.length; i += size) {
        const end = Math.min(data.length, i + size);
        let sum = 0;
        for (let k = i; k < end; k++) sum += data[k] * data[k];
        levels.push(Math.sqrt(sum / (end - i)));
      }
      const quiet = levels.reduce((m, v) => Math.max(m, v), 0) * .02;
      let last = levels.length - 1;
      while (last > 0 && levels[last] <= quiet) last--;
      const cut = (last + 1) * size / sound.sampleRate + TAIL;
      if (quiet > 0 && cut < sound.duration - .3) cuts.set(link, cut);
    } catch (e) { cuts.delete(link); }
  }

  /* تغليف كلمات الآية ليمكن تلوينها */
  function wrapWords(text) {
    let i = 0;
    return String(text).split(/(\s+)/).map(p => isWord(p) ? `<span class="hw" data-w="${i++}">${p}</span>` : p).join('');
  }

  let timingPromise = null;
  const loadTiming = () => timingPromise || (timingPromise = new Promise(resolve => {
    if (window.HUSARY_TIMING) return resolve();
    const s = document.createElement('script');
    s.src = 'husary-timing.js'; s.onload = resolve;
    s.onerror = () => { timingPromise = null; s.remove(); resolve(); };
    document.head.append(s);
  }));
  const timing = a => window.HUSARY_TIMING?.[refOf(a)];

  let st = null, bar = null, frame = 0, sizeWatch = null;
  const el = sel => bar.querySelector(sel);

  /* مدة الآية: الحقيقية بعد تحميلها، وإلا تقديرية من ملف التوقيت */
  const dur = i => { const a = st.ayat[i], t = timing(a); return cuts.get(url(a)) || st.real[i] || (t ? t[0] / 100 + .3 : Math.max(3, a[3].length / 9)); };
  const before = i => { let sum = 0; for (let k = 0; k < i; k++) sum += dur(k); return sum; };
  const total = () => before(st.ayat.length);

  function makeBar() {
    bar = document.createElement('div');
    bar.id = 'husaryBar'; bar.dir = 'rtl';
    bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'مشغّل تلاوة الحصري');
    bar.innerHTML = `<div class="hz-head"><span class="hz-title"></span><button type="button" class="hz-close" aria-label="إغلاق المشغّل">×</button></div>
      <div class="hz-text mushaf" hidden></div>
      <div class="hz-seek-row"><span class="hz-now"></span><input type="range" class="hz-seek" min="0" step="0.1" value="0" aria-label="موضع التلاوة"><span class="hz-total"></span></div>
      <div class="hz-controls"><button type="button" class="hz-prev">الآية السابقة</button><button type="button" class="hz-play"></button><button type="button" class="hz-next">الآية التالية</button></div>
      <p class="hz-status" role="status"></p>`;
    document.body.append(bar);
    document.body.classList.add('husary-open');
    if (window.ResizeObserver) { sizeWatch = new ResizeObserver(() => document.documentElement.style.setProperty('--hz-bar-h', bar ? bar.offsetHeight + 'px' : '0px')); sizeWatch.observe(bar); }
    el('.hz-close').onclick = stop;
    el('.hz-play').onclick = toggle;
    el('.hz-prev').onclick = () => go(st.index - 1);
    el('.hz-next').onclick = () => go(st.index + 1);
    const seek = el('.hz-seek');
    seek.oninput = () => { st.dragging = true; el('.hz-now').textContent = clock(+seek.value); };
    seek.onchange = () => {
      let t = +seek.value, i = 0;
      while (i < st.ayat.length - 1 && t >= dur(i)) { t -= dur(i); i++; }
      st.dragging = false;
      go(i, t || 0, st.playing || st.done);
    };
  }

  const setPlaying = playing => { st.playing = playing; el('.hz-play').textContent = playing ? 'إيقاف مؤقت' : 'تشغيل'; };

  function start() {
    const mine = st;
    setPlaying(true);
    el('.hz-status').textContent = '';
    st.audio.play().catch(e => {
      if (st !== mine || e.name === 'AbortError') return;
      setPlaying(false);
      el('.hz-status').textContent = 'تعذّر تشغيل الصوت. تحقّق من إعدادات الصوت والاتصال.';
    });
  }

  function go(index, offset = 0, play = true) {
    if (!st || index < 0 || index >= st.ayat.length) return;
    st.index = index; st.offset = offset;
    /* بعد انتهاء التلاوة: الانتقال لآية سابقة أو سحب الشريط يُخرج المشغّل من حالة «انتهت» فيتحرّك الشريط من جديد */
    if (st.done) { st.done = false; if (st.opt.button) st.opt.button.textContent = 'إيقاف التلاوة'; }
    el('.hz-status').textContent = '';
    const a = st.ayat[index];
    st.audio.src = url(a);
    measure(url(a));
    /* نحمّل الآية التالية مسبقًا حتى لا يطول الفاصل بين الآيتين */
    const after = st.ayat[index + 1];
    if (after) { st.preload = new Audio(); st.preload.preload = 'auto'; st.preload.src = url(after); measure(url(after)); }
    el('.hz-title').textContent = 'الشيخ الحصري · ' + st.opt.title(a);
    el('.hz-prev').disabled = index === 0;
    el('.hz-next').disabled = index === st.ayat.length - 1;
    st.opt.follow?.(refOf(a));
    el('.hz-text').innerHTML = wrapWords(a[3].replace(/[\s ]*[٠-٩]+$/u, ''));
    if (play) start(); else setPlaying(false);
  }

  function toggle() {
    if (!st) return;
    if (st.playing) { st.audio.pause(); setPlaying(false); return; }
    if (st.done) { st.done = false; if (st.opt.button) st.opt.button.textContent = 'إيقاف التلاوة'; go(0); return; }
    if (st.audio.error) { go(st.index, st.offset); return; }
    start();
  }

  function clearMarks() {
    document.querySelectorAll('.hz-word').forEach(x => x.classList.remove('hz-word'));
    document.querySelectorAll('.hz-playing').forEach(x => x.classList.remove('hz-playing'));
  }

  function paint() {
    if (!st) return;
    const a = st.ayat[st.index], ms = st.offset > 0 ? st.offset : st.audio.currentTime;
    const t = timing(a);
    let from = -1, to = -1;
    if (t && !st.done) for (let k = 1; k < t.length; k += 3) if (ms * 100 >= t[k + 2]) { from = t[k]; to = t[k + 1]; }

    const onPage = document.querySelector(`.mushaf-reader-page .summary-ayah[data-r="${refOf(a)}"], .recite-peek .summary-ayah[data-r="${refOf(a)}"], #summaryPage .summary-ayah[data-r="${refOf(a)}"]`);
    const textBox = el('.hz-text');
    textBox.hidden = !!onPage || !!st.opt.hideText;
    const target = onPage || textBox;
    const words = target.querySelectorAll('.hw');
    const key = `${refOf(a)}|${from}|${to}`;
    if (st.key !== key || st.target !== target || (from >= 0 && !words[from]?.classList.contains('hz-word'))) {
      clearMarks();
      onPage?.classList.add('hz-playing');
      for (let i = from; i >= 0 && i < to; i++) words[i]?.classList.add('hz-word');
      if (from >= 0) words[from]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      st.key = key; st.target = target;
    }
    if (!st.dragging) {
      const all = total(), now = st.done ? all : before(st.index) + Math.min(ms, dur(st.index));
      const seek = el('.hz-seek');
      seek.max = all; seek.value = now;
      seek.style.setProperty('--hz-done', (all ? now / all * 100 : 0) + '%');
      el('.hz-now').textContent = clock(now);
      el('.hz-total').textContent = clock(all);
    }
  }

  const loop = () => { if (!st) return; paint(); frame = requestAnimationFrame(loop); };

  function play(ayat, opt) {
    stop();
    if (!ayat?.length) return;
    const audio = new Audio();
    st = { ayat, opt, audio, index: 0, offset: 0, real: [], playing: false, done: false, dragging: false };
    const mine = st;
    audio.onloadedmetadata = () => {
      if (st !== mine) return;
      if (Number.isFinite(audio.duration)) st.real[st.index] = audio.duration;
      if (st.offset) { audio.currentTime = Math.min(st.offset, audio.duration || st.offset); st.offset = 0; }
    };
    const finished = () => {
      if (st !== mine) return;
      if (st.index < st.ayat.length - 1) { go(st.index + 1); return; }
      /* انتهت السورة: ننتقل إلى التالية إن وُجدت، ويبدأ الشريط من جديد */
      const more = st.opt.next?.(st.ayat[st.index]);
      if (more?.length) { st.ayat = more; st.real = []; go(0); return; }
      st.done = true; setPlaying(false);
      el('.hz-status').textContent = 'انتهت التلاوة.';
      if (st.opt.button) st.opt.button.textContent = st.opt.label; /* يعود الزر ليعيد الاستماع */
    };
    audio.onended = finished;
    /* بقي صمت فقط: ننتقل دون انتظار نهاية الملف */
    audio.ontimeupdate = () => {
      if (st !== mine || !st.playing || audio.seeking || st.offset) return;
      const cut = cuts.get(url(st.ayat[st.index]));
      if (cut && audio.currentTime >= cut) { audio.pause(); finished(); }
    };
    audio.onerror = () => {
      if (st !== mine) return;
      setPlaying(false);
      el('.hz-status').textContent = 'تعذّر تحميل التلاوة. تحقّق من اتصال الإنترنت.';
    };
    if (opt.button) opt.button.textContent = 'إيقاف التلاوة';
    makeBar();
    loadTiming();
    go(Math.max(0, ayat.indexOf(opt.from)));
    loop();
  }

  function stop() {
    if (!st) return;
    const old = st; st = null;
    cancelAnimationFrame(frame);
    old.audio.pause(); old.audio.removeAttribute('src'); old.audio.load();
    clearMarks();
    sizeWatch?.disconnect(); sizeWatch = null; document.documentElement.style.removeProperty('--hz-bar-h');
    bar?.remove(); bar = null;
    document.body.classList.remove('husary-open');
    if (old.opt.button?.isConnected) old.opt.button.textContent = old.opt.label;
    old.opt.onStop?.();
  }

  window.HusaryPlayer = { play, stop, wrapWords, isFrom: button => !!st && !st.done && st.opt.button === button };
})();
