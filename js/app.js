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
    preset: 'custom',
    view: 'year',
    result: null,
    params: null,
    cursor: 1,
  };

  // ---------- 書式 ----------
  const yen = (v) => `${Math.round(v).toLocaleString('ja-JP')}円`;
  const man = (v) => {
    const m = v / 10000;
    return `${m.toLocaleString('ja-JP', { maximumFractionDigits: m >= 100 ? 0 : 1 })}万円`;
  };
  const pct = (v) => `${Number(v).toLocaleString('ja-JP', { maximumFractionDigits: 3 })}%`;
  const signed = (v, fmt = yen) => (v > 0 ? `+${fmt(v)}` : v < 0 ? `−${fmt(-v)}` : '±0円');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function startDate() {
    const v = $('start').value || '2027-01';
    const [y, m] = v.split('-').map(Number);
    return { y: y || 2027, m: m || 1 };
  }
  /** k回目の返済年月 */
  function dateOf(k) {
    const s = startDate();
    const idx = s.y * 12 + (s.m - 1) + (k - 1);
    return `${Math.floor(idx / 12)}年${(idx % 12) + 1}月`;
  }
  /** 月数を「○年○ヶ月」に */
  function span(months) {
    const y = Math.floor(months / 12);
    const m = months % 12;
    return y ? (m ? `${y}年${m}ヶ月` : `${y}年`) : `${m}ヶ月`;
  }
  const elapsedOf = (k) => (k <= 1 ? '借入当初' : `${span(k - 1)}後`);
  const whenCell = (k) => `第${k}回<span class="sub">${dateOf(k)}（${elapsedOf(k)}）</span>`;

  // ---------- 入力 ----------
  const num = (id, d = 0) => {
    const v = parseFloat($(id).value);
    return isFinite(v) ? v : d;
  };
  const radio = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
  const rateType = () => radio('rateType');
  const monthIndex = (y, m) => Math.round(y || 0) * 12 + Math.round(m || 0) + 1;
  const termMonths = () => Math.max(1, Math.round(num('years', 35) * 12));

  function getParams() {
    const variable = rateType() === 'variable';
    return {
      principal: Math.max(0, num('principal') * 10000),
      months: termMonths(),
      method: $('method').value,
      initialRate: num('initialRate'),
      applyRules: variable && $('applyRules').checked,
      rateChanges: variable
        ? state.rateChanges
            .filter((c) => c.m >= 0 && c.m <= 11 && isFinite(c.rate))
            .map((c) => ({ month: monthIndex(c.y, c.m), rate: Number(c.rate) }))
        : [],
      prepayments: state.prepayments
        .filter((x) => x.amount > 0 && x.m >= 0 && x.m <= 11)
        .map((x) => ({
          month: monthIndex(x.y, x.m),
          amount: Math.round(x.amount * 10000),
          type: x.type === 'shorten' ? 'shorten' : 'reduce',
        })),
    };
  }

  /** 時期（年・ヶ月）の確認文。エラーなら error: true */
  function describeWhen(y, m, suffix) {
    const months = termMonths();
    if (!(m >= 0 && m <= 11)) return { text: 'ヶ月は0〜11で入力してください', error: true };
    const k = monthIndex(y, m);
    if (k < 2) return { text: '1ヶ月後以降を指定してください', error: true };
    if (k > months) return { text: `返済期間（${span(months)}）を過ぎています`, error: true };
    return { text: `→ ${dateOf(k)}・第${k}回${suffix}`, error: false, k };
  }

  // ---------- 編集リスト（金利変更・繰上返済） ----------
  const LISTS = {
    rate: {
      el: 'rateList',
      items: () => state.rateChanges,
      set: (v) => (state.rateChanges = v),
      empty: '金利変更なし（当初金利のまま）',
      noun: '金利変更',
      suffix: 'の返済から',
      fields: [
        { key: 'y', label: '経過年', mode: 'numeric', step: 1 },
        { key: 'm', label: 'ヶ月', mode: 'numeric', step: 1, max: 11 },
        { key: 'rate', label: '金利(%)', mode: 'decimal', step: 0.001 },
      ],
    },
    pre: {
      el: 'preList',
      items: () => state.prepayments,
      set: (v) => (state.prepayments = v),
      empty: '繰上返済なし',
      noun: '繰上返済',
      suffix: 'の返済の直前',
      cls: 'pre',
      fields: [
        { key: 'y', label: '経過年', mode: 'numeric', step: 1 },
        { key: 'm', label: 'ヶ月', mode: 'numeric', step: 1, max: 11 },
        { key: 'amount', label: '金額(万円)', mode: 'decimal', step: 'any', cls: 'f-amount' },
        { key: 'type', label: '方式', cls: 'f-type', options: [['reduce', '軽減型'], ['shorten', '短縮型']] },
      ],
    },
  };

  function renderList(name) {
    const def = LISTS[name];
    const items = def.items();
    const el = $(def.el);
    if (!items.length) {
      el.innerHTML = `<p class="edit-empty">${def.empty}</p>`;
      return;
    }
    el.innerHTML = items
      .map((row, i) => {
        const fields = def.fields
          .map((f) => {
            const control = f.options
              ? `<select data-i="${i}" data-k="${f.key}">${f.options
                  .map(([v, t]) => `<option value="${v}"${(row[f.key] || f.options[0][0]) === v ? ' selected' : ''}>${t}</option>`)
                  .join('')}</select>`
              : `<input type="number" inputmode="${f.mode}" data-i="${i}" data-k="${f.key}" min="0"${f.max != null ? ` max="${f.max}"` : ''} step="${f.step}" value="${esc(row[f.key])}">`;
            return `<label class="${f.cls || ''}">${f.label}${control}</label>`;
          })
          .join('');
        return `<div class="edit-row ${def.cls || ''}">${fields}<button type="button" class="icon-btn" data-del="${i}" aria-label="${i + 1}件目の${def.noun}を削除">×</button><p class="when" data-when="${i}"></p></div>`;
      })
      .join('');
    updateWhens(name);
  }

  function updateWhens(name) {
    const def = LISTS[name];
    const el = $(def.el);
    def.items().forEach((row, i) => {
      const w = describeWhen(row.y, row.m, def.suffix);
      const p = el.querySelector(`[data-when="${i}"]`);
      if (!p) return;
      p.textContent = w.text;
      p.classList.toggle('error', w.error);
      el.querySelectorAll(`[data-i="${i}"][data-k="y"], [data-i="${i}"][data-k="m"]`).forEach((inp) =>
        inp.setAttribute('aria-invalid', String(w.error))
      );
    });
  }

  function bindList(name) {
    const def = LISTS[name];
    const el = $(def.el);
    el.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.i == null) return;
      const row = def.items()[t.dataset.i];
      if (t.tagName === 'SELECT') row[t.dataset.k] = t.value;
      else {
        const v = parseFloat(t.value);
        row[t.dataset.k] = isFinite(v) ? v : 0;
      }
      if (name === 'rate') setPreset('custom');
      updateWhens(name);
      schedule();
    });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-del]');
      if (!b) return;
      pushUndo();
      def.items().splice(Number(b.dataset.del), 1);
      if (name === 'rate') setPreset('custom');
      renderList(name);
      update();
      toast(`${def.noun}を削除しました`);
    });
  }

  // ---------- 金利シナリオのプリセット ----------
  const PRESETS = {
    flat: { hint: '金利は当初のまま変わりません。', make: () => [] },
    gentle: {
      hint: '3年後から2年ごとに+0.25%、当初金利+1.5%まで上昇します。',
      make: (rate, months) => L.stepScenario({ initialRate: rate, startYear: 3, everyYears: 2, step: 0.25, maxRate: rate + 1.5, months }),
    },
    steep: {
      hint: '2年後から毎年+0.5%、当初金利+3.5%まで上昇します。',
      make: (rate, months) => L.stepScenario({ initialRate: rate, startYear: 2, everyYears: 1, step: 0.5, maxRate: rate + 3.5, months }),
    },
    custom: { hint: '下の表で自由に編集できます。プリセットを選んだ後に編集しても「カスタム」になります。' },
  };
  function setPreset(name) {
    state.preset = name;
    const r = document.querySelector(`input[name="preset"][value="${name}"]`);
    if (r) r.checked = true;
    $('presetHint').textContent = PRESETS[name].hint;
  }
  function applyPreset(name) {
    const def = PRESETS[name];
    if (!def.make) return;
    state.rateChanges = def.make(num('initialRate'), termMonths()).map((c) => ({
      y: Math.floor((c.month - 1) / 12),
      m: (c.month - 1) % 12,
      rate: c.rate,
    }));
    renderList('rate');
  }

  // ---------- 元に戻す ----------
  let undoSnap = null;
  let toastTimer = 0;
  function pushUndo() {
    undoSnap = JSON.stringify({ rateChanges: state.rateChanges, prepayments: state.prepayments, preset: state.preset });
  }
  function toast(text) {
    $('toastText').textContent = text;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('toast').hidden = true), 6000);
  }
  function undo() {
    if (!undoSnap) return;
    const s = JSON.parse(undoSnap);
    undoSnap = null;
    state.rateChanges = s.rateChanges;
    state.prepayments = s.prepayments;
    setPreset(s.preset);
    renderList('rate');
    renderList('pre');
    update();
    toast('元に戻しました');
    $('toastUndo').hidden = true;
    setTimeout(() => ($('toastUndo').hidden = false), 6000);
  }

  function addPrepayments(list) {
    pushUndo();
    for (const s of list) {
      const e = s.month - 1;
      state.prepayments.push({ y: Math.floor(e / 12), m: e % 12, amount: s.amount / 10000, type: s.type || 'reduce' });
    }
    state.prepayments.sort((a, b) => monthIndex(a.y, a.m) - monthIndex(b.y, b.m));
    const sec = $('preList').closest('details');
    if (sec) sec.open = true;
    renderList('pre');
    update();
    toast(`繰上返済を${list.length}件追加しました`);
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
    $('rulesRow').hidden = !variable;
    $('applyRules').disabled = !annuity;
    $('rulesHint').textContent = annuity
      ? '金利が変わっても返済額は5年ごとに見直し、上限は1.25倍'
      : '元金均等返済には適用されません（金利変更がすぐ返済額に反映）';

    const params = getParams();
    state.params = params;
    if (!(params.principal > 0)) return;
    const result = L.simulate(params);
    state.result = result;

    renderNotes(params);
    renderTiles(result);
    renderSummaryBar(result);
    renderSteps(result);
    renderChart(result);
    renderRateImpact(result);
    renderChanges(result);
    renderPlan(params, result);
    renderSchedule(result);
    calcCustom();
    calcCompare();
    updateWhens('rate');
    updateWhens('pre');
    $('cpTarget').placeholder = String(result.initialPayment);
  }

  function renderNotes(p) {
    $('condNote').textContent = `${man(p.principal)}・${p.months / 12}年・${pct(p.initialRate)}`;
    const n = state.rateChanges.length;
    $('scenarioNote').textContent = n ? `金利変更 ${n}件` : '変更なし';
    const k = state.prepayments.length;
    $('preNote').textContent = k ? `${k}件` : 'なし';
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

  function renderSummaryBar(r) {
    const items = [
      [r.params.method === 'annuity' ? '当初の毎月' : '初回', yen(r.initialPayment)],
      ['最大の毎月', yen(r.maxPayment)],
      ['支払利息', man(r.totalInterest)],
    ];
    $('summaryBar').innerHTML = items.map(([k, v]) => `<span><span class="k">${k}</span><span class="v">${v}</span></span>`).join('');
  }

  // ---------- 返済額の段差（5年ごとの見直し） ----------
  function stepSegments(r) {
    const rows = r.rows;
    const segs = [];
    for (let i = 0; i < rows.length; i++) {
      const x = rows[i];
      const value = x.scheduled;
      const cur = segs[segs.length - 1];
      const unpaid = x.events.some((e) => e.type === 'unpaid');
      if (cur && cur.payment === value) {
        cur.end = x.month;
        if (unpaid) cur.unpaidMonths.push(x.month);
      } else {
        const change = r.paymentChanges.find((c) => c.month === x.month);
        segs.push({ start: x.month, end: x.month, payment: value, capped: !!(change && change.capped), unpaidMonths: unpaid ? [x.month] : [] });
      }
    }
    // 最終回の端数（1回だけの段）は直前の段にまとめる
    if (segs.length > 1 && segs[segs.length - 1].start === segs[segs.length - 1].end) {
      const tail = segs.pop();
      segs[segs.length - 1].end = tail.end;
    }
    return segs;
  }

  function renderSteps(r) {
    const el = $('stepsChart');
    const p = r.params;
    if (p.method !== 'annuity') {
      $('stepsHint').textContent = '';
      el.innerHTML = '<p class="empty-msg">元金均等返済は毎月の元金が一定で、返済額は利息の分だけ毎月少しずつ変わるため、段差は表示しません。下のグラフで推移を確認できます。</p>';
      return;
    }
    $('stepsHint').textContent = p.applyRules
      ? '金利（▲）が変わっても、返済額が変わるのは5年ごとの見直しのときだけです。段の高さが毎月返済額です。'
      : '5年ルールを適用しないため、金利（▲）が変わった月から返済額が変わります。段の高さが毎月返済額です。';
    const segs = stepSegments(r);
    const n = p.months;
    const W = Math.max(300, el.clientWidth || 800);
    const narrow = W < 560;
    const H = narrow ? 230 : 260;
    const m = { t: 26, r: 8, b: 62, l: 8 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const maxV = Math.max(...segs.map((s) => s.payment), r.initialPayment) * 1.12;
    const xs = (k) => m.l + ((k - 1) / n) * iw; // k回目の左端
    const ys = (v) => m.t + ih - (v / maxV) * ih;
    const base = m.t + ih;

    let svg = `<defs><pattern id="capHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="6" height="6" fill="var(--series-1)"/><rect width="2.5" height="6" fill="var(--surface-1)" opacity="0.55"/></pattern></defs>`;

    // 5年ごとの区切り
    for (let k = 61; k <= n; k += 60) {
      const x = xs(k).toFixed(1);
      svg += `<line x1="${x}" x2="${x}" y1="${m.t - 8}" y2="${base}" stroke="var(--grid)" stroke-dasharray="3 3"/>`;
    }
    // 段
    let lastLabelEnd = -Infinity;
    segs.forEach((s) => {
      const x0 = xs(s.start) + 1;
      const x1 = xs(s.end + 1) - 1;
      const w = Math.max(1, x1 - x0);
      const y = ys(s.payment);
      const rr = Math.min(4, w / 2);
      const d = `M${x0},${base}V${y + rr}Q${x0},${y} ${x0 + rr},${y}H${x1 - rr}Q${x1},${y} ${x1},${y + rr}V${base}Z`;
      const title = `第${s.start}回〜第${s.end}回（${dateOf(s.start)}〜${dateOf(s.end)}）毎月 ${yen(s.payment)}${s.capped ? '（125%上限）' : ''}`;
      svg += `<path class="seg${s.capped ? ' cap' : ''}" d="${d}"><title>${title}</title></path>`;
      const label = narrow ? `${(s.payment / 10000).toFixed(1)}万` : yen(s.payment);
      const lw = label.length * (narrow ? 7.5 : 8.2);
      const cx = (x0 + x1) / 2;
      if (w >= lw * 0.7 && cx - lw / 2 > lastLabelEnd + 4) {
        svg += `<text class="val" x="${cx.toFixed(1)}" y="${(y - 7).toFixed(1)}" text-anchor="middle">${label}</text>`;
        lastLabelEnd = cx + lw / 2;
      }
      // 未払利息が出ている期間
      if (s.unpaidMonths.length) {
        const u0 = xs(s.unpaidMonths[0]);
        const u1 = xs(s.unpaidMonths[s.unpaidMonths.length - 1] + 1);
        svg += `<rect class="unpaid" x="${u0.toFixed(1)}" y="${base + 3}" width="${Math.max(2, u1 - u0).toFixed(1)}" height="5" rx="2"><title>未払利息が発生（第${s.unpaidMonths[0]}回〜）</title></rect>`;
      }
    });
    // 当初の返済額
    const refY = ys(r.initialPayment).toFixed(1);
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${refY}" y2="${refY}" stroke="var(--ref-line)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
    svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${base}" y2="${base}" stroke="var(--text-secondary)"/>`;

    // 年の目盛り
    const yearStep = n / 12 > 20 ? (narrow ? 10 : 5) : n / 12 > 8 ? 2 : 1;
    for (let yv = 0; yv * 12 <= n; yv += yearStep) {
      const x = xs(yv * 12 + 1);
      const anchor = yv === 0 ? 'start' : yv * 12 >= n ? 'end' : 'middle';
      svg += `<text x="${x.toFixed(1)}" y="${base + 22}" text-anchor="${anchor}">${yv}年</text>`;
    }
    // 金利の変更（▲）
    const rateMarks = [{ month: 1, rate: p.initialRate }].concat(
      r.rows.filter((x) => x.events.some((e) => e.type === 'rate')).map((x) => ({ month: x.month, rate: x.rate }))
    );
    let lastRateEnd = -Infinity;
    rateMarks.forEach((mk) => {
      const x = xs(mk.month);
      const yT = base + 32;
      svg += `<path d="M${x.toFixed(1)},${yT} l-5,8 h10 z" fill="var(--text-primary)"><title>${dateOf(mk.month)}から金利 ${pct(mk.rate)}</title></path>`;
      const label = pct(mk.rate);
      const lw = label.length * 7;
      if (x - lw / 2 > lastRateEnd + 4 || mk.month === 1) {
        const anchor = mk.month === 1 ? 'start' : 'middle';
        svg += `<text x="${(mk.month === 1 ? x - 4 : x).toFixed(1)}" y="${yT + 22}" text-anchor="${anchor}">${label}</text>`;
        lastRateEnd = mk.month === 1 ? x + lw : x + lw / 2;
      }
    });

    const anyCap = segs.some((s) => s.capped);
    const anyUnpaid = segs.some((s) => s.unpaidMonths.length);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="毎月返済額の段差。${segs
      .map((s) => `${dateOf(s.start)}から${yen(s.payment)}`)
      .join('、')}">${svg}</svg>
      <div class="steps-legend">
        <span><span class="sw" style="background:var(--series-1)"></span>毎月返済額</span>
        <span><span class="sw" style="border-top:2px dashed var(--ref-line);height:0;width:18px;border-radius:0;vertical-align:3px"></span>当初の返済額</span>
        <span>▲ 金利の変更</span>
        ${anyCap ? '<span><span class="sw hatch"></span>125%上限で抑えた期間</span>' : ''}
        ${anyUnpaid ? '<span><span class="sw" style="background:var(--series-2)"></span>未払利息が出ている期間</span>' : ''}
        ${r.finalLump > 0 ? `<span>最終回に ${yen(r.finalLump)} を一括清算</span>` : ''}
      </div>`;
  }

  // ---------- 内訳グラフ ----------
  function niceStep(max, count) {
    const raw = max / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }

  let chartGeo = null;
  function renderChart(r) {
    const el = $('chart');
    const p = r.params;
    const lastRow = r.rows[r.rows.length - 1];
    const val = (x) => {
      const interest = x.interestPaid + x.unpaidPaid;
      // 最終回の一括清算は桁が違うため、約定返済額で表示
      if (x === lastRow && r.finalLump > 0) return { principal: Math.max(0, x.scheduled - interest), interest: Math.min(interest, x.scheduled) };
      return { principal: x.principal, interest };
    };
    const rows = r.rows;
    const W = Math.max(300, el.clientWidth || 800);
    const H = Math.round(Math.min(360, Math.max(230, W * 0.42)));
    const m = { t: 12, r: 16, b: 30, l: 56 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const maxY = Math.max(...rows.map((x) => { const v = val(x); return v.principal + v.interest; }), r.initialPayment) * 1.08;
    const step = niceStep(maxY, 5);
    const yMax = Math.ceil(maxY / step) * step;
    const n = p.months;
    const ys = (v) => m.t + ih - (v / yMax) * ih;
    const xl = (k) => m.l + ((k - 1) / n) * iw;

    let principalPath = '';
    let interestTop = '';
    let principalRev = '';
    rows.forEach((x, i) => {
      const v = val(x);
      const x0 = xl(x.month).toFixed(1);
      const x1 = xl(x.month + 1).toFixed(1);
      const a = ys(v.principal).toFixed(1);
      const b = ys(v.principal + v.interest).toFixed(1);
      principalPath += `${i ? 'L' : 'M'}${x0},${a}L${x1},${a}`;
      interestTop += `${i ? 'L' : 'M'}${x0},${b}L${x1},${b}`;
      principalRev = `L${x1},${a}L${x0},${a}` + principalRev;
    });
    const base = ys(0).toFixed(1);
    const lastX = xl(lastRow.month + 1).toFixed(1);
    const principalArea = `${principalPath}L${lastX},${base}L${m.l},${base}Z`;
    const interestArea = `${interestTop}${principalRev}Z`;

    let grid = '';
    for (let v = 0; v <= yMax + 1; v += step) {
      const y = ys(v).toFixed(1);
      grid += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" stroke="var(--grid)"/>`;
      grid += `<text x="${m.l - 6}" y="${+y + 4}" text-anchor="end">${(v / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 1 })}万</text>`;
    }
    const yearStep = n / 12 > 20 ? (W < 560 ? 10 : 5) : n / 12 > 8 ? 2 : 1;
    for (let yv = 0; yv * 12 <= n; yv += yearStep) {
      const x = xl(yv * 12 + 1);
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
    chartGeo = { W, H, m, iw, ih, n, count: rows.length };

    $('legend').innerHTML = `<span><span class="sw" style="background:var(--series-1)"></span>元本</span>
      <span><span class="sw" style="background:var(--series-2)"></span>利息</span>
      <span><span class="sw line"></span>当初の毎月返済額（${yen(r.initialPayment)}）</span>
      ${r.finalLump > 0 ? '<span>※最終回の一括清算額はグラフ外</span>' : ''}`;

    const svg = el.querySelector('svg');
    const hit = svg.querySelector('#hit');
    const pick = (evt) => {
      const pt = svg.getBoundingClientRect();
      const sx = ((evt.clientX - pt.left) / pt.width) * W;
      const k = Math.min(rows.length, Math.max(1, Math.ceil(((sx - m.l) / iw) * n)));
      showMonth(k, evt.clientX, evt.clientY);
    };
    hit.addEventListener('pointermove', pick);
    hit.addEventListener('pointerdown', pick);
    hit.addEventListener('pointerleave', () => {
      if (document.activeElement !== el) hideTip();
    });
  }

  function hideTip() {
    $('tooltip').hidden = true;
    const cross = document.querySelector('#chart #cross');
    if (cross) cross.setAttribute('visibility', 'hidden');
  }

  /** k回目の内容をツールチップで表示。座標がなければ十字線の位置に出す */
  function showMonth(k, cx, cy) {
    const r = state.result;
    const x = r && r.rows[k - 1];
    if (!x || !chartGeo) return;
    state.cursor = k;
    const g = chartGeo;
    const svg = document.querySelector('#chart svg');
    const cross = svg.querySelector('#cross');
    const sx = g.m.l + ((k - 0.5) / g.n) * g.iw;
    cross.setAttribute('x1', sx.toFixed(1));
    cross.setAttribute('x2', sx.toFixed(1));
    cross.setAttribute('visibility', 'visible');
    const tip = $('tooltip');
    const memo = eventText(x);
    tip.innerHTML = `<b>第${k}回</b> ${dateOf(k)}<br>
      <div class="tt-row"><span>金利</span><span>${pct(x.rate)}</span></div>
      <div class="tt-row"><span>返済額</span><span>${yen(x.payment)}</span></div>
      <div class="tt-row"><span><span class="sw" style="background:var(--series-1)"></span>元本</span><span>${yen(x.principal)}</span></div>
      <div class="tt-row"><span><span class="sw" style="background:var(--series-2)"></span>利息</span><span>${yen(x.interestPaid + x.unpaidPaid)}</span></div>
      ${x.unpaid > 0 ? `<div class="tt-row"><span>未払利息残高</span><span>${yen(x.unpaid)}</span></div>` : ''}
      <div class="tt-row"><span>残高</span><span>${man(x.balance)}</span></div>
      ${memo ? `<div style="margin-top:4px;color:var(--text-secondary)">${esc(memo)}</div>` : ''}`;
    tip.hidden = false;
    if (cx == null) {
      const rect = svg.getBoundingClientRect();
      cx = rect.left + (sx / g.W) * rect.width;
      cy = rect.top + rect.height * 0.3;
    }
    const tw = tip.offsetWidth;
    const left = cx + 16 + tw > window.innerWidth ? cx - tw - 16 : cx + 16;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, cy - 40)}px`;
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

  // ---------- 表の共通処理 ----------
  /** 狭い画面で1件ずつのリストにするため、各セルに見出しを持たせる */
  function labelCells(root) {
    root.querySelectorAll('table.stack').forEach((t) => {
      const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent);
      t.querySelectorAll('tbody tr').forEach((tr) => {
        [...tr.children].forEach((td, i) => td.setAttribute('data-l', heads[i] || ''));
      });
    });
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
          when = `第${it.changeRow.month}回（${dateOf(it.changeRow.month)}）から${c ? `<span class="sub">${yen(c.before)} → ${yen(c.after)}</span>` : ''}`;
        } else when = '<span class="sub">この変更だけでは変わらない（次の金利変更・見直しへ）</span>';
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
    $('rateImpact').innerHTML = `<table class="data stack"><thead><tr>
      <th>金利が変わる時期</th><th class="num">金利</th><th class="num">変更前月の返済</th><th class="num">変更月の返済</th><th class="num">内訳の変化</th><th>毎月返済額が変わるのは</th>
    </tr></thead><tbody>${rows}</tbody></table>`;
    labelCells($('rateImpact'));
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
          <td class="num">${yen(c.before)} → <b>${yen(c.after)}</b>${c.capped ? `<span class="sub">本来 ${yen(c.uncapped)}</span>` : ''}</td>
          <td class="num"><span class="${c.diff > 0 ? 'up' : 'down'}">${signed(c.diff)}</span><span class="sub">${c.diff > 0 ? '+' : ''}${ratio}%</span></td>
          <td class="num">利息 ${yen(c.row.interestPaid + c.row.unpaidPaid)}<span class="sub">元本 ${yen(c.row.principal)}${c.row.unpaid > 0 ? `／未払利息残 ${yen(c.row.unpaid)}` : ''}</span></td>
          <td class="num">${man(c.row.balance + c.row.principal)}</td>
        </tr>`;
      })
      .join('');
    const lump = r.finalLump > 0
      ? `<p class="hint">最終回（第${r.paidOffMonth}回・${dateOf(r.paidOffMonth)}）は、残った元本と未払利息 ${yen(r.finalLump)} を上乗せして一括清算します。</p>`
      : '';
    $('changes').innerHTML = `<table class="data stack"><thead><tr>
      <th>変わる時期</th><th>理由</th><th class="num">適用金利</th><th class="num">毎月返済額</th><th class="num">増減</th><th class="num">変更後の内訳</th><th class="num">見直し時の残高</th>
    </tr></thead><tbody>${rows}</tbody></table>${lump}`;
    labelCells($('changes'));
  }

  // ---------- 当初の返済額を維持する繰上返済 ----------
  function renderPlan(params, r) {
    const el = $('plan');
    if (params.method !== 'annuity') {
      el.innerHTML = '<p class="empty-msg">元金均等返済は返済額が毎月変わるため、この計算は元利均等返済のみ対象です。</p>';
      return;
    }
    const plan = L.planToKeepInitial(params);
    if (!plan.steps.length) {
      el.innerHTML = `<p class="empty-msg">毎月返済額が当初（${yen(r.initialPayment)}）を上回る見直しはありません。繰上返済は不要です。</p>`;
      return;
    }
    const rows = plan.steps
      .map(
        (s) => `<tr>
        <td>${whenCell(s.month)}</td>
        <td class="num">${pct(s.rate)}</td>
        <td class="num"><span class="up">${yen(s.paymentWithout)}</span><span class="sub">当初比 ${signed(s.paymentWithout - plan.target)}</span></td>
        <td class="num"><b>${yen(s.amount)}</b><span class="sub">約 ${Math.ceil(s.amount / 10000).toLocaleString('ja-JP')}万円</span></td>
        <td class="num">${yen(s.paymentWith)}</td>
      </tr>`
      )
      .join('');
    el.innerHTML = `<p class="hint">毎月返済額が当初の ${yen(plan.target)} を上回るたびに、その直前に繰上返済して当初額に戻す場合です。${params.prepayments.length ? '入力済みの繰上返済を反映したうえで計算しています。' : ''}</p>
      <div class="table-wrap"><table class="data stack"><thead><tr>
        <th>繰上返済の時期</th><th class="num">その時の金利</th><th class="num">繰上げしない場合の返済額</th><th class="num">必要な繰上返済額</th><th class="num">繰上げ後の返済額</th>
      </tr></thead><tbody>${rows}</tbody></table></div>
      <div class="plan-summary">
        <div class="result-box">必要額の合計 <span class="big">${yen(plan.total)}</span><br>
          <span class="hint">利息の軽減 ${yen(plan.interestSaved)}／総返済額（繰上返済含む） ${man(plan.result.totalPaid)}</span></div>
        <button type="button" class="btn" id="applyPlan">この計画を繰上返済に反映</button>
      </div>`;
    labelCells(el);
    $('applyPlan').addEventListener('click', () => addPrepayments(plan.steps.map((s) => ({ month: s.month, amount: s.amount, type: 'reduce' }))));
  }

  function setWhen(id, w) {
    const p = $(id);
    p.textContent = w.text;
    p.classList.toggle('error', w.error);
  }

  function calcCustom() {
    const params = state.params;
    const r = state.result;
    const out = $('cpResult');
    if (!params || !r) return;
    const w = describeWhen(num('cpYear'), num('cpMonth'), 'の返済の直前');
    setWhen('cpWhen', w);
    if (params.method !== 'annuity') {
      out.innerHTML = '<p class="empty-msg">元利均等返済のみ計算できます。</p>';
      return;
    }
    if (w.error) {
      out.innerHTML = '';
      return;
    }
    const k = w.k;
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
      <div class="plan-summary"><button type="button" class="btn ghost" id="cpApply">繰上返済に反映</button></div>
    </div>`;
    $('cpApply').addEventListener('click', () => addPrepayments([{ month: k, amount: req.amount, type: 'reduce' }]));
  }

  // ---------- 軽減型と短縮型の比較 ----------
  function calcCompare() {
    const params = state.params;
    const out = $('cmpResult');
    if (!params || !state.result) return;
    const w = describeWhen(num('cmpYear'), num('cmpMonth'), 'の返済の直前');
    setWhen('cmpWhen', w);
    const amount = Math.round(num('cmpAmount') * 10000);
    const lastMonth = state.result.rows[state.result.rows.length - 1].month;
    if (w.error) {
      out.innerHTML = '';
      return;
    }
    const k = w.k;
    if (k >= lastMonth) {
      out.innerHTML = '<p class="empty-msg">この時期にはすでに完済しています。</p>';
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
      b.addEventListener('click', () => addPrepayments([{ month: k, amount, type: b.dataset.apply }]))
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
      el.innerHTML = `<table class="data stack"><thead><tr>
        <th>年</th><th class="num">金利</th><th class="num">年間返済額</th><th class="num">うち元本</th><th class="num">うち利息</th><th class="num">繰上返済</th><th class="num">年末残高</th><th class="num">未払利息</th>
      </tr></thead><tbody>${rows}</tbody></table>`;
    } else {
      const rows = r.rows
        .map((x) => {
          const memo = eventText(x);
          return `<tr class="${memo ? 'hl' : ''}">
            <td>第${x.month}回<span class="sub">${dateOf(x.month)}</span></td>
            <td class="num">${pct(x.rate)}</td>
            <td class="num">${yen(x.payment)}</td>
            <td class="num">${yen(x.principal)}</td>
            <td class="num">${yen(x.interestPaid + x.unpaidPaid)}</td>
            <td class="num">${x.unpaid ? yen(x.unpaid) : '—'}</td>
            <td class="num">${yen(x.balance)}</td>
            <td class="wrap">${esc(memo)}</td>
          </tr>`;
        })
        .join('');
      el.innerHTML = `<table class="data stack"><thead><tr>
        <th>回</th><th class="num">金利</th><th class="num">返済額</th><th class="num">元本</th><th class="num">利息</th><th class="num">未払利息残</th><th class="num">残高</th><th>メモ</th>
      </tr></thead><tbody>${rows}</tbody></table>`;
    }
    labelCells(el);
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
    return {
      fields,
      rateType: rateType(),
      rateChanges: state.rateChanges,
      prepayments: state.prepayments,
      preset: state.preset,
      view: state.view,
    };
  }
  function restore(data) {
    const d = data || window.claude?.hot?.data;
    if (!d || !d.fields) return false;
    for (const id of FIELD_IDS) {
      const e = $(id);
      if (!e || !(id in d.fields)) continue;
      if (e.type === 'checkbox') e.checked = !!d.fields[id];
      else e.value = d.fields[id];
    }
    const rt = document.querySelector(`input[name="rateType"][value="${d.rateType}"]`);
    if (rt) rt.checked = true;
    if (Array.isArray(d.rateChanges)) state.rateChanges = d.rateChanges;
    if (Array.isArray(d.prepayments)) state.prepayments = d.prepayments.map((x) => ({ type: 'reduce', ...x }));
    if (d.preset && PRESETS[d.preset]) state.preset = d.preset;
    if (d.view === 'month' || d.view === 'year') state.view = d.view;
    return true;
  }

  // ---------- 初期化 ----------
  function init(data) {
    const restored = restore(data);
    setPreset(state.preset);
    const v = document.querySelector(`input[name="view"][value="${state.view}"]`);
    if (v) v.checked = true;
    renderList('rate');
    renderList('pre');
    bindList('rate');
    bindList('pre');

    // スマホでは繰上返済のセクションを最初は閉じておく
    if (!restored && window.matchMedia('(max-width: 960px)').matches && !state.prepayments.length) {
      $('preList').closest('details').open = false;
    }

    $('form').addEventListener('input', (e) => {
      const t = e.target;
      if (t.closest('.edit-list') || t.closest('.generator') || t.type === 'radio') return;
      if (t.id === 'initialRate' && state.preset !== 'custom') applyPreset(state.preset);
      if (t.id === 'years' || t.id === 'start') {
        updateWhens('rate');
        updateWhens('pre');
      }
      schedule();
    });
    $('form').addEventListener('change', (e) => {
      const t = e.target;
      if (t.name === 'preset') {
        pushUndo();
        setPreset(t.value);
        if (t.value !== 'custom') {
          applyPreset(t.value);
          toast(`金利シナリオを「${t.parentElement.textContent.trim()}」にしました`);
        }
        update();
        return;
      }
      if (t.name === 'rateType' || t.id === 'method' || t.id === 'applyRules') update();
    });
    $('form').addEventListener('submit', (e) => e.preventDefault());

    $('addRate').addEventListener('click', () => {
      const last = state.rateChanges[state.rateChanges.length - 1];
      state.rateChanges.push(
        last
          ? { y: (last.y || 0) + 1, m: last.m || 0, rate: Math.round((Number(last.rate) + 0.25) * 1000) / 1000 }
          : { y: 1, m: 0, rate: Math.round((num('initialRate') + 0.25) * 1000) / 1000 }
      );
      setPreset('custom');
      renderList('rate');
      update();
      const inputs = $('rateList').querySelectorAll('input[data-k="y"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });
    $('addPre').addEventListener('click', () => {
      state.prepayments.push({ y: 5, m: 0, amount: 100, type: 'reduce' });
      renderList('pre');
      update();
      const inputs = $('preList').querySelectorAll('input[data-k="y"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });
    $('genApply').addEventListener('click', () => {
      pushUndo();
      const list = L.stepScenario({
        initialRate: num('initialRate'),
        startYear: Math.max(0, Math.round(num('genStart'))),
        everyYears: Math.max(1, Math.round(num('genEvery', 1))),
        step: num('genStep'),
        maxRate: num('genMax'),
        months: termMonths(),
      });
      state.rateChanges = list.map((c) => ({ y: Math.floor((c.month - 1) / 12), m: (c.month - 1) % 12, rate: c.rate }));
      setPreset('custom');
      renderList('rate');
      update();
      toast('金利シナリオを置き換えました');
    });
    $('toastUndo').addEventListener('click', undo);

    ['cpYear', 'cpMonth', 'cpTarget'].forEach((id) => $(id).addEventListener('input', calcCustom));
    ['cmpYear', 'cmpMonth', 'cmpAmount'].forEach((id) => $(id).addEventListener('input', calcCompare));

    document.querySelectorAll('input[name="view"]').forEach((b) =>
      b.addEventListener('change', () => {
        state.view = b.value;
        renderSchedule(state.result);
      })
    );

    // グラフのキーボード操作
    const chart = $('chart');
    chart.addEventListener('keydown', (e) => {
      const r = state.result;
      if (!r) return;
      const max = r.rows.length;
      const moves = { ArrowRight: 1, ArrowLeft: -1, PageUp: 12, PageDown: -12 };
      let k = state.cursor;
      if (e.key in moves) k += moves[e.key];
      else if (e.key === 'Home') k = 1;
      else if (e.key === 'End') k = max;
      else if (e.key === 'Escape') return hideTip();
      else return;
      e.preventDefault();
      showMonth(Math.min(max, Math.max(1, k)));
    });
    chart.addEventListener('focus', () => showMonth(Math.min(state.cursor, state.result ? state.result.rows.length : 1)));
    chart.addEventListener('blur', hideTip);
    window.addEventListener('scroll', () => {
      if (document.activeElement !== chart) hideTip();
    }, { passive: true });

    let rt = 0;
    let lastW = window.innerWidth;
    window.addEventListener('resize', () => {
      if (window.innerWidth === lastW) return;
      lastW = window.innerWidth;
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (!state.result) return;
        renderSteps(state.result);
        renderChart(state.result);
      }, 150);
    });

    update();
    window.claude?.hot?.snapshot?.(snapshot);
  }

  const hot = window.claude?.hot;
  if (hot?.ready) hot.ready(init);
  else init();
})();
