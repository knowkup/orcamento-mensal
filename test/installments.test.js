import test from 'node:test';
import assert from 'node:assert/strict';
import { formatChargeMonth, inferFirstChargeMonthFromPurchaseDate, installmentChargeMonth, invoiceDueDateForMonth, isInstallmentComplete, parseChargeMonth, removeCompletedInstallments, sortInstallmentsByCreditorAndPurchaseDate } from '../js/domain/installments.js';

test('identifies a completed installment plan', () => {
  assert.equal(isInstallmentComplete({ totalInstallments: 7, paidInstallments: 7 }), true);
  assert.equal(isInstallmentComplete({ totalInstallments: 7, paidInstallments: 6 }), false);
});

test('removes completed installment plans and preserves pending ones', () => {
  const items = [
    { id: 'completed', totalInstallments: 2, paidInstallments: 2 },
    { id: 'pending', totalInstallments: 3, paidInstallments: 1 }
  ];
  assert.deepEqual(removeCompletedInstallments(items), [items[1]]);
});

test('sorts installment plans by creditor and then purchase date', () => {
  const items = [
    { item: 'Compra recente Itaú', creditor: 'Itaú', purchaseDate: '2026-04-20' },
    { item: 'Compra Grazzatini', creditor: 'Grazzatini', purchaseDate: '2026-06-01' },
    { item: 'Compra antiga Itaú', creditor: 'Itaú', purchaseDate: '2026-01-05' }
  ];
  const ordered = sortInstallmentsByCreditorAndPurchaseDate(items, (item) => item.creditor);
  assert.deepEqual(ordered.map((item) => item.item), [
    'Compra Grazzatini',
    'Compra antiga Itaú',
    'Compra recente Itaú'
  ]);
  assert.deepEqual(items.map((item) => item.item), [
    'Compra recente Itaú',
    'Compra Grazzatini',
    'Compra antiga Itaú'
  ]);
});

test('calculates the invoice due date from the card due day', () => {
  assert.equal(invoiceDueDateForMonth('2026-12', 10), '2026-12-10');
  assert.equal(invoiceDueDateForMonth('2027-02', 31), '2027-02-28');
  assert.equal(invoiceDueDateForMonth('', 10), '');
});

test('uses the first charge month as the installment schedule anchor', () => {
  assert.equal(installmentChargeMonth('2026-12'), '2026-12');
  assert.equal(installmentChargeMonth('2026-12', 1), '2027-01');
  assert.equal(installmentChargeMonth('2026-01', 1), '2026-02');
  assert.equal(installmentChargeMonth('', 1), '');
});

test('keeps the historic first-charge inference and accepts MM/YYYY input', () => {
  assert.equal(inferFirstChargeMonthFromPurchaseDate('2026-04-29'), '2026-05');
  assert.equal(inferFirstChargeMonthFromPurchaseDate('2026-10-31'), '2026-12');
  assert.equal(formatChargeMonth('2026-12'), '12/2026');
  assert.equal(parseChargeMonth('12/2026'), '2026-12');
  assert.equal(parseChargeMonth('13/2026'), null);
});
