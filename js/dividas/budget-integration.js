import { state, rebuildIndexes } from './state.js';
import { state as mainState } from '../state.js';
import { addDoc, updateDoc, deleteDoc, installmentDoc, paymentsColl, paymentDoc, serverTimestamp } from './firebase.js';
import { debtInstallmentsForMonth, debtBudgetRow } from '../domain/debt-budget.js';
import { paymentBreakdown } from '../domain/debt-transactions.js';
import { contractMonth } from '../domain/debt-contracts.js';

export function getDebtInstallmentsForMonth(month) {
  return state.debts
    .filter(d => d.contracts?.length || (d.includeInBudget && !d.isConsignado && d.status === 'Ativa'))
    .flatMap(debt => {
      const schedule = state.installmentsByDebt.get(debt.id) || [];
      // O histórico continua na chave original, inclusive depois da quitação do grupo.
      const grouped = Boolean(debt.contracts?.length);
      const installments = debtInstallmentsForMonth({
        debt: grouped ? { ...debt, status: 'Ativa', includeInBudget: true, isConsignado: false } : debt,
        installments: grouped ? schedule.filter(i =>
          (i.status === 'Paga' && (i.isDownPayment || i.parts?.some(p => p.legacy))) ||
          (i.isDownPayment && debt.status === 'Ativa' && debt.includeInBudget && !debt.isConsignado)
        ) : schedule,
        month,
        paidOccurrences: mainState.data?.paidOccurrences || []
      });
      const creditorName = (state.creditors.find(c => c.id === debt.creditorId)
        || (mainState.data?.creditors || []).find(c => c.id === debt.creditorId))?.name || '';
      const rows = installments.map(installment => debtBudgetRow({ debt, installment, creditorName, month }));
      if (grouped) {
        const group = contractMonth(debt, schedule, month);
        if (group.pending.length || group.paid.length) {
          rows.push({ row: {
            id: 'contracts-' + debt.id, fromDebtId: debt.id, label: debt.name, origin: creditorName,
            creditorId: debt.creditorId, dueDates: { [month]: group.pending[0]?.dueDate || group.paid[0].paymentDate },
            group
          }, value: group.outstanding });
        }
      }
      return rows;
    });
}

export async function markDebtInstallmentPaid(debtId, month, paid, amount, paymentDate, installmentId = '') {
  const installment = state.installments.find(
    i => i.debtId === debtId && (!installmentId || i.id === installmentId)
      && (!state.debts.find(d => d.id === debtId)?.contracts?.length || i.isDownPayment || !paid && !state.payments.some(p => p.installmentId === i.id && p.contractId))
      && i.status === (paid ? 'Pendente' : 'Paga')
      && String(i.dueDate || '').startsWith(month)
  );
  if (!installment) return;

  if (paid) {
    await updateDoc(installmentDoc(installment.id), { status: 'Paga', updatedAt: serverTimestamp() });
    const breakdown = paymentBreakdown(
      installment.expectedValue,
      Number(amount || installment.expectedValue || 0)
    );
    const paymentPayload = {
      debtId,
      installmentId: installment.id,
      ...breakdown,
      paymentDate: paymentDate || new Date().toISOString().slice(0, 10),
      source: 'monthly-control',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    const created = await addDoc(paymentsColl(), paymentPayload);
    installment.status = 'Paga';
    state.payments.push({
      id: created.id,
      debtId,
      installmentId: installment.id,
      ...breakdown,
      paymentDate: paymentPayload.paymentDate,
      source: 'monthly-control'
    });
  } else {
    const payment = state.paymentByInstallment.get(installment.id);
    if (payment) {
      await deleteDoc(paymentDoc(payment.id));
      state.payments = state.payments.filter(p => p.id !== payment.id);
    }
    await updateDoc(installmentDoc(installment.id), { status: 'Pendente', updatedAt: serverTimestamp() });
    installment.status = 'Pendente';
  }

  rebuildIndexes();
  if (state.renderFn) state.renderFn();
}
