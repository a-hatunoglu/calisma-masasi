// Ortopedik Rehabilitasyon Uygulama Sınavı (OSCE) — Ferah, Sıfırdan Öğreten Stüdyo Motoru
(function () {
  'use strict';

  const STORAGE_KEY = 'ogrenme:ortopedik:uygulama:v1';
  const WEIGHTS = { c1: 20, c2: 25, c3: 35, c4: 20 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function fmtPts(n) {
    if (n == null || isNaN(n)) return '—';
    const r = Math.round(n * 100) / 100;
    return String(r).replace('.', ',');
  }

  function calcTotal(lv) {
    if (!lv) return null;
    if (['c1', 'c2', 'c3', 'c4'].some(k => lv[k] == null)) return null;
    return Math.round(((WEIGHTS.c1 * lv.c1 + WEIGHTS.c2 * lv.c2 + WEIGHTS.c3 * lv.c3 + WEIGHTS.c4 * lv.c4) / 4) * 100) / 100;
  }

  function scoreTone(total) {
    if (total == null) return 'none';
    if (total >= 85) return 'ok';
    if (total >= 65) return 'mid';
    return 'bad';
  }

  function levelTone(lvl) {
    if (lvl == null) return 'none';
    if (lvl >= 3.5) return 'ok';
    if (lvl >= 2.5) return 'mid';
    return 'bad';
  }

  function fmtClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function fmtTimeShort(ts) {
    try { return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return ''; }
  }

  function loadState() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) {}
    s = s || {};
    s.alphaDone = !!s.alphaDone;
    s.scores = s.scores || {};
    s.studied = s.studied || {};
    s.scheduleDone = s.scheduleDone || {};
    s.testMastered = s.testMastered || {};
    s.simHistory = Array.isArray(s.simHistory) ? s.simHistory : [];
    s.prefs = Object.assign({ studyMode: 'learn' }, s.prefs || {});
    return s;
  }

  function saveState(st) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(st)); } catch (e) {}
  }

  let activeTimer = null;
  function clearActiveTimer() {
    if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
  }
  window.addEventListener('hashchange', clearActiveTimer);

  function renderStudio(root, opts) {
    const DATA = window.ORTO_UYGULAMA;
    if (!DATA || !Array.isArray(DATA.cases) || !DATA.cases.length) {
      root.innerHTML = `<div class="osce-card"><p>Uygulama sınavı verisi yüklenemedi.</p></div>`;
      return;
    }

    const ST = loadState();
    const CASES = DATA.cases;
    const CASE_MAP = Object.fromEntries(CASES.map(c => [c.id, c]));
    const TESTS = DATA.specialTests || [];
    const CONFUSIONS = DATA.confusions || [];
    const RUBRIC = DATA.rubric;
    const ALPHA = DATA.alphabetCards || [];

    // Başlangıç sekmesi: sıfırdan başlayanlar önce 0. Temel Mantık'ı görür
    const validTabs = ['temel', 'olgular', 'testler', 'simulator', 'radar'];
    let activeTab = (opts && opts.tab && validTabs.includes(opts.tab))
      ? opts.tab
      : (ST.alphaDone ? 'olgular' : 'temel');
    if (opts && opts.tab === 'rota') activeTab = 'radar';

    // Adım 0 durumu
    let alphaIdx = 0;

    // Adım 1 (Olgular) durumu: activeCaseId === null -> Galeri görünümü; dolu -> Tek Olgu Adım-Adım görünümü
    let activeCaseId = (opts && opts.itemId && CASE_MAP[opts.itemId]) ? opts.itemId : null;
    if (activeCaseId) activeTab = 'olgular';
    let caseStep = 0; // 0..4 (1. Hastalık, 2. Muayene, 3. Tedavi & Tutuş, 4. Ev Prog, 5. Puanla)
    let galleryRegion = 'all';
    let provaRevealed = {}; // { [caseId:step]: true }

    // Adım 2 (Özel Testler) durumu
    let testSub = 'drill'; // 'drill' | 'list' | 'confusions'
    let testRegion = 'all';
    let testQueue = [];
    let testFlipped = false;
    let confRegion = 'all';

    // Adım 3 (Simülatör) durumu
    let sim = {
      phase: 'setup', // 'setup' | 'running' | 'grading'
      pool: 't1',
      modeSec: 480,
      prepSec: 60,
      caseObj: null,
      remainingSec: 480,
      elapsedSec: 0,
      paused: false,
      usedHint: false,
      askedEk: null,
      draftLevels: { c1: null, c2: null, c3: null, c4: null },
      draftNote: ''
    };

    function getStats() {
      const graded = CASES.filter(c => ST.scores[c.id] && ST.scores[c.id].total != null);
      const ready = graded.filter(c => ST.scores[c.id].total >= 85).length;
      const studied = CASES.filter(c => ST.studied[c.id] || (ST.scores[c.id] && ST.scores[c.id].total != null)).length;
      const avg = graded.length
        ? Math.round((graded.reduce((a, c) => a + ST.scores[c.id].total, 0) / graded.length) * 10) / 10
        : null;
      return { gradedCount: graded.length, ready, studied, avg };
    }

    function openCase(id, stepIdx) {
      if (!CASE_MAP[id]) return;
      clearActiveTimer();
      activeTab = 'olgular';
      activeCaseId = id;
      caseStep = stepIdx != null ? stepIdx : 0;
      ST.studied[id] = true;
      saveState(ST);
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function startSim(specificId) {
      clearActiveTimer();
      activeTab = 'simulator';
      let picked = specificId ? CASE_MAP[specificId] : null;
      if (!picked) {
        let list = CASES;
        if (sim.pool === 't1') list = CASES.filter(c => c.tier === 1);
        else if (sim.pool === 'weak') {
          const w = CASES.filter(c => !ST.scores[c.id] || ST.scores[c.id].total < 85);
          list = w.length ? w : CASES;
        }
        picked = list[Math.floor(Math.random() * list.length)];
      }
      sim.caseObj = picked;
      sim.phase = 'running';
      sim.remainingSec = sim.modeSec;
      sim.elapsedSec = 0;
      sim.paused = false;
      sim.usedHint = false;
      sim.askedEk = null;
      sim.draftLevels = { c1: null, c2: null, c3: null, c4: null };
      sim.draftNote = (ST.scores[picked.id] && ST.scores[picked.id].note) || '';

      if (sim.modeSec > 0) {
        activeTimer = setInterval(() => {
          if (sim.paused || sim.phase !== 'running') return;
          sim.elapsedSec++;
          sim.remainingSec = Math.max(0, sim.modeSec - sim.elapsedSec);
          updateClockDom();
          if (sim.remainingSec <= 0) clearActiveTimer();
        }, 1000);
      }
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function getSimPacingIndex() {
      if (sim.modeSec <= 0) return 1;
      if (sim.prepSec > 0 && sim.elapsedSec < sim.prepSec) return 0;
      const dur = Math.max(60, sim.modeSec - sim.prepSec);
      const r = (sim.elapsedSec - sim.prepSec) / dur;
      if (r < 0.16) return 1;
      if (r < 0.40) return 2;
      if (r < 0.80) return 3;
      return 4;
    }

    function updateClockDom() {
      const el = root.querySelector('#sim-clock-val');
      if (el) {
        el.textContent = sim.modeSec > 0 ? fmtClock(sim.remainingSec) : fmtClock(sim.elapsedSec);
        el.classList.toggle('urgent', sim.modeSec > 0 && sim.remainingSec <= 60);
      }
      const pIdx = getSimPacingIndex();
      root.querySelectorAll('.phase-step').forEach((node, i) => {
        node.classList.toggle('active', pIdx === i + 1);
        node.classList.toggle('done', pIdx > i + 1);
      });
    }

    function render() {
      const st = getStats();
      root.innerHTML = `
        <div class="osce-shell">
          <header class="osce-topbar">
            <div>
              <span class="osce-eyebrow">Ortopedik Rehabilitasyon · Uygulama Sınavı</span>
              <h1>Sıfırdan OSCE Hazırlık Stüdyosu</h1>
              <p class="sub">Resmi 20–25–35–20 değerlendirme formuna göre adım adım öğren, elinle prova et ve kendini puanla.</p>
            </div>
            <div class="osce-meta-line">
              <span>İncelenen <strong>${st.studied}/${CASES.length}</strong></span>
              <span>·</span>
              <span>Hazır (≥85) <strong>${st.ready}/${CASES.length}</strong></span>
              ${st.avg != null ? `<span>·</span><span>Ortalama <strong>${fmtPts(st.avg)}</strong></span>` : ''}
            </div>
          </header>

          <nav class="osce-nav" aria-label="Uygulama hazırlık adımları">
            <button class="osce-nav-btn${activeTab === 'temel' ? ' active' : ''}" data-nav="temel">
              0. Temel Mantık${ST.alphaDone ? ' ✓' : ''}
            </button>
            <button class="osce-nav-btn${activeTab === 'olgular' ? ' active' : ''}" data-nav="olgular">
              1. Olgular (${CASES.length})
            </button>
            <button class="osce-nav-btn${activeTab === 'testler' ? ' active' : ''}" data-nav="testler">
              2. Özel Testler (${TESTS.length})
            </button>
            <button class="osce-nav-btn${activeTab === 'simulator' ? ' active' : ''}" data-nav="simulator">
              3. Sınav Provası
            </button>
            <button class="osce-nav-btn quiet-right${activeTab === 'radar' ? ' active' : ''}" data-nav="radar">
              Plan &amp; Radar
            </button>
          </nav>

          <div id="osce-stage"></div>
        </div>
      `;

      root.querySelectorAll('[data-nav]').forEach(btn => {
        btn.addEventListener('click', () => {
          const next = btn.dataset.nav;
          if (activeTab === 'simulator' && next !== 'simulator') clearActiveTimer();
          if (next === 'olgular' && activeTab === 'olgular') activeCaseId = null;
          activeTab = next;
          render();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      });

      const stage = root.querySelector('#osce-stage');
      if (activeTab === 'temel') renderTemel(stage);
      else if (activeTab === 'olgular') renderOlgular(stage);
      else if (activeTab === 'testler') renderTestler(stage);
      else if (activeTab === 'simulator') renderSimulator(stage);
      else if (activeTab === 'radar') renderRadar(stage);
    }

    /* ================================================================
       ADIM 0: TEMEL MANTIK (Sıfırdan Başlayanlar İçin 5 Sakin Kart)
       ================================================================ */
    function renderTemel(stage) {
      if (!ALPHA.length) {
        stage.innerHTML = `<div class="osce-card"><p>Temel rehber bulunamadı.</p></div>`;
        return;
      }
      if (alphaIdx < 0) alphaIdx = 0;
      if (alphaIdx >= ALPHA.length) alphaIdx = ALPHA.length - 1;
      const card = ALPHA[alphaIdx];
      const isLast = alphaIdx === ALPHA.length - 1;

      stage.innerHTML = `
        <div class="osce-narrow">
          <div class="osce-card">
            <div class="alpha-progress" role="tablist" aria-label="Temel mantık adımları">
              ${ALPHA.map((a, i) => `
                <button class="alpha-dot${i === alphaIdx ? ' active' : i < alphaIdx ? ' done' : ''}" data-ai="${i}" aria-label="${esc(a.title)}"></button>
              `).join('')}
            </div>

            <span class="osce-eyebrow">${esc(card.stepLabel)}</span>
            <h2 style="font-size:clamp(22px,3.2vw,30px);margin-top:8px">${esc(card.title)}</h2>
            <p class="alpha-lead">${esc(card.lead)}</p>

            ${card.glossaryGrid ? `
              <div class="glossary-grid">
                ${card.glossaryGrid.map(g => `
                  <div class="glossary-row">
                    <strong>${esc(g.term)}</strong>
                    <span>${esc(g.plain)}</span>
                  </div>
                `).join('')}
              </div>
            ` : ''}

            ${(card.sections || []).map(sec => `
              <div class="alpha-sec">
                <h3>${esc(sec.heading)}</h3>
                ${sec.body ? `<p>${esc(sec.body)}</p>` : ''}
                ${sec.list ? `<ul>${sec.list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
              </div>
            `).join('')}

            <div class="step-pager">
              ${alphaIdx > 0
                ? `<button class="btn quiet" id="alpha-prev">← Önceki</button>`
                : `<a class="btn quiet" href="#/">← Ders ana sayfası</a>`}
              ${!isLast
                ? `<button class="btn" id="alpha-next">Sonraki adım →</button>`
                : `<button class="btn" id="alpha-finish">Tamamladım, 1. Olgulara Geç →</button>`}
            </div>
          </div>
        </div>
      `;

      stage.querySelectorAll('[data-ai]').forEach(b => b.addEventListener('click', () => { alphaIdx = +b.dataset.ai; render(); }));
      const pBtn = stage.querySelector('#alpha-prev');
      const nBtn = stage.querySelector('#alpha-next');
      const fBtn = stage.querySelector('#alpha-finish');
      if (pBtn) pBtn.addEventListener('click', () => { alphaIdx--; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
      if (nBtn) nBtn.addEventListener('click', () => { alphaIdx++; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
      if (fBtn) fBtn.addEventListener('click', () => {
        ST.alphaDone = true;
        saveState(ST);
        activeTab = 'olgular';
        activeCaseId = null;
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    /* ================================================================
       ADIM 1: OLGULAR (Ferah Galeri -> Tek Adımlı Odaklı Okuma)
       ================================================================ */
    function renderOlgular(stage) {
      if (!activeCaseId) {
        renderCaseGallery(stage);
      } else {
        renderSingleCase(stage, CASE_MAP[activeCaseId]);
      }
    }

    function renderCaseGallery(stage) {
      const regions = ['all', ...Array.from(new Set(CASES.map(c => c.region)))];
      const visible = CASES.filter(c => galleryRegion === 'all' || c.region === galleryRegion);
      const t1 = visible.filter(c => c.tier === 1);
      const t2 = visible.filter(c => c.tier === 2);

      const renderTile = (c) => {
        const sc = ST.scores[c.id];
        const tot = sc ? sc.total : null;
        const statusPill = tot != null
          ? `<span class="osce-pill ${scoreTone(tot)}">${fmtPts(tot)} / 100</span>`
          : ST.studied[c.id]
            ? `<span class="osce-pill acc">İncelendi</span>`
            : `<span class="osce-pill">Başlanmadı</span>`;
        return `
          <button class="case-tile" data-open="${c.id}">
            <div class="case-tile-top">
              <span class="small muted" style="font-weight:650">#${c.num} · ${esc(c.region)}</span>
              ${statusPill}
            </div>
            <h3>${esc(c.shortTitle || c.title)}</h3>
            <p>${esc(c.oneLiner || (c.vignette || '').slice(0, 110))}</p>
          </button>
        `;
      };

      stage.innerHTML = `
        <div class="filter-row">
          ${regions.map(rg => `<button class="chip${galleryRegion === rg ? ' active' : ''}" data-rg="${esc(rg)}">${rg === 'all' ? 'Tüm Bölgeler' : esc(rg)}</button>`).join('')}
        </div>

        ${t1.length ? `
          <div class="gallery-head">
            <h2>Önce bunları bitir — 10 Temel Olgu</h2>
            <span class="small muted">Sınavda çıkma olasılığı en yüksek çekirdek olgular</span>
          </div>
          <div class="case-grid">${t1.map(renderTile).join('')}</div>
        ` : ''}

        ${t2.length ? `
          <div class="gallery-head">
            <h2>Ardından bunları ekle — 8 Kırık ve Özel Olgu</h2>
            <span class="small muted">Üst/alt ekstremite kırıkları, servikal/bel ve tamamlayıcı olgular</span>
          </div>
          <div class="case-grid">${t2.map(renderTile).join('')}</div>
        ` : ''}
      `;

      stage.querySelectorAll('[data-rg]').forEach(b => b.addEventListener('click', () => { galleryRegion = b.dataset.rg; render(); }));
      stage.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openCase(b.dataset.open, 0)));
    }

    function renderSingleCase(stage, c) {
      const mode = ST.prefs.studyMode || 'learn'; // 'learn' | 'prova'
      const curIdx = CASES.findIndex(x => x.id === c.id);
      const nextCase = curIdx < CASES.length - 1 ? CASES[curIdx + 1] : null;
      const savedScore = ST.scores[c.id] || { c1: null, c2: null, c3: null, c4: null, total: null, note: '' };

      const STEPS = [
        { k: 'c1', short: '1. Hastalık', weight: '20 puan', prompt: 'Bu hastalık nedir, neden oluşur, klinik belirtileri ve evreleri nelerdir? Önce kendi cümlelerinle anlat.' },
        { k: 'c2', short: '2. Muayene', weight: '25 puan', prompt: 'Hastaya ne sorarsın, hangi ölçümleri neden seçersin ve hangi 2–3 özel testi nasıl uygularsın?' },
        { k: 'c3', short: '3. Tedavi & Tutuş', weight: '35 puan', prompt: 'Hedeflerin, fazlara göre tedavin, yasak hareketlerin ve yatak başı tutuşun nedir? Elinle pozisyon göster.' },
        { k: 'c4', short: '4. Ev Programı', weight: '20 puan', prompt: 'Hastaya sade dille ne anlatırsın, eve kaç set/tekrar egzersiz ve hangi günlük yaşam uyarlamasını verirsin?' },
        { k: 'c5', short: '5. Puanla', weight: '0–4 Form', prompt: '' }
      ];

      const stepMeta = STEPS[caseStep] || STEPS[0];
      const revKey = `${c.id}:${caseStep}`;
      const isHidden = mode === 'prova' && caseStep < 4 && !provaRevealed[revKey];

      let stepBody = '';
      if (caseStep === 4) {
        stepBody = renderRubricGrader(c, savedScore, false, nextCase);
      } else if (isHidden) {
        stepBody = `
          <div class="prova-curtain">
            <span class="osce-eyebrow">${esc(stepMeta.short)} · ${esc(stepMeta.weight)}</span>
            <p style="margin-top:12px">${esc(stepMeta.prompt)}</p>
            <button class="btn" id="btn-reveal-step">Sesli anlattım / gösterdim — Cevabı aç</button>
          </div>
        `;
      } else if (caseStep === 0) {
        stepBody = renderStep1(c);
      } else if (caseStep === 1) {
        stepBody = renderStep2(c);
      } else if (caseStep === 2) {
        stepBody = renderStep3(c);
      } else if (caseStep === 3) {
        stepBody = renderStep4(c);
      }

      stage.innerHTML = `
        <div class="osce-narrow">
          <div class="case-header-bar">
            <button class="btn quiet" id="btn-back-gallery" style="min-height:38px;padding:6px 14px;font-size:14px">← Tüm Olgular</button>
            <div class="mode-switch" role="group" aria-label="Çalışma modu">
              <button class="${mode === 'learn' ? 'active' : ''}" data-mode="learn">Öğrenme Modu</button>
              <button class="${mode === 'prova' ? 'active' : ''}" data-mode="prova">Prova Modu (Gizli)</button>
            </div>
          </div>

          <div class="osce-card">
            <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
              <span class="osce-eyebrow">Olgu ${c.num} / ${CASES.length} · ${esc(c.region)} · Tier ${c.tier}</span>
              ${savedScore.total != null ? `<span class="osce-pill ${scoreTone(savedScore.total)}">Son Puan: ${fmtPts(savedScore.total)} / 100</span>` : ''}
            </div>
            <h2 style="font-size:clamp(22px,3.2vw,30px);margin:4px 0 0">${esc(c.title)}</h2>

            <div class="vignette-quote">
              <small>Sınavda Karşına Çıkacak Olgu</small>
              ${esc(c.vignette)}
            </div>

            <div class="case-stepper" role="tablist">
              ${STEPS.map((s, idx) => `
                <button class="case-step-btn${idx === caseStep ? ' active' : ''}" data-step="${idx}" role="tab" aria-selected="${idx === caseStep}">
                  <small>${esc(s.weight)}</small>
                  <strong>${esc(s.short)}</strong>
                </button>
              `).join('')}
            </div>

            <div id="case-step-body">${stepBody}</div>

            <div class="step-pager">
              ${caseStep > 0
                ? `<button class="btn quiet" id="btn-step-prev">← ${esc(STEPS[caseStep - 1].short)}</button>`
                : `<button class="btn quiet" id="btn-back-gallery-2">← Olgu listesi</button>`}
              <div class="row">
                <button class="btn ghost" id="btn-sim-this" style="min-height:42px">Bu olguyla 8 dk prova</button>
                ${caseStep < 4
                  ? `<button class="btn" id="btn-step-next">Sonraki: ${esc(STEPS[caseStep + 1].short)} →</button>`
                  : (nextCase ? `<button class="btn" id="btn-next-case">Sonraki Olgu (#${nextCase.num}) →</button>` : '')}
              </div>
            </div>
          </div>
        </div>
      `;

      const backFn = () => { activeCaseId = null; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
      stage.querySelector('#btn-back-gallery').addEventListener('click', backFn);
      const back2 = stage.querySelector('#btn-back-gallery-2');
      if (back2) back2.addEventListener('click', backFn);

      stage.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
        ST.prefs.studyMode = b.dataset.mode;
        if (b.dataset.mode === 'prova') provaRevealed = {};
        saveState(ST);
        render();
      }));

      stage.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => {
        caseStep = +b.dataset.step;
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }));

      const revBtn = stage.querySelector('#btn-reveal-step');
      if (revBtn) revBtn.addEventListener('click', () => { provaRevealed[revKey] = true; render(); });

      const prevBtn = stage.querySelector('#btn-step-prev');
      if (prevBtn) prevBtn.addEventListener('click', () => { caseStep--; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

      const nextBtn = stage.querySelector('#btn-step-next');
      if (nextBtn) nextBtn.addEventListener('click', () => { caseStep++; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

      const ncBtn = stage.querySelector('#btn-next-case');
      if (ncBtn && nextCase) ncBtn.addEventListener('click', () => openCase(nextCase.id, 0));

      stage.querySelector('#btn-sim-this').addEventListener('click', () => startSim(c.id));

      if (caseStep === 4) {
        bindRubricGrader(stage, c, savedScore, false);
      }
    }

    function renderStep1(c) {
      const c1 = c.c1;
      return `
        ${c.plainIntro ? `
          <div class="plain-intro-box">
            <div class="pi-label">Sıfırdan Anla — 20 Saniyede Mantığı</div>
            <p>${esc(c.plainIntro)}</p>
            ${(c.threeKeys && c.threeKeys.length) ? `
              <div class="three-keys">${c.threeKeys.map(k => `<span>${esc(k)}</span>`).join('')}</div>
            ` : ''}
          </div>
        ` : ''}

        <div class="prose-block">
          <h3>Resmi Tanım</h3>
          <p>${esc(c1.tanim)}</p>

          <h3>Etiyoloji ve Risk Faktörleri</h3>
          <ul>${(c1.etiyolojiRisk || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

          <h3>Karakteristik Semptom ve Bulgular</h3>
          <ul>${(c1.klinikBulgular || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

          <h3>Klinik Seyir, Evreler ve Sınıflandırma</h3>
          <ul>${(c1.evrelerSeyir || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
      `;
    }

    function renderStep2(c) {
      const c2 = c.c2;
      return `
        <div class="prose-block">
          <h3>Anamnez ve Kırmızı Bayraklar (Hastaya Önce Ne Sorarsın?)</h3>
          <ul>${(c2.anamnezRedFlags || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

          <h3>Hangi Değerlendirmeleri Neden Seçersin?</h3>
          <ul>
            ${(c2.degerlendirmeSecimi || []).map(d => `<li><strong>${esc(d.yontem)}:</strong> ${esc(d.gerekce)}</li>`).join('')}
          </ul>

          <h3>Elinle Uygulayacağın Özel Ortopedik Testler</h3>
          <div>
            ${(c2.ozelTestler || []).map(t => `
              <div class="clean-test-item">
                <h4>${esc(t.ad)}</h4>
                <div class="clean-kv">
                  <div><b>Hasta nasıl durur:</b> ${esc(t.pozisyon)}</div>
                  <div><b>Elinle ne yaparsın:</b> ${esc(t.tutus)}</div>
                  <div><b>Pozitif bulgu ve yorumu:</b> ${esc(t.pozitifYorum)}</div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    function renderStep3(c) {
      const c3 = c.c3;
      return `
        <div class="prose-block">
          <h3>Rehabilitasyon Hedefleri</h3>
          <p><strong>Kısa dönem:</strong> ${((c3.hedefler && c3.hedefler.kisa) || []).map(esc).join(' · ')}</p>
          <p><strong>Uzun dönem:</strong> ${((c3.hedefler && c3.hedefler.uzun) || []).map(esc).join(' · ')}</p>

          <h3>Fazlara Göre Tedavi Planı</h3>
          ${(c3.fazlar || []).map(f => `
            <p style="margin-bottom:6px"><strong>${esc(f.faz)}</strong></p>
            <ul>${(f.uygulamalar || []).map(u => `<li>${esc(u)}</li>`).join('')}</ul>
          `).join('')}

          ${(c3.kontrendikasyonlar && c3.kontrendikasyonlar.length) ? `
            <div class="warning-strip">
              <h4>Kesin Kontrendikasyonlar ve Güvenlik Sınırları</h4>
              <ul>${c3.kontrendikasyonlar.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
          ` : ''}

          <h3>Yatak Başı Uygulama Rehberi (Sınavda Birebir Göster)</h3>
          ${(c3.yatakBasi || []).map((yb, i) => `
            <div class="bedside-guide">
              <h4>Teknik ${i + 1}: ${esc(yb.teknikAdi)}</h4>
              <ol class="bedside-list">
                <li><span class="bedside-num">1</span><div><strong>Hasta Pozisyonu</strong><span>${esc(yb.hastaPozisyonu)}</span></div></li>
                <li><span class="bedside-num">2</span><div><strong>Terapist Duruşu ve Ergonomi</strong><span>${esc(yb.terapistPozisyonu)}</span></div></li>
                <li><span class="bedside-num">3</span><div><strong>Stabilize Eden El (Sabit El)</strong><span>${esc(yb.stabilizasyonEli)}</span></div></li>
                <li><span class="bedside-num">4</span><div><strong>Hareket / Uygulama Eli</strong><span>${esc(yb.hareketEli)}</span></div></li>
                <li><span class="bedside-num">5</span><div><strong>Hareket Yönlendirmesi ve Güvenlik</strong><span>${esc(yb.yonlendirmeGuvenlik)}</span></div></li>
              </ol>
            </div>
          `).join('')}

          ${c3.kardesVaryant ? `
            <div class="variant-note">
              <h4>Karşılaştırmalı Ek Bilgi: ${esc(c3.kardesVaryant.baslik)}</h4>
              <ul>${(c3.kardesVaryant.icerik || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderStep4(c) {
      const c4 = c.c4;
      return `
        <div class="prose-block">
          <div class="plain-intro-box" style="margin-bottom:28px">
            <div class="pi-label">Hastaya Sade Dille Böyle Anlat</div>
            <p><em>"${esc(c4.hastaDili)}"</em></p>
          </div>

          <h3>Dozlanmış Ev Egzersiz Programı</h3>
          <div>
            ${(c4.evEgzersizleri || []).map(e => `
              <div class="dose-row">
                <div class="dn">${esc(e.ad)}</div>
                <span class="dd">${esc(e.doz)}</span>
                ${e.not ? `<p>${esc(e.not)}</p>` : ''}
              </div>
            `).join('')}
          </div>

          <h3>Günlük Yaşam (GYA) ve Ergonomi Önerileri</h3>
          <ul>${(c4.gyaUyarlama || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

          <h3>Semptom Yönetimi ve Tekrarı Önleme</h3>
          <ul>${(c4.semptomNuks || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

          <h3>Hocanın Sorabileceği Ek Sorular</h3>
          <p class="small muted">Önce kendi cevabını düşün, sonra üstüne tıklayıp kontrol et.</p>
          ${(c.ekSorular || []).map((ek, idx) => `
            <details class="ek-item">
              <summary><span>${idx + 1}. ${esc(ek.soru)}</span></summary>
              <div class="ek-ans">${esc(ek.cevap)}</div>
            </details>
          `).join('')}
        </div>
      `;
    }

    /* ---------------- Resmi 0–4 Rubrik Puanlayıcı ---------------- */
    function renderRubricGrader(caseObj, currentVal, isSim) {
      const lv = {
        c1: currentVal.c1 != null ? currentVal.c1 : null,
        c2: currentVal.c2 != null ? currentVal.c2 : null,
        c3: currentVal.c3 != null ? currentVal.c3 : null,
        c4: currentVal.c4 != null ? currentVal.c4 : null
      };
      const tot = calcTotal(lv);

      return `
        <div id="rubric-grader-box">
          <h3 style="margin-bottom:6px">Resmi Değerlendirme Formu (HSBFFR89)</h3>
          <p class="small muted" style="margin:0 0 18px">Her kriter için 0–4 arası dürüst puan ver. Toplam 85 ve üzeri olan olgular "Hazır" sayılır.</p>

          ${RUBRIC.criteria.map(cr => {
            const sel = lv[cr.key];
            const pts = sel != null ? (cr.weight * sel / 4) : null;
            const desc = sel != null && cr.levels && cr.levels[sel] ? `Düzey ${sel}: ${cr.levels[sel]}` : 'Düzey seç (0–4)...';
            return `
              <div class="rg-row">
                <div class="rg-head">
                  <strong>${cr.no}. ${esc(cr.name)} (${cr.weight} puan)</strong>
                  <span class="osce-pill ${levelTone(sel) === 'none' ? '' : levelTone(sel)}" id="rg-pts-${cr.key}">
                    ${pts != null ? fmtPts(pts) + ' / ' + cr.weight + ' p' : 'Seçilmedi'}
                  </span>
                </div>
                <div class="rg-btns">
                  ${[0, 1, 2, 3, 4].map(n => `
                    <button type="button" class="rg-btn${sel === n ? ' selected' : ''}" data-key="${cr.key}" data-val="${n}">
                      ${n}<small>${fmtPts(cr.weight * n / 4)}p</small>
                    </button>
                  `).join('')}
                </div>
                <div class="rg-desc" id="rg-desc-${cr.key}">${esc(desc)}</div>
              </div>
            `;
          }).join('')}

          <div class="field" style="margin-top:18px">
            <label for="rg-note">Kendime kısa not (unuttuğum test, tutuş veya yasak)</label>
            <input type="text" id="rg-note" value="${esc(currentVal.note || '')}" placeholder="Örn: Stabilizasyon elini skapulaya koymayı unutma...">
          </div>

          <div class="rg-total-bar">
            <div>
              <div class="small muted">Toplam Sınav Puanı</div>
              <div class="rg-total-num" id="rg-total-val">${tot != null ? fmtPts(tot) + ' / 100' : '— / 100'}</div>
            </div>
            <button type="button" class="btn" id="rg-save-btn">
              ${isSim ? 'Simülasyonu Kaydet' : 'Puanı Kaydet'}
            </button>
          </div>
        </div>
      `;
    }

    function bindRubricGrader(container, caseObj, initialObj, isSim) {
      const box = container.querySelector('#rubric-grader-box');
      if (!box) return;
      const draft = {
        c1: initialObj.c1 != null ? initialObj.c1 : null,
        c2: initialObj.c2 != null ? initialObj.c2 : null,
        c3: initialObj.c3 != null ? initialObj.c3 : null,
        c4: initialObj.c4 != null ? initialObj.c4 : null,
        note: initialObj.note || ''
      };
      const critByKey = Object.fromEntries(RUBRIC.criteria.map(c => [c.key, c]));

      box.querySelectorAll('.rg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.key;
          const v = +btn.dataset.val;
          draft[k] = v;
          if (isSim) sim.draftLevels[k] = v;
          box.querySelectorAll(`.rg-btn[data-key="${k}"]`).forEach(b => b.classList.toggle('selected', +b.dataset.val === v));
          const cr = critByKey[k];
          const pEl = box.querySelector(`#rg-pts-${k}`);
          if (pEl) pEl.textContent = `${fmtPts(cr.weight * v / 4)} / ${cr.weight} p`;
          const dEl = box.querySelector(`#rg-desc-${k}`);
          if (dEl && cr.levels && cr.levels[v]) dEl.textContent = `Düzey ${v}: ${cr.levels[v]}`;
          const tot = calcTotal(draft);
          const tEl = box.querySelector('#rg-total-val');
          if (tEl) tEl.textContent = tot != null ? `${fmtPts(tot)} / 100` : '— / 100';
        });
      });

      const noteInp = box.querySelector('#rg-note');
      if (noteInp) {
        noteInp.addEventListener('input', () => {
          draft.note = noteInp.value;
          if (isSim) sim.draftNote = noteInp.value;
        });
      }

      box.querySelector('#rg-save-btn').addEventListener('click', () => {
        const tot = calcTotal(draft);
        if (tot == null) { alert('Lütfen 4 kriterin tamamı için 0–4 arası bir puan seç.'); return; }
        ST.scores[caseObj.id] = {
          c1: draft.c1, c2: draft.c2, c3: draft.c3, c4: draft.c4,
          total: tot, note: (draft.note || '').trim(), updatedAt: Date.now()
        };
        if (isSim) {
          ST.simHistory.unshift({
            caseId: caseObj.id,
            caseTitle: caseObj.shortTitle || caseObj.title,
            score: tot,
            levels: { c1: draft.c1, c2: draft.c2, c3: draft.c3, c4: draft.c4 },
            usedHint: sim.usedHint,
            secondsUsed: sim.elapsedSec,
            note: (draft.note || '').trim(),
            at: Date.now()
          });
          ST.simHistory = ST.simHistory.slice(0, 40);
          sim.phase = 'setup';
        }
        saveState(ST);
        render();
      });
    }

    /* ================================================================
       ADIM 2: ÖZEL TESTLER & KARIŞTIRILANLAR
       ================================================================ */
    function buildTestQueue() {
      const list = TESTS.filter(t => testRegion === 'all' || t.region === testRegion);
      const pending = list.filter(t => ST.testMastered[t.id] !== 'ok');
      testQueue = (pending.length ? pending : list).slice();
      for (let i = testQueue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [testQueue[i], testQueue[j]] = [testQueue[j], testQueue[i]];
      }
      testFlipped = false;
    }

    function renderTestler(stage) {
      const regions = ['all', ...Array.from(new Set(TESTS.map(t => t.region)))];
      const okN = TESTS.filter(t => ST.testMastered[t.id] === 'ok').length;

      stage.innerHTML = `
        <div class="filter-row" style="justify-content:space-between">
          <div class="row" style="gap:8px">
            <button class="chip${testSub === 'drill' ? ' active' : ''}" data-ts="drill">Test Kartları (${okN}/${TESTS.length})</button>
            <button class="chip${testSub === 'list' ? ' active' : ''}" data-ts="list">Tüm Liste</button>
            <button class="chip${testSub === 'confusions' ? ' active' : ''}" data-ts="confusions">Karıştırılan Çiftler (${CONFUSIONS.length})</button>
          </div>
          ${testSub === 'drill' ? `<button class="btn quiet" id="btn-test-reset" style="min-height:36px;padding:4px 12px;font-size:13px">Kartları sıfırla</button>` : ''}
        </div>
        <div id="test-stage"></div>
      `;

      stage.querySelectorAll('[data-ts]').forEach(b => b.addEventListener('click', () => { testSub = b.dataset.ts; render(); }));
      const rst = stage.querySelector('#btn-test-reset');
      if (rst) rst.addEventListener('click', () => { ST.testMastered = {}; saveState(ST); buildTestQueue(); render(); });

      const sub = stage.querySelector('#test-stage');
      if (testSub === 'drill') renderTestDrill(sub, regions);
      else if (testSub === 'list') renderTestList(sub, regions);
      else renderConfusions(sub);
    }

    function renderTestDrill(sub, regions) {
      if (!testQueue.length) buildTestQueue();
      const total = TESTS.filter(t => testRegion === 'all' || t.region === testRegion).length;
      const done = TESTS.filter(t => (testRegion === 'all' || t.region === testRegion) && ST.testMastered[t.id] === 'ok').length;
      const cur = testQueue[0];

      sub.innerHTML = `
        <div class="filter-row">
          ${regions.map(rg => `<button class="chip${testRegion === rg ? ' active' : ''}" data-trg="${esc(rg)}">${rg === 'all' ? 'Tüm Bölgeler' : esc(rg)}</button>`).join('')}
        </div>

        <div class="drill-stage">
          ${!cur ? `
            <div class="osce-card" style="text-align:center">
              <h2>Bu bölgedeki tüm testler tamamlandı</h2>
              <p class="muted" style="margin:10px 0 24px">${done} / ${total} test oturdu.</p>
              <button class="btn" id="btn-drill-restart">Tekrar Karıştır</button>
            </div>
          ` : `
            <div class="osce-card">
              <div class="row" style="justify-content:space-between;margin-bottom:10px">
                <span class="osce-eyebrow">${esc(cur.region)}</span>
                <span class="small muted">Oturdu: ${done}/${total} · Kalan: ${testQueue.length}</span>
              </div>
              <div class="bar" style="margin-bottom:20px"><i style="width:${total ? Math.round(done / total * 100) : 0}%"></i></div>

              <div class="drill-front">
                <span class="small muted">Önce zihninde canlandır: Hasta nasıl durur, elinle ne yaparsın, pozitif bulgu nedir?</span>
                <h2>${esc(cur.name)}</h2>
                <p>${esc(cur.target)}</p>
              </div>

              ${!testFlipped ? `
                <div class="flash-actions" style="margin-top:28px">
                  <button class="btn" id="btn-flip">Pozisyonu ve tutuşu göster</button>
                </div>
              ` : `
                <div class="drill-details">
                  <div><label>Hasta Pozisyonu</label><div>${esc(cur.patientPos)}</div></div>
                  <div><label>Terapist Tutuşu ve Manevra</label><div>${esc(cur.therapistGrip)}</div></div>
                  <div><label>Pozitif Bulgu ve Yorum</label><div>${esc(cur.positiveSign)}</div></div>
                  <div class="variant-note" style="margin-top:4px"><h4 style="margin-bottom:4px">Sınavda Dikkat Edilecek Nokta</h4><div style="font-family:var(--f-read);font-size:16px">${esc(cur.examPitfall)}</div></div>
                </div>
                <div class="flash-actions" style="margin-top:28px">
                  <button class="btn quiet" id="btn-t-retry">Tekrar gelsin</button>
                  <button class="btn" id="btn-t-ok">Oturdu</button>
                </div>
              `}
            </div>
          `}
        </div>
      `;

      sub.querySelectorAll('[data-trg]').forEach(b => b.addEventListener('click', () => { testRegion = b.dataset.trg; buildTestQueue(); render(); }));
      const re = sub.querySelector('#btn-drill-restart');
      if (re) re.addEventListener('click', () => { buildTestQueue(); render(); });
      const fl = sub.querySelector('#btn-flip');
      if (fl) fl.addEventListener('click', () => { testFlipped = true; render(); });
      const rt = sub.querySelector('#btn-t-retry');
      if (rt && cur) rt.addEventListener('click', () => {
        ST.testMastered[cur.id] = 'retry'; saveState(ST);
        const item = testQueue.shift(); testQueue.splice(Math.min(testQueue.length, 3), 0, item);
        testFlipped = false; render();
      });
      const ok = sub.querySelector('#btn-t-ok');
      if (ok && cur) ok.addEventListener('click', () => {
        ST.testMastered[cur.id] = 'ok'; saveState(ST);
        testQueue.shift(); testFlipped = false; render();
      });
    }

    function renderTestList(sub, regions) {
      const list = TESTS.filter(t => testRegion === 'all' || t.region === testRegion);
      sub.innerHTML = `
        <div class="filter-row">
          ${regions.map(rg => `<button class="chip${testRegion === rg ? ' active' : ''}" data-lrg="${esc(rg)}">${rg === 'all' ? 'Tüm Bölgeler' : esc(rg)}</button>`).join('')}
        </div>
        <div class="osce-narrow">
          <div class="osce-card">
            ${list.map(t => `
              <div class="clean-test-item">
                <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:8px">
                  <h4 style="margin:0">${esc(t.name)}</h4>
                  <span class="osce-pill ${ST.testMastered[t.id] === 'ok' ? 'ok' : ''}">${esc(t.region)}</span>
                </div>
                <div class="clean-kv">
                  <div><b>Hedef:</b> ${esc(t.target)}</div>
                  <div><b>Hasta:</b> ${esc(t.patientPos)}</div>
                  <div><b>Tutuş:</b> ${esc(t.therapistGrip)}</div>
                  <div><b>Pozitif:</b> ${esc(t.positiveSign)}</div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
      sub.querySelectorAll('[data-lrg]').forEach(b => b.addEventListener('click', () => { testRegion = b.dataset.lrg; render(); }));
    }

    function renderConfusions(sub) {
      const regs = ['all', ...Array.from(new Set(CONFUSIONS.map(x => x.region)))];
      const list = CONFUSIONS.filter(x => confRegion === 'all' || x.region === confRegion);
      sub.innerHTML = `
        <div class="filter-row">
          ${regs.map(rg => `<button class="chip${confRegion === rg ? ' active' : ''}" data-crg="${esc(rg)}">${rg === 'all' ? 'Tümü' : esc(rg)}</button>`).join('')}
        </div>
        ${list.map(cf => `
          <div class="osce-card">
            <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:8px">
              <h3 style="margin:0;color:var(--accent)">${esc(cf.title)}</h3>
              <span class="osce-pill">${esc(cf.region)}</span>
            </div>
            ${cf.subtitle ? `<p class="small muted" style="margin:0 0 18px">${esc(cf.subtitle)}</p>` : ''}
            <div class="clean-table-wrap">
              <table class="clean-table">
                <thead><tr>${(cf.columns || []).map(col => `<th>${esc(col)}</th>`).join('')}</tr></thead>
                <tbody>
                  ${(cf.rows || []).map(row => `<tr>${row.map((cell, ci) => `<td style="${ci === 0 ? 'font-weight:700' : 'font-family:var(--f-read)'}">${esc(cell)}</td>`).join('')}</tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `).join('')}
      `;
      sub.querySelectorAll('[data-crg]').forEach(b => b.addEventListener('click', () => { confRegion = b.dataset.crg; render(); }));
    }

    /* ================================================================
       ADIM 3: SAKİN 8 DK SINAV PROVASI (OSCE SİMÜLATÖRÜ)
       ================================================================ */
    function renderSimulator(stage) {
      if (sim.phase === 'setup') {
        const hist = ST.simHistory || [];
        stage.innerHTML = `
          <div class="osce-narrow">
            <div class="osce-card">
              <span class="osce-eyebrow">Canlı Sınav Provası</span>
              <h2 style="margin-top:8px">8 Dakikalık OSCE Simülatörü</h2>
              <p class="alpha-lead" style="margin-bottom:24px">
                Olguları öğrendikten sonra kendini burada dene. Ekrana yalnızca olgu kartı gelir; yüksek sesle anlatıp elinle uygula, ardından resmi formla puanla.
              </p>

              <div class="form-grid">
                <div class="field">
                  <label for="sim-pool">Hangi olgulardan çekilsin?</label>
                  <select id="sim-pool">
                    <option value="t1"${sim.pool === 't1' ? ' selected' : ''}>Öncelikli 10 Temel Olgu (Tier 1)</option>
                    <option value="all"${sim.pool === 'all' ? ' selected' : ''}>Tüm 18 Olgu</option>
                    <option value="weak"${sim.pool === 'weak' ? ' selected' : ''}>Henüz &lt;85 Olan Olgular</option>
                  </select>
                </div>
                <div class="field">
                  <label for="sim-dur">Süre</label>
                  <select id="sim-dur">
                    <option value="480:60"${sim.modeSec === 480 ? ' selected' : ''}>Resmi — 1 dk Hazırlık + 7 dk Sunum</option>
                    <option value="300:0"${sim.modeSec === 300 ? ' selected' : ''}>Hızlı — 5 dk</option>
                    <option value="0:0"${sim.modeSec === 0 ? ' selected' : ''}>Süresiz</option>
                  </select>
                </div>
              </div>

              <div class="field" style="margin-top:16px">
                <label for="sim-pick">Veya belirli bir olgu seç</label>
                <select id="sim-pick">
                  <option value="">Rastgele Kura Çek</option>
                  ${CASES.map(c => `<option value="${c.id}">#${c.num} ${esc(c.shortTitle || c.title)} (Tier ${c.tier})</option>`).join('')}
                </select>
              </div>

              <div style="margin-top:26px">
                <button class="btn" id="btn-sim-go" style="padding:12px 26px;font-size:16px">Kura Çek ve Başlat</button>
              </div>
            </div>

            ${hist.length ? `
              <div class="osce-card">
                <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:16px">
                  <h3 style="margin:0">Geçmiş Denemelerin (${hist.length})</h3>
                  <button class="btn quiet" id="btn-clear-hist" style="min-height:34px;padding:4px 12px;font-size:13px">Temizle</button>
                </div>
                <div class="clean-table-wrap">
                  <table class="clean-table">
                    <thead><tr><th>Saat</th><th>Olgu</th><th>Düzeyler</th><th>Puan</th></tr></thead>
                    <tbody>
                      ${hist.map(h => `
                        <tr>
                          <td class="small muted">${fmtTimeShort(h.at)}</td>
                          <td><strong>${esc(h.caseTitle)}</strong>${h.usedHint ? ' <span class="osce-pill mid">İpucu</span>' : ''}</td>
                          <td class="small">${h.levels.c1}/${h.levels.c2}/${h.levels.c3}/${h.levels.c4}</td>
                          <td><span class="radar-cell ${scoreTone(h.score)}">${fmtPts(h.score)}</span></td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            ` : ''}
          </div>
        `;

        stage.querySelector('#sim-pool').addEventListener('change', e => { sim.pool = e.target.value; });
        stage.querySelector('#sim-dur').addEventListener('change', e => {
          const [m, p] = e.target.value.split(':').map(Number);
          sim.modeSec = m; sim.prepSec = p;
        });
        stage.querySelector('#btn-sim-go').addEventListener('click', () => startSim(stage.querySelector('#sim-pick').value || null));
        const clr = stage.querySelector('#btn-clear-hist');
        if (clr) clr.addEventListener('click', () => { ST.simHistory = []; saveState(ST); render(); });
        return;
      }

      const c = sim.caseObj;
      if (sim.phase === 'running') {
        const pIdx = getSimPacingIndex();
        stage.innerHTML = `
          <div class="osce-narrow">
            <div class="osce-card">
              <div class="row" style="justify-content:space-between;align-items:center">
                <div>
                  <span class="osce-eyebrow">Olgu #${c.num} · ${esc(c.region)}</span>
                  <h2 style="margin-top:6px">${esc(c.title)}</h2>
                </div>
                <div style="text-align:right">
                  <div class="sim-clock${sim.modeSec > 0 && sim.remainingSec <= 60 ? ' urgent' : ''}" id="sim-clock-val">
                    ${sim.modeSec > 0 ? fmtClock(sim.remainingSec) : fmtClock(sim.elapsedSec)}
                  </div>
                  <div class="small muted">${sim.modeSec > 0 ? 'Kalan süre' : 'Geçen süre'}</div>
                </div>
              </div>

              <div class="vignette-quote">
                <small>Olgu Kartı</small>
                ${esc(c.vignette)}
              </div>

              <div class="phase-track">
                <div class="phase-step${pIdx === 1 ? ' active' : pIdx > 1 ? ' done' : ''}">1. Hastalık<br><small>20 puan</small></div>
                <div class="phase-step${pIdx === 2 ? ' active' : pIdx > 2 ? ' done' : ''}">2. Değerlendirme<br><small>25 puan</small></div>
                <div class="phase-step${pIdx === 3 ? ' active' : pIdx > 3 ? ' done' : ''}">3. Plan &amp; Tutuş<br><small>35 puan</small></div>
                <div class="phase-step${pIdx === 4 ? ' active' : ''}">4. Ev Programı<br><small>20 puan</small></div>
              </div>

              <div class="blank-cues">
                <div class="blank-cue"><h4>1. Hastalık Bilgisi (20p)</h4><ul><li>Tanım ve etiyoloji</li><li>Karakteristik bulgular ve evreler</li></ul></div>
                <div class="blank-cue"><h4>2. Değerlendirme (25p)</h4><ul><li>Anamnez ve kırmızı bayraklar</li><li>2–3 özel test: pozisyon, tutuş, yorum</li></ul></div>
                <div class="blank-cue"><h4>3. Plan ve Uygulama (35p)</h4><ul><li>Hedefler, fazlar ve yasaklar</li><li>Hasta/terapist duruşu, sabit el, hareket eli</li></ul></div>
                <div class="blank-cue"><h4>4. Ev Programı (20p)</h4><ul><li>Sade açıklama ve dozlu ev egzersizi</li><li>GYA uyarlaması ve tekrar önleme</li></ul></div>
              </div>

              ${sim.usedHint ? `<div class="variant-note" style="margin-top:0"><h4>İpucu</h4><div style="font-family:var(--f-read);font-size:16px">${esc(c.hint)}</div></div>` : ''}

              ${sim.askedEk ? `
                <div class="plain-intro-box" style="margin:20px 0 0">
                  <div class="pi-label">Hoca Ek Soru Soruyor</div>
                  <p>${esc(sim.askedEk.soru)}</p>
                </div>
              ` : ''}

              <div class="step-pager">
                <div class="row">
                  <button class="btn quiet" id="btn-sim-pause">${sim.paused ? 'Devam et' : 'Duraklat'}</button>
                  <button class="btn quiet" id="btn-sim-hint" ${sim.usedHint ? 'disabled' : ''}>İpucu al</button>
                  <button class="btn ghost" id="btn-sim-ek">Hoca ek sorusu</button>
                </div>
                <div class="row">
                  <button class="btn quiet" id="btn-sim-cancel">İptal</button>
                  <button class="btn" id="btn-sim-end">Bitir ve Puanla</button>
                </div>
              </div>
            </div>
          </div>
        `;

        stage.querySelector('#btn-sim-pause').addEventListener('click', () => { sim.paused = !sim.paused; render(); });
        stage.querySelector('#btn-sim-hint').addEventListener('click', () => { sim.usedHint = true; render(); });
        stage.querySelector('#btn-sim-ek').addEventListener('click', () => {
          const list = c.ekSorular || [];
          if (list.length) sim.askedEk = list[Math.floor(Math.random() * list.length)];
          render();
        });
        stage.querySelector('#btn-sim-cancel').addEventListener('click', () => { clearActiveTimer(); sim.phase = 'setup'; render(); });
        stage.querySelector('#btn-sim-end').addEventListener('click', () => { clearActiveTimer(); sim.phase = 'grading'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
        return;
      }

      // GRADING PHASE
      stage.innerHTML = `
        <div class="osce-narrow">
          <div class="osce-card">
            <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:12px">
              <div>
                <span class="osce-eyebrow">Sınav Bitti · Süre ${fmtClock(sim.elapsedSec)}</span>
                <h2 style="margin-top:6px">Olgu #${c.num}: ${esc(c.title)}</h2>
              </div>
              <button class="btn quiet" id="btn-sim-again">Yeni Kura Çek</button>
            </div>

            ${sim.askedEk ? `
              <div class="plain-intro-box" style="margin:20px 0 24px">
                <div class="pi-label">Sorulan Hoca Ek Sorusu ve Model Yanıtı</div>
                <p style="font-weight:600;margin-bottom:8px">${esc(sim.askedEk.soru)}</p>
                <p>${esc(sim.askedEk.cevap)}</p>
              </div>
            ` : ''}

            ${renderRubricGrader(c, Object.assign({}, sim.draftLevels, { note: sim.draftNote }), true)}
          </div>

          <div class="osce-card">
            <h3 style="margin:0 0 18px">Model Cevap Kontrolü</h3>
            <details open class="ek-item"><summary><span>1. Hastalık Bilgisi (20 puan)</span></summary><div style="padding-top:16px">${renderStep1(c)}</div></details>
            <details class="ek-item"><summary><span>2. Değerlendirme ve Özel Testler (25 puan)</span></summary><div style="padding-top:16px">${renderStep2(c)}</div></details>
            <details class="ek-item"><summary><span>3. Tedavi Planı ve Yatak Başı Tutuş (35 puan)</span></summary><div style="padding-top:16px">${renderStep3(c)}</div></details>
            <details class="ek-item"><summary><span>4. Hasta Eğitimi ve Ev Programı (20 puan)</span></summary><div style="padding-top:16px">${renderStep4(c)}</div></details>
          </div>
        </div>
      `;

      stage.querySelector('#btn-sim-again').addEventListener('click', () => startSim(null));
      bindRubricGrader(stage, c, Object.assign({}, sim.draftLevels, { note: sim.draftNote }), true);
    }

    /* ================================================================
       PLAN & RADAR (Sadece İstenince Açılan Genel Bakış)
       ================================================================ */
    function renderRadar(stage) {
      const sched = DATA.schedule || [];
      const rescue = DATA.rescueTemplate || {};
      const wb = rescue.weightBearingTable || [];
      const neuro = rescue.neuroQuickRef || [];

      stage.innerHTML = `
        <div class="osce-card">
          <span class="osce-eyebrow">HSBFFR89 Resmi Puanlama</span>
          <h2 style="margin-top:8px">18×4 Hazırlık Radarı</h2>
          <p class="small muted" style="margin:6px 0 18px">Herhangi bir satıra tıklayıp o olgunun adım adım ekranına geçebilirsin.</p>

          <div class="rubric-bar">
            <div class="rb-c1" style="width:20%">Hastalık 20p</div>
            <div class="rb-c2" style="width:25%">Değerl. 25p</div>
            <div class="rb-c3" style="width:35%">Plan &amp; Uygulama 35p</div>
            <div class="rb-c4" style="width:20%">Ev Prog. 20p</div>
          </div>

          <div class="clean-table-wrap">
            <table class="clean-table clickable">
              <thead>
                <tr><th>#</th><th>Olgu</th><th>20p</th><th>25p</th><th>35p</th><th>20p</th><th>Toplam</th></tr>
              </thead>
              <tbody>
                ${CASES.map(c => {
                  const sc = ST.scores[c.id];
                  const cell = k => `<span class="radar-cell ${levelTone(sc ? sc[k] : null)}">${sc && sc[k] != null ? sc[k] + '/4' : '—'}</span>`;
                  return `
                    <tr data-jump="${c.id}">
                      <td><strong>${c.num}</strong></td>
                      <td>
                        <div style="font-weight:650">${esc(c.shortTitle || c.title)}</div>
                        <div class="small muted">${esc(c.region)} · Tier ${c.tier}</div>
                      </td>
                      <td>${cell('c1')}</td>
                      <td>${cell('c2')}</td>
                      <td>${cell('c3')}</td>
                      <td>${cell('c4')}</td>
                      <td><span class="radar-cell ${scoreTone(sc ? sc.total : null)}">${sc && sc.total != null ? fmtPts(sc.total) : '—'}</span></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="osce-card">
          <h2 style="margin-bottom:6px">Bugünlük 5 Bloklu Çalışma Rotası</h2>
          <p class="small muted" style="margin:0 0 18px">Yaptıkça işaretle; gün sonunda tüm çekirdek olgular bitmiş olacak.</p>
          ${sched.map(bl => `
            <div class="rota-item">
              <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:8px">
                <strong style="font-size:16.5px;color:var(--accent)">${esc(bl.title)}</strong>
                <span class="small muted">${esc(bl.duration || '')}</span>
              </div>
              ${(bl.tasks || []).map(t => `
                <label class="rota-check${ST.scheduleDone[t.id] ? ' done' : ''}">
                  <input type="checkbox" data-tid="${esc(t.id)}" ${ST.scheduleDone[t.id] ? 'checked' : ''}>
                  <span style="font-family:var(--f-read);font-size:16px">${esc(t.text)}</span>
                </label>
              `).join('')}
            </div>
          `).join('')}
        </div>

        <div class="osce-card">
          <h2 style="margin-bottom:16px">Hızlı Başvuru Tabloları</h2>
          <details class="ek-item">
            <summary><span>Yük Verme Kodları (NWB → FWB) ve Merdiven Kuralı</span></summary>
            <div style="padding-top:14px">
              <div class="clean-table-wrap">
                <table class="clean-table">
                  <thead><tr><th>Kod</th><th>Türkçe</th><th>Yük</th><th>Kural</th></tr></thead>
                  <tbody>${wb.map(w => `<tr><td><strong>${esc(w.code)}</strong></td><td>${esc(w.turkish || '')}</td><td><strong>${esc(w.percent || '')}</strong></td><td style="font-family:var(--f-read)">${esc(w.rule || '')}</td></tr>`).join('')}</tbody>
                </table>
              </div>
              <p style="margin:14px 0 0;font-family:var(--f-read)"><strong>Merdiven kuralı:</strong> Çıkarken önce sağlam bacak ("iyi bacak cennete"), inerken önce koltuk değnekleri ve yaralı bacak ("kötü bacak cehenneme").</p>
            </div>
          </details>
          <details class="ek-item">
            <summary><span>Dermatom · Miyotom · Derin Tendon Refleksi (C5–S1)</span></summary>
            <div style="padding-top:14px">
              <div class="clean-table-wrap">
                <table class="clean-table">
                  <thead><tr><th>Kök</th><th>Dermatom</th><th>Miyotom</th><th>Refleks</th></tr></thead>
                  <tbody>${neuro.map(n => `<tr><td><strong>${esc(n.root)}</strong></td><td style="font-family:var(--f-read)">${esc(n.dermatome)}</td><td style="font-family:var(--f-read)">${esc(n.myotome)}</td><td>${esc(n.reflex || '—')}</td></tr>`).join('')}</tbody>
                </table>
              </div>
            </div>
          </details>
          <details class="ek-item">
            <summary><span>Resmi HSBFFR89 Düzey 0–4 Açıklamaları</span></summary>
            <div style="padding-top:14px" class="prose-block">
              ${RUBRIC.criteria.map(cr => `
                <h3 style="margin-top:18px;padding-top:16px">${cr.no}. ${esc(cr.name)} (${cr.weight} puan)</h3>
                <ul>${(cr.levels || []).map((lv, i) => `<li><strong>Düzey ${i} (${fmtPts(cr.weight * i / 4)}p):</strong> ${esc(lv)}</li>`).join('')}</ul>
              `).join('')}
            </div>
          </details>
        </div>
      `;

      stage.querySelectorAll('[data-jump]').forEach(tr => tr.addEventListener('click', () => openCase(tr.dataset.jump, 0)));
      stage.querySelectorAll('[data-tid]').forEach(cb => cb.addEventListener('change', () => {
        if (cb.checked) ST.scheduleDone[cb.dataset.tid] = true;
        else delete ST.scheduleDone[cb.dataset.tid];
        saveState(ST);
        render();
      }));
    }

    render();
  }

  window.ORTO_UYGULAMA_UI = {
    render: renderStudio
  };
})();
