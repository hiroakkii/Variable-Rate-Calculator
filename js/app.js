/* 住宅ローン金利シミュレーター UI */
(function () {
  'use strict';
  const L = window.LoanCalc;
  const $ = (id) => document.getElementById(id);

  const state = {
    rateChanges: [
      { y: 2, m: 0, rate: 0.75 },
      { y: 4, m: 0, rate: 1.25 },
      { y: 7, m: 0, rate: 2.0 },
      { y: 12, m: 0, rate: 2.5 },
    ],
    prepayments: [],
    view: 'year',
    result: null,
    params: null,
  };

  // ---------- 書式 ----------
  const yen = (v) => `${Math.round(v).toLocaleString('ja-JP')}円`;
  const man = (v) => {
    const m = v / 10000;
    return `${m.toLocaleString('ja-JP', { maximumFractionDigits: m >= 100 ? 0 : 1 })}万円`;
  };
  const pct = (v) => `${Number(v).toLocaleString('ja-JP', { maximumFractionDigits: 3 })}%`;
  const signed = (v, fmt = yen) => (v > 0 ? `+${fmt(v)}` : v < 0 ? `−${fmt(-v)}` : `±0円`);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function startDate() {
    const v = $('start').value || '2027-01';
    const [y, m] = v.split('-').map(Number);
    return { y, m };
  }
  /** k回目の返済年月 */
  function dateOf(k) {
    const s = startDate();
    const idx = s.y * 12 + (s.m - 1) + (k - 1);
    return `${Math.floor(idx / 12)}年${(idx % 12) + 1}月`;
  }
  /** k回目が借入から何年何ヶ月後か */
  function elapsedOf(k) {
    const e = k - 1;
    const y = Math.floor(e / 12);
    const m = e % 12;
    if (y === 0) return `${m}ヶ月後`;
    return m ? `${y}年${m}ヶ月後` : `${y}年後`;
  }
  /** 月数を「○年○ヶ月」に */
  function span(months) {
    const y = Math.floor(months / 12);
    const m = months % 12;
    return y ? (m ? `${y}年${m}ヶ月` : `${y}年`) : `${m}ヶ月`;
  }
  const whenCell = (k) => `第${k}回<span class="sub">${dateOf(k)}（${elapsedOf(k)}）</span>`;

  // ---------- 入力 ----------
  const num = (id, d = 0) => {
    const v = parseFloat($(id).value);
    return isFinite(v) ? v : d;
  };
  const rateType = () => document.querySelector('input[name="rateType"]:checked').value;

  function getParams() {
    const months = Math.max(1, Math.round(num('years', 35) * 12));
    const variable = rateType() === 'variable';
    return {
      principal: Math.max(0, num('principal') * 10000),
      months,
      method: $('method').value,
      initialRate: num('initialRate'),
      applyRules: variable && $('applyRules').checked,
      rateChanges: variable
        ? state.rateChanges
            .filter((c) => isFinite(c.rate) && c.rate !== '')
            .map((c) => ({ month: (c.y || 0) * 12 + (c.m || 0) + 1, rate: Number(c.rate) }))
        : [],
      prepayments: state.prepayments
        .filter((x) => x.amount > 0)
        .map((x) => ({
          month: (x.y || 0) * 12 + (x.m || 0) + 1,
          amount: Math.round(x.amount * 10000),
          type: x.type === 'shorten' ? 'shorten' : 'reduce',
        })),
    };
  }

  function renderEditTable(tbodyId, list, fields, emptyText) {
    const tb = $(tbodyId).querySelector('tbody');
    if (!list.length) {
      tb.innerHTML = `<tr class="empty"><td colspan="${fields.length + 1}">${emptyText}</td></tr>`;
      return;
    }
    tb.innerHTML = list
      .map(
        (row, i) =>
          `<tr>${fields
            .map(
              (f) =>
                f.options
                  ? `<td><select aria-label="${f.label}" data-i="${i}" data-k="${f.key}">${f.options
                      .map(([v, t]) => `<option value="${v}"${(row[f.key] || f.options[0][0]) === v ? ' selected' : ''}>${t}</option>`)
                      .join('')}</select></td>`
                  : `<td><input type="number" aria-label="${f.label}" data-i="${i}" data-k="${f.key}" min="${f.min ?? 0}" ${f.max != null ? `max="${f.max}"` : ''} step="${f.step}" value="${row[f.key]}"></td>`
            )
            .join('')}<td><button type="button" class="icon-btn" data-del="${i}" aria-label="削除">×</button></td></tr>`
      )
      .join('');
  }
  const RATE_FIELDS = [
    { key: 'y', label: '経過年', step: 1 },
    { key: 'm', label: 'ヶ月', step: 1, max: 11 },
    { key: 'rate', label: '金利(%)', step: 0.001 },
  ];
  const PRE_FIELDS = [
    { key: 'y', label: '経過年', step: 1 },
    { key: 'm', label: 'ヶ月', step: 1, max: 11 },
    { key: 'amount', label: '金額(万円)', step: 'any' },
    { key: 'type', label: '方式', options: [['reduce', '軽減型'], ['shorten', '短縮型']] },
  ];
  function renderRateTable() {
    renderEditTable('rateTable', state.rateChanges, RATE_FIELDS, '金利変更なし（当初金利のまま）');
  }
  function renderPreTable() {
    renderEditTable('preTable', state.prepayments, PRE_FIELDS, '繰上返済なし');
  }
  function bindEditTable(tableId, list, rerender) {
    const table = $(tableId);
    table.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.i == null) return;
      if (t.tagName === 'SELECT') {
        list()[t.dataset.i][t.dataset.k] = t.value;
      } else {
        const v = parseFloat(t.value);
        list()[t.dataset.i][t.dataset.k] = isFinite(v) ? v : 0;
      }
      schedule();
    });
    table.addEventListener('click', (e) => {
      const b = e.target.closest('[data-del]');
      if (!b) return;
      list().splice(Number(b.dataset.del), 1);
      rerender();
      schedule();
    });
  }

  // ---------- 計算と描画 ----------
  let timer = 0;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(update, 120);
  }

  function update() {
    const variable = rateType() === 'variable';
    $('variableOnly').hidden = !variable;
    const annuity = $('method').value === 'annuity';
    $('applyRules').disabled = !annuity;
    $('rulesHint').textContent = annuity
      ? '元利均等返済のみ適用されます。'
      : '元金均等返済では5年ルール・125%ルールは適用されません（金利変更がすぐ返済額に反映されます）。';

    const params = getParams();
    state.params = params;
    if (!(params.principal > 0)) return;
    const result = L.simulate(params);
    state.result = result;

    renderTiles(result);
    renderChart(result);
    renderRateImpact(result);
    renderChanges(result);
    renderPlan(params, result);
    renderSchedule(result);
    $('cpResult').innerHTML = '';
    $('cmpResult').innerHTML = '';
    $('cpTarget').placeholder = String(result.initialPayment);
  }

  function renderTiles(r) {
    const p = r.params;
    const maxRow = r.rows.slice(0, -1).find((x) => x.scheduled === r.maxPayment);
    const tiles = [
      {
        label: p.method === 'annuity' ? '当初の毎月返済額' : '初回の返済額',
        value: yen(r.initialPayment),
        sub: `${pct(p.initialRate)}・${p.months / 12}年`,
      },
      {
        label: '最大の毎月返済額',
        value: yen(r.maxPayment),
        sub: maxRow && r.maxPayment !== r.initialPayment
          ? `第${maxRow.month}回（${dateOf(maxRow.month)}）〜／当初比 ${signed(r.maxPayment - r.initialPayment)}`
          : '当初から増えません',
      },
      { label: '総返済額', value: man(r.totalPaid), sub: r.totalPrepaid ? `繰上返済 ${man(r.totalPrepaid)} を含む` : yen(r.totalPaid) },
      { label: '支払利息の合計', value: man(r.totalInterest), sub: yen(r.totalInterest) },
    ];
    if (r.finalLump > 0) {
      tiles.push({ label: '最終回の一括清算額', value: yen(r.finalLump), sub: '残った元本・未払利息を最終回に上乗せ' });
    }
    if (r.paidOffMonth < p.months) {
      tiles.push({ label: '完済時期', value: dateOf(r.paidOffMonth), sub: `第${r.paidOffMonth}回で完済（${span(p.months - r.paidOffMonth)}短縮）` });
    }
    $('tiles').innerHTML = tiles
      .map((t) => `<div class="tile"><div class="label">${t.label}</div><div class="value">${t.value}</div><div class="sub">${t.sub}</div></div>`)
      .join('');

    const warns = [];
    const firstUnpaid = r.rows.find((x) => x.events.some((e) => e.type === 'unpaid'));
    if (firstUnpaid) {
      warns.push(
        `<div class="warn"><b>未払利息が発生します。</b>第${firstUnpaid.month}回（${dateOf(firstUnpaid.month)}）から利息が毎月返済額を上回り、最大 ${yen(r.maxUnpaid)} の未払利息が積み上がります。</div>`
      );
    }
    const capped = r.paymentChanges.filter((c) => c.capped);
    if (capped.length) {
      warns.push(
        `<div class="warn"><b>125%ルールで返済額が抑えられています。</b>${capped
          .map((c) => `第${c.month}回：本来 ${yen(c.uncapped)} → 上限 ${yen(c.after)}`)
          .join('、')}。抑えた分は元本の減りが遅くなり、${r.finalLump > 0 ? `最終回に ${yen(r.finalLump)} の一括清算が必要です。` : '後の見直しで返済額が上がります。'}</div>`
      );
    }
    $('warnings').innerHTML = warns.join('');
  }

  // ---------- グラフ ----------
  function niceStep(max, count) {
    const raw = max / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }

  function renderChart(r) {
    const el = $('chart');
    const p = r.params;
    // 最終回の一括清算は桁が違うため、グラフでは約定返済額で表示
    const rows = r.rows.map((x) =>
      x === r.rows[r.rows.length - 1] && r.finalLump > 0 ? { ...x, _clip: true } : x
    );
    const W = Math.max(320, el.clientWidth || 800);
    const H = Math.round(Math.min(360, Math.max(240, W * 0.42)));
    const m = { t: 12, r: 16, b: 28, l: 56 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const val = (x) => {
      const interest = x.interestPaid + x.unpaidPaid;
      if (x._clip) return { principal: Math.max(0, x.scheduled - interest), interest: Math.min(interest, x.scheduled) };
      return { principal: x.principal, interest };
    };
    const maxY = Math.max(...rows.map((x) => { const v = val(x); return v.principal + v.interest; }), r.initialPayment) * 1.08;
    const step = niceStep(maxY, 5);
    const yMax = Math.ceil(maxY / step) * step;
    const n = p.months;
    const xs = (k) => m.l + ((k - 0.5) / n) * iw;
    const ys = (v) => m.t + ih - (v / yMax) * ih;

    let principalPath = '';
    let interestTop = '';
    rows.forEach((x, i) => {
      const v = val(x);
      const x0 = m.l + ((x.month - 1) / n) * iw;
      const x1 = m.l + (x.month / n) * iw;
      const a = ys(v.principal);
      const b = ys(v.principal + v.interest);
      principalPath += `${i ? 'L' : 'M'}${x0.toFixed(1)},${a.toFixed(1)}L${x1.toFixed(1)},${a.toFixed(1)}`;
      interestTop += `${i ? 'L' : 'M'}${x0.toFixed(1)},${b.toFixed(1)}L${x1.toFixed(1)},${b.toFixed(1)}`;
    });
    const lastX = m.l + (rows[rows.length - 1].month / n) * iw;
    const base = ys(0).toFixed(1);
    const principalArea = `${principalPath}L${lastX.toFixed(1)},${base}L${m.l},${base}Z`;
    const principalRev = rows
      .slice()
      .reverse()
      .map((x) => {
        const v = val(x);
        const x0 = m.l + ((x.month - 1) / n) * iw;
        const x1 = m.l + (x.month / n) * iw;
        const a = ys(v.principal).toFixed(1);
        return `L${x1.toFixed(1)},${a}L${x0.toFixed(1)},${a}`;
      })
      .join('');
    const interestArea = `${interestTop}${principalRev}Z`;

    let grid = '';
    for (let v = 0; v <= yMax + 1; v += step) {
      const y = ys(v).toFixed(1);
      grid += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" stroke="var(--grid)"/>`;
      grid += `<text x="${m.l - 6}" y="${+y + 4}" text-anchor="end">${(v / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 1 })}万</text>`;
    }
    const yearStep = n / 12 > 20 ? 5 : n / 12 > 8 ? 2 : 1;
    for (let yv = 0; yv * 12 <= n; yv += yearStep) {
      const x = m.l + ((yv * 12) / n) * iw;
      grid += `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle">${yv}年</text>`;
    }
    const refY = ys(r.initialPayment).toFixed(1);

    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="毎月の返済額のうち元本と利息の推移">
      ${grid}
      <path d="${interestArea}" fill="var(--series-2)"/>
      <path d="${principalArea}" fill="var(--series-1)"/>
      <path d="${principalPath}" fill="none" stroke="var(--surface-1)" stroke-width="2"/>
      <line x1="${m.l}" x2="${W - m.r}" y1="${refY}" y2="${refY}" stroke="var(--ref-line)" stroke-width="1.5" stroke-dasharray="5 4"/>
      <line x1="${m.l}" x2="${W - m.r}" y1="${base}" y2="${base}" stroke="var(--text-secondary)"/>
      <line id="cross" y1="${m.t}" y2="${m.t + ih}" stroke="var(--text-primary)" stroke-width="1" visibility="hidden"/>
      <rect id="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/>
    </svg>`;

    $('legend').innerHTML = `<span><span class="sw" style="background:var(--series-1)"></span>元本</span>
      <span><span class="sw" style="background:var(--series-2)"></span>利息</span>
      <span><span class="sw line"></span>当初の毎月返済額（${yen(r.initialPayment)}）</span>
      ${r.finalLump > 0 ? '<span>※最終回の一括清算額はグラフ外</span>' : ''}`;

    const svg = el.querySelector('svg');
    const hit = svg.querySelector('#hit');
    const cross = svg.querySelector('#cross');
    const tip = $('tooltip');
    const show = (evt) => {
      const pt = svg.getBoundingClientRect();
      const sx = ((evt.clientX - pt.left) / pt.width) * W;
      const k = Math.min(rows.length, Math.max(1, Math.ceil(((sx - m.l) / iw) * n)));
      const x = r.rows[k - 1];
      if (!x) return;
      const cx = xs(k).toFixed(1);
      cross.setAttribute('x1', cx);
      cross.setAttribute('x2', cx);
      cross.setAttribute('visibility', 'visible');
      const memo = eventText(x);
      tip.innerHTML = `<b>第${k}回</b> ${dateOf(k)}<br>
        <div class="tt-row"><span>金利</span><span>${pct(x.rate)}</span></div>
        <div class="tt-row"><span>返済額</span><span>${yen(x.payment)}</span></div>
        <div class="tt-row"><span><span class="sw" style="background:var(--series-1)"></span>元本</span><span>${yen(x.principal)}</span></div>
        <div class="tt-row"><span><span class="sw" style="background:var(--series-2)"></span>利息</span><span>${yen(x.interestPaid + x.unpaidPaid)}</span></div>
        ${x.unpaid > 0 ? `<div class="tt-row"><span>未払利息残高</span><span>${yen(x.unpaid)}</span></div>` : ''}
        <div class="tt-row"><span>残高</span><span>${man(x.balance)}</span></div>
        ${memo ? `<div style="margin-top:4px;color:var(--text-secondary)">${memo}</div>` : ''}`;
      tip.hidden = false;
      const tw = tip.offsetWidth;
      const left = evt.clientX + 16 + tw > window.innerWidth ? evt.clientX - tw - 16 : evt.clientX + 16;
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(8, evt.clientY - 40)}px`;
    };
    hit.addEventListener('pointermove', show);
    hit.addEventListener('pointerdown', show);
    hit.addEventListener('pointerleave', () => {
      tip.hidden = true;
      cross.setAttribute('visibility', 'hidden');
    });
  }

  function eventText(x) {
    const out = [];
    for (const e of x.events) {
      if (e.type === 'rate') out.push(`金利 ${pct(e.from)}→${pct(e.to)}`);
      if (e.type === 'review') out.push(e.capped ? '5年見直し（125%上限）' : '5年見直し');
      if (e.type === 'prepay') {
        out.push(
          e.kind === 'shorten'
            ? `繰上返済・期間短縮型 ${yen(e.amount)}（最終回 第${e.from}回→第${e.to}回）`
            : `繰上返済・返済額軽減型 ${yen(e.amount)}`
        );
      }
      if (e.type === 'unpaid') out.push(`未払利息 ${yen(e.amount)}`);
      if (e.type === 'lump') out.push(`一括清算 ${yen(e.amount)}`);
    }
    return out.join('／');
  }

  // ---------- 金利変更時の内訳 ----------
  const breakdown = (row) =>
    `${yen(row.payment)}<span class="sub">利息 ${yen(row.interestPaid + row.unpaidPaid)}／元本 ${yen(row.principal)}${row.unpaid > 0 ? `／未払利息 ${yen(row.interest - row.interestPaid)}` : ''}</span>`;

  function renderRateImpact(r) {
    if (!r.rateImpacts.length) {
      $('rateImpact').innerHTML = '<p class="empty-msg">金利の変更はありません。</p>';
      return;
    }
    const rows = r.rateImpacts
      .map((it) => {
        const di = it.row.interest - it.prevRow.interest;
        const dp = it.row.principal - it.prevRow.principal;
        let when;
        if (it.changeRow && it.changeRow.month === it.month) when = '<b>この月から変わる</b>';
        else if (it.changeRow) {
          const c = r.paymentChanges.find((x) => x.month === it.changeRow.month);
          when = `${whenCell(it.changeRow.month)}${c ? `<span class="sub">${yen(c.before)} → ${yen(c.after)}</span>` : ''}`;
        } else when = '<span class="sub">この変更だけでは変わらない<br>（次の金利変更・見直しへ）</span>';
        return `<tr>
          <td>${whenCell(it.month)}</td>
          <td class="num">${pct(it.from)} → <b>${pct(it.to)}</b></td>
          <td class="num">${breakdown(it.prevRow)}</td>
          <td class="num">${breakdown(it.row)}</td>
          <td class="num"><span class="${di > 0 ? 'up' : di < 0 ? 'down' : ''}">利息 ${signed(di)}</span><span class="sub">元本 ${signed(dp)}</span></td>
          <td class="wrap">${when}</td>
        </tr>`;
      })
      .join('');
    $('rateImpact').innerHTML = `<table class="data"><thead><tr>
      <th>金利が変わる時期</th><th class="num">金利</th><th class="num">変更前月の返済</th><th class="num">変更月の返済</th><th class="num">内訳の変化</th><th>毎月返済額が変わるのは</th>
    </tr></thead><tbody>${rows}</tbody></table>`;
  }

  // ---------- 返済額が変わるタイミング ----------
  function renderChanges(r) {
    const p = r.params;
    if (p.method !== 'annuity') {
      $('changes').innerHTML = '<p class="empty-msg">元金均等返済は毎月の元金が一定で、利息の分だけ毎月の返済額が変わります（金利変更はその月から反映）。下の返済予定表で内訳を確認できます。</p>';
      return;
    }
    if (!r.paymentChanges.length) {
      $('changes').innerHTML = `<p class="empty-msg">完済まで毎月返済額は変わりません（${yen(r.initialPayment)}）。${r.finalLump > 0 ? `ただし最終回に ${yen(r.finalLump)} の一括清算があります。` : ''}</p>`;
      return;
    }
    const rows = r.paymentChanges
      .map((c) => {
        const ratio = ((c.after / c.before - 1) * 100).toFixed(1);
        return `<tr>
          <td>${whenCell(c.month)}</td>
          <td class="wrap">${c.reason}${c.capped ? '<span class="badge cap">125%上限</span>' : ''}</td>
          <td class="num">${pct(c.rate)}</td>
          <td class="num">${yen(c.before)}</td>
          <td class="num"><b>${yen(c.after)}</b>${c.capped ? `<span class="sub">本来 ${yen(c.uncapped)}</span>` : ''}</td>
          <td class="num"><span class="${c.diff > 0 ? 'up' : 'down'}">${signed(c.diff)}</span><span class="sub">${c.diff > 0 ? '+' : ''}${ratio}%</span></td>
          <td class="num">${yen(c.row.interestPaid + c.row.unpaidPaid)}${c.row.unpaid > 0 ? `<span class="sub">未払利息残 ${yen(c.row.unpaid)}</span>` : ''}</td>
          <td class="num">${yen(c.row.principal)}</td>
          <td class="num">${man(c.row.balance + c.row.principal)}</td>
        </tr>`;
      })
      .join('');
    const lump = r.finalLump > 0
      ? `<p class="hint">最終回（第${r.paidOffMonth}回・${dateOf(r.paidOffMonth)}）は、残った元本と未払利息 ${yen(r.finalLump)} を上乗せして一括清算します。</p>`
      : '';
    $('changes').innerHTML = `<table class="data"><thead><tr>
      <th>変わる時期</th><th>理由</th><th class="num">適用金利</th><th class="num">変更前</th><th class="num">変更後</th><th class="num">増減</th><th class="num">うち利息</th><th class="num">うち元本</th><th class="num">見直し時の残高</th>
    </tr></thead><tbody>${rows}</tbody></table>${lump}`;
  }

  // ---------- 繰上返済の必要額 ----------
  function addPrepayments(list) {
    for (const s of list) {
      const e = s.month - 1;
      state.prepayments.push({ y: Math.floor(e / 12), m: e % 12, amount: s.amount / 10000, type: s.type || 'reduce' });
    }
    state.prepayments.sort((a, b) => a.y * 12 + a.m - (b.y * 12 + b.m));
    renderPreTable();
    update();
  }

  function renderPlan(params, r) {
    const el = $('plan');
    if (params.method !== 'annuity') {
      el.innerHTML = '<p class="empty-msg">元金均等返済は返済額が毎月変わるため、この計算は元利均等返済のみ対象です。</p>';
      return;
    }
    const plan = L.planToKeepInitial(params);
    if (!plan.steps.length) {
      el.innerHTML = `<p class="empty-msg">毎月返済額が当初（${yen(r.initialPayment)}）を上回る見直しはありません。繰上返済は不要です。</p>`;
      state.plan = null;
      return;
    }
    state.plan = plan;
    const rows = plan.steps
      .map(
        (s) => `<tr>
        <td>${whenCell(s.month)}</td>
        <td class="num">${pct(s.rate)}</td>
        <td class="num"><span class="up">${yen(s.paymentWithout)}</span><span class="sub">当初比 ${signed(s.paymentWithout - plan.target)}</span></td>
        <td class="num"><b>${yen(s.amount)}</b><span class="sub">約 ${(Math.ceil(s.amount / 10000)).toLocaleString('ja-JP')}万円</span></td>
        <td class="num">${yen(s.paymentWith)}</td>
      </tr>`
      )
      .join('');
    el.innerHTML = `<p class="hint">毎月返済額が借入当初の ${yen(plan.target)} を上回るたびに、その直前に繰上返済（返済額軽減型）して当初額に戻す場合の必要額です。${params.prepayments.length ? '入力済みの繰上返済を反映したうえで計算しています。' : ''}</p>
      <div class="table-wrap"><table class="data"><thead><tr>
        <th>繰上返済の時期</th><th class="num">その時の金利</th><th class="num">繰上げしない場合の返済額</th><th class="num">必要な繰上返済額</th><th class="num">繰上げ後の返済額</th>
      </tr></thead><tbody>${rows}</tbody></table></div>
      <div class="plan-summary">
        <div class="result-box">必要額の合計 <span class="big">${yen(plan.total)}</span><br>
          <span class="hint">利息の軽減 ${yen(plan.interestSaved)}／総返済額（繰上返済含む） ${man(plan.result.totalPaid)}</span></div>
        <button type="button" class="btn" id="applyPlan">この計画を繰上返済に反映</button>
      </div>`;
    $('applyPlan').addEventListener('click', () => addPrepayments(plan.steps));
  }

  function calcCustom() {
    const params = state.params;
    const r = state.result;
    const out = $('cpResult');
    if (!params || params.method !== 'annuity') {
      out.innerHTML = '<p class="empty-msg">元利均等返済のみ計算できます。</p>';
      return;
    }
    const k = Math.round(num('cpYear')) * 12 + Math.round(num('cpMonth')) + 1;
    if (k < 2 || k > params.months) {
      out.innerHTML = `<p class="empty-msg">時期は 0年1ヶ月後〜${Math.floor((params.months - 1) / 12)}年${(params.months - 1) % 12}ヶ月後の範囲で指定してください。</p>`;
      return;
    }
    const target = $('cpTarget').value ? num('cpTarget') : r.initialPayment;
    const req = L.requiredPrepayment(params, k, target);
    if (!req) {
      out.innerHTML = '<p class="empty-msg">この時期にはすでに完済しています。</p>';
      return;
    }
    if (req.amount <= 0) {
      out.innerHTML = `<div class="result-box">第${k}回（${dateOf(k)}）の返済額は ${yen(req.paymentWithout)} で、目標の ${yen(target)} 以下です。繰上返済は不要です。</div>`;
      return;
    }
    out.innerHTML = `<div class="result-box">
      第${k}回（${dateOf(k)}・金利 ${pct(req.rate)}）の直前に<br>
      <span class="big">${yen(req.amount)}</span>（約 ${Math.ceil(req.amount / 10000).toLocaleString('ja-JP')}万円）の繰上返済が必要です。<br>
      <span class="hint">その時点の残高 ${yen(req.balanceBefore)}${req.unpaidBefore > 0 ? `・未払利息 ${yen(req.unpaidBefore)}` : ''}／返済額 ${yen(req.paymentWithout)} → ${yen(req.paymentWith)}／利息の軽減 ${yen(req.interestSaved)}</span>
      <div style="margin-top:8px"><button type="button" class="btn small" id="cpApply">繰上返済に反映</button></div>
    </div>`;
    $('cpApply').addEventListener('click', () => {
      addPrepayments([{ month: k, amount: req.amount }]);
      out.innerHTML = '';
    });
  }

  // ---------- 軽減型と短縮型の比較 ----------
  function calcCompare() {
    const params = state.params;
    const out = $('cmpResult');
    if (!params) return;
    const k = Math.round(num('cmpYear')) * 12 + Math.round(num('cmpMonth')) + 1;
    const amount = Math.round(num('cmpAmount') * 10000);
    const lastMonth = state.result.rows[state.result.rows.length - 1].month;
    if (k < 2 || k >= lastMonth) {
      out.innerHTML = `<p class="empty-msg">時期は 0年1ヶ月後〜${span(lastMonth - 2)}後の範囲で指定してください。</p>`;
      return;
    }
    if (!(amount > 0)) {
      out.innerHTML = '<p class="empty-msg">繰上返済の金額を入力してください。</p>';
      return;
    }
    const c = L.comparePrepayment(params, k, amount);
    const cols = [
      ['繰上返済なし', c.base],
      ['返済額軽減型', c.reduce],
      ['期間短縮型', c.shorten],
    ];
    const best = c.shorten.interestSaved >= c.reduce.interestSaved ? 2 : 1;
    const line = (label, fn) =>
      `<tr><th>${label}</th>${cols.map(([, v], i) => `<td class="num${i === best ? ' best' : ''}">${fn(v, i)}</td>`).join('')}</tr>`;
    const maxSaved = Math.max(c.reduce.interestSaved, c.shorten.interestSaved, 1);
    const bars = cols
      .slice(1)
      .map(
        ([name, v]) => `<div class="bar-row"><span class="bar-label">${name}</span>
          <span class="bar-track"><span class="bar" style="width:${Math.max(0.5, (v.interestSaved / maxSaved) * 100)}%"></span></span>
          <span class="bar-val">${yen(v.interestSaved)}</span></div>`
      )
      .join('');
    out.innerHTML = `<p class="hint">第${k}回（${dateOf(k)}）の返済の直前に ${yen(amount)} を繰上返済した場合${params.prepayments.length ? '（入力済みの繰上返済も反映）' : ''}</p>
      <div class="bars"><div class="hint">利息の軽減額</div>${bars}</div>
      <div class="table-wrap"><table class="data compare"><thead><tr><th></th>${cols
        .map(([name], i) => `<th class="num${i === best ? ' best' : ''}">${name}</th>`)
        .join('')}</tr></thead><tbody>
        ${line('繰上げ後の毎月返済額', (v) => yen(v.paymentAfter))}
        ${line('完済時期', (v) => `第${v.paidOffMonth}回<span class="sub">${dateOf(v.paidOffMonth)}</span>`)}
        ${line('短縮される期間', (v, i) => (i === 0 ? '—' : v.monthsShortened > 0 ? `<b>${span(v.monthsShortened)}</b>` : 'なし'))}
        ${line('支払利息の合計', (v) => yen(v.totalInterest))}
        ${line('利息の軽減額', (v, i) => (i === 0 ? '—' : `<b>${yen(v.interestSaved)}</b>`))}
        ${line('総返済額（繰上返済含む）', (v) => yen(v.totalPaid))}
        ${line('最大の毎月返済額', (v) => yen(v.maxPayment))}
        ${c.base.finalLump || c.reduce.finalLump || c.shorten.finalLump ? line('最終回の一括清算', (v) => (v.finalLump ? yen(v.finalLump) : '—')) : ''}
      </tbody></table></div>
      <div class="plan-summary">
        <button type="button" class="btn ghost" data-apply="reduce">軽減型で繰上返済に反映</button>
        <button type="button" class="btn ghost" data-apply="shorten">短縮型で繰上返済に反映</button>
      </div>`;
    out.querySelectorAll('[data-apply]').forEach((b) =>
      b.addEventListener('click', () => {
        addPrepayments([{ month: k, amount, type: b.dataset.apply }]);
      })
    );
  }

  // ---------- 返済予定表 ----------
  function renderSchedule(r) {
    const el = $('schedule');
    const s = startDate();
    if (state.view === 'year') {
      const rows = L.yearly(r)
        .map((t) => {
          const calYear = s.y + Math.floor((s.m - 1 + (t.year - 1) * 12) / 12);
          const rate = t.rateMin === t.rateMax ? pct(t.rateMin) : `${pct(t.rateMin)}〜${pct(t.rateMax)}`;
          return `<tr>
            <td>${t.year}年目<span class="sub">${calYear}年${s.m}月〜</span></td>
            <td class="num">${rate}</td>
            <td class="num">${yen(t.payment)}</td>
            <td class="num">${yen(t.principal)}</td>
            <td class="num">${yen(t.interest)}</td>
            <td class="num">${t.prepaid ? yen(t.prepaid) : '—'}</td>
            <td class="num">${yen(t.balance)}</td>
            <td class="num">${t.unpaid ? yen(t.unpaid) : '—'}</td>
          </tr>`;
        })
        .join('');
      el.innerHTML = `<table class="data"><thead><tr>
        <th>年</th><th class="num">金利</th><th class="num">年間返済額</th><th class="num">うち元本</th><th class="num">うち利息</th><th class="num">繰上返済</th><th class="num">年末残高</th><th class="num">未払利息</th>
      </tr></thead><tbody>${rows}</tbody></table>`;
    } else {
      const rows = r.rows
        .map((x) => {
          const memo = eventText(x);
          return `<tr class="${memo ? 'hl' : ''}">
            <td>${x.month}</td>
            <td>${dateOf(x.month)}</td>
            <td class="num">${pct(x.rate)}</td>
            <td class="num">${yen(x.payment)}</td>
            <td class="num">${yen(x.principal)}</td>
            <td class="num">${yen(x.interestPaid + x.unpaidPaid)}</td>
            <td class="num">${x.unpaid ? yen(x.unpaid) : '—'}</td>
            <td class="num">${yen(x.balance)}</td>
            <td>${esc(memo)}</td>
          </tr>`;
        })
        .join('');
      el.innerHTML = `<table class="data"><thead><tr>
        <th>回</th><th>年月</th><th class="num">金利</th><th class="num">返済額</th><th class="num">元本</th><th class="num">利息</th><th class="num">未払利息残</th><th class="num">残高</th><th>メモ</th>
      </tr></thead><tbody>${rows}</tbody></table>`;
    }
  }

  // ---------- イベント ----------
  function init(data) {
    renderRateTable();
    renderPreTable();
    bindEditTable('rateTable', () => state.rateChanges, renderRateTable);
    bindEditTable('preTable', () => state.prepayments, renderPreTable);

    $('form').addEventListener('input', (e) => {
      if (!e.target.closest('.edit-table') && !e.target.closest('.generator')) schedule();
    });
    $('form').addEventListener('change', (e) => {
      if (e.target.name === 'rateType' || e.target.id === 'method' || e.target.id === 'applyRules') update();
    });
    $('form').addEventListener('submit', (e) => e.preventDefault());

    $('addRate').addEventListener('click', () => {
      const last = state.rateChanges[state.rateChanges.length - 1];
      state.rateChanges.push(
        last ? { y: last.y + 1, m: last.m, rate: Math.round((Number(last.rate) + 0.25) * 1000) / 1000 } : { y: 1, m: 0, rate: num('initialRate') + 0.25 }
      );
      renderRateTable();
      update();
    });
    $('addPre').addEventListener('click', () => {
      state.prepayments.push({ y: 5, m: 0, amount: 100, type: 'reduce' });
      renderPreTable();
      update();
    });
    $('genApply').addEventListener('click', () => {
      const months = Math.round(num('years', 35) * 12);
      const list = L.stepScenario({
        initialRate: num('initialRate'),
        startYear: Math.max(0, Math.round(num('genStart'))),
        everyYears: Math.max(1, Math.round(num('genEvery', 1))),
        step: num('genStep'),
        maxRate: num('genMax'),
        months,
      });
      state.rateChanges = list.map((c) => ({ y: Math.floor((c.month - 1) / 12), m: (c.month - 1) % 12, rate: c.rate }));
      renderRateTable();
      update();
    });
    $('cpCalc').addEventListener('click', calcCustom);
    $('cmpCalc').addEventListener('click', calcCompare);

    document.querySelectorAll('.tab').forEach((b) =>
      b.addEventListener('click', () => {
        state.view = b.dataset.view;
        document.querySelectorAll('.tab').forEach((t) => {
          t.classList.toggle('active', t === b);
          t.setAttribute('aria-selected', String(t === b));
        });
        renderSchedule(state.result);
      })
    );

    let rt = 0;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => state.result && renderChart(state.result), 150);
    });
    restore(data);
    update();
    window.claude?.hot?.snapshot?.(snapshot);
  }

  // ---------- 入力内容の保持（再読み込み後に復元） ----------
  const FIELD_IDS = ['principal', 'years', 'start', 'method', 'initialRate', 'applyRules',
    'genStart', 'genEvery', 'genStep', 'genMax', 'cpYear', 'cpMonth', 'cpTarget',
    'cmpYear', 'cmpMonth', 'cmpAmount'];
  function snapshot() {
    const fields = {};
    for (const id of FIELD_IDS) {
      const e = $(id);
      fields[id] = e.type === 'checkbox' ? e.checked : e.value;
    }
    return { fields, rateType: rateType(), rateChanges: state.rateChanges, prepayments: state.prepayments, view: state.view };
  }
  function restore(data) {
    const d = data || window.claude?.hot?.data;
    if (!d || !d.fields) return;
    for (const id of FIELD_IDS) {
      const e = $(id);
      if (!e || !(id in d.fields)) continue;
      if (e.type === 'checkbox') e.checked = !!d.fields[id];
      else e.value = d.fields[id];
    }
    const radio = document.querySelector(`input[name="rateType"][value="${d.rateType}"]`);
    if (radio) radio.checked = true;
    if (Array.isArray(d.rateChanges)) state.rateChanges = d.rateChanges;
    if (Array.isArray(d.prepayments)) state.prepayments = d.prepayments;
    renderRateTable();
    renderPreTable();
  }

  const hot = window.claude?.hot;
  if (hot?.ready) hot.ready(init);
  else init();
})();
