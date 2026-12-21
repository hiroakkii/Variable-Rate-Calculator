/*
 * 住宅ローン計算エンジン
 *  - 元利均等 / 元金均等
 *  - 変動金利の 5年ルール・125%ルール（元利均等のみ）
 *  - 未払利息の発生と最終回での一括清算
 *  - 繰上返済（返済額軽減型・期間短縮型）と、当初返済額に戻すための必要額の算出
 *
 * 金額はすべて円単位。利息は円未満切り捨て、毎月返済額は円未満四捨五入。
 * ブラウザでは window.LoanCalc、Node では module.exports として使える。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LoanCalc = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const REVIEW_INTERVAL = 60; // 5年 = 60回
  const CAP_RATIO = 1.25;

  /** 元利均等の毎月返済額（円未満四捨五入） */
  function annuityPayment(balance, monthlyRate, months) {
    if (months <= 0) return balance;
    if (monthlyRate === 0) return Math.round(balance / months);
    const f = Math.pow(1 + monthlyRate, months);
    return Math.round((balance * monthlyRate * f) / (f - 1));
  }

  /** 毎月返済額 payment で months 回返せる元本（年金現価） */
  function presentValue(payment, monthlyRate, months) {
    if (monthlyRate === 0) return payment * months;
    return (payment * (1 - Math.pow(1 + monthlyRate, -months))) / monthlyRate;
  }

  /** 支払回 k（1始まり）に適用される年利(%) */
  function rateAt(params, k) {
    let rate = params.initialRate;
    let best = 0;
    for (const c of params.rateChanges || []) {
      if (c.month <= k && c.month >= best) {
        best = c.month;
        rate = c.rate;
      }
    }
    return rate;
  }

  function normalize(params) {
    const p = Object.assign(
      { method: 'annuity', applyRules: true, rateChanges: [], prepayments: [] },
      params
    );
    p.principal = Math.round(p.principal);
    p.months = Math.round(p.months);
    p.rateChanges = (p.rateChanges || [])
      .filter((c) => c.month >= 2 && c.month <= p.months && isFinite(c.rate))
      .slice()
      .sort((a, b) => a.month - b.month);
    p.prepayments = (p.prepayments || [])
      .filter((x) => x.month >= 2 && x.month <= p.months && x.amount > 0)
      .slice()
      .sort((a, b) => a.month - b.month);
    p.rulesActive = p.method === 'annuity' && !!p.applyRules;
    return p;
  }

  /**
   * 返済スケジュールを計算する。
   * params: {
   *   principal: 借入額(円), months: 返済回数, method: 'annuity'|'equalPrincipal',
   *   initialRate: 当初年利(%), rateChanges: [{month, rate}] month 回目の返済から適用,
   *   applyRules: 5年・125%ルールを適用するか,
   *   prepayments: [{month, amount}] month 回目の返済の直前に繰上返済（返済額軽減型）
   * }
   */
  function simulate(rawParams) {
    const p = normalize(rawParams);
    const rows = [];
    let balance = p.principal;
    let unpaid = 0; // 未払利息
    let payment = 0; // 約定の毎月返済額（元利均等）
    let fixedPrincipal = 0; // 元金均等の毎月元金
    let endMonth = p.months; // 最終回（期間短縮型の繰上返済で早まる）
    let prevRate = null;
    let paymentRate = null; // 現在の返済額を算出したときの金利
    let paymentCapped = false; // 現在の返済額が125%上限で抑えられているか

    for (let k = 1; k <= endMonth; k++) {
      if (balance <= 0 && unpaid <= 0) break;
      const rate = rateAt(p, k);
      const r = rate / 100 / 12;
      const events = [];

      // 繰上返済（未払利息 → 元本の順に充当）
      let prepaid = 0;
      let prepaidPrincipal = 0;
      let reduced = false; // 返済額軽減型があったか（返済額を再計算する）
      let shortened = false; // 期間短縮型があったか（返済期間を短くする）
      const pre = p.prepayments.filter((x) => x.month === k);
      for (const x of pre) {
        if (x.type === 'shorten') shortened = true;
        else reduced = true;
        let amt = Math.round(x.amount);
        const toUnpaid = Math.min(amt, unpaid);
        unpaid -= toUnpaid;
        amt -= toUnpaid;
        const toPrincipal = Math.min(amt, balance);
        balance -= toPrincipal;
        prepaid += toUnpaid + toPrincipal;
        prepaidPrincipal += toPrincipal;
      }
      if (balance <= 0 && unpaid <= 0) {
        if (prepaid > 0) events.push({ type: 'prepay', amount: prepaid, kind: shortened ? 'shorten' : 'reduce' });
        const row = makeRow(k, rate, 0, 0, 0, 0, 0, 0, 0, prepaid, events, false);
        row.endMonth = k;
        rows.push(row);
        break;
      }
      const shortenOnly = shortened && prepaid > 0 && !reduced;
      if (prepaid > 0 && !shortenOnly) events.push({ type: 'prepay', amount: prepaid, kind: 'reduce' });
      const remaining = endMonth - k + 1;
      // 期間短縮型では、返済額は繰上返済しなかった場合と同じ額で決める
      const calcBalance = shortenOnly ? balance + prepaidPrincipal : balance;

      const rateChanged = prevRate !== null && rate !== prevRate;
      if (rateChanged) events.push({ type: 'rate', from: prevRate, to: rate });

      let capped = false;
      if (p.method === 'annuity') {
        if (k === 1) {
          payment = annuityPayment(balance, r, remaining);
          paymentRate = rate;
        } else if (p.rulesActive) {
          const isReview = (k - 1) % REVIEW_INTERVAL === 0;
          // 見直し時に金利が前回算出時と同じなら返済額は据え置き
          const needsReview =
            isReview && (rate !== paymentRate || paymentCapped || unpaid > 0);
          if (needsReview || reduced) {
            let calc = annuityPayment(calcBalance, r, remaining);
            // 端数処理による1円程度の差では返済額を変えない
            if (needsReview && Math.abs(calc - payment) <= 1) calc = payment;
            // 125%ルール: 直前の返済額の1.25倍が上限
            const cap = Math.floor(payment * CAP_RATIO);
            let next = calc;
            if (calc > cap) {
              next = cap;
              capped = true;
            }
            if (needsReview) events.push({ type: 'review', calc, cap, capped });
            payment = next;
            paymentRate = rate;
            paymentCapped = capped;
          }
        } else if (rateChanged || reduced) {
          payment = annuityPayment(calcBalance, r, remaining);
          paymentRate = rate;
        }
      } else {
        if (k === 1 || reduced) fixedPrincipal = Math.round(balance / remaining);
      }

      // 期間短縮型：返済額はそのままで、払い終えるまでの回数を短くする
      if (shortenOnly) {
        const before = endMonth;
        let n = remaining;
        if (p.method === 'annuity') {
          for (let i = 1; i <= remaining; i++) {
            if (annuityPayment(balance, r, i) <= payment) { n = i; break; }
          }
        } else if (fixedPrincipal > 0) {
          n = Math.min(remaining, Math.ceil(balance / fixedPrincipal));
        }
        endMonth = k + n - 1;
        events.push({ type: 'prepay', amount: prepaid, kind: 'shorten', from: before, to: endMonth });
      }

      const interest = Math.floor(balance * r);
      let scheduled;
      if (p.method === 'annuity') scheduled = payment;
      else scheduled = Math.min(fixedPrincipal, balance) + interest;

      // 最終回は残元本と未払利息を一括清算
      const isLast = k === endMonth;
      let pay = isLast ? balance + interest + unpaid : scheduled;

      let rest = pay;
      const interestPaid = Math.min(rest, interest);
      rest -= interestPaid;
      const newUnpaid = interest - interestPaid;
      const unpaidPaid = Math.min(rest, unpaid);
      rest -= unpaidPaid;
      const principalPaid = Math.min(rest, balance);
      rest -= principalPaid;
      pay -= rest; // 完済時の端数調整
      unpaid = unpaid - unpaidPaid + newUnpaid;
      balance -= principalPaid;

      if (newUnpaid > 0) events.push({ type: 'unpaid', amount: newUnpaid });
      if (isLast && pay > scheduled + 1 && p.method === 'annuity') {
        events.push({ type: 'lump', amount: pay - scheduled });
      }

      const row = makeRow(
        k, rate, pay, scheduled, interest, interestPaid, unpaidPaid,
        principalPaid, balance, prepaid, events, capped
      );
      row.unpaid = unpaid;
      row.endMonth = endMonth;
      rows.push(row);
      prevRate = rate;
    }

    return summarize(p, rows);
  }

  function makeRow(k, rate, pay, scheduled, interest, interestPaid, unpaidPaid,
    principalPaid, balance, prepaid, events, capped) {
    return {
      month: k,
      rate,
      payment: pay,
      scheduled,
      interest,
      interestPaid,
      unpaidPaid,
      principal: principalPaid,
      balance,
      unpaid: 0,
      endMonth: k,
      prepaid,
      capped,
      events,
    };
  }

  function summarize(p, rows) {
    let totalPaid = 0;
    let totalInterest = 0;
    let totalPrepaid = 0;
    let maxPayment = 0;
    let maxUnpaid = 0;
    for (const row of rows) {
      totalPaid += row.payment;
      totalInterest += row.interestPaid + row.unpaidPaid;
      totalPrepaid += row.prepaid;
      if (row !== rows[rows.length - 1]) maxPayment = Math.max(maxPayment, row.scheduled);
      maxUnpaid = Math.max(maxUnpaid, row.unpaid);
    }
    const last = rows[rows.length - 1];
    const lump = last && last.events.find((e) => e.type === 'lump');
    const initialPayment = rows.length ? rows[0].scheduled : 0;
    return {
      params: p,
      rows,
      initialPayment,
      totalPaid: totalPaid + totalPrepaid,
      totalInterest,
      totalPrepaid,
      maxPayment: Math.max(maxPayment, initialPayment),
      maxUnpaid,
      finalLump: lump ? lump.amount : 0,
      paidOffMonth: last ? last.month : 0,
      paymentChanges: paymentChanges(p, rows),
      rateImpacts: rateImpacts(p, rows),
    };
  }

  /** 毎月返済額（約定額）が変わるタイミングの一覧 */
  function paymentChanges(p, rows) {
    const list = [];
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const row = rows[i];
      if (i === rows.length - 1) break; // 最終回の清算は別表示
      if (p.method !== 'annuity') continue;
      if (row.scheduled !== prev.scheduled) {
        const review = row.events.find((e) => e.type === 'review');
        let reason;
        if (row.events.some((e) => e.type === 'prepay' && e.kind === 'reduce')) reason = '繰上返済（返済額軽減型）による再計算';
        else if (review) reason = '5年ごとの返済額見直し';
        else reason = '金利変更に伴う再計算';
        list.push({
          month: row.month,
          before: prev.scheduled,
          after: row.scheduled,
          diff: row.scheduled - prev.scheduled,
          rate: row.rate,
          reason,
          capped: row.capped,
          uncapped: review ? review.calc : row.scheduled,
          row,
          prevRow: prev,
        });
      }
    }
    return list;
  }

  /** 金利変更ごとの、変更前後の内訳と返済額が変わる時期 */
  function rateImpacts(p, rows) {
    const list = [];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const ev = row.events.find((e) => e.type === 'rate');
      if (!ev) continue;
      const prev = rows[i - 1];
      let changeRow = null;
      for (let j = i; j < rows.length; j++) {
        if (j === rows.length - 1) break;
        if (rows[j].scheduled !== rows[j - 1].scheduled) {
          changeRow = rows[j];
          break;
        }
        // 次の金利変更が来たら、この変更単独での返済額変更はない
        if (j > i && rows[j].events.some((e) => e.type === 'rate')) break;
      }
      list.push({ month: row.month, from: ev.from, to: ev.to, prevRow: prev, row, changeRow });
    }
    return list;
  }

  /**
   * month 回目の返済の直前に繰上返済（返済額軽減型）をして、
   * その回以降の毎月返済額を targetPayment 以下にするための必要額。
   * baseParams の既存の繰上返済は維持したうえで計算する。
   */
  function requiredPrepayment(baseParams, month, targetPayment) {
    const p = normalize(baseParams);
    if (p.method !== 'annuity' || month < 2 || month > p.months) return null;
    const before = simulate(baseParams);
    const prevRow = before.rows.find((r) => r.month === month - 1);
    if (!prevRow) return null;
    const balance = prevRow.balance;
    const unpaid = prevRow.unpaid;
    if (balance <= 0) return null;
    const r = rateAt(p, month) / 100 / 12;
    const remaining = prevRow.endMonth - month + 1;
    if (remaining <= 0) return null;

    let target = Math.max(0, balance - presentValue(targetPayment, r, remaining));
    target = Math.ceil(target);
    const withPre = (amt) =>
      Object.assign({}, baseParams, {
        prepayments: (baseParams.prepayments || []).concat(
          amt > 0 ? [{ month, amount: amt }] : []
        ),
      });
    // 返済額の端数処理で 1 円超えることがあるため検証して微調整
    let amount = target + Math.ceil(unpaid);
    let res = simulate(withPre(amount));
    let guard = 0;
    while (guard++ < 200) {
      const row = res.rows.find((x) => x.month === month);
      if (!row || row.scheduled <= targetPayment) break;
      amount += Math.max(1, Math.ceil((row.scheduled - targetPayment) * remaining * 0.5));
      res = simulate(withPre(amount));
    }
    return {
      month,
      amount,
      balanceBefore: balance,
      unpaidBefore: unpaid,
      rate: rateAt(p, month),
      paymentWithout: (before.rows.find((x) => x.month === month) || {}).scheduled,
      paymentWith: (res.rows.find((x) => x.month === month) || {}).scheduled,
      interestSaved: before.totalInterest - res.totalInterest,
      result: res,
    };
  }

  /**
   * 返済額が当初額を上回るたびに繰上返済して、当初の返済額を維持する計画。
   * 既存の繰上返済に追加する形で、時系列順に必要額を積み上げる。
   */
  function planToKeepInitial(baseParams) {
    const p = normalize(baseParams);
    if (p.method !== 'annuity') return { steps: [], result: simulate(baseParams) };
    const first = simulate(baseParams);
    const target = first.initialPayment;
    let params = Object.assign({}, baseParams, {
      prepayments: (baseParams.prepayments || []).slice(),
    });
    const steps = [];
    for (let i = 0; i < 40; i++) {
      const res = simulate(params);
      const ev = res.paymentChanges.find((c) => c.after > target);
      if (!ev) break;
      const req = requiredPrepayment(params, ev.month, target);
      if (!req || req.amount <= 0) break;
      steps.push({
        month: ev.month,
        amount: req.amount,
        paymentWithout: ev.after,
        paymentWith: req.paymentWith,
        rate: ev.rate,
      });
      params = Object.assign({}, params, {
        prepayments: params.prepayments.concat([{ month: ev.month, amount: req.amount }]),
      });
    }
    const result = simulate(params);
    return {
      steps,
      target,
      total: steps.reduce((s, x) => s + x.amount, 0),
      result,
      interestSaved: first.totalInterest - result.totalInterest,
    };
  }

  /**
   * 同じ時期・同じ金額の繰上返済を、返済額軽減型と期間短縮型で比べる。
   * baseParams の既存の繰上返済は維持する。
   */
  function comparePrepayment(baseParams, month, amount) {
    const base = simulate(baseParams);
    const run = (type) =>
      simulate(Object.assign({}, baseParams, {
        prepayments: (baseParams.prepayments || []).concat([{ month, amount, type }]),
      }));
    const pick = (res) => {
      const row = res.rows.find((x) => x.month === month);
      const last = res.rows[res.rows.length - 1];
      return {
        result: res,
        paymentAfter: row ? row.scheduled : 0,
        paidOffMonth: last ? last.month : 0,
        totalInterest: res.totalInterest,
        totalPaid: res.totalPaid,
        interestSaved: base.totalInterest - res.totalInterest,
        monthsShortened: (base.rows.length ? base.rows[base.rows.length - 1].month : 0) - (last ? last.month : 0),
        finalLump: res.finalLump,
        maxPayment: res.maxPayment,
      };
    };
    return { base: pick(base), reduce: pick(run('reduce')), shorten: pick(run('shorten')) };
  }

  /** 年ごとの集計 */
  function yearly(result) {
    const years = [];
    for (const row of result.rows) {
      const y = Math.floor((row.month - 1) / 12);
      if (!years[y]) {
        years[y] = { year: y + 1, payment: 0, principal: 0, interest: 0, prepaid: 0, balance: 0, unpaid: 0, rateMin: row.rate, rateMax: row.rate };
      }
      const t = years[y];
      t.payment += row.payment;
      t.principal += row.principal;
      t.interest += row.interestPaid + row.unpaidPaid;
      t.prepaid += row.prepaid;
      t.balance = row.balance;
      t.unpaid = row.unpaid;
      t.rateMin = Math.min(t.rateMin, row.rate);
      t.rateMax = Math.max(t.rateMax, row.rate);
    }
    return years.filter(Boolean);
  }

  /** 「○年後から○年ごとに +○%、上限○%」のシナリオを作る */
  function stepScenario({ initialRate, startYear, everyYears, step, maxRate, months }) {
    const list = [];
    let rate = initialRate;
    for (let y = startYear; y * 12 + 1 <= months; y += everyYears) {
      const next = Math.round(Math.min(maxRate, rate + step) * 1000) / 1000;
      if (next === rate) break;
      rate = next;
      list.push({ month: y * 12 + 1, rate });
      if (everyYears <= 0) break;
    }
    return list;
  }

  return {
    annuityPayment,
    presentValue,
    simulate,
    requiredPrepayment,
    planToKeepInitial,
    comparePrepayment,
    yearly,
    stepScenario,
    rateAt,
    REVIEW_INTERVAL,
    CAP_RATIO,
  };
});
