import { state } from './state.js';
import { brl, escapeHtml as esc, formatDateBR, parseMoney, showToast } from './utils.js';
import { bindMoneyInputs, formatCurrencyInput, todayIsoDate } from '../utils.js';
import { contractSchedule, contractSummary, validateContracts, cents, total } from '../domain/debt-contracts.js';
import { payContracts, saveContracts, undoContractPayment } from './contract-store.js';

const scheduleFor = debt => state.installmentsByDebt.get(debt.id) || [];
const hasPayments = debt => state.payments.some(p => p.debtId === debt.id && p.contractId);
const byDate = (a, b) => a.dueDate.localeCompare(b.dueDate);
const label = p => `Parcela ${p.number} · ${formatDateBR(p.dueDate)}`;

function payButton(id, caption, contract = '', installment = '') {
  return `<button type="button" class="small-button pay" data-contract-pay="${esc(id)}"
    data-contract="${esc(contract)}" data-installment="${esc(installment)}">${caption}</button>`;
}

function undoButton(p) {
  return `<button type="button" class="small-button danger-mini" data-contract-undo="${esc(p.paymentId)}">Estornar</button>`;
}

function paidInfo(p) {
  const diff = cents(p.paidValue) - cents(p.expectedValue);
  return `${p.legacy ? 'Rateio anterior' : 'Pago'} ${p.paymentDate ? 'em ' + formatDateBR(p.paymentDate) : ''}
    ${diff ? ' · Previsto ' + brl(p.expectedValue) + ' · ' + (diff < 0 ? 'Desconto ' : 'Acréscimo ') + brl(Math.abs(diff) / 100) : ''}`;
}

function contractDetails(debt, schedule) {
  const open = schedule.filter(i => i.parts?.some(p => p.open)).sort(byDate);
  const first = open[0];
  return `<section class="contract-list">
    <div class="ct-bar"><strong>${debt.contracts.length} contratos</strong>
    ${first ? payButton(debt.id, `Pagar parcela ${first.number} · ${brl(first.expectedValue)}`, '', first.id) : ''}</div>
    ${debt.contracts.map(contract => {
      const {pending, paid, balance, count, discount} = contractSummary(schedule, contract.id);
      return `<details class="ct-card">
        <summary><strong>${esc(contract.name)}</strong>
          <span>Parcela<b>${brl(contract.amount)}</b></span>
          <span>Pagas<b>${paid.length}/${count}</b></span>
          <span>Saldo<b>${pending.length ? brl(balance) : 'Quitado'}</b></span>
        </summary>
        <div class="ct-body">
          <div class="ct-bar"><span>Descontos <b>${brl(discount)}</b></span>
            ${pending.length ? payButton(debt.id, 'Pagar ou antecipar', contract.id) : ''}
          </div>
          ${pending.length ? `<details open><summary>Pendentes (${pending.length})</summary><div class="ct-scroll">
            ${pending.map(p => `<div class="ct-line"><span>${label(p)}</span><b>${brl(p.expectedValue)}</b>
              ${payButton(debt.id, 'Pagar', contract.id, p.installmentId)}</div>`).join('')}
          </div></details>` : ''}
          ${paid.length ? `<details><summary>Pagas (${paid.length})</summary><div class="ct-scroll">
            ${paid.reverse().map(p => `<div class="ct-line"><span>${label(p)}<small>${paidInfo(p)}</small></span>
              <b>${brl(p.paidValue)}</b>${p.paymentId ? undoButton(p) : ''}</div>`).join('')}
          </div></details>` : ''}
        </div>
      </details>`;
    }).join('')}
    <small>A parcela do acordo conta como paga quando todos os contratos daquela parcela forem pagos.</small>
    ${first ? `<details class="ct-card"><summary>Reagendar parcela do acordo</summary>
      <div class="ct-body"><small>O novo vencimento vale para todos os contratos da parcela.</small>
        <div class="ct-scroll">${open.map(i => `<div class="ct-line"><span>${label(i)}</span><b>${brl(i.expectedValue)}</b>
          <button class="small-button" type="button" data-reschedule-installment-id="${esc(i.id)}">Reagendar</button></div>`).join('')}
        </div>
      </div></details>` : ''}
  </section>`;
}

function monthlyContracts(row, month, scope, locked) {
  const { pending, paid, settledDue } = row.contractMonths[month];
  const items = scope === 'realized' ? paid : [...pending, ...settledDue];
  return `<details class="monthly-breakdown"><summary>Contratos</summary><div class="monthly-breakdown-list">
    ${items.map(p => `<div class="monthly-breakdown-row ${p.settled ? 'done' : ''}">
      <div><strong>${esc(p.name)}</strong><span>${label(p)}${p.settled ? ' · ' + paidInfo(p) : ''}</span></div>
      <div class="monthly-item-action"><strong class="negative">-${brl(p.settled ? p.paidValue : p.expectedValue)}</strong>
      ${locked ? '' : p.settled ? undoButton(p) : payButton(row.fromDebtId, 'Pagar', p.contractId, p.installmentId)}</div>
    </div>`).join('')}
  </div></details>`;
}

function dialogFor(debt, title, content, action, submit) {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog ct-dialog';
  dialog.setAttribute('aria-labelledby', 'ct-title');
  dialog.innerHTML = `<form class="stack-form">
    <div class="panel-heading"><div><p class="eyebrow">${esc(debt.name)}</p><h2 id="ct-title">${title}</h2></div>
      <button type="button" class="icon-button" aria-label="Fechar" data-close>✕</button></div>
    ${content}
    <div class="ct-error" role="alert" hidden></div>
    <button class="primary-button full" type="submit">${action}</button>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const confirm = form.querySelector('[type=submit]');
  const close = form.querySelector('[data-close]');
  const error = form.querySelector('.ct-error');
  let busy = false;
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = confirm.disabled = close.disabled = true;
    form.inert = true;
    error.hidden = true;
    try {
      await submit(form);
      dialog.close();
    } catch (e) {
      console.error(e);
      error.textContent = e.code ? 'Não foi possível confirmar. Confira a conexão e atualize a página.' : e.message;
      error.hidden = false;
    } finally {
      busy = confirm.disabled = close.disabled = false;
      form.inert = false;
    }
  };
  bindMoneyInputs(form);
  dialog.showModal();
  return form;
}

function splitDialog(debt) {
  const fixed = hasPayments(debt);
  const items = state.installments.filter(i => i.debtId === debt.id);
  const payments = state.paymentsByDebt.get(debt.id) || [];
  let contracts = debt.contracts?.map(c => ({...c})) || Array.from({length:4}, (_, i) =>
    ({ id: crypto.randomUUID(), name: 'Contrato ' + (i + 1), amount: 0 }));
  const form = dialogFor(debt, debt.contracts ? 'Editar contratos' : 'Desmembrar dívida', `
    <div class="ct-info">${debt.installmentsQty} parcelas de <b>${brl(debt.installmentValue)}</b> · Mesmos vencimentos
      <small>${fixed ? 'Já existem pagamentos individuais. Você pode alterar os nomes.' :
      'Informe o valor mensal de cada contrato. Pagamentos anteriores serão exibidos proporcionalmente. A entrada fica separada.'}</small>
    </div>
    <div class="ct-fields"></div>
    ${fixed ? '' : '<button type="button" class="small-button" data-add>+ Adicionar contrato</button>'}
    <div class="ct-info" data-preview aria-live="polite"></div>`,
    debt.contracts ? 'Salvar contratos' : 'Confirmar desmembramento', async () => {
      readFields();
      await saveContracts(debt, contracts);
      showToast('Contratos salvos. O saldo do acordo foi preservado.', 'success');
    });
  const fields = form.querySelector('.ct-fields');
  const preview = form.querySelector('[data-preview]');
  const submit = form.querySelector('[type=submit]');
  function readFields() {
    Array.from(fields.children).forEach((row, i) => {
      contracts[i].name = row.querySelector('[data-name]').value.trim();
      contracts[i].amount = parseMoney(row.querySelector('[data-money-input]').value);
    });
  }
  function update() {
    readFields();
    const sum = total(contracts, 'amount');
    const difference = cents(debt.installmentValue) - cents(sum);
    submit.disabled = true;
    preview.innerHTML = `<b>Total mensal ${brl(sum)}</b> · ${difference ? (difference > 0 ? 'Faltam ' : 'Excede em ') + brl(Math.abs(difference)/100) : 'Valor conferido'}`;
    try { validateContracts(debt, contracts); }
    catch (e) { preview.innerHTML += `<small>${esc(e.message)}</small>`; return; }
    const schedule = contractSchedule({...debt, contracts}, items, payments);
    preview.innerHTML += `<div class="ct-preview"><b>Contrato</b><b>Já pago</b><b>Saldo</b>
      ${contracts.map(c => {
        const summary = contractSummary(schedule, c.id);
        return `<span>${esc(c.name)}</span><span>${brl(summary.paidValue)}</span><span>${brl(summary.balance)}</span>`;
      }).join('')}</div><small>Confira o rateio antes de confirmar. Nenhum novo pagamento será lançado.</small>`;
    submit.disabled = false;
  }
  function renderFields() {
    fields.innerHTML = contracts.map((c, index) => `<div class="ct-inputs">
      <label>Nome do contrato<input data-name maxlength="70" required value="${esc(c.name)}"></label>
      <label>Parcela (R$)<input data-money-input inputmode="numeric" placeholder="0,00" required
        ${fixed ? 'readonly' : ''} value="${c.amount ? formatCurrencyInput(c.amount) : ''}"></label>
      ${fixed || contracts.length <= 2 ? '' : `<button type="button" class="icon-button" data-remove="${index}" aria-label="Remover contrato ${index + 1}">−</button>`}
    </div>`).join('');
    bindMoneyInputs(fields);
    update();
  }
  fields.oninput = update;
  fields.onclick = e => {
    const button = e.target.closest('[data-remove]');
    if (button) { contracts.splice(Number(button.dataset.remove), 1); renderFields(); }
  };
  if (!fixed) form.querySelector('[data-add]').onclick = () => {
    contracts.push({ id: crypto.randomUUID(), name: '', amount: 0 });
    renderFields();
  };
  renderFields();
}

function paymentDialog(debt, {contract, installment, month, debtAction}) {
  const all = scheduleFor(debt).flatMap(i => i.parts || []).filter(p => p.open).sort(byDate);
  const options = all.filter(p => (!contract || p.contractId === contract) &&
    (!month || p.dueDate.startsWith(month)) && (!installment || contract || p.installmentId === installment));
  if (!options.length) return showToast('Nenhuma parcela pendente nesta seleção.');
  const initial = p => installment ? p.installmentId === installment : month || debtAction === 'payContracts';
  const title = contract ? esc(options[0].name) : month ? 'Contratos do mês' : 'Pagar contratos';
  let selected = [];
  const form = dialogFor(debt, title, `
    <div class="ct-bar"><b>Selecione as parcelas</b>
      <button type="button" class="small-button" data-select>Marcar todas</button></div>
    <div class="ct-scroll ct-options">${options.map((p, i) => `
      <label><input type="checkbox" value="${i}" ${initial(p) ? 'checked' : ''}>
      <span>${contract ? '' : `<b>${esc(p.name)}</b>`}${label(p)}</span>
      <strong>${brl(p.expectedValue)}</strong></label>`).join('')}</div>
    <div class="ct-inputs">
      <label>Data do pagamento<input type="date" name="date" required value="${todayIsoDate()}"></label>
      <label>Total pago (R$)<input type="text" inputmode="numeric" data-money-input name="amount" required></label>
    </div>
    <div class="ct-info" data-totals aria-live="polite"></div>`,
    'Confirmar pagamento', async () => {
      const amount = parseMoney(form.elements.amount.value);
      await payContracts(debt, selected, amount, form.elements.date.value);
      showToast('Pagamento registrado no acordo e no Controle Mensal.', 'success');
    });
  const amount = form.elements.amount;
  const select = form.querySelector('[data-select]');
  const inputs = Array.from(form.querySelectorAll('[type=checkbox]'));
  function updateTotals() {
    const expected = total(selected, 'expectedValue');
    const diff = cents(expected) - cents(parseMoney(amount.value));
    form.querySelector('[data-totals]').innerHTML = `<b>${selected.length} ${selected.length === 1 ? 'parcela selecionada' : 'parcelas selecionadas'} · ${brl(expected)}</b>
      ${diff ? `<strong>${diff > 0 ? 'Desconto' : 'Acréscimo'} ${brl(Math.abs(diff)/100)}</strong>` : ''}
      <small>O valor informado sairá da conta na data escolhida e quitará as parcelas marcadas.
        ${selected.length > 1 ? 'A divisão será proporcional.' : ''}</small>`;
    if (!selected.length) form.querySelector('[data-totals]').textContent = 'Marque apenas as parcelas que deseja pagar ou antecipar.';
    form.querySelector('[type=submit]').disabled = !selected.length || !(parseMoney(amount.value) > 0);
  }
  function recalculate() {
    selected = inputs.filter(input => input.checked).map(input => options[Number(input.value)]);
    select.textContent = selected.length === options.length ? 'Desmarcar todas' : 'Marcar todas';
    amount.value = formatCurrencyInput(total(selected, 'expectedValue'));
    updateTotals();
  }
  select.onclick = () => {
    inputs.forEach(input => { input.checked = selected.length !== inputs.length; });
    recalculate();
  };
  inputs.forEach(input => { input.onchange = recalculate; });
  amount.oninput = updateTotals;
  recalculate();
  if (installment) inputs.find(i => i.checked)?.scrollIntoView({block:'nearest'});
}

function handleContractAction(button) {
  const {debtAction, debtId, contractPay, contractUndo} = button.dataset;
  if (!contractPay && !contractUndo && !['splitContracts', 'payContracts'].includes(debtAction)) return false;
  const payment = contractUndo && state.payments.find(p => p.id === contractUndo);
  const debt = state.debts.find(d => d.id === (contractPay || payment?.debtId || debtId));
  if (!debt) return true;
  button.closest('.debt-menu')?.removeAttribute('open');
  if (debtAction === 'splitContracts') splitDialog(debt);
  else if (payment) {
    const name = debt.contracts.find(c => c.id === payment.contractId)?.name;
    dialogFor(debt, 'Estornar pagamento', `<div class="ct-info"><b>${esc(name)} · Parcela ${payment.installmentNumber}</b>
      <small>A parcela voltará a ficar pendente e ${brl(payment.paidValue)} voltarão ao saldo da conta.</small></div>`,
      'Confirmar estorno', async () => {
        await undoContractPayment(debt, payment);
        showToast('Pagamento estornado.', 'success');
      });
  } else paymentDialog(debt, button.dataset);
  return true;
}

export { contractDetails, monthlyContracts, handleContractAction };
