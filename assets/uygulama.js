// Ortopedik Rehabilitasyon Uygulama Sınavı (OSCE) Stüdyosu Motoru
// Resmi HSBFFR89 (20-25-35-20) değerlendirme formuna göre 4 sekmeli bağımsız çalışma ortamı.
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
    const keys = ['c1', 'c2', 'c3', 'c4'];
    if (keys.some(k => lv[k] == null)) return null;
    const sum = (WEIGHTS.c1 * lv.c1 + WEIGHTS.c2 * lv.c2 + WEIGHTS.c3 * lv.c3 + WEIGHTS.c4 * lv.c4) / 4;
    return Math.round(sum * 100) / 100;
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

  function loadState() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) {}
    s = s || {};
    s.scores = s.scores || {};
    s.scheduleDone = s.scheduleDone || {};
    s.testMastered = s.testMastered || {};
    s.simHistory = Array.isArray(s.simHistory) ? s.simHistory : [];
    s.prefs = Object.assign({ hideAnswers: true }, s.prefs || {});
    return s;
  }

  function saveState(st) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(st)); } catch (e) {}
  }

  function fmtClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function fmtTimeShort(ts) {
    try {
      return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  let activeTimer = null;
  function clearActiveTimer() {
    if (activeTimer) {
      clearInterval(activeTimer);
      activeTimer = null;
    }
  }
  window.addEventListener('hashchange', clearActiveTimer);

  function renderStudio(root, opts) {
    const DATA = window.ORTO_UYGULAMA;
    if (!DATA || !Array.isArray(DATA.cases) || !DATA.cases.length) {
      root.innerHTML = `<div class="panel empty">Uygulama sınavı verisi (<code>data/ortopedik_uygulama.js</code>) bulunamadı.</div>`;
      return;
    }

    const ST = loadState();
    const CASES = DATA.cases;
    const CASE_MAP = Object.fromEntries(CASES.map(c => [c.id, c]));
    const TESTS = DATA.specialTests || [];
    const CONFUSIONS = DATA.confusions || [];
    const RUBRIC = DATA.rubric;

    // UI geçici durum
    let activeTab = (opts && opts.tab && ['rota', 'olgular', 'testler', 'simulator'].includes(opts.tab)) ? opts.tab : 'rota';
    let selectedCaseId = (opts && opts.itemId && CASE_MAP[opts.itemId]) ? opts.itemId : CASES[0].id;
    let caseFilterTier = 'all'; // 'all' | '1' | '2' | 'weak'
    let caseFilterRegion = 'all';
    let caseSearch = '';
    let revealedPillars = {}; // { [caseId]: { c1, c2, c3, c4 } }
    let revealedEk = {};      // { [caseId:idx]: true }

    // Test matkapı durumu
    let testSubTab = 'drill'; // 'drill' | 'list' | 'confusions'
    let testRegion = 'all';
    let testQueue = [];
    let testFlipped = false;
    let confRegion = 'all';

    // Canlı OSCE Simülatörü durumu
    let sim = {
      phase: 'setup', // 'setup' | 'running' | 'grading'
      pool: 'all',
      modeSec: 480, // 60 sn hazırlık + 420 sn sunum
      prepSec: 60,
      caseObj: null,
      remainingSec: 480,
      elapsedSec: 0,
      paused: false,
      usedHint: false,
      askedEk: null, // { soru, cevap }
      draftLevels: { c1: null, c2: null, c3: null, c4: null },
      draftNote: ''
    };

    function getMetrics() {
      const graded = CASES.map(c => ({ c, sc: ST.scores[c.id] })).filter(x => x.sc && x.sc.total != null);
      const readyCount = graded.filter(x => x.sc.total >= 85).length;
      const t1Cases = CASES.filter(c => c.tier === 1);
      const t1Ready = t1Cases.filter(c => ST.scores[c.id] && ST.scores[c.id].total >= 85).length;
      const avgTotal = graded.length ? Math.round((graded.reduce((a, x) => a + x.sc.total, 0) / graded.length) * 10) / 10 : null;

      let weakestCrit = null;
      if (graded.length) {
        const avgs = RUBRIC.criteria.map(cr => {
          const avg = graded.reduce((a, x) => a + (x.sc[cr.key] || 0), 0) / graded.length;
          return { cr, avg: Math.round(avg * 100) / 100 };
        }).sort((a, b) => a.avg - b.avg);
        weakestCrit = avgs[0];
      }

      // Triyaj: en riskli 3 Tier-1 olgu
      const triage = t1Cases
        .map(c => ({ c, total: ST.scores[c.id] ? ST.scores[c.id].total : -1 }))
        .filter(x => x.total < 85)
        .sort((a, b) => a.total - b.total)
        .slice(0, 3);

      return { gradedCount: graded.length, readyCount, t1Count: t1Cases.length, t1Ready, avgTotal, weakestCrit, triage };
    }

    function openCase(id) {
      if (!CASE_MAP[id]) return;
      clearActiveTimer();
      selectedCaseId = id;
      activeTab = 'olgular';
      if (ST.prefs.hideAnswers) {
        revealedPillars[id] = {};
      } else {
        revealedPillars[id] = { c1: true, c2: true, c3: true, c4: true };
      }
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function startQuickDraw(specificCaseId) {
      clearActiveTimer();
      activeTab = 'simulator';
      let picked = specificCaseId ? CASE_MAP[specificCaseId] : null;
      if (!picked) {
        let poolList = CASES;
        if (sim.pool === 't1') poolList = CASES.filter(c => c.tier === 1);
        else if (sim.pool === 'weak') {
          const weak = CASES.filter(c => !ST.scores[c.id] || ST.scores[c.id].total < 85);
          poolList = weak.length ? weak : CASES;
        }
        picked = poolList[Math.floor(Math.random() * poolList.length)];
      }
      sim.caseObj = picked;
      sim.phase = 'running';
      sim.remainingSec = sim.modeSec;
      sim.elapsedSec = 0;
      sim.paused = false;
      sim.usedHint = false;
      sim.askedEk = null;
      const existing = ST.scores[picked.id];
      sim.draftLevels = { c1: null, c2: null, c3: null, c4: null };
      sim.draftNote = existing ? (existing.note || '') : '';

      if (sim.modeSec > 0) {
        activeTimer = setInterval(() => {
          if (sim.paused || sim.phase !== 'running') return;
          sim.elapsedSec++;
          sim.remainingSec = Math.max(0, sim.modeSec - sim.elapsedSec);
          updateClockDom();
          if (sim.remainingSec <= 0) {
            clearActiveTimer();
          }
        }, 1000);
      }
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function updateClockDom() {
      const clockEl = root.querySelector('#sim-clock-val');
      if (clockEl) {
        clockEl.textContent = sim.modeSec > 0 ? fmtClock(sim.remainingSec) : fmtClock(sim.elapsedSec);
        clockEl.classList.toggle('urgent', sim.modeSec > 0 && sim.remainingSec <= 60);
      }
      const statusEl = root.querySelector('#sim-phase-label');
      if (statusEl && sim.modeSec > 0) {
        const curPhase = getSimPacingIndex();
        const labels = [
          'Hazırlık (Kafanda 4 adımı diz — test ve tutuşu planla)',
          'Adım 1 — Hastalık Bilgisi (20p): Tanım, etiyoloji, klinik bulgular, evreler',
          'Adım 2 — Fizyoterapi Değerlendirmesi (25p): Anamnez + Özel testleri uygula & yorumla',
          'Adım 3 — FTR Planlama & Uygulama (35p — EN ÖNEMLİ): Hedef, pozisyon, tutuş, yönlendirme',
          'Adım 4 — Hasta Eğitimi & Ev Programı (20p): Dozlanmış ev egzersizi, GYA, kırmızı bayrak'
        ];
        statusEl.textContent = labels[curPhase] || labels[4];
        root.querySelectorAll('.phase-step').forEach((el, idx) => {
          el.classList.toggle('active', curPhase === idx + 1);
          el.classList.toggle('done', curPhase > idx + 1);
        });
      }
    }

    function getSimPacingIndex() {
      if (sim.modeSec <= 0) return 1;
      if (sim.prepSec > 0 && sim.elapsedSec < sim.prepSec) return 0;
      const activeDur = Math.max(60, sim.modeSec - sim.prepSec);
      const t = sim.elapsedSec - sim.prepSec;
      const ratio = t / activeDur;
      if (ratio < 0.16) return 1;
      if (ratio < 0.40) return 2;
      if (ratio < 0.80) return 3;
      return 4;
    }

    function render() {
      const m = getMetrics();
      const weakLabel = m.weakestCrit
        ? `${m.weakestCrit.cr.no}. ${m.weakestCrit.cr.name.split(' ')[0]} (${fmtPts(m.weakestCrit.avg)}/4)`
        : 'Henüz puanlanmadı';

      root.innerHTML = `
        <div class="mod-head" style="margin-bottom:var(--s4)">
          <div class="row" style="justify-content:space-between;align-items:baseline">
            <div>
              <span class="osce-badge">Resmi Form · HSBFFR89 (20-25-35-20)</span>
              <h1 style="margin-top:8px;font-size:clamp(26px,4vw,38px)">Ortopedik Uygulama Sınavı Stüdyosu</h1>
              <p class="lede" style="font-size:16.5px;margin-top:6px">Normal teorik akıştan ayrı OSCE hazırlık alanı: sesli geri çağırma, yatak başı tutuş reçeteleri, ${TESTS.length} özel test matkapı ve 8 dk canlı sınav simülatörü.</p>
            </div>
            <a class="btn quiet" href="#/" style="min-height:38px;font-size:14px">← Normal Akışa Dön</a>
          </div>
        </div>

        <div class="osce-strip" role="region" aria-label="Hazırlık özeti">
          <div class="osce-strip-stats">
            <div class="osce-stat">
              <small>Hazır Olgu (≥85)</small>
              <strong class="${m.readyCount >= 14 ? 'is-good' : ''}">${m.readyCount} / ${CASES.length}</strong>
            </div>
            <div class="osce-stat">
              <small>Tier 1 Çekirdek</small>
              <strong class="${m.t1Ready === m.t1Count ? 'is-good' : ''}">${m.t1Ready} / ${m.t1Count}</strong>
            </div>
            <div class="osce-stat">
              <small>Ortalama OSCE</small>
              <strong class="${m.avgTotal != null ? (m.avgTotal >= 85 ? 'is-good' : m.avgTotal < 65 ? 'is-weak' : '') : ''}">${m.avgTotal != null ? fmtPts(m.avgTotal) + ' / 100' : '—'}</strong>
            </div>
            <div class="osce-stat">
              <small>En Zayıf Kriter</small>
              <strong class="${m.weakestCrit && m.weakestCrit.avg < 3 ? 'is-weak' : ''}">${esc(weakLabel)}</strong>
            </div>
          </div>
          <button class="btn" id="strip-quick-draw" style="min-height:40px;font-size:14.5px">🎲 Kör Olgu Çek</button>
        </div>

        <div class="osce-tabs" role="tablist" aria-label="Uygulama stüdyosu sekmeleri">
          <button class="osce-tab${activeTab === 'rota' ? ' active' : ''}" data-tab="rota" role="tab" aria-selected="${activeTab === 'rota'}">🗓️ Rota & Radar</button>
          <button class="osce-tab${activeTab === 'olgular' ? ' active' : ''}" data-tab="olgular" role="tab" aria-selected="${activeTab === 'olgular'}">🩺 18 Olgu Stüdyosu</button>
          <button class="osce-tab${activeTab === 'testler' ? ' active' : ''}" data-tab="testler" role="tab" aria-selected="${activeTab === 'testler'}">🤲 Özel Test Matkapı</button>
          <button class="osce-tab${activeTab === 'simulator' ? ' active' : ''}" data-tab="simulator" role="tab" aria-selected="${activeTab === 'simulator'}">🎯 8 dk OSCE Simülatörü</button>
        </div>

        <div id="osce-tab-stage"></div>
      `;

      root.querySelector('#strip-quick-draw').addEventListener('click', () => startQuickDraw(null));
      root.querySelectorAll('.osce-tab').forEach(btn => {
        btn.addEventListener('click', () => {
          if (activeTab === 'simulator' && btn.dataset.tab !== 'simulator') clearActiveTimer();
          activeTab = btn.dataset.tab;
          render();
        });
      });

      const stage = root.querySelector('#osce-tab-stage');
      if (activeTab === 'rota') renderTabRota(stage, m);
      else if (activeTab === 'olgular') renderTabOlgular(stage);
      else if (activeTab === 'testler') renderTabTestler(stage);
      else if (activeTab === 'simulator') renderTabSimulator(stage);
    }

    /* ============================================================
       SEKME 1: ROTA, 18x4 RADAR & KURTARICI ŞABLON
       ============================================================ */
    function renderTabRota(stage, metrics) {
      const sched = DATA.schedule || [];
      const rescue = DATA.rescueTemplate || {};
      const totalTasks = sched.reduce((a, b) => a + (b.tasks || []).length, 0);
      const doneTasks = sched.reduce((a, b) => a + (b.tasks || []).filter(t => ST.scheduleDone[t.id]).length, 0);

      const triageHtml = metrics.triage.length ? `
        <div class="notice" style="margin-top:0">
          <strong>⚠️ Öncelikli Tamir Listesi (Önce Bunları ≥85 Yap):</strong>
          <div class="row" style="margin-top:8px">
            ${metrics.triage.map(x => `
              <button class="btn quiet triage-jump" data-cid="${x.c.id}" style="min-height:36px;font-size:13.5px;background:#fff">
                #${x.c.num} ${esc(x.c.shortTitle || x.c.title)} (${x.total >= 0 ? fmtPts(x.total) + 'p' : 'Çalışılmadı'})
              </button>
            `).join('')}
          </div>
        </div>
      ` : `<div class="notice info" style="margin-top:0"><strong>🎉 Harika!</strong> Tüm Tier 1 çekirdek olgular ≥85 seviyesinde. Şimdi 8 dk canlı OSCE simülatöründe kör çekilişle hız ve stres provası yap!</div>`;

      const radarRows = CASES.map(c => {
        const sc = ST.scores[c.id];
        const cell = (k) => {
          const v = sc ? sc[k] : null;
          return `<span class="radar-cell ${levelTone(v)}">${v != null ? v + '/4' : '—'}</span>`;
        };
        const tot = sc ? sc.total : null;
        return `
          <tr data-cid="${c.id}">
            <td><strong>${c.num}</strong></td>
            <td>
              <div style="font-weight:650">${esc(c.shortTitle || c.title)}</div>
              <div class="small muted">${esc(c.region)} · <span class="osce-badge ${c.tier === 1 ? 't1' : 't2'}" style="font-size:10px;padding:1px 6px">Tier ${c.tier}</span></div>
            </td>
            <td>${cell('c1')}</td>
            <td>${cell('c2')}</td>
            <td>${cell('c3')}</td>
            <td>${cell('c4')}</td>
            <td><span class="radar-cell ${scoreTone(tot)}" style="min-width:54px">${tot != null ? fmtPts(tot) : '—'}</span></td>
          </tr>
        `;
      }).join('');

      stage.innerHTML = `
        ${triageHtml}

        <div class="panel" id="rubric-section">
          <div class="row" style="justify-content:space-between;align-items:baseline">
            <h2>1. Resmi Değerlendirme Formu Ağırlıkları (HSBFFR89)</h2>
            <span class="small muted">${esc(RUBRIC.formulaText)}</span>
          </div>
          <div class="rubric-bar" aria-label="Puan ağırlıkları">
            <div class="rb-c1" style="width:20%" title="Hastalık Bilgisi: 20 puan">1. Hastalık · 20p</div>
            <div class="rb-c2" style="width:25%" title="Değerlendirme ve Özel Testler: 25 puan">2. Değerl. & Test · 25p</div>
            <div class="rb-c3" style="width:35%" title="Planlama ve Uygulama Becerisi: 35 puan">3. Plan & Uygulama · 35p ★</div>
            <div class="rb-c4" style="width:20%" title="Hasta Eğitimi ve Ev Programı: 20 puan">4. Ev Prog. · 20p</div>
          </div>
          <p class="small muted" style="margin:0 0 12px">
            <strong>Stratejik Not:</strong> Toplam puanın <strong>%60'ı</strong> (25p + 35p) doğrudan <em>özel test uygulama/yorumlama + tedavi planı, hasta/terapist pozisyonlandırma ve tutuş becerisinden</em> gelir. Yalnızca teorik tanım söylemek 40 puanda bırakır; ellerini ve tutuşunu mutlaka sesli ve fiziksel prova et.
          </p>
          <details>
            <summary style="cursor:pointer;font-weight:650;color:var(--accent)">📋 Resmi 0–4 Düzey Açıklamalarını Gör (Düzey 4 için tam olarak ne isteniyor?)</summary>
            <div style="margin-top:14px;display:grid;gap:12px">
              ${RUBRIC.criteria.map(cr => `
                <div style="border:1px solid var(--rule);border-radius:var(--r-btn);padding:12px 14px;background:var(--paper)">
                  <div style="font-weight:700;color:var(--accent)">${cr.no}. ${esc(cr.name)} (${cr.weight} puan)</div>
                  <div class="small muted" style="margin-bottom:8px">${esc(cr.summary)}</div>
                  <ul style="margin:0;padding-left:1.25em;font-family:var(--f-read);font-size:15px">
                    ${(cr.levels || []).map((lv, idx) => `<li><strong>Düzey ${idx} (${fmtPts(cr.weight * idx / 4)}p):</strong> ${esc(lv)}</li>`).join('')}
                  </ul>
                </div>
              `).join('')}
            </div>
          </details>
        </div>

        <div class="panel">
          <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:12px">
            <h2>2. 18×4 Canlı Hazırlık Radarı</h2>
            <span class="small muted">Satıra tıkla → o olgunun aktif provasına geç</span>
          </div>
          <div class="radar-wrap">
            <table class="radar-table">
              <thead>
                <tr>
                  <th style="width:36px">#</th>
                  <th>Olgu & Bölge</th>
                  <th>Hastalık (20p)</th>
                  <th>Değerl. (25p)</th>
                  <th>Uygulama (35p)</th>
                  <th>Ev Prog. (20p)</th>
                  <th>Toplam /100</th>
                </tr>
              </thead>
              <tbody>${radarRows}</tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:10px">
            <h2>3. Bugünlük Yoğun Çalışma Rotası (Sınava 24 Saat)</h2>
            <span class="pill acc">${doneTasks} / ${totalTasks} görev tamam</span>
          </div>
          <div class="bar" style="margin-bottom:18px"><i style="width:${totalTasks ? Math.round(doneTasks / totalTasks * 100) : 0}%"></i></div>
          ${sched.map(bl => `
            <div class="rota-block">
              <div class="rota-block-head">
                <div>
                  <strong style="font-size:16px;color:var(--accent)">${esc(bl.title)}</strong>
                  <span class="small muted" style="margin-left:8px">${esc(bl.time || '')} ${bl.duration ? '· ' + esc(bl.duration) : ''}</span>
                </div>
                <span class="small muted">${esc(bl.goal || '')}</span>
              </div>
              ${(bl.tasks || []).map(t => `
                <label class="rota-task${ST.scheduleDone[t.id] ? ' done' : ''}">
                  <input type="checkbox" data-tid="${esc(t.id)}" ${ST.scheduleDone[t.id] ? 'checked' : ''}>
                  <span style="flex:1;font-family:var(--f-read);font-size:15.5px">${esc(t.text)}</span>
                  ${t.actionTab ? `<button type="button" class="btn quiet rota-go" data-go-tab="${esc(t.actionTab)}" data-go-filter="${esc(t.actionFilter || '')}" style="min-height:30px;padding:3px 10px;font-size:12.5px">Aç →</button>` : ''}
                </label>
              `).join('')}
            </div>
          `).join('')}
        </div>

        <div class="panel" id="rescue-section">
          <h2 style="margin-bottom:6px">4. Evrensel Kurtarıcı Şablon ("Beklenmedik Olgu Kalkanı")</h2>
          <p class="small muted" style="margin:0 0 16px">Sınavda hiç beklemediğin bir olgu çıksa bile bu 4 adımı, kırmızı çizgileri ve yatak başı ergonomi kuralını uygulayarak 80–90+ bandını garantilersin.</p>
          ${renderRescueTemplate(rescue)}
        </div>
      `;

      stage.querySelectorAll('.triage-jump').forEach(b => b.addEventListener('click', () => openCase(b.dataset.cid)));
      stage.querySelectorAll('.radar-table tbody tr').forEach(tr => tr.addEventListener('click', () => openCase(tr.dataset.cid)));
      stage.querySelectorAll('.rota-task input[type="checkbox"]').forEach(cb => {
        cb.addEventListener('change', () => {
          if (cb.checked) ST.scheduleDone[cb.dataset.tid] = true;
          else delete ST.scheduleDone[cb.dataset.tid];
          saveState(ST);
          render();
        });
      });
      stage.querySelectorAll('.rota-go').forEach(btn => {
        btn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          const t = btn.dataset.goTab;
          const f = btn.dataset.goFilter;
          if (t === 'cases' || t === 'olgular') {
            caseFilterRegion = 'all';
            caseFilterTier = f === 'tier-1' || f === '1' ? '1' : f === 'tier-2' || f === '2' ? '2' : f === 'weak' ? 'weak' : 'all';
            activeTab = 'olgular';
            render();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else if (t === 'tests' || t === 'testler') {
            testSubTab = f === 'confusions' ? 'confusions' : 'drill';
            activeTab = 'testler';
            render();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else if (t === 'confusions') {
            testSubTab = 'confusions';
            activeTab = 'testler';
            render();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else if (t === 'osce' || t === 'simulator') {
            if (f === 'random') { startQuickDraw(null); return; }
            activeTab = 'simulator';
            render();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else if (t === 'rescue') {
            const targetId = f === 'neuro' ? '#rescue-neuro' : f === 'forbidden' ? '#rescue-forbidden' : f === 'rubric' ? '#rubric-section' : '#rescue-section';
            const el = root.querySelector(targetId) || root.querySelector('#rescue-section');
            if (el) {
              if (el.tagName === 'DETAILS') el.open = true;
              el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }
        });
      });
    }

    function renderRescueTemplate(r) {
      if (!r || !Object.keys(r).length) return '';
      const steps = Array.isArray(r.fourSteps) ? r.fourSteps : [];
      const redFlags = Array.isArray(r.redFlags) ? r.redFlags : [];
      const forbidden = Array.isArray(r.sevenForbiddenRules) ? r.sevenForbiddenRules : [];
      const phases = Array.isArray(r.phaseDefaults) ? r.phaseDefaults : [];
      const dosages = Array.isArray(r.dosageTemplates) ? r.dosageTemplates : [];
      const wb = Array.isArray(r.weightBearingTable) ? r.weightBearingTable : [];
      const neuro = Array.isArray(r.neuroQuickRef) ? r.neuroQuickRef : [];
      const ergo = r.ergonomicsRule;

      return `
        <div style="display:grid;gap:14px">
          ${steps.length ? `
            <details open id="rescue-steps" style="border:1px solid var(--rule);border-radius:var(--r-btn);padding:14px;background:var(--paper)">
              <summary style="cursor:pointer;font-weight:700;color:var(--accent)">🗣️ Evrensel 4-Adım Sınav Konuşma İskeleti (7–8 Dakika Dağılımı)</summary>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-top:12px">
                ${steps.map(s => `
                  <div style="background:#fff;border:1px solid var(--rule);border-radius:var(--r-btn);padding:12px">
                    <div style="font-weight:700;font-size:14.5px;color:var(--accent)">${esc(s.criterion || s.title || ('Adım ' + s.step))} ${s.targetTime ? `<span class="small muted">(${esc(s.targetTime)})</span>` : ''}</div>
                    ${s.prompt ? `<p style="margin:6px 0 8px;font-family:var(--f-read);font-size:14.5px;font-style:italic;color:var(--ink-2)">"${esc(s.prompt)}"</p>` : ''}
                    ${Array.isArray(s.checklist) ? `<ul style="margin:0;padding-left:1.2em;font-family:var(--f-read);font-size:14px">${s.checklist.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
                  </div>
                `).join('')}
              </div>
            </details>
          ` : ''}

          ${forbidden.length ? `
            <div class="contra-box" id="rescue-forbidden" style="margin-top:0">
              <strong>🚫 Dr. Mustafa Yılmaz'ın Slaytlarındaki 7 Kesin Yasak / Sınav Kırmızı Çizgileri</strong>
              <ul>
                ${forbidden.map(x => typeof x === 'string'
                  ? `<li>${esc(x)}</li>`
                  : `<li><strong>${esc(x.title)}:</strong> ${esc(x.detail || x.text || '')}</li>`
                ).join('')}
              </ul>
            </div>
          ` : ''}

          ${ergo ? `
            <div class="bedside-card" id="rescue-ergo" style="margin-top:0">
              <h4>🤲 ${esc(typeof ergo === 'string' ? 'Evrensel Yatak Başı Ergonomi & Tutuş Altın Kuralı' : (ergo.title || 'Yatak Başı Ergonomi & Tutuş Kuralları'))}</h4>
              ${typeof ergo === 'string' ? `<p style="margin:0;font-family:var(--f-read);font-size:16px">${esc(ergo)}</p>` : `
                <div class="bedside-grid">
                  ${Array.isArray(ergo.patientPositioning) ? `<div class="bedside-box"><label>1. Hasta Pozisyonlandırması</label><ul style="margin:0;padding-left:1.2em">${ergo.patientPositioning.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
                  ${Array.isArray(ergo.therapistStance) ? `<div class="bedside-box"><label>2. Terapist Duruşu & Ergonomisi</label><ul style="margin:0;padding-left:1.2em">${ergo.therapistStance.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
                  ${Array.isArray(ergo.gripAndGuidance) ? `<div class="bedside-box span-full"><label>3. Tutuş (Stabilizasyon + Hareket Eli) ve Yönlendirme</label><ul style="margin:0;padding-left:1.2em">${ergo.gripAndGuidance.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
                </div>
              `}
            </div>
          ` : ''}

          <details id="rescue-flags" style="border:1px solid var(--rule);border-radius:var(--r-btn);padding:14px;background:var(--sheet)">
            <summary style="cursor:pointer;font-weight:700;color:var(--accent)">🚩 Kırmızı Bayraklar (Red Flags) & Faz Bazlı Güvenli Tedavi Şablonu</summary>
            <div style="display:grid;gap:16px;margin-top:12px">
              <div>
                <h4 style="margin:0 0 8px;color:var(--bad)">Kırmızı Bayraklar — Gördüğünde Tedaviyi Durdur & Sevk Et</h4>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">
                  ${redFlags.map(f => `
                    <div style="padding:10px 12px;border-radius:var(--r-btn);background:var(--bad-bg);border:1px solid color-mix(in srgb, var(--bad) 30%, transparent)">
                      <strong style="color:#6d1812;font-size:14.5px">${esc(f.title || '')}</strong>
                      <div style="font-family:var(--f-read);font-size:14.5px;margin-top:4px"><strong>Bulgu:</strong> ${esc(f.signs || f.desc || '')}</div>
                      ${f.action ? `<div style="font-family:var(--f-read);font-size:14px;margin-top:4px;color:#6d1812"><strong>Eylem:</strong> ${esc(f.action)}</div>` : ''}
                    </div>
                  `).join('')}
                </div>
              </div>
              <div>
                <h4 style="margin:0 0 8px">Fazlara Göre Güvenli Tedavi Varsayılanları</h4>
                ${phases.map(p => `
                  <div style="margin-bottom:10px;padding:10px 14px;background:var(--paper);border-left:3px solid var(--accent);border-radius:0 var(--r-btn) var(--r-btn) 0">
                    <strong style="color:var(--accent)">${esc(p.phase || '')}</strong>
                    <div style="font-family:var(--f-read);font-size:15px;margin-top:4px">
                      ${p.goals ? `<div><strong>Hedef:</strong> ${esc(p.goals)}</div>` : ''}
                      ${p.modalities ? `<div><strong>Modaliteler:</strong> ${esc(p.modalities)}</div>` : ''}
                      ${p.exercises ? `<div><strong>Egzersizler:</strong> ${esc(p.exercises)}</div>` : ''}
                      ${p.avoid ? `<div style="color:var(--bad)"><strong>Kaçın:</strong> ${esc(p.avoid)}</div>` : ''}
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          </details>

          <details id="rescue-dosage" style="border:1px solid var(--rule);border-radius:var(--r-btn);padding:14px;background:var(--sheet)">
            <summary style="cursor:pointer;font-weight:700;color:var(--accent)">💊 Evrensel Ev Egzersizi Dozları, Yük Verme (NWB→FWB) & Merdiven Kuralı</summary>
            <div style="margin-top:12px;display:grid;gap:14px">
              ${dosages.length ? `
                <div>
                  <h4 style="margin:0 0 8px">Ev Egzersizi Doz Şablonu (Kriter #4 — 20p)</h4>
                  ${dosages.map(d => `<div class="dosage-item"><div class="d-name">${esc(d.category || d.type || d.ad)}</div><span class="d-dose">${esc(d.fitt || d.dose || d.doz)}</span>${d.note ? `<div class="d-note">${esc(d.note)}</div>` : ''}</div>`).join('')}
                </div>
              ` : ''}
              ${wb.length ? `
                <div>
                  <h4 style="margin:0 0 8px">Kademeli Yük Verme (Weight-Bearing) & Merdiven Kuralı</h4>
                  <div class="radar-wrap">
                    <table class="radar-table">
                      <thead><tr><th>Kod</th><th>Türkçe</th><th>Yük %</th><th>Klinik Uygulama & Cihaz</th></tr></thead>
                      <tbody>${wb.map(w => `<tr><td><strong>${esc(w.code)}</strong></td><td>${esc(w.turkish || '')}</td><td><strong>${esc(w.percent || w.pct || '')}</strong></td><td style="font-family:var(--f-read)">${esc(w.rule || w.desc || '')}</td></tr>`).join('')}</tbody>
                    </table>
                  </div>
                  <p class="small" style="margin:10px 0 0;color:var(--accent)"><strong>🪜 Merdiven Altın Kuralı:</strong> Çıkarken önce <strong>sağlam bacak</strong> ("İyi bacak cennete"), inerken önce <strong>koltuk değnekleri ve yaralı/kırık bacak</strong> ("Kötü bacak cehenneme").</p>
                </div>
              ` : ''}
            </div>
          </details>

          ${neuro.length ? `
            <details id="rescue-neuro" style="border:1px solid var(--rule);border-radius:var(--r-btn);padding:14px;background:var(--sheet)">
              <summary style="cursor:pointer;font-weight:700;color:var(--accent)">⚡ Dermatom · Miyotom · Derin Tendon Refleksi (DTR) Hızlı Tablosu</summary>
              <div class="radar-wrap" style="margin-top:12px">
                <table class="radar-table">
                  <thead><tr><th>Kök</th><th>Dermatom (Duyu)</th><th>Miyotom (Kas / Hareket)</th><th>Refleks (DTR)</th><th>Klinik İpucu</th></tr></thead>
                  <tbody>
                    ${neuro.map(n => `<tr><td><strong>${esc(n.root)}</strong></td><td style="font-family:var(--f-read)">${esc(n.dermatome)}</td><td style="font-family:var(--f-read)">${esc(n.myotome)}</td><td>${esc(n.reflex || '—')}</td><td class="small" style="font-family:var(--f-read)">${esc(n.clinicalCue || '—')}</td></tr>`).join('')}
                  </tbody>
                </table>
              </div>
            </details>
          ` : ''}
        </div>
      `;
    }

    /* ============================================================
       SEKME 2: 18 OLGU ÇALIŞMA STÜDYOSU (AKTİF GERİ ÇAĞIRMA)
       ============================================================ */
    function renderTabOlgular(stage) {
      const regions = ['all', ...Array.from(new Set(CASES.map(c => c.region)))];
      const filtered = CASES.filter(c => {
        if (caseFilterTier === '1' && c.tier !== 1) return false;
        if (caseFilterTier === '2' && c.tier !== 2) return false;
        if (caseFilterTier === 'weak' && ST.scores[c.id] && ST.scores[c.id].total >= 85) return false;
        if (caseFilterRegion !== 'all' && c.region !== caseFilterRegion) return false;
        if (caseSearch.trim()) {
          const q = caseSearch.trim().toLowerCase();
          if (!c.title.toLowerCase().includes(q) && !c.region.toLowerCase().includes(q) && !(c.vignette || '').toLowerCase().includes(q)) return false;
        }
        return true;
      });

      if (filtered.length && !filtered.some(c => c.id === selectedCaseId)) {
        selectedCaseId = filtered[0].id;
      }
      const cur = CASE_MAP[selectedCaseId] || CASES[0];
      const curIdx = CASES.findIndex(c => c.id === cur.id);
      const prevC = curIdx > 0 ? CASES[curIdx - 1] : null;
      const nextC = curIdx < CASES.length - 1 ? CASES[curIdx + 1] : null;

      if (!revealedPillars[cur.id]) {
        revealedPillars[cur.id] = ST.prefs.hideAnswers ? {} : { c1: true, c2: true, c3: true, c4: true };
      }
      const rev = revealedPillars[cur.id];
      const allOpen = !!(rev.c1 && rev.c2 && rev.c3 && rev.c4);
      const savedScore = ST.scores[cur.id] || { c1: null, c2: null, c3: null, c4: null, total: null, note: '' };

      stage.innerHTML = `
        <div class="filter-bar">
          <button class="chip${caseFilterTier === 'all' ? ' active' : ''}" data-ft="all">Tümü (${CASES.length})</button>
          <button class="chip${caseFilterTier === '1' ? ' active' : ''}" data-ft="1">⭐ Tier 1 Çekirdek (10)</button>
          <button class="chip${caseFilterTier === '2' ? ' active' : ''}" data-ft="2">🦴 Tier 2 Kırık & Özel (8)</button>
          <button class="chip${caseFilterTier === 'weak' ? ' active' : ''}" data-ft="weak">⚠️ Eksik / &lt;85</button>
          <input type="search" id="case-search" value="${esc(caseSearch)}" placeholder="Olgu ara..." style="margin-left:auto;padding:6px 12px;border:1.5px solid var(--rule);border-radius:999px;background:#fff;font-size:13.5px;min-width:170px">
        </div>
        <div class="filter-bar" style="margin-top:-8px">
          ${regions.map(rg => `<button class="chip${caseFilterRegion === rg ? ' active' : ''}" data-fr="${esc(rg)}">${rg === 'all' ? 'Tüm Bölgeler' : esc(rg)}</button>`).join('')}
        </div>

        <div class="case-layout">
          <aside class="case-sidebar" aria-label="Olgu listesi">
            ${filtered.length ? filtered.map(c => {
              const sc = ST.scores[c.id];
              const tot = sc ? sc.total : null;
              return `
                <button class="case-item${c.id === cur.id ? ' active' : ''}" data-pick="${c.id}">
                  <span class="cnum">${c.num}</span>
                  <span>
                    <div class="ctit">${esc(c.shortTitle || c.title)}</div>
                    <div class="creg">${esc(c.region)} · T${c.tier}</div>
                  </span>
                  <span class="radar-cell ${scoreTone(tot)}" style="min-width:40px;font-size:12px">${tot != null ? fmtPts(tot) : '—'}</span>
                </button>
              `;
            }).join('') : '<div class="small muted" style="padding:16px;text-align:center">Filtreye uyan olgu yok.</div>'}
          </aside>

          <section aria-label="Seçili olgu çalışma alanı">
            <div class="panel" style="margin-bottom:var(--s4)">
              <div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:10px">
                <div>
                  <div class="row" style="gap:6px;margin-bottom:6px">
                    <span class="osce-badge ${cur.tier === 1 ? 't1' : 't2'}">Tier ${cur.tier}</span>
                    <span class="osce-badge soft">${esc(cur.region)}</span>
                    <span class="osce-badge ${scoreTone(savedScore.total) === 'none' ? 'soft' : scoreTone(savedScore.total)}">
                      ${savedScore.total != null ? 'Son Puan: ' + fmtPts(savedScore.total) + ' / 100' : 'Henüz puanlanmadı'}
                    </span>
                  </div>
                  <h2 style="font-size:clamp(21px,3vw,28px)">Olgu #${cur.num}: ${esc(cur.title)}</h2>
                </div>
                <div class="row">
                  <button class="btn ghost" id="btn-toggle-all" style="min-height:38px;font-size:13.5px">${allOpen ? '🙈 Temiz Prova (Gizle)' : '👁️ Tümünü Aç'}</button>
                  <button class="btn" id="btn-sim-this" style="min-height:38px;font-size:13.5px">🎯 8 dk Simülasyon</button>
                </div>
              </div>

              <div class="vignette-card">
                <small>📋 Sınav Olgu Kartı</small>
                ${esc(cur.vignette)}
              </div>

              <div class="row" style="justify-content:space-between;align-items:center">
                <label style="display:flex;align-items:center;gap:8px;font-size:13.5px;color:var(--ink-2);cursor:pointer">
                  <input type="checkbox" id="chk-hide-default" ${ST.prefs.hideAnswers ? 'checked' : ''} style="accent-color:var(--accent);width:17px;height:17px">
                  Yeni olgu açıldığında cevapları gizli başlat (Aktif Geri Çağırma Modu)
                </label>
                <div class="row" style="gap:6px">
                  ${prevC ? `<button class="btn quiet" id="btn-prev-c" style="min-height:34px;padding:4px 12px;font-size:13px">← #${prevC.num}</button>` : ''}
                  ${nextC ? `<button class="btn quiet" id="btn-next-c" style="min-height:34px;padding:4px 12px;font-size:13px">#${nextC.num} →</button>` : ''}
                </div>
              </div>
            </div>

            ${renderPillarCard(cur, 'c1', '1. Hastalık Bilgisi', 20, '🎤 Yüksek sesle anlat: Tanım + Etiyoloji & Risk Faktörleri + Karakteristik Bulgular + Evreler/Seyir', !!rev.c1, renderC1Body(cur.c1))}
            ${renderPillarCard(cur, 'c2', '2. Fizyoterapi Değerlendirmesi & Özel Testler', 25, '🎤 Önce söyle & elinle göster: Anamnez/Kırmızı Bayrak + Değerlendirme Gerekçeleri + 2–3 Özel Test (Pozisyon, Tutuş, Pozitif Bulgu & Yorum)', !!rev.c2, renderC2Body(cur.c2))}
            ${renderPillarCard(cur, 'c3', '3. FTR Planlama ve Uygulama Becerisi ★ (EN YÜKSEK AĞIRLIK)', 35, '🤲 Önce planla & sedyede/ayakta göster: Hedefler + Faz Bazlı Tedavi + Yasaklar + Hasta Pozisyonu + Terapist Ergonomisi + Stabilizasyon & Hareket Eli', !!rev.c3, renderC3Body(cur.c3))}
            ${renderPillarCard(cur, 'c4', '4. Hasta Eğitimi, Ev Egzersiz Programı & GYA', 20, '🗣️ Hastaya anlatır gibi konuş: Sade açıklama + Dozlanmış Ev Egzersizleri (set/tekrar/süre) + GYA/Ergonomi + Semptom/Nüks Önleme', !!rev.c4, renderC4Body(cur.c4))}

            <div class="panel" style="margin-bottom:var(--s4)">
              <h3 style="margin-bottom:12px">⚡ Hoca Ek Soruları (Oral Baskı Testi)</h3>
              <p class="small muted" style="margin:0 0 14px">Sınav formundaki <em>"Ek soru veya değerlendirme notu"</em> kutusuna hazırlan: Önce sesli yanıtla, sonra cevabı aç.</p>
              ${(cur.ekSorular || []).map((ek, idx) => {
                const k = cur.id + ':' + idx;
                const open = !!revealedEk[k];
                return `
                  <div class="ek-soru">
                    <p class="ek-q">Soru ${idx + 1}: ${esc(ek.soru)}</p>
                    <button class="btn quiet ek-toggle" data-ek="${esc(k)}" style="min-height:34px;padding:4px 12px;font-size:13px">${open ? 'Cevabı Gizle' : '👁️ Model Cevabı Gör'}</button>
                    ${open ? `<div class="ek-a"><strong>Model Yanıt:</strong> ${esc(ek.cevap)}</div>` : ''}
                  </div>
                `;
              }).join('')}
            </div>

            ${renderRubricGrader(cur, savedScore, 'case-study')}
          </section>
        </div>
      `;

      // Event bindings
      stage.querySelectorAll('[data-ft]').forEach(b => b.addEventListener('click', () => { caseFilterTier = b.dataset.ft; render(); }));
      stage.querySelectorAll('[data-fr]').forEach(b => b.addEventListener('click', () => { caseFilterRegion = b.dataset.fr; render(); }));
      const srch = stage.querySelector('#case-search');
      if (srch) {
        srch.addEventListener('input', () => {
          caseSearch = srch.value;
          render();
          const newSrch = root.querySelector('#case-search');
          if (newSrch) { newSrch.focus(); newSrch.setSelectionRange(newSrch.value.length, newSrch.value.length); }
        });
      }
      stage.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => openCase(b.dataset.pick)));
      stage.querySelector('#btn-toggle-all').addEventListener('click', () => {
        const nextVal = !allOpen;
        revealedPillars[cur.id] = { c1: nextVal, c2: nextVal, c3: nextVal, c4: nextVal };
        render();
      });
      stage.querySelector('#btn-sim-this').addEventListener('click', () => startQuickDraw(cur.id));
      stage.querySelector('#chk-hide-default').addEventListener('change', e => {
        ST.prefs.hideAnswers = e.target.checked;
        saveState(ST);
      });
      const prevBtn = stage.querySelector('#btn-prev-c');
      const nextBtn = stage.querySelector('#btn-next-c');
      if (prevBtn && prevC) prevBtn.addEventListener('click', () => openCase(prevC.id));
      if (nextBtn && nextC) nextBtn.addEventListener('click', () => openCase(nextC.id));

      stage.querySelectorAll('[data-reveal]').forEach(btn => {
        btn.addEventListener('click', () => {
          const pk = btn.dataset.reveal;
          revealedPillars[cur.id][pk] = !revealedPillars[cur.id][pk];
          render();
        });
      });

      stage.querySelectorAll('.ek-toggle').forEach(btn => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.ek;
          revealedEk[k] = !revealedEk[k];
          render();
        });
      });

      bindRubricGrader(stage, cur, savedScore, false);
    }

    function renderPillarCard(c, key, title, weight, maskPrompt, isOpen, bodyHtml) {
      return `
        <article class="pillar-card${key === 'c3' ? ' pillar-c3' : ''}">
          <div class="pillar-head">
            <h3>${esc(title)} <span class="pillar-weight">${weight} puan</span></h3>
            <button class="btn quiet" data-reveal="${key}" style="min-height:34px;padding:4px 12px;font-size:13px">${isOpen ? '🙈 Gizle' : '👁️ Kontrol Et'}</button>
          </div>
          <div class="pillar-body">
            ${isOpen ? bodyHtml : `
              <div class="pillar-mask">
                <p>${esc(maskPrompt)}</p>
                <button class="btn" data-reveal="${key}">Sesli Söyledim / Gösterdim — Kontrol Et</button>
              </div>
            `}
          </div>
        </article>
      `;
    }

    function renderC1Body(c1) {
      return `
        <div class="reading" style="max-width:none;font-size:16.5px">
          <p><strong>Tanım:</strong> ${esc(c1.tanim)}</p>
          <h4>Etiyoloji ve Risk Faktörleri</h4>
          <ul>${(c1.etiyolojiRisk || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
          <h4>Karakteristik Semptom ve Klinik Bulgular</h4>
          <ul>${(c1.klinikBulgular || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
          <h4>Klinik Seyir, Evreler / Sınıflandırma</h4>
          <ul>${(c1.evrelerSeyir || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
      `;
    }

    function renderC2Body(c2) {
      return `
        <div class="reading" style="max-width:none;font-size:16.5px">
          <h4 style="margin-top:0">Olguya Özgü Anamnez & Kırmızı Bayraklar</h4>
          <ul>${(c2.anamnezRedFlags || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

          <h4>Gerekçeli Fiziksel Değerlendirme Seçimi</h4>
          <ul>
            ${(c2.degerlendirmeSecimi || []).map(d => `<li><strong>${esc(d.yontem)}:</strong> ${esc(d.gerekce)}</li>`).join('')}
          </ul>

          <h4>Özel Ortopedik Testler (Uygulama & Klinik Yorum)</h4>
          ${(c2.ozelTestler || []).map(t => `
            <div class="test-mini">
              <h4>🧪 ${esc(t.ad)}</h4>
              <div class="test-mini-grid">
                <div><b>Hasta Pozisyonu</b>${esc(t.pozisyon)}</div>
                <div><b>Terapist Tutuşu & Manevra</b>${esc(t.tutus)}</div>
                <div><b>Pozitif Bulgu & Yorum</b>${esc(t.pozitifYorum)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    }

    function renderC3Body(c3) {
      return `
        <div class="reading" style="max-width:none;font-size:16.5px">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin-bottom:16px">
            <div style="background:var(--paper);padding:12px 14px;border-radius:var(--r-btn);border:1px solid var(--rule-soft)">
              <strong style="color:var(--accent);font-family:var(--f-head);font-size:14px">Kısa Dönem Hedefler</strong>
              <ul style="margin:6px 0 0">${((c3.hedefler && c3.hedefler.kisa) || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
            <div style="background:var(--paper);padding:12px 14px;border-radius:var(--r-btn);border:1px solid var(--rule-soft)">
              <strong style="color:var(--ok);font-family:var(--f-head);font-size:14px">Uzun Dönem Hedefler</strong>
              <ul style="margin:6px 0 0">${((c3.hedefler && c3.hedefler.uzun) || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
          </div>

          <h4>Faz / Evre Bazlı Tedavi Planı</h4>
          ${(c3.fazlar || []).map(f => `
            <div style="margin-bottom:10px;padding:10px 14px;border-left:3px solid var(--accent);background:var(--paper);border-radius:0 var(--r-btn) var(--r-btn) 0">
              <strong style="font-family:var(--f-head);font-size:15px;color:var(--accent)">${esc(f.faz)}</strong>
              <ul style="margin:6px 0 0">${(f.uygulamalar || []).map(u => `<li>${esc(u)}</li>`).join('')}</ul>
            </div>
          `).join('')}

          ${(c3.kontrendikasyonlar && c3.kontrendikasyonlar.length) ? `
            <div class="contra-box">
              <strong>⚠️ Kesin Kontrendikasyonlar & Güvenlik Sınırları</strong>
              <ul>${c3.kontrendikasyonlar.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
          ` : ''}

          <h4 style="margin-top:20px;color:var(--accent)">🤲 Yatak Başı Uygulama Reçeteleri (Sınavda Birebir Göster!)</h4>
          ${(c3.yatakBasi || []).map((yb, i) => `
            <div class="bedside-card">
              <h4>Uygulama ${i + 1}: ${esc(yb.teknikAdi)}</h4>
              <div class="bedside-grid">
                <div class="bedside-box"><label>1. Hasta Pozisyonu</label><div>${esc(yb.hastaPozisyonu)}</div></div>
                <div class="bedside-box"><label>2. Terapist Pozisyonu & Ergonomi</label><div>${esc(yb.terapistPozisyonu)}</div></div>
                <div class="bedside-box"><label>3. Stabilize Eden El (Sabit El)</label><div>${esc(yb.stabilizasyonEli)}</div></div>
                <div class="bedside-box"><label>4. Hareket / Uygulama Eli</label><div>${esc(yb.hareketEli)}</div></div>
                <div class="bedside-box span-full"><label>5. Hareket Yönlendirmesi, Dozaj & Güvenlik</label><div>${esc(yb.yonlendirmeGuvenlik)}</div></div>
              </div>
            </div>
          `).join('')}

          ${c3.kardesVaryant ? `
            <div class="variant-box">
              <strong>🔀 Kardeş Varyant / Ayırıcı Klinik Kutu: ${esc(c3.kardesVaryant.baslik)}</strong>
              <ul>${(c3.kardesVaryant.icerik || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderC4Body(c4) {
      return `
        <div class="reading" style="max-width:none;font-size:16.5px">
          <div style="background:var(--accent-soft);padding:12px 16px;border-radius:var(--r-btn);margin-bottom:14px">
            <strong style="font-family:var(--f-head);font-size:13.5px;color:var(--accent);display:block;margin-bottom:4px">💬 Hasta Diliyle Örnek Açıklama</strong>
            <em>"${esc(c4.hastaDili)}"</em>
          </div>

          <h4>Dozlanmış Ev Egzersiz Programı</h4>
          ${(c4.evEgzersizleri || []).map(e => `
            <div class="dosage-item">
              <div class="d-name">${esc(e.ad)}</div>
              <span class="d-dose">${esc(e.doz)}</span>
              ${e.not ? `<div class="d-note">${esc(e.not)}</div>` : ''}
            </div>
          `).join('')}

          <h4>Günlük Yaşam Aktiviteleri (GYA) & Ergonomi Uyarlamaları</h4>
          <ul>${(c4.gyaUyarlama || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

          <h4>Semptom Yönetimi ve Tekrarları (Nüksü) Önleme</h4>
          <ul>${(c4.semptomNuks || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
      `;
    }

    /* ---------------- Resmi 0–4 Rubrik Puanlayıcı (Hem Sekme 2 Hem Sekme 4) ---------------- */
    function renderRubricGrader(caseObj, currentVal, mode) {
      const lv = {
        c1: currentVal.c1 != null ? currentVal.c1 : null,
        c2: currentVal.c2 != null ? currentVal.c2 : null,
        c3: currentVal.c3 != null ? currentVal.c3 : null,
        c4: currentVal.c4 != null ? currentVal.c4 : null
      };
      const tot = calcTotal(lv);

      return `
        <div class="rubric-grader" id="rubric-grader-box">
          <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:6px">
            <h3 style="color:var(--accent)">📋 Resmi Değerlendirme Formu (HSBFFR89) — Öz-Puanlama</h3>
            <span class="small muted">Ağırlık × Düzey / 4</span>
          </div>
          <p class="small muted" style="margin:0 0 12px">Dürüst puanla: Yalnızca adını söyledin ama tutuşu gösteremediysen Düzey 1–2 ver; böylece Radar seni doğru yönlendirir.</p>

          ${RUBRIC.criteria.map(cr => {
            const sel = lv[cr.key];
            const pts = sel != null ? (cr.weight * sel / 4) : null;
            const descText = sel != null && cr.levels && cr.levels[sel] ? `Düzey ${sel}: ${cr.levels[sel]}` : 'Bir düzey seç (0–4)...';
            return `
              <div class="rg-row" data-cr="${cr.key}">
                <div class="rg-head">
                  <strong>${cr.no}. ${esc(cr.name)} (${cr.weight} puan)</strong>
                  <span class="pill ${levelTone(sel) === 'none' ? '' : (levelTone(sel) === 'bad' ? 'mid' : levelTone(sel))}" id="rg-pts-${cr.key}">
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
                <div class="rg-desc" id="rg-desc-${cr.key}">${esc(descText)}</div>
              </div>
            `;
          }).join('')}

          <div class="field" style="margin-top:14px">
            <label for="rg-note">Ek Soru / Unuttuğum Nokta / Hoca Uyarısı Notum</label>
            <input type="text" id="rg-note" value="${esc(currentVal.note || '')}" placeholder="Örn: Stabilizasyon elini skapulaya koymayı unuttum, tekrar bak...">
          </div>

          <div class="rg-total-bar">
            <div>
              <div class="small muted">Resmi Form Toplam Notu</div>
              <div class="rg-total-num" id="rg-total-val">${tot != null ? fmtPts(tot) + ' / 100' : '— / 100'}</div>
            </div>
            <div class="row">
              <span class="nb-saved" id="rg-saved-msg">Radara Kaydedildi ✓</span>
              <button type="button" class="btn" id="rg-save-btn">
                ${mode === 'simulator' ? '💾 Simülasyonu Kaydet ve Radara İşle' : '💾 Puanı Kaydet'}
              </button>
            </div>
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

      function refreshTotal() {
        const tot = calcTotal(draft);
        const totEl = box.querySelector('#rg-total-val');
        if (totEl) totEl.textContent = tot != null ? `${fmtPts(tot)} / 100` : '— / 100';
      }

      box.querySelectorAll('.rg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.key;
          const v = +btn.dataset.val;
          draft[k] = v;
          if (isSim) sim.draftLevels[k] = v;

          box.querySelectorAll(`.rg-btn[data-key="${k}"]`).forEach(b => b.classList.toggle('selected', +b.dataset.val === v));
          const cr = critByKey[k];
          const ptsEl = box.querySelector(`#rg-pts-${k}`);
          if (ptsEl) ptsEl.textContent = `${fmtPts(cr.weight * v / 4)} / ${cr.weight} p`;
          const descEl = box.querySelector(`#rg-desc-${k}`);
          if (descEl && cr.levels && cr.levels[v]) descEl.textContent = `Düzey ${v}: ${cr.levels[v]}`;
          refreshTotal();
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
        if (tot == null) {
          alert('Lütfen 4 değerlendirme kriterinin tamamı için 0–4 arası bir düzey seç.');
          return;
        }
        ST.scores[caseObj.id] = {
          c1: draft.c1, c2: draft.c2, c3: draft.c3, c4: draft.c4,
          total: tot,
          note: (draft.note || '').trim(),
          updatedAt: Date.now()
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
        if (isSim) {
          render();
        } else {
          const msg = box.querySelector('#rg-saved-msg');
          if (msg) { msg.classList.add('show'); setTimeout(() => msg.classList.remove('show'), 1800); }
          // Üst şerit ve yan listedeki puanı güncellemek için yeniden çiz
          render();
        }
      });
    }

    /* ============================================================
       SEKME 3: ÖZEL TEST & TUTUŞ MATKAPI + KARIŞTIRILAN ÇİFTLER
       ============================================================ */
    function buildTestQueue() {
      const list = TESTS.filter(t => testRegion === 'all' || t.region === testRegion);
      const retry = list.filter(t => ST.testMastered[t.id] !== 'ok');
      testQueue = (retry.length ? retry : list).slice();
      for (let i = testQueue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [testQueue[i], testQueue[j]] = [testQueue[j], testQueue[i]];
      }
      testFlipped = false;
    }

    function renderTabTestler(stage) {
      const testRegions = ['all', ...Array.from(new Set(TESTS.map(t => t.region)))];
      const okCount = TESTS.filter(t => ST.testMastered[t.id] === 'ok').length;

      stage.innerHTML = `
        <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:var(--s4)">
          <div class="row" style="gap:8px">
            <button class="chip${testSubTab === 'drill' ? ' active' : ''}" data-st="drill">🃏 Aktif Test Kartları (${okCount}/${TESTS.length} oturdu)</button>
            <button class="chip${testSubTab === 'list' ? ' active' : ''}" data-st="list">📋 Tüm Testler Hızlı Liste</button>
            <button class="chip${testSubTab === 'confusions' ? ' active' : ''}" data-st="confusions">🔀 Karıştırılan Çiftler Matrisi (${CONFUSIONS.length})</button>
          </div>
          ${testSubTab === 'drill' ? `<button class="btn quiet" id="btn-reset-tests" style="min-height:34px;padding:4px 12px;font-size:13px">↺ Oturumu Sıfırla</button>` : ''}
        </div>
        <div id="test-sub-body"></div>
      `;

      stage.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => { testSubTab = b.dataset.st; render(); }));
      const rst = stage.querySelector('#btn-reset-tests');
      if (rst) {
        rst.addEventListener('click', () => {
          ST.testMastered = {};
          saveState(ST);
          buildTestQueue();
          render();
        });
      }

      const body = stage.querySelector('#test-sub-body');
      if (testSubTab === 'drill') renderTestDrill(body, testRegions);
      else if (testSubTab === 'list') renderTestList(body, testRegions);
      else renderConfusions(body);
    }

    function renderTestDrill(body, regions) {
      if (!testQueue.length) buildTestQueue();
      const filteredTotal = TESTS.filter(t => testRegion === 'all' || t.region === testRegion).length;
      const filteredOk = TESTS.filter(t => (testRegion === 'all' || t.region === testRegion) && ST.testMastered[t.id] === 'ok').length;
      const cur = testQueue[0];

      body.innerHTML = `
        <div class="filter-bar">
          ${regions.map(rg => `<button class="chip${testRegion === rg ? ' active' : ''}" data-trg="${esc(rg)}">${rg === 'all' ? 'Tüm Bölgeler' : esc(rg)}</button>`).join('')}
        </div>

        ${!cur ? `
          <div class="panel empty">
            <h2>🎉 Bu bölgedeki tüm testler net oturdu!</h2>
            <p>${filteredOk} / ${filteredTotal} özel test tamamlandı.</p>
            <button class="btn" id="btn-drill-again">Tekrar Karıştır ve Çalış</button>
          </div>
        ` : `
          <div class="drill-card">
            <div class="row" style="justify-content:space-between;margin-bottom:8px">
              <span class="osce-badge soft">${esc(cur.region)}</span>
              <span class="small muted">Kuyrukta ${testQueue.length} test · Oturdu: ${filteredOk}/${filteredTotal}</span>
            </div>
            <div class="bar" style="margin-bottom:20px"><i style="width:${filteredTotal ? Math.round(filteredOk / filteredTotal * 100) : 0}%"></i></div>

            <div class="drill-card-front">
              <div class="small muted">Önce zihninde/elinle yap: Hasta pozisyonu + Tutuşun + Pozitif bulgu ne?</div>
              <h2>${esc(cur.name)}</h2>
              <p><strong>Hedef Yapı / Patoloji:</strong> ${esc(cur.target)}</p>
            </div>

            ${!testFlipped ? `
              <div class="flash-actions">
                <button class="btn" id="btn-flip-test">🤲 Pozisyonu, Tutuşu & Pozitif Bulguyu Göster</button>
              </div>
            ` : `
              <div class="drill-reveal-grid">
                <div class="drill-box"><b>1. Hasta Pozisyonu</b><div>${esc(cur.patientPos)}</div></div>
                <div class="drill-box"><b>2. Terapist Tutuşu & Uygulama Manevrası</b><div>${esc(cur.therapistGrip)}</div></div>
                <div class="drill-box"><b>3. Pozitif Bulgu & Klinik Yorumu</b><div>${esc(cur.positiveSign)}</div></div>
                <div class="drill-box pitfall"><b>⚠️ Sınavda Yapılan Klasik Hata / Püf Nokta</b><div>${esc(cur.examPitfall)}</div></div>
              </div>
              <div class="flash-actions">
                <button class="btn quiet" id="btn-test-retry">🔁 Karıştırıyorum (Tekrar Gelsin)</button>
                <button class="btn" id="btn-test-ok">✅ Net Oturdu</button>
              </div>
            `}
          </div>
        `}
      `;

      body.querySelectorAll('[data-trg]').forEach(b => b.addEventListener('click', () => {
        testRegion = b.dataset.trg;
        buildTestQueue();
        render();
      }));

      const again = body.querySelector('#btn-drill-again');
      if (again) again.addEventListener('click', () => { buildTestQueue(); render(); });

      const flipBtn = body.querySelector('#btn-flip-test');
      if (flipBtn) flipBtn.addEventListener('click', () => { testFlipped = true; render(); });

      const retryBtn = body.querySelector('#btn-test-retry');
      if (retryBtn && cur) {
        retryBtn.addEventListener('click', () => {
          ST.testMastered[cur.id] = 'retry';
          saveState(ST);
          const item = testQueue.shift();
          const insertAt = Math.min(testQueue.length, 3);
          testQueue.splice(insertAt, 0, item);
          testFlipped = false;
          render();
        });
      }

      const okBtn = body.querySelector('#btn-test-ok');
      if (okBtn && cur) {
        okBtn.addEventListener('click', () => {
          ST.testMastered[cur.id] = 'ok';
          saveState(ST);
          testQueue.shift();
          testFlipped = false;
          render();
        });
      }
    }

    function renderTestList(body, regions) {
      const list = TESTS.filter(t => testRegion === 'all' || t.region === testRegion);
      body.innerHTML = `
        <div class="filter-bar">
          ${regions.map(rg => `<button class="chip${testRegion === rg ? ' active' : ''}" data-lrg="${esc(rg)}">${rg === 'all' ? 'Tüm Bölgeler (' + TESTS.length + ')' : esc(rg)}</button>`).join('')}
        </div>
        <div class="panel">
          ${list.map(t => `
            <div class="test-mini">
              <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
                <h4 style="margin:0">${esc(t.name)} <span class="small muted" style="font-weight:500">· ${esc(t.target)}</span></h4>
                <span class="osce-badge ${ST.testMastered[t.id] === 'ok' ? 'ok' : 'soft'}">${esc(t.region)}${ST.testMastered[t.id] === 'ok' ? ' ✓' : ''}</span>
              </div>
              <div class="test-mini-grid">
                <div><b>Hasta Pozisyonu</b>${esc(t.patientPos)}</div>
                <div><b>Terapist Tutuşu</b>${esc(t.therapistGrip)}</div>
                <div><b>Pozitif Bulgu</b>${esc(t.positiveSign)}</div>
                <div><b>⚠️ Püf Nokta</b>${esc(t.examPitfall)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
      body.querySelectorAll('[data-lrg]').forEach(b => b.addEventListener('click', () => { testRegion = b.dataset.lrg; render(); }));
    }

    function renderConfusions(body) {
      const cRegs = ['all', ...Array.from(new Set(CONFUSIONS.map(x => x.region)))];
      const list = CONFUSIONS.filter(x => confRegion === 'all' || x.region === confRegion);
      body.innerHTML = `
        <div class="filter-bar">
          ${cRegs.map(rg => `<button class="chip${confRegion === rg ? ' active' : ''}" data-crg="${esc(rg)}">${rg === 'all' ? 'Tüm Matrisler (' + CONFUSIONS.length + ')' : esc(rg)}</button>`).join('')}
        </div>
        ${list.map(cf => `
          <div class="panel" style="margin-bottom:var(--s4)">
            <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:6px">
              <h3 style="color:var(--accent)">${esc(cf.title)}</h3>
              <span class="osce-badge soft">${esc(cf.region)}</span>
            </div>
            ${cf.subtitle ? `<p class="small muted" style="margin:0 0 12px">${esc(cf.subtitle)}</p>` : ''}
            <div class="radar-wrap">
              <table class="radar-table">
                <thead><tr>${(cf.columns || []).map(col => `<th>${esc(col)}</th>`).join('')}</tr></thead>
                <tbody>
                  ${(cf.rows || []).map(row => `<tr>${row.map((cell, ci) => `<td style="${ci === 0 ? 'font-weight:700;color:var(--ink)' : 'font-family:var(--f-read)'}">${esc(cell)}</td>`).join('')}</tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `).join('')}
      `;
      body.querySelectorAll('[data-crg]').forEach(b => b.addEventListener('click', () => { confRegion = b.dataset.crg; render(); }));
    }

    /* ============================================================
       SEKME 4: CANLI 8 DAKİKALIK OSCE SINAV SİMÜLATÖRÜ
       ============================================================ */
    function renderTabSimulator(stage) {
      if (sim.phase === 'setup') {
        const hist = ST.simHistory || [];
        stage.innerHTML = `
          <div class="panel" style="margin-bottom:var(--s4)">
            <span class="osce-badge">Canlı Sözlü + Uygulama Provası</span>
            <h2 style="margin-top:8px">🎯 8 Dakikalık OSCE Sınav Simülatörü</h2>
            <p class="lede" style="font-size:16px;margin-top:6px">
              Sınav odasında olduğu gibi ekrana yalnızca <strong>Olgu Adı ve Klinik Senaryo</strong> gelir. Önce yüksek sesle anlat ve elinle/yastıkla uygula; süre bitince resmi <strong>HSBFFR89 (20-25-35-20)</strong> formuyla kendini puanla.
            </p>

            <div class="form-grid" style="margin-top:20px">
              <div class="field">
                <label for="sim-pool">Çekiliş Havuzu</label>
                <select id="sim-pool">
                  <option value="all"${sim.pool === 'all' ? ' selected' : ''}>Tüm 18 Olgu (Tam Sınav)</option>
                  <option value="t1"${sim.pool === 't1' ? ' selected' : ''}>Yalnızca Tier 1 Çekirdek (10 Olgu)</option>
                  <option value="weak"${sim.pool === 'weak' ? ' selected' : ''}>Zayıf / Çalışılmamış Olgular (&lt;85)</option>
                </select>
              </div>
              <div class="field">
                <label for="sim-dur">Süre Modu</label>
                <select id="sim-dur">
                  <option value="480:60"${sim.modeSec === 480 ? ' selected' : ''}>Resmi OSCE — 1 dk Hazırlık + 7 dk Sınav</option>
                  <option value="300:0"${sim.modeSec === 300 ? ' selected' : ''}>Hızlı Tur — 5 dk Direkt Başla</option>
                  <option value="0:0"${sim.modeSec === 0 ? ' selected' : ''}>Süresiz Serbest Prova</option>
                </select>
              </div>
              <div class="field">
                <label for="sim-pick-case">Veya Belirli Olgu Seç (İsteğe Bağlı)</label>
                <select id="sim-pick-case">
                  <option value="">🎲 Rastgele Kura Çek</option>
                  ${CASES.map(c => `<option value="${c.id}">#${c.num} ${esc(c.shortTitle || c.title)} (T${c.tier})</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="row" style="margin-top:20px">
              <button class="btn" id="btn-sim-start" style="font-size:16px;padding:12px 24px">🎲 Olgu Kurası Çek ve Sınavı Başlat</button>
            </div>
          </div>

          <div class="panel">
            <div class="row" style="justify-content:space-between;align-items:baseline;margin-bottom:12px">
              <h3>Simülasyon Geçmişin (${hist.length} deneme)</h3>
              ${hist.length ? `<button class="btn quiet" id="btn-clear-hist" style="min-height:32px;padding:3px 10px;font-size:12.5px">Geçmişi Temizle</button>` : ''}
            </div>
            ${!hist.length ? `<p class="muted" style="margin:0">Henüz canlı simülasyon yapmadın. En az 5 kör çekiliş hedefle!</p>` : `
              <div class="radar-wrap">
                <table class="radar-table">
                  <thead><tr><th>Saat</th><th>Olgu</th><th>C1/C2/C3/C4</th><th>Süre</th><th>Not</th></tr></thead>
                  <tbody>
                    ${hist.map(h => `
                      <tr>
                        <td class="small muted">${fmtTimeShort(h.at)}</td>
                        <td><strong>${esc(h.caseTitle)}</strong>${h.usedHint ? ' <span class="osce-badge warn" style="font-size:10px">İpucu</span>' : ''}${h.note ? `<div class="small muted">${esc(h.note)}</div>` : ''}</td>
                        <td class="small">${h.levels.c1}/${h.levels.c2}/${h.levels.c3}/${h.levels.c4}</td>
                        <td class="small muted">${fmtClock(h.secondsUsed || 0)}</td>
                        <td><span class="radar-cell ${scoreTone(h.score)}">${fmtPts(h.score)}</span></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>
        `;

        stage.querySelector('#sim-pool').addEventListener('change', e => { sim.pool = e.target.value; });
        stage.querySelector('#sim-dur').addEventListener('change', e => {
          const [mSec, pSec] = e.target.value.split(':').map(Number);
          sim.modeSec = mSec;
          sim.prepSec = pSec;
        });
        stage.querySelector('#btn-sim-start').addEventListener('click', () => {
          const specific = stage.querySelector('#sim-pick-case').value || null;
          startQuickDraw(specific);
        });
        const clr = stage.querySelector('#btn-clear-hist');
        if (clr) {
          clr.addEventListener('click', () => {
            if (confirm('Simülasyon geçmişi silinsin mi? (Radar puanların korunur)')) {
              ST.simHistory = [];
              saveState(ST);
              render();
            }
          });
        }
        return;
      }

      const c = sim.caseObj;
      if (sim.phase === 'running') {
        const paceIdx = getSimPacingIndex();
        stage.innerHTML = `
          <div class="panel">
            <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:14px">
              <div>
                <span class="osce-badge ${c.tier === 1 ? 't1' : 't2'}">Sınav Kurası · Tier ${c.tier} · ${esc(c.region)}</span>
                <h2 style="margin-top:6px">Olgu #${c.num}: ${esc(c.title)}</h2>
              </div>
              <div style="text-align:right">
                <div class="sim-clock${sim.modeSec > 0 && sim.remainingSec <= 60 ? ' urgent' : ''}" id="sim-clock-val">
                  ${sim.modeSec > 0 ? fmtClock(sim.remainingSec) : fmtClock(sim.elapsedSec)}
                </div>
                <div class="small muted">${sim.modeSec > 0 ? 'Kalan süre' : 'Geçen süre'}</div>
              </div>
            </div>

            <div class="vignette-card">
              <small>📋 Hocanın Verdiği Olgu</small>
              ${esc(c.vignette)}
            </div>

            <div class="notice info" style="margin:0 0 12px;font-size:14.5px">
              <strong>Şu anki odak:</strong> <span id="sim-phase-label">Sesli anlat ve ellerinle pozisyon/tutuş göster!</span>
            </div>

            <div class="phase-track">
              <div class="phase-step${paceIdx === 1 ? ' active' : paceIdx > 1 ? ' done' : ''}">1. Hastalık (20p)<br><small>~1 dk</small></div>
              <div class="phase-step${paceIdx === 2 ? ' active' : paceIdx > 2 ? ' done' : ''}">2. Değerl. & Test (25p)<br><small>~1.5 dk</small></div>
              <div class="phase-step${paceIdx === 3 ? ' active' : paceIdx > 3 ? ' done' : ''}">3. Plan & Uygulama (35p)<br><small>~3 dk ★</small></div>
              <div class="phase-step${paceIdx === 4 ? ' active' : ''}">4. Ev Programı (20p)<br><small>~1.5 dk</small></div>
            </div>

            <div class="blank-cues">
              <div class="blank-cue">
                <h4>1. Hastalık Bilgisi (20p)</h4>
                <ul><li>Tanım?</li><li>Etiyoloji & Risk faktörleri?</li><li>Karakteristik bulgular & Evreler?</li></ul>
              </div>
              <div class="blank-cue">
                <h4>2. Değerlendirme (25p)</h4>
                <ul><li>Anamnez & Kırmızı bayraklar?</li><li>Ölçüm seçimi & gerekçesi?</li><li>2–3 Özel test: Pozisyon + Tutuş + Pozitif bulgu?</li></ul>
              </div>
              <div class="blank-cue" style="border-color:var(--accent)">
                <h4>3. Plan & Uygulama (35p ★)</h4>
                <ul><li>Kısa/uzun hedefler & fazlar?</li><li>Kontrendikasyonlar / yasaklar?</li><li>Hasta & terapist pozisyonu?</li><li>Stabilizasyon eli + Hareket eli + Güvenlik?</li></ul>
              </div>
              <div class="blank-cue">
                <h4>4. Eğitim & Ev Programı (20p)</h4>
                <ul><li>Hasta diliyle açıklama?</li><li>Dozlanmış ev egzersizi (set×tekrar×süre)?</li><li>GYA uyarlaması & nüks önleme?</li></ul>
              </div>
            </div>

            ${sim.usedHint ? `
              <div class="notice" style="margin:12px 0">
                <strong>💡 Acil İpucu (Kullanıldı):</strong> ${esc(c.hint)}
              </div>
            ` : ''}

            ${sim.askedEk ? `
              <div class="ek-soru" style="border-color:var(--accent);background:var(--accent-soft)">
                <div class="small" style="font-weight:700;color:var(--accent);text-transform:uppercase;margin-bottom:4px">🎤 Hoca Sürpriz Ek Soru Soruyor:</div>
                <p class="ek-q" style="margin:0">${esc(sim.askedEk.soru)}</p>
                <div class="small muted" style="margin-top:6px">Önce sesli yanıtla; model cevabı puanlama ekranında açılacak.</div>
              </div>
            ` : ''}

            <div class="row" style="justify-content:space-between;margin-top:20px">
              <div class="row">
                <button class="btn quiet" id="btn-sim-pause">${sim.paused ? '▶ Devam Et' : '⏸ Duraklat'}</button>
                <button class="btn quiet" id="btn-sim-hint" ${sim.usedHint ? 'disabled' : ''}>💡 Acil İpucu</button>
                <button class="btn ghost" id="btn-sim-ek">🎤 Hoca Ek Sorusu Çek</button>
              </div>
              <div class="row">
                <button class="btn quiet" id="btn-sim-cancel">İptal</button>
                <button class="btn" id="btn-sim-finish">✅ Bitir & Resmi Formla Puanla</button>
              </div>
            </div>
          </div>
        `;

        updateClockDom();
        stage.querySelector('#btn-sim-pause').addEventListener('click', () => { sim.paused = !sim.paused; render(); });
        stage.querySelector('#btn-sim-hint').addEventListener('click', () => { sim.usedHint = true; render(); });
        stage.querySelector('#btn-sim-ek').addEventListener('click', () => {
          const list = c.ekSorular || [];
          if (list.length) sim.askedEk = list[Math.floor(Math.random() * list.length)];
          render();
        });
        stage.querySelector('#btn-sim-cancel').addEventListener('click', () => { clearActiveTimer(); sim.phase = 'setup'; render(); });
        stage.querySelector('#btn-sim-finish').addEventListener('click', () => { clearActiveTimer(); sim.phase = 'grading'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
        return;
      }

      // GRADING PHASE
      stage.innerHTML = `
        <div class="panel" style="margin-bottom:var(--s4)">
          <div class="row" style="justify-content:space-between;align-items:baseline">
            <div>
              <span class="osce-badge ok">Sınav Bitti · Süre: ${fmtClock(sim.elapsedSec)}${sim.usedHint ? ' · İpucu Kullanıldı' : ''}</span>
              <h2 style="margin-top:6px">Olgu #${c.num}: ${esc(c.title)} — Resmi Form Değerlendirmesi</h2>
            </div>
            <button class="btn quiet" id="btn-sim-new">🎲 Yeni Kura Çek</button>
          </div>
          <p class="small muted" style="margin:6px 0 0">Aşağıdan model cevabı kontrol et, ardından resmi <strong>HSBFFR89</strong> rubriğiyle kendi performansını 0–4 arası puanla.</p>
        </div>

        ${sim.askedEk ? `
          <div class="panel" style="margin-bottom:var(--s4);border-color:var(--accent)">
            <h3 style="color:var(--accent);margin-bottom:8px">🎤 Sorulan Hoca Ek Sorusu & Model Cevabı</h3>
            <p style="font-weight:650;margin:0 0 8px">${esc(sim.askedEk.soru)}</p>
            <div class="ek-a" style="margin:0">${esc(sim.askedEk.cevap)}</div>
          </div>
        ` : ''}

        ${renderRubricGrader(c, Object.assign({}, sim.draftLevels, { note: sim.draftNote }), 'simulator')}

        <div class="section-title" style="margin-top:32px">
          <h2>Model Cevap Karşılaştırması</h2>
          <span class="small muted">Eksik bıraktığın adımları hemen kontrol et</span>
        </div>
        ${renderPillarCard(c, 'c1', '1. Hastalık Bilgisi', 20, '', true, renderC1Body(c.c1))}
        ${renderPillarCard(c, 'c2', '2. Fizyoterapi Değerlendirmesi & Özel Testler', 25, '', true, renderC2Body(c.c2))}
        ${renderPillarCard(c, 'c3', '3. FTR Planlama ve Uygulama Becerisi ★', 35, '', true, renderC3Body(c.c3))}
        ${renderPillarCard(c, 'c4', '4. Hasta Eğitimi, Ev Programı & GYA', 20, '', true, renderC4Body(c.c4))}
      `;

      stage.querySelector('#btn-sim-new').addEventListener('click', () => startQuickDraw(null));
      bindRubricGrader(stage, c, Object.assign({}, sim.draftLevels, { note: sim.draftNote }), true);
    }

    // Başlangıçta doğrudan simulator istendiyse veya olgu istendiyse render et
    render();
  }

  window.ORTO_UYGULAMA_UI = {
    render: renderStudio
  };
})();
