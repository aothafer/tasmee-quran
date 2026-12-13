/* تصحيح الإملاء والتشكيل. النص المرجعي: Tanzil Simple (لا يُعدَّل، يُقرأ فقط) */
(function (root) {
  const F = 'َ', D = 'ُ', I = 'ِ', S = 'ْ', SH = 'ّ';
  const VOWELS = 'ًٌٍَُِْ';
  const NAMES = { 'ً': 'فتحتين', 'ٌ': 'ضمتين', 'ٍ': 'كسرتين', [F]: 'فتحة', [D]: 'ضمة', [I]: 'كسرة', [S]: 'سكون' };
  const OPEN = { 'ࣰ': 'ً', 'ࣱ': 'ٌ', 'ࣲ': 'ٍ', 'ٗ': 'ً', 'ٞ': 'ٌ', 'ٖ': 'ٍ', 'ۡ': S };

  function parseWord(w) {
    w = w.replace(/[ࣰ-ࣲٖٗٞۡ]/g, c => OPEN[c])
         .replace(/ٱ/g, 'ا').replace(/ی/g, 'ي').replace(/ک/g, 'ك').normalize('NFC');
    const out = [];
    for (const c of w) {
      const last = out[out.length - 1];
      if (c >= 'ء' && c <= 'ي' && c !== 'ـ') out.push({ ch: c, v: '', sh: false, dag: false });
      else if (!last) continue;
      else if (c === SH) last.sh = true;
      else if (VOWELS.includes(c)) last.v = c;
      else if (c === 'ٰ') last.dag = true;
    }
    /* تنوين الفتح يُقبل على الحرف أو على الألف التي بعده */
    for (let i = 1; i < out.length; i++)
      if ((out[i].ch === 'ا' || out[i].ch === 'ى') && out[i].v === 'ً') { out[i - 1].v = 'ً'; out[i].v = ''; }
    return out;
  }
  const letters = u => u.map(x => x.ch).join('');
  function words(text) {
    return text.split(/\s+/).map(raw => ({ raw: raw.replace(/\u0670/g, '').replace(/[^ء-ٰٟٱیکࣰۡ-ࣲ]/g, ''), u: parseWord(raw) }))
      .filter(w => w.u.length);
  }
  function refWords(surah, ayah, simple) {
    let parts = simple.trim().split(/\s+/);
    if (ayah === 1 && surah !== 1 && surah !== 9) parts = parts.slice(4);
    return words(parts.join(' '));
  }
  function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
      row = next;
    }
    return row[b.length];
  }
  /* فروق إملائية مقبولة: الهمزة بأي شكل أو من غيرها، ة/ه/ت في آخر الكلمة، ى/ي، وألف الرسم العثماني (صلاة، العالمين) */
  const HAM = 'أإآؤئء', SEAT = 'اوىي';
  const CLS = ['اأإآ', 'وؤ', 'يىئ'];
  function looseChar(a, b, lastA, lastB) {
    if (a.ch === b.ch) return true;
    if (CLS.some(c => c.includes(a.ch) && c.includes(b.ch))) return true;
    if ((HAM.includes(a.ch) && (HAM + SEAT).includes(b.ch)) || (HAM.includes(b.ch) && (HAM + SEAT).includes(a.ch))) return true;
    if (lastA && lastB && 'ةهت'.includes(a.ch) && 'ةهت'.includes(b.ch) && (a.ch === 'ة' || b.ch === 'ة')) return true;
    if (a.dag && 'ويى'.includes(a.ch) && b.ch === 'ا') return true;
    return false;
  }
  function loose(r, u) {
    const n = r.length, m = u.length, ok = Array.from({ length: n + 1 }, () => Array(m + 1).fill(false));
    ok[0][0] = true;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      if (!ok[i][j]) continue;
      if (i < n && HAM.includes(r[i].ch)) ok[i + 1][j] = true;                   /* همزة منسية */
      if (j < m && u[j].ch === 'ء') ok[i][j + 1] = true;                          /* همزة زيادة وحدها */
      if (j < m && u[j].ch === 'ا' && i > 0 && r[i - 1].dag) ok[i][j + 1] = true; /* ألف زيادة بعد ألف خنجرية */
      if (i < n && j < m && looseChar(r[i], u[j], i === n - 1, j === m - 1)) ok[i + 1][j + 1] = true;
    }
    return ok[n][m];
  }
  /* مطابقة الحروف داخل الكلمة */
  function pairLetters(r, u) {
    const t = Array.from({ length: r.length + 1 }, () => Array(u.length + 1).fill(0));
    for (let i = r.length - 1; i >= 0; i--) for (let j = u.length - 1; j >= 0; j--)
      t[i][j] = r[i].ch === u[j].ch ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    const p = []; let i = 0, j = 0;
    while (i < r.length && j < u.length) {
      if (r[i].ch === u[j].ch) p.push([i++, j++]); else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
    }
    return p;
  }
  function harakat(r, u, ayahEnd) {
    const notes = [];
    /* لفظ الجلالة: بنحاسب على تشكيل الهاء بس، وباقي الكلمة تتكتب عادي من غير تشكيل */
    const allah = /^[وفبتك]?ا?لله$/.test(letters(r));
    for (const [i, j] of pairLetters(r, u)) {
      if (allah && i !== r.length - 1) continue;
      const a = r[i], b = u[j], n = r[i + 1], at = `حرف «${a.ch}» (رقم ${i + 1} في الكلمة)`;
      if (a.sh && !b.sh) notes.push(`${at}: ناقص شدة`);
      if (!a.sh && b.sh && i !== 0) notes.push(`${at}: شدة زيادة`);
      if (a.v === b.v) continue;
      if (!b.v) {
        if (!a.v || a.v === S) continue;
        const long = n && !n.v && !n.sh && ((a.v === F && (n.ch === 'ا' || n.ch === 'ى')) || (a.v === D && n.ch === 'و') || (a.v === I && n.ch === 'ي'));
        if (long || a.dag) continue;
        notes.push(`${at}: ناقص ${NAMES[a.v]}`);
      } else if (!a.v) {
        if (b.v === S || (i === 0 && a.ch === 'ا')) continue;
        notes.push(`${at}: ${NAMES[b.v]} زيادة`);
      } else {
        if (b.v === S && ayahEnd && i === r.length - 1) continue; /* الوقف على آخر الآية */
        notes.push(`${at}: المفروض ${NAMES[a.v]}، وإنت كتبت ${NAMES[b.v]}`);
      }
    }
    return notes;
  }
  function check(surah, ayah, simple, alts, typed, uthmani, um, opts) {
    const R = refWords(surah, ayah, simple);
    let T = words(typed);
    const bas = 'بسم الله الرحمن الرحيم';
    if (ayah === 1 && surah !== 1 && surah !== 9 && T.slice(0, 4).map(w => letters(w.u)).join(' ') === bas) T = T.slice(4);
    const rl = R.map(w => letters(w.u)), tl = T.map(w => letters(w.u));
    /* الرسم العثماني بيحذف ألفات كتير (العالمين، رزقناهم)، فكتابتها بالرسم ده مقبولة */
    const ut = uthmani && um ? uthmani.split(/\s+/) : [], uAlt = {};
    rl.forEach((l, i) => { const w = ut[um[i]]; if (w) { const p = letters(parseWord(w)); if (p && p !== l) uAlt[i] = p; } });
    const same = (i, s) => rl[i] === s || uAlt[i] === s || ((alts || {})[i] || []).includes(s);
    const n = R.length, m = T.length;
    const best = Array.from({ length: n + 1 }, () => Array(m + 1).fill(null));
    best[0][0] = { c: 0, early: 0 };
    /* عند تساوي كلفة التصحيح، اربط الكلمات المنطوقة بأسبق موضع مطابق.
       هذا يمنع إزاحة الكلمات المتكررة إلى آية أو موضع لاحق. */
    const relax = (i, j, c, op, pi, pj, early) => {
      const old=best[i][j], tie=best[pi][pj].early+early;
      if(!old||c<old.c-1e-9||(Math.abs(c-old.c)<1e-9&&tie<old.early))best[i][j]={c,early:tie,op,pi,pj};
    };
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      if (!best[i][j]) continue;
      const c = best[i][j].c;
      if (i < n && j < m) relax(i + 1, j + 1, c + (same(i, tl[j]) ? 0 : loose(R[i].u, T[j].u) ? 0.05 : 0.1 + 1.8 * Math.min(1, distance(rl[i], tl[j]) / Math.max(rl[i].length, tl[j].length))), 'pair', i, j, i);
      if (i < n && j + 1 < m && rl[i] === tl[j] + tl[j + 1]) relax(i + 1, j + 2, c, 'pair', i, j, i);
      if (i + 1 < n && j < m && rl[i] + rl[i + 1] === tl[j]) relax(i + 2, j + 1, c, 'pair', i, j, i + i + 1);
      if (i < n) relax(i + 1, j, c + 1, 'missing', i, j, 0);
      if (j < m) relax(i, j + 1, c + 1, 'extra', i, j, 0);
    }
    const items = [];
    for (let i = n, j = m; i || j;) {
      const s = best[i][j];
      const r = R.slice(s.pi, i), t = T.slice(s.pj, j);
      const want = r.map(w => w.raw).join(' '), got = t.map(w => w.raw).join(' ');
      const at = [...Array(i - s.pi).keys()].map(k => s.pi + k);
      if (s.op === 'missing') items.push({ type: 'missing', want });
      else if (s.op === 'extra') items.push({ type: 'extra', got });
      else {
        const ru = r.flatMap(w => w.u), tu = t.flatMap(w => w.u);
        const lettersOk = letters(ru) === letters(tu) || (r.length === 1 && same(s.pi, letters(tu)));
        const spellOk = !lettersOk && loose(ru, tu);
        if (!lettersOk && !spellOk) items.push({ type: 'wrong', want, got });
        else {
          const notes = opts && opts.noTashkeel ? [] : harakat(ru, tu, i === n); /* من غير تشكيل: الحروف بس */
          items.push(notes.length ? { type: 'tashkeel', want, got, notes } : { type: spellOk ? 'spelling' : 'ok', want, got });
        }
      }
      items[items.length - 1].at = at;
      i = s.pi; j = s.pj;
    }
    items.reverse();
    return { items, ok: items.every(x => x.type === 'ok' || x.type === 'spelling'), typed: T.map(w => w.raw) };
  }
  /* اختبار تشكيل كلمة واحدة من الآية */
  function checkWord(surah, ayah, simple, idx, typed) {
    const R = refWords(surah, ayah, simple), w = R[idx], tu = words(typed).flatMap(x => x.u);
    if (!tu.length) return { status: 'empty', want: w.raw };
    if (!(letters(w.u) === letters(tu) || loose(w.u, tu))) return { status: 'wrong', want: w.raw };
    const notes = harakat(w.u, tu, idx === R.length - 1);
    return { status: notes.length ? 'tashkeel' : 'ok', notes, want: w.raw };
  }
  root.Tasmee = { check, checkWord, refWords };
})(typeof window === 'undefined' ? globalThis : window);
