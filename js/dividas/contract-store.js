import { state, rebuildIndexes } from './state.js';
import { state as app } from '../state.js';
import { debtDoc, installmentDoc, paymentDoc, paymentsColl, doc, serverTimestamp } from './firebase.js';
import { cents, total, validateContracts, paymentPlan } from '../domain/debt-contracts.js';
import { isDebtInstallmentOpen } from '../domain/debts.js';
import { nextRevision } from '../domain/sync.js';

const stale = 'Os dados mudaram. Atualize a página e confira as parcelas antes de continuar.';

function checkReady() {
  if (!app.db || !app.firestore || app.pendingCloudRevision || app.saving)
    throw new Error('Aguarde a sincronização e tente novamente.');
}

async function verifyDebt(transaction, debt, items) {
  const saved = (await transaction.get(debtDoc(debt.id))).data();
  if (!saved || saved.status !== debt.status || saved.contractRevision !== debt.contractRevision ||
      saved.installmentValue !== debt.installmentValue || saved.installmentsQty !== debt.installmentsQty)
    throw new Error(stale);
  await Promise.all(items.map(async item => {
    const current = (await transaction.get(installmentDoc(item.id))).data();
    if (!current || current.debtId !== debt.id || current.status !== item.status ||
        current.dueDate !== item.dueDate || cents(current.expectedValue) !== cents(item.expectedValue))
      throw new Error(stale);
  }));
}

function refresh() {
  rebuildIndexes();
  state.renderFn?.();
  app.renderFn?.();
}

export async function saveContracts(debt, contracts) {
  checkReady();
  validateContracts(debt, contracts);
  const items = state.installments.filter(i => i.debtId === debt.id && !i.isDownPayment);
  if (!items.length) throw new Error('Não há parcelas para dividir.');
  if (items.some(i => cents(i.expectedValue) < contracts.length))
    throw new Error('Confira as parcelas com valor insuficiente para dividir entre os contratos.');
  if (state.payments.some(p => p.debtId === debt.id && p.contractId) &&
      (contracts.length !== debt.contracts.length || contracts.some((c, i) =>
        c.id !== debt.contracts[i].id || cents(c.amount) !== cents(debt.contracts[i].amount))))
    throw new Error('Com pagamentos individuais, só é possível editar os nomes.');
  const patch = { contracts: structuredClone(contracts), contractRevision: crypto.randomUUID() };
  await app.firestore.runTransaction(app.db, async tx => {
    await verifyDebt(tx, debt, items);
    const data = (await tx.get(doc(app.db, 'app', 'state'))).data();
    for (const item of items.filter(isDebtInstallmentOpen)) {
      const month = item.dueDate.slice(0, 7);
      const prefix = 'auto-debt-' + debt.id;
      const keys = [prefix + '|' + item.id + ':' + month];
      if (!item.originalDueDate) keys.push(prefix + ':' + month);
      if (keys.some(key => data.paidAmounts?.[key] || data.expensePayments?.[key]?.length || data.paidOccurrences?.includes(key)))
        throw new Error('Confira o pagamento pendente da parcela ' + item.number + ' no Controle Mensal antes de dividir.');
    }
    tx.update(debtDoc(debt.id), { ...patch, updatedAt: serverTimestamp() });
  });
  Object.assign(debt, patch);
  refresh();
}

export async function payContracts(debt, selected, amount, date) {
  checkReady();
  const current = (state.installmentsByDebt.get(debt.id) || []).flatMap(i => i.parts || []);
  if (selected.some(p => !current.some(now => now.open && now.contractId === p.contractId &&
      now.installmentId === p.installmentId && now.expectedValue === p.expectedValue && now.dueDate === p.dueDate)))
    throw new Error(stale);
  const plan = paymentPlan(selected, amount, date);
  const additions = plan.map(part => ({
    ...part, debtId: debt.id, source: 'contract', id: doc(paymentsColl()).id
  }));
  await commitPayments(debt, additions, null);
}

export async function undoContractPayment(debt, payment) {
  if (!payment?.contractId || debt.id !== payment.debtId || debt.status === 'Renegociada')
    throw new Error('Pagamento indisponível para estorno.');
  await commitPayments(debt, [], payment);
}

// A baixa, os pagamentos e o movimento de caixa são confirmados na mesma transação.
async function commitPayments(debt, additions, undo) {
  checkReady();
  const snapshot = { ...debt };
  const schedule = state.installments.filter(i => i.debtId === debt.id);
  const affected = new Set((undo ? [undo] : additions).map(p => p.installmentId));
  const items = schedule.filter(item => affected.has(item.id));
  if (!items.length || items.length !== affected.size) throw new Error(stale);
  const date = undo?.paymentDate || additions[0].paymentDate;
  const month = date.slice(0, 7);
  const delta = undo ? cents(undo.paidValue) : -cents(total(additions, 'paidValue'));
  const payments = state.payments.filter(p => p.id !== undo?.id).concat(additions);
  const updates = new Map();
  for (const item of items) {
    const parts = payments.filter(p => p.installmentId === item.id && p.contractId);
    const done = debt.contracts.every(c => parts.some(p => p.contractId === c.id));
    updates.set(item.id, { status: done ? 'Paga' : 'Pendente', paidAt: done ? date : null });
  }
  const patch = { contractRevision: crypto.randomUUID() };
  if (undo && debt.status === 'Quitada') {
    patch.status = debt.beforeContractPayoff || 'Ativa';
    patch.paidOffAt = null;
  } else if (!undo && schedule.every(i => !isDebtInstallmentOpen(updates.get(i.id) || i))) {
    Object.assign(patch, { status: 'Quitada', beforeContractPayoff: debt.status, paidOffAt: date });
  }
  const appRef = doc(app.db, 'app', 'state');
  const cash = await app.firestore.runTransaction(app.db, async tx => {
    await verifyDebt(tx, snapshot, items);
    const data = (await tx.get(appRef)).data();
    if (!data || app.pendingCloudRevision || app.lastLocalRevision > Number(data.updatedAt || 0)) throw new Error(stale);
    const closed = data.closedMonths || [];
    if (closed.includes(month) || items.some(i => closed.includes(i.dueDate.slice(0, 7))))
      throw new Error('O mês do pagamento ou do vencimento está fechado.');
    if (undo) {
      const recorded = (await tx.get(paymentDoc(undo.id))).data();
      if (!recorded || recorded.contractId !== undo.contractId || recorded.paidValue !== undo.paidValue)
        throw new Error(stale);
    }
    const key = 'contracts-' + debt.id + ':' + month;
    const movements = { ...data.appliedCashMovements };
    movements[key] = (cents(movements[key]) + delta) / 100;
    if (!movements[key]) delete movements[key];
    const changes = {
      appliedCashMovements: movements,
      accountBalance: (cents(data.accountBalance ?? data.initialBalance) + delta) / 100,
      updatedAt: nextRevision(data.updatedAt)
    };
    tx.update(appRef, changes);
    tx.update(debtDoc(debt.id), { ...patch, updatedAt: serverTimestamp() });
    updates.forEach((fields, id) => tx.update(installmentDoc(id), { ...fields, updatedAt: serverTimestamp() }));
    for (const { id, ...payment } of additions)
      tx.set(paymentDoc(id), { ...payment, createdAt: serverTimestamp() });
    if (undo) tx.delete(paymentDoc(undo.id));
    return changes;
  });
  if (app.lastLocalRevision <= cash.updatedAt) Object.assign(app.data, cash);
  Object.assign(debt, patch);
  items.forEach(item => Object.assign(item, updates.get(item.id)));
  state.payments = payments;
  refresh();
}
