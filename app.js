(async function () {
  const app = document.getElementById('app');
  let Q;
  try { Q = window.QURAN_DATA || await (await fetch('quran.json')).json(); }
  catch (e) {
    document.body.classList.remove('welcome-pending', 'welcome-active', 'welcome-revealed');
    document.body.classList.add('setup-screen');
    app.innerHTML = '<section class="setup-panel"><h2>تعذّر تحميل بيانات المصحف</h2><p>تحقّق من اتصال الإنترنت ثم حاول مرة أخرى.</p><div class="row"><button type="button" class="main" id="retryQuranLoad">إعادة المحاولة</button><button type="button" id="resetQuranLoad">العودة للبداية</button></div></section>';
    document.getElementById('retryQuranLoad').addEventListener('click', () => location.reload());
    document.getElementById('resetQuranLoad').addEventListener('click', () => {
      try { sessionStorage.removeItem('tasmee-current-view-v1'); } catch (storageError) {}
      location.reload();
    });
    return;
  }
  const ar = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('tasmee')) || {}; } catch (e) { return {}; } },
    set(v) { try { localStorage.setItem('tasmee', JSON.stringify(v)); } catch (e) {} }
  };
  const h = (html) => { stopHusaryPlayback(); window.TasmeeRecorder?.stopPlayback(); mushafFollow = null; document.querySelector('[data-global-ayah-modal]')?.remove(); document.body.classList.remove('welcome-pending', 'welcome-active', 'welcome-revealed', 'setup-screen', 'recitation-screen', 'session-summary', 'notebook-screen', 'quran-screen'); app.innerHTML = '<section>' + html + '</section>'; Promise.resolve().then(saveAppState); };
  const $ = id => document.getElementById(id);
  const on = (id, fn) => { $(id).onclick = fn; };
  const suraAyat = s => Q.ayat.filter(a => a[0] === s);
  const pagesOf = s => [...new Set(suraAyat(s).map(a => a[2]))];
  const sessionPageAyat = (x, page) => (x.ayahRange || suraAyat(x.s)).filter(a => a[2] === page);
  const name = s => Q.names[s - 1];
  let session, dict = null, dictOff = null, smp = null, noLang = false, currentView='welcome', searchReturn='welcome';
  let reciteOverride = null, summaryPageIndex = 0;
  const smpReady = (async () => { try { if (window.claude) smp = await claude.use('sample'); } catch (e) {} })();
  const dictReady = (async () => { try { if (window.claude) dict = await claude.use('dictation'); } catch (e) {} })();
  /* حالة الميكروفون الحالية: تُستعمل لإظهار الزر على حقيقته عند الانتقال بين الآيات والصفحات، ويبدأ التسجيل الصوتي ويتوقف معه */
  let dictState = 'idle';
  const micLabel = s => s === 'idle' ? 'اتلُ بصوتك' : s === 'starting' ? 'جارٍ فتح الميكروفون…' : 'إيقاف التسجيل';
  dictReady.then(() => { if (dict) dict.onState(e => { dictState = e.state; window.TasmeeRecorder?.dictState(e.state); }); });
  const plain = t => String(t).replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '').replace(/ٱ/g, 'ا');
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const LABEL = { wrong: 'كلمة غير صحيحة', missing: 'كلمة ناقصة', extra: 'كلمة زائدة', tashkeel: 'خطأ في الضبط', ayah: 'الآية كاملة غير صحيحة', selected: 'موضع محدد من الآية', review: 'أُضيفت إلى دفتر المراجعة', spelling: 'إملاء فقط' };

  /* دفتر الأخطاء: يُحفظ في حساب المستخدمة، ونسخة على الجهاز للاحتياط */
  const book = new Map();
  let col = null, onBook = () => {};
  const saveLocal = () => { try { localStorage.setItem('tasmee-book', JSON.stringify([...book])); } catch (e) {} };
  try { JSON.parse(localStorage.getItem('tasmee-book') || '[]').forEach(([k, v]) => book.set(k, v)); } catch (e) {}
  const keyOf = m => { let x = 0; for (const c of m.type + '|' + (m.want || '') + '|' + (m.got || '')) x = (x * 31 + c.charCodeAt(0)) >>> 0; return `m${m.s}-${m.n}-${x.toString(36)}`; };
  async function push(k, v) {
    if (!col) return false;
    try { const { local, ...data } = v; await col.doc(k).set(data); delete v.local; saveLocal(); return true; }
    catch (e) { return false; }
  }
  /* ملاحظات الحفظ والمتشابهات: ملاحظة مرتبطة بآية أو أكثر، وتُحفظ في الحساب كما تُحفظ في الدفتر */
  const notes = new Map();
  let ncol = null;
  const saveNotes = () => { try { localStorage.setItem('tasmee-notes', JSON.stringify([...notes])); } catch (e) {} };
  try { JSON.parse(localStorage.getItem('tasmee-notes') || '[]').forEach(([k, v]) => notes.set(k, v)); } catch (e) {}
  async function pushNote(k, v) {
    if (!ncol) return false;
    try { const { local, ...d } = v; await ncol.doc(k).set(d); delete v.local; saveNotes(); return true; } catch (e) { return false; }
  }
  async function removeNote(k) {
    await ready;
    const v = notes.get(k);
    if (ncol && v && !v.local) { try { await ncol.doc(k).delete(); } catch (e) { return false; } }
    notes.delete(k); saveNotes(); return true;
  }
  const ready = (async () => {
    try {
      if (!window.claude) return;
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      const id = user && await user.id();
      if (!db || !id) return;
      const c = db.collection(`data/users/${id}/book/mistakes`);
      const snap = await c.get();
      col = c;
      const waiting = [...book].filter(([, v]) => v.local);
      book.clear();
      snap.docs.forEach(d => book.set(d.id, { ...d.data() }));
      waiting.forEach(([k, v]) => { book.set(k, v); push(k, v); });
      saveLocal(); onBook();
      try {
        const nc = db.collection(`data/users/${id}/book/notes`), ns = await nc.get();
        ncol = nc;
        const waitingN = [...notes].filter(([, v]) => v.local);
        notes.clear();
        ns.docs.forEach(d => notes.set(d.id, { ...d.data() }));
        waitingN.forEach(([k, v]) => { notes.set(k, v); pushNote(k, v); });
        saveNotes(); onBook();
      } catch (e) {}
    } catch (e) {}
  })();

  function addButton(slot, m) {
    const k = keyOf(m), b = document.createElement('button'), note = document.createElement('span');
    let justAdded = false;
    b.type = 'button'; b.className = 'add'; note.className = 'mute'; note.setAttribute('role', 'status');
    const wrap = document.createElement('div'); wrap.className = 'notewrap'; wrap.hidden = true;
    wrap.innerHTML = '<label>ملاحظة (يمكنك تركها فارغة إن أردت)<input type="text" maxlength="300" placeholder="مثلاً: بخلط بينها وبين آية كذا"></label><button type="button" class="alt">احفظ الملاحظة</button><span class="mute" role="status"></span>';
    const inp = wrap.querySelector('input'), sv = wrap.querySelector('button'), say = wrap.querySelector('span');
    sv.onclick = async () => {
      const v = book.get(k); if (!v) return;
      v.note = inp.value.trim(); saveLocal(); say.textContent = '';
      await ready;
      await push(k, v); say.textContent = 'تم حفظ الملاحظة.';
    };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); sv.onclick(); } };
    inp.onchange = () => sv.onclick();
    const paint = () => { if (book.has(k) && wrap.hidden) inp.value = book.get(k).note || ''; wrap.hidden = !book.has(k); b.textContent = book.has(k) ? (justAdded ? 'تمت الإضافة' : 'مضافة سابقًا') : m.type === 'review' ? 'إضافة الآية إلى دفتر المراجعة' : m.type === 'ayah' ? 'إضافة الآية إلى دفتر أخطائي' : 'إضافة إلى دفتر أخطائي'; b.setAttribute('aria-pressed', book.has(k)); };
    b.onclick = async () => {
      b.disabled = true; note.textContent = '';
      if (book.has(k)) { if (!await remove(k)) note.textContent = ' تعذّر حذفها. يُرجى المحاولة مرة أخرى.'; else justAdded = false; }
      else {
        const v = { ...m, at: Date.now(), local: true };
        justAdded = true;
        book.set(k, v); saveLocal(); paint();
        await ready;
        await push(k, v);
      }
      b.disabled = false; paint();
      if (book.has(k) && !wrap.hidden) { wrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); inp.focus({ preventScroll: true }); }
    };
    paint(); slot.append(b, note, wrap);
  }
  async function addEntry(m) {
    const k = keyOf(m); if (book.has(k)) return false;
    const v = { ...m, at: Date.now(), local: true };
    book.set(k, v); saveLocal(); await ready; await push(k, v); return true;
  }
  async function saveNoteEntry(ref, text) {
    if ([...notes.values()].some(v => v.text === text && v.refs && v.refs.length === 1 && v.refs[0] === ref)) return false;
    const k = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const v = { refs: [ref], text, at: Date.now(), upd: Date.now(), local: true };
    notes.set(k, v); saveNotes(); await ready; await pushNote(k, v); return true;
  }
  async function remove(k) {
    await ready;
    const v = book.get(k);
    if (col && v && !v.local) { try { await col.doc(k).delete(); } catch (e) { return false; } }
    book.delete(k); saveLocal(); return true;
  }

  /* رسالة تأكيد قصيرة فوق الصفحة الحالية، من غير ما نغيّر الشاشة اللي المستخدمة فيها */
  const toast = msg => {
    document.querySelector('.tasmee-toast')?.remove();
    const t = document.createElement('div'); t.className = 'tasmee-toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.append(t); setTimeout(() => t.remove(), 3200);
  };

  function openAyahSelector(s, n, target = 'both') {
    const ayah = Q.ayat.find(a => a[0] === s && a[1] === n);
    const text = ayah[3].replace(/[\s\u00a0]*[٠-٩]+$/u, '').trim();
    const words = text.split(/\s+/).filter(Boolean), selected = new Set();
    document.querySelector('.ayah-select-overlay')?.remove();
    const overlay = document.createElement('div'); overlay.className = 'ayah-select-overlay';
    overlay.innerHTML = `<section class="ayah-select-dialog" role="dialog" aria-modal="true" aria-labelledby="ayahSelectTitle" tabindex="-1">
      <div class="report-head"><div><h2 id="ayahSelectTitle">إضافة مواضع من الآية</h2><p class="mute">حدّد كلمة، أو كلمات متجاورة لتكوين عبارة.</p></div><button type="button" class="report-close" aria-label="إغلاق">×</button></div>
      <label class="whole-ayah-choice"><input type="checkbox" id="wholeAyahChoice">إضافة الآية كاملة</label>
      <div class="ayah-select-text mushaf" dir="rtl">${words.map((w,i) => `<button type="button" class="ayah-word-choice" data-word-index="${i}" aria-pressed="false">${w}</button>`).join(' ')}</div>
      <div class="ayah-select-selected"><h3>المواضع المحددة وملاحظاتها</h3><div id="selectedGroups"></div></div>
      <p class="mute ayah-select-status" id="ayahSelectStatus" role="status"></p>
      <div class="row ayah-select-actions"><button type="button" class="alt" id="selectionToErrors">إضافة المحدد إلى دفتر أخطائي</button><button type="button" class="main" id="selectionToNotes">إضافة المحدد إلى دفتر ملاحظاتي</button></div>
    </section>`;
    document.body.append(overlay);
    const dialog = overlay.querySelector('.ayah-select-dialog'), status = overlay.querySelector('#ayahSelectStatus');
    const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('.report-close').onclick = close;
    document.addEventListener('keydown', onKey); dialog.focus();
    if (target === 'errors') overlay.querySelector('#selectionToNotes').hidden = true;
    if (target === 'notes') overlay.querySelector('#selectionToErrors').hidden = true;
    const wholeBox = overlay.querySelector('#wholeAyahChoice');
    const groups = () => {
      if (wholeBox.checked) return [{ text, indexes: [], whole: true }];
      const ids = [...selected].sort((a,b) => a-b), out=[];
      ids.forEach(i => { const last=out[out.length-1]; if (last && i === last.indexes[last.indexes.length-1]+1) { last.indexes.push(i); last.text += ' ' + words[i]; } else out.push({ text: words[i], indexes: [i], whole: false }); });
      return out;
    };
    const drawGroups = () => {
      overlay.querySelectorAll('.ayah-word-choice').forEach(b => { const on=selected.has(+b.dataset.wordIndex); b.classList.toggle('is-selected',on); b.setAttribute('aria-pressed',String(on)); b.disabled=wholeBox.checked; });
      const gs=groups();
      overlay.querySelector('#selectedGroups').innerHTML = gs.length ? gs.map((g,i) => `<label class="selected-group"><span>${esc(g.text)}</span><textarea data-group-note="${i}" maxlength="500" placeholder="اكتب ملاحظة على هذا الموضع (اختياري)" aria-label="ملاحظة الموضع المحدد"></textarea></label>`).join('') : '<p class="mute">حدّد موضعًا من الآية، أو اختر الآية كاملة.</p>';
    };
    wholeBox.onchange = drawGroups;
    overlay.querySelectorAll('.ayah-word-choice').forEach(b => { b.onclick = () => { const i=+b.dataset.wordIndex; selected.has(i) ? selected.delete(i) : selected.add(i); drawGroups(); }; });
    drawGroups();
    overlay.querySelector('#selectionToErrors').onclick = async e => {
      const gs=groups(); if (!gs.length) { status.textContent='حدّد كلمة أو أكثر، أو اختر الآية كاملة.'; return; }
      e.currentTarget.disabled=true; let count=0;
      for (let i=0;i<gs.length;i++) { const g=gs[i],note=overlay.querySelector(`[data-group-note="${i}"]`)?.value.trim()||'',entry=g.whole?{s,n,type:'ayah',note}:{s,n,type:'selected',want:g.text,got:'',notes:['موضع محدد من الآية'],note};const key=keyOf(entry),old=book.get(key);if(old){if(note){old.note=note;old.at=Date.now();saveLocal();await ready;await push(key,old);}continue;}if(await addEntry(entry))count++; }
      close(); toast(count ? `أُضيف ${ar(count)} موضع إلى دفتر أخطائي.` : 'المواضع محددة سابقًا في دفتر أخطائي.');
    };
    overlay.querySelector('#selectionToNotes').onclick = async e => {
      const gs=groups(); if (!gs.length) { status.textContent='حدّد كلمة أو أكثر، أو اختر الآية كاملة.'; return; }
      e.currentTarget.disabled=true;
      let saved=0;
      for (let i=0;i<gs.length;i++) { const note=overlay.querySelector(`[data-group-note="${i}"]`)?.value.trim() || ''; if (await saveNoteEntry(`${s}:${n}`, `${gs[i].text}${note ? `\n${note}` : ''}`)) saved++; }
      close(); toast(saved ? 'تمت إضافة المواضع المحددة إلى دفتر ملاحظاتي.' : 'هذه المواضع موجودة من قبل في دفتر ملاحظاتك.');
    };
  }

  function openBulkAyahModal(inputAyat) {
    const ayats = [...new Map(inputAyat.filter(Boolean).map(a => [`${a[0]}:${a[1]}`, a])).values()].sort((a,b) => Q.ayat.indexOf(a)-Q.ayat.indexOf(b));
    if (!ayats.length) return;
    document.querySelector('.ayah-select-overlay')?.remove();
    const overlay = document.createElement('div'); overlay.className = 'ayah-select-overlay'; overlay.dataset.globalAyahModal = 'true';
    const verseWords = new Map(), whole = new Set();
    const refOf = a => `${a[0]}:${a[1]}`;
    ayats.forEach(a => verseWords.set(refOf(a), a[3].split(/\s+/).map((word, index) => ({word,index})).filter(x => /[ء-يٱ]/.test(x.word)).map(x => x.index)));
    overlay.innerHTML = `<section class="ayah-select-dialog bulk-ayah-dialog" role="dialog" aria-modal="true" aria-labelledby="bulkAyahTitle" tabindex="-1">
      <div class="report-head"><div><h2 id="bulkAyahTitle">إضافة ${countWord(ayats.length)} دفعة واحدة</h2><p class="mute">اختر الكلمات أو العبارات، واكتب ملاحظة لكل آية إن شئت.</p></div><button type="button" class="report-close" aria-label="إغلاق">×</button></div>
      <div class="bulk-ayah-list">${ayats.map(a=>{const ref=refOf(a), words=a[3].split(/\s+/).map((word,index)=>({word,index})).filter(x=>/[ء-يٱ]/.test(x.word));return `<article class="bulk-ayah-card" data-bulk-card="${ref}"><p class="mute">سورة ${esc(name(a[0]))}، الآية ${ar(a[1])} · الصفحة ${ar(a[2])}</p><label class="whole-ayah-choice"><input type="checkbox" data-bulk-whole="${ref}">تحديد الآية كاملة</label><div class="ayah-select-text bulk-ayah-words" dir="rtl">${words.map(x=>`<button type="button" class="ayah-word-choice" data-bulk-word="${ref}" data-word-index="${x.index}" aria-pressed="false">${esc(x.word)}</button>`).join(' ')}</div><label class="bulk-ayah-note-label">ملاحظة على هذه الآية<textarea data-bulk-note="${ref}" maxlength="1200" placeholder="يمكنك تركها فارغة"></textarea></label></article>`;}).join('')}</div>
      <p class="mute ayah-select-status" id="bulkAyahStatus" role="status"></p><div class="row ayah-select-actions"><button type="button" class="alt" id="bulkToErrors">إضافة المحدد إلى دفتر أخطائي</button><button type="button" class="main" id="bulkToNotes">إضافة المحدد إلى دفتر ملاحظاتي</button></div>
    </section>`;
    document.body.append(overlay);
    const dialog=overlay.querySelector('.bulk-ayah-dialog'),status=overlay.querySelector('#bulkAyahStatus');
    const close=()=>{overlay.remove();document.removeEventListener('keydown',onKey);};
    const onKey=e=>{if(e.key==='Escape')close();};
    overlay.querySelector('.report-close').onclick=close;
    overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
    document.addEventListener('keydown',onKey);dialog.focus();
    const selectedIndices=ref=>[...overlay.querySelectorAll(`[data-bulk-word="${ref}"][aria-pressed="true"]`)].map(b=>+b.dataset.wordIndex).sort((a,b)=>a-b);
    overlay.querySelectorAll('[data-bulk-word]').forEach(b=>b.onclick=()=>{const ref=b.dataset.bulkWord,all=verseWords.get(ref)||[];if(whole.has(ref))return;const on=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',String(on));b.classList.toggle('is-selected',on);});
    overlay.querySelectorAll('[data-bulk-whole]').forEach(box=>box.onchange=()=>{const ref=box.dataset.bulkWhole;box.checked?whole.add(ref):whole.delete(ref);overlay.querySelectorAll(`[data-bulk-word="${ref}"]`).forEach(b=>{b.setAttribute('aria-pressed',String(box.checked));b.classList.toggle('is-selected',box.checked);b.disabled=box.checked;});});
    const groupsFor=(a)=>{const ref=refOf(a),ids=whole.has(ref)?(verseWords.get(ref)||[]):selectedIndices(ref),words=a[3].split(/\s+/),groups=[];ids.forEach(i=>{const last=groups[groups.length-1];if(last&&i===last.indexes[last.indexes.length-1]+1){last.indexes.push(i);last.text+=' '+words[i];}else groups.push({indexes:[i],text:words[i]});});return groups;};
    overlay.querySelector('#bulkToErrors').onclick=async e=>{const button=e.currentTarget;button.disabled=true;let added=0;const saveEntry=async entry=>{const key=keyOf(entry),old=book.get(key);if(old){if(entry.note&&!old.note){old.note=entry.note;old.at=Date.now();saveLocal();await ready;await push(key,old);}return false;}return addEntry(entry);};for(const a of ayats){const ref=refOf(a),note=overlay.querySelector(`[data-bulk-note="${ref}"]`).value.trim(),groups=groupsFor(a);if(!groups.length){if(await saveEntry({s:a[0],n:a[1],type:'ayah',note}))added++;}else for(const g of groups){if(await saveEntry({s:a[0],n:a[1],type:'selected',want:g.text,got:'',notes:['موضع محدد من الآية'],note}))added++;}}close();toast(added?`أُضيف ${ar(added)} موضع إلى دفتر أخطائي.`:'المواضع موجودة من قبل في دفتر أخطائك.');};
    overlay.querySelector('#bulkToNotes').onclick=async e=>{const button=e.currentTarget;button.disabled=true;let added=0;for(const a of ayats){const ref=refOf(a),key='n'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),v={refs:[ref],marks:{[ref]:selectedIndices(ref)},text:overlay.querySelector(`[data-bulk-note="${ref}"]`).value.trim(),at:Date.now(),upd:Date.now(),local:true};notes.set(key,v);saveNotes();await ready;if(await pushNote(key,v))added++;else added++;}close();toast(`أُضيفت ${ar(added)} آية إلى دفتر ملاحظاتك.`);};
  }

  /* يلوّن مواضع الخطأ من دون إحاطة الكلمات بأقواس */
  function marked(uthmani, um, items) {
    const tokens = uthmani.split(/(\s+)/), words = [];
    tokens.forEach((t, i) => { if (/[\u0621-\u064A\u0671]/.test(t)) words.push(i); });
    const state = words.map(() => ({ type: '', typed: [] })), extra = {};
    let last = -1;
    items.forEach(it => {
      if (it.type === 'extra') { (extra[last] = extra[last] || []).push(it.got); return; }
      [...new Set(it.at.map(r => um[r]))].forEach(w => {
        last = w;
        if (it.type === 'ok') return;
        if (it.type === 'spelling') { if (!state[w].type) state[w].type = 'spell'; return; }
        const st = state[w];
        if (it.type !== 'tashkeel') st.type = 'wrong'; else if (!st.type) st.type = 'tashkeel';
      });
      if (it.type === 'wrong' || it.type === 'tashkeel' || it.type === 'spelling') state[um[it.at[0]]].typed.push(it.got);
    });
    const added = w => (extra[w] || []).map(g => ` <span class="wrong" aria-label="كلمة زائدة">${esc(g)}</span> `).join('');
    return added(-1) + tokens.map((t, i) => {
      const w = words.indexOf(i);
      if (w < 0) return t;
      const st = state[w];
      if (!st.type) return t + added(w);
      return `<span class="${st.type}">${t}</span>` + added(w);
    }).join('');
  }

  function recordSessionResult(a, ok, items, spoken, causes) {
    const x = session, previous = x.results.get(a) || { items: [], causes: [], spoken: '' };
    const badItems = ok ? [] : items;
    if (!ok && !x.errors.includes(a)) x.errors.push(a);
    const merged = [...previous.items];
    for (const item of badItems) {
      const key = `${item.type}|${item.want || ''}|${item.got || ''}`;
      if (!merged.some(old => `${old.type}|${old.want || ''}|${old.got || ''}` === key)) merged.push(item);
    }
    x.results.set(a, {
      ok, hadError: previous.hadError || !ok,
      items: merged,
      spoken: !ok ? spoken : previous.spoken,
      causes: [...new Set([...previous.causes, ...(!ok ? causes : [])])]
    });
  }

  /* آيات الصفحة الحالية: في مراجعة الدفتر تأتي من المجموعات المحددة، وفي الورد العادي من السورة */
  function setPageList(x) {
    if (x.groups) { x.list = x.groups[x.pi]; x.s = x.list[0][0]; }
    else x.list = sessionPageAyat(x, x.pages[x.pi]);
  }

  function reviewSession(list, targets, choice) {
    const voice = !!store.get().voice && !choice.tashkeel;
    session = { s: list[0][0], all: [], list, pages: [0], pi: 0, ai: 0, first: 0, total: 0, review: [], errors: [], forgot: [], results: new Map(), mixed: true, reviewOnly: true, voice, tashkeel: choice.tashkeel && !voice };
    if (!choice.whole) { recite(); return; }
    /* بمقدار صفحة: مراجعة متصلة في كل سورة من أول خطأ إلى آخر خطأ، وتدخل فيها الصفحات التي بينهما ولو خلت من الخطأ.
       وإذا كان في صفحة البداية أو النهاية خطآن فأكثر أُخذت من أولها أو إلى آخرها. */
    const count = page => targets.filter(a => a[2] === page).length;
    list = [...new Set(targets.map(a => a[0]))].flatMap(sura => {
      const ayat = suraAyat(sura), wrong = targets.filter(a => a[0] === sura), first = wrong[0], last = wrong.at(-1);
      const from = count(first[2]) >= 2 ? ayat.findIndex(a => a[2] === first[2]) : ayat.indexOf(first);
      const to = count(last[2]) >= 2 ? ayat.findLastIndex(a => a[2] === last[2]) : ayat.indexOf(last);
      return ayat.slice(from, to + 1);
    });
    const groups = new Map();
    list.forEach(a => { const key = `${a[0]}:${a[2]}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(a); });
    Object.assign(session, { whole: true, mixed: false, groups: [...groups.values()], pages: [...groups.values()].map(g => g[0][2]) });
    setPageList(session);
    pageWhole();
  }

  /* قبل إعادة تسميع آيات الدفتر: يختار المستخدم طريقة التلاوة وشكلها */
  function askReviewChoice(list, targets) {
    const overlay = document.createElement('div');
    overlay.className = 'ayah-action-backdrop review-choice';
    overlay.innerHTML = `<section class="ayah-action-dialog" role="dialog" aria-modal="true" aria-labelledby="reviewChoiceTitle">
      <header class="ayah-action-head"><h2 id="reviewChoiceTitle">كيف تريد تسميع الآيات؟</h2><button type="button" class="alt" data-close>إغلاق</button></header>
      <label>طريقة التلاوة<select id="reviewTash"><option value="" selected disabled>اختر طريقة التلاوة</option><option value="1">بالضبط (الحروف وتشكيل الكلمات)</option><option value="0">بدون الضبط (الكلمات فقط)</option></select></label>
      <label>شكل التلاوة<select id="reviewView"><option value="" selected disabled>اختر مقدار التلاوة</option><option value="0">بمقدار آية</option><option value="1">بمقدار صفحة</option></select></label>
      <button type="button" class="main review-choice-start" data-start disabled>ابدأ التلاوة</button>
    </section>`;
    document.body.append(overlay);
    const tash = overlay.querySelector('#reviewTash'), view = overlay.querySelector('#reviewView'), start = overlay.querySelector('[data-start]');
    tash.onchange = view.onchange = () => { start.disabled = !(tash.value && view.value); };
    overlay.onclick = e => {
      if (e.target === overlay || e.target.closest('[data-close]')) overlay.remove();
      else if (e.target.closest('[data-start]')) { overlay.remove(); reviewSession(list, targets, { tashkeel: tash.value === '1', whole: view.value === '1' }); }
    };
    tash.focus();
  }

  let juzShown = null, noteJuzShown = null, noteSuraShown = 0, nbPage = 0;
  let mistakeSearchState = { q: '', hits: [], more: 30, selected: null, note: '', message: '' };
  const suOpen = new Set();
  let notebookSura = null;
  /* «يوجد خطأ واحد» و«فيها خطآن»… */
  const mistakeCount = (n, lead) => `${lead} ${n === 1 ? 'خطأ واحد' : n === 2 ? 'خطآن' : n % 100 >= 3 && n % 100 <= 10 ? `${ar(n)} أخطاء` : `${ar(n)} خطأً`}`;
  const noteCount = n => `توجد ${n === 1 ? 'ملاحظة واحدة' : n === 2 ? 'ملاحظتان' : n % 100 >= 3 && n % 100 <= 10 ? `${ar(n)} ملاحظات` : `${ar(n)} ملاحظةً`}`;
  /* نافذة مربعة: رأس ثابت، ومحتوى يُمرَّر، وأزرار في الأسفل */
  function squareDialog() {
    const overlay = document.createElement('div');
    overlay.className = 'note-modal-backdrop square-backdrop'; overlay.dataset.globalAyahModal = 'true';
    overlay.innerHTML = '<section class="note-modal square-dialog" role="dialog" aria-modal="true" aria-labelledby="squareTitle"></section>';
    document.body.append(overlay);
    const box = overlay.firstChild, close = () => { stopHusaryPlayback(); overlay.remove(); };
    overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('.note-modal-close')) close(); });
    return { box, close, fill(head, body, foot) { box.innerHTML = `<header class="square-head">${head}<button type="button" class="note-modal-close" aria-label="إغلاق">×</button></header><div class="square-body">${body}</div><footer class="square-foot">${foot}</footer>`; } };
  }

  function notebook() {
    currentView='mistakes';
    stopDict();
    const items = [...book].sort((a,b) => a[1].s - b[1].s || a[1].n - b[1].n);
    const ayahOf = m => Q.ayat.find(a => a[0] === +m.s && a[1] === +m.n);
    const juzOf = m => ayahOf(m)?.[7] || 0;
    const allJuz = Array.from({length:30}, (_,i) => i+1);
    const inJuz = juzShown === null ? [] : items.filter(([,m]) => !juzShown || juzOf(m) === juzShown);
    const suras = [...new Set(inJuz.map(([,m]) => +m.s))].sort((a,b) => a-b);
    const suraCards = suras.map(s => `<button type="button" class="nc note-open-card sura-card" data-sura-open="${s}"><span class="nno">${ar(s)}</span><span class="sura-card-text"><b>سورة ${name(s)}</b><small>${mistakeCount(inJuz.filter(([,m]) => +m.s === s).length, 'يوجد')}</small></span><span class="note-open-arrow" aria-hidden="true">←</span></button>`).join('');
    const searchResults = mistakeSearchState.hits.length ? `<ul class="book">${mistakeSearchState.hits.slice(0,mistakeSearchState.more).map(a => { const ref=`${a[0]}:${a[1]}`; return `<li><button type="button" class="resbtn" data-mistake-result="${ref}"><b>سورة ${name(a[0])}، الآية ${ar(a[1])}</b><span class="mushaf sm">${hl(a, mistakeSearchState.q ? norm(mistakeSearchState.q).split(' ') : [])}</span></button></li>`; }).join('')}</ul>${mistakeSearchState.hits.length>mistakeSearchState.more?'<div class="row"><button type="button" class="alt" id="mistakeSearchMore">اعرض مزيدًا من الآيات</button></div>':''}` : (mistakeSearchState.q ? '<p class="mute">لم يُعثر على آية مطابقة.</p>' : '');
    const selectedAyah = mistakeSearchState.selected ? ayahBy(mistakeSearchState.selected) : null;
    const addSelected = selectedAyah ? `<div class="manual-ayah"><p class="mushaf">${selectedAyah[3]}</p><p class="mute">سورة ${name(selectedAyah[0])}، الآية ${ar(selectedAyah[1])}</p><label>ملاحظة على الآية (يمكنك تركها فارغة إن أردت)<textarea id="manualMistakeNote" maxlength="500">${esc(mistakeSearchState.note)}</textarea></label><button type="button" class="main" id="manualMistakeSave">إضافة إلى دفتر أخطائي</button></div>` : '';
    const juzOptions = `<option value="" disabled ${juzShown===null?'selected':''}>اختر الجزء</option><option value="0">كل الأجزاء</option>${allJuz.map(j=>`<option value="${j}">الجزء ${ar(j)}</option>`).join('')}`;
    h(`<button type="button" class="book-back" id="bookBack" aria-label="رجوع">←</button><h2>عدد أخطائي: ${ar(items.length)}</h2><div class="book-columns"><section class="book-column mistake-column"><label class="book-filter">اختر الجزء<select id="juz">${juzOptions}</select></label>${juzShown===null?'':suras.length?`<div class="ncs sura-cards">${suraCards}</div><div class="book-bottom-action"><button type="button" class="main" id="replayAll">${juzShown?'تسميع أخطاء الجزء كلها':'تسميع أخطائي كلها'}</button></div>`:'<p class="mute">لا توجد أخطاء في هذا الجزء.</p>'}</section><section class="book-column mistake-search-column"><div class="search-card"><h2>ابحث عن آية لإضافتها</h2><div class="notewrap"><label>كلمات من الآية<input id="mistakeSearchQ" autocomplete="off" placeholder="اكتب كلمات من الآية"></label><button type="button" class="main" id="mistakeSearchGo">ابحث</button></div><p class="mute" id="mistakeSearchMsg" role="status">${esc(mistakeSearchState.message)}</p>${searchResults}${addSelected}</div></section></div>`);
    document.body.classList.add('notebook-screen'); $('juz').value=juzShown===null?'':String(juzShown); $('mistakeSearchQ').value=mistakeSearchState.q; $('mistakeSearchQ').oninput=()=>{mistakeSearchState.q=$('mistakeSearchQ').value;}; $('juz').onchange=()=>{juzShown=$('juz').value===''?null:+$('juz').value;nbPage=0;notebook();}; on('bookBack',setup);
    $('mistakeSearchGo').onclick = () => { mistakeSearchState.q=$('mistakeSearchQ').value.trim(); const result=searchQuran(mistakeSearchState.q); mistakeSearchState.more=30; mistakeSearchState.hits=result ? result.hits : []; mistakeSearchState.selected=null; mistakeSearchState.message=result ? `عُثر على ${countWord(result.hits.length)}.` : 'أدخل كلمتين على الأقل للبحث.'; notebook(); };
    app.querySelectorAll('[data-mistake-result]').forEach(b => { b.onclick = () => { mistakeSearchState.selected=b.dataset.mistakeResult; mistakeSearchState.note=''; notebook(); }; });
    if ($('manualMistakeNote')) $('manualMistakeNote').oninput = () => { mistakeSearchState.note=$('manualMistakeNote').value; };
    if ($('mistakeSearchMore')) $('mistakeSearchMore').onclick = () => { mistakeSearchState.more += 30; notebook(); };
    if ($('manualMistakeSave')) $('manualMistakeSave').onclick = async () => { const a=selectedAyah; if(!a)return; const entry={s:a[0],n:a[1],type:'ayah',note:mistakeSearchState.note.trim()}, key=keyOf(entry), old=book.get(key); if(old){old.note=entry.note;saveLocal();await ready;await push(key,old);}else await addEntry(entry); juzShown = juzShown === 0 ? 0 : a[7]; mistakeSearchState.message='أُضيفت الآية إلى دفتر أخطائك.'; mistakeSearchState.selected=null; notebook(); };
    const replay = (list, targets) => { const sorted=items=>[...new Set(items)].filter(Boolean).sort((a,b)=>Q.ayat.indexOf(a)-Q.ayat.indexOf(b)), unique=sorted(list); if(unique.length) askReviewChoice(unique, sorted(targets)); };
    const focusedReplay = targets => {
      const ordered=[...new Set(targets)].sort((a,b)=>Q.ayat.indexOf(a)-Q.ayat.indexOf(b)), runs=[];
      ordered.forEach(a => { const run=runs[runs.length-1]; if(run && a[0]===run.at(-1)[0] && Q.ayat.indexOf(a)===Q.ayat.indexOf(run.at(-1))+1) run.push(a); else runs.push([a]); });
      const list=[], seen=new Set();
      runs.forEach(run => [...ctxAyat(run[0],3),...run].forEach(a=>{const ref=`${a[0]}:${a[1]}`;if(!seen.has(ref)){seen.add(ref);list.push(a);}}));
      replay(list, ordered);
    };
    const replayAll = targets => {
      const pages = new Map(), list = [];
      targets.forEach(a => pages.set(a[2], [...(pages.get(a[2]) || []), a]));
      pages.forEach(group => { if (group.length >= 2) list.push(...Q.ayat.filter(a => a[2] === group[0][2])); else list.push(...ctxAyat(group[0], 3), group[0]); });
      replay(list, targets);
    };
    const ayatOf = entries => [...new Set(entries.map(([,m]) => ayahOf(m)).filter(Boolean))].sort((a,b) => Q.ayat.indexOf(a) - Q.ayat.indexOf(b));
    if ($('replayAll')) on('replayAll', () => replayAll(ayatOf(inJuz)));
    app.querySelectorAll('[data-sura-open]').forEach(b => { b.onclick = () => openSuraMistakes(+b.dataset.suraOpen); });

    /* نافذة السورة: صفحاتها التي فيها أخطاء، ثم آيات الصفحة وأخطاؤها. والتحديد يبقى عند التنقل بين الصفحات */
    function openSuraMistakes(sura, startPage = null, picked = new Set()) {
      const entries = () => [...book].filter(([,m]) => +m.s === sura && (!juzShown || juzOf(m) === juzShown)).sort((a,b) => a[1].n - b[1].n);
      let page = startPage;
      const dialog = squareDialog();
      const pickedAyat = () => [...picked].map(ayahBy).filter(Boolean).sort((a,b) => Q.ayat.indexOf(a) - Q.ayat.indexOf(b));
      const syncPicked = () => {
        const n = picked.size, play = dialog.box.querySelector('[data-listen]');
        dialog.box.querySelectorAll('[data-recite], [data-listen]').forEach(x => { x.disabled = !n; });
        const recite = dialog.box.querySelector('[data-recite]');
        if (recite) recite.textContent = n ? `تسميع المحدد (${ar(n)})` : 'تسميع المحدد';
        if (play && !window.HusaryPlayer?.isFrom(play)) play.textContent = 'الاستماع إلى المحدد';
        const all = dialog.box.querySelector('[data-pick-all]'), boxes = [...dialog.box.querySelectorAll('[data-pick-verse]')];
        if (all) all.checked = boxes.length > 0 && boxes.every(x => x.checked);
      };
      const draw = () => {
        stopHusaryPlayback();
        const list = entries();
        if (!list.length) { dialog.close(); notebook(); return; }
        const byPage = new Map();
        list.forEach(([k,m]) => { const a = ayahOf(m); if (a) byPage.set(a[2], [...(byPage.get(a[2]) || []), [k,m]]); });
        if (page !== null && !byPage.has(page)) page = null;
        const actions = '<button type="button" class="main" data-recite>تسميع المحدد</button><button type="button" class="alt" data-listen>الاستماع إلى المحدد</button>';
        if (page === null) {
          dialog.fill(`<h2 id="squareTitle">سورة ${name(sura)}</h2><p class="mute">${mistakeCount(list.length, 'يوجد')}</p>`,
            `<div class="page-cards">${[...byPage].sort((a,b) => a[0] - b[0]).map(([p, items]) => `<button type="button" class="page-card" data-page="${p}"><span><b>الصفحة ${ar(p)}</b><small>${mistakeCount(items.length, 'فيها')}</small></span><span class="page-card-go">أظهر الأخطاء ←</span></button>`).join('')}</div>`,
            `${picked.size ? actions : ''}<button type="button" class="alt" data-all>تسميع أخطاء السورة كلها</button>`);
        } else {
          const verses = new Map();
          byPage.get(page).forEach(([k,m]) => { const ref = `${m.s}:${m.n}`; verses.set(ref, [...(verses.get(ref) || []), [k,m]]); });
          const cards = [...verses].map(([ref, items]) => {
            const a = ayahBy(ref);
            const rows = items.map(([k,m]) => {
              const whole = m.type === 'ayah' || m.type === 'review';
              const text = whole ? LABEL[m.type] : m.type === 'extra' ? `كلمة زائدة: ${esc(m.got||'')}` : m.type === 'missing' ? `كلمة ناقصة: ${esc(m.want||'')}` : m.type === 'wrong' ? `قلت «${esc(m.got||'')}» بدل «${esc(m.want||'')}»` : m.type === 'selected' ? `موضع محدد: ${esc(m.want||'')}` : m.type === 'tashkeel' ? `ضبط «${esc(m.want||'')}» يحتاج إلى مراجعة` : LABEL[m.type] || 'موضع للمراجعة';
              return `<li class="mistake-detail" data-key="${esc(k)}"><span>${text}</span>${m.note ? `<p class="mute">ملاحظتي: ${esc(m.note)}</p>` : ''}<div class="mistake-tools"><button type="button" data-act="note">${m.note ? 'تعديل الملاحظة' : 'إضافة ملاحظة'}</button><button type="button" data-act="del">حذف هذا الموضع</button></div></li>`;
            }).join('');
            return `<article class="mistake-verse"><label class="mistake-pick"><input type="checkbox" data-pick-verse="${ref}" ${picked.has(ref) ? 'checked' : ''}>الآية ${ar(a[1])}</label><p class="mushaf">${a[3]}</p><ul class="mistake-details">${rows}</ul></article>`;
          }).join('');
          dialog.fill(`<h2 id="squareTitle">سورة ${name(sura)} · الصفحة ${ar(page)}</h2><label class="mistake-select-all"><input type="checkbox" data-pick-all>تحديد آيات الصفحة كلها</label>`,
            cards, `${actions}<button type="button" class="alt" data-back>رجوع إلى الصفحات</button>`);
        }
        syncPicked();
      };
      dialog.box.onchange = e => {
        const one = e.target.closest('[data-pick-verse]');
        if (one) one.checked ? picked.add(one.dataset.pickVerse) : picked.delete(one.dataset.pickVerse);
        else if (e.target.closest('[data-pick-all]')) dialog.box.querySelectorAll('[data-pick-verse]').forEach(x => { x.checked = e.target.checked; x.checked ? picked.add(x.dataset.pickVerse) : picked.delete(x.dataset.pickVerse); });
        syncPicked();
      };
      dialog.box.onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.page) { page = +b.dataset.page; draw(); }
        else if (b.hasAttribute('data-back')) { page = null; draw(); }
        else if (b.hasAttribute('data-all')) { stopHusaryPlayback(); replayAll(ayatOf(entries())); }
        else if (b.hasAttribute('data-recite')) { stopHusaryPlayback(); focusedReplay(pickedAyat()); }
        else if (b.hasAttribute('data-listen')) {
          if (window.HusaryPlayer?.isFrom(b)) stopHusaryPlayback();
          else playHusaryAyat(pickedAyat(), b, null, { onStop: () => { if (b.isConnected) b.textContent = 'الاستماع إلى المحدد'; } });
        } else if (b.dataset.act) {
          const li = b.closest('[data-key]'), k = li.dataset.key;
          const reopen = () => { const at = page; dialog.close(); notebook(); if ([...book].some(([,m]) => +m.s === sura && (!juzShown || juzOf(m) === juzShown))) notebookSura(sura, at, picked); };
          if (b.dataset.act === 'note') {
            if (li.querySelector('.notewrap')) return;
            const w = document.createElement('div'); w.className = 'notewrap'; w.innerHTML = '<input type="text" maxlength="300" aria-label="الملاحظة"><button type="button" class="main">احفظ</button>';
            const inp = w.querySelector('input'); inp.value = book.get(k).note || '';
            w.querySelector('button').onclick = async ev => { ev.stopPropagation(); const v = book.get(k); v.note = inp.value.trim(); saveLocal(); await ready; await push(k, v); reopen(); };
            li.append(w); inp.focus();
          } else if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'اضغط مرة أخرى للتأكيد'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'حذف هذا الموضع'; } }, 4000); }
          else { b.disabled = true; if (await remove(k)) reopen(); else { b.disabled = false; b.textContent = 'تعذّر الحذف.'; } }
        }
      };
      draw();
    }
    notebookSura = openSuraMistakes;
  }


  /* المصحف: صفحات بالرسم العثماني، بحث بالإملاء العادي، ولوحة لكل آية */
  const norm = t => plain(t).replace(/[أإآ]/g, 'ا').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ء/g, '').replace(/[^ء-ي\s]/g, '').replace(/\s+/g, ' ').trim();
  let sidx = null;
  const searchIndex = () => sidx || (sidx = Q.ayat.map(a => { const n = norm(plainText(a)); return { a, n, l: n.replace(/ا/g, '') }; }));
  function searchQuran(raw) {
    const q = norm(raw); if (q.length < 2) return null;
    const ix = searchIndex(), ws = q.split(' ');
    const attempt = (key, qq) => {
      const w = qq.split(' ');
      let r = ix.filter(x => x[key].includes(qq));
      if (!r.length && w.length > 1) r = ix.filter(x => w.every(t => x[key].includes(t)));
      return r;
    };
    let r = attempt('n', q);
    if (!r.length) r = attempt('l', q.replace(/ا/g, '').replace(/\s+/g, ' '));
    return { q, ws, hits: r.map(x => x.a) };
  }
  const hl = (a, ws) => wordsOf(a).map(w => { const n = norm(w), l = n.replace(/ا/g, ''); return ws.some(t => n.includes(t) || (t.replace(/ا/g, '') && l.includes(t.replace(/ا/g, '')))) ? `<span class="diff">${esc(w)}</span>` : esc(w); }).join(' ');
  const bism = Q.ayat[0][3].replace(/\s*[٠-٩]+\s*$/, '');
  let rd = { page: 1, q: '', res: null, more: 50, sel: null };
  let mushafSelecting = false, mushafSelectedRefs = new Set();

  function leaveSearch() {
    rd.res=null;
    if(searchReturn==='welcome')welcome();
    else if(searchReturn==='setup')setup();
    else if(searchReturn==='mistakes')notebook();
    else if(searchReturn==='notes')notesView();
    else if(searchReturn==='recitation'){if(session?.whole)pageWhole();else recite();}
    else if(searchReturn==='summary')summary();
    else mushafView();
  }

  /* صفحة البحث: مستقلة عن صفحة المصحف */
  function searchView(opt = {}) {
    currentView='search';
    stopDict();
    h(`<div class="quran-workspace search-workspace"><section class="quran-search-pane"><div class="search-card">
      <button type="button" class="alt quran-back-arrow" id="qBack" aria-label="عودة إلى الصفحة السابقة">←</button>
      <h2>البحث في القرآن</h2>
      <div class="notewrap"><label>ابحث بالرسم الإملائي المعتاد (دون ضبط)<input id="rQ" autocomplete="off" placeholder="مثال: الصلاة، يؤمنون، الرحمن الرحيم"></label><button class="main" id="rFind">ابحث</button></div>
      <p class="mute" id="rStatus" role="status">${esc(opt.msg || '')}</p>
      </div></section><section class="quran-results-pane"><div id="rBody"></div></section></div>`);
    document.body.classList.add('quran-screen');
    $('rQ').value = rd.q;
    const draw = () => {
      const r = rd.res, body = $('rBody'); if (!r) { body.innerHTML = ''; return; }
      const shown = r.hits.slice(0, rd.more);
      body.innerHTML = `<p class="verdict">${r.hits.length ? `عُثر على ${ar(r.hits.length)} ${r.hits.length > 2 && r.hits.length < 11 ? 'آيات' : 'آية'}` : 'لم يُعثر على آية تتضمن هذه الكلمات.'}</p>
        ${r.hits.length ? '<p class="mute">اضغط على آية لعرض تفسيرها وخيارات الدفاتر.</p>' : '<p class="mute">حاول كلمة أقصر، أو كلمة واحدة.</p>'}
        <ul class="book">${shown.map(a => `<li><button type="button" class="resbtn" data-r="${a[0]}:${a[1]}"><b>سورة ${name(a[0])}، الآية ${ar(a[1])} (صفحة ${ar(a[2])})</b><span class="mushaf sm">${hl(a, r.ws)}</span></button></li>`).join('')}</ul>
        ${r.hits.length > shown.length ? '<div class="row"><button class="alt" id="rMore">عرض ٥٠ نتيجة أخرى</button></div>' : ''}`;
      body.querySelectorAll('[data-r]').forEach(b => { b.onclick = () => { rd.sel=b.dataset.r; openPanel(rd.sel,'search'); }; });
      if ($('rMore')) $('rMore').onclick = () => { rd.more += 50; draw(); };
    };
    const find = () => { rd.q = $('rQ').value; const r = searchQuran(rd.q); rd.res = r; rd.more = 50; if (!r) { $('rBody').innerHTML = '<p class="mute">أدخل كلمتين على الأقل، على ألا يقل كل منهما عن حرفين.</p>'; return; } draw(); };
    $('rFind').onclick = find; $('rQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); find(); } };
    on('qBack', leaveSearch);
    draw();
  }

  function mushafView(opt) {
    currentView='mushaf';
    stopDict();
    if (!opt?.keepSelection) { mushafSelecting=false; mushafSelectedRefs.clear(); }
    if (opt && opt.ref) { const a=ayahBy(opt.ref); rd.page=a[2]; rd.sel=opt.ref; rd.res=null; }
    rd.page=Math.min(604,Math.max(1,rd.page));
    try { store.set({ ...store.get(), rpage:rd.page }); } catch(e) {}
    const onPage=Q.ayat.filter(a=>a[2]===rd.page), noted=new Set([...notes.values()].flatMap(v=>v.refs||[]));
    h(`<div class="quran-workspace"><section class="quran-search-pane"><div class="search-card"><h2>البحث في القرآن</h2><div class="notewrap"><label>كلمات من الآية<input id="mushafSearchQ" autocomplete="off" placeholder="اكتب كلمات من الآية"></label><button type="button" class="main" id="mushafSearchGo">ابحث</button></div><p class="mute" id="mushafSearchMsg" role="status"></p><div id="mushafSearchResults"></div></div></section><section class="quran-reader-pane"><div class="quran-reader-top"><button type="button" class="alt quran-back-arrow" id="rBack" aria-label="رجوع">←</button><button type="button" class="alt" id="mushafSurahAudio">الاستماع إلى الحصري</button><button type="button" class="alt" id="mushafSelectMode" aria-pressed="false">تحديد آيات</button></div><div class="quran-selection-tools" id="mushafSelectionTools" hidden><span id="mushafSelectionCount" class="mute">لم تُحدَّد آيات</span><button type="button" class="main" id="mushafQuizSelected" disabled>اختبار الآيات المحددة</button><button type="button" class="alt" id="mushafListenSelected" disabled>الاستماع للآيات المحددة (الحصري)</button><button type="button" class="alt" id="mushafCancelSelection">إلغاء التحديد</button></div><div class="quran-page-tools"><label>السورة<select id="rSura">${Q.names.map((nm,i)=>`<option value="${i+1}">${ar(i+1)}. ${nm}</option>`).join('')}</select></label><label>رقم الصفحة<input id="rPg" inputmode="numeric" autocomplete="off" value="${ar(rd.page)}"></label><button type="button" class="alt" id="rGo">انتقل</button></div><div id="mushafPage" class="summary-page mushaf-reader-page"></div><div class="summary-page-controls quran-page-controls"><button type="button" class="nav" id="pagePrev" aria-label="الصفحة السابقة">←</button><span class="mute" id="pageLabel"></span><button type="button" class="nav" id="pageNext" aria-label="الصفحة التالية">→</button></div></section></div><div id="ayahActionModal" class="ayah-action-backdrop" hidden></div>`);
    document.body.classList.add('quran-screen');
    $('rSura').value=onPage[0]?.[0]||1;
    const updateAudioLabel=()=>{const button=$('mushafSurahAudio');if(!button||window.HusaryPlayer?.isFrom(button))return;const a=husaryStart();if(a)button.textContent=rd.sel===`${a[0]}:${a[1]}`?`الاستماع من الآية ${ar(a[1])} (الحصري)`:`الاستماع من الصفحة ${ar(rd.page)} (الحصري)`;};
    /* بداية التلاوة: الآية المحددة، وإلا أول آية في الصفحة (أو أول السورة المختارة من القائمة) */
    const husaryStart=()=>{const list=Q.ayat.filter(a=>a[2]===rd.page),find=ref=>ref&&list.find(a=>`${a[0]}:${a[1]}`===ref);return find(rd.sel)||find(rd.from)||list[0];};
    const renderPage=()=>{
      const list=Q.ayat.filter(a=>a[2]===rd.page),first=list[0];if(!first)return;
      const raw=list.map(a=>{const verse=a[3].replace(/[\\s\\u00a0]*[٠-٩]+$/u,'').trim(),ref=`${a[0]}:${a[1]}`;const surahBand=a[1]===1&&a!==first?`<span class="surah-title-band">سُورَةُ ${esc(name(a[0]))}</span>${a[0]!==1&&a[0]!==9?'<span class="surah-basmala">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</span>':''}`:'';return `${surahBand}<span class="summary-ayah ${noted.has(ref)?'has-note':''}${rd.sel===ref?' sel':''}${mushafSelectedRefs.has(ref)?' bulk-selected':''}" data-r="${ref}" role="button" tabindex="0" aria-label="سورة ${name(a[0])}، الآية ${ar(a[1])}">${window.HusaryPlayer?window.HusaryPlayer.wrapWords(verse):verse}<span class="summary-ayah-mark"> ${ar(a[1])} </span></span>`;}).join(' ');
      const page=$('mushafPage');page.classList.toggle('summary-page-opening',first[0]===1);page.innerHTML=`<header class="mushaf-page-head"><span>سورة ${esc(name(first[0]))}</span><span>الجزء ${ar(first[7])}</span></header><div class="mushaf-page-body" id="mushafPageBody" dir="rtl">${raw}</div><footer class="mushaf-page-foot">${ar(rd.page)}</footer>`;
      $('pageLabel').textContent=`الصفحة ${ar(rd.page)} من ٦٠٤`;$('pagePrev').disabled=rd.page<=1;$('pageNext').disabled=rd.page>=604;
      $('rSura').value=first[0];
      updateAudioLabel();
      const pickAyah=ay=>{if(!ay)return;const ref=ay.dataset.r;if(mushafSelecting){mushafSelectedRefs.has(ref)?mushafSelectedRefs.delete(ref):mushafSelectedRefs.add(ref);renderPage();updateSelectionTools();return;}rd.sel=ref;renderPage();openPanel(rd.sel);};
      $('mushafPageBody').onclick=e=>pickAyah(e.target.closest('[data-r]'));
      $('mushafPageBody').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){const ay=e.target.closest('[data-r]');if(ay){e.preventDefault();pickAyah(ay);}}};
    };
    const updateSelectionTools=()=>{const tools=$('mushafSelectionTools'),button=$('mushafSelectMode'),count=mushafSelectedRefs.size;if(!tools)return;tools.hidden=!mushafSelecting;button.setAttribute('aria-pressed',String(mushafSelecting));button.textContent=mushafSelecting?'تحديد الآيات مفعّل':'تحديد آيات';$('mushafSelectionCount').textContent=count?`تم تحديد ${countWord(count)}. اختر آيات متتابعة أو من صفحات مختلفة.`:'اضغط على الآيات التي تريد اختبارها.';$('mushafQuizSelected').disabled=!count;const lb=$('mushafListenSelected');if(lb){lb.disabled=!count;if(!window.HusaryPlayer?.isFrom(lb))lb.textContent=count>1?`الاستماع للآيات المحددة (${ar(count)}) بصوت الحصري`:'الاستماع للآية المحددة بصوت الحصري';}};
    $('mushafSelectMode').onclick=()=>{mushafSelecting=!mushafSelecting;if(!mushafSelecting)mushafSelectedRefs.clear();updateSelectionTools();renderPage();};
    $('mushafSurahAudio').onclick=()=>{const button=$('mushafSurahAudio');if(window.HusaryPlayer?.isFrom(button)){stopHusaryPlayback();updateAudioLabel();return;}const from=husaryStart(),suras=new Set(Q.ayat.filter(a=>a[2]===rd.page&&Q.ayat.indexOf(a)>=Q.ayat.indexOf(from)).map(a=>a[0]));playHusaryAyat(Q.ayat.filter(a=>suras.has(a[0])),button,from,{next:last=>last[0]<114?suraAyat(last[0]+1):null,onStop:updateAudioLabel});};
    /* يسمّع الحصري الآيات المحددة فقط، بترتيب المصحف، ثم يتوقف */
    $('mushafListenSelected').onclick=()=>{const button=$('mushafListenSelected');if(window.HusaryPlayer?.isFrom(button)){stopHusaryPlayback();updateSelectionTools();return;}const picked=[...mushafSelectedRefs].map(ayahBy).filter(Boolean).sort((x,y)=>Q.ayat.indexOf(x)-Q.ayat.indexOf(y));if(!picked.length)return;playHusaryAyat(picked,button,picked[0],{onStop:updateSelectionTools});};
    $('mushafCancelSelection').onclick=()=>{mushafSelecting=false;mushafSelectedRefs.clear();updateSelectionTools();renderPage();};
    $('mushafQuizSelected').onclick=()=>{
      const selected=[...mushafSelectedRefs].map(ayahBy).filter(Boolean).sort((a,b)=>Q.ayat.indexOf(a)-Q.ayat.indexOf(b));if(!selected.length)return;
      const overlay=document.createElement('div');overlay.className='ayah-select-overlay';overlay.dataset.globalAyahModal='true';overlay.innerHTML=`<section class="ayah-select-dialog" role="dialog" aria-modal="true" aria-labelledby="mushafQuizTitle"><div class="report-head"><div><h2 id="mushafQuizTitle">اختبار الآيات المحددة</h2><p class="mute">هل تريد بدء تسميع ${countWord(selected.length)} بالترتيب؟</p></div><button type="button" class="report-close" aria-label="إغلاق">×</button></div><p class="mushaf">${selected.map(a=>esc(plainText(a))).join(' ۞ ')}</p><div class="row ayah-select-actions"><button type="button" class="main" id="beginSelectedQuiz">ابدأ الاختبار</button><button type="button" class="alt" id="cancelSelectedQuiz">إلغاء</button></div></section>`;document.body.append(overlay);
      const close=()=>overlay.remove();overlay.querySelector('.report-close').onclick=close;overlay.querySelector('#cancelSelectedQuiz').onclick=close;overlay.addEventListener('click',e=>{if(e.target===overlay)close();});overlay.querySelector('#beginSelectedQuiz').onclick=()=>{mushafSelecting=false;mushafSelectedRefs.clear();close();reviewSession(selected);};
    };
    const movePage=delta=>{rd.page=Math.min(604,Math.max(1,rd.page+delta));try{store.set({...store.get(),rpage:rd.page});}catch(e){}rd.sel=null;$('rPg').value=ar(rd.page);renderPage();};
    $('pagePrev').onclick=()=>movePage(-1);$('pageNext').onclick=()=>movePage(1);
    $('rSura').onchange=()=>{const chosen=+$('rSura').value;rd.from=`${chosen}:1`;rd.page=pagesOf(chosen)[0];try{store.set({...store.get(),rpage:rd.page});}catch(e){}rd.sel=null;$('rPg').value=ar(rd.page);renderPage();$('rSura').value=chosen;};
    $('rGo').onclick=()=>{const n=+$('rPg').value.replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d));if(Number.isInteger(n)&&n>=1&&n<=604){rd.page=n;try{store.set({...store.get(),rpage:rd.page});}catch(e){}rd.sel=null;renderPage();}};
    $('rPg').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('rGo').click();}};
    const runSearch=()=>{rd.q=$('mushafSearchQ').value.trim();const result=searchQuran(rd.q);rd.res=result;$('mushafSearchMsg').textContent=result?`عُثر على ${countWord(result.hits.length)}.`:'أدخل كلمتين على الأقل للبحث.';const box=$('mushafSearchResults');if(!result){box.innerHTML='';return;}box.innerHTML=`<ul class="book">${result.hits.slice(0,30).map(a=>`<li><button type="button" class="resbtn" data-mushaf-result="${a[0]}:${a[1]}"><b>سورة ${name(a[0])}، الآية ${ar(a[1])} · صفحة ${ar(a[2])}</b><span class="mushaf sm">${hl(a,result.ws)}</span></button></li>`).join('')}</ul>${result.hits.length>30?'<p class="mute">تظهر أول ٣٠ نتيجة.</p>':''}`;box.querySelectorAll('[data-mushaf-result]').forEach(b=>b.onclick=()=>mushafView({ref:b.dataset.mushafResult}));};
    $('mushafSearchGo').onclick=runSearch;$('mushafSearchQ').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();runSearch();}};$('mushafSearchQ').value=rd.q||'';if(rd.q)runSearch();
    mushafFollow=ref=>{const a=ayahBy(ref);if(!a||a[2]===rd.page||!$('mushafPageBody'))return;rd.page=a[2];rd.sel=null;try{store.set({...store.get(),rpage:rd.page});}catch(e){}$('rPg').value=ar(rd.page);renderPage();};
    on('rBack',setup);
    renderPage();if(rd.sel&&opt?.open!==false)openPanel(rd.sel);if(opt?.msg)$('mushafSearchMsg').textContent=opt.msg;
  }

  /* التفسير المبسّط: معاني الكلمات الغريبة + المعنى + المغزى (بيتولّد بـ Claude ويتخزّن على الجهاز) */
  const tafKey = 'tasmee-tafsir';
  const tafGet = ref => { try { return (JSON.parse(localStorage.getItem(tafKey) || '{}'))[ref] || null; } catch (e) { return null; } };
  const tafSet = (ref, v) => { try { const o = JSON.parse(localStorage.getItem(tafKey) || '{}'); o[ref] = v; localStorage.setItem(tafKey, JSON.stringify(o)); } catch (e) {} };
  /* التفسير الميسّر (نص جاهز من مصدر خارجي) كبديل لما لا يوجد مفتاح للشرح المبسّط */
  const muyKey = 'tasmee-muyassar';
  async function muyassar(s, n) {
    const ref = s + ':' + n;
    try { const c = JSON.parse(localStorage.getItem(muyKey) || '{}'); if (c[ref]) return c[ref]; } catch (e) {}
    let text = '';
    try { const r = await fetch(`https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir/ar-tafsir-muyassar/${s}/${n}.json`); if (r.ok) { const j = await r.json(); text = j.text || ''; } } catch (e) {}
    if (!text) { try { const r = await fetch(`https://api.quran.com/api/v4/tafsirs/16/by_ayah/${s}:${n}`); if (r.ok) { const j = await r.json(); text = String((j.tafsir && j.tafsir.text) || '').replace(/<[^>]*>/g, ''); } } catch (e) {} }
    text = text.trim();
    if (text) { try { const c = JSON.parse(localStorage.getItem(muyKey) || '{}'); c[ref] = text; localStorage.setItem(muyKey, JSON.stringify(c)); } catch (e) {} }
    return text;
  }
  const tafsirTopicNames = ['تسمية السورة','سبب التسمية','اسم السورة','أسماء السورة','التعريف بالسورة','مقاصد السورة','هدف السورة','أهداف السورة','الهدف من السورة','موضوع السورة','محور السورة','فضل السورة','سبب النزول','التفسير الميسر','التفسير','تفسير الآية','معنى الآية','المعنى الإجمالي','مناسبة الآية لما قبلها','هدايات الآية','القراءات','إعراب الآية'];
  function markTafsirTopics(source) {
    const text=String(source||'').replace(/<(?:strong|b)[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi,(whole,inner)=>{const label=inner.replace(/<[^>]*>/g,'').trim();return tafsirTopicNames.includes(label)?`\n${label}\n`:whole;})
      .replace(/<h[1-6][^>]*>/gi,'\n').replace(/<br\s*\/?\s*>|<\/(?:p|div|li|section|article|h[1-6])>/gi,'\n').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ');
    const names=tafsirTopicNames.map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).sort((a,b)=>b.length-a.length).join('|');
    const safe=esc(text);
    const bracketed=safe.replace(/\[([^\[\]]+)\]/g,(whole,title)=>tafsirTopicNames.includes(title.trim())?`<strong class="tafsir-topic-marker">${title}</strong>`:whole);
    return bracketed.replace(new RegExp(`(^|[\\n\\s])(${names})(?=\\s*(?:[:：]|\\n|$))`,'g'),(_,lead,title)=>`${lead}<strong class="tafsir-topic-marker">${title}</strong>`);
  }
  function mountTafsir(ref, box, auto) {
    const a = ayahBy(ref), s = a[0], n = a[1];
    const show = t => {
      const sections=[{title:'معنى الآية',text:t.meaning},...(t.words&&t.words.length?[{title:'معاني كلمات قد تكون غريبة',html:`<ul class="book">${t.words.map(w=>`<li><b>${esc(w.w)}</b>: ${esc(w.m)}</li>`).join('')}</ul>`}]:[]),...(t.lesson?[{title:'المغزى',text:t.lesson}]:[])];
      box.innerHTML = `<details open><summary>التفسير والمعاني</summary>
        ${sections.map(x=>`<div class="tafsir-topic"><h3 class="group"><strong class="tafsir-topic-marker">${esc(x.title)}</strong></h3>${x.html||`<div class="note">${esc(x.text)}</div>`}</div>`).join('')}
        <p class="mute">هذا شرح ميسّر أُنشئ بالذكاء الاصطناعي استنادًا إلى تفاسير معتمدة، وقد يعتريه الخطأ. راجعه في مصدر موثوق، مثل التفسير الميسّر أو تفسير السعدي أو ابن كثير، قبل الاعتماد عليه.</p>
        <div class="row"><button type="button" class="alt" id="tafAgain">أعد الشرح</button></div></details>`;
      if ($('tafAgain')) $('tafAgain').onclick = () => run(true);
    };
    const keyForm = () => window.TasmeeAI ? `<details class="keybox"><summary>تفعيل الشرح المبسّط (المعنى + الكلمات الصعبة)</summary>
        <p class="mute">يُنشأ الشرح المبسّط بالذكاء الاصطناعي عبر Gemini. يلزم إدخال مفتاح مجاني مرة واحدة: افتح <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>، وأنشئ مفتاحًا ثم ألصقه هنا. يُحفظ المفتاح على جهازك فقط.</p>
        <div class="notewrap"><label>مفتاح Gemini<input id="gKey" type="password" autocomplete="off" dir="ltr" placeholder="AIza…" value="${esc(window.TasmeeAI.getKey())}"></label><button type="button" class="alt" id="gSave">احفظ المفتاح</button></div></details>` : '';
    const wireKey = () => { const b = $('gSave'); if (b) b.onclick = () => { window.TasmeeAI.setKey($('gKey').value.trim()); run(true); }; };
    const fallback = async (why) => {
      box.innerHTML = `<p class="mute" role="status">${why}</p>`;
      const t = await muyassar(s, n);
      box.innerHTML = `<details open><summary>التفسير</summary>
        ${t ? `<h3 class="group">التفسير الميسّر</h3><div class="note tafsir-text">${markTafsirTopics(t)}</div><p class="mute">من التفسير الميسّر (مجمع الملك فهد لطباعة المصحف الشريف).</p>` : `<p class="mute">تعذّر تحميل التفسير الآن. تحقّق من اتصالك بالإنترنت.</p>`}
        ${keyForm()}<div class="row"><button type="button" class="nav" id="tafGo">الشرح المبسّط (قد يستغرق دقائق)</button></div></details>`;
      wireKey(); $('tafGo').onclick = () => run(true);
    };
    const run = async again => {
      const b = $('tafGo'); if (b) b.disabled = true;
      box.innerHTML = '<p class="mute" role="status">جارٍ إعداد الشرح…</p>';
      try {
        const win = Q.ayat.filter(x => x[0] === s && x[1] >= Math.max(1, n - 2) && x[1] <= n + 1);
        const txt = x => plain(x[1] === 1 && x[0] !== 1 && x[0] !== 9 ? x[4].trim().split(/\s+/).slice(4).join(' ') : x[4]);
        const prompt = `اشرح الآية بلغة عربية فصيحة واضحة وميسّرة، تناسب القارئ غير المتخصص، مع صون المعنى القرآني. سورة ${name(s)}. الآيات المحيطة للاستعانة بالسياق:\n${win.map(x => x[1] + ': ' + txt(x)).join('\n')}\n\nالآية المراد شرحها رقم ${n}: ${txt(a)}\n\nاعتمد على تفاسير أهل العلم المعتمدة، مثل التفسير الميسّر والسعدي وابن كثير والطبري، ولا تنسب إلى الآية معنى غير موثوق. إذا كان في معنى كلمة خلاف أو لم تتيقن منه، فصرّح بذلك. أجب بصيغة JSON فقط وفق البنية الآتية:\n{"meaning":"المعنى الإجمالي للآية في جملتين إلى أربع جمل، مع توضيح صورتها ومثال مناسب عند الحاجة","words":[{"w":"لفظ من الآية","m":"معناه بعبارة فصيحة ميسّرة"}],"lesson":"العبرة المستفادة في جملة أو جملتين"}\nأدرج في words الألفاظ التي قد يخفى معناها على القارئ، ويمكن ترك القائمة فارغة إذا لم تحتج الآية إلى شرح مفردات.`
        const out = await smp.json(prompt, { modelTier: 'default' });
        if (!out || typeof out.meaning !== 'string' || !out.meaning.trim()) throw new Error('bad');
        const t = { words: Array.isArray(out.words) ? out.words.filter(w => w && w.w && w.m).slice(0, 12) : [], meaning: out.meaning.trim(), lesson: String(out.lesson || '').trim() };
        tafSet(ref, t); show(t);
      } catch (e) {
        if (e && e.code === 'nokey') fallback('');
        else fallback('تعذّر إعداد الشرح المبسّط الآن' + (e && e.message && e.code ? ' (' + e.message + ')' : '') + '. إليك التفسير الميسّر بدلًا منه:');
      }
    };
    const draw = () => {
      const t = tafGet(ref);
      if (t) { show(t); return; }
      /* يظهر التفسير الميسّر أولًا دائمًا، ولا يبدأ الشرح المبسّط إلا بضغطة من المستخدم */
      fallback('');
    };
    draw();
    
  }

  function openPanel(ref, returnTo = 'mushaf') { openAyahOptions(ref, returnTo); }

  /* تلاوة الحصري (المشغّل في husary.js) */
  let mushafFollow = null;
  function stopHusaryPlayback() { window.HusaryPlayer?.stop(); }
  function playHusaryAyat(ayat, button, from, more = {}) {
    window.TasmeeRecorder?.pausePlayback();
    window.HusaryPlayer?.play(ayat, { button, from, label: button?.textContent, title: a => `سورة ${name(a[0])}، الآية ${ar(a[1])}`, follow: ref => mushafFollow?.(ref), ...more });
  }

  function openMushafErrorExcerpt(ref) {
    const current = ayahBy(ref); if (!current) return;
    const pageAyat = Q.ayat.filter(a => a[2] === current[2]);
    const earlierMistakes = new Set((session?.errors || []).filter(a => a !== current).map(a => `${a[0]}:${a[1]}`));
    const currentRef = `${current[0]}:${current[1]}`;
    const overlay = document.createElement('div'); overlay.className = 'ayah-action-backdrop mushaf-error-backdrop'; overlay.dataset.globalAyahModal = 'true';
    overlay.innerHTML = `<section class="ayah-action-dialog mushaf-error-dialog" role="dialog" aria-modal="true" aria-labelledby="mushafErrorTitle"><header class="ayah-action-head"><h2 id="mushafErrorTitle">موضع الآية في المصحف · صفحة ${ar(current[2])}</h2><button type="button" class="alt" data-close-error-mushaf>إغلاق</button></header><div class="mushaf-error-legend"><span><i class="current-key"></i>الآية الحالية</span><span><i class="previous-key"></i>أخطاء سابقة</span></div><div class="summary-page mushaf-error-page"><header class="mushaf-page-head"><span>سورة ${esc(name(pageAyat[0]?.[0] || current[0]))}</span><span>الجزء ${ar(pageAyat[0]?.[7] || current[7])}</span></header><div class="mushaf-page-body" dir="rtl">${pageAyat.map(a=>{const id=`${a[0]}:${a[1]}`,cls=id===currentRef?'mushaf-error-current':earlierMistakes.has(id)?'mushaf-error-previous':'';return `<span class="summary-ayah ${cls}">${a[3].replace(/[\\s\\u00a0]*[٠-٩]+$/u,'').trim()}<span class="summary-ayah-mark"> ${ar(a[1])} </span></span>`;}).join(' ')}</div><footer class="mushaf-page-foot">${ar(current[2])}</footer></div></section>`;
    document.body.append(overlay);
    overlay.onclick = e => { if (e.target === overlay || e.target.closest('[data-close-error-mushaf]')) overlay.remove(); };
  }

  function openPageCorrection(ref, draft, answer, summary, withT, onReview) {
    const a=ayahBy(ref);if(!a)return;const [s,n]=a;let modal=$('ayahActionModal');
    if(!modal){document.body.insertAdjacentHTML('beforeend','<div id="ayahActionModal" class="ayah-action-backdrop" data-global-ayah-modal hidden></div>');modal=$('ayahActionModal');}
    modal.innerHTML=`<section class="ayah-action-dialog page-answer-dialog" role="dialog" aria-modal="true" aria-labelledby="pageAnswerTitle"><header class="ayah-action-head"><h2 id="pageAnswerTitle">سورة ${esc(name(s))}، الآية ${ar(n)}</h2><button type="button" class="alt" id="pageAnswerClose">إغلاق</button></header><button type="button" class="recite-mic page-answer-mic" id="pageAnswerMic" hidden>اتلُ بصوتك</button>${recBoxHtml('pageAnswerRec')}<label class="page-answer-label" for="pageAnswerInput">صحّح الآية هنا</label><textarea id="pageAnswerInput" class="page-answer-input mushaf" aria-label="صحّح الآية هنا" spellcheck="false" autocomplete="off" autocorrect="off"></textarea><p class="mute" id="pageAnswerStatus" role="status"></p><div class="page-answer-actions"><button type="button" class="main" id="pageAnswerCheck">إعادة التصحيح</button><button type="button" class="hint" id="pageAnswerReveal">أظهر الإجابة</button><button type="button" class="alt" id="pageAnswerError">إضافة إلى دفتر أخطائي</button><button type="button" class="alt" id="pageAnswerNote">إضافة إلى دفتر ملاحظاتي</button></div><div class="page-answer-reveal" id="pageAnswerRevealContent" hidden><h3>الإجابة الصحيحة</h3><div class="mushaf page-answer-verse">${answer}</div><h3>ملخص الأخطاء</h3>${summary}<div class="row page-answer-extra-actions"><button type="button" class="alt" id="pageAnswerMushaf">عرض الآية والأخطاء في المصحف</button><button type="button" class="alt" id="pageAnswerTafsir">تفسير الآية</button></div></div></section>`;
    const input=modal.querySelector('#pageAnswerInput');input.value=draft;
    const pageInput=$('t'),pageMic=$('mic');
    modal.hidden=false;
    mountRecorder('pageAnswerRec',`a:${s}:${n}`,[a],'لهذه الآية');
    const waitUntilIdle=()=>new Promise(resolve=>{
      if(!dict||!dict.active()){resolve();return;}
      let off=()=>{},timer;
      const finish=()=>{clearTimeout(timer);off();resolve();};
      off=dict.onState(e=>{if(e.state==='idle')finish();});
      timer=setTimeout(finish,5000);
      dict.stop().catch(finish);
    });
    const pausePageDictation=async()=>{await waitUntilIdle();if(dictOff){dictOff();dictOff=null;}if(pageMic){delete pageMic.dataset.on;pageMic.textContent='اتلُ بصوتك';pageMic.onclick=null;}if(!modal.hidden)await mountDictation(input,withT,{mic:'pageAnswerMic',status:'pageAnswerStatus'});};
    const micReady=pausePageDictation();
    let closing=false;
    const close=async()=>{if(closing)return;closing=true;await micReady;await waitUntilIdle();if(dictOff){dictOff();dictOff=null;}const modalMic=modal.querySelector('#pageAnswerMic');if(modalMic){delete modalMic.dataset.on;modalMic.textContent='اتلُ بصوتك';}document.querySelector('#pageAnswerTafsirModal')?.remove();window.TasmeeRecorder?.stopPlayback();modal.hidden=true;if(session?.whole&&session.pages)window.TasmeeRecorder?.setContext(session.rid,pageUnitOf(session));if(pageInput?.isConnected&&pageMic?.isConnected){delete pageMic.dataset.on;pageMic.textContent='اتلُ بصوتك';await mountDictation(pageInput,withT);}};
    modal.onclick=async e=>{if(e.target===modal||e.target.closest('#pageAnswerClose')){await close();return;}if(e.target.closest('#pageAnswerCheck')){window.TasmeeRecorder?.cut();const result=Tasmee.check(s,n,a[4],a[5],input.value,a[3],a[6],{noTashkeel:!withT}),status=$('pageAnswerStatus');onReview?.(result.items,result);status.textContent=result.ok?'أحسنت، بارك الله عليك.':'ما زالت في الآية مواضع تحتاج إلى تصحيح؛ راجعها ثم أعد التصحيح.';status.classList.toggle('page-answer-success',result.ok);status.classList.toggle('page-answer-retry',!result.ok);return;}if(e.target.closest('#pageAnswerReveal')){const box=modal.querySelector('#pageAnswerRevealContent');box.hidden=!box.hidden;if(!box.hidden)playHusaryAyat([a],null,'', $('pageAnswerStatus'));return;}if(e.target.closest('#pageAnswerMushaf')){openMushafErrorExcerpt(ref);return;}if(e.target.closest('#pageAnswerTafsir')){const overlay=document.createElement('div');overlay.id='pageAnswerTafsirModal';overlay.className='ayah-action-backdrop page-answer-tafsir-backdrop';overlay.innerHTML=`<section class="ayah-action-dialog page-answer-tafsir-dialog" role="dialog" aria-modal="true" aria-labelledby="pageTafsirTitle"><header class="ayah-action-head"><h2 id="pageTafsirTitle">تفسير الآية</h2><button type="button" class="alt" id="pageTafsirClose">إغلاق</button></header><div class="ayah-tafsir-box" id="pageAnswerTafsirBox"><p class="mute">جارٍ تحميل التفسير الميسّر…</p></div></section>`;document.body.append(overlay);overlay.onclick=ev=>{if(ev.target===overlay||ev.target.closest('#pageTafsirClose'))overlay.remove();};mountTafsir(ref,overlay.querySelector('#pageAnswerTafsirBox'),true);return;}if(e.target.closest('#pageAnswerError')){await close();openAyahSelector(s,n,'errors');return;}if(e.target.closest('#pageAnswerNote')){await close();openAyahOptions(ref,'stay','notes');}};
  }

  function openAyahOptions(ref, returnTo = 'mushaf', initialMode = 'actions') {
    const a=ayahBy(ref);if(!a)return;const [s,n]=a;let modal=$('ayahActionModal');if(!modal){document.body.insertAdjacentHTML('beforeend','<div id="ayahActionModal" class="ayah-action-backdrop" data-global-ayah-modal hidden></div>');modal=$('ayahActionModal');}
    const selected=new Set();let mode=initialMode;
    /* ملاحظة جديدة بأكثر من آية: آيات أضافتها المستخدمة من البحث، وإبرازاتها، ونص البحث والملاحظة (تبقى كما هي عند التنقل بين الخطوات) */
    const extra=[],extraMarks={},cmp={q:'',res:null,more:30,text:''};
    const marksOf=r=>r===ref?selected:(extraMarks[r]||(extraMarks[r]=new Set()));
    const sortRefsByOrder=refs=>[...refs].sort((x,y)=>{const p=ayahBy(x),q=ayahBy(y);return (p?.[0]||0)-(q?.[0]||0)||(p?.[1]||0)-(q?.[1]||0);});
    const compareVerseHtml=r=>{const x=ayahBy(r);if(!x)return '';const base=r===ref;return `<li class="ayah-compare-verse${base?' is-base':''}"><p class="mushaf sm">${noteMarkedText(x,[...marksOf(r)],r,'ayah-option')}</p><p class="mute">سورة ${esc(name(x[0]))}، الآية ${ar(x[1])}${base?' · الآية الحالية':''}</p>${base?'':`<button type="button" class="danger" data-compare-remove="${r}">إزالة الآية</button>`}</li>`;};
    const compareResultsHtml=()=>{
      const res=cmp.res;if(!res)return '';
      const hits=res.hits.slice(0,cmp.more);
      return `<p class="mute">${res.hits.length?`عُثر على ${countWord(res.hits.length)}.`:'لم يُعثر على آية مطابقة.'}</p><ul class="book">${hits.map(x=>{const r=`${x[0]}:${x[1]}`,isBase=r===ref,added=isBase||extra.includes(r);return `<li><button type="button" class="resbtn note-result${added?' is-added':''}" data-compare-add="${r}" aria-pressed="${added}"${isBase?' disabled':''}><b>سورة ${esc(name(x[0]))}، الآية ${ar(x[1])}${isBase?' · الآية الحالية':added?' · أُضيفت ✓':''}</b><span class="mushaf sm">${added?esc(wordsOf(x).join(' ')):(res.ws?hl(x,res.ws):esc(wordsOf(x).join(' ')))}</span></button></li>`;}).join('')}${res.hits.length>hits.length?'<div class="row"><button type="button" class="alt" data-compare-more>اعرض مزيدًا من الآيات</button></div>':''}</ul>`;
    };
    const compareHtml=()=>`<div class="ayah-compare">
        <section class="ayah-compare-card ayah-compare-verses-card"><h3>الآيات في ملاحظتك (<span id="ayahCompareCount">${countWord(1+extra.length)}</span>)</h3><ul class="ayah-compare-verses" id="ayahCompareVerses">${[ref,...extra].map(compareVerseHtml).join('')}</ul><p class="mute ayah-highlight-help">اضغط الكلمات التي تريد إبرازها في الملاحظة.</p></section>
        <section class="ayah-compare-card ayah-compare-search"><h3>ابحث عن آية للمقارنة</h3><div class="notewrap"><label>كلمات من الآية<input id="ayahCompareQ" value="${esc(cmp.q)}" autocomplete="off" placeholder="اكتب كلمات من الآية"></label><button type="button" class="main" id="ayahCompareGo">ابحث</button></div><p class="mute" id="ayahCompareMsg" role="status"></p><div class="ayah-compare-results" id="ayahCompareResults">${compareResultsHtml()}</div></section>
        <section class="ayah-compare-card ayah-compare-note"><label class="ayah-compare-label">اكتب ملاحظتك على <span id="ayahCompareLabel">${extra.length?'الآيات':'الآية'}</span><textarea id="ayahNewNoteText" maxlength="1200" placeholder="يمكنك تركها فارغة إن أردت">${esc(cmp.text)}</textarea></label><div class="ayah-action-buttons"><button type="button" class="main" id="ayahSaveNewNote">احفظ الملاحظة</button></div><div class="ayah-note-back-row"><button type="button" class="alt" id="ayahNoteBack">عودة</button></div></section>
      </div>`;
    /* تحديث قائمة الآيات والنتائج في مكانها بدون المساس بخانة البحث ولا نص الملاحظة */
    const paintCompare=()=>{
      const list=modal.querySelector('#ayahCompareVerses');if(!list)return;
      list.innerHTML=[ref,...extra].map(compareVerseHtml).join('');
      modal.querySelector('#ayahCompareCount').textContent=countWord(1+extra.length);
      modal.querySelector('#ayahCompareLabel').textContent=extra.length?'الآيات':'الآية';
      const box=modal.querySelector('#ayahCompareResults'),top=box.querySelector('.book')?.scrollTop||0;
      box.innerHTML=compareResultsHtml();
      const ul=box.querySelector('.book');if(ul)ul.scrollTop=top;
    };
    const runCompareSearch=()=>{
      cmp.q=modal.querySelector('#ayahCompareQ').value.trim();cmp.more=30;cmp.res=searchQuran(cmp.q);
      modal.querySelector('#ayahCompareMsg').textContent=cmp.res?'':'اكتب كلمة أو كلمتين من الآية للبحث.';
      paintCompare();
    };
    const toggleWord=word=>{const wr=word.dataset.highlightRef||ref,set=marksOf(wr),i=+word.dataset.highlightIndex;set.has(i)?set.delete(i):set.add(i);word.classList.toggle('is-highlighted',set.has(i));word.setAttribute('aria-pressed',String(set.has(i)));};
    const matchedNotes=()=>{
      const tokens=new Set(wordsOf(a).map(w=>norm(w)).filter(Boolean));
      const ranked=[...notes].map(([k,v])=>{const words=new Set((v.refs||[]).flatMap(r=>{const x=ayahBy(r);return x?wordsOf(x).map(w=>norm(w)).filter(Boolean):[];}));const score=[...tokens].filter(w=>words.has(w)).length;return {k,v,score};}).sort((x,y)=>y.score-x.score||(y.v.upd||0)-(x.v.upd||0));
      const relevant=ranked.filter(x=>x.score>0);return relevant.length?relevant:ranked;
    };
    const render=()=>{
      const list=mode==='existing'?matchedNotes():[];
      const content=mode==='actions'?`<p class="ayah-action-verse mushaf">${a[3]}</p><div id="ayahTafsir" class="ayah-tafsir-box"><p class="mute">جارٍ تحميل التفسير الميسّر…</p></div><div class="ayah-action-buttons"><button type="button" class="main" id="ayahListen">الاستماع إلى الآية بصوت الشيخ الحصري</button><button type="button" class="alt" id="ayahAddError">إضافة الآية إلى دفتر أخطائي</button><button type="button" class="main" id="ayahAddNote">إضافة الآية إلى دفتر ملاحظاتي</button></div>`:
      mode==='new'?compareHtml():`<p class="ayah-action-verse mushaf">${noteMarkedText(a,[...selected],ref,'ayah-option')}</p><p class="mute ayah-highlight-help">اضغط الكلمات التي تريد إبرازها في الملاحظة.</p>${mode==='notes'?`<div class="ayah-action-buttons"><button type="button" class="alt" id="ayahExistingNote">إضافة إلى ملاحظة موجودة</button><button type="button" class="main" id="ayahNewNote">إضافة كملاحظة جديدة</button></div>`:''}${mode==='existing'?`<div class="ayah-existing-notes"><h3>الملاحظات التي تتضمن كلمات متقاربة</h3>${list.length?`<ul class="book">${list.map(({k,v,score})=>`<li><button type="button" class="resbtn" data-existing-note="${k}"><b>${esc((v.text||'').trim()||'ملاحظة بلا عنوان')}</b><span class="mute">${countWord(v.refs.length)}${score?' · كلمات متقاربة':''}</span></button></li>`).join('')}</ul>`:'<p class="mute">لا توجد ملاحظات محفوظة بعد.</p>'}</div>`:''}<div class="ayah-note-back-row"><button type="button" class="alt" id="ayahNoteBack">عودة</button></div>`;
      modal.innerHTML=`<section class="ayah-action-dialog${mode==='new'?' ayah-compare-dialog':''}" role="dialog" aria-modal="true" aria-labelledby="ayahActionTitle"><header class="ayah-action-head"><h2 id="ayahActionTitle">سورة ${esc(name(s))}، الآية ${ar(n)}</h2><button type="button" class="alt" id="ayahActionClose">إغلاق</button></header>${content}<p class="mute" id="ayahActionStatus" role="status"></p></section>`;
      modal.hidden=false;
      if(mode==='actions')mountTafsir(ref,modal.querySelector('#ayahTafsir'),true);
      modal.onclick=async e=>{
        if(e.target===modal||e.target.closest('#ayahActionClose')){modal.hidden=true;return;}
        const word=e.target.closest('[data-highlight-word]');if(word){e.preventDefault();e.stopPropagation();toggleWord(word);return;}
        if(e.target.closest('#ayahCompareGo')){runCompareSearch();return;}
        const cAdd=e.target.closest('[data-compare-add]');if(cAdd){const r=cAdd.dataset.compareAdd;if(r===ref)return;if(extra.includes(r)){extra.splice(extra.indexOf(r),1);delete extraMarks[r];}else extra.push(r);paintCompare();return;}
        const cRemove=e.target.closest('[data-compare-remove]');if(cRemove){const r=cRemove.dataset.compareRemove;extra.splice(extra.indexOf(r),1);delete extraMarks[r];paintCompare();return;}
        if(e.target.closest('[data-compare-more]')){cmp.more+=30;paintCompare();return;}
        if(e.target.closest('#ayahListen')){modal.hidden=true;playHusaryAyat([a]);return;}
        if(e.target.closest('#ayahAddError')){modal.hidden=true;openAyahSelector(s,n,'errors');return;}
        if(e.target.closest('#ayahExistingNote')){mode='existing';render();return;}
        if(e.target.closest('#ayahNewNote')){mode='new';render();return;}
        if(e.target.closest('#ayahNoteBack')){if(initialMode==='notes'){modal.hidden=true;return;}mode=mode==='actions'?'actions':mode==='existing'||mode==='new'?'notes':'actions';render();return;}
        if(e.target.closest('#ayahSaveNewNote')){const button=modal.querySelector('#ayahSaveNewNote'),text=modal.querySelector('#ayahNewNoteText').value.trim(),k='n'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),refs=sortRefsByOrder([ref,...extra]),marks={};refs.forEach(r=>{marks[r]=[...marksOf(r)].sort((x,y)=>x-y);});const v={refs,marks,text,at:Date.now(),upd:Date.now(),local:true},doneMsg=refs.length>1?'أُضيفت الآيات إلى دفتر ملاحظاتك.':'أُضيفت الآية إلى دفتر ملاحظاتك.';button.disabled=true;button.textContent='جارٍ الحفظ…';notes.set(k,v);saveNotes();await ready;await pushNote(k,v);modal.hidden=true;returnTo==='summary'||returnTo==='stay'?toast(doneMsg):returnTo==='search'?searchView({msg:doneMsg}):mushafView({ref,open:false,msg:doneMsg});return;}
        const pick=e.target.closest('[data-existing-note]');if(pick){pick.disabled=true;const v=notes.get(pick.dataset.existingNote);if(v){v.refs=v.refs.includes(ref)?v.refs:[...v.refs,ref];v.marks=v.marks||{};v.marks[ref]=[...selected].sort((x,y)=>x-y);v.upd=Date.now();v.local=true;notes.set(pick.dataset.existingNote,v);saveNotes();await ready;await pushNote(pick.dataset.existingNote,v);modal.hidden=true;returnTo==='summary'||returnTo==='stay'?toast(`أُضيفت الآية إلى الملاحظة «${noteName(v)}».`):returnTo==='search'?searchView({msg:`أُضيفت الآية إلى الملاحظة «${noteName(v)}».`}):mushafView({ref,open:false,msg:`أُضيفت الآية إلى الملاحظة «${noteName(v)}».`});}}
      };
      /* حفظ نص الملاحظة وكلمات البحث أثناء الكتابة، وزر Enter يبحث، وEnter أو المسافة تُبرز الكلمة */
      modal.oninput=e=>{if(e.target.id==='ayahNewNoteText')cmp.text=e.target.value;else if(e.target.id==='ayahCompareQ')cmp.q=e.target.value;};
      modal.onkeydown=e=>{
        if(e.target.id==='ayahCompareQ'&&e.key==='Enter'){e.preventDefault();runCompareSearch();return;}
        const word=e.target.closest?.('[data-highlight-word]');if(word&&(e.key==='Enter'||e.key===' ')){e.preventDefault();e.stopPropagation();toggleWord(word);}
      };
      const addNoteButton=modal.querySelector('#ayahAddNote');
      if(addNoteButton)addNoteButton.addEventListener('click',e=>{e.stopPropagation();mode='notes';render();});
    };
    render();
  }

  /* تبويب «ملاحظاتي والمتشابهات» */
  const ayahBy = ref => { const [a, b] = ref.split(':').map(Number); return Q.ayat.find(x => x[0] === a && x[1] === b); };
  const wordsOf = a => { let w = a[4].trim().split(/\s+/); if (a[1] === 1 && a[0] !== 1 && a[0] !== 9) w = w.slice(4); return w.filter(x => /[ء-يٱ]/.test(x)); };
  /* تصحيح إملاء التفريغ الصوتي: متصفح Chrome يكتب الكلمة بلا همزة أو تاء مربوطة (مثل «الاخره»، «رحمه»).
     إذا طابقت الكلمة المسموعة كلمةً من القرآن بعد توحيد الهمزات والتاء والياء (norm) كتبناها بإملاء القرآن العادي.
     الكلمة المختلفة فعلًا تبقى كما سمعها المتصفح، فلا تُخفى الأخطاء الحقيقية. */
  let vocab = null;
  const letters = w => plain(w).replace(/[^ء-ي]/g, '');
  const quranVocab = () => {
    if (vocab) return vocab;
    vocab = new Map();
    for (const a of Q.ayat) for (const w of wordsOf(a)) {
      const p = letters(w), k = norm(p); if (!k) continue;
      let m = vocab.get(k); if (!m) vocab.set(k, m = new Map());
      m.set(p, (m.get(p) || 0) + 1);
    }
    return vocab;
  };
  const snapSpelling = text => {
    if (!text) return text;
    let hint = null;
    return text.split(/(\s+)/).map(w => {
      if (!/[ء-ي]/.test(w)) return w;
      const k = norm(w), m = quranVocab().get(k);
      if (!m || m.has(w)) return w;
      if (!hint) hint = new Set((session?.list || []).flatMap(a => wordsOf(a).map(letters)));
      const inText = [...m.keys()].filter(c => hint.has(c));
      if (inText.length) return inText[0];
      return [...m.entries()].sort((x, y) => y[1] - x[1])[0][0];
    }).join('');
  };
  function noteMarkedText(a, marks=[], ref='', mode='') {
    let i=0; return String(a[3]||'').split(/(\s+)/).map(part=>{
      if(!/[ء-يٱ]/.test(part)) return esc(part);
      const index=i++, selected=marks.includes(index), attrs=mode?` data-highlight-word data-highlight-mode="${mode}" data-highlight-ref="${ref}" data-highlight-index="${index}" role="button" tabindex="0" aria-pressed="${selected}"`:'';
      return `<span class="note-word${selected?' is-highlighted':''}${mode?' is-selectable':''}"${attrs}>${esc(part)}</span>`;
    }).join('');
  }
  const plainText = a => wordsOf(a).map(plain).join(' ');
  const countWord = n => `${ar(n)} ${n === 1 ? 'آية' : n < 11 ? 'آيات' : 'آية'}`;
  const noteName = v => v ? ((v.text || '').trim().slice(0, 30) || 'بلا نص') : '';
  async function addRefToNote(k, ref) {
    const v = notes.get(k); if (!v) return false;
    if (v.refs.includes(ref)) return true;
    v.refs = [...v.refs, ref]; v.upd = Date.now(); v.local = true; notes.set(k, v); saveNotes();
    await ready; return pushNote(k, v);
  }
  /* الكلمات اللي ليس موجودة في كل الآيات الأخرى بتتلوّن */
  function diffRows(refs, extra) {
    const list = refs.map(ayahBy).filter(Boolean), sets = list.map(a => new Set(wordsOf(a).map(plain)));
    return list.map((a, i) => {
      const others = sets.filter((_, j) => j !== i);
      const html = wordsOf(a).map(w => others.length && !others.every(o => o.has(plain(w))) ? `<span class="diff">${esc(w)}</span>` : esc(w)).join(' ');
      return `<li><b>سورة ${name(a[0])}، الآية ${ar(a[1])}</b><p class="mushaf sm">${html}</p>${extra ? extra(a[0] + ':' + a[1]) : ''}</li>`;
    }).join('');
  }
  let nb = { id: null, refs: [], marks: {}, text: '' }, noteReturn = null, notePage = 0, nsq = { q: '', res: null, more: 30 }, noteEditSession = null;

  /* اختيار ملاحظة (من المصحف): قائمة بملاحظاتك + ملاحظة جديدة */
  function pickNote(ref, title, onPick) {
    stopDict();
    const a = ayahBy(ref), list = [...notes].filter(([, v]) => !v.refs.includes(ref)).sort((p, q) => (q[1].upd || 0) - (p[1].upd || 0));
    h(`<p class="row"><button class="alt" id="pkBack">→ رجوع للمصحف</button></p>
      <h2>${title}</h2>
      <p class="mute">سورة ${name(a[0])}، الآية ${ar(a[1])}</p><p class="mushaf sm">${a[3]}</p>
      <div class="row"><button class="main big" id="pkNew">+ ملاحظة جديدة</button></div>
      <h3>أو اختر ملاحظة من ملاحظاتك</h3>
      ${list.length ? `<ul class="book">${list.map(([k, v]) => `<li><div class="note">${esc(v.text) || '<span class="mute">بلا نص</span>'}</div><div class="mute">${countWord(v.refs.length)}: ${v.refs.map(r => { const x = ayahBy(r); return `${name(x[0])} ${ar(x[1])}`; }).join('، ')}</div><button type="button" class="nav" data-pk="${k}">اختر هذه الملاحظة</button></li>`).join('')}</ul>` : '<p class="mute">لا توجد ملاحظات أخرى بعد. اضغط «ملاحظة جديدة».</p>'}`);
    on('pkBack', () => mushafView({ ref }));
    on('pkNew', () => onPick(null));
    app.querySelectorAll('[data-pk]').forEach(b => { b.onclick = async () => { b.disabled = true; await onPick(b.dataset.pk); }; });
  }

  /* بحث عن آية لإضافتها للملاحظة الحالية */
  function noteSearch() {
    stopDict();
    h(`<p class="row"><button class="alt" id="sBack">→ رجوع للملاحظة</button></p>
      <h2>ابحث عن الآية التي تريد مقارنتها</h2>
      <p class="mute">أدخل كلمات من الآية بالرسم الإملائي المعتاد، حتى إن لم تعرف رقمها أو سورتها.</p>
      <div class="notewrap"><label>كلمات من الآية<input id="sQ" autocomplete="off"></label><button class="main" id="sFind">ابحث</button></div>
      ${nb.refs.length ? '<div class="row"><button class="alt" id="sSame">آيات نصها زي آيات الملاحظة</button></div>' : ''}
      <details><summary>هل تعرف السورة ورقم الآية؟</summary><div class="notewrap"><label>السورة<select id="sSura">${Q.names.map((nm, i) => `<option value="${i + 1}">${ar(i + 1)}. ${nm}</option>`).join('')}</select></label><label>رقم الآية<input id="sAyah" inputmode="numeric" autocomplete="off"></label><button type="button" class="alt" id="sAdd">إضافة</button></div></details>
      <p class="mute" id="sMsg" role="status"></p>
      <div id="sRes"></div>
      <details open><summary id="sCurT"></summary><ul class="book" id="sCur"></ul></details>
      <div class="row sep"><button class="main big" id="sDone"></button></div>`);
    $('sQ').value = nsq.q;
    const drawCur = () => { $('sCurT').textContent = `الآيات في الملاحظة (${ar(nb.refs.length)})`; $('sCur').innerHTML = nb.refs.length ? diffRows(nb.refs) : '<li class="mute">لا توجد آيات بعد.</li>'; $('sDone').textContent = `انتهيت، عُد إلى الملاحظة (${ar(nb.refs.length)})`; };
    const say = t => { $('sMsg').textContent = t; };
    const add = ref => { if (nb.refs.includes(ref)) { say('هذه الآية موجودة في الملاحظة بالفعل.'); return false; } nb.refs.push(ref); drawCur(); say('أُضيفت الآية. ابحث عن آية أخرى أو اضغط «انتهيت».'); return true; };
    const draw = () => {
      const r = nsq.res; if (!r) { $('sRes').innerHTML = ''; return; }
      const shown = r.hits.slice(0, nsq.more);
      $('sRes').innerHTML = `<p class="verdict">${r.hits.length ? `عُثر على ${countWord(r.hits.length)}` : 'لم يُعثر على آية تتضمن هذه الكلمات. جرّب كلمة أقصر.'}</p>
        <ul class="book">${shown.map(a => { const ref = a[0] + ':' + a[1], inn = nb.refs.includes(ref); return `<li><b>سورة ${name(a[0])}، الآية ${ar(a[1])}</b><p class="mushaf sm">${r.ws ? hl(a, r.ws) : esc(wordsOf(a).join(' '))}</p><button type="button" class="${inn ? 'alt' : 'nav'}" data-s="${ref}" ${inn ? 'disabled' : ''}>${inn ? 'في الملاحظة ✓' : 'إضافتها إلى هذه الملاحظة'}</button></li>`; }).join('')}</ul>
        ${r.hits.length > shown.length ? '<div class="row"><button class="alt" id="sMore">عرض ٣٠ نتيجة أخرى</button></div>' : ''}`;
      $('sRes').querySelectorAll('[data-s]').forEach(b => { b.onclick = () => { if (add(b.dataset.s)) { b.textContent = 'في الملاحظة ✓'; b.className = 'alt'; b.disabled = true; } }; });
      if ($('sMore')) $('sMore').onclick = () => { nsq.more += 30; draw(); };
    };
    const find = () => {
      nsq.q = $('sQ').value; nsq.more = 30; const r = searchQuran(nsq.q);
      if (!r) { nsq.res = null; draw(); say('أدخل كلمتين على الأقل، على ألا يقل كل منهما عن حرفين.'); return; }
      nsq.res = r; say(''); draw();
    };
    $('sFind').onclick = find; $('sQ').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); find(); } };
    if ($('sSame')) $('sSame').onclick = () => {
      const texts = new Set(nb.refs.map(r => plainText(ayahBy(r))));
      nsq.res = { ws: null, hits: Q.ayat.filter(a => texts.has(plainText(a)) && !nb.refs.includes(a[0] + ':' + a[1])) }; nsq.more = 30; draw();
      if (!nsq.res.hits.length) $('sRes').innerHTML = '<p class="mute">لا توجد آية أخرى تطابق نص آيات الملاحظة تمامًا.</p>';
    };
    $('sAdd').onclick = () => {
      const sN = +$('sSura').value, aN = +$('sAyah').value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)), cnt = suraAyat(sN).length;
      if (!Number.isInteger(aN) || aN < 1 || aN > cnt) { say(`رقم الآية لازم يكون من ١ لـ ${ar(cnt)}.`); return; }
      if (add(`${sN}:${aN}`)) $('sAyah').value = '';
    };
    on('sBack', () => notesView(true)); on('sDone', () => { notesView(true); window.scrollTo(0, 0); });
    drawCur(); draw();
  }

  function notesView(edit) {
    currentView='notes';
    stopDict();
    if (edit && edit.refs) nb = { id: edit.id || null, refs: [...edit.refs], marks: JSON.parse(JSON.stringify(edit.marks||{})), text: edit.text || '' };
    else if (edit !== true) nb = { id: null, refs: [], marks: {}, text: '' };
    const sortRefs=refs=>[...refs].sort((x,y)=>{const a=ayahBy(x),b=ayahBy(y);return (a?.[0]||0)-(b?.[0]||0)||(a?.[1]||0)-(b?.[1]||0);});
    if (noteEditSession) {
      const state=noteEditSession, current=notes.get(state.id); if(!current){noteEditSession=null;notesView(true);return;}
      const results=state.res?`<p class="mute">${state.res.hits.length?`عُثر على ${countWord(state.res.hits.length)}.`:'لم يُعثر على آية مطابقة.'}</p><ul class="book">${state.res.hits.slice(0,30).map(a=>{const ref=`${a[0]}:${a[1]}`,added=state.refs.includes(ref);return `<li><button type="button" class="resbtn note-result${added?' is-added':''}" data-edit-add="${ref}" aria-pressed="${added}"><b>سورة ${name(a[0])}، الآية ${ar(a[1])}${added?' · أُضيفت ✓':''}</b><span class="mushaf sm">${added?noteMarkedText(a,state.marks[ref]||[],ref,'edit'):(state.res.ws?hl(a,state.res.ws):esc(wordsOf(a).join(' ')))}</span></button></li>`;}).join('')}${state.res.hits.length>30?'<p class="mute">تظهر أول ٣٠ نتيجة.</p>':''}</ul>`:'';
      const selected=sortRefs(state.refs).map(ref=>{const a=ayahBy(ref);return a?`<li class="note-edit-ayah"><p class="mushaf sm">${noteMarkedText(a,state.marks[ref]||[],ref,'edit')}</p><p class="mute">سورة ${name(a[0])}، الآية ${ar(a[1])}</p><button type="button" class="danger" data-edit-remove="${ref}">إزالة الآية</button></li>`:'';}).join('');
      h(`<button type="button" class="book-back note-edit-cancel" id="noteEditCancel">إلغاء</button><h2 class="note-edit-title">تعديل الملاحظة</h2><div class="note-edit-workspace"><section class="note-edit-verse-column"><h3>الآيات في الملاحظة (${countWord(state.refs.length)})</h3><ul class="note-modal-verses">${selected||'<li class="mute">لا توجد آيات في هذه الملاحظة.</li>'}</ul></section><section class="note-edit-controls-column"><div class="search-card"><h3>ابحث عن آية لإضافتها</h3><div class="notewrap"><label>كلمات من الآية<input id="noteEditQuery" value="${esc(state.q)}" autocomplete="off" placeholder="اكتب كلمات من الآية"></label><button type="button" class="main" id="noteEditSearch">ابحث</button></div>${results}</div><div class="note-compose"><label>تعديل الملاحظة<textarea id="noteEditText" style="font-size:19px;line-height:1.8;min-height:130px">${esc(state.text)}</textarea></label><div class="row"><button type="button" class="main" id="noteEditSave">احفظ التعديل</button></div></div></section></div>`);
      document.body.classList.add('notebook-screen');
      $('noteEditCancel').onclick=()=>{noteEditSession=null;notesView(true);};
      $('noteEditSearch').onclick=()=>{state.q=$('noteEditQuery').value.trim();state.res=searchQuran(state.q);state.text=$('noteEditText').value;notesView(true);};
      $('noteEditQuery').oninput=()=>{state.q=$('noteEditQuery').value;}; $('noteEditQuery').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('noteEditSearch').click();}};
      $('noteEditText').oninput=()=>{state.text=$('noteEditText').value;};
      app.querySelectorAll('[data-highlight-word][data-highlight-mode="edit"]').forEach(word=>{const toggle=()=>{const ref=word.dataset.highlightRef,index=+word.dataset.highlightIndex,marks=state.marks[ref]||[];state.marks[ref]=marks.includes(index)?marks.filter(x=>x!==index):[...marks,index];state.text=$('noteEditText').value;app.querySelectorAll('[data-highlight-word][data-highlight-mode="edit"]').forEach(x=>{if(x.dataset.highlightRef===ref&&+x.dataset.highlightIndex===index){const on=state.marks[ref].includes(index);x.classList.toggle('is-highlighted',on);x.setAttribute('aria-pressed',String(on));}});};word.onclick=e=>{e.preventDefault();e.stopPropagation();toggle();};word.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();toggle();}};});
      app.querySelectorAll('[data-edit-add]').forEach(b=>b.onclick=()=>{const ref=b.dataset.editAdd;if(state.refs.includes(ref)){state.refs=state.refs.filter(x=>x!==ref);delete state.marks[ref];}else state.refs.push(ref);state.text=$('noteEditText').value;notesView(true);});
      app.querySelectorAll('[data-edit-remove]').forEach(b=>b.onclick=()=>{state.refs=state.refs.filter(x=>x!==b.dataset.editRemove);state.text=$('noteEditText').value;notesView(true);});
      $('noteEditSave').onclick=async()=>{const latest=notes.get(state.id);if(!latest)return;const updated={...latest,refs:sortRefs(state.refs),marks:state.marks,text:$('noteEditText').value.trim(),upd:Date.now(),local:true};notes.set(state.id,updated);saveNotes();await ready;await pushNote(state.id,updated);noteEditSession=null;notesView(true);};
      return;
    }
    const allNotes = [...notes].sort((p,q)=>(p[1].at||0)-(q[1].at||0));
    const belongsToJuz = v => noteJuzShown !== null && (!noteJuzShown || (v.refs||[]).some(ref => { const a=ayahBy(ref); return a && a[7]===noteJuzShown; }));
    const inJuzNotes = allNotes.filter(([,v])=>belongsToJuz(v));
    /* السور المعروضة هي سور الجزء المختار وحده، وإن ارتبطت الملاحظة بآيات من أجزاء أخرى */
    const juzAyat=v=>(v.refs||[]).map(ayahBy).filter(a=>a && (!noteJuzShown || a[7]===noteJuzShown));
    const noteSuras=[...new Set(inJuzNotes.flatMap(([,v])=>juzAyat(v).map(a=>a[0])))].sort((a,b)=>a-b);
    const inSura=s=>inJuzNotes.filter(([,v])=>juzAyat(v).some(a=>a[0]===s));
    if(noteSuraShown && !noteSuras.includes(noteSuraShown)) noteSuraShown=0;
    const list = noteSuraShown ? inSura(noteSuraShown) : [];
    const noteSuraCards=noteSuras.map(s=>`<button type="button" class="nc note-open-card sura-card" data-note-sura="${s}"><span class="nno">${ar(s)}</span><span class="sura-card-text"><b>سورة ${name(s)}</b><small>${noteCount(inSura(s).length)}</small></span><span class="note-open-arrow" aria-hidden="true">←</span></button>`).join('');
    const PER=8, pages=Math.max(1,Math.ceil(list.length/PER)); notePage=Math.min(notePage,pages-1);
    const shown=list.slice(notePage*PER,(notePage+1)*PER);
    const num=new Map(allNotes.map(([k],i)=>[k,i+1]));
    const pager=pages>1?`<div class="row pager"><button class="nav" data-np="-1" ${notePage?'':'disabled'}>→ السابقة</button><span class="mute">صفحة ${ar(notePage+1)} من ${ar(pages)}</span><button class="nav" data-np="1" ${notePage<pages-1?'':'disabled'}>التالية ←</button></div>`:'';
    const noteCards=shown.map(([k,v])=>{const no=num.get(k),hue=(no*47)%360,t=(v.text||'').trim();return `<button type="button" class="nc note-open-card" data-note-open="${k}" style="--h:${hue}"><span class="nno">${ar(no)}</span><span class="ntt">${t?esc(t):'ملاحظة على آية'}</span><span class="ncnt">${countWord(v.refs.length)}</span><span class="note-open-arrow" aria-hidden="true">←</span></button>`;}).join('');
    const juzOptions=`<option value="" disabled ${noteJuzShown===null?'selected':''}>اختر الجزء</option><option value="0">كل الأجزاء</option>${Array.from({length:30},(_,i)=>`<option value="${i+1}">الجزء ${ar(i+1)}</option>`).join('')}`;
    const hits=nsq.res?nsq.res.hits.slice(0,30):[];
    const searchResults=nsq.res?`<p class="mute">${nsq.res.hits.length?`عُثر على ${countWord(nsq.res.hits.length)}.`:'لم يُعثر على آية مطابقة.'}</p><ul class="book">${hits.map(a=>{const ref=`${a[0]}:${a[1]}`,added=nb.refs.includes(ref);return `<li><button type="button" class="resbtn note-result${added?' is-added':''}" data-note-add-ref="${ref}" aria-pressed="${added}"><b>سورة ${name(a[0])}، الآية ${ar(a[1])}${added?' · أُضيفت ✓':''}</b><span class="mushaf sm">${added?noteMarkedText(a,nb.marks[ref]||[],ref,'new'):(nsq.res.ws?hl(a,nsq.res.ws):esc(wordsOf(a).join(' ')))}</span></button></li>`;}).join('')}${nsq.res.hits.length>hits.length?'<div class="row"><button type="button" class="alt" id="nSearchMore">اعرض مزيدًا من الآيات</button></div>':''}</ul>`:'';
    h(`<button type="button" class="book-back" id="bookBack" aria-label="رجوع">←</button><h2>دفتر ملاحظاتي</h2>
      <div class="book-columns notes-columns">
        <section class="book-column notes-list-column"><label class="book-filter">اختر الجزء<select id="nJuz">${juzOptions}</select></label>${noteJuzShown===null?'':noteSuraShown?`<button type="button" class="alt sura-back" id="noteSurasBack">→ رجوع إلى السور</button><h2>ملاحظات سورة ${name(noteSuraShown)} (${ar(list.length)})</h2>${pager}<div class="ncs">${noteCards}</div>${pager}`:noteSuras.length?`<div class="ncs sura-cards">${noteSuraCards}</div>`:'<p class="mute">لا توجد ملاحظات في هذا الجزء.</p>'}</section>
        <section class="book-column note-editor-column"><div class="search-card"><h2>ابحث عن آية لإضافتها إلى ملاحظتك</h2><div class="notewrap"><label>كلمات من الآية<input id="nSearchQ" autocomplete="off" placeholder="اكتب كلمات من الآية"></label><button type="button" class="main" id="nSearchGo">ابحث</button></div><p class="mute" id="nSearchMsg" role="status"></p><div id="nSearchResults">${searchResults}</div></div>${nb.refs.length?`<div class="note-compose"><h2>${nb.id?'تعديل الملاحظة':'اكتب ملاحظتك'}</h2><p class="mute">تم اختيار ${countWord(nb.refs.length)}. اضغط على الآيات لإضافتها أو إزالتها، ثم اضغط على الكلمات داخل الآية لإبرازها.</p><label>ملاحظتك<textarea id="nText" placeholder="يمكنك تركها فارغة إن أردت" style="font-size:20px;line-height:1.9;min-height:110px"></textarea></label><p class="mute" id="nMsg" role="status"></p><div class="row"><button class="main" id="nSave">${nb.id?'احفظ التعديل':'احفظ الملاحظة'}</button></div></div>`:''}

        </section>
      </div>`);
    document.body.classList.add('notebook-screen');
    $('nJuz').value=noteJuzShown===null?'':String(noteJuzShown); $('nJuz').onchange=()=>{noteJuzShown=$('nJuz').value===''?null:+$('nJuz').value;noteSuraShown=0;notePage=0;notesView(true);};
    if($('noteSurasBack'))on('noteSurasBack',()=>{noteSuraShown=0;notePage=0;notesView(true);});
    app.querySelectorAll('[data-note-sura]').forEach(b=>{b.onclick=()=>{noteSuraShown=+b.dataset.noteSura;notePage=0;notesView(true);};});
    if($('nText')){$('nText').value=nb.text; $('nText').oninput=()=>{nb.text=$('nText').value;};}
    $('nSearchQ').value=nsq.q;
    const msg=t=>{$('nMsg').textContent=t;};
    $('nSearchQ').oninput=()=>{nsq.q=$('nSearchQ').value;};
    $('nSearchGo').onclick=()=>{nsq.q=$('nSearchQ').value.trim();nsq.more=30;nsq.res=searchQuran(nsq.q);$('nSearchMsg').textContent=nsq.res?'':'أدخل كلمتين على الأقل للبحث.';notesView(true);};
    app.querySelectorAll('[data-highlight-word][data-highlight-mode="new"]').forEach(word=>{const toggle=()=>{const ref=word.dataset.highlightRef,index=+word.dataset.highlightIndex,marks=nb.marks[ref]||[];nb.marks[ref]=marks.includes(index)?marks.filter(x=>x!==index):[...marks,index];nb.text=$('nText')?.value||nb.text;app.querySelectorAll('[data-highlight-word][data-highlight-mode="new"]').forEach(x=>{if(x.dataset.highlightRef===ref&&+x.dataset.highlightIndex===index){const on=nb.marks[ref].includes(index);x.classList.toggle('is-highlighted',on);x.setAttribute('aria-pressed',String(on));}});};word.onclick=e=>{e.preventDefault();e.stopPropagation();toggle();};word.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();toggle();}};});
    app.querySelectorAll('[data-note-add-ref]').forEach(b=>{b.onclick=()=>{const ref=b.dataset.noteAddRef;if(nb.refs.includes(ref)){nb.refs=nb.refs.filter(x=>x!==ref);delete nb.marks[ref];}else nb.refs.push(ref);notesView(true);};});
    if($('nSearchMore'))$('nSearchMore').onclick=()=>{nsq.more+=30;notesView(true);};
    on('bookBack',setup);
    const closeNoteModal=()=>document.querySelector('[data-note-modal]')?.remove();
    const renderNoteModal=(k,editing=false,query='',result=null,editRefs=null,editText=null)=>{
      const v=notes.get(k);if(!v)return;
      const selected=editRefs||[...(v.refs||[])],text=editText===null?(v.text||''):editText;
      let modal=document.querySelector('[data-note-modal]');
      if(!modal){document.body.insertAdjacentHTML('beforeend','<div class="note-modal-backdrop square-backdrop" data-note-modal data-global-ayah-modal="true"><section class="note-modal" role="dialog" aria-modal="true" aria-labelledby="noteModalTitle"></section></div>');modal=document.querySelector('[data-note-modal]');}
      const refs=selected.map(r=>{const a=ayahBy(r);return a?`<li><p class="mushaf sm">${noteMarkedText(a,v.marks?.[r]||[])}</p><p class="mute">سورة ${name(a[0])}، الآية ${ar(a[1])}</p>${editing?`<button type="button" class="danger" data-modal-remove-ref="${r}">إزالة الآية</button>`:`<button type="button" class="alt" data-modal-open="${r}">افتحها في المصحف</button>`}</li>`:'';}).join('');
      const found=result?`<p class="mute">${result.hits.length?`عُثر على ${countWord(result.hits.length)}.`:'لم يُعثر على آية مطابقة.'}</p><ul class="book">${result.hits.slice(0,30).map(a=>{const ref=`${a[0]}:${a[1]}`,added=selected.includes(ref);return `<li><button type="button" class="resbtn note-result${added?' is-added':''}" data-modal-add-ref="${ref}" aria-pressed="${added}"><b>سورة ${name(a[0])}، الآية ${ar(a[1])}${added?' · أُضيفت ✓':''}</b><span class="mushaf sm">${result.ws?hl(a,result.ws):esc(wordsOf(a).join(' '))}</span></button></li>`;}).join('')}${result.hits.length>30?`<p class="mute">تظهر أول ٣٠ نتيجة.</p>`:''}</ul>`:'';
      modal.firstElementChild.innerHTML=`<button type="button" class="note-modal-close" aria-label="إغلاق">×</button>${editing?`<h2 id="noteModalTitle">تعديل الملاحظة</h2><div class="note-edit-layout"><section class="note-edit-search"><h3>ابحث عن آية لإضافتها</h3><div class="notewrap"><label>كلمات من الآية<input id="modalNoteQuery" value="${esc(query)}" autocomplete="off" placeholder="اكتب كلمات من الآية"></label><button type="button" class="main" data-modal-search>ابحث</button></div>${found}</section><section class="note-edit-verses"><h3>الآيات المضافة (${countWord(selected.length)})</h3><ul class="note-modal-verses">${refs||'<li class="mute">لم تُضف آيات بعد.</li>'}</ul></section></div><label class="note-edit-text-label">تعديل الملاحظة<textarea id="modalNoteText" style="font-size:19px;line-height:1.8;min-height:100px">${esc(text)}</textarea></label><div class="row note-modal-actions"><button type="button" class="main" data-modal-save>احفظ التعديل</button><button type="button" class="alt" data-modal-cancel-edit>إلغاء التعديل</button></div>`:`<header class="square-head"><h2 id="noteModalTitle">${esc(text.trim()||'ملاحظة على آية')}</h2></header><div class="square-body"><ul class="note-modal-verses">${refs}</ul></div><footer class="square-foot"><button type="button" class="main" data-modal-edit>تعديل الملاحظة</button><button type="button" class="danger" data-modal-delete>حذف</button></footer>`}`;
      modal.querySelector('.note-modal').classList.toggle('square-dialog', !editing);
      modal.onclick=async e=>{
        if(e.target===modal||e.target.closest('.note-modal-close')){closeNoteModal();return;}
        const open=e.target.closest('[data-modal-open]');if(open){const ref=open.dataset.modalOpen;closeNoteModal();mushafView({ref});return;}
        if(e.target.closest('[data-modal-edit]')){noteEditSession={id:k,refs:[...(v.refs||[])],marks:JSON.parse(JSON.stringify(v.marks||{})),text:v.text||'',q:'',res:null};closeNoteModal();notesView(true);return;}
        if(e.target.closest('[data-modal-cancel-edit]')){renderNoteModal(k,false);return;}
        if(e.target.closest('[data-modal-search]')){const q=modal.querySelector('#modalNoteQuery').value.trim(),res=searchQuran(q);renderNoteModal(k,true,q,res,[...selected],modal.querySelector('#modalNoteText').value);return;}
        const add=e.target.closest('[data-modal-add-ref]');if(add){const ref=add.dataset.modalAddRef,next=selected.includes(ref)?selected.filter(x=>x!==ref):[...selected,ref];renderNoteModal(k,true,modal.querySelector('#modalNoteQuery').value,result,next,modal.querySelector('#modalNoteText').value);return;}
        const remove=e.target.closest('[data-modal-remove-ref]');if(remove){renderNoteModal(k,true,query,result,selected.filter(x=>x!==remove.dataset.modalRemoveRef),modal.querySelector('#modalNoteText').value);return;}
        if(e.target.closest('[data-modal-save]')){const updated={...v,refs:[...selected],text:modal.querySelector('#modalNoteText').value.trim(),upd:Date.now(),local:true};notes.set(k,updated);saveNotes();await ready;await pushNote(k,updated);const card=app.querySelector(`[data-note-open="${k}"] .ntt`);if(card)card.textContent=updated.text||'ملاحظة على آية';renderNoteModal(k,false);return;}
        if(e.target.closest('[data-modal-delete]')){if(!window.confirm('هل تريد حذف هذه الملاحظة؟'))return;const ok=await removeNote(k);if(ok){closeNoteModal();notesView(true);}return;}
      };
    };
    const openNoteModal=k=>renderNoteModal(k,false);
    app.querySelectorAll('[data-note-open]').forEach(b=>b.onclick=()=>openNoteModal(b.dataset.noteOpen));
    if($('nSave'))$('nSave').onclick=async()=>{
      if(!nb.refs.length){const status=$('nMsg');if(status)status.textContent='اختر آية واحدة على الأقل قبل حفظ الملاحظة.';return;}
      const button=$('nSave'),text=$('nText').value.trim(),k=nb.id||'n'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),old=notes.get(k);
      const v={refs:sortRefs(nb.refs),marks:nb.marks,text,at:old?old.at:Date.now(),upd:Date.now(),local:true};
      notes.set(k,v);saveNotes();button.disabled=true;button.textContent='جارٍ الحفظ…';
      await ready;await pushNote(k,v);
      nb={id:null,refs:[],marks:{},text:''};nsq={q:'',res:null,more:30};noteJuzShown=0;noteSuraShown=0;notePage=0;notesView();
    };
    app.querySelectorAll('[data-np]').forEach(b=>{b.onclick=()=>{notePage+=+b.dataset.np;notesView(true);window.scrollTo(0,0);};});
  }

  function setupSiteMenu() {
    const trigger = $('siteMenuToggle'), drawer = $('siteMenu'), backdrop = $('siteMenuBackdrop'), close = $('siteMenuClose');
    const setOpen = open => {
      drawer.hidden = !open; backdrop.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      document.body.classList.toggle('site-menu-open', open);
      if (open) close.focus(); else trigger.focus();
    };
    trigger.onclick = () => setOpen(true);
    close.onclick = () => setOpen(false);
    backdrop.onclick = () => setOpen(false);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !drawer.hidden) setOpen(false); });
    drawer.querySelectorAll('[data-site-view]').forEach(button => {
      button.onclick = () => {
        const view = button.dataset.siteView;
        setOpen(false);
        if (view === 'recite') setup();
        else if (view === 'mistakes') notebook();
        else if (view === 'notes') notesView();
        else if (view === 'mushaf') mushafView();
        else if (view === 'search') { searchReturn=currentView; searchView(); }
      };
    });
    const themeButton=$('themeToggle');
    const applyTheme=theme=>{
      document.documentElement.dataset.theme=theme;
      try{localStorage.setItem('tasmee-theme-choice-v2',theme);}catch(e){}
      const label=theme==='dark'?'التبديل إلى الوضع الفاتح':'التبديل إلى الوضع الداكن';
      themeButton.setAttribute('aria-label',label);
      themeButton.title=label;
      themeButton.setAttribute('aria-pressed',String(theme==='dark'));
    };
    let savedTheme=null;try{savedTheme=localStorage.getItem('tasmee-theme-choice-v2');}catch(e){}
    if(savedTheme==='dark'||savedTheme==='light')applyTheme(savedTheme);
    else applyTheme('light');
    themeButton.onclick=()=>applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
  }

  const appStateKey = 'tasmee-current-view-v1';
  const ayahRef = a => a ? `${a[0]}:${a[1]}` : null;
  const ayahFromRef = ref => {
    if (!ref) return null;
    const [s, n] = String(ref).split(':').map(Number);
    return Q.ayat.find(a => a[0] === s && a[1] === n) || null;
  };
  function saveAppState() {
    try {
      const saved = { view: currentView, searchReturn, page: rd.page,
        q: $('rQ')?.value || $('mushafSearchQ')?.value || rd.q, sel: rd.sel, scroll: window.scrollY,
        reciteOverride, summaryPageIndex };
      if (currentView === 'setup') {
        saved.setup = Object.fromEntries(['sura', 'tash', 'view', 'mode', 'from', 'to'].map(id => [id, $(id)?.value || '']));
      }
      if (session) {
        const x = session;
        saved.session = {
          s: x.s, pages: x.pages, ayahRange: x.ayahRange ? x.ayahRange.map(ayahRef) : null,
          pi: x.pi, ai: x.ai, first: x.first, total: x.total, tashkeel: x.tashkeel,
          voice: x.voice, whole: x.whole, mixed: !!x.mixed, reviewOnly: !!x.reviewOnly,
          queue: x.reviewOnly ? (x.groups || [x.list]).map(g => g.map(a => `${a[0]}:${a[1]}`)) : null, grouped: !!x.groups,
          review: (x.review || []).map(ayahRef), errors: (x.errors || []).map(ayahRef),
          forgot: (x.forgot || []).map(ayahRef), seen: (x.seen || []).map(ayahRef),
          results: [...(x.results || new Map())].map(([a, v]) => [ayahRef(a), v]),
          sts: [...(x.sts || new Map())].map(([a, v]) => [ayahRef(a), v])
        };
      }
      if (currentView === 'recitation') {
        const out = $('out');
        const inputText = $('t')?.value || '';
        saved.checked = session?.whole ? !!$('sumV') : !!out?.querySelector('.feedback-title, #saveVerseError');
        const currentAyah = session?.list?.[session.ai];
        saved.restoreKey = session ? `${session.s}:${session.pi}:${session.whole ? 'page' : ayahRef(currentAyah)}` : '';
        let previous = null;
        try { previous = JSON.parse(sessionStorage.getItem(appStateKey) || 'null'); } catch (e) {}
        const sameRestoreTarget = previous?.restoreKey === saved.restoreKey;
        saved.restoreText = saved.checked
          ? (inputText.trim() || (sameRestoreTarget ? previous?.restoreText || previous?.text || '' : ''))
          : '';
        /* لا نعيد نص التسجيل إلى خانة التلاوة بعد التحديث؛ نحتفظ به فقط لإعادة عرض التصحيح المحفوظ. */
        saved.text = '';
        saved.revealed = !!out?.querySelector('.feedback-answer');
        saved.peek = !!$('peekBox') && !$('peekBox').hidden;
        saved.wordPicker = !!out?.querySelector('.recite-word-picker');
      }
      sessionStorage.setItem(appStateKey, JSON.stringify(saved));
    } catch (e) {}
  }

  function restoreAppState() {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(appStateKey) || 'null'); } catch (e) { return false; }
    if (!saved || !saved.view) return false;
    rd.page = Math.min(604, Math.max(1, Number(saved.page) || 1));
    rd.q = saved.q || ''; rd.sel = saved.sel || null; searchReturn = saved.searchReturn || 'welcome';
    reciteOverride = saved.reciteOverride ?? null; summaryPageIndex = Number(saved.summaryPageIndex) || 0;
    if (saved.session) {
      const v = saved.session, pages = (v.pages || []).map(Number).filter(Number.isFinite);
      const x = session = {
        s: +v.s, all: pagesOf(+v.s), pages, ayahRange: v.ayahRange ? v.ayahRange.map(ayahFromRef).filter(Boolean) : null,
        pi: Math.max(0, Math.min(pages.length - 1, +v.pi || 0)), ai: Math.max(0, +v.ai || 0),
        first: +v.first || 0, total: +v.total || 0, tashkeel: !!v.tashkeel, voice: !!v.voice, whole: !!v.whole,
        mixed: !!v.mixed, reviewOnly: !!v.reviewOnly,
        review: (v.review || []).map(ayahFromRef).filter(Boolean), errors: (v.errors || []).map(ayahFromRef).filter(Boolean),
        forgot: (v.forgot || []).map(ayahFromRef).filter(Boolean), seen: (v.seen || []).map(ayahFromRef).filter(Boolean),
        results: new Map((v.results || []).map(([ref, result]) => [ayahFromRef(ref), result]).filter(([a]) => a)),
        sts: new Map((v.sts || []).map(([ref, status]) => [ayahFromRef(ref), status]).filter(([a]) => a))
      };
      if (x.reviewOnly && v.queue) {
        /* مراجعة الدفتر: نستعيد الآيات المحددة نفسها */
        const groups = v.queue.map(g => g.map(ayahFromRef).filter(Boolean));
        if (v.grouped) { x.groups = groups; setPageList(x); } else x.list = groups[0];
        x.s = x.list[0][0];
      } else x.list = pages.length ? sessionPageAyat(x, pages[x.pi]) : [];
      x.ai = Math.min(x.ai, Math.max(0, x.list.length - 1));
    }
    if (saved.view === 'welcome') welcome();
    else if (saved.view === 'setup') {
      setup();
      const values = saved.setup || {};
      if (values.sura) { $('sura').value = values.sura; $('sura').dispatchEvent(new Event('change')); }
      for (const id of ['tash', 'view', 'mode']) if (values[id]) { $(id).value = values[id]; $(id).dispatchEvent(new Event('change')); }
      if (values.from) $('from').value = values.from;
      if (values.to) $('to').value = values.to;
      saveAppState();
    } else if (saved.view === 'recitation' && session && session.list.length) {
      const restoreText = saved.restoreText || (saved.checked ? saved.text || '' : '');
      if (session.whole) {
        pageWhole(restoreText);
        if (saved.checked && restoreText) {
          $('check').click();
          $('t').value = '';
        }
      } else {
        recite(reciteOverride === null ? undefined : reciteOverride, restoreText, !!saved.checked && !!restoreText);
        if (restoreText) $('t').value = '';
        if (saved.peek) $('peek')?.click();
        if (!restoreText && saved.revealed) $('ans')?.click();
        else if (!restoreText && saved.wordPicker) $('tWord')?.click();
      }
    } else if (saved.view === 'recitation') {
      /* جلسة غير مكتملة: ارجع إلى نفس إعدادات الورد بدل شاشة فارغة. */
      setup();
    } else if (saved.view === 'summary' && session) summary(summaryPageIndex);
    else if (saved.view === 'mushaf') mushafView({ open: false });
    else if (saved.view === 'search') { searchView(); if (rd.q) $('rFind').click(); }
    else if (saved.view === 'mistakes') notebook();
    else if (saved.view === 'notes') notesView(true);
    else welcome();
    /* العودة إلى نفس موضع التمرير في الصفحة */
    if (saved.scroll > 0) window.setTimeout(() => window.scrollTo(0, saved.scroll), 100);
    return true;
  }

  function welcome() {
    currentView='welcome';
    stopDict();
    document.body.classList.add('welcome-active', 'welcome-pending');
    app.innerHTML = `<section class="welcome-screen" aria-label="مقدمة الموقع">
      <div class="welcome-copy">
        <div class="welcome-verse-frame">
          <p class="welcome-ayah" lang="ar">﴿وَلَقَدْ يَسَّرْنَا الْقُرْءَانَ لِلذِّكْرِ فَهَلْ مِن مُّدَّكِرٍ﴾</p>
          <p class="welcome-reference">سورة القمر · الآية ١٧</p>
        </div>
        <span class="welcome-mark" aria-hidden="true">۞</span>
        <h1 class="welcome-title"><span>القرآن الكريم</span></h1>

      </div>
      <button type="button" class="main big welcome-start" id="welcomeStart">ابدأ التلاوة</button>
      <p class="welcome-caption">تلاوةٌ بتدبّر، ومراجعةٌ تُعين على تثبيت الحفظ.</p>

    </section>`;
    window.setTimeout(() => { document.body.classList.remove('welcome-pending'); document.body.classList.add('welcome-revealed'); }, 1000);
    on('welcomeStart', setup);
    onBook();
  }
  function setup() {
    currentView='setup';
    document.body.classList.remove('welcome-active', 'welcome-pending', 'welcome-revealed');
    stopDict();
    h(`<button type="button" class="setup-back-arrow" id="setupBack" aria-label="العودة إلى الترحيب">←</button><h2>ما ورد اليوم؟</h2>
      <label>السورة<select id="sura"><option value="" selected disabled>اختر السورة</option>${Q.names.map((n, i) => `<option value="${i + 1}">${ar(i + 1)}. ${n}</option>`).join('')}</select></label>
      <p class="mute" id="info" hidden></p>
      <label>طريقة التلاوة<select id="tash"><option value="" selected disabled>اختر طريقة التلاوة</option><option value="1">بالضبط (الحروف وتشكيل الكلمات)</option><option value="0">بدون الضبط (الكلمات فقط)</option></select></label>
      <label>شكل التلاوة<select id="view"><option value="" selected disabled>اختر مقدار التلاوة</option><option value="0">بمقدار آية</option><option value="1">بمقدار صفحة</option></select></label>
      <label>الكم<select id="mode"><option value="" selected disabled>اختر كم التلاوة</option><option value="all">السورة كاملة</option><option value="one">صفحة واحدة</option><option value="range">من صفحة إلى صفحة</option><option value="ayahRange">من آية إلى آية</option></select></label>
      <div class="range-fields" id="rangeFields" hidden>
        <label id="fromBox" hidden>من صفحة<select id="from"><option value="">اختر صفحة البداية</option></select></label>
        <label id="toBox" hidden>إلى صفحة<select id="to"><option value="">اختر صفحة النهاية</option></select></label>
      </div>
      <div class="row"><button class="main" id="go">ابدأ التلاوة</button></div>`);
    $('app').querySelector('section').classList.add('setup-panel');
    document.body.classList.add('setup-screen');
    on('setupBack',welcome);
    onBook = () => {};
    let optionKind = '', pageOptions = '', ayahOptions = '';
    const sync = () => {
      const mode = $('mode').value, kind = mode === 'ayahRange' ? 'ayah' : 'page';
      const needsFrom = mode === 'one' || mode === 'range' || mode === 'ayahRange';
      const needsTo = mode === 'range' || mode === 'ayahRange';
      $('fromBox').hidden = !needsFrom; $('toBox').hidden = !needsTo; $('rangeFields').hidden = !needsFrom;
      $('fromBox').firstChild.textContent = mode === 'one' ? 'الصفحة' : mode === 'ayahRange' ? 'من الآية' : 'من صفحة';
      $('toBox').firstChild.textContent = mode === 'ayahRange' ? 'إلى الآية' : 'إلى صفحة';
      if (kind !== optionKind) {
        $('from').innerHTML = kind === 'ayah' ? ayahOptions : pageOptions;
        $('to').innerHTML = kind === 'ayah' ? ayahOptions : pageOptions;
        optionKind = kind;
      }
      if (needsTo) {
        const startValue = $('from').value, endValue = $('to').value;
        const options = kind === 'ayah' ? ayahOptions : pageOptions;
        const values = [...options.matchAll(/<option value="(\d+)"/g)].map(m => +m[1]);
        const allowed = values.filter(v => startValue === '' || v >= +startValue);
        const placeholder = kind === 'ayah' ? '<option value="">اختر آية النهاية</option>' : '<option value="">اختر صفحة النهاية</option>';
        const labels = kind === 'ayah' ? ayahOptions : pageOptions;
        const filtered = allowed.map(v => { const match = labels.match(new RegExp(`<option value="${v}">.*?</option>`)); return match ? match[0] : ''; }).join('');
        $('to').innerHTML = placeholder + filtered;
        if (endValue !== '' && allowed.includes(+endValue)) $('to').value = endValue;
      }
    };
    const syncQuantityOptions = () => {
      const ayahRange = $('mode').value === 'ayahRange';
      const pageView = $('view').querySelector('option[value="1"]');
      const ayahRangeMode = $('mode').querySelector('option[value="ayahRange"]');
      if (ayahRange) $('view').value = '0';
      pageView.hidden = pageView.disabled = ayahRange;
      ayahRangeMode.hidden = ayahRangeMode.disabled = $('view').value === '1';
    };
    const fill = () => {
      const s = +$('sura').value;
      if (!s) {
        $('info').textContent = ''; $('info').hidden = true;
        pageOptions = '<option value="">اختر صفحة البداية</option>';
        ayahOptions = '<option value="">اختر آية البداية</option>';
        optionKind = ''; sync(); return;
      }
      const p = pagesOf(s), ayat = suraAyat(s);
      $('info').textContent = `عدد صفحاتها: ${ar(p.length)} (في المصحف من ${ar(p[0])} إلى ${ar(p[p.length - 1])})`;
      $('info').hidden = false;
      pageOptions = '<option value="">اختر صفحة البداية</option>' + p.map((n, i) => `<option value="${i}">الصفحة ${ar(i + 1)} من السورة (رقم ${ar(n)} في المصحف)</option>`).join('');
      ayahOptions = '<option value="">اختر آية البداية</option>' + ayat.map(a => `<option value="${a[1]}">الآية ${ar(a[1])}</option>`).join('');
      optionKind = ''; sync();
    };
    $('sura').onchange = fill; $('mode').onchange = () => { $('from').value = ''; $('to').value = ''; optionKind = ''; syncQuantityOptions(); sync(); }; $('view').onchange = () => { syncQuantityOptions(); }; $('from').onchange = sync; $('to').onchange = sync;
    on('go', () => {
      const s = +$('sura').value, mode = $('mode').value, tashMode = $('tash').value, viewMode = $('view').value;
      if (!s) { $('sura').focus(); return; }
      if (!tashMode) { $('tash').focus(); return; }
      if (!viewMode) { $('view').focus(); return; }
      if (!mode) { $('mode').focus(); return; }
      if ((mode === 'one' || mode === 'range' || mode === 'ayahRange') && $('from').value === '') { $('from').focus(); return; }
      if ((mode === 'range' || mode === 'ayahRange') && $('to').value === '') { $('to').focus(); return; }
      const p = pagesOf(s);
      const ayahRange = mode === 'ayahRange' ? suraAyat(s).filter(a => a[1] >= +$('from').value && a[1] <= +$('to').value) : null;
      const selectedPages = ayahRange ? [...new Set(ayahRange.map(a => a[2]))] : p.slice(mode === 'all' ? 0 : +$('from').value, mode === 'all' ? p.length : mode === 'one' ? +$('from').value + 1 : +$('to').value + 1);
      store.set({ ...store.get(), sura: s });
      const tashkeel = tashMode === '1', voice = false, whole = viewMode === '1';
      store.set({ ...store.get(), tash: tashkeel, voice, whole });
      session = { s, all: p, pages: selectedPages, ayahRange, pi: 0, first: 0, total: 0, review: [], errors: [], forgot: [], results: new Map(), tashkeel, voice, whole };
      session.list = sessionPageAyat(session, session.pages[0]);
      session.ai = 0;
      if (whole) pageWhole(); else recite();
    });
  }
  function mountDictation(t, withT, targets = {}) {
    return dictReady.then(() => {
      const mic = $(targets.mic || 'mic');
      const dn = $(targets.status || 'dn'); let heard = false;
      if (!mic) return;
      mic.hidden = false;
      if (!dict) { mic.disabled=true; if(dn)dn.textContent='التسجيل الصوتي غير متاح في هذا المتصفح؛ يمكنك كتابة الآية.'; return; }
      if (mic.dataset.on) return;
      mic.dataset.on = '1';
      let baseText=t.value.trimEnd(),finalText='',interimText='';
      /* كتابة التفريغ في الخانة مع متابعة آخر الكلام: إن كانت الخانة عند آخرها ننزل معها، وإن كانت المستخدمة صاعدة تقرأ ما قبله نبقيها في مكانها (المتصفح يرجعها لأعلى عند كل تغيير للنص) */
      const put=v=>{const atEnd=t.scrollHeight-t.scrollTop-t.clientHeight<60,prev=t.scrollTop;t.value=v;t.scrollTop=atEnd?t.scrollHeight:prev;};
      const syncTypedText=()=>{baseText=t.value.trimEnd();finalText='';interimText='';};
      t.addEventListener('input',syncTypedText);
      const say = (txt, perm) => {
        dn.textContent = txt;
        if (perm) { const pb = document.createElement('button'); pb.type = 'button'; pb.className = 'alt'; pb.textContent = 'افتح صلاحيات الصفحة'; pb.onclick = async () => { try { const pm = await claude.use('permissions'); await pm.manage(); } catch (e) {} }; dn.append(' ', pb); }
      };
      const WHY = { not_granted: ['لم يُسمح للصفحة باستخدام الميكروفون.', true], dismissed: ['أُغلق طلب الإذن. اضغط مرة أخرى واسمح باستخدام الميكروفون.', false], rate_limited: ['الخدمة مشغولة الآن. حاول بعد قليل.', false], upstream_error: ['حدثت مشكلة في الميكروفون أو في تحويل الصوت إلى نص. حاول مرة أخرى.', false], unavailable: ['التعرّف الصوتي غير متاح الآن. اكتب الآية يدويًا.', false], no_speech: ['لم يلتقط المتصفح كلامًا. تحقّق من الميكروفون ثم حاول مرة أخرى.', false], hidden: ['توقف التسجيل لأن الصفحة لم تعد ظاهرة.', false] };
      const offs = [
        dict.onPartial(e => { if (e.text) { interimText=snapSpelling(e.text.trim());put([baseText,finalText,interimText].filter(Boolean).join(' '));saveAppState();say('جارٍ تفريغ التلاوة في خانة الكتابة…'); } }),
        dict.onFinal(e => { heard = true;interimText='';finalText=[finalText,snapSpelling(e.text.trim())].filter(Boolean).join(' ');put([baseText,finalText].filter(Boolean).join(' '));saveAppState();say('ظهر النص المفرّغ في الخانة. راجعه قبل تصحيح الصفحة؛ فقد يخطئ التعرّف الصوتي.'); }),
        dict.onState(e => {
          mic.textContent = micLabel(e.state);
          if (e.state === 'starting') { heard = false;baseText=t.value.trimEnd();finalText='';interimText='';say('جارٍ فتح الميكروفون… لو ظهر سؤال إذن، وافق.'); }
          else if (e.state === 'listening') say('جارٍ الاستماع، ابدأ التلاوة الآن…');
          else if (e.state === 'idle') {
            if(interimText){heard=true;finalText=[finalText,interimText].filter(Boolean).join(' ');interimText='';put([baseText,finalText].filter(Boolean).join(' '));}
            const w = WHY[e.reason];
            if (w) say(w[0], w[1]);
            else say(heard ? 'النص المفرّغ ظاهر في الخانة. راجعه وصحّحه قبل مراجعة الورد؛ فقد يخطئ المتصفح في التعرّف على الكلام.' : 'لم يُلتقط صوت. حاول مرة أخرى واقترب من الميكروفون.');
          }
          saveAppState();
        })
      ];
      dictOff = () => {offs.forEach(f => f());t.removeEventListener('input',syncTypedText);};
      /* لو الميكروفون شغّال أصلًا (انتقلنا لآية أو صفحة أخرى) يظهر الزر «إيقاف التسجيل» لا «اتلُ بصوتك» */
      if (dict.active()) { const s0 = dictState !== 'idle' ? dictState : 'listening'; mic.textContent = micLabel(s0); say(s0 === 'starting' ? 'جارٍ فتح الميكروفون… لو ظهر سؤال إذن، وافق.' : 'جارٍ الاستماع، تابع التلاوة…'); }
      mic.onclick = async () => {
        if (dict.active()) { dict.stop().catch(() => {}); return; }
        /* بدء تلاوة جديدة: يختفي شريطا التلاوة القديمة والحصري ويرجع زر المقارنة لوضعه الأصلي */
        window.TasmeeRecorder?.stopPlayback(); window.HusaryPlayer?.stop();
        if (window.TasmeeRecorder?.isManual()) await window.TasmeeRecorder.stopManual(); /* الميكروفون لواحد فقط: نوقف التسجيل المستقل قبل التفريغ */
        window.TasmeeRecorder?.prepare();
        const opts = noLang ? undefined : { language: 'ar' };
        dict.start(opts).catch(err => {
          const c = err && err.code;
          if (c === 'unavailable' && opts) { noLang = true; say('التعرّف إلى العربية غير متاح بهذه الطريقة. اضغط مرة أخرى لاستخدام لغة جهازك.'); }
          else if (WHY[c]) say(WHY[c][0], WHY[c][1]);
          else if (c !== 'stopped') say('تعذّر بدء التسجيل. حاول مرة أخرى.');
        });
      };
    });
  }

  /* تسجيل صوت القارئة: يستمر الميكروفون بين الآيات والصفحات، ويُحفظ كل مقطع تحت آيته أو صفحته،
     فعند الضغط على «تشغيل» يبدأ الصوت من الآية (أو الصفحة) الواقفة عندها مهما كان قبلها من تلاوة. */
  const pageUnitOf = x => `p:${x.s}:${x.pages[x.pi]}`;
  function recBoxHtml(p) {
    return `<div class="rec-box" id="${p}Box" hidden><div class="rec-actions"><button type="button" class="alt" id="${p}Rec">سجّل تلاوتي</button><button type="button" class="alt" id="${p}Play">تشغيل تسجيل تلاوتي</button><button type="button" class="alt" id="${p}Compare">قارن تلاوتي بالحصري</button></div><label class="rec-toggle"><input type="checkbox" id="${p}On"> سجّل صوتي أثناء التلاوة</label><p class="mute rec-note" id="${p}Note" role="status"></p></div>`;
  }
  function mountRecorder(p, unit, ayat, what) {
    const R = window.TasmeeRecorder, box = $(p + 'Box');
    if (!R || !R.supported || !box) return;
    R.setContext(session.rid || (session.rid = Date.now().toString(36)), unit);
    return dictReady.then(() => {
      if (!dict || !box.isConnected) return;
      box.hidden = false;
      const play = $(p + 'Play'), cmp = $(p + 'Compare'), note = $(p + 'Note'), tog = $(p + 'On'), rec = $(p + 'Rec');
      if (R.android) tog.parentElement.hidden = true; /* على أندرويد التسجيل بزره المستقل فقط */
      let mode = '', msg = '';
      const husaryOn = () => !!window.HusaryPlayer?.isFrom(cmp);
      const hint = () => {
        if (R.isManual()) return 'جارٍ تسجيل صوتك… اضغط «إيقاف التسجيل» عند الانتهاء.';
        const i = R.info(unit);
        if (i) return `يوجد تسجيل ${what} (${ar(Math.max(1, Math.round(i.dur)))} ث).`;
        return R.android ? 'اضغط «سجّل تلاوتي» لتسجّل صوتك ثم استمع إليه وقارنه بالحصري. التفريغ الصوتي في «اتلُ بصوتك» منفصل عن التسجيل.' : (R.enabled() ? 'اتلُ بصوتك ليُسجَّل هنا، أو اضغط «سجّل تلاوتي»، ثم استمع إليه وقارنه بالحصري.' : 'اضغط «سجّل تلاوتي» لتسجّل صوتك، ثم استمع إليه وقارنه بالحصري.');
      };
      const paint = () => {
        rec.textContent = R.isManual() ? 'إيقاف التسجيل' : 'سجّل تلاوتي';
        play.textContent = mode === 'mine' ? 'إيقاف التشغيل' : 'تشغيل تسجيل تلاوتي';
        if (mode === 'compare') cmp.textContent = 'إيقاف المقارنة';
        else if (!husaryOn()) cmp.textContent = 'قارن تلاوتي بالحصري';
        tog.checked = R.enabled();
        note.textContent = msg || hint();
      };
      const stopAll = () => { mode = ''; R.stopPlayback(); window.HusaryPlayer?.stop(); };
      const run = async kind => {
        if (mode || husaryOn()) { msg = ''; stopAll(); paint(); return; }
        msg = '';
        if (R.isManual()) await R.stopManual();
        if (dict.active()) dict.stop().catch(() => {}); /* حتى لا يلتقط الميكروفون صوت التشغيل فيُفرَّغ في الخانة */
        await R.flush();
        if (!box.isConnected) return;
        if (!R.has(unit)) { msg = `لا يوجد تسجيل ${what} بعد. اضغط «سجّل تلاوتي» وتلُ، ثم ارجع إلى هنا.`; paint(); return; }
        mode = kind;
        const afterMine = () => {
          const was = mode; mode = '';
          if (was === 'compare' && box.isConnected) playHusaryAyat(ayat, cmp, ayat[0], { hideText: true, label: 'قارن تلاوتي بالحصري' });
        };
        const failed = () => { mode = ''; msg = 'تعذّر تشغيل التسجيل.'; };
        R.play(unit, { onEnd: afterMine, onError: failed, onStop: () => { mode = ''; } });
        paint();
      };
      rec.onclick = async () => {
        if (R.isManual()) { await R.stopManual(); msg = ''; paint(); return; }
        stopAll();
        if (dict.active()) { await dict.stop().catch(() => {}); await new Promise(r => setTimeout(r, 400)); } /* ننتظر حتى يتحرر الميكروفون من التفريغ */
        msg = 'جارٍ فتح الميكروفون… لو ظهر سؤال إذن، وافق.'; paint();
        const ok = await R.startManual();
        msg = ok ? '' : 'تعذّر فتح الميكروفون. تأكد من السماح للموقع باستخدامه.';
        paint();
      };
      play.onclick = () => run('mine');
      cmp.onclick = () => run('compare');
      tog.onchange = () => { R.setEnabled(tog.checked); msg = ''; paint(); };
      const off = R.onChange(() => { if (!box.isConnected) { off(); return; } paint(); });
      paint();
    });
  }

  /* تسميع الصفحة كلها مرة واحدة: تكتب الآيات أو تتلوها متتابعةً، ثم تُراجع كل آية على حدة */
  function pageWhole(keep) {
    currentView='recitation';
    const x = session, list = x.list, s = x.s, page = x.pages[x.pi], withT = x.tashkeel && !x.voice;
    const first = list[0][1];
    /* في مراجعة الدفتر: هل نعيد الصفحة كلها أم آية بعينها؟ */
    const onPage = x.groups ? suraAyat(s).filter(a => a[2] === page).length : 0;
    const scope = !x.groups ? '' : list.length === 1 ? `الآية ${ar(first)}` : list.length === onPage ? (suraAyat(s).find(a => a[2] === page)[1] === 1 ? 'الصفحة' : 'الصفحة من أولها') : `الآيات من ${ar(first)} إلى ${ar(list.at(-1)[1])}`;
    h(`<header class="recite-meta" aria-label="معلومات التلاوة">
        <p>سورة ${esc(name(s))}</p><p>الصفحة رقم ${ar(page)}</p><p>${x.groups ? `عدد الآيات ${ar(list.length)}` : `عدد آيات السورة ${ar(suraAyat(s).length)}`}</p>
        <h2>${x.groups ? 'مراجعة الآيات' : 'تلاوة الصفحة كاملة'}</h2>
      </header>
      <div class="recite-grid page-recitation-grid">
      <section class="recite-entry page-entry" aria-label="تلاوة الصفحة">
        ${x.groups || (!x.pi && first > 1) ? '<div id="ctx" class="review-context"></div>' : ''}
        <h2>${x.groups ? `${x.voice ? 'اتلُ' : 'أدخل'} ${scope}${list.length > 1 ? ` (${list.length === onPage ? 'من الآية ' + ar(first) : 'الصفحة ' + ar(page)})` : ''}` : x.voice ? 'اتلُ الصفحة كاملة بصوتك' : 'أدخل نص الصفحة كاملًا'} ${withT ? 'بالضبط' : 'دون ضبط'}</h2>
        <button type="button" class="recite-mic" id="mic" hidden>اتلُ بصوتك</button>
        ${recBoxHtml('rec')}
        <textarea id="t" aria-label="أدخل نص الصفحة" spellcheck="false" autocomplete="off" autocorrect="off" style="min-height:260px"></textarea>
        ${withT ? `<div class="keys">${KEYS.map((k, i) => `<button type="button" data-k="${i}" aria-label="${k[1]}">ـ${k[0]}<small>${k[1]}</small></button>`).join('')}</div>` : ''}
        <div class="row"><button class="main big" id="check">صحّح الصفحة</button></div>
        <p class="mute" id="dn" role="status"></p>
        <p class="recite-footnote">${withT ? 'يُحتسب الضبط في هذا الوضع.' : 'لا يُحتسب الضبط في هذا الوضع.'}</p>
      </section>
      <aside class="recite-tools page-correction" aria-label="تصحيح الصفحة"><h3>تصحيح الصفحة</h3><div id="out" class="recite-results" aria-live="polite"><p class="mute">ستظهر هنا نتيجة مراجعة الصفحة.</p></div></aside>
    </div>
    <div class="row page-session-navigation">${x.pi > 0 ? '<button class="nav" id="prevP">→ الصفحة السابقة</button>' : ''}<button class="nav" id="nextP">${x.pi + 1 < x.pages.length ? 'الصفحة التالية ←' : 'انتهيت'}</button>${x.pi + 1 < x.pages.length ? '<button class="danger" id="quit">إنهاء</button>' : ''}</div>`);
    document.body.classList.add('recitation-screen');
    app.firstElementChild.classList.add('recite-panel');
    const t = $('t'); t.value = keep || '';
    app.querySelectorAll('[data-k]').forEach(b => { b.onpointerdown = e => e.preventDefault(); b.onclick = () => { t.setRangeText(KEYS[b.dataset.k][0], t.selectionStart, t.selectionEnd, 'end'); t.focus(); }; });
    if (dictOff) { dictOff(); dictOff = null; }
    mountDictation(t, withT);
    mountRecorder('rec', pageUnitOf(x), list, 'لهذه الصفحة');
    if ($('ctx')) { window.scrollTo(0, 0); mountContext($('ctx'), list[0]); $('ctx').scrollTop = $('ctx').scrollHeight; /* تظهر أقرب الآيات إلى نقطة البداية */ }
    const doneSt = a => { if (!x.sts.has(a)) { x.sts.set(a, { tried: false, solved: false }); x.total++; } return x.sts.get(a); };
    x.sts = x.sts || new Map(); x.seen = x.seen || []; x.results = x.results || new Map();
    if ($('prevP')) on('prevP', () => { x.pi--; setPageList(x); x.ai = 0; pageWhole(); });
    on('nextP', () => { if (x.pi + 1 < x.pages.length) { x.pi++; setPageList(x); x.ai = 0; pageWhole(); } else summary(); });
    if ($('quit')) on('quit', () => summary());
    on('check', () => {
      if (!t.value.trim()) { $('out').textContent = 'أدخل نص الصفحة أولًا.'; return; }
      window.TasmeeRecorder?.cut(); /* ما قيل حتى الآن محاولة مكتملة؛ ما بعدها محاولة جديدة */
      let oR = 0, oU = 0; const meta = [], alts = {}, um = [], sim = [], uth = [];
      list.forEach(a => {
        const cnt = Tasmee.refWords(a[0], a[1], a[4]).length, utn = a[3].trim().split(/\s+/).length;
        meta.push({ a, off: oR, cnt });
        for (let i = 0; i < cnt; i++) um.push(((a[6] || [])[i] || 0) + oU);
        Object.entries(a[5] || {}).forEach(([i, v]) => { alts[+i + oR] = v; });
        sim.push(a[4].trim()); uth.push(a[3].trim()); oR += cnt; oU += utn;
      });
      const r = Tasmee.check(s, first, sim.join(' '), alts, t.value, uth.join(' '), um, { noTashkeel: !withT });
      const ownerOf = i => { const k = meta.findIndex(m => i >= m.off && i < m.off + m.cnt); return k < 0 ? meta.length - 1 : k; };
      const groups = meta.map(() => []); let lastO = 0;
      r.items.forEach(it => { const o = it.at && it.at.length ? ownerOf(it.at[0]) : lastO; lastO = o; groups[o].push({ ...it, at: (it.at || []).map(v => v - meta[o].off) }); });
      const okSet = new Set(), isBad = i => i.type !== 'ok' && i.type !== 'spelling';
      /* النص الذي أُدخل، مع تمييز مواضع الخطأ دون إظهار الصواب */
      const segOf = its => {
        const seg = [], lines = [], typed = []; let p = 0;
        its.forEach(it => {
          if (it.type === 'missing') { seg.push('<span class="missing-slot" aria-label="كلمة ناقصة">····</span>'); lines.push(p ? `توجد كلمة ناقصة بعد الكلمة رقم ${ar(p)}` : 'توجد كلمة ناقصة في أول الآية'); return; }
          const ws = it.got ? it.got.split(' ') : [], cls = it.type === 'ok' ? '' : it.type === 'spelling' ? 'spell' : it.type === 'tashkeel' ? 'tashkeel' : 'wrong';
          ws.forEach(w => { typed.push(w); seg.push(cls && cls !== 'spell' ? `<span class="${cls}">${esc(w)}</span>` : esc(w)); });
          if (it.type === 'wrong') lines.push(`الكلمة رقم ${ar(p + 1)}${ws.length > 1 ? ` إلى ${ar(p + ws.length)}` : ''} غير صحيحة`);
          if (it.type === 'extra') lines.push(`الكلمة رقم ${ar(p + 1)} زيادة`);
          if (it.type === 'tashkeel') lines.push(`يوجد خطأ في ضبط الكلمة رقم ${ar(p + 1)}`);
          p += ws.length;
        });
        return { seg: seg.join(' '), lines, typed };
      };
      const verdict = () => { $('sumV').textContent = `${ar(okSet.size)} من ${ar(list.length)} آية صحيحة.`; };
      const draw = (li, k, its) => {
        const m = meta[k], [, n, , uthm, simple, alts, umm] = m.a, bad = its.filter(isBad), none = !its.some(i => ['ok', 'tashkeel', 'spelling'].includes(i.type));
        const g = segOf(its), st = x.sts.get(m.a);
        const shownWord=v=>withT?v:plain(v);
        const describe = i => i.type==='missing'?`كلمة ناقصة: <b>${esc(shownWord(i.want))}</b>`:i.type==='extra'?`كلمة زائدة: <b>${esc(i.got||'')}</b>`:i.type==='tashkeel'?`خطأ في ضبط: <b>${esc(i.got||'')}</b>`:i.type==='wrong'?`أُدخلت <b>${esc(i.got||'')}</b> بدلًا من <b>${esc(shownWord(i.want))}</b>`:`${esc(LABEL[i.type]||'موضع يحتاج إلى مراجعة')}`;
        if (!bad.length) {
          okSet.add(k); st.solved = true; verdict();
          li.className = 'good page-verse-result';
          li.innerHTML = `<div class="page-verse-content"><p class="page-verse-location">الآية ${ar(n)} من سورة ${esc(name(s))} · ترتيبها ${ar(k+1)} في الصفحة ${ar(page)}</p><p class="mushaf page-verse-text">${g.seg}</p></div><button type="button" class="page-verse-toggle" aria-label="خيارات الآية ${ar(n)}" aria-expanded="false">←</button><div class="page-verse-options" hidden><button type="button" class="alt" data-add-error>إضافة إلى دفتر أخطائي</button><button type="button" class="alt" data-add-note>إضافة إلى دفتر ملاحظاتي</button></div>`;
          li.querySelector('.page-verse-toggle').onclick=e=>{const box=li.querySelector('.page-verse-options'),open=box.hidden;box.hidden=!open;e.currentTarget.setAttribute('aria-expanded',String(open));};
          li.querySelector('[data-add-error]').onclick=()=>openAyahSelector(s,n,'errors');
          li.querySelector('[data-add-note]').onclick=()=>openAyahOptions(`${s}:${n}`,'stay','notes');
          return;
        }
        li.className='bad page-verse-result page-error-item';
        li.innerHTML = `<div class="page-verse-content"><p class="page-error-title">الآية ${ar(n)} من سورة ${esc(name(s))}، ترتيبها ${ar(k+1)} في الصفحة ${ar(page)} بها خطأ</p>${none?'<p class="mute">لم يُسجّل نصٌّ للآية.</p>':`<p class="mushaf page-verse-text">${g.seg}</p>`}</div><button type="button" class="hint page-verse-correct" data-ans>تصحيح الآية</button>`;
        li.querySelector('[data-ans]').onclick = e => {
          let parts = simple.trim().split(/\s+/); if (n === 1 && s !== 1 && s !== 9) parts = parts.slice(4);
          parts = parts.filter(w => /[ء-يٱ]/.test(w));
          const text = withT ? uthm : parts.map(plain).join(' '), mm = withT ? umm : parts.map((_, i) => i);
          const details=bad.map(describe).map(v=>`<li>${v}</li>`).join('');
          const draft=none?'':its.map(i=>i.type==='missing'?'····':(i.got||'')).filter(Boolean).join(' ');
          const onReview=(nextItems,result)=>{
            if(result.ok){okSet.add(k);x.review=x.review.filter(v=>v!==m.a);}else{okSet.delete(k);if(!x.review.includes(m.a))x.review.push(m.a);}
            if(st)st.solved=result.ok;
            const nextBad=nextItems.filter(isBad),nextSummary=nextBad.map(describe).map(v=>v.replace(/<[^>]*>/g,'')).join('، ');
            recordSessionResult(m.a,result.ok,nextBad,nextItems.map(i=>i.got||'').filter(Boolean).join(' '),nextSummary?[nextSummary]:[]);
            draw(li,k,nextItems);verdict();
          };
          openPageCorrection(`${s}:${n}`,draft,marked(text,mm,its),`<ul>${details}</ul>`,withT,onReview);
        };
      };
      const lis = meta.map((m, k) => {
        const its = groups[k], st = doneSt(m.a), good = !its.some(isBad), none = !its.some(i => ['ok', 'tashkeel', 'spelling'].includes(i.type));
        if (good) { okSet.add(k); if (!st.tried) x.first++; st.solved = true; } else if (!x.review.includes(m.a)) x.review.push(m.a);
        if (good) x.review = x.review.filter(a => a !== m.a);
        recordSessionResult(m.a, good, its.filter(isBad), its.map(i => i.got || '').filter(Boolean).join(' '), segOf(its).lines);
        st.tried = true; if (!x.seen.includes(m.a)) x.seen.push(m.a);
        if (none && !x.forgot.includes(m.a)) x.forgot.push(m.a);
        return { k, its, good };
      });
      $('out').innerHTML = `<p class="verdict" id="sumV"></p>${okSet.size === list.length ? '<p class="verdict ok verdict-success">أحسنت، بارك الله عليك.</p>' : `<p class="feedback-instructions">الآيات التي تحتاج إلى مراجعة مميّزة في القائمة.</p>`}<ol class="page-verse-list" id="rows"></ol>`;
      verdict();
      lis.forEach(l => { const li = document.createElement('li'); $('rows').append(li); draw(li, l.k, l.its); });
    });
  }

  function askCount() {
    stopDict();
    const x = session, page = x.pages[x.pi];
    x.list = sessionPageAyat(x, page); x.ai = 0;
    h(`<p class="mute">سورة ${name(x.s)}، الصفحة ${ar(x.all.indexOf(page) + 1)} منها (رقم ${ar(page)} في المصحف)</p>
      <h2>كم آية من السورة في هذه الصفحة؟</h2>
      <form id="f"><label>عدد الآيات<input id="count" inputmode="numeric" autocomplete="off"></label>
      <div class="row"><button class="main">جاوب</button><button type="button" class="alt" id="back">رجوع للاختيار</button></div></form><div id="out"></div>`);
    on('back', setup);
    $('f').onsubmit = e => {
      e.preventDefault();
      const v = $('count').value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim();
      if (!/^\d+$/.test(v)) { $('out').innerHTML = '<p class="row">أدخل الرقم أولًا.</p>'; return; }
      const n = x.list.length, good = +v === n;
      $('f').hidden = true;
      $('out').innerHTML = `<p class="verdict ${good ? 'ok' : 'wrong'}" style="padding:8px 12px;border-radius:8px">${good ? 'صح، ما شاء الله.' : 'غير صحيح.'} عدد الآيات: ${ar(n)} (من الآية ${ar(x.list[0][1])} للآية ${ar(x.list[n - 1][1])}).</p>
        <div class="row"><button class="main" id="start">ابدأ التلاوة</button></div>`;
      on('start', () => x.whole ? pageWhole() : recite());
    };
    $('count').focus();
  }

  /* الآيات التي قبل آية في نفس السورة */
  const ctxAyat = (a, k) => { const i = Q.ayat.indexOf(a), out = []; for (let j = i - 1; j >= 0 && out.length < k && Q.ayat[j][0] === a[0]; j--) out.unshift(Q.ayat[j]); return out; };
  const ctxHtml = list => list.length ? list.map(b => `<p class="mushaf sm">${b[3]}</p>`).join('') : '<p class="mute">هذه أول آية في السورة؛ لا تسبقها آيات.</p>';
  function mountContext(box, a) {
    const [s, n, , , simple] = a;
    let count = 6, start = null, note = '';
    const draw = () => {
      const list = start != null ? Q.ayat.filter(b => b[0] === s && b[1] >= start && b[1] < n) : ctxAyat(a, count);
      const first = list.length && list[0][1] === 1;
      box.innerHTML = `<details open><summary>الآيات السابقة لهذه الآية${start != null ? ' (من بداية الموضوع)' : ''}</summary>${ctxHtml(list)}
        <div class="row">${first || n === 1 ? '' : '<button type="button" class="alt" id="more">مزيد من الآيات السابقة</button>'}${smp && n > 1 && (!window.TasmeeAI || window.TasmeeAI.hasKey()) ? '<button type="button" class="alt" id="mean">السياق بالمعنى</button>' : ''}</div>
        <p class="mute" id="cn" role="status">${note}</p></details>`;
      if ($('more')) $('more').onclick = () => { note = ''; if (start != null) start = Math.max(1, start - 5); else count += 5; draw(); };
      if ($('mean')) $('mean').onclick = async () => {
        const b = $('mean'); b.disabled = true; $('cn').textContent = 'بنسأل Claude عن بداية الموضوع…';
        try {
          const win = ctxAyat(a, 25);
          const prompt = `سورة ${name(s)}. هذه آيات سابقة من ${ar(win[0][1])} إلى ${ar(n - 1)}، تليها الآية ${ar(n)} المراد استيضاح سياقها:\n${win.map(w => w[1] + ': ' + plain(w[1] === 1 && w[0] !== 1 && w[0] !== 9 ? w[4].trim().split(/\s+/).slice(4).join(' ') : w[4])).join('\n')}\n${n}: ${plain(simple)}\n\nحدّد رقم أول آية في الموضوع أو القصة أو الفكرة المتصلة بالآية ${n}، بحيث يساعد البدء منها على فهم السياق. يجب أن يكون الرقم بين ${win[0][1]} و${n - 1}. أجب بصيغة JSON فقط: {"start": رقم}`;
          const out = await smp.json(prompt, { modelTier: 'quick' });
          const v = Number(out && out.start);
          if (!Number.isInteger(v) || v < win[0][1] || v >= n) throw new Error('range');
          start = v; note = '';
        } catch (e) { note = 'تعذّر تحديد السياق الدلالي الآن؛ والآيات المعروضة هي الآيات السابقة مباشرة.'; }
        draw();
      };
    };
    draw();
    smpReady.then(() => { if (smp && !$('mean') && box.isConnected) draw(); });
  }

  const stopDict = () => { window.TasmeeRecorder?.leave(); if (dictOff) { dictOff(); dictOff = null; } if (dict && dict.active()) dict.stop().catch(() => {}); };

  const KEYS = [['َ', 'فتحة'], ['ُ', 'ضمة'], ['ِ', 'كسرة'], ['ْ', 'سكون'], ['ً', 'فتحتين'], ['ٌ', 'ضمتين'], ['ٍ', 'كسرتين'], ['ّ', 'شدة']];

  function recite(over, keepText, auto) {
    currentView='recitation';
    reciteOverride = over === undefined ? null : over;
    const x = session, a = x.list[x.ai], [s, n, page, uthmani, simple, alts, um] = a;
    const withT = over === undefined ? x.tashkeel : over; /* الضبط في هذه الآية فقط */
    const voice = !!x.voice && !withT;
    x.sts = x.sts || new Map(); x.results = x.results || new Map();
    if (!x.sts.has(a)) { x.sts.set(a, { tried: false, solved: false }); x.total++; }
    const st = x.sts.get(a), keep = keepText !== undefined ? keepText : over === undefined ? '' : ($('t') ? $('t').value : '');
    h(`<header class="recite-meta" aria-label="معلومات التلاوة">
        <p>سورة ${name(s)}</p><p>الصفحة رقم ${ar(page)}</p><p>عدد آيات السورة ${ar(suraAyat(s).length)}</p>
        <h2>تلاوة الآية رقم ${ar(n)}</h2>
      </header>
      <div class="recite-grid">
        <section class="recite-entry">
          ${voice ? '<p class="recite-guidance">اتلُ الآية بصوتك، ثم راجع النص المفرّغ.</p>' : ''}
          ${n === 1 && s !== 1 && s !== 9 ? '<p class="mute">دون البسملة.</p>' : ''}
          ${x.mixed || (!x.pi && !x.ai && a[1] > 1) ? '<div id="ctx" class="review-context"></div>' : ''}
          <button type="button" class="recite-mic" id="mic" hidden>اتلُ بصوتك</button>
          ${recBoxHtml('rec')}
          <label class="recite-input-label" for="t">نص التلاوة</label>
          <textarea id="t" aria-label="أدخل نص الآية" spellcheck="false" autocomplete="off" autocorrect="off"></textarea>
          ${withT ? `<div class="keys">${KEYS.map((k, i) => `<button type="button" data-k="${i}" aria-label="${k[1]}">ـ${k[0]}<small>${k[1]}</small></button>`).join('')}</div>` : ''}
          <div class="row recite-review-row"><button class="main" id="check">مراجعة التلاوة</button></div>
          <div class="row recite-navigation">${x.ai > 0 || x.pi > 0 ? '<button class="nav" id="prev">الآية السابقة</button>' : ''}<button class="nav" id="next">${x.ai + 1 < x.list.length ? 'الآية التالية' : x.pi + 1 < x.pages.length ? 'الصفحة التالية' : 'إنهاء الورد'}</button></div>
          <p class="mute" id="dn" role="status"></p>
          <div id="peekBox" class="recite-peek" hidden></div>
        </section>
        <aside class="recite-tools" aria-label="أدوات التلاوة">
          ${x.tashkeel ? '' : '<button type="button" class="alt" id="tAyah">اختبر ضبط الآية</button><button type="button" class="alt" id="tWord">اختبر ضبط كلمة</button>'}
          <button type="button" class="hint" id="listen">تعذّر عليّ التذكّر، أسمعني الآية</button>
          <button type="button" class="alt" id="peek" aria-expanded="false">اعرض موضعها من المصحف</button>
          <button type="button" class="alt" id="tafBtn">تفسير الآية</button>
          <div id="tafBox" hidden></div>
          <div id="out" class="recite-results" aria-live="polite"></div>
          <div class="row recite-end"><button type="button" class="danger" id="quit">إنهاء الجلسة</button></div>
        </aside>
      </div>
      <p class="recite-footnote">${withT ? 'يُحتسب الضبط في هذا الوضع.' : 'لا يُحتسب الضبط في هذا الوضع.'}</p>`);
    document.body.classList.add('recitation-screen');
    app.firstElementChild.classList.add('recite-panel');
    const t = $('t'); t.value = keep;
    if ($('tAyah')) on('tAyah', () => recite(true, ''));
    if ($('tWord')) on('tWord', () => {
      $('tafBox').hidden=true;
      t.value = '';
      let words = simple.trim().split(/\s+/); if (n === 1 && s !== 1 && s !== 9) words = words.slice(4);
      words = words.filter(w => /[ء-يٱ]/.test(w));
      $('out').innerHTML = `<p class="mute">اختر كلمة لاختبار ضبطها:</p><div class="recite-word-picker">${words.map((w, i) => `<button type="button" data-word="${i}">${esc(plain(w))}</button>`).join('')}</div>`;
      $('out').querySelectorAll('[data-word]').forEach(b => { b.onclick = () => wordTest(+b.dataset.word, () => recite(withT, '')); });
    });
    app.querySelectorAll('[data-k]').forEach(b => { b.onpointerdown = e => e.preventDefault(); b.onclick = () => { t.setRangeText(KEYS[b.dataset.k][0], t.selectionStart, t.selectionEnd, 'end'); t.focus(); }; });
    if ($('ctx')) { mountContext($('ctx'), a); $('ctx').scrollTop = $('ctx').scrollHeight; }
    /* الميكروفون يفضل شغال بين الآيات وبين وضعي التشكيل وعدمه، ويقفل في الشاشات الأخرى */
    if (dictOff) { dictOff(); dictOff = null; }
    mountDictation(t, withT);
    mountRecorder('rec', `a:${s}:${n}`, [a], 'لهذه الآية');
    const seen = () => { x.seen = x.seen || []; if (!x.seen.includes(a)) x.seen.push(a); };
    const forgot = () => { if (!x.forgot.includes(a)) x.forgot.push(a); };
    const miss = () => { if (!x.review.includes(a)) x.review.push(a); x.errors = x.errors || []; if (!x.errors.includes(a)) x.errors.push(a); };
    const full = `<p class="mushaf">${uthmani}</p>`;
    on('check', () => {
      if (!t.value.trim()) { $('out').textContent = 'أدخل نص الآية أولًا.'; return; }
      window.TasmeeRecorder?.cut(); /* ما قيل حتى الآن محاولة مكتملة؛ ما بعدها محاولة جديدة */
      const r = Tasmee.check(s, n, simple, alts, t.value, uthmani, um, { noTashkeel: !withT });
      if (r.ok) { if (!st.tried) { x.first++; } st.solved = true; x.review = x.review.filter(v => v !== a); } else miss();
      recordSessionResult(a, r.ok, r.items.filter(i => i.type !== 'ok' && i.type !== 'spelling'), t.value.trim(), r.items.filter(i => i.type !== 'ok' && i.type !== 'spelling').map(i => ({ missing: 'كلمة ناقصة', extra: 'كلمة زائدة', wrong: 'كلمة غير صحيحة', tashkeel: 'خطأ في الضبط' }[i.type] || 'موضع يحتاج إلى مراجعة')));
      st.tried = true; seen();
      const bad = r.items.filter(i => i.type !== 'ok' && i.type !== 'spelling');
      const spell = r.items.filter(i => i.type === 'spelling');
      const spellNote = spell.length ? `<h2>ملاحظات إملائية (ليست خطأً)</h2><ul>${spell.map(i => `<li>أدخلت <b>${esc(i.got)}</b> والإملاء الصحيح <b>${esc(plain(i.want))}</b></li>`).join('')}</ul><p class="mute">تُقبل الهمزة والتاء المربوطة ونحوهما، ولا تُحتسب أخطاءً.</p>` : '';
      const none = !r.items.some(i => i.type === 'ok' || i.type === 'tashkeel' || i.type === 'spelling');
      if (none) forgot();
      const acts = '';
      const evalHtml = !voice ? '' : `<div id="ev" class="eval"><h2>قيّم تشكيلك</h2><p class="mushaf">${uthmani}</p><p class="mute">هذه الآية مضبوطة؛ قارِنها بما تلوته.</p><div class="row"><button type="button" class="main" id="vOk">نطقتها على الوجه الصحيح</button><button type="button" class="hint" id="vBad">أخطأت في كلمة</button></div><div id="vPick" class="pick" hidden></div><div id="vAct" class="row" hidden><button type="button" class="nav" id="vAdd">أضف الكلمات المحددة إلى الدفتر</button></div><p class="mute" id="vSay" role="status"></p></div>`;
      const saveActions = '<div class="row verse-save-actions"><button type="button" class="alt" id="saveVerseError">إضافة إلى دفتر أخطائي</button><button type="button" class="alt" id="saveVerseNote">إضافة إلى دفتر ملاحظاتي</button></div>';
      const okHtml = `<p class="verdict ok verdict-success">أحسنت، بارك الله عليك.</p>${withT ? full : ''}${saveActions}${spellNote}${acts}${evalHtml}`;
      const hasMissing = r.items.some(i => i.type === 'missing');
      const hasRedErrors = r.items.some(i => i.type === 'wrong' || i.type === 'extra');
      const feedbackMarkup = (() => {
        const spoken = [], aligned = [], details = [];
        let spokenIndex = 0;
        const words = value => String(value || '').trim().split(/\s+/).filter(Boolean);
        const gap = '<span class="missing-slot" aria-label="موضع يحتاج إلى تصحيح">····</span>';
        r.items.forEach(it => {
          const got = words(it.got), want = words(it.want), pos = ar((it.at && it.at.length ? it.at[0] : 0) + 1);
          if (it.type === 'missing') {
            want.forEach(() => aligned.push(gap));
            details.push(`الكلمة رقم ${pos} ناقصة.`);
            return;
          }
          if (it.type === 'extra') {
            got.forEach(w => spoken.push(`<span class="wrong">${esc(w)}</span>`));
            details.push(`كلمة زائدة عند الموضع ${ar(spokenIndex + 1)}.`);
            spokenIndex += got.length;
            return;
          }
          const cls = it.type === 'wrong' ? 'wrong' : it.type === 'tashkeel' ? 'tashkeel' : it.type === 'spelling' ? 'spell' : '';
          got.forEach(w => spoken.push(cls ? `<span class="${cls}">${esc(w)}</span>` : esc(w)));
          if (hasMissing) {
            if (it.type === 'wrong') want.forEach(() => aligned.push(gap));
            else got.forEach(w => aligned.push(esc(w)));
          }
          if (it.type === 'wrong') details.push(`الكلمة رقم ${pos} غير صحيحة.`);
          if (it.type === 'tashkeel') details.push(`ضبط الكلمة رقم ${pos} غير صحيح.`);
          spokenIndex += got.length;
        });
        const summary = hasRedErrors ? 'الكلمات المظللة بالأحمر غير صحيحة.' : hasMissing ? 'توجد كلمات ناقصة في المواضع المنقطة.' : 'مواضع الضبط المظللة تحتاج إلى مراجعة.';
        return `<p class="feedback-summary">${summary}</p>
          <div class="feedback-line"><p class="feedback-label">النص المنطوق</p><p class="mushaf">${spoken.join(' ')}</p></div>
          ${hasMissing ? `<div class="feedback-line"><p class="feedback-label">الكلمات الصحيحة في مواضعها</p><p class="mushaf">${aligned.join(' ')}</p><p class="mute feedback-hint">النقاط تشير إلى مواضع تحتاج إلى إكمال أو تصحيح.</p></div>` : ''}
          ${details.length ? `<p class="feedback-details">${ar(details.length)} ${details.length === 1 ? 'موضع يحتاج إلى مراجعة.' : 'مواضع تحتاج إلى مراجعة.'} استخدم زر «تحقّق من أخطائي» لعرضها واختيار ما يُضاف إلى الدفتر.</p>` : ''}`;
      })();
      const mistakesAction = bad.length ? '<div class="row feedback-actions"><button type="button" class="alt" id="mistakeCheck">تحقّق من أخطائي</button></div>' : '';
      const detailHtml = `<p class="verdict feedback-title">تحقّق من هذه المواضع</p>${feedbackMarkup}${mistakesAction}${saveActions}
        <div class="feedback-answer"><p class="feedback-label">الإجابة الصحيحة</p><p class="mushaf">${plain(uthmani)}</p></div>${spellNote}${acts}${evalHtml}`;
      const hintHtml = `<p class="verdict feedback-title">تحقّق من هذه المواضع</p>${feedbackMarkup}${mistakesAction}${saveActions}
        <p class="feedback-instructions">أعد تلاوة الآية، ثم اضغط «مراجعة التلاوة».<span id="ansHelp">${st.peeked ? '' : ' وإن تعذّر عليك تذكّرها، فأظهر الإجابة الصحيحة.'}</span></p>
        ${st.peeked ? '' : '<div class="row" id="ansRow"><button type="button" class="hint" id="ans">أظهر الإجابة الصحيحة</button></div>'}${spellNote}${acts}${evalHtml}`;
      const openMistakeDialog = () => {
        document.querySelector('.mistake-overlay')?.remove();
        const labels = { missing: 'كلمة ناقصة', extra: 'كلمة زائدة', wrong: 'كلمة غير صحيحة', tashkeel: 'خطأ في الضبط' };
        const itemText = i => {
          const want = plain(i.want || ''), got = plain(i.got || '');
          if (i.type === 'missing') return `موضع ناقص: ${want || 'كلمة غير مذكورة'}`;
          if (i.type === 'extra') return `كلمة زائدة: ${got || 'كلمة غير مطابقة'}`;
          if (i.type === 'wrong') return `أدخلت ${got || 'كلمة غير مطابقة'} بدل ${want || 'الكلمة الصحيحة'}`;
          return `ضبط الكلمة ${want || got || ''} يحتاج إلى مراجعة`;
        };
        const overlay = document.createElement('div'); overlay.className = 'mistake-overlay';
        overlay.innerHTML = `<section class="mistake-dialog" role="dialog" aria-modal="true" aria-labelledby="mistakeTitle" tabindex="-1">
          <div class="mistake-dialog-head"><h2 id="mistakeTitle">مواضع تحتاج إلى مراجعة</h2><button type="button" class="mistake-close" aria-label="إغلاق">×</button></div>
          <p class="mute">حدّد المواضع التي تريد حفظها في دفتر أخطائي.</p>
          <div class="mistake-list">${bad.map((i, idx) => {
            const entry = { s, n, type: i.type, want: i.want || '', got: i.got || '', notes: i.notes || [] };
            const saved = book.has(keyOf(entry));
            return `<label class="mistake-item"><input type="checkbox" data-mistake="${idx}" ${saved ? 'disabled' : ''}><span><small>${esc(labels[i.type] || 'موضع للمراجعة')}</small>${esc(itemText(i))}${saved ? '<em>مضافة سابقًا</em>' : ''}</span></label>`;
          }).join('')}</div>
          <div class="mistake-dialog-foot"><p class="mute" role="status" id="mistakeStatus"></p><button type="button" class="main" id="saveMistakes">إضافة المحدد إلى دفتر أخطائي</button></div>
        </section>`;
        document.body.append(overlay);
        const dialog = overlay.querySelector('.mistake-dialog');
        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); $('mistakeCheck')?.focus(); };
        const onKey = e => { if (e.key === 'Escape') close(); };
        overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
        overlay.querySelector('.mistake-close').onclick = close;
        document.addEventListener('keydown', onKey);
        dialog.focus();
        overlay.querySelector('#saveMistakes').onclick = async e => {
          const selected = [...overlay.querySelectorAll('input[data-mistake]:checked')].map(c => bad[+c.dataset.mistake]);
          const status = overlay.querySelector('#mistakeStatus');
          if (!selected.length) { status.textContent = 'حدّد موضعًا واحدًا على الأقل.'; return; }
          e.currentTarget.disabled = true;
          let count = 0;
          for (const i of selected) {
            const added = await addEntry({ s, n, type: i.type, want: i.want || '', got: i.got || '', notes: i.notes || [] });
            if (added) count++;
          }
          close(); toast(count ? `تمت إضافة ${ar(count)} ${count === 1 ? 'موضع إلى' : 'مواضع إلى'} دفتر أخطائي.` : 'المواضع المحددة مضافة سابقًا.');
        };
      };
      const paintFull = html => {
        $('out').innerHTML = html;
        if ($('saveVerseError')) $('saveVerseError').onclick = () => openAyahSelector(s, n, 'errors');
        if ($('saveVerseNote')) $('saveVerseNote').onclick = () => openAyahOptions(`${s}:${n}`,'stay','notes');
        if ($('mistakeCheck')) $('mistakeCheck').onclick = openMistakeDialog;
        if ($('ev')) {
          const words = uthmani.split(/\s+/).filter(w => /[ء-يٱ]/.test(w)), chosen = new Set();
          $('vOk').onclick = () => { $('vSay').textContent = 'بارك الله فيك، الضبط صحيح.'; $('vPick').hidden = true; $('vAct').hidden = true; };
          $('vBad').onclick = () => {
            $('vSay').textContent = 'حدّد الكلمات التي أخطأت في ضبطها:';
            const box = $('vPick'); box.hidden = false; $('vAct').hidden = false;
            box.innerHTML = words.map((w, i) => `<button type="button" class="alt" data-v="${i}" aria-pressed="false">${w}</button>`).join('');
            box.querySelectorAll('button').forEach(b => { b.onclick = () => { const i = +b.dataset.v, on = !chosen.has(i); on ? chosen.add(i) : chosen.delete(i); b.setAttribute('aria-pressed', on); b.className = on ? 'hint' : 'alt'; }; });
          };
          $('vAdd').onclick = async () => {
            if (!chosen.size) { $('vSay').textContent = 'اختر كلمة واحدة على الأقل.'; return; }
            $('vAdd').disabled = true;
            for (const i of chosen) await addEntry({ s, n, type: 'tashkeel', want: words[i], got: '', notes: ['أخطأت في نطق التشكيل'] });
            $('vSay').textContent = `أُضيفت ${ar(chosen.size)} ${chosen.size > 1 && chosen.size < 11 ? 'كلمات' : 'كلمة'} إلى دفتر أخطائك.`;
            $('vPick').hidden = true; $('vAct').hidden = true;
          };
        }
      };
      if (r.ok) paintFull(okHtml);
      else {
        paintFull(hintHtml);
        if ($('ans')) $('ans').onclick = () => paintFull(detailHtml);
      }
    });
    if ($('tog')) on('tog', () => recite(!withT));
    if ($('prev')) on('prev', () => {
      if (!st.tried) { x.sts.delete(a); x.total--; }
      if (x.ai > 0) x.ai--;
      else { x.pi--; const page = x.pages[x.pi]; x.list = sessionPageAyat(x, page); x.ai = x.list.length - 1; }
      recite();
    });
    on('tafBtn', () => {const box=$('tafBox');box.hidden=!box.hidden;if(!box.hidden&&!box.dataset.loaded){box.dataset.loaded='1';mountTafsir(s + ':' + n, box, true);}});
    /* لا أتذكر: تُسمَع الآية الحالية وحدها دون إظهار نصها، وتُحسب ضمن ما يحتاج إلى مراجعة */
    const needsReview = () => { st.tried = true; seen(); miss(); forgot(); };
    on('listen', () => {
      const button = $('listen');
      if (window.HusaryPlayer?.isFrom(button)) { stopHusaryPlayback(); return; }
      needsReview();
      if (dict && dict.active()) dict.stop().catch(() => {}); /* حتى لا يلتقط الميكروفون صوت الحصري */
      playHusaryAyat([a], button, a, { hideText: true });
    });
    on('peek', () => {
      const box = $('peekBox'), open = box.hidden;
      box.hidden = !open;
      $('peek').setAttribute('aria-expanded', String(open));
      $('peek').textContent = open ? 'إخفاء المصحف' : 'اعرض موضعها من المصحف';
      if (!open) return;
      needsReview();
      /* بعدما عُرضت الآية من المصحف لا معنى لزرار «أظهر الإجابة»؛ فتختفي منه وتبقى كذلك في هذه الآية */
      st.peeked = true;
      $('ansRow')?.remove();
      if ($('ansHelp')) $('ansHelp').textContent = '';
      drawPeek(box, a);
    });
    on('next', () => {
      if (!st.solved) miss();
      if (!st.tried) forgot();
      const nextAyah = x.list[x.ai + 1];
      if (x.reviewOnly && nextAyah && nextAyah[0] !== s) {
        const overlay = document.createElement('div');
        overlay.className = 'session-report-overlay';
        overlay.innerHTML = `<section class="session-report" role="dialog" aria-modal="true" aria-labelledby="reviewBoundaryTitle" tabindex="-1">
          <div class="report-head"><div><h2 id="reviewBoundaryTitle">اكتملت مراجعة سورة ${esc(name(s))}</h2><p>توجد آيات أخرى للمراجعة في سورة ${esc(name(nextAyah[0]))}. هل تودّ المتابعة؟</p></div></div>
          <div class="row"><button type="button" class="main" id="continueReview">متابعة إلى سورة ${esc(name(nextAyah[0]))}</button><button type="button" class="alt" id="finishReview">إنهاء المراجعة</button></div>
        </section>`;
        document.body.append(overlay);
        const dialog = overlay.querySelector('.session-report');
        dialog.focus();
        overlay.querySelector('#continueReview').onclick = () => { overlay.remove(); x.ai++; recite(); };
        overlay.querySelector('#finishReview').onclick = () => { overlay.remove(); summary(); };
        return;
      }
      if (++x.ai < x.list.length) recite();
      else if (x.reviewOnly) summary();
      else if (++x.pi < x.pages.length) { const page = x.pages[x.pi]; x.list = sessionPageAyat(x, page); x.ai = 0; if (x.whole) pageWhole(); else recite(); }
      else summary();
    });
    on('quit', () => { if (!st.tried) x.total--; else if (!st.solved) miss(); summary(); });
    if (auto) $('check').click();
  }

  /* جزء المصحف أثناء التسميع: من قبيل أول خطأ سابق في السورة (ببضع آيات) إلى الآية الحالية.
     إن امتد المقطع على أكثر من صفحة عُرض صفحةً صفحةً بالأسهم. */
  function drawPeek(box, current) {
    const [sura, num, page] = current;
    /* الآيات التي وقع فيها خطأ: في هذا الورد أو المحفوظة في دفتر الأخطاء */
    const saved = new Set([...book.values()].map(e => `${e.s}:${e.n}`));
    const wrong = a => a !== current && ((session?.errors || []).includes(a) || saved.has(`${a[0]}:${a[1]}`));
    const before = suraAyat(sura).filter(a => a[1] <= num);
    const first = before.findIndex(wrong), onPage = before.findIndex(a => a[2] === page);
    const list = before.slice(first < 0 ? onPage : Math.max(0, Math.min(first - 4, onPage))); /* أربع آيات قبل أول خطأ ليتضح موضعه */
    const pages = [...new Set(list.map(a => a[2]))], paged = pages.length > 1;
    const verses = p => list.filter(a => a[2] === p).map(a => {
      const verse = a[3].replace(/[\s\u00a0]*[٠-٩]+$/u, '').trim();
      return `<span class="summary-ayah${a === current ? ' peek-current' : wrong(a) ? ' peek-wrong' : ''}" data-r="${a[0]}:${a[1]}">${window.HusaryPlayer ? window.HusaryPlayer.wrapWords(verse) : verse}<span class="summary-ayah-mark"> ${ar(a[1])} </span></span>`;
    }).join(' ');
    const sheet = p => `<div class="summary-page mushaf-error-page"><header class="mushaf-page-head"><span>سورة ${esc(name(sura))}</span><span>الجزء ${ar(list.find(a => a[2] === p)[7])}</span></header><div class="mushaf-page-body" dir="rtl">${verses(p)}</div><footer class="mushaf-page-foot">${ar(p)}</footer></div>`;
    const legend = `<div class="mushaf-error-legend"><span><i class="peek-key"></i>الآية الحالية</span>${list.some(wrong) ? '<span><i class="current-key"></i>آيات سبق فيها خطأ</span>' : ''}</div>`;
    let index = pages.length - 1; /* نبدأ بصفحة الآية الحالية */
    const draw = () => {
      box.innerHTML = legend + sheet(pages[index]) + (paged ? `<div class="summary-page-controls"><button type="button" class="nav" data-peek="-1" aria-label="الصفحة السابقة"${index ? '' : ' disabled'}>←</button><span class="mute">الصفحة ${ar(pages[index])}</span><button type="button" class="nav" data-peek="1" aria-label="الصفحة التالية"${index < pages.length - 1 ? '' : ' disabled'}>→</button></div>` : '');
      box.querySelectorAll('[data-peek]').forEach(button => { button.onclick = () => { index += +button.dataset.peek; draw(); }; });
    };
    draw();
    box.querySelector('.peek-current')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* اختبار ضبط كلمة واحدة، وتُعرض الكلمة برسمها الإملائي المعتاد */
  function wordTest(idx, back) {
    stopDict();
    const x = session, a = x.list[x.ai], [s, n, , uthmani, simple, , um] = a;
    const w = Tasmee.refWords(s, n, simple)[idx], shown = uthmani.split(/\s+/)[um[idx]] || w.raw;
    h(`<header class="recite-meta" aria-label="اختبار ضبط الكلمة">
        <p>سورة ${name(s)}</p><p>الصفحة رقم ${ar(a[2])}</p><p>الآية رقم ${ar(n)}</p>
        <h2>اختبار ضبط كلمة</h2>
      </header>
      <div class="recite-grid">
        <section class="recite-entry">
          <label class="recite-input-label" for="w">الكلمة المختارة</label>
          <p class="mushaf">${esc(plain(shown))}</p>
          <input id="w" aria-label="اكتب الكلمة بالضبط" spellcheck="false" autocomplete="off" autocorrect="off" style="font:30px/2 var(--type);text-align:center">
          <div class="keys">${KEYS.map((k, i) => `<button type="button" data-k="${i}" aria-label="${k[1]}">ـ${k[0]}<small>${k[1]}</small></button>`).join('')}</div>
          <div class="row recite-review-row"><button class="main" id="wc">مراجعة الكلمة</button><button class="alt" id="wb">عودة لاختيار كلمة</button></div>
        </section>
        <aside class="recite-tools"><p class="mute">ستظهر نتيجة اختبار الكلمة هنا.</p><div id="wo" class="recite-results" aria-live="polite"></div></aside>
      </div>`);
    document.body.classList.add('recitation-screen');
    app.querySelector('section').classList.add('recite-panel', 'recite-word-panel');
    const inp = $('w'); inp.focus();
    app.querySelectorAll('[data-k]').forEach(b => {
      b.onpointerdown = e => e.preventDefault();
      b.onclick = () => { inp.setRangeText(KEYS[b.dataset.k][0], inp.selectionStart, inp.selectionEnd, 'end'); inp.focus(); };
    });
    on('wb', back);
    on('wc', () => {
      if (!inp.value.trim()) { $('wo').textContent = 'أدخل الكلمة أولًا.'; return; }
      const r = Tasmee.checkWord(s, n, simple, idx, inp.value);
      const verdict = r.status === 'ok' ? '<p class="verdict-success">أحسنت، بارك الله عليك.</p>'
        : r.status === 'wrong' ? '<p class="verdict">الحروف غير صحيحة.</p>' : '<p class="verdict">يوجد خطأ في الضبط.</p>';
      $('wo').innerHTML = `${verdict}<p class="mushaf">${shown}</p>${(r.notes || []).length ? `<ul>${r.notes.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}<div class="slot"></div>`;
      if (r.status !== 'ok') addButton($('wo').querySelector('.slot'), { s, n, type: r.status === 'wrong' ? 'wrong' : 'tashkeel', want: w.raw, got: inp.value.trim(), notes: r.notes || [] });
    });
  }

  function summary(startPage = 0) {
    currentView='summary';
    stopDict();
    const x = session;
    x.errors = x.errors || [];
    const all = [...new Set([...(x.seen || []), ...x.review, ...x.errors])].sort((p, q) => Q.ayat.indexOf(p) - Q.ayat.indexOf(q));
    const wrong = all.filter(a => x.errors.includes(a));
    const right = all.filter(a => !x.errors.includes(a));
    const pages = [...new Set(all.map(a => a[2]))].sort((a,b) => a-b);
    let pageIndex = Math.max(0, Math.min(pages.length - 1, Number(startPage) || 0));
    summaryPageIndex = pageIndex;
    const text = `آخر جلسة: سورة ${name(x.s)}، أُتقنت ${ar(x.first)} آية من أصل ${ar(x.total)} من المحاولة الأولى.`;
    if (x.total && !x.mixed) store.set({ ...store.get(), last: text });
    h(`<h2>انتهت الجلسة</h2>
      <p class="summary-blessing">تقبّل الله تلاوتك.</p>
      <p class="verdict">أُتقنت ${ar(x.first)} آية من أصل ${ar(x.total)} من المحاولة الأولى.</p>
      ${all.length ? '<p class="mute summary-help">اضغط على أي آية لعرض تفسيرها أو الاستماع إليها.</p><div class="summary-listen"><button type="button" class="alt" id="summaryPick">تحديد آيات</button><button type="button" class="main" id="summaryPlay" hidden></button><button type="button" class="main" id="summaryRecite" hidden></button></div><div id="summaryPage" class="summary-page"></div><div class="summary-page-controls"><button type="button" class="nav" id="summaryPrev" aria-label="الصفحة السابقة">←</button><span id="summaryPageLabel" class="mute"></span><button type="button" class="nav" id="summaryNext" aria-label="الصفحة التالية">→</button></div>' : '<p class="mute">لم تُسجّل تلاوة آيات في هذه الجلسة.</p>'}
      <div class="summary-actions"><button class="main" id="sessionReport">ملخص لوردي</button><button class="alt" id="summaryMistakes">دفتر أخطائي</button><button class="alt" id="summaryNotes">دفتر ملاحظاتي</button><button class="alt" id="repeatSession">إعادة التلاوة</button><button class="alt" id="home">اختبار جديد</button></div>`);
    document.body.classList.add('session-summary');
    const pageAyat = () => all.filter(a => a[2] === pages[pageIndex]);
    let picking = false;
    const picked = new Set();
    const drawPick = () => {
      $('summaryPick').textContent = picking ? 'إلغاء التحديد' : 'تحديد آيات';
      $('summaryRecite').hidden = !picking;
      $('summaryRecite').disabled = !picked.size;
      $('summaryRecite').textContent = 'تسميع المحدد';
      $('summaryPlay').hidden = !picking;
      $('summaryPlay').disabled = !picked.size;
      if (!window.HusaryPlayer?.isFrom($('summaryPlay'))) $('summaryPlay').textContent = picked.size ? `الاستماع إلى المحدد (${ar(picked.size)})` : 'اضغط على الآيات لتحديدها';
    };
    /* ينتقل المشغّل بين صفحات الملخص مع التلاوة */
    const followSummary = ref => { const i = pages.indexOf(ayahBy(ref)?.[2]); if (i >= 0 && i !== pageIndex && $('summaryPage')) { pageIndex = i; summaryPageIndex = i; renderPage(); } };
    const tapAyah = target => {
      const span = target.closest('.summary-ayah[data-r]'); if (!span) return;
      const a = ayahBy(span.dataset.r);
      if (!picking) { openAyahOptions(span.dataset.r, 'summary'); return; }
      picked.has(a) ? picked.delete(a) : picked.add(a);
      span.classList.toggle('is-picked', picked.has(a));
      drawPick();
    };
    const renderPage = () => {
      const list = pageAyat();
      const firstAyah = list[0], raw = list.map(a => {
        const verse = a[3].replace(/[\s\u00a0]*[٠-٩]+$/u, '').trim();
        const isWrong = x.errors.includes(a);
        const ref = `${a[0]}:${a[1]}`;
        return `<span class="summary-ayah ${isWrong ? 'summary-ayah-wrong' : 'summary-ayah-correct'}${picked.has(a) ? ' is-picked' : ''}" data-r="${ref}" role="button" tabindex="0" aria-label="سورة ${esc(name(a[0]))}، الآية ${ar(a[1])}">${window.HusaryPlayer ? window.HusaryPlayer.wrapWords(verse) : verse}<span class="summary-ayah-mark"> ${ar(a[1])} </span></span>`;
      }).join(' ');
      const juz = firstAyah ? firstAyah[7] : 1;
      $('summaryPage').classList.toggle('summary-page-opening', firstAyah && firstAyah[0] === 1);
      $('summaryPage').innerHTML = `<header class="mushaf-page-head"><span>سورة ${esc(name(firstAyah[0]))}</span><span>الجزء ${ar(juz)}</span></header><div class="mushaf-page-body" dir="rtl">${raw}</div><footer class="mushaf-page-foot">${ar(pages[pageIndex])}</footer>`;
      $('summaryPageLabel').textContent = `الصفحة ${ar(pageIndex + 1)} من ${ar(pages.length)}`;
      $('summaryPrev').disabled = pageIndex === 0; $('summaryNext').disabled = pageIndex >= pages.length - 1;
    };
    if (all.length) {
      renderPage();
      mushafFollow = followSummary;
      $('summaryPage').onclick = e => tapAyah(e.target);
      $('summaryPage').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tapAyah(e.target); } };
      on('summaryPick', () => {
        picking = !picking;
        if (!picking) { picked.clear(); if (window.HusaryPlayer?.isFrom($('summaryPlay'))) stopHusaryPlayback(); renderPage(); }
        drawPick();
      });
      on('summaryPlay', () => {
        if (window.HusaryPlayer?.isFrom($('summaryPlay'))) { stopHusaryPlayback(); return; }
        playHusaryAyat([...picked].sort((p, q) => Q.ayat.indexOf(p) - Q.ayat.indexOf(q)), $('summaryPlay'), null, { onStop: () => { if ($('summaryPlay')) drawPick(); } });
      });
      on('summaryRecite', () => { const ayat = [...picked].sort((p, q) => Q.ayat.indexOf(p) - Q.ayat.indexOf(q)); stopHusaryPlayback(); askReviewChoice(ayat, ayat); });
      on('summaryPrev', () => { if (pageIndex) { pageIndex--; summaryPageIndex = pageIndex; renderPage(); } });
      on('summaryNext', () => { if (pageIndex < pages.length - 1) { pageIndex++; summaryPageIndex = pageIndex; renderPage(); } });
    }
    on('summaryMistakes', notebook);
    on('summaryNotes', () => notesView({ id: null, refs: [], text: '' }));
    on('repeatSession', () => { x.pi=0; x.ai=0; if (!x.reviewOnly || x.groups) setPageList(x); if(x.whole)pageWhole();else recite(); });
    on('home', setup);
    on('sessionReport', () => {
      document.querySelector('.session-report-overlay')?.remove();
      const causeText = a => {
        const r = x.results && x.results.get(a);
        if (!r || !r.items || !r.items.length) return 'لم تُسجّل تفاصيل الخطأ.';
        const grouped = [];
        r.items.forEach(item => {
          const previous = grouped[grouped.length - 1], at = item.at || [];
          const adjacent = previous && previous.type === item.type && (
            item.type === 'extra' ||
            (at.length && previous.at && previous.at.length && at[0] === previous.at[previous.at.length - 1] + 1)
          );
          if (adjacent && ['missing', 'extra', 'wrong'].includes(item.type)) {
            previous.want = [previous.want, item.want].filter(Boolean).join(' ');
            previous.got = [previous.got, item.got].filter(Boolean).join(' ');
            previous.at = [...(previous.at || []), ...at];
          } else grouped.push({ ...item, at: [...at] });
        });
        const phrase = value => String(value || '').trim();
        const term = value => {
          const text = phrase(value), count = text ? text.split(/\s+/).length : 0;
          return `${count > 1 ? 'المقطع' : 'الكلمة'} «${text || 'غير محددة'}»`;
        };
        const details = grouped.map(i => {
          if (i.type === 'missing') return `نسيت ${term(i.want)}`;
          if (i.type === 'extra') return `زِدت ${term(i.got)}`;
          if (i.type === 'wrong') return `قلت ${term(i.got)} بدلًا من ${term(i.want)}`;
          if (i.type === 'tashkeel') return `أخطأت في ضبط ${term(i.want || i.got)}`;
          return '';
        }).filter(Boolean);
        return details.length ? [...new Set(details)].join('، ') : 'موضع يحتاج إلى مراجعة.';
      };
      const item = a => {
        const bad = x.errors.includes(a), verse = a[3].replace(/[\s\u00a0]*[٠-٩]+$/u, '').trim();
        return `<article class="report-verse ${bad ? 'bad' : 'good'}" data-ref="${a[0]}:${a[1]}"><p class="report-verse-text mushaf" title="اضغط مطولًا لتحديد الآية">${verse}<span class="summary-ayah-mark"> ${ar(a[1])}</span></p><p class="report-cause">${bad ? esc(causeText(a)) : 'أُتقنت في هذه الجلسة.'}</p><label class="report-pick"><input type="checkbox" data-bulk-ref="${a[0]}:${a[1]}">تحديد الآية</label></article>`;
      };
      const overlay = document.createElement('div'); overlay.className = 'session-report-overlay';
      overlay.innerHTML = `<section class="session-report" role="dialog" aria-modal="true" aria-labelledby="reportTitle" tabindex="-1"><div class="report-head"><div><h2 id="reportTitle">ملخص الورد</h2><p class="mute">سورة ${esc(name(x.s))} · ${ar(all.length)} آية</p></div><button type="button" class="report-close" aria-label="إغلاق">×</button></div><div class="report-bulk-tools"><p class="mute" id="reportBulkStatus">حدّد مربعات الآيات أو اضغط مطولًا على الآية، ثم أضفها إلى الدفاتر دفعة واحدة.</p><button type="button" class="alt" id="reportSelectAll">تحديد الكل</button><button type="button" class="main" id="reportBulkAdd" disabled>إضافة المحدد إلى الدفاتر</button></div><div class="report-columns"><div class="report-column"><h3>الآيات المتقنة (${ar(right.length)})</h3>${right.length ? right.map(item).join('') : '<p class="mute">لا توجد آيات متقنة مسجلة بعد.</p>'}</div><div class="report-column"><h3>الآيات التي أخطأت فيها (${ar(wrong.length)})</h3>${wrong.length ? wrong.map(item).join('') : '<p class="mute">لا توجد أخطاء مسجلة.</p>'}</div></div></section>`;
      document.body.append(overlay);
      const dialog = overlay.querySelector('.session-report');
      const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); $('sessionReport')?.focus(); };
      const onKey = e => { if (e.key === 'Escape') close(); };
      overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
      overlay.querySelector('.report-close').onclick = close;
      document.addEventListener('keydown', onKey); dialog.focus();
      const picks=[...overlay.querySelectorAll('[data-bulk-ref]')],bulkButton=overlay.querySelector('#reportBulkAdd');
      const updatePicks=()=>{const count=picks.filter(p=>p.checked).length;bulkButton.disabled=!count;overlay.querySelector('#reportBulkStatus').textContent=count?`تم تحديد ${countWord(count)}.`:'حدّد مربعات الآيات أو اضغط مطولًا على الآية، ثم أضفها إلى الدفاتر دفعة واحدة.';overlay.querySelector('#reportSelectAll').textContent=count===picks.length&&count?'إلغاء تحديد الكل':'تحديد الكل';};
      picks.forEach(input=>input.addEventListener('change',updatePicks));
      overlay.querySelector('#reportSelectAll').onclick=()=>{const all=picks.length&&picks.some(p=>!p.checked);picks.forEach(p=>p.checked=!!all);updatePicks();};
      bulkButton.onclick=()=>{const selected=picks.filter(p=>p.checked).map(p=>ayahBy(p.dataset.bulkRef)).filter(Boolean);if(selected.length)openBulkAyahModal(selected);};
      overlay.querySelectorAll('.report-verse-text').forEach(verse=>{let timer=null;const input=verse.closest('.report-verse')?.querySelector('[data-bulk-ref]');if(!input)return;verse.addEventListener('pointerdown',()=>{timer=setTimeout(()=>{input.checked=!input.checked;input.dispatchEvent(new Event('change',{bubbles:true}));timer=null;},550);});['pointerup','pointerleave','pointercancel'].forEach(type=>verse.addEventListener(type,()=>{if(timer){clearTimeout(timer);timer=null;}}));});

    });
  }

  setupSiteMenu();
  document.addEventListener('input', saveAppState);
  document.addEventListener('change', saveAppState);
  document.addEventListener('click', () => window.setTimeout(saveAppState, 0));
  window.addEventListener('pagehide', saveAppState);
  try { history.scrollRestoration = 'manual'; } catch (e) {}
  try {
    if (!restoreAppState()) welcome();
  } catch (error) {
    console.error('تعذّرت استعادة الصفحة المحفوظة:', error);
    let failedState = null;
    try { failedState = JSON.parse(sessionStorage.getItem(appStateKey) || 'null'); } catch (e) {}
    /* احتفظ بالتقدم وحاول إعادة رسم نفس موضع التلاوة، مع خانة تسجيل فارغة. */
    if (failedState?.view === 'recitation' && session?.list?.length) {
      try {
        if (session.whole) pageWhole('');
        else recite(reciteOverride === null ? undefined : reciteOverride, '', false);
        saveAppState();
        return;
      } catch (resumeError) {
        console.error('تعذّرت إعادة رسم موضع التلاوة:', resumeError);
      }
    }
    try {
      setup();
    } catch (recoveryError) {
      console.error('تعذّر عرض صفحة الإعدادات:', recoveryError);
      currentView = failedState?.view || 'setup';
      document.body.classList.remove('welcome-active', 'welcome-pending', 'welcome-revealed', 'recitation-screen', 'session-summary', 'notebook-screen', 'quran-screen');
      document.body.classList.add('setup-screen');
      app.innerHTML = '<section class="setup-panel" dir="rtl"><h2>تعذّر فتح الصفحة المحفوظة</h2><p class="mute">احتفظنا ببيانات التلاوة. أعد المحاولة، أو اختر العودة للبداية لمسح الجلسة.</p><div class="row"><button type="button" class="main" id="retrySavedPage">إعادة فتح الصفحة</button><button type="button" id="clearBrokenSession">مسح الجلسة والبدء من البداية</button></div></section>';
      document.getElementById('retrySavedPage').onclick = () => location.reload();
      document.getElementById('clearBrokenSession').onclick = () => {
        try { sessionStorage.removeItem(appStateKey); } catch (e) {}
        location.reload();
      };
    }
  }
})();
