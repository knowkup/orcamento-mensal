import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, total, contractSchedule, contractSummary, contractMonth, paymentPlan, validateContracts } from '../js/domain/debt-contracts.js';
import { debtBalanceFromInstallments, debtInstallmentProgress } from '../js/domain/debts.js';
import { buildDebtPayoffForecast } from '../js/domain/debt-payoff-forecast.js';

const contracts = [500,300,450,250].map((amount, i) => ({ id: String(i), name: 'Contrato ' + i, amount }));
const debt = { id:'debt', contracts, installmentValue:1500, installmentsQty:6, status:'Ativa', includeInBudget:true };
const items = Array.from({ length:6 }, (_, i) => ({
  id: 'i' + i, number:i+1, debtId:debt.id, expectedValue:1500, dueDate:'2027-0' + (i+1) + '-08',
  status:i ? 'Pendente' : 'Paga'
}));
const previous = { id:'old', installmentId:'i0', paidValue:1200, paymentDate:'2027-01-06' };
const schedule = (payments = [], rows = items) => contractSchedule(debt, rows, [previous, ...payments]);
const future = contractSummary(schedule(), '3').pending.slice(-3);
const payments = paymentPlan(future, 400, '2027-02-06').map((p, i) => ({...p, id:'p' + i}));

test('exige nomes distintos, valores positivos e a soma exata', () => {
  validateContracts(debt, contracts);
  for (const change of [{ name:' CONTRATO 1 ' }, { amount:0 }, { amount:499.99 }, { amount:500.01 }]) {
    assert.throws(() => validateContracts(debt, [{...contracts[0], ...change}, ...contracts.slice(1)]));
  }
});

test('rateia o histórico sem duplicar entradas nem alterar o acordo', () => {
  const entry = {id:'entry', isDownPayment:true, expectedValue:100, status:'Paga'};
  const rows = schedule([], [entry, ...items]);
  assert.equal(rows[0],entry);
  assert.deepEqual(rows[1].parts.map(p => p.paidValue),[400,240,360,200]);
  assert.equal(total(rows[1].parts,'discount'),300);
  assert.equal(contractMonth(debt, rows,'2027-01').paid.length,0);
  assert.equal(debtBalanceFromInstallments(rows),7500);
  assert.deepEqual(debtInstallmentProgress(rows),{paid:1,total:6});
  assert.equal(items[0].parts,undefined);
  assert.deepEqual(allocate(1,[1,1,1]),[0.34,0.33,0.33]);
});

test('antecipa três parcelas do quarto contrato por 400 e reconhece 350 de desconto', () => {
  const rows = schedule(payments);
  assert.equal(total(payments,'discount'),350);
  assert.equal(contractSummary(rows,'3').paid.length,4);
  assert.equal(contractSummary(rows,'0').paid.length,1);
  assert.equal(contractSummary(rows,'3').balance,500);
  assert.equal(debtBalanceFromInstallments(rows),6750);
  assert.equal(debtInstallmentProgress(rows).paid,1);
  assert.equal(contractMonth(debt,rows,'2027-02').realized,400);
  assert.equal(contractMonth(debt,rows,'2027-02').outstanding,1500);
  assert.equal(contractMonth(debt,rows,'2027-06').outstanding,1250);
  assert.equal(contractMonth(debt,rows,'2027-06').realized,0);
  assert.equal(contractMonth(debt,schedule(payments.slice(0,2)),'2027-06').outstanding,1500);
  const forecast = buildDebtPayoffForecast({ debts:[debt], installmentsByDebt:new Map([[debt.id,rows]]),fromMonth:'2027-02' });
  assert.deepEqual(forecast.events.map(e => [e.month,e.released]),[['2027-03',250],['2027-06',1250]]);
});

test('pagamento individual com desconto e baixa do restante no mesmo mês', () => {
  const [one] = paymentPlan([schedule()[1].parts[0]],450,'2027-02-04');
  const group = contractMonth(debt,schedule([{...one,id:'a'}]),'2027-02');
  assert.equal(group.realized,450);
  assert.equal(group.outstanding,1000);
  const rest = paymentPlan(group.pending,1000,'2027-02-05');
  const rows = schedule([one,...rest].map((p,i)=>({...p,id:'p'+i})),items.map((i,n)=>n===1?{...i,status:'Paga'}:i));
  const after = contractMonth({...debt,status:'Quitada'},rows,'2027-02');
  assert.equal(after.realized,1450);
  assert.equal(after.outstanding,0);
  assert.equal(debtInstallmentProgress(rows).paid,2);
  assert.equal(debtBalanceFromInstallments(rows),6000);
});

test('impede pagar a mesma parcela duas vezes ou selecionar parcelas já pagas', () => {
  assert.throws(()=>paymentPlan([future[0],future[0]],300,'2027-03-01'));
  assert.throws(()=>paymentPlan([schedule()[0].parts[0]],300,'2027-03-01'));
  assert.throws(()=>paymentPlan(future,0,'2027-03-01'));
});
