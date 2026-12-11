/* بيحدد دور كل زرار (من نصه) عشان يتلوّن ويتعمله أيقونة ثابتة */
(function () {
  const RULES = [
    ['close', /^(إغلاق|اغلاق)$/],
    ['del', /^(شيلها|إنهاء|متأكد|ما اتشالتش)|الغاء|إلغاء|امسح|احذف/],
    ['mic', /سمّع بصوتك|التسجيل|الميكروفون/],
    ['tafsir', /اشرح|فسّر|الشرح المبسّط|التفسير/],
    ['search', /^ابحث|ابحث في|^بحث/],
    ['save', /^احفظ/],
    ['add', /^ضيف|^\+|قارن|اختار الملاحظة/],
    ['open', /^افتحها|^افتح|^روح/],
    ['go', /^(ابدأ|صحّح|جاوب|حاول|سمّع الآية)/],
    ['note', /ملاحظ/],
    ['book', /دفتر/],
    ['mush', /^المصحف/],
    ['back', /^→|رجوع|السابقة|قبلها/],
    ['next', /التالية|بعدها|خلّصت|^خلصت|←$/]
  ];
  function paint(root) {
    root.querySelectorAll('button').forEach(b => {
      if (b.closest('.keys') || b.closest('.pick') || b.closest('.site-menu-links') || b.closest('.recite-panel') || b.classList.contains('resbtn')) return;
      const t = b.textContent.trim().replace(/^[^؀-ۿ→←+]+/, '');
      const hit = RULES.find(r => r[1].test(t));
      const role = hit ? hit[0] : '';
      if (role) { if (b.dataset.role !== role) b.dataset.role = role; }
      else if (b.dataset.role) delete b.dataset.role;
    });
  }
  let busy = false;
  const run = () => { if (busy) return; busy = true; requestAnimationFrame(() => { busy = false; paint(document); }); };
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true, characterData: true });
  run();
})();