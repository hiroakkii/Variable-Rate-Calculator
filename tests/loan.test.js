'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/loan.js');

const base = { principal: 40000000, months: 420, initialRate: 0.5, applyRules: true };

test('固定金利の元利均等は一般的な計算式と一致し、完済する', () => {
  const r = L.simulate({ ...base, rateChanges: [] });
  assert.equal(r.initialPayment, 103834); // 4,000万円・35年・0.5%
  assert.equal(r.rows.length, 420);
  assert.equal(r.rows.at(-1).balance, 0);
  assert.equal(r.rows.at(-1).unpaid, 0);
  assert.equal(r.paymentChanges.length, 0);
});

test('5年ルール: 金利が上がっても61回目までは返済額が変わらない', () => {
  const r = L.simulate({ ...base, rateChanges: [{ month: 13, rate: 1.0 }] });
  for (const row of r.rows.slice(0, 60)) assert.equal(row.scheduled, 103834);
  assert.equal(r.paymentChanges[0].month, 61);
  // 金利上昇後は利息部分が増え、元本部分が減る
  const before = r.rows[11], after = r.rows[12];
  assert.ok(after.interest > before.interest);
  assert.ok(after.principal < before.principal);
  assert.equal(r.rateImpacts[0].changeRow.month, 61);
});

test('125%ルール: 見直し後の返済額は直前の1.25倍まで', () => {
  const r = L.simulate({ ...base, rateChanges: [{ month: 13, rate: 4.0 }] });
  const c = r.paymentChanges[0];
  assert.equal(c.month, 61);
  assert.equal(c.after, Math.floor(103834 * 1.25));
  assert.ok(c.capped);
  assert.ok(c.uncapped > c.after);
});

test('利息が返済額を超えると未払利息が発生し、最終回で一括清算される', () => {
  const r = L.simulate({ ...base, rateChanges: [{ month: 13, rate: 6.0 }] });
  assert.ok(r.maxUnpaid > 0);
  const last = r.rows.at(-1);
  assert.equal(last.balance, 0);
  assert.equal(last.unpaid, 0);
  assert.ok(r.finalLump > 0);
});

test('ルールを適用しない場合は金利変更月から返済額が変わる', () => {
  const r = L.simulate({ ...base, applyRules: false, rateChanges: [{ month: 13, rate: 1.0 }] });
  assert.equal(r.paymentChanges[0].month, 13);
  assert.equal(r.rows.at(-1).balance, 0);
});

test('必要繰上返済額: 適用後の返済額が当初額以下になる', () => {
  const params = { ...base, rateChanges: [{ month: 13, rate: 2.0 }] };
  const req = L.requiredPrepayment(params, 61, 103834);
  assert.ok(req.amount > 0);
  assert.ok(req.paymentWith <= 103834);
  // 1万円少なければ当初額を超える（必要最小限であること）
  const less = L.simulate({ ...params, prepayments: [{ month: 61, amount: req.amount - 10000 }] });
  assert.ok(less.rows[60].scheduled > 103834);
  assert.ok(req.interestSaved > 0);
});

test('当初返済額を維持する計画では、以後の返済額が当初額を超えない', () => {
  const rateChanges = L.stepScenario({ initialRate: 0.5, startYear: 1, everyYears: 1, step: 0.5, maxRate: 4, months: 420 });
  const plan = L.planToKeepInitial({ ...base, rateChanges });
  assert.ok(plan.steps.length >= 1);
  const rows = plan.result.rows.slice(0, -1);
  for (const row of rows) assert.ok(row.scheduled <= plan.target, `month ${row.month}`);
});

test('元金均等は毎月の元金が一定', () => {
  const r = L.simulate({ ...base, method: 'equalPrincipal', rateChanges: [{ month: 25, rate: 1.5 }] });
  assert.equal(r.rows[0].principal, r.rows[100].principal);
  assert.ok(r.rows[24].interest > r.rows[23].interest);
  assert.equal(r.rows.at(-1).balance, 0);
});

test('stepScenario は上限で止まる', () => {
  const s = L.stepScenario({ initialRate: 0.5, startYear: 3, everyYears: 2, step: 0.25, maxRate: 1.0, months: 420 });
  assert.deepEqual(s, [{ month: 37, rate: 0.75 }, { month: 61, rate: 1.0 }]);
});

test('125%上限で抑えられた後は、金利が同じでも次の見直しで再計算される', () => {
  const r = L.simulate({ ...base, rateChanges: [{ month: 13, rate: 4.0 }] });
  const months = r.paymentChanges.map((c) => c.month);
  assert.deepEqual(months.slice(0, 2), [61, 121]);
  assert.equal(r.paymentChanges[1].after, Math.min(Math.floor(r.paymentChanges[0].after * 1.25), r.paymentChanges[1].uncapped));
});

test('期間短縮型: 返済額は変わらず、完済が早まる', () => {
  const r = L.simulate({ ...base, rateChanges: [], prepayments: [{ month: 61, amount: 5000000, type: 'shorten' }] });
  const last = r.rows.at(-1);
  assert.ok(last.month < 420);
  assert.equal(last.balance, 0);
  for (const row of r.rows.slice(0, -1)) assert.equal(row.scheduled, 103834);
  assert.equal(r.paymentChanges.length, 0);
});

test('期間短縮型は軽減型より利息の軽減が大きい', () => {
  const params = { ...base, rateChanges: [{ month: 25, rate: 1.5 }] };
  const c = L.comparePrepayment(params, 61, 3000000);
  assert.ok(c.shorten.interestSaved > c.reduce.interestSaved);
  assert.ok(c.shorten.monthsShortened > 0);
  assert.equal(c.reduce.monthsShortened, 0);
  assert.ok(c.reduce.paymentAfter < c.base.result.rows[60].scheduled);
});

test('期間短縮後も5年ルールの見直しは短縮後の残り期間で計算される', () => {
  const r = L.simulate({ ...base, rateChanges: [{ month: 100, rate: 2.0 }], prepayments: [{ month: 61, amount: 5000000, type: 'shorten' }] });
  const last = r.rows.at(-1);
  assert.equal(last.balance, 0);
  assert.equal(last.unpaid, 0);
  assert.ok(last.month < 420);
  assert.equal(r.paymentChanges[0].month, 121);
});

test('元金均等の期間短縮型', () => {
  const r = L.simulate({ ...base, method: 'equalPrincipal', prepayments: [{ month: 13, amount: 2000000, type: 'shorten' }] });
  assert.equal(r.rows[12].principal, r.rows[0].principal);
  assert.ok(r.rows.at(-1).month < 420);
  assert.equal(r.rows.at(-1).balance, 0);
});
