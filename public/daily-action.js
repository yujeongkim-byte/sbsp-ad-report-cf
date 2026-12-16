/* ============================================================
   데일리 리포트 - 키워드 액션 분석 (SP 타겟팅 일별 데이터 기준)
   - index.html 맨 아래에서 /daily-report.js 다음 줄에 <script src="/daily-action.js"></script> 한 줄만 추가하면 동작한다.
   - daily-report.js 는 건드리지 않는다. #drDash 가 다시 그려질 때마다 맨 아래에 섹션을 붙인다.
   - 기준일(#drBase)부터 거슬러 올라가 N일 합계로 유형(스타/낭비/고비용/가능성/데이터부족)을 판정한다.
   ============================================================ */
(function () {
  'use strict';
  if (window.__dailyActionLoaded) return;
  window.__dailyActionLoaded = true;

  const mount = document.getElementById('drDash');
  if (!mount) return;

  const TARGET_ROAS = 1.5;
  const OPTIONS = ['', '입찰가 10% 인상', '입찰가 15% 인상', '입찰가 20% 인상', '입찰가 10% 인하', '입찰가 20% 인하', '입찰가 30% 인하', '일시정지', '부정키워드 추가', '매치타입 변경', '유지', '예산 증액'];
  const LS = 'sbsp_action_memo_daily';
  const TYPE_ORDER = { '⭐ 스타': 0, '🔴 낭비': 1, '🟡 고비용': 2, '🔵 가능성': 3, '⚪ 데이터부족': 4 };
  const st = { windowDays: 7, type: 'all', q: '', rows: null, ver: null, base: null, start: null };

  /* ---------------- 스타일 ---------------- */
  const style = document.createElement('style');
  style.textContent = `
  #dActTable th:nth-child(1), #dActTable td:nth-child(1){ position:sticky; left:0; width:110px; min-width:110px; max-width:110px; background:#fff; z-index:3; }
  #dActTable th:nth-child(2), #dActTable td:nth-child(2){ position:sticky; left:110px; width:260px; min-width:260px; max-width:260px; overflow:hidden; text-overflow:ellipsis; background:#fff; z-index:3; box-shadow:2px 0 0 #e3e7ee; }
  #dActTable thead th:nth-child(1), #dActTable thead th:nth-child(2){ background:#f8f9fc; z-index:7; cursor:default; }
  #dActTable thead th{ cursor:default; }
  #dActTable tbody tr:hover td:nth-child(-n+2){ background:#f8faff; }
  #dActTable tbody td.act-low{ background:#fde2ea !important; }
  #dActTable td.cut{ max-width:220px; overflow:hidden; text-overflow:ellipsis; }
  `;
  document.head.appendChild(style);

  /* ---------------- 유틸 ---------------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const int = (v) => Math.round(v).toLocaleString('en-US');
  const usd = (v) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (v) => (v * 100).toFixed(2) + '%';
  const rx = (v) => v.toFixed(2) + 'x';
  function addDays(dateKey, n) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const x = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
    return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
  }
  const memoLoad = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { return {}; } };
  const memoSave = (o) => { try { localStorage.setItem(LS, JSON.stringify(o)); } catch (e) {} };

  const asinOf = (t) => (String(t || '').split(/[^A-Za-z0-9]+/).find((p) => /^B0[A-Z0-9]{8}$/i.test(p)) || '').toUpperCase();
  function productOf(campaign, adgroup) {
    const map = (typeof ASIN_TO_CODE !== 'undefined' && ASIN_TO_CODE) || {};
    const a = asinOf(adgroup) || asinOf(campaign);
    if (a) return map[a] || a;
    return /bundle/i.test(campaign) ? 'Bundle' : '-';
  }

  function classify(a) {
    const roas = a.roas;
    let type = '⚪ 데이터부족', judge = '데이터 더 수집';
    if (roas >= TARGET_ROAS && a.orders >= 2) { type = '⭐ 스타'; judge = '입찰가 인상 추천'; }
    else if (roas < TARGET_ROAS && a.clicks >= 10 && a.orders === 0) { type = '🔴 낭비'; judge = '즉시 정지 + 부정키워드'; }
    else if (roas < TARGET_ROAS && a.clicks >= 10) { type = '🟡 고비용'; judge = '입찰가 인하 추천'; }
    else if ((roas >= TARGET_ROAS * 0.67 && roas < TARGET_ROAS) || a.clicks >= 5) { type = '🔵 가능성'; judge = '유지 + 검색어 확인'; }
    return { type, judge };
  }

  /* ---------------- 데이터 ---------------- */
  async function loadRows() {
    const res = await fetch('/daily-data?days=120', { cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `불러오기 실패 (${res.status})`);
    const rows = [];
    (body.days || []).forEach((d) => {
      if (d.kind !== 'sp_targeting') return;
      (d.rows || []).forEach((r) => rows.push(Object.assign({ date: d.date }, r)));
    });
    st.rows = rows;
  }

  function compute() {
    const rows = st.rows || [];
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    const sel = document.getElementById('drBase');
    const base = (sel && sel.value && dates.includes(sel.value)) ? sel.value : dates[dates.length - 1];
    if (!base) return { list: [], base: null, start: null };
    const start = addDays(base, -(st.windowDays - 1));
    const map = new Map();
    rows.forEach((r) => {
      if (r.date < start || r.date > base) return;
      const key = [r.campaign, r.adgroup, r.targeting, r.match].join('␟');
      let g = map.get(key);
      if (!g) { g = { key, ref: r, impressions: 0, clicks: 0, spend: 0, sales: 0, orders: 0 }; map.set(key, g); }
      g.impressions += r.impr || 0; g.clicks += r.clicks || 0; g.spend += r.spend || 0; g.sales += r.sales || 0; g.orders += r.orders || 0;
    });
    const list = [...map.values()].map((g) => {
      g.ctr = g.impressions ? g.clicks / g.impressions : 0;
      g.cpc = g.clicks ? g.spend / g.clicks : 0;
      g.cvr = g.clicks ? g.orders / g.clicks : 0;
      g.roas = g.spend ? g.sales / g.spend : 0;
      g.acos = g.sales ? g.spend / g.sales : 0;
      const c = classify(g);
      g.type = c.type; g.judge = c.judge;
      return g;
    });
    return { list, base, start };
  }

  /* ---------------- 화면 ---------------- */
  function buildSection() {
    const sec = document.createElement('section');
    sec.className = 'block';
    sec.id = 'dActSection';
    sec.innerHTML = `
      <h2>키워드 액션 분석 <span class="sub" id="dActSub">(SP · ROAS 목표 ${TARGET_ROAS} 기준)</span></h2>
      <div class="table-card">
        <div class="table-toolbar">
          <select id="dActWin">
            ${[1, 3, 7, 14].map((n) => `<option value="${n}" ${n === st.windowDays ? 'selected' : ''}>${n === 1 ? '기준일 하루' : '최근 ' + n + '일 합계'}</option>`).join('')}
          </select>
          <select id="dActType">
            <option value="all">유형 전체</option>
            ${Object.keys(TYPE_ORDER).map((t) => `<option ${t === st.type ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
          <input type="search" id="dActSearch" placeholder="키워드 검색..." value="${esc(st.q)}">
          <span class="table-count" id="dActCount"></span>
        </div>
        <div class="table-scroll">
          <table id="dActTable">
            <thead><tr>
              <th class="left">유형</th><th class="left">키워드</th><th class="left">매치타입</th><th class="left">제품</th>
              <th class="left">캠페인명</th><th class="left">광고그룹</th>
              <th>노출수</th><th>클릭수</th><th>CTR</th><th>CPC</th><th>광고비</th><th>오더수</th>
              <th>CVR</th><th>매출</th><th>ROAS</th><th>ACOS</th>
              <th class="left">판단</th><th class="left">액션/메모</th><th class="left">성과기간</th>
            </tr></thead>
            <tbody id="dActBody"></tbody>
          </table>
        </div>
        <div class="legend">ROAS 1.0 미만(광고비 발생) 키워드는 키워드 셀이 핑크로 표시됩니다. 매출은 클릭 후 7일 기준이라 최근 1~2일은 더 오를 수 있습니다. 액션/메모는 현재 이 브라우저에만 저장됩니다.</div>
      </div>`;
    return sec;
  }

  function paint() {
    const body = document.getElementById('dActBody');
    if (!body) return;
    const { list, base, start } = compute();
    st.base = base; st.start = start;
    const period = base ? (st.windowDays === 1 ? base : `${start}~${base}`) : '';
    const sub = document.getElementById('dActSub');
    if (sub) sub.textContent = `(SP · ROAS 목표 ${TARGET_ROAS} 기준 · ${period || '데이터 없음'})`;
    const q = st.q.trim().toLowerCase();
    const filtered = list
      .filter((g) => (st.type === 'all' || g.type === st.type) && (!q || String(g.ref.targeting || '').toLowerCase().includes(q)))
      .sort((a, b) => (TYPE_ORDER[a.type] - TYPE_ORDER[b.type]) || (b.orders - a.orders) || (b.spend - a.spend));
    document.getElementById('dActCount').textContent = `${filtered.length.toLocaleString()}개 (상위 300개 표시)`;
    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="19" class="empty-note">데이터가 없습니다</td></tr>';
      return;
    }
    const memo = memoLoad();
    body.innerHTML = filtered.slice(0, 300).map((g) => {
      const r = g.ref, mk = `${base}|${st.windowDays}|${g.key}`, v = memo[mk] || '';
      const opts = OPTIONS.map((o) => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${o || '-'}</option>`).join('');
      const low = (g.spend > 0 && g.roas < 1) ? 'act-low' : '';
      return `<tr>
        <td class="left">${g.type}</td>
        <td class="left ${low}" title="${esc(r.targeting)}">${esc(r.targeting)}</td>
        <td class="left">${esc(r.match || '-')}</td>
        <td class="left">${esc(productOf(r.campaign, r.adgroup))}</td>
        <td class="left cut" title="${esc(r.campaign)}">${esc(r.campaign)}</td>
        <td class="left cut" title="${esc(r.adgroup)}">${esc(r.adgroup)}</td>
        <td>${int(g.impressions)}</td><td>${int(g.clicks)}</td><td>${pct(g.ctr)}</td><td>${usd(g.cpc)}</td>
        <td>${usd(g.spend)}</td><td>${int(g.orders)}</td><td>${pct(g.cvr)}</td><td>${usd(g.sales)}</td>
        <td>${rx(g.roas)}</td><td>${pct(g.acos)}</td>
        <td class="left">${g.judge}</td>
        <td class="left"><select class="d-act-memo" data-k="${esc(mk)}">${opts}</select></td>
        <td class="left">${esc(period)}</td>
      </tr>`;
    }).join('');
  }

  /* ---------------- 붙이기 ---------------- */
  let busy = false;
  async function ensure() {
    if (busy) return;
    if (mount.querySelector('#dActSection') || !mount.querySelector('.dr-bar')) return;
    busy = true;
    try {
      const ver = (document.getElementById('drStored') || {}).textContent || '';
      if (st.rows === null || st.ver !== ver) { await loadRows(); st.ver = ver; }
      if (mount.querySelector('#dActSection') || !mount.querySelector('.dr-bar')) return;
      const sec = buildSection();
      mount.appendChild(sec);
      sec.querySelector('#dActWin').addEventListener('change', (e) => { st.windowDays = Number(e.target.value); paint(); });
      sec.querySelector('#dActType').addEventListener('change', (e) => { st.type = e.target.value; paint(); });
      sec.querySelector('#dActSearch').addEventListener('input', (e) => { st.q = e.target.value; paint(); });
      sec.querySelector('#dActBody').addEventListener('change', (e) => {
        const s = e.target.closest('.d-act-memo'); if (!s) return;
        const m = memoLoad(); if (s.value) m[s.dataset.k] = s.value; else delete m[s.dataset.k];
        memoSave(m);
      });
      paint();
    } catch (err) {
      console.warn('키워드 액션 분석을 그리지 못했습니다', err);
    } finally {
      busy = false;
    }
  }

  new MutationObserver(() => { ensure(); }).observe(mount, { childList: true });
  ensure();
})();
