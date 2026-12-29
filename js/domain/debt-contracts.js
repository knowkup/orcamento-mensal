import { isDebtInstallmentOpen } from './debts.js';

export const cents = value => Math.round(Number(value || 0) * 100);
export const total = (items, field) => items.reduce((sum, item) => sum + cents(item[field]), 0) / 100;

// Maiores restos: mantém o total exato mesmo em entradas e descontos com centavos.
export function allocate(value, weights) {
  const amount = cents(value);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(amount) || amount < 0 || !sum) throw new Error('Valor inválido para rateio.');
  const shares = weights.map((weight, i) => {
    const product = BigInt(amount) * BigInt(weight);
    return { i, amount: Number(product / BigInt(sum)), rest: Number(product % BigInt(sum)) };
  });
  const left = amount - shares.reduce((n, part) => n + part.amount, 0);
  [...shares].sort((a, b) => b.rest - a.rest).slice(0, left).forEach(part => part.amount++);
  return shares.map(part => part.amount / 100);
}

export function validateContracts(debt, contracts) {
  const names = contracts.map(item => item.name.trim().toLocaleLowerCase('pt-BR'));
  if (names.length < 2 || names.includes('') || new Set(names).size !== names.length)
    throw new Error('Use nomes diferentes para identificar os contratos.');
  if (contracts.some(item => !Number.isSafeInteger(cents(item.amount)) || cents(item.amount) <= 0))
    throw new Error('Informe o valor da parcela de cada contrato.');
  if (cents(total(contracts, 'amount')) !== cents(debt.installmentValue))
    throw new Error('A soma precisa ser igual à parcela original.');
}

// Mantém cada parcela e pagamento antigo intactos. Apenas as baixas novas
// identificam contratos. A entrada do acordo continua sendo uma única cobrança.
export function contractSchedule(debt, installments, payments) {
  const weights = debt.contracts.map(contract => cents(contract.amount));
  const byItem = new Map(payments.map(p => [p.installmentId + '/' + (p.contractId || ''), p]));
  return installments.map(item => {
    if (item.isDownPayment) return item;
    const legacy = byItem.get(item.id + '/');
    const expected = allocate(item.expectedValue, weights);
    const paid = legacy ? allocate(legacy.paidValue, expected.map(cents)) : expected;
    const parts = debt.contracts.map((contract, index) => {
      const payment = byItem.get(item.id + '/' + contract.id);
      const settled = Boolean(payment || legacy || ['Paga', 'Quitada'].includes(item.status));
      const expectedValue = expected[index];
      const paidValue = payment ? payment.paidValue : settled ? paid[index] : 0;
      return {
        contractId: contract.id, name: contract.name, installmentId: item.id,
        dueDate: item.dueDate, number: item.number, expectedValue, paidValue,
        settled, open: !settled && isDebtInstallmentOpen(item) && expectedValue > 0,
        paymentDate: payment?.paymentDate || legacy?.paymentDate || item.paidAt || '',
        paymentId: payment?.id || '', legacy: settled && !payment,
        discount: settled ? Math.max(0, cents(expectedValue) - cents(paidValue)) / 100 : 0
      };
    });
    const remaining = total(parts.filter(p => p.open), 'expectedValue');
    return { ...item, parts, faceValue: item.expectedValue,
      expectedValue: isDebtInstallmentOpen(item) ? remaining : item.expectedValue };
  });
}

export function contractSummary(schedule, contractId) {
  const parts = schedule.flatMap(i => i.parts || []).filter(p => p.contractId === contractId)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const pending = parts.filter(p => p.open);
  const paid = parts.filter(p => p.settled);
  return { pending, paid, balance: total(pending, 'expectedValue'), paidValue: total(paid, 'paidValue'),
    discount: total(paid, 'discount'), count: parts.length };
}

export function contractMonth(debt, schedule, month) {
  const parts = schedule.flatMap(i => i.parts || []);
  const pending = debt.status === 'Ativa' && debt.includeInBudget && !debt.isConsignado
    ? parts.filter(p => p.open && p.dueDate.startsWith(month)) : [];
  // Antecipações saem do caixa na data efetiva, não na data de vencimento.
  const paid = parts.filter(p => p.paymentId && p.paymentDate.startsWith(month));
  const settledDue = parts.filter(p => p.paymentId && p.dueDate.startsWith(month));
  return {
    pending, paid, settledDue,
    paidForDue: total(settledDue, 'paidValue'),
    outstanding: total(pending, 'expectedValue'),
    realized: total(paid, 'paidValue')
  };
}

export function paymentPlan(selected, amount, paymentDate) {
  if (!selected.length || selected.some(p => !p.open) ||
      new Set(selected.map(p => p.installmentId + '/' + p.contractId)).size !== selected.length)
    throw new Error('Selecione parcelas pendentes.');
  if (cents(amount) <= 0 || !paymentDate) throw new Error('Confira o valor pago e a data.');
  const values = allocate(amount, selected.map(p => cents(p.expectedValue)));
  return selected.map((p, i) => ({
    installmentId: p.installmentId, installmentNumber: p.number, contractId: p.contractId,
    expectedDate: p.dueDate, paymentDate, expectedValue: p.expectedValue, paidValue: values[i],
    discount: Math.max(0, cents(p.expectedValue) - cents(values[i])) / 100,
    interest: Math.max(0, cents(values[i]) - cents(p.expectedValue)) / 100
  }));
}
