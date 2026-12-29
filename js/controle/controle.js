import { state, el, currency } from "../state.js";
import { escapeHtml, icon, formatDate, formatMonthLong, isOccurrencePaid, paidAmount, paidOutstandingAmount, hasPaidAmount, receivedAmount, receivedOutstandingAmount, hasReceivedAmount, showToast, todayIsoDate, nextMonths, parseCurrencyInput, formatCurrencyInput } from "../utils.js";
import { creditorLogoHtml, sourceLogoHtml, getInstallmentCard, getCreditorName } from "../creditors.js";
import { metric, isManualPlannedRow, emptyState } from "../components.js";
import { buildProjectionRows, uniqueGroups, groupKey } from "../planejamento/planejamento.js";
import { markDebtInstallmentPaid } from "../dividas/budget-integration.js";
import { monthlyContracts } from "../dividas/contracts.js";
import { firstDueDate, rowDueDate, compareRowsByDueDate, rowOutstanding, rowIncomeOutstanding } from "../domain/row-utils.js";
import { cardGeneralPurchaseAmount, cardGeneralPurchaseStorageKey } from "../domain/card-general-purchases.js";
import { fixedCostAdditionAmount, fixedCostAdditionStorageKey } from "../domain/fixed-cost-additions.js";
import { incomeReceiptEntries, isIncomeClosedWithoutReceiving } from "../domain/income-receipts.js";
import { expensePaymentEntries } from "../domain/expense-payments.js";
import { accountBalanceAtMonthEnd } from "../domain/closed-months.js";
import { consolidateCardInvoices } from "../domain/card-invoice-aggregation.js";
import { openPlannedDialog, closePlannedDialog, updatePlannedFields, addPlannedPurchase, deleteManualPlanned } from "./planned-dialog.js";
export { openPlannedDialog, closePlannedDialog, updatePlannedFields, addPlannedPurchase, deleteManualPlanned };

function carPaymentMonthLocal(item) {
  return item.dueDate ? String(item.dueDate).slice(0, 7) : item.month;
}

function isClosedMonth(month) {
  return (state.data.closedMonths || []).includes(month);
}

function systemStartMonth() {
  const month = String(state.data.systemStartMonth || "");
  return /^\d{4}-\d{2}$/.test(month) ? month : "";
}

function canChangeOccurrence(key) {
  const { month } = splitOccurrenceKey(key);
  if (!isClosedMonth(month)) return true;
  showToast("Este mês está fechado e não pode mais ser alterado.", "error");
  return false;
}

function resolveAutoMonth() {
  const current = todayIsoDate().slice(0, 7);
  const rows = buildMonthlyRows(current);
  const entries = rows.filter((r) => r.kind === "income").map((r) => ({ row: r, value: r.values[current] || 0 })).filter((i) => i.value > 0);
  const exits = rows.filter((r) => r.kind === "expense").map((r) => ({ row: r, value: r.values[current] || 0 })).filter((i) => i.value > 0 || rowHasAnyPayment(i.row, current));
  const hasPending = entries.some((i) => rowIncomeOutstanding(i.row, current, i.value) > 0) || exits.some((i) => rowOutstanding(i.row, current, i.value) > 0);
  return hasPending ? current : nextMonths(1)[0];
}

function buildMonthlyRows(month) {
  return consolidateCardInvoices(buildProjectionRows([month], true), month);
}

export function navigateControlMonth(direction) {
  const current = state.controlMonth ?? resolveAutoMonth();
  const [year, month] = current.split("-").map(Number);
  const d = new Date(year, month - 1 + direction, 1);
  const newMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const start = systemStartMonth();
  const targetMonth = start && newMonth < start ? start : newMonth;
  state.controlMonth = targetMonth === resolveAutoMonth() ? null : targetMonth;
  state.renderFn?.();
}

export function renderMonthlyControl() {
  const requestedMonth = state.controlMonth ?? resolveAutoMonth();
  const start = systemStartMonth();
  const month = start && requestedMonth < start ? start : requestedMonth;
  if (month !== requestedMonth) state.controlMonth = month;
  const isClosed = (state.data.closedMonths || []).includes(month);
  const rows = buildMonthlyRows(month);
  const entries = rows
    .filter((row) => row.kind === "income")
    .map((row) => ({ row, value: row.values[month] || 0 }))
    .filter((item) => item.value > 0);
  const exits = rows
    .filter((row) => row.kind === "expense")
    .map((row) => ({ row, value: row.values[month] || 0 }))
    .filter((item) => item.value > 0 || rowHasAnyPayment(item.row, month));
  const pendingEntries = entries.filter((item) => rowIncomeOutstanding(item.row, month, item.value) > 0);
  const pendingExits = exits.filter((item) => rowOutstanding(item.row, month, item.value) > 0);
  const realizedEntries = entries.filter((item) => (
    rowReceivedAmount(item.row, month, item.value) > 0
    || isIncomeClosedWithoutReceiving(state.data, `${item.row.id}:${month}`)
  ));
  const realizedExits = exits.filter((item) => rowHasAnyPayment(item.row, month));
  const received = entries.reduce((total, item) => total + rowReceivedAmount(item.row, month, item.value), 0);
  const paid = exits.reduce((total, item) => total + rowPaidAmount(item.row, month, item.value), 0);
  const expectedIncome = pendingEntries.reduce((total, item) => (
    total + rowIncomeOutstanding(item.row, month, item.value)
  ), 0);
  const expectedExpense = pendingExits.reduce((total, item) => total + rowOutstanding(item.row, month, item.value), 0);
  const liveAccountBalance = Number(state.data.accountBalance || state.data.initialBalance || 0);
  const liveProjectedBalance = liveAccountBalance + expectedIncome - expectedExpense;
  const hasPending = pendingEntries.length > 0 || pendingExits.length > 0;
  const pendingCount = pendingEntries.length + pendingExits.length;
  const realizedCount = realizedEntries.length + realizedExits.length;
  const snapshot = state.data.closedMonthSnapshots?.[month];
  const frozenSummary = snapshot || (isClosed ? {
    accountBalance: accountBalanceAtMonthEnd(state.data, month),
    projectedBalance: accountBalanceAtMonthEnd(state.data, month) + expectedIncome - expectedExpense,
    expectedIncome,
    expectedExpense,
    received,
    paid,
    pendingCount,
    realizedCount,
    pendingEntries: pendingEntries.length,
    pendingExits: pendingExits.length
  } : null);
  const display = frozenSummary || {
    accountBalance: liveAccountBalance,
    projectedBalance: liveProjectedBalance,
    expectedIncome,
    expectedExpense,
    received,
    paid,
    pendingCount,
    realizedCount,
    pendingEntries: pendingEntries.length,
    pendingExits: pendingExits.length
  };
  // O fechamento congela o mês. As pendências históricas permanecem no
  // registro, mas não podem reaparecer como previsão quando o usuário volta
  // no calendário.
  const visiblePendingEntries = isClosed ? [] : pendingEntries;
  const visiblePendingExits = isClosed ? [] : pendingExits;
  const closeMonthLabel = isClosed
    ? `${formatMonthLong(month)} já está fechado e congelado.`
    : hasPending
      ? "Baixe todas as entradas e saidas antes de fechar o mes."
      : `Fechar ${formatMonthLong(month)}`;
  const pendingSummary = isClosed
    ? "Mês fechado — valores congelados"
    : hasPending
      ? `${pendingEntries.length} entrada${pendingEntries.length === 1 ? "" : "s"} e ${pendingExits.length} saida${pendingExits.length === 1 ? "" : "s"} pendente${pendingEntries.length + pendingExits.length === 1 ? "" : "s"}`
    : "Sem pendencias para fechar";

  el.monthlyReference.textContent = "";
  el.prevControlMonthButton.disabled = Boolean(start && month <= start);
  el.prevControlMonthButton.title = start && month <= start
    ? `O controle começa em ${formatMonthLong(start)}.`
    : "Mês anterior";
  el.closeMonthButton.disabled = isClosed || hasPending;
  el.closeMonthButton.title = closeMonthLabel;
  el.closeMonthButton.setAttribute("aria-label", closeMonthLabel);
  el.monthlySummary.classList.add("monthly-control-summary");
  el.monthlySummary.innerHTML = `
    <div class="control-hero-meta">
      <span class="month-status-pill ${isClosed ? "is-closed" : "is-open"}"><span class="status-dot"></span>${formatMonthLong(month)} · ${isClosed ? "Fechado" : "Em andamento"}</span>
      <span class="month-pending-pill ${hasPending ? "has-pending" : "clear"}">${pendingSummary}</span>
    </div>
    <div class="control-hero-row">
      ${accountBalanceCard(display.accountBalance, isClosed)}
      ${projectedBalanceCard(display.projectedBalance)}
    </div>
    <div class="control-flow-strip">
      ${controlFlowCard("A receber", currency.format(display.expectedIncome), `${display.pendingEntries} pendente${display.pendingEntries === 1 ? "" : "s"}`, "income")}
      ${controlFlowCard("A pagar", `-${currency.format(display.expectedExpense)}`, `${display.pendingExits} pendente${display.pendingExits === 1 ? "" : "s"}`, "expense")}
      ${controlFlowCard("Realizado", currency.format(display.received - display.paid), `${display.realizedCount} baixa${display.realizedCount === 1 ? "" : "s"}`, "realized")}
      ${controlFlowCard("Fechamento", isClosed ? "Congelado" : hasPending ? `${display.pendingCount} pendencia${display.pendingCount === 1 ? "" : "s"}` : "Liberado", closeMonthLabel, isClosed ? "clear" : hasPending ? "pending" : "clear")}
    </div>
  `;

  el.monthlyBoard.innerHTML = `
    <section class="monthly-column income-column">
      <div class="monthly-column-head">
        <div>
          <span>Entradas previstas</span>
          <small>${visiblePendingEntries.length} item${visiblePendingEntries.length === 1 ? "" : "s"} para receber</small>
        </div>
        <strong>${currency.format(display.expectedIncome)}</strong>
      </div>
      ${monthlyItems(visiblePendingEntries, month, "income", "pending", isClosed)}
    </section>
    <section class="monthly-column expense-column">
      <div class="monthly-column-head">
        <span>Saídas previstas</span>
        <small>${visiblePendingExits.length} item${visiblePendingExits.length === 1 ? "" : "s"} para pagar</small>
        <strong>-${currency.format(display.expectedExpense)}</strong>
      </div>
      ${monthlyItems(visiblePendingExits, month, "expense", "pending", isClosed)}
    </section>
    <section class="monthly-column realized-column">
      <div class="monthly-column-head">
        <span>Realizado no mês</span>
        <small>${display.realizedCount} baixa${display.realizedCount === 1 ? "" : "s"} confirmada${display.realizedCount === 1 ? "" : "s"}</small>
        <strong>${currency.format(display.received - display.paid)}</strong>
      </div>
      ${monthlyRealizedItems(realizedEntries, realizedExits, month, isClosed)}
    </section>
  `;

  el.monthlyBoard.querySelectorAll("[data-receive-income]").forEach((button) => {
    button.addEventListener("click", () => openReceiveDialog(button.dataset.receiveIncome, button.dataset.expected));
  });
  el.monthlyBoard.querySelectorAll("[data-cancel-income]").forEach((button) => {
    button.addEventListener("click", () => cancelReceivedOccurrence(button.dataset.cancelIncome));
  });
  el.monthlyBoard.querySelectorAll("[data-reopen-income]").forEach((button) => {
    button.addEventListener("click", () => reopenIncomeOccurrence(button.dataset.reopenIncome, Number(button.dataset.expected)));
  });
  el.monthlyBoard.querySelectorAll("[data-pay-expense]").forEach((button) => {
    button.addEventListener("click", () => openExpensePaymentDialog(
      button.dataset.payExpense,
      button.dataset.expected,
      button.dataset.label,
      button.dataset.outstanding
    ));
  });
  el.monthlyBoard.querySelectorAll("[data-cancel-payment]").forEach((button) => {
    button.addEventListener("click", () => cancelPaidOccurrence(button.dataset.cancelPayment));
  });
  el.monthlyBoard.querySelectorAll("[data-delete-income-transaction]").forEach((button) => {
    button.addEventListener("click", () => deleteReceivedTransaction(button.dataset.deleteIncomeTransaction, Number(button.dataset.transactionIndex), Number(button.dataset.expected)));
  });
  el.monthlyBoard.querySelectorAll("[data-delete-expense-transaction]").forEach((button) => {
    button.addEventListener("click", () => deletePaidTransaction(button.dataset.deleteExpenseTransaction, Number(button.dataset.transactionIndex), Number(button.dataset.expected)));
  });
  el.monthlyBoard.querySelectorAll("[data-delete-manual-plan]").forEach((button) => {
    button.addEventListener("click", () => deleteManualPlanned(button.dataset.deleteManualPlan));
  });
  el.monthlyBoard.querySelectorAll("[data-toggle-monthly-details]").forEach((button) => {
    button.addEventListener("click", () => {
      const details = button.closest(".monthly-item")?.querySelector(".monthly-breakdown");
      if (!details) return;
      details.open = !details.open;
      button.classList.toggle("is-open", details.open);
    });
  });
  el.monthlyBoard.querySelectorAll("[data-edit-monthly-amount]").forEach((button) => {
    button.addEventListener("click", () => openMonthlyAmountDialog(button.dataset.editMonthlyAmount));
  });
  el.monthlyBoard.querySelectorAll("[data-add-fixed-cost]").forEach((button) => {
    button.addEventListener("click", () => openFixedCostAdditionDialog(button.dataset.addFixedCost));
  });
  el.monthlyBoard.querySelectorAll("[data-remove-fixed-cost]").forEach((button) => {
    button.addEventListener("click", () => openFixedCostAdditionDialog(button.dataset.removeFixedCost, "remove"));
  });
  el.monthlyBoard.querySelectorAll("[data-edit-manual-plan]").forEach((button) => {
    button.addEventListener("click", () => openPlannedDialog(button.dataset.editManualPlan, button.dataset.editManualKind));
  });
  el.addMonthlyPlanButton.disabled = isClosed;
  el.addMonthlyPlanButton.title = isClosed ? "Mês fechado" : "Novo lançamento";
  if (!isClosed) el.monthlySummary.querySelector("[data-edit-account-balance]")?.addEventListener("click", openAccountBalanceDialog);
}

export function controlFlowCard(label, value, helper, tone = "neutral") {
  return `
    <article class="control-flow-card ${tone}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
      <small>${escapeHtml(helper)}</small>
    </article>
  `;
}

export function monthlyItems(items, month, kind, scope = "pending", locked = false) {
  if (!items.length) {
    const title = kind === "income" ? "Nenhuma entrada pendente" : "Nenhuma saida pendente";
    const text = kind === "income" ? "Tudo recebido ou sem entradas previstas para este mes." : "Tudo pago ou sem contas previstas para este mes.";
    return emptyState(title, text);
  }
  return items
    .sort((a, b) => compareMonthlyEntries(a, b, month, kind))
    .map(({ row, value }) => {
    const key = `${row.id}:${month}`;
    const incomeReceived = kind === "income" ? receivedAmount(key, value) : 0;
    const incomeOutstanding = kind === "income" ? receivedOutstandingAmount(key, value) : 0;
    const hasIncomeReceipt = kind === "income" && hasReceivedAmount(key);
    const incomeClosedWithoutReceiving = kind === "income" && isIncomeClosedWithoutReceiving(state.data, key);
    const group = row.contractMonths?.[month];
    const expenseOutstanding = group ? group.outstanding : kind === "expense" ? paidOutstandingAmount(key, value) : 0;
    const expenseRemaining = kind === "expense" ? rowOutstanding(row, month, value) : 0;
    const hasExpensePayment = kind === "expense" && hasPaidAmount(key);
    const done = kind === "income" ? incomeOutstanding <= 0 : expenseOutstanding <= 0;
    const partialIncome = kind === "income" && hasIncomeReceipt && !done;
    const partialExpense = kind === "expense" && hasExpensePayment && !done;
    const displayValue = kind === "income"
      ? (scope === "realized" ? incomeReceived : incomeOutstanding)
      : kind === "expense"
        ? (scope === "realized" ? rowPaidAmount(row, month, value) : (done ? paidAmount(key, value) : expenseRemaining))
        : value;
    const attr = kind === "income"
      ? (scope === "realized" && incomeClosedWithoutReceiving
        ? `data-reopen-income="${key}" data-expected="${value}"`
        : scope === "realized" && hasIncomeReceipt
          ? `data-cancel-income="${key}"`
          : `data-receive-income="${key}" data-expected="${value}"`)
      : (scope === "realized" && hasExpensePayment ? `data-cancel-payment="${key}"` : done ? `data-cancel-payment="${key}"` : `data-pay-expense="${key}" data-expected="${value}" data-outstanding="${expenseRemaining}" data-label="${escapeHtml(row.label)}"`);
    const buttonClass = kind === "expense" ? `pay ${done ? "danger-mini" : ""}` : "";
    const buttonLabel = kind === "income"
      ? (scope === "realized" && incomeClosedWithoutReceiving ? "Reabrir entrada" : scope === "realized" && hasIncomeReceipt ? "Estornar todos os recebimentos" : partialIncome ? "Receber restante" : "Receber")
      : (scope === "realized" && hasExpensePayment ? "Estornar todos os pagamentos" : done ? "Excluir pagamento" : partialExpense ? "Pagar restante" : "Pagar");
    const actionIcon = kind === "income" && scope === "realized" && incomeClosedWithoutReceiving ? "undo-2" : "trash-2";
    const actionButton = group
      ? (locked || scope === "realized" ? "" : `<button class="small-button pay" type="button" data-contract-pay="${escapeHtml(row.fromDebtId)}" data-month="${month}">${group.settledDue.length ? "Pagar restantes" : "Pagar todos"}</button>`)
      : locked ? "" : scope === "realized"
      ? `<button class="small-button danger-mini icon-only" type="button" title="${buttonLabel}" ${attr}>${icon(actionIcon)}</button>`
      : `<button class="small-button ${buttonClass}" type="button" ${attr}>${buttonLabel}</button>`;
    const marker = (() => {
      if (row.creditorId) return creditorLogoHtml(row.creditorId);
      if (row.manualType === "planned-income") {
        const matchIncome = (state.data.recurringIncomes || []).find((i) => i.label === row.origin);
        if (matchIncome) return sourceLogoHtml(matchIncome.logoUrl, matchIncome.label);
        const matchCreditor = (state.data.creditors || []).find((c) => c.name === row.origin);
        if (matchCreditor) return creditorLogoHtml(matchCreditor.id);
      }
      return sourceLogoHtml(row.logoUrl, row.origin || row.label);
    })();
    const breakdown = group ? monthlyContracts(row, month, scope, locked)
      : kind === "expense" && scope !== "realized" ? monthlyBreakdown(row, month, locked) : "";
    const realizedBreakdown = !group && scope === "realized" ? monthlyRealizedBreakdown(row, month, kind, locked) : "";
    const dueDate = group && scope === "realized" ? group.paid.map(p => p.paymentDate).sort().at(-1) : rowDueDate(row, month);
    const dateLabel = kind === "income" ? "Recebimento" : group && scope === "realized" ? "Último pagamento" : "Vencimento";
    const accountCount = group ? new Set((scope === "realized" ? group.paid : [...group.pending, ...group.settledDue])
      .map(part => part.contractId)).size : monthlyAccountCount(row, month);
    const hasBreakdown = Boolean(breakdown || realizedBreakdown);
    const isManual = isManualPlannedRow(row);
    const manualKind = row.manualType === "planned-income" ? "income" : "expense";
    const manualMenu = isManual && scope !== "realized" && !locked ? `
      <details class="monthly-breakdown">
        <summary class="visually-hidden">Opções</summary>
        <div class="monthly-breakdown-list">
          <div class="monthly-breakdown-row manual-actions-row">
            <button class="small-button" type="button" data-edit-manual-plan="${row.id}" data-edit-manual-kind="${manualKind}">${icon("pencil")} Editar</button>
            <button class="small-button danger-mini" type="button" data-delete-manual-plan="${row.id}">${icon("trash-2")} Excluir</button>
          </div>
        </div>
      </details>` : "";
    const statusLabel = kind === "income"
      ? (incomeClosedWithoutReceiving ? "Encerrado" : done ? "Recebido" : partialIncome ? "Parcial" : "Pendente")
      : group ? (scope === "realized" ? "Pago" : group.settledDue.length ? "Parcial" : "Pendente")
      : rowOutstanding(row, month, value) <= 0 ? "Pago" : rowHasAnyPayment(row, month) ? "Parcial" : "Pendente";
    const statusTone = statusLabel === "Pendente" ? "pending" : statusLabel === "Parcial" || statusLabel === "Encerrado" ? "partial" : "done";
    const chevron = hasBreakdown || (scope !== "realized" && isManual)
      ? `<button class="monthly-chevron" type="button" title="${hasBreakdown ? "Ver detalhes" : "Opções"}" data-toggle-monthly-details>${icon("chevron-down")}</button>`
      : `<span class="monthly-chevron placeholder"></span>`;
    return `
      <article class="monthly-item ${done ? "done" : ""} ${row.owner === "Kah" ? "owner-kah-card" : ""} ${kind === "income" ? "income-item" : "expense-item"}">
        <div class="entity-cell monthly-entity">
          ${marker}
          <div>
            <strong>${escapeHtml(row.label)}</strong>
            <span>${escapeHtml(row.origin || "-")}</span>
            ${scope !== "realized" && group?.settledDue.length ? `<span>Pago ${currency.format(group.paidForDue)} · Falta ${currency.format(group.outstanding)}</span>` : ""}
          </div>
        </div>
        <div class="monthly-field"><span>${dateLabel}</span><strong>${dueDate ? formatDate(dueDate) : "-"}</strong></div>
        <div class="monthly-field compact"><span>Status</span><strong class="monthly-status ${statusTone}">${statusLabel}</strong></div>
        <div class="monthly-field compact"><span>Contas</span><strong>${accountCount}</strong></div>
        <div class="monthly-item-action">
          <strong class="${kind === "income" ? "positive" : "negative"}">${kind === "income" ? "" : "-"}${currency.format(displayValue)}</strong>
          ${actionButton}
        </div>
        ${chevron}
        ${breakdown}
        ${realizedBreakdown}
        ${manualMenu}
      </article>
    `;
  }).join("");
}

export function monthlyRealizedItems(entries, exits, month, locked = false) {
  if (!entries.length && !exits.length) return emptyState("Nada realizado neste mes", "Recebimentos e pagamentos confirmados aparecem aqui.");
  const entryRows = entries.length
    ? `<div class="realized-group"><span>Recebimentos</span>${monthlyItems(entries, month, "income", "realized", locked)}</div>`
    : "";
  const exitRows = exits.length
    ? `<div class="realized-group"><span>Pagamentos</span>${monthlyItems(exits, month, "expense", "realized", locked)}</div>`
    : "";
  return `${entryRows}${exitRows}`;
}

function monthlyRealizedBreakdown(row, month, kind, locked = false) {
  const sources = [{ key: `${row.id}:${month}`, expected: Number(row.values?.[month] || 0) }];
  if (kind === "expense") {
    (row.children?.[month] || []).forEach((item) => sources.push({ key: item.key, expected: Number(item.value || 0) }));
  }
  const transactions = sources.flatMap((source) => {
    const entries = kind === "income"
      ? incomeReceiptEntries(state.data, source.key)
      : expensePaymentEntries(state.data, source.key);
    return entries.map((entry, index) => ({ ...entry, ...source, index }));
  });
  if (transactions.length < 2) return "";
  const actionAttribute = kind === "income" ? "data-delete-income-transaction" : "data-delete-expense-transaction";
  const itemLabel = kind === "income" ? "Recebimento" : "Pagamento";
  return `
    <details class="monthly-breakdown">
      <summary>Movimentações registradas</summary>
      <div class="monthly-breakdown-list">
        ${transactions.map((transaction) => `
          <div class="monthly-breakdown-row">
            <div>
              <strong>${itemLabel}</strong>
              <span>${transaction.date ? formatDate(transaction.date) : "Data não informada"}</span>
            </div>
            <div class="monthly-item-action">
              <strong class="${kind === "income" ? "positive" : "negative"}">${kind === "income" ? "" : "-"}${currency.format(transaction.amount)}</strong>
              ${locked ? "" : `<button class="small-button danger-mini icon-only" type="button" title="Excluir esta movimentação" ${actionAttribute}="${transaction.key}" data-transaction-index="${transaction.index}" data-expected="${transaction.expected}">${icon("trash-2")}</button>`}
            </div>
          </div>
        `).join("")}
      </div>
    </details>
  `;
}

export function monthlyAccountCount(row, month) {
  const children = (row.children?.[month] || []).filter((item) => Number(item.value || 0) > 0 || isOccurrencePaid(item.key));
  return children.length || 1;
}

function monthlyBreakdown(row, month, locked = false) {
  const children = (row.children?.[month] || []).filter((item) => Number(item.value || 0) > 0 || isOccurrencePaid(item.key) || item.isCardGeneralPurchases);
  if (!children.length) return "";
  return `
    <details class="monthly-breakdown">
      <summary>Detalhes do valor</summary>
      <div class="monthly-breakdown-list">
        ${children
          .sort((a, b) => Number(Boolean(b.isCardGeneralPurchases)) - Number(Boolean(a.isCardGeneralPurchases)) || String(a.dueDate || "").localeCompare(String(b.dueDate || "")) || a.label.localeCompare(b.label, "pt-BR"))
          .map((item) => {
            const done = paidOutstandingAmount(item.key, item.value) <= 0;
            const displayValue = done ? paidAmount(item.key, item.value) : paidOutstandingAmount(item.key, item.value);
            const attr = done
              ? `data-cancel-payment="${item.key}"`
              : `data-pay-expense="${item.key}" data-expected="${item.value}" data-label="${escapeHtml(item.label)}"`;
            const isFixed = item.key.startsWith("child-fixed|");
            const isCardGeneral = item.isCardGeneralPurchases;
            const additionHint = item.additionAmount > 0
              ? ` · Meta ${currency.format(item.baseValue)} + Acréscimos ${currency.format(item.additionAmount)}`
              : "";
            // Compras gerais começa em R$ 0,00 e por isso é considerada quitada.
            // Ainda assim, ela precisa continuar editável para que o valor possa ser informado.
            const editAmountButton = !locked && (isCardGeneral || (isFixed && !done))
              ? `<button class="icon-button mini-icon" type="button" title="Editar valor deste mês" data-edit-monthly-amount="${item.key}">${icon("pencil")}</button>`
              : "";
            const addAmountButton = !locked && item.isCardFixed && !done
              ? `<button class="icon-button mini-icon" type="button" title="Adicionar gasto neste mês" data-add-fixed-cost="${item.key}">${icon("plus")}</button>`
              : "";
            const removeAmountButton = !locked && item.isCardFixed && !done && item.additionAmount > 0
              ? `<button class="icon-button mini-icon" type="button" title="Remover acréscimo deste mês" data-remove-fixed-cost="${item.key}">${icon("minus")}</button>`
              : "";
            return `
              <div class="monthly-breakdown-row ${done ? "done" : ""}">
                <div>
                  <strong>${escapeHtml(item.label)}</strong>
                  <span>${item.dueDate ? formatDate(item.dueDate) : formatMonthLong(month)}${additionHint}</span>
                </div>
                <div class="monthly-item-action">
                  <strong class="negative">-${currency.format(displayValue)}</strong>
                  ${editAmountButton}
                  ${addAmountButton}
                  ${removeAmountButton}
                  ${locked ? "" : `<button class="small-button pay ${done ? "danger-mini" : ""}" type="button" ${attr}>${done ? "Excluir pagamento" : "Pagar"}</button>`}
                </div>
              </div>
            `;
          }).join("")}
      </div>
    </details>
  `;
}

export function compareMonthlyEntries(a, b, month, kind) {
  if (kind === "expense") {
    const aDone = rowOutstanding(a.row, month, a.value) <= 0 ? 1 : 0;
    const bDone = rowOutstanding(b.row, month, b.value) <= 0 ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
  }
  return compareRowsByDueDate(a.row, b.row, month)
    || String(a.row.label || "").localeCompare(String(b.row.label || ""), "pt-BR");
}

export function rowHasAnyPayment(row, month) {
  if (row.contractMonths?.[month]) return row.contractMonths[month].paid.length > 0;
  if (hasPaidAmount(`${row.id}:${month}`)) return true;
  const sources = row.sourceRows?.[month] || [];
  if (sources.length) return sources.some((source) => (
    hasPaidAmount(`${source.id}:${month}`) || source.children.some((item) => hasPaidAmount(item.key))
  ));
  return (row.children?.[month] || []).some((item) => hasPaidAmount(item.key));
}

export function rowReceivedAmount(row, month, fallback) {
  const key = `${row.id}:${month}`;
  return receivedAmount(key, fallback);
}

export function rowPaidAmount(row, month, fallback) {
  if (row.contractMonths?.[month]) return row.contractMonths[month].realized;
  const key = `${row.id}:${month}`;
  if (hasPaidAmount(key)) return paidAmount(key, fallback);
  const sources = row.sourceRows?.[month] || [];
  if (sources.length) {
    return sources.reduce((total, source) => {
      const sourceKey = `${source.id}:${month}`;
      if (hasPaidAmount(sourceKey)) return total + paidAmount(sourceKey, source.value);
      return total + source.children.reduce((childTotal, item) => (
        childTotal + (hasPaidAmount(item.key) ? paidAmount(item.key, item.value) : 0)
      ), 0);
    }, 0);
  }
  return (row.children?.[month] || []).reduce((total, item) => (
    total + (hasPaidAmount(item.key) ? paidAmount(item.key, item.value) : 0)
  ), 0);
}

export function adjustAccountBalance(delta) {
  state.data.accountBalance = Number(state.data.accountBalance || state.data.initialBalance || 0) + Number(delta || 0);
}

export function applyCashMovement(key, amount) {
  state.data.appliedCashMovements = { ...(state.data.appliedCashMovements || {}) };
  const previous = Number(state.data.appliedCashMovements[key] || 0);
  const next = Number(amount || 0);
  adjustAccountBalance(next - previous);
  if (next) state.data.appliedCashMovements[key] = next;
  else delete state.data.appliedCashMovements[key];
}

export function accountBalanceCard(value, locked = false) {
  const tone = value >= 0 ? "positive" : "negative";
  return `
    <button class="hero-card hero-now" type="button" data-edit-account-balance ${locked ? "disabled title=\"Mês fechado\"" : ""}>
      <div class="hero-card-head">
        <span class="hero-label">Agora</span>
        <span class="hero-sublabel">Saldo em conta <i data-lucide="pencil" class="hero-edit-icon"></i></span>
      </div>
      <strong class="hero-value ${tone}">${currency.format(value)}</strong>
    </button>
  `;
}

export function projectedBalanceCard(value) {
  const tone = value >= 0 ? "positive" : "negative";
  const bgClass = value >= 0 ? "hero-closing-positive" : "hero-closing-negative";
  return `
    <article class="hero-card hero-closing ${bgClass}">
      <div class="hero-card-head">
        <span class="hero-label">Projeção</span>
        <span class="hero-sublabel">Saldo projetado do mês</span>
      </div>
      <strong class="hero-value ${tone}">${currency.format(value)}</strong>
      <div class="hero-card-foot">
        <span class="hero-desc">Após entradas e saídas pendentes</span>
      </div>
    </article>
  `;
}

export function monthReferenceCard(month, isClosed) {
  return `
    <article class="metric month-reference-card">
      <span>Mês de referência</span>
      <strong>${formatMonthLong(month)}</strong>
      <small class="${isClosed ? "negative" : "positive"}">${isClosed ? "Fechado" : "Em andamento"}</small>
    </article>
  `;
}

export async function togglePaidOccurrence(key) {
  const paid = state.data.paidOccurrences || [];
  if (paid.includes(key)) {
    await cancelPaidOccurrence(key);
  } else {
    await registerPaidOccurrence(key, null, todayIsoDate());
  }
}

export function openExpensePaymentDialog(key, expected, label, outstanding) {
  if (!canChangeOccurrence(key)) return;
  const expectedAmount = Number(expected || 0);
  const remainingAmount = outstanding == null
    ? paidOutstandingAmount(key, expectedAmount)
    : Math.max(0, Number(outstanding) || 0);
  el.expensePaymentTitle.textContent = label || "Registrar pagamento";
  el.expensePaymentForm.elements.key.value = key;
  el.expensePaymentForm.elements.expected.value = expectedAmount;
  el.expensePaymentForm.elements.paidAmount.value = formatCurrencyInput(remainingAmount);
  el.expensePaymentForm.elements.paymentDate.value = state.data.paidDates?.[key] || todayIsoDate();
  el.expensePaymentForm.elements.leavePending.checked = false;
  el.expensePaymentDialog.showModal();
}

export async function confirmPaidOccurrence(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const key = String(form.get("key"));
  if (!canChangeOccurrence(key)) return;
  const amount = parseCurrencyInput(form.get("paidAmount"));
  const paymentDate = String(form.get("paymentDate") || todayIsoDate());
  el.expensePaymentDialog.close();
  await registerPaidOccurrence(key, amount, paymentDate, {
    expected: Number(form.get("expected") || 0),
    leavePending: form.get("leavePending") === "on"
  });
}

export async function registerPaidOccurrence(key, amount, paymentDate, options = {}) {
  if (!canChangeOccurrence(key)) return;
  const value = amount == null ? undefined : Number(amount || 0);
  if (value != null && value <= 0) {
    showToast("Informe um valor pago maior que zero.", "error");
    return;
  }
  state.data.paidAmounts = { ...(state.data.paidAmounts || {}) };
  state.data.paidDates = { ...(state.data.paidDates || {}) };
  const expected = Number(options.expected || 0);
  const hasExpected = expected > 0;
  let totalPaid = paidAmount(key, hasExpected ? expected : 0);
  if (value != null) {
    const payments = [...(state.data.expensePayments?.[key] || [])];
    if (!payments.length && hasPaidAmount(key)) {
      payments.push({ amount: paidAmount(key, expected), date: "" });
    }
    payments.push({ amount: value, date: paymentDate || todayIsoDate() });
    totalPaid = payments.reduce((total, payment) => total + Number(payment.amount || 0), 0);
    state.data.expensePayments = { ...(state.data.expensePayments || {}), [key]: payments };
    state.data.paidAmounts[key] = totalPaid;
  }
  const completed = !options.leavePending || !hasExpected || totalPaid >= expected - 0.005;
  state.data.paidOccurrences = completed
    ? [...new Set([...(state.data.paidOccurrences || []), key])]
    : (state.data.paidOccurrences || []).filter((item) => item !== key);
  state.data.paidDates[key] = paymentDate || todayIsoDate();
  applyCashMovement(key, -totalPaid);
  if (completed) syncExpenseSource(key, true, totalPaid, state.data.paidDates[key]);
  const { rowId: _rId, month: _rMonth } = splitOccurrenceKey(key);
  if (completed && _rId.startsWith('auto-debt-')) {
    const [_debtId, _installmentId = ''] = _rId.replace('auto-debt-', '').split('|');
    try { await markDebtInstallmentPaid(_debtId, _rMonth, true, totalPaid, paymentDate, _installmentId); } catch (e) { console.error(e); }
  }
  if (state.saveStateFn) await state.saveStateFn(completed ? "Pagamento marcado como concluído." : "Pagamento parcial registrado.");
}

export async function cancelPaidOccurrence(key) {
  if (!canChangeOccurrence(key)) return;
  state.data.paidOccurrences = (state.data.paidOccurrences || []).filter((item) => item !== key);
  if (state.data.paidAmounts) delete state.data.paidAmounts[key];
  if (state.data.paidDates) delete state.data.paidDates[key];
  if (state.data.expensePayments) delete state.data.expensePayments[key];
  applyCashMovement(key, 0);
  syncExpenseSource(key, false);
  const { rowId: _cId, month: _cMonth } = splitOccurrenceKey(key);
  if (_cId.startsWith('auto-debt-')) {
    const [_debtId, _installmentId = ''] = _cId.replace('auto-debt-', '').split('|');
    try { await markDebtInstallmentPaid(_debtId, _cMonth, false, undefined, undefined, _installmentId); } catch (e) { console.error(e); }
  }
  if (state.saveStateFn) await state.saveStateFn("Pagamento cancelado.");
}

export async function deletePaidTransaction(key, index, expected) {
  if (!canChangeOccurrence(key)) return;
  const payments = expensePaymentEntries(state.data, key);
  if (!payments[index]) return;
  const nextPayments = payments.filter((_, paymentIndex) => paymentIndex !== index);
  const totalPaid = nextPayments.reduce((total, payment) => total + Number(payment.amount || 0), 0);
  const wasCompleted = (state.data.paidOccurrences || []).includes(key);
  state.data.expensePayments = { ...(state.data.expensePayments || {}) };
  state.data.paidAmounts = { ...(state.data.paidAmounts || {}) };
  state.data.paidDates = { ...(state.data.paidDates || {}) };
  if (nextPayments.length) {
    state.data.expensePayments[key] = nextPayments;
    state.data.paidAmounts[key] = totalPaid;
    state.data.paidDates[key] = nextPayments.at(-1)?.date || "";
  } else {
    delete state.data.expensePayments[key];
    delete state.data.paidAmounts[key];
    delete state.data.paidDates[key];
  }
  const completed = totalPaid >= Number(expected || 0) - 0.005 && totalPaid > 0;
  state.data.paidOccurrences = completed
    ? [...new Set([...(state.data.paidOccurrences || []), key])]
    : (state.data.paidOccurrences || []).filter((item) => item !== key);
  applyCashMovement(key, -totalPaid);
  if (wasCompleted && !completed) {
    syncExpenseSource(key, false);
    const { rowId, month } = splitOccurrenceKey(key);
    if (rowId.startsWith("auto-debt-")) {
      const [debtId, installmentId = ''] = rowId.replace('auto-debt-', '').split('|');
      try { await markDebtInstallmentPaid(debtId, month, false, undefined, undefined, installmentId); } catch (error) { console.error(error); }
    }
  }
  if (state.saveStateFn) await state.saveStateFn("Movimentação de pagamento excluída.");
}

export async function toggleReceivedOccurrence(key) {
  const received = state.data.receivedOccurrences || [];
  if (received.includes(key)) {
    state.data.receivedOccurrences = received.filter((item) => item !== key);
    state.data.unreceivedIncomeOccurrences = (state.data.unreceivedIncomeOccurrences || []).filter((item) => item !== key);
    if (state.saveStateFn) await state.saveStateFn("Entrada marcada como prevista.");
  } else {
    state.data.receivedOccurrences = [...received, key];
    state.data.unreceivedIncomeOccurrences = (state.data.unreceivedIncomeOccurrences || []).filter((item) => item !== key);
    if (state.saveStateFn) await state.saveStateFn("Entrada recebida.");
  }
}

export async function cancelReceivedOccurrence(key) {
  if (!canChangeOccurrence(key)) return;
  state.data.receivedOccurrences = (state.data.receivedOccurrences || []).filter((item) => item !== key);
  state.data.unreceivedIncomeOccurrences = (state.data.unreceivedIncomeOccurrences || []).filter((item) => item !== key);
  if (state.data.receivedAmounts) delete state.data.receivedAmounts[key];
  if (state.data.receivedPayments) delete state.data.receivedPayments[key];
  applyCashMovement(key, 0);
  if (state.saveStateFn) await state.saveStateFn("Recebimentos estornados.");
}

export async function reopenIncomeOccurrence(key, expected) {
  if (!canChangeOccurrence(key)) return;
  const totalReceived = receivedAmount(key, expected);
  const completed = totalReceived >= Number(expected || 0) - 0.005;
  state.data.unreceivedIncomeOccurrences = (state.data.unreceivedIncomeOccurrences || []).filter((item) => item !== key);
  state.data.receivedOccurrences = completed
    ? [...new Set([...(state.data.receivedOccurrences || []), key])]
    : (state.data.receivedOccurrences || []).filter((item) => item !== key);
  if (state.saveStateFn) await state.saveStateFn("Entrada reaberta.");
}

export async function deleteReceivedTransaction(key, index, expected) {
  if (!canChangeOccurrence(key)) return;
  const receipts = incomeReceiptEntries(state.data, key);
  if (!receipts[index]) return;
  const nextReceipts = receipts.filter((_, receiptIndex) => receiptIndex !== index);
  const totalReceived = nextReceipts.reduce((total, receipt) => total + Number(receipt.amount || 0), 0);
  state.data.receivedPayments = { ...(state.data.receivedPayments || {}) };
  state.data.receivedAmounts = { ...(state.data.receivedAmounts || {}) };
  if (nextReceipts.length) {
    state.data.receivedPayments[key] = nextReceipts;
    state.data.receivedAmounts[key] = totalReceived;
  } else {
    delete state.data.receivedPayments[key];
    delete state.data.receivedAmounts[key];
  }
  const completed = isIncomeClosedWithoutReceiving(state.data, key)
    || (totalReceived >= Number(expected || 0) - 0.005 && totalReceived > 0);
  state.data.receivedOccurrences = completed
    ? [...new Set([...(state.data.receivedOccurrences || []), key])]
    : (state.data.receivedOccurrences || []).filter((item) => item !== key);
  applyCashMovement(key, totalReceived);
  if (state.saveStateFn) await state.saveStateFn("Movimentação de recebimento excluída.");
}

export function splitOccurrenceKey(key) {
  const index = String(key).lastIndexOf(":");
  if (index < 0) return { rowId: String(key), month: "" };
  return { rowId: String(key).slice(0, index), month: String(key).slice(index + 1) };
}

export function syncExpenseSource(key, paid, amount, paymentDate) {
  const { rowId, month } = splitOccurrenceKey(key);
  if (rowId === "auto-car") {
    const payment = state.data.car.payments.find((item) => carPaymentMonthLocal(item) === month);
    if (payment) {
      payment.status = paid ? "Pago" : "Pendente";
      payment.paidAmount = paid ? Number(amount ?? payment.value ?? 0) : 0;
      payment.paymentDate = paid ? (paymentDate || todayIsoDate()) : "";
    }
  }
  if (rowId.startsWith("child-car|")) {
    const paymentId = rowId.split("|")[1];
    const payment = state.data.car.payments.find((item) => item.id === paymentId);
    if (payment) {
      payment.status = paid ? "Pago" : "Pendente";
      payment.paidAmount = paid ? Number(amount ?? payment.value ?? 0) : 0;
      payment.paymentDate = paid ? (paymentDate || todayIsoDate()) : "";
    }
  }
  if (rowId.startsWith("auto-installments-")) {
    const groupId = rowId.replace("auto-installments-", "");
    const group = uniqueGroups(state.data.installments, (item) => groupKey(item)).find((item) => item.id === groupId);
    if (group) {
      state.data.installments
        .filter((item) => groupKey(item) === group.key)
        .forEach((item) => {
          const nextPaid = paid
            ? Math.min(Number(item.totalInstallments || 0), Number(item.paidInstallments || 0) + 1)
            : Math.max(0, Number(item.paidInstallments || 0) - 1);
          item.paidInstallments = nextPaid;
        });
    }
  }
  if (rowId.startsWith("child-installment|")) {
    // "child-installment|{itemId}|{number}" — pagar/cancelar parcela filha precisa
    // atualizar paidInstallments para que a mesma parcela não reapareça no mês seguinte.
    const parts = rowId.split("|");
    const itemId = parts[1];
    const number = Number(parts[2] || 0);
    const item = state.data.installments.find((entry) => entry.id === itemId);
    if (item && number > 0) {
      item.paidInstallments = paid
        ? Math.min(Number(item.totalInstallments || 0), Math.max(Number(item.paidInstallments || 0), number))
        : Math.max(0, number - 1);
    }
  }
}

export async function closeMonth() {
  const month = state.controlMonth ?? resolveAutoMonth();
  if (isClosedMonth(month)) {
    showToast("Este mês já está fechado e congelado.", "error");
    return;
  }
  const rows = buildMonthlyRows(month);
  const entries = rows.filter((row) => row.kind === "income" && (row.values[month] || 0) > 0);
  const exits = rows.filter((row) => row.kind === "expense" && ((row.values[month] || 0) > 0 || rowHasAnyPayment(row, month)));
  const hasPending = entries.some((row) => rowIncomeOutstanding(row, month, row.values[month] || 0) > 0)
    || exits.some((row) => rowOutstanding(row, month, row.values[month] || 0) > 0);
  if (hasPending) {
    showToast("Baixe todas as entradas e saídas antes de fechar.");
    return;
  }
  if (!window.confirm(`Fechar ${formatMonthLong(month)} e levar o saldo atual para o próximo mês?`)) return;
  const received = entries.reduce((total, row) => total + rowReceivedAmount(row, month, row.values[month] || 0), 0);
  const paid = exits.reduce((total, row) => total + rowPaidAmount(row, month, row.values[month] || 0), 0);
  const closingBalance = accountBalanceAtMonthEnd(state.data, month);
  state.data.closedMonthSnapshots = {
    ...(state.data.closedMonthSnapshots || {}),
    [month]: {
      accountBalance: closingBalance,
      projectedBalance: closingBalance,
      expectedIncome: 0,
      expectedExpense: 0,
      received,
      paid,
      pendingCount: 0,
      realizedCount: entries.filter((row) => rowReceivedAmount(row, month, row.values[month] || 0) > 0).length
        + exits.filter((row) => rowHasAnyPayment(row, month)).length,
      pendingEntries: 0,
      pendingExits: 0,
      closedAt: todayIsoDate()
    }
  };
  state.data.accountBalance = Number(state.data.accountBalance || state.data.initialBalance || 0);
  state.data.initialBalance = state.data.accountBalance;
  state.data.closedMonths = [...new Set([...(state.data.closedMonths || []), month])];
  if (state.saveStateFn) await state.saveStateFn("Mês fechado e saldo levado para o próximo cálculo.");
}

export function openAccountBalanceDialog() {
  el.accountBalanceForm.elements.accountBalance.value = formatCurrencyInput(state.data.accountBalance || state.data.initialBalance || "");
  el.accountBalanceDialog.showModal();
}

export async function saveAccountBalance(event) {
  event.preventDefault();
  if (isClosedMonth(state.controlMonth ?? resolveAutoMonth())) {
    showToast("Este mês está fechado e não pode mais ser alterado.", "error");
    return;
  }
  const form = new FormData(event.currentTarget);
  state.data.accountBalance = parseCurrencyInput(form.get("accountBalance"));
  state.data.initialBalance = state.data.accountBalance;
  el.accountBalanceDialog.close();
  if (state.saveStateFn) await state.saveStateFn("Saldo em conta atualizado.");
}

export function openReceiveDialog(key, expected) {
  if (!canChangeOccurrence(key)) return;
  const [rowId] = key.split(":");
  const row = buildProjectionRows(nextMonths(1), true).find((item) => item.id === rowId);
  el.receiveTitle.textContent = row?.label || "Confirmar entrada";
  el.receiveForm.elements.key.value = key;
  el.receiveForm.elements.expected.value = Number(expected || 0);
  el.receiveForm.elements.amount.value = formatCurrencyInput(receivedOutstandingAmount(key, Number(expected || 0)));
  el.receiveForm.elements.receivedDate.value = todayIsoDate();
  el.receiveForm.elements.leavePending.checked = false;
  el.receiveForm.elements.closeWithoutReceiving.checked = false;
  updateReceiveCloseWithoutReceivingState();
  el.receiveDialog.showModal();
}

export function updateReceiveCloseWithoutReceivingState() {
  const amountInput = el.receiveForm.elements.amount;
  const closeWithoutReceiving = el.receiveForm.elements.closeWithoutReceiving.checked;
  amountInput.disabled = closeWithoutReceiving;
  amountInput.required = !closeWithoutReceiving;
}

export async function confirmReceivedOccurrence(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const key = String(form.get("key"));
  if (!canChangeOccurrence(key)) return;
  const expected = Number(form.get("expected") || 0);
  const leavePending = form.get("leavePending") === "on";
  const closeWithoutReceiving = form.get("closeWithoutReceiving") === "on";
  const amount = closeWithoutReceiving ? 0 : parseCurrencyInput(form.get("amount"));
  if (amount <= 0 && !closeWithoutReceiving) {
    showToast("Informe um valor recebido maior que zero.", "error");
    return;
  }
  const receivedDate = String(form.get("receivedDate") || todayIsoDate());
  const payments = [...(state.data.receivedPayments?.[key] || [])];
  if (!payments.length && hasReceivedAmount(key)) {
    payments.push({ amount: receivedAmount(key, expected), date: "" });
  }
  if (amount > 0) payments.push({ amount, date: receivedDate });
  const totalReceived = payments.reduce((total, payment) => total + Number(payment.amount || 0), 0);
  if (payments.length) {
    state.data.receivedPayments = { ...(state.data.receivedPayments || {}), [key]: payments };
    state.data.receivedAmounts = { ...(state.data.receivedAmounts || {}), [key]: totalReceived };
  }
  const completed = closeWithoutReceiving || !leavePending || totalReceived >= expected - 0.005;
  state.data.receivedOccurrences = completed
    ? [...new Set([...(state.data.receivedOccurrences || []), key])]
    : (state.data.receivedOccurrences || []).filter((item) => item !== key);
  state.data.unreceivedIncomeOccurrences = closeWithoutReceiving
    ? [...new Set([...(state.data.unreceivedIncomeOccurrences || []), key])]
    : (state.data.unreceivedIncomeOccurrences || []).filter((item) => item !== key);
  applyCashMovement(key, totalReceived);
  el.receiveDialog.close();
  if (state.saveStateFn) await state.saveStateFn(
    closeWithoutReceiving
      ? "Entrada encerrada sem receber o saldo."
      : completed ? "Entrada marcada como concluída." : "Recebimento parcial registrado."
  );
}

export function openMonthlyAmountDialog(key) {
  if (!canChangeOccurrence(key)) return;
  const { rowId, month } = splitOccurrenceKey(key);
  if (rowId.startsWith("child-card-general|")) {
    const groupId = rowId.replace("child-card-general|", "");
    const group = uniqueGroups(state.data.installments, (item) => groupKey(item)).find((item) => item.id === groupId);
    const current = cardGeneralPurchaseAmount(state.data.cardGeneralPurchases, groupId, month);
    el.fixedCostAmountForm.elements.key.value = `card-general|${cardGeneralPurchaseStorageKey(groupId, month)}`;
    el.fixedCostAmountForm.elements.amount.value = formatCurrencyInput(current);
    el.fixedCostAmountTitle.textContent = `Compras gerais · ${group?.name || "Cartão"}`;
    el.fixedCostAmountEyebrow.textContent = "Cartão de crédito";
    el.fixedCostAmountFieldLabel.textContent = "Valor deste mês";
    el.fixedCostAmountDialog.showModal();
    return;
  }
  const id = rowId.replace("child-fixed|", "");
  const cost = state.data.fixedCosts.find((item) => item.id === id);
  const overrideKey = `${id}:${month}`;
  const overrides = state.data.fixedCostAmountOverrides || {};
  const currentBase = overrides[overrideKey] !== undefined ? overrides[overrideKey] : Number(cost?.amount || 0);
  el.fixedCostAmountForm.elements.key.value = overrideKey;
  el.fixedCostAmountForm.elements.amount.value = formatCurrencyInput(currentBase);
  el.fixedCostAmountTitle.textContent = cost?.name || "Custo fixo";
  el.fixedCostAmountEyebrow.textContent = "Custo fixo";
  el.fixedCostAmountFieldLabel.textContent = "Valor-base deste mês";
  el.fixedCostAmountDialog.showModal();
}

export async function saveFixedCostAmount(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const key = String(form.get("key"));
  const amount = parseCurrencyInput(form.get("amount"));
  if (key.startsWith("card-general|")) {
    const storageKey = key.replace("card-general|", "");
    state.data.cardGeneralPurchases = { ...(state.data.cardGeneralPurchases || {}) };
    if (amount) state.data.cardGeneralPurchases[storageKey] = amount;
    else delete state.data.cardGeneralPurchases[storageKey];
    el.fixedCostAmountDialog.close();
    if (state.saveStateFn) await state.saveStateFn("Compras gerais atualizadas para o mês.");
    return;
  }
  state.data.fixedCostAmountOverrides = {
    ...(state.data.fixedCostAmountOverrides || {}),
    [key]: amount
  };
  el.fixedCostAmountDialog.close();
  if (state.saveStateFn) await state.saveStateFn("Valor do custo fixo ajustado para o mês.");
}

export function openFixedCostAdditionDialog(key, operation = "add") {
  if (!canChangeOccurrence(key)) return;
  const { rowId, month } = splitOccurrenceKey(key);
  if (!rowId.startsWith("child-fixed|")) return;
  const id = rowId.replace("child-fixed|", "");
  const cost = state.data.fixedCosts.find((item) => item.id === id);
  if (!cost || cost.paymentMethod !== "Cartão de crédito" || !cost.cardId) return;
  const additionAmount = fixedCostAdditionAmount(state.data.fixedCostAdditions, id, month);
  if (operation === "remove" && additionAmount <= 0) return;
  el.fixedCostAdditionForm.reset();
  el.fixedCostAdditionForm.elements.key.value = fixedCostAdditionStorageKey(id, month);
  el.fixedCostAdditionForm.elements.operation.value = operation;
  el.fixedCostAdditionTitle.textContent = `${operation === "remove" ? "Remover acréscimo" : "Adicionar gasto"} · ${cost.name || "Custo fixo"}`;
  el.fixedCostAdditionHint.textContent = operation === "remove"
    ? `Você pode remover até ${currency.format(additionAmount)} dos Acréscimos deste mês. O valor-base não será alterado.`
    : "Este acréscimo vale apenas para este mês. A meta recorrente dos próximos meses não será alterada.";
  el.fixedCostAdditionButtonLabel.textContent = operation === "remove" ? "Remover acréscimo" : "Adicionar gasto";
  el.fixedCostAdditionDialog.showModal();
}

export async function saveFixedCostAddition(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const key = String(form.get("key"));
  const operation = String(form.get("operation") || "add");
  const { rowId: id, month } = splitOccurrenceKey(key);
  const occurrenceKey = `child-fixed|${id}:${month}`;
  if (!canChangeOccurrence(occurrenceKey)) return;
  const amount = parseCurrencyInput(form.get("amount"));
  if (amount <= 0) {
    showToast("Informe um acréscimo maior que zero.", "error");
    return;
  }
  const currentAddition = fixedCostAdditionAmount(state.data.fixedCostAdditions, id, month);
  if (operation === "remove" && amount > currentAddition) {
    showToast(`Você pode remover no máximo ${currency.format(currentAddition)} dos Acréscimos.`, "error");
    return;
  }
  const nextAddition = operation === "remove" ? currentAddition - amount : currentAddition + amount;
  state.data.fixedCostAdditions = { ...(state.data.fixedCostAdditions || {}) };
  if (nextAddition > 0) state.data.fixedCostAdditions[key] = nextAddition;
  else delete state.data.fixedCostAdditions[key];
  el.fixedCostAdditionDialog.close();
  if (state.saveStateFn) await state.saveStateFn(operation === "remove" ? "Acréscimo removido somente neste mês." : "Gasto adicional incluído somente neste mês.");
}

