/* ==========================================================================
   lecture-deck-workflow 播放引擎（2026-10-27）
   - 單一 index.html：<main id="k-stage"> 內每頁 <section class="k-slide" data-chapter data-title>
   - 逐步揭示：頁內元素加 data-s="n"（第 n 步出現）；每頁步數 = 最大的 data-s
   - 逐字稿：頁內 <template class="k-narr"><p data-step="n">一句一拍</p>…</template>
     （build_narration.py 抽成 narration.json → 配音 → build_beats.py 產 beats.js）
   - 兩種模式：主講（自己翻頁、N 講稿、O 總覽、B 黑屏）／自動播放（配音＋字幕＋配樂可各自開關）
   - 離線：不用 fetch、不連外網；音檔以相對路徑 <audio> 播放，file:// 直接開即可
   網址參數：?mode=present|auto  ?voice=m|f|off  ?sub=0  ?bgm=0  ?all=1（全部展開，截圖／PDF 用）  #12 跳第 12 頁
   ========================================================================== */
(() => {
  const $ = s => document.querySelector(s);
  const Q = new URLSearchParams(location.search);
  const showAll = Q.get('all') === '1';
  const stage = $('#k-stage');
  const slides = [...document.querySelectorAll('.k-slide')];
  const A = window.DECK_AUDIO || { voices: {}, bgm: null, beats: [] };
  const BEATS = A.beats || [];
  const pad = n => String(n).padStart(2, '0');

  /* ---------- 縮放：左上角為原點＋明確平移（行動裝置不會把舞台推出畫面） ---------- */
  const TOUCH = matchMedia('(hover: none) and (pointer: coarse)').matches;   // 手機、平板（觸控筆電仍算桌機）
  // 手機重排模式（2026-11-08 業主第二次回報手機直／橫向跑版）：
  // 手機直放（寬 < 700）或矮的橫放（觸控且高 < 520）時，不再把 1920×1080 整頁等比縮小（直放字只剩 4–6px），
  // 改成「設計寬度 760（直）／1280（橫）的單欄或雙欄版面 × zoom」，頁面可上下捲動，字級約 14–16px 以上。
  const RW = { port: 760, land: 1280 };
  function fit() {
    const vv = window.visualViewport;
    const w = vv ? vv.width : innerWidth, h = vv ? vv.height : innerHeight;
    // 平板直放（寬 < 900 且直向，如 iPad Mini 768×1024）等比縮小後字只剩 8–11px，也進重排（雙欄）
    const reflow = w < 700 || (TOUCH && h < 520) || (h > w && w < 900);
    const B = document.body, c0 = document.getElementById('k-ctl');
    B.classList.toggle('k-reflow', reflow);
    document.documentElement.classList.toggle('k-reflow-root', reflow);
    if (reflow) {
      const land = w > h, two = w >= 600, dw = two ? RW.land : RW.port;   // k-land＝雙欄版面（橫放手機、平板直放）；k-port＝單欄
      const z = (land && TOUCH ? w - 44 : w) / dw;
      B.classList.toggle('k-land', two); B.classList.toggle('k-port', !two);
      stage.style.transform = 'none'; stage.style.width = dw + 'px'; stage.style.zoom = z;
      stage.style.minHeight = (h / z) + 'px';
      document.documentElement.style.setProperty('--rzi', 1 / z);
      B.classList.remove('ctl-below'); B.classList.toggle('ctl-tap', land);
      if (c0) {
        c0.style.top = '';
        // 直放時控制列固定在底部且可能折成兩行：把它的實際高度交給字幕（#k-sub 疊在控制列上方）
        const setH = () => document.documentElement.style.setProperty('--ctlh', (!land ? c0.getBoundingClientRect().height + 12 : 0) + 'px');
        setH();
        if (!fit.ro && window.ResizeObserver) { fit.ro = new ResizeObserver(setH); fit.ro.observe(c0); }
      }
      labelTables();
      floorFonts(z);
      return;
    }
    B.classList.remove('k-land', 'k-port');
    floorFonts(0);
    stage.style.width = ''; stage.style.zoom = ''; stage.style.minHeight = '';
    let s = Math.min(w / 1920, h / 1080), rsv = 0;
    // 觸控橫放、上下沒空間又左右沒留白（16:9 手機）→ 右側讓出 40px 給 ☰，簡報不被蓋
    if (TOUCH && (h - 1080 * s) / 2 < 64 && (w - 1920 * s) / 2 < 40) { rsv = 40; s = Math.min((w - rsv) / 1920, h / 1080); }
    stage.style.transform = `translate(${(w - rsv - 1920 * s) / 2}px, ${(h - 1080 * s) / 2}px) scale(${s})`;
    // 手機：簡報下方空白夠放控制列（直放）→ 控制列移到簡報下方、常駐；不夠（橫放）→ 平時隱藏、點畫面才出現
    const free = (h - 1080 * s) / 2;
    const below = free >= 64;
    document.body.classList.toggle('ctl-below', below);
    document.body.classList.toggle('ctl-tap', !below && TOUCH);
    const c = document.getElementById('k-ctl');
    if (c) c.style.top = below ? `${(h + 1080 * s) / 2 + 10}px` : '';
  }
  /* ---------- 重排模式字級下限（2026-11-08）：手機上任何文字實際字級不低於 12px ----------
     各頁常有 16–22px 的行內小字（設計寬 760 × zoom 0.47 只剩 8–10px）。逐一寫 CSS 規則補不完，
     改成進入重排時把「實際字級 < 12px」的文字元素抬到 12px／zoom（行高一併放寬）；離開重排時還原。 */
  /* ---------- 重排模式：寬表格（≥ 4 欄）在直放時改成「每列一張卡」，每格前面加上欄名（2026-11-08） ---------- */
  function labelTables() {
    if (labelTables.done) return; labelTables.done = true;
    document.querySelectorAll('.k-slide table').forEach(t => {
      const hr = t.querySelector('thead tr') || t.querySelector('tr'); if (!hr) return;
      const hs = [...hr.children]; if (hs.length < 4) return;
      t.classList.add('k-rtable'); if (!t.querySelector('thead')) hr.classList.add('k-rhead');
      t.querySelectorAll('tr').forEach(tr => { if (tr === hr) return; let i = 0;
        [...tr.children].forEach(td => { const h = hs[i]; i += +td.colSpan || 1;
          if (h && h.textContent.trim() && !td.querySelector(':scope > .k-rlab')) {
            const lab = document.createElement('span'); lab.className = 'k-rlab'; lab.innerHTML = h.innerHTML; td.prepend(lab); } }); });
    });
  }
  function floorFonts(z) {
    if (floorFonts.z === z) return; floorFonts.z = z;
    document.querySelectorAll('[data-rfs]').forEach(el => {
      el.style.removeProperty('font-size'); el.style.fontSize = el.dataset.rfs; el.style.lineHeight = el.dataset.rlh; delete el.dataset.rfs; delete el.dataset.rlh; });
    if (z) slides.forEach(floorSlide);
  }
  function floorSlide(sl) {   // 換頁時再補一次（語言鈕、出處等由程式後加的文字）
    const z = floorFonts.z; if (!z || !sl) return;
    const min = 12 / z;
    sl.querySelectorAll('*').forEach(el => {
      if (el.closest('template,svg,script,style')) return;
      if (![...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())) return;
      const cs = getComputedStyle(el), fs = parseFloat(cs.fontSize);
      if (!(fs < min)) return;
      el.dataset.rfs = el.style.fontSize; el.dataset.rlh = el.style.lineHeight;
      el.style.setProperty('font-size', min.toFixed(1) + 'px', 'important');   // 蓋過頁面 CSS 的 !important 小字
      const lh = parseFloat(cs.lineHeight);
      if (lh && lh < min * 1.3) el.style.lineHeight = '1.35';
    });
  }
  const refit = () => { fit(); try { slides[cur] && fitHead(slides[cur]); } catch (e) { /* cur 尚未宣告（載入初期） */ } };
  addEventListener('resize', refit);
  if (document.fonts) document.fonts.ready.then(() => slides[cur] && fitHead(slides[cur]));
  addEventListener('orientationchange', () => setTimeout(refit, 150));
  if (window.visualViewport) visualViewport.addEventListener('resize', refit);
  fit();

  /* ---------- 每頁步數、章節膠囊 ---------- */
  slides.forEach(s => {
    s.dataset.steps = Math.max(+s.dataset.minsteps || 0, ...[...s.querySelectorAll('[data-s],[data-reveal]')].map(e => +(e.dataset.s || e.dataset.reveal) || 0));   // data-minsteps：頁面沒有逐步元素但要用步數（CSS 標亮）時
  });
  const chapters = [];
  slides.forEach((s, i) => { const c = s.dataset.chapter; if (c && !chapters.find(x => x.name === c)) chapters.push({ name: c, first: i }); });
  if (chapters.length > 5) {
    console.error(`[deck.js] 警告：簡報章節膠囊共有 ${chapters.length} 個！上限為 3~5 章，否則會覆蓋大標題！請跨頁合併章名。`);
  }
  slides.forEach(s => {
    if (s.classList.contains('k-cover') || s.dataset.nonav === '1' || chapters.length < 2) return;
    const nav = document.createElement('nav'); nav.className = 'k-nav';
    chapters.forEach(c => {
      const b = document.createElement('button'); b.textContent = c.name;
      if (c.name === s.dataset.chapter) b.classList.add('on');
      b.addEventListener('click', e => { e.stopPropagation(); if (mode === 'auto') jumpBeatToSlide(c.first); else go(c.first, 0); });
      nav.appendChild(b);
    });
    s.appendChild(nav);
  });

  /* ---------- 逐字稿（講稿面板與無配音時的計時都用它） ---------- */
  const narr = slides.map(s => {
    const t = s.querySelector('template.k-narr');
    if (!t) return [];
    return [...t.content.querySelectorAll('p')].map(p => ({ step: +(p.dataset.step || 0), text: p.textContent.trim() }));
  });

  /* ---------- 狀態 ---------- */
  let cur = 0, step = 0, mode = null;          // mode: 'present' | 'auto'
  let voice = null, subOn = true, bgmOn = true, playing = false, beatIdx = -1, timer = null, subTimer = null;
  const chrome = { chap: $('#k-chapter'), bar: $('#k-bar'), counter: $('#k-counter') };
  const vEl = $('#k-voice'), bEl = $('#k-bgm'), sub = $('#k-sub');
  if (A.bgm && bEl) bEl.src = A.bgm;

  function render() {
    slides.forEach((s, i) => s.classList.toggle('is-active', i === cur));
    const s = slides[cur];
    if (render.last !== cur && document.body.classList.contains('k-reflow')) scrollTo(0, 0);   // 重排模式換頁回到頁首（主講與自動播放都經過這裡）
    render.last = cur;
    floorSlide(s);
    fitHead(s);
    s.dataset.step = showAll ? 'all' : step;   // CSS 可用 .k-slide[data-step="2"] 做步數相依的樣式
    s.querySelectorAll('[data-s]').forEach(el => el.classList.toggle('on', showAll || step >= +el.dataset.s));
    // data-sto="m"：第 m 步之後隱藏（換掉圖表／分頁內容）；?all=1 呈現最後狀態，被取代的也隱藏
    s.querySelectorAll('[data-sto]').forEach(el => el.classList.toggle('k-gone', step > +el.dataset.sto));
    // 分頁按鈕 data-step-btn="n"：目前步數落在 [n, 下一個按鈕) 時呈按下狀態
    const btns = [...s.querySelectorAll('[data-step-btn]')].sort((a, b) => a.dataset.stepBtn - b.dataset.stepBtn);
    btns.forEach((b, k) => { const lo = +b.dataset.stepBtn, hi = btns[k + 1] ? +btns[k + 1].dataset.stepBtn : 1e9;
      b.setAttribute('aria-pressed', step >= lo && step < hi); });
    document.dispatchEvent(new CustomEvent('k-step', { detail: { slide: cur, step, el: s, all: showAll } }));
    s.querySelectorAll('[data-reveal]').forEach(el => { if (showAll || step >= +el.dataset.reveal) el.classList.add('shown'); });
    // 重排模式：這一步新出現的元素若在畫面外，捲到看得到（手機直放內容比螢幕長）
    if (!showAll && step > 0 && document.body.classList.contains('k-reflow')) {
      const nw = [...s.querySelectorAll(`[data-s="${step}"],[data-reveal="${step}"]`)].pop();
      if (nw) { const r = nw.getBoundingClientRect(), cb = innerHeight - (+getComputedStyle(document.documentElement).getPropertyValue('--ctlh').replace('px', '') || 0);
        if (r.bottom > cb || r.top < 0) nw.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    }
    if (chrome.chap) chrome.chap.textContent = s.dataset.chapter || '';
    if (chrome.counter) chrome.counter.textContent = `${pad(cur + 1)} / ${pad(slides.length)}`;
    if (chrome.bar) chrome.bar.style.transform = `scaleX(${(cur + 1) / slides.length})`;
    if (location.hash !== `#${cur + 1}`) try { history.replaceState(null, '', `${location.search}#${cur + 1}`); } catch (e) { /* 快速連續換頁超過瀏覽器頻率上限：略過網址更新 */ }
    renderNotes();
  }
  /* 標題自動保持一行：不同手機／瀏覽器字寬不同，標題一折行就把整頁往下推、壓到結論條。
     折行時逐步縮小字級（最多到 82%），量測在頁面顯示時做。 */
  function fitHead(sl) {
    const h = sl.querySelector('.k-head h2'); if (!h) return;
    if (document.body.classList.contains('k-reflow')) { h.style.fontSize = ''; return; }   // 重排模式允許標題折行
    if (!h.dataset.fs) h.dataset.fs = parseFloat(getComputedStyle(h).fontSize);
    const base = +h.dataset.fs; let fs = base; h.style.fontSize = base + 'px';
    const one = () => h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight) < 1.5;
    while (!one() && fs > base * 0.82) { fs -= base * 0.03; h.style.fontSize = fs + 'px'; }
  }
  function go(i, st = 0) { cur = Math.max(0, Math.min(slides.length - 1, i)); step = st; render(); }
  function next() {
    if (step < +slides[cur].dataset.steps) { step++; render(); }
    else if (cur < slides.length - 1) go(cur + 1, 0);
  }
  function prev() {
    if (step > 0) { step--; render(); }
    else if (cur > 0) go(cur - 1, +slides[cur - 1].dataset.steps);
  }

  /* ---------- 講稿面板（N）：顯示逐字稿，目前這一步的句子標亮 ---------- */
  const notes = $('#k-notes'), notesBody = $('#k-notesbody');
  function renderNotes() {
    if (!notesBody) return;
    const lines = narr[cur];
    const extra = slides[cur].dataset.notes;
    notesBody.innerHTML = (lines.length ? lines.map(l =>
      `<p class="${l.step === step ? 'now' : ''}"><span class="st">${l.step}</span>${l.text}</p>`).join('') : '') +
      (extra ? `<p style="color:var(--muted)">${extra}</p>` : '');
  }

  /* ---------- 總覽（O） ---------- */
  const ov = $('#k-overview'), ovgrid = $('#k-ovgrid');
  if (ovgrid) slides.forEach((s, i) => {
    const c = document.createElement('button'); c.className = 'k-ovcell';
    c.innerHTML = `<b>${pad(i + 1)}</b>${s.dataset.title || ''}`;
    c.addEventListener('click', () => { ov.classList.remove('on'); if (mode === 'auto') jumpBeatToSlide(i); else go(i, 0); });
    ovgrid.appendChild(c);
  });
  const toggle = el => el && el.classList.toggle('on');

  /* ---------- 分頁按鈕：點了直接跳到該步（自動播放中則暫停在那一步） ---------- */
  document.querySelectorAll('[data-step-btn]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation(); if (mode === 'auto' && playing) pauseAuto(); step = +b.dataset.stepBtn; render();
  }));

  /* ---------- 頁內互動元件（點選揭曉；自動播放時依 data-reveal 步數自動揭曉） ---------- */
  document.querySelectorAll('.k-opt, .k-flip').forEach(o => {
    o.addEventListener('click', () => o.classList.toggle('shown'));
    if (showAll) o.classList.add('shown');
  });

  /* ---------- 原文圖點選放大（img.zoom；點任一處關閉） ---------- */
  document.addEventListener('click', e => {
    const ov0 = document.getElementById('k-zoom');
    if (ov0) { ov0.remove(); return; }
    const img = e.target.closest('img.zoom');
    if (!img) return;
    const o = document.createElement('div'); o.id = 'k-zoom';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(20,28,38,.92);z-index:50;display:flex;align-items:center;justify-content:center;cursor:zoom-out';
    o.innerHTML = `<img src="${img.getAttribute('src')}" style="max-width:96vw;max-height:92vh;background:#fff;border-radius:8px">` +
      '<div style="position:absolute;top:16px;right:26px;color:#fff;font-size:22px;font-weight:700">點任一處關閉 ✕</div>';
    document.body.appendChild(o);
  });

  /* ==========================================================================
     自動播放：一拍＝一句旁白；開始時切到該頁、揭示到該拍的步數
     ========================================================================== */
  const hasVoice = v => !!(A.voices && A.voices[v] && BEATS.length && BEATS.every(b => b.dur && b.dur[v]));
  const estDur = b => Math.max(1.6, b.text.replace(/\s/g, '').length / 4.0);   // 無配音：約每秒 4 字
  const beatDur = b => (voice !== 'off' && b.dur && b.dur[voice]) ? b.dur[voice] : estDur(b);

  function chunks(text) {   // 字幕：依標點切成 ≤ 22 字的短行
    const parts = text.split(/(?<=[，。；：！？、])/).reduce((acc, p) => {
      const last = acc[acc.length - 1];
      if (last && (last + p).length <= 22) acc[acc.length - 1] = last + p; else acc.push(p);
      return acc;
    }, []);
    return parts.map(p => p.replace(/[，、；：]$/, ''));
  }
  function showSubs(b, dur) {
    clearInterval(subTimer);
    if (!subOn) { sub.classList.remove('on'); return; }
    const cs = chunks(b.text), total = cs.reduce((a, c) => a + c.length, 0) || 1;
    let k = 0, acc = 0; const t0 = performance.now();
    const marks = cs.map(c => (acc += c.length) / total * dur * 1000);
    sub.textContent = cs[0]; sub.classList.add('on');
    subTimer = setInterval(() => {
      const t = performance.now() - t0;
      while (k < cs.length - 1 && t > marks[k]) { k++; sub.textContent = cs[k]; }
    }, 80);
  }
  function hideSubs() { clearInterval(subTimer); sub.classList.remove('on'); }
  function duck(on) { if (bEl) bEl.volume = on ? 0.32 : 0.6; }

  function playBeat(i) {
    clearTimeout(timer); vEl && vEl.pause();
    if (i >= BEATS.length) { finish(); return; }
    beatIdx = i;
    const b = BEATS[i];
    const G = A.gaps || {};   // deck.config.json 的 gaps（毫秒）：beat＝同頁換句、slide＝換頁
    const gap = (i > 0 && BEATS[i - 1].slide !== b.slide) ? (G.slide || 700) : (G.beat || 280);
    if (cur !== b.slide - 1 || step < b.step) go(b.slide - 1, b.step);
    else { step = b.step; render(); }
    updClock();
    const dur = beatDur(b);
    showSubs(b, dur);
    if (voice !== 'off' && vEl) {
      vEl.src = `${A.voices[voice].dir}/${b.id}.mp3`;
      duck(true);
      vEl.onended = () => { duck(false); hideSubsSoon(); timer = setTimeout(() => playing && playBeat(i + 1), gap); };
      vEl.play().catch(() => { timer = setTimeout(() => playing && playBeat(i + 1), dur * 1000 + gap); });
    } else {
      timer = setTimeout(() => { hideSubsSoon(); if (playing) playBeat(i + 1); }, dur * 1000 + gap);
    }
  }
  function hideSubsSoon() { clearInterval(subTimer); setTimeout(() => { if (!playing || vEl.paused) sub.classList.remove('on'); }, 250); }
  function startAuto(fromBeat = 0) {
    playing = true; setPlayBtn();
    if (bgmOn && bEl && A.bgm) { duck(false); bEl.play().catch(() => {}); }
    playBeat(fromBeat);
  }
  function pauseAuto() {
    playing = false; setPlayBtn(); clearTimeout(timer); vEl && vEl.pause(); hideSubs(); bEl && bEl.pause();
  }
  function resumeAuto() { if (beatIdx < 0) startAuto(0); else startAuto(beatIdx); }
  function jumpBeat(d) { const n = Math.max(0, Math.min(BEATS.length - 1, beatIdx + d)); if (playing) playBeat(n); else { beatIdx = n; const b = BEATS[n]; go(b.slide - 1, b.step); updClock(); } }
  function jumpBeatToSlide(si) {
    const n = BEATS.findIndex(b => b.slide === si + 1);
    if (n < 0) { go(si, 0); return; }
    if (playing) playBeat(n); else { beatIdx = n; go(si, BEATS[n].step); }
  }
  function finish() { pauseAuto(); beatIdx = -1; $('#k-end') && $('#k-end').classList.add('on'); }

  /* ---------- 控制列 ---------- */
  const ctl = $('#k-ctl');
  const bPlay = $('#kb-play'), bSub = $('#kb-sub'), bBgm = $('#kb-bgm'), bVoice = $('#kb-voice'), clock = $('#kb-time');
  const voiceLabel = () => voice === 'off' ? '配音：關' : `配音：${(A.voices[voice] && A.voices[voice].short) || voice}`;
  function setPlayBtn() { if (bPlay) bPlay.textContent = playing ? '❚❚ 暫停' : '▶ 播放'; }
  function setToggles() {
    if (bSub) bSub.setAttribute('aria-pressed', subOn);
    if (bBgm) { bBgm.setAttribute('aria-pressed', bgmOn); bBgm.style.display = A.bgm ? '' : 'none'; }
    if (bVoice) bVoice.textContent = voiceLabel();
  }
  const total = () => BEATS.reduce((a, b) => a + beatDur(b), 0);
  const mmss = s => `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`;
  function updClock() { if (clock && BEATS.length) clock.textContent = `${mmss(BEATS.slice(0, Math.max(0, beatIdx)).reduce((a, b) => a + beatDur(b), 0))} / ${mmss(total())}`; }
  const on = (el, f) => el && el.addEventListener('click', e => { e.currentTarget.blur(); f(); });
  on(bPlay, () => playing ? pauseAuto() : resumeAuto());
  on($('#kb-prev'), () => mode === 'auto' ? jumpBeat(-1) : prev());
  on($('#kb-next'), () => mode === 'auto' ? jumpBeat(1) : next());
  on(bSub, () => { subOn = !subOn; if (!subOn) hideSubs(); setToggles(); save(); });
  on(bBgm, () => { bgmOn = !bgmOn; if (!bgmOn) bEl.pause(); else if (playing || mode === 'present') bEl.play().catch(() => {}); setToggles(); save(); });
  on(bVoice, () => {   // 依序切換：可用的聲音 → 關
    const order = Object.keys(A.voices).filter(hasVoice).concat('off');
    voice = order[(order.indexOf(voice) + 1) % order.length];
    setToggles(); save(); if (playing) playBeat(beatIdx);
  });
  on($('#kb-menu'), () => openMenu());
  on($('#kb-notes'), () => toggle(notes));
  on($('#kb-ov'), () => toggle(ov));
  on($('#kb-fs'), () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  let idle;
  function wake() {
    if (!ctl) return;
    ctl.classList.remove('hide'); clearTimeout(idle);
    if (document.body.classList.contains('ctl-below')) return;          // 直放：控制列在簡報下方，常駐
    idle = setTimeout(() => ctl.classList.add('hide'), TOUCH ? 2500 : 3000);
  }
  // 桌機：滑鼠移動或按鍵叫出控制列。手機：不因點畫面而跳出（主講要一直點下一步），改用右下角 ☰
  (TOUCH ? ['keydown'] : ['mousemove', 'pointerdown', 'keydown']).forEach(ev => addEventListener(ev, wake, { passive: true }));
  const handle = document.createElement('button');
  handle.id = 'k-handle'; handle.textContent = '☰'; handle.setAttribute('aria-label', '顯示控制列');
  document.body.appendChild(handle);
  handle.addEventListener('click', e => { e.stopPropagation(); if (ctl && !ctl.classList.contains('hide') && !document.body.classList.contains('ctl-below')) ctl.classList.add('hide'); else wake(); });
  if (ctl) ctl.addEventListener('click', () => wake());   // 操作控制列時延長顯示
  // 手機主講：點畫面右側 2/3＝下一步、左側 1/3＝上一步（點到按鈕、選項、圖片等互動元件時照常互動）
  const INTERACTIVE = 'button,a,input,label,select,textarea,.k-opt,.k-flip,img.zoom,td.cell,[data-step-btn],.k-nav,#k-ctl,#k-start,#k-handle,#k-overview,#k-notes,#k-end,#k-zoom';
  // iOS Safari 點在非互動區域不送 click，所以用 pointer 事件自己判斷「輕點」（位移 <12px、<450ms；滑動另由 touchend 處理）
  let pd = null;
  document.addEventListener('pointerdown', e => { pd = (e.pointerType === 'touch' || TOUCH) ? { x: e.clientX, y: e.clientY, t: Date.now(), el: e.target } : null; }, { passive: true });
  document.addEventListener('pointerup', e => {
    if (!pd || !TOUCH || mode !== 'present') return;
    const d = pd; pd = null;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12 || Date.now() - d.t > 450) return;
    if (d.el.closest(INTERACTIVE)) return;
    if ($('#k-overview')?.classList.contains('on') || $('#k-notes')?.classList.contains('on') || $('#k-black')?.classList.contains('on')) return;
    e.clientX < innerWidth / 3 ? prev() : next();
  }, { passive: true });

  /* ---------- 鍵盤 ---------- */
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || !mode) return;
    const k = e.key;
    if (k === 'Escape') { [ov, notes, $('#k-black')].forEach(p => p && p.classList.remove('on')); return; }
    if (k === 'o' || k === 'O') return toggle(ov);
    if (k === 'n' || k === 'N') return toggle(notes);
    if (k === 'f' || k === 'F') return document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    if (k === 's' || k === 'S') return bSub && bSub.click();
    if (k === 'm' || k === 'M') return bBgm && bBgm.click();
    if (mode === 'auto') {
      if (k === ' ') { e.preventDefault(); playing ? pauseAuto() : resumeAuto(); }
      else if (k === 'ArrowRight' || k === 'PageDown') { e.preventDefault(); jumpBeat(1); }
      else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); jumpBeat(-1); }
      return;
    }
    switch (k) {
      case 'ArrowRight': case 'PageDown': case ' ': case 'Enter': e.preventDefault(); next(); break;
      case 'ArrowLeft': case 'PageUp': e.preventDefault(); prev(); break;
      case 'Home': go(0, 0); break;
      case 'End': go(slides.length - 1, +slides[slides.length - 1].dataset.steps); break;
      case 'b': case 'B': case '.': toggle($('#k-black')); break;
    }
  });
  let tx = 0;
  addEventListener('touchstart', e => { tx = e.changedTouches[0].clientX; }, { passive: true });
  addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - tx;
    if (Math.abs(dx) > 70 && mode) (dx < 0 ? (mode === 'auto' ? jumpBeat(1) : next()) : (mode === 'auto' ? jumpBeat(-1) : prev()));
  }, { passive: true });

  /* ==========================================================================
     開場選單：主講（我來控制）／自動播放（選配音、字幕、配樂）
     ========================================================================== */
  const KEY = 'lecture-deck:' + (document.title || location.pathname);
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ voice, subOn, bgmOn })); } catch (_) {} }
  try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); if (o.voice) voice = o.voice; if (o.subOn !== undefined) subOn = o.subOn; if (o.bgmOn !== undefined) bgmOn = o.bgmOn; } catch (_) {}
  const firstVoice = Object.keys(A.voices || {}).find(hasVoice);
  if (!voice || (voice !== 'off' && !hasVoice(voice))) voice = firstVoice || 'off';   // 預設：第一個已配好的聲音
  if (Q.get('voice')) voice = Q.get('voice') === 'off' || !hasVoice(Q.get('voice')) ? 'off' : Q.get('voice');
  if (Q.get('sub') === '0') subOn = false;
  if (Q.get('bgm') === '0') bgmOn = false;

  const menu = $('#k-start');
  function buildMenu() {
    if (!menu) return;
    const vbox = menu.querySelector('[data-opt="voice"]');
    if (vbox) {
      const opts = Object.keys(A.voices || {}).map(k => [k, A.voices[k].label || k]).concat([['off', '不配音（只看字幕）']]);
      vbox.innerHTML = '<b>配音</b>' + opts.map(([k, lab]) =>
        `<label class="${k !== 'off' && !hasVoice(k) ? 'dis' : ''}"><input type="radio" name="kv" value="${k}" ${k === voice ? 'checked' : ''}>${lab}</label>`).join('');
      vbox.addEventListener('change', e => { voice = e.target.value; save(); setToggles(); });
    }
    const sbox = menu.querySelector('[data-opt="sub"] input'), mbox = menu.querySelector('[data-opt="bgm"] input');
    if (sbox) { sbox.checked = subOn; sbox.addEventListener('change', () => { subOn = sbox.checked; save(); setToggles(); }); }
    if (mbox) {
      mbox.checked = bgmOn && !!A.bgm; if (!A.bgm) mbox.closest('label').classList.add('dis');
      mbox.addEventListener('change', () => { bgmOn = mbox.checked; save(); setToggles(); });
    }
    const autoBtn = menu.querySelector('#kgo-auto');
    if (autoBtn && !BEATS.length) { autoBtn.disabled = true; autoBtn.textContent = '尚未產生逐字稿拍點（build_beats.py）'; }
    on(menu.querySelector('#kgo-present'), () => enter('present'));
    on(autoBtn, () => enter('auto'));
  }
  function enter(m) {
    mode = m; document.body.classList.remove('present', 'auto'); document.body.classList.add(m);
    menu && menu.classList.add('off'); $('#k-end') && $('#k-end').classList.remove('on');
    setToggles(); if (!TOUCH || document.body.classList.contains('ctl-below')) wake(); else ctl && ctl.classList.add('hide');
    if (TOUCH && m === 'present' && !sessionStorage.getItem('k-taphint')) {
      try { sessionStorage.setItem('k-taphint', '1'); } catch (_) {}
      const t = document.createElement('div'); t.id = 'k-toast';
      t.textContent = '點畫面右側：下一步｜左側：上一步｜右下角 ☰：控制列';
      document.body.appendChild(t); setTimeout(() => t.remove(), 3000);
    }
    if (m === 'auto') { const n = Math.max(0, BEATS.findIndex(b => b.slide >= cur + 1)); startAuto(cur === 0 ? 0 : n); }
    else { pauseAuto(); }
  }
  function openMenu() { pauseAuto(); mode = null; document.body.classList.remove('present', 'auto'); menu && menu.classList.remove('off'); }
  on($('#kend-again'), () => { $('#k-end').classList.remove('on'); go(0, 0); enter('auto'); }); on($('#kend-replay'), () => { $('#k-end').classList.remove('on'); go(0, 0); enter('auto'); }); on($('#kend-present'), () => { $('#k-end').classList.remove('on'); go(0, 0); enter('present'); });
  on($('#kend-menu'), () => { $('#k-end').classList.remove('on'); go(0, 0); openMenu(); });

  /* ---------- 啟動 ---------- */
  const h = location.hash.match(/^#(\d+)$/);
  go(h ? +h[1] - 1 : 0, 0);
  buildMenu(); setToggles(); setPlayBtn(); updClock();
  if (showAll) { menu && menu.classList.add('off'); mode = 'present'; document.body.classList.add('present', 'all'); step = 99; render(); }
  else if (Q.get('mode') === 'present' || Q.get('mode') === 'auto') enter(Q.get('mode'));
  addEventListener('hashchange', () => { const m = location.hash.match(/^#(\d+)$/); if (m && +m[1] - 1 !== cur) go(+m[1] - 1, 0); });
  window.__deck = { go, next, prev, get state() { return { cur, step, mode, voice, subOn, bgmOn, playing, beatIdx }; } };
})();
/* >>> reflow_abs.js（本案） */
/* ==========================================================================
   本案手機重排：絕對定位版面 → 文件流（2026-11-08）
   本案每頁是 1920×1028 座標的 .k-abs 方塊（由 PPT 版面轉來），CSS 無法直接改成單欄。
   進入重排（body.k-reflow）時，對每頁的 .k-abs 做 XY-cut：
     1. 空白底框（.k-shp 無文字）若包住其他方塊 → 變成「卡片」容器，保留底色與圓角
     2. 依最大空隙遞迴切成列（上下）與欄（左右）
     3. 直放（.k-port）：寬度總和 > 1000 的左右欄改成上下排；橫放（.k-land）維持左右，寬度按比例
   離開重排或直／橫切換時，元素放回原位、原本的 style 還原。.k-svg-layer（連接線）在重排時隱藏。
   由 build/reflow_abs.js 維護，build/append_reflow.py 併入 deck.js 末段。
   ========================================================================== */
(() => {
  const slides = [...document.querySelectorAll('.k-slide')];
  const B = document.body;
  let mode = '';
  const saved = new Map();   // slide -> 原本的子元素順序
  const num = v => { const f = parseFloat(v); return Number.isFinite(f) ? f : null; };
  const hasText = el => el.textContent.trim().length > 0 || el.querySelector('img,svg,canvas,video');

  function boxOf(el) {
    const st = el.style;
    const x = num(st.left) ?? 0, y = num(st.top) ?? 0, w = num(st.width) ?? 200;
    let h = num(st.height) ?? num(st.minHeight);
    if (h == null) h = 40;
    return { el, x, y, w, h, kids: null, dir: null };
  }
  const inside = (a, b, t = 4) => a.x >= b.x - t && a.y >= b.y - t && a.x + a.w <= b.x + b.w + t && a.y + a.h <= b.y + b.h + t;

  // 空白底框包住其他方塊 → 卡片
  function cards(boxes) {
    const bgs = boxes.filter(b => !hasText(b.el) && boxes.some(o => o !== b && inside(o, b)))
      .sort((a, b) => a.w * a.h - b.w * b.h);   // 先處理小框（巢狀卡片）
    let rest = boxes.slice();
    for (const bg of bgs) {
      if (!rest.includes(bg)) continue;
      const inner = rest.filter(o => o !== bg && inside(o, bg));
      if (!inner.length) continue;
      rest = rest.filter(o => o !== bg && !inner.includes(o));
      rest.push({ el: bg.el, x: bg.x, y: bg.y, w: bg.w, h: bg.h, card: true, kids: inner, dir: null });
    }
    return rest;
  }
  // 無文字、也不是卡片的裝飾方塊（細線、色塊）在重排時不顯示
  function gaps(boxes, axis) {
    const iv = boxes.map(b => axis === 'y' ? [b.y + 2, b.y + b.h - 2] : [b.x + 2, b.x + b.w - 2]).sort((a, b) => a[0] - b[0]);
    const out = []; let end = iv[0][1];
    for (let i = 1; i < iv.length; i++) {
      if (iv[i][0] > end) out.push({ at: (end + iv[i][0]) / 2, size: iv[i][0] - end });
      end = Math.max(end, iv[i][1]);
    }
    return out;
  }
  function cut(boxes) {
    if (boxes.length <= 1) return boxes[0];
    const gy = gaps(boxes, 'y'), gx = gaps(boxes, 'x');
    const by = gy.reduce((m, g) => g.size > (m ? m.size : -1) ? g : m, null);
    const bx = gx.reduce((m, g) => g.size > (m ? m.size : -1) ? g : m, null);
    if (!by && !bx) {   // 互相重疊、切不開：依上→下、左→右排
      return { kids: boxes.slice().sort((a, b) => a.y - b.y || a.x - b.x), dir: 'col', x: 0, y: 0, w: Math.max(...boxes.map(b => b.w)), h: 0 };
    }
    const useX = bx && (!by || bx.size > by.size);
    const g = useX ? bx : by, key = useX ? 'x' : 'y', len = useX ? 'w' : 'h';
    // 依該軸所有空隙切成多段（同一層的空隙一次切完，避免巢狀過深）
    const cuts = (useX ? gx : gy).map(c => c.at).sort((a, b) => a - b);
    const parts = Array.from({ length: cuts.length + 1 }, () => []);
    for (const b of boxes) { const mid = b[key] + b[len] / 2; let k = 0; while (k < cuts.length && mid > cuts[k]) k++; parts[k].push(b); }
    const kids = parts.filter(p => p.length).map(cut);
    const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
    return { kids, dir: useX ? 'row' : 'col', x: x0, y: y0,
      w: Math.max(...boxes.map(b => b.x + b.w)) - x0, h: Math.max(...boxes.map(b => b.y + b.h)) - y0, g };
  }

  function styleLeaf(b) {
    const el = b.el;
    if (!el.dataset.rstyle) el.dataset.rstyle = el.getAttribute('style') || '';
    const st = el.style;
    st.position = 'static'; st.left = st.top = st.right = st.bottom = 'auto';
    const small = b.w <= 170 && b.h <= 170;
    if (small) { st.flex = '0 0 auto'; st.width = b.w + 'px'; st.minHeight = Math.min(b.h, 90) + 'px'; st.height = 'auto'; }
    else { st.width = 'auto'; st.height = 'auto'; st.minHeight = '0'; st.flex = '1 1 0'; st.minWidth = '0'; }
    // 網站／文獻截圖框：保留原本的裁切範圍（框改成等比例，圖片位移改百分比）
    if (el.classList.contains('k-shot-frame') && b.h) {
      st.width = '100%'; st.aspectRatio = `${b.w} / ${b.h}`; st.position = 'relative';
      const img = el.querySelector('img');
      if (img) { if (!img.dataset.rstyle) img.dataset.rstyle = img.getAttribute('style') || '';
        const t = num(img.style.top); if (t != null && img.style.top.endsWith('px')) img.style.top = (t / b.h * 100) + '%'; }
    }
  }
  function build(node, port) {
    if (!node.kids) { styleLeaf(node); return node.el; }
    let wrap;
    if (node.card) {
      wrap = node.el; styleLeaf(node);
      wrap.style.width = 'auto'; wrap.style.flex = '1 1 0';
      wrap.style.display = 'flex'; wrap.style.flexDirection = 'column'; wrap.style.gap = '12px';
      wrap.style.padding = '18px 20px'; wrap.style.alignItems = 'stretch'; wrap.style.justifyContent = 'flex-start';
      const inner = cut(cards(node.kids));
      const sub = build(inner.kids ? inner : { kids: [inner], dir: 'col' }, port);
      wrap.appendChild(sub);
      return wrap;
    }
    wrap = document.createElement('div');
    wrap.className = 'k-rf';
    let dir = node.dir;
    if (dir === 'row' && port && node.w > 1000 && !node.kids.some(k => k.w <= 170)) dir = 'col';   // 窄標籤欄（A／B／C、編號）留在文字旁
    wrap.style.cssText = `display:flex;flex-direction:${dir === 'row' ? 'row' : 'column'};gap:${dir === 'row' ? 16 : 14}px;align-items:${dir === 'row' ? 'center' : 'stretch'};min-width:0`;
    for (const k of node.kids) {
      const c = build(k, port);
      if (dir === 'row' && !(k.w <= 170 && k.h <= 170)) { c.style.flex = `${Math.max(1, Math.round(k.w))} 1 0`; c.style.minWidth = '0'; }
      if (dir === 'col' && c.style.flex && c.style.flex.startsWith('1 1')) c.style.flex = '0 0 auto';
      wrap.appendChild(c);
    }
    return wrap;
  }

  function restore() {
    saved.forEach((order, sl) => {
      order.forEach(el => sl.appendChild(el));
      sl.querySelectorAll('.k-rf').forEach(w => w.remove());
      sl.querySelectorAll('[data-rstyle]').forEach(el => { el.setAttribute('style', el.dataset.rstyle); delete el.dataset.rstyle; });
    });
    saved.clear();
  }
  function apply(port) {
    slides.forEach(sl => {
      const abs = [...sl.children].filter(c => c.classList.contains('k-abs'));
      if (!abs.length) return;
      saved.set(sl, [...sl.children]);
      const vis = abs.filter(el => hasText(el) || abs.some(o => o !== el && inside(boxOf(o), boxOf(el))));
      abs.filter(el => !vis.includes(el)).forEach(el => { el.dataset.rstyle = el.getAttribute('style') || ''; el.style.display = 'none'; });
      if (!vis.length) return;
      const root = cut(cards(vis.map(boxOf)));
      const node = build(root.kids ? root : { kids: [root], dir: 'col', w: root.w }, port);
      node.classList.add('k-rf-root');
      const anchor = sl.querySelector(':scope > .k-cite') || sl.querySelector(':scope > template');
      sl.insertBefore(node, anchor);
    });
  }
  function sync() {
    const m = B.classList.contains('k-reflow') ? (B.classList.contains('k-port') ? 'port' : 'land') : '';
    if (m === mode) return;
    restore(); mode = m;
    if (m) apply(m === 'port');
    window.dispatchEvent(new Event('resize'));   // 讓 deck.js 依新版面重算字級下限與控制列
  }
  new MutationObserver(sync).observe(B, { attributes: true, attributeFilter: ['class'] });
  sync();
})();
/* <<< reflow_abs.js */

/* >>> CLICKER 簡報筆支援 v1（2026-12-25）
   獨立區塊：在所有按鍵處理之前攔截，統一轉成 ← →，不依賴 deck.js 版本。
   舊簡報用 scripts/add_clicker.py 補上同一段；只改這裡，不要改舊簡報裡的複本。
   - 下一步 PageDown ↓；上一步 PageUp ↑（← → 空白 Enter 照舊）
   - 開場選單：按下一步或 F5 直接進主講（原本選單上所有按鍵都無效）
   - F5／Shift+F5＝進入全螢幕，不重新整理（簡報筆「播放」鍵送 F5，重新整理會跳回選單）；要重新整理用 Ctrl+R
   - 黑屏 B 或 .（中文輸入法開著也有效）；黑屏、總覽、放大圖開著時，按翻頁先關掉它，不換頁
   - 手機重排模式保留 ↑↓ 捲動；輸入欄位內不攔 ↑↓ ========================================== */
(() => {
  const NEXT = ['PageDown', 'ArrowDown'], PREV = ['PageUp', 'ArrowUp'];
  const NAV = [...NEXT, ...PREV, 'ArrowRight', 'ArrowLeft', ' ', 'Enter'];
  const $ = s => document.querySelector(s);
  const isOn = s => { const e = $(s); return e && e.classList.contains('on') ? e : null; };
  const fullscreen = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.()?.catch?.(() => {}); };
  let sending = false;
  function send(key, code) {
    sending = true;
    try { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true })); }
    finally { sending = false; }
  }
  addEventListener('keydown', e => {
    if (sending || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key, t = e.target instanceof Element ? e.target : document.body;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    const field = t.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
    const menu = $('#k-start'), start = $('#kgo-present');
    const inMenu = menu && start && !menu.classList.contains('off');

    if (k === 'F5') { stop(); if (inMenu) start.click(); fullscreen(); return; }
    if (inMenu) {
      if (k === 'PageDown' || (!field && (k === 'ArrowDown' || k === 'ArrowRight'))) { stop(); start.click(); }
      return;
    }
    // 中文輸入法會把字母與句點變成 Process 或全形標點，改看實體按鍵
    if (!field && ((e.code === 'Period' && k !== '.' && !e.shiftKey) || (e.code === 'KeyB' && k === 'Process'))) { stop(); send('.', 'Period'); return; }
    if (!NAV.includes(k)) return;
    const arrowUD = k === 'ArrowDown' || k === 'ArrowUp';
    if (field && !k.startsWith('Page')) return;
    if (arrowUD && document.body.classList.contains('k-reflow')) return;

    const black = isOn('#k-black'), ov = isOn('#k-overview'), zoom = $('#k-zoom');
    if (black || zoom || (ov && !t.closest('#k-overview'))) {
      stop();
      if (black) black.classList.remove('on'); else if (zoom) zoom.remove(); else ov.classList.remove('on');
      return;
    }
    if (NEXT.includes(k)) { stop(); send('ArrowRight', 'ArrowRight'); }
    else if (PREV.includes(k)) { stop(); send('ArrowLeft', 'ArrowLeft'); }
  }, true);
})();
/* <<< CLICKER */
