import { state } from './state.js';
import { state as mainState } from '../state.js';
import { $, brl, emptyCard, escapeHtml, creditorLogoHtml, getCreditorName, showToast } from './utils.js';
import { monthlyCommitmentFor, debtBalance, debtPaid, payoffTodayValue, remainingInstallmentsCount } from './calc.js';
import { creditorFilterEntries } from '../domain/debt-filters.js';
import { isDebtInstallmentOpen } from '../domain/debts.js';

const PANORAMA_STATUSES = ['Ativa', 'Em espera'];

function overviewDebts() {
  return state.debts.filter((debt) => PANORAMA_STATUSES.includes(debt.status));
}

function decisionMetric(label, value, detail, tone = 'blue') {
  const icon = tone === 'green' ? '✓' : tone === 'amber' ? '◷' : tone === 'red' ? '▣' : '◌';
  return '<div class="debt-metric"><div class="metric-icon ' + tone + '">' + icon + '</div><div><div class="metric-label">' + escapeHtml(label) + '</div><div class="debt-value">' + escapeHtml(value) + '</div><small class="decision-metric-detail">' + escapeHtml(detail) + '</small></div></div>';
}

function donutHtml(total, items, centerLabel) {
  const visibleItems = items.filter((item) => item.value > 0);
  if (!visibleItems.length) return emptyCard('Sem dívidas neste recorte', 'Quando houver saldo em aberto, ele aparecerá aqui.');
  let current = 0;
  const slices = visibleItems.map((item, index) => {
    const start = current;
    current += item.value / total * 100;
    return item.color + ' ' + start.toFixed(2) + '% ' + current.toFixed(2) + '%';
  });
  return '<div class="donut-panel" data-decision-donut><div class="debt-donut" style="background:conic-gradient(' + slices.join(',') + ')"><div><strong data-donut-value>' + escapeHtml(brl(total)) + '</strong><span data-donut-label>' + escapeHtml(centerLabel) + '</span></div></div><div class="donut-legend">' + visibleItems.map((item) => {
    const share = total ? item.value / total * 100 : 0;
    return '<div class="donut-item" tabindex="0" data-donut-item data-value="' + escapeHtml(brl(item.value)) + '" data-label="' + escapeHtml(item.label) + '"><i class="donut-dot" style="background:' + item.color + '"></i><span>' + escapeHtml(item.label) + '</span><strong>' + escapeHtml(share.toLocaleString('pt-BR', { maximumFractionDigits: 1 })) + '%</strong><small>' + escapeHtml(brl(item.value)) + '</small></div>';
  }).join('') + '</div></div>';
}

function bindDonutInteractions(container) {
  const donut = container.querySelector('[data-decision-donut]');
  if (!donut) return;
  const value = donut.querySelector('[data-donut-value]');
  const label = donut.querySelector('[data-donut-label]');
  const originalValue = value?.textContent || '';
  const originalLabel = label?.textContent || '';
  const restore = () => {
    donut.querySelectorAll('[data-donut-item]').forEach((item) => item.classList.remove('is-active'));
    if (value) value.textContent = originalValue;
    if (label) label.textContent = originalLabel;
  };
  donut.querySelectorAll('[data-donut-item]').forEach((item) => {
    const highlight = () => {
      donut.querySelectorAll('[data-donut-item]').forEach((entry) => entry.classList.toggle('is-active', entry === item));
      item.classList.add('is-active');
      if (value) value.textContent = item.dataset.value;
      if (label) label.textContent = item.dataset.label;
    };
    item.addEventListener('mouseenter', highlight);
    item.addEventListener('mouseleave', restore);
    item.addEventListener('focus', highlight);
    item.addEventListener('blur', restore);
  });
}

function dashboardDebts() {
  return state.debts.filter((debt) => ['Ativa', 'Em espera', 'Quitada'].includes(debt.status));
}

function recordedInstallmentProgress(debts) {
  return debts.reduce((totals, debt) => {
    (state.installmentsByDebt?.get(debt.id) || []).forEach((installment) => {
      const value = Number(installment.expectedValue || 0);
      if (isDebtInstallmentOpen(installment)) {
        if (debt.status === 'Ativa') totals.inRoute += value;
        if (debt.status === 'Em espera') totals.waiting += value;
      }
    });
    return totals;
  }, { inRoute: 0, waiting: 0 });
}

function payoffExposure(debts) {
  return debts
    .filter((debt) => debt.status === 'Ativa' || debt.status === 'Em espera')
    .map((debt) => ({ debt, value: payoffTodayValue(debt) || debtBalance(debt), informed: payoffTodayValue(debt) > 0 }))
    .filter((item) => item.value > 0);
}

function creditorBarsHtml(items, pendingTotal) {
  if (!items.length) return emptyCard('Sem saldo para quitar', 'Cadastre o valor de quitação ou as parcelas das dívidas abertas.');
  const largest = Math.max(...items.map((item) => item.value), 1);
  return '<div class="creditor-decision-list">' + items.map((item) =>
    '<div class="creditor-decision-bar" tabindex="0" data-creditor-decision-bar>' +
      '<div class="creditor-decision-name">' + escapeHtml(item.label) + '</div>' +
      '<div class="creditor-decision-track"><i style="width:' + (item.value / largest * 100).toFixed(2) + '%"></i></div>' +
      '<div class="creditor-decision-value"><strong>' + escapeHtml(brl(item.value)) + '</strong><small>' + escapeHtml((item.value / pendingTotal * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })) + '% do total pendente</small></div>' +
    '</div>'
  ).join('') + '</div>';
}

function bindCreditorInteractions(container) {
  const bars = [...container.querySelectorAll('[data-creditor-decision-bar]')];
  bars.forEach((bar) => {
    const highlight = () => bars.forEach((item) => item.classList.toggle('is-active', item === bar));
    const restore = () => bars.forEach((item) => item.classList.remove('is-active'));
    bar.addEventListener('mouseenter', highlight);
    bar.addEventListener('mouseleave', restore);
    bar.addEventListener('focus', highlight);
    bar.addEventListener('blur', restore);
  });
}

function renderDebtDecisionDashboard() {
  const metrics = $('debtDecisionMetrics');
  const progressDonut = $('debtProgressDonut');
  const payoffDonut = $('debtPayoffDonut');
  const creditorBreakdown = $('debtCreditorBreakdown');
  if (!metrics || !progressDonut || !payoffDonut || !creditorBreakdown) return;

  const debts = dashboardDebts();
  const progress = recordedInstallmentProgress(debts);
  const actualPaid = debts.reduce((sum, debt) => sum + debtPaid(debt), 0);
  const recordedTotal = actualPaid + progress.inRoute + progress.waiting;
  const exposure = payoffExposure(debts);
  const routePayoff = exposure.filter((item) => item.debt.status === 'Ativa').reduce((sum, item) => sum + item.value, 0);
  const waitingPayoff = exposure.filter((item) => item.debt.status === 'Em espera').reduce((sum, item) => sum + item.value, 0);
  const payoffTotal = routePayoff + waitingPayoff;
  const informed = exposure.filter((item) => item.informed).length;
  const estimated = exposure.length - informed;
  const paidShare = recordedTotal ? actualPaid / recordedTotal * 100 : 0;
  const totalDebtCost = actualPaid + payoffTotal;

  metrics.innerHTML =
    decisionMetric('Total acompanhado', brl(recordedTotal), 'Pago real + parcelas ainda abertas') +
    decisionMetric('Quitado', brl(actualPaid), paidShare.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '% pago de fato', 'green') +
    decisionMetric('Custo total da dívida', brl(totalDebtCost), 'Pago real + quitação do que falta', 'red') +
    decisionMetric('Em espera hoje', brl(waitingPayoff), 'Valor para encerrar fora da rota', 'amber');

  progressDonut.innerHTML = donutHtml(recordedTotal, [
    { label: 'Quitado', value: actualPaid, color: '#1db97d' },
    { label: 'Em pagamento', value: progress.inRoute, color: '#4384f4' },
    { label: 'Em espera', value: progress.waiting, color: '#f0ad4e' }
  ], 'valor acompanhado');
  bindDonutInteractions(progressDonut);

  payoffDonut.innerHTML = donutHtml(totalDebtCost, [
    { label: 'Quitado', value: actualPaid, color: '#1db97d' },
    { label: 'Em rota', value: routePayoff, color: '#4384f4' },
    { label: 'Em espera', value: waitingPayoff, color: '#f0ad4e' }
  ], 'custo efetivo');
  bindDonutInteractions(payoffDonut);

  const creditors = new Map();
  exposure.forEach(({ debt, value }) => {
    const key = debt.creditorId || 'sem-credor';
    const current = creditors.get(key) || { label: getCreditorName(debt.creditorId), value: 0 };
    current.value += value;
    creditors.set(key, current);
  });
  creditorBreakdown.innerHTML = creditorBarsHtml([...creditors.values()].sort((a, b) => b.value - a.value), payoffTotal);
  bindCreditorInteractions(creditorBreakdown);
}

function selectedDebtIds() {
  const saved = mainState.data?.debtOverviewSelectedIds;
  return Array.isArray(saved) ? new Set(saved) : null;
}

function isSelected(debt, selectedIds) {
  return selectedIds === null || selectedIds.has(debt.id);
}

function overviewOverrides() {
  return mainState.data?.debtOverviewOverrides || {};
}

function excludedDebtIds() {
  return new Set(mainState.data?.debtOverviewExcludedIds || []);
}

function consolidations() {
  return Array.isArray(mainState.data?.debtOverviewConsolidations) ? mainState.data.debtOverviewConsolidations : [];
}

function numberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function hasSimulation(debt) {
  return Object.keys(overviewOverrides()[debt.id] || {}).length > 0;
}

export function overviewTerms(debt) {
  const override = overviewOverrides()[debt.id] || {};
  const actualBalance = debtBalance(debt);
  const actualInstallments = remainingInstallmentsCount(debt);
  const actualInstallmentValue = Number(monthlyCommitmentFor(debt) || 0) || (actualInstallments ? actualBalance / actualInstallments : 0);
  const simulatedInstallments = numberOrNull(override.remainingInstallments);
  const simulatedInstallmentValue = numberOrNull(override.installmentValue);
  const downPayment = Math.max(0, numberOrNull(override.downPayment) || 0);
  const installments = simulatedInstallments === null ? actualInstallments : Math.max(0, Math.round(simulatedInstallments));
  const installmentValue = simulatedInstallmentValue === null ? actualInstallmentValue : Math.max(0, simulatedInstallmentValue);
  const installmentBalance = hasSimulation(debt) ? downPayment + installments * installmentValue : actualBalance;
  const simulatedPayoff = numberOrNull(override.payoffToday);
  const payoff = simulatedPayoff === null
    ? (hasSimulation(debt) ? installmentBalance : (payoffTodayValue(debt) || actualBalance))
    : Math.max(0, simulatedPayoff);
  return { installments, installmentValue, downPayment, installmentBalance, payoff, simulated: hasSimulation(debt) };
}

function consolidationTerms(item) {
  const downPayment = Math.max(0, numberOrNull(item.downPayment) || 0);
  const installments = Math.max(0, Math.round(numberOrNull(item.remainingInstallments) || 0));
  const installmentValue = Math.max(0, numberOrNull(item.installmentValue) || 0);
  const installmentBalance = downPayment + installments * installmentValue;
  const payoff = Math.max(0, numberOrNull(item.payoffToday) ?? installmentBalance);
  return { downPayment, installments, installmentValue, installmentBalance, payoff };
}

function validConsolidations(debts) {
  const ids = new Set(debts.map((debt) => debt.id));
  return consolidations().filter((item) => item.id && item.debtIds?.length >= 2 && item.debtIds.every((id) => ids.has(id)));
}

function statusLabel(status) {
  return status === 'Ativa' ? 'Em rota' : status;
}

function renderCreditorFilters(debts) {
  const container = $('debtOverviewCreditorFilters');
  if (!container) return;
  const selectedIds = selectedDebtIds();
  const allSelected = debts.every((debt) => isSelected(debt, selectedIds));
  let html = '<button class="filter-chip ' + (allSelected ? 'is-active' : '') + '" type="button" data-overview-creditor-id="all" aria-pressed="' + allSelected + '">Todos<span class="filter-count">' + debts.length + '</span></button>';
  creditorFilterEntries(debts, getCreditorName).forEach(({ id, name, count }) => {
    const creditorDebts = debts.filter((debt) => debt.creditorId === id);
    const selectedCount = creditorDebts.filter((debt) => isSelected(debt, selectedIds)).length;
    const active = selectedCount === creditorDebts.length;
    html += '<button class="filter-chip ' + (active ? 'is-active' : '') + (selectedCount && !active ? ' is-partial' : '') + '" type="button" data-overview-creditor-id="' + escapeHtml(id) + '" aria-pressed="' + active + '">' + creditorLogoHtml(id) + escapeHtml(name) + '<span class="filter-count">' + selectedCount + '/' + count + '</span></button>';
  });
  container.innerHTML = html;
}

function renderStatusSummary(debts) {
  const container = $('debtOverviewStatuses');
  if (!container) return;
  container.innerHTML = PANORAMA_STATUSES.map((status) => {
    const items = debts.filter((debt) => debt.status === status);
    const installmentsBalance = items.reduce((sum, debt) => sum + overviewTerms(debt).installmentBalance, 0);
    const payoff = items.reduce((sum, debt) => sum + overviewTerms(debt).payoff, 0);
    return '<div class="debt-overview-status">' +
      '<span>' + escapeHtml(statusLabel(status)) + '</span>' +
      '<strong>' + items.length + (items.length === 1 ? ' dívida' : ' dívidas') + '</strong>' +
      '<small>No Painel: ' + brl(installmentsBalance) + '</small>' +
      '<small>Quitação: ' + brl(payoff) + '</small>' +
    '</div>';
  }).join('');
}

function simulationFieldsHtml(debt, terms) {
  if (state.expandedOverviewSimulationDebtId !== debt.id) return '';
  const override = overviewOverrides()[debt.id] || {};
  const field = (key, label, value, options = '') =>
    '<label>' + escapeHtml(label) + '<input ' + options + ' data-overview-simulation-field="' + escapeHtml(key) + '" data-overview-simulation-debt-id="' + escapeHtml(debt.id) + '" value="' + escapeHtml(value ?? '') + '"></label>';
  return '<div class="debt-overview-simulation">' +
    '<div class="debt-overview-simulation-head"><strong>Condição somente neste Painel</strong><button class="ghost-btn mini-action" type="button" data-reset-overview-simulation="' + escapeHtml(debt.id) + '" ' + (!terms.simulated ? 'disabled' : '') + '>Restaurar original</button></div>' +
    '<div class="debt-overview-simulation-grid">' +
      field('downPayment', 'Entrada', override.downPayment, 'type="number" min="0" step="0.01" inputmode="decimal"') +
      field('remainingInstallments', 'Parcelas restantes', override.remainingInstallments, 'type="number" min="0" step="1" inputmode="numeric"') +
      field('installmentValue', 'Valor da parcela', override.installmentValue, 'type="number" min="0" step="0.01" inputmode="decimal"') +
      field('payoffToday', 'Quitação no Painel', override.payoffToday, 'type="number" min="0" step="0.01" inputmode="decimal"') +
    '</div>' +
    '<small>Em branco, o Painel mantém o valor original. Esses ajustes não alteram a dívida real.</small>' +
  '</div>';
}

function renderConsolidations(debts, groups) {
  const container = $('debtOverviewConsolidations');
  if (!container) return;
  const debtById = new Map(debts.map((debt) => [debt.id, debt]));
  container.innerHTML = groups.map((group) => {
    const terms = consolidationTerms(group);
    const sourceDebts = group.debtIds.map((id) => debtById.get(id)).filter(Boolean);
    const names = sourceDebts.map((debt) => debt.name).join(' · ');
    const current = sourceDebts.reduce((totals, debt) => {
      const sourceTerms = overviewTerms(debt);
      totals.monthly += sourceTerms.installmentValue;
      totals.balance += sourceTerms.installmentBalance;
      totals.payoff += sourceTerms.payoff;
      return totals;
    }, { monthly: 0, balance: 0, payoff: 0 });
    const totalDifference = current.balance - terms.installmentBalance;
    const monthlyDifference = current.monthly - terms.installmentValue;
    const differenceLabel = (value) => value >= 0 ? 'Economia de ' + brl(value) : 'Acréscimo de ' + brl(Math.abs(value));
    const expanded = state.expandedOverviewConsolidationId === group.id;
    const field = (key, label, value, options = '') => '<label>' + escapeHtml(label) + '<input ' + options + ' data-overview-consolidation-field="' + escapeHtml(key) + '" data-overview-consolidation-id="' + escapeHtml(group.id) + '" value="' + escapeHtml(value ?? '') + '"></label>';
    const summary = '<div class="debt-overview-consolidation-summary">' +
      '<label class="debt-overview-check debt-overview-agreement-check" aria-disabled="true"><input type="checkbox" checked tabindex="-1"><span class="sr-only">Acordo incluído no Painel</span></label>' +
      '<label class="debt-overview-unify debt-overview-agreement-unify" aria-disabled="true"><input type="checkbox" checked tabindex="-1"><span>Unir</span></label>' +
      '<div class="debt-head debt-overview-consolidation-title">' + creditorLogoHtml(sourceDebts[0]?.creditorId) + '<div><div class="debt-name">' + escapeHtml(group.name || 'Acordo simulado') + '</div><div class="debt-meta"><span class="tag blue">Acordo simulado</span><span>Substitui ' + sourceDebts.length + (sourceDebts.length === 1 ? ' dívida' : ' dívidas') + ' no Painel</span></div></div></div>' +
      '<div class="debt-overview-row-value"><span>Parcelas no Painel</span><strong>' + terms.installments + ' × ' + brl(terms.installmentValue) + '</strong><small>' + (terms.downPayment ? 'Entrada ' + brl(terms.downPayment) + ' · ' : '') + brl(terms.installmentBalance) + '</small></div>' +
      '<div class="debt-overview-row-value"><span>Quitação no Painel</span><strong>' + brl(terms.payoff) + '</strong></div>' +
      '<button class="ghost-btn mini-action" type="button" data-toggle-overview-consolidation="' + escapeHtml(group.id) + '">' + (expanded ? 'Minimizar' : 'Ver cenário') + '</button>' +
      '<button class="ghost-btn danger-btn mini-action" type="button" data-remove-overview-consolidation="' + escapeHtml(group.id) + '">Desfazer</button>' +
    '</div>';
    const detail = '<div class="debt-overview-consolidation-detail">' +
      '<small class="debt-overview-consolidation-sources">Substitui no Painel: ' + escapeHtml(names) + '</small>' +
      '<p class="debt-overview-consolidation-note">Salvo somente no Painel. As dívidas de origem foram substituídas por este acordo neste cenário.</p>' +
      '<div class="debt-overview-comparison">' +
        '<div class="debt-overview-comparison-column"><span>Hoje</span><strong>' + sourceDebts.length + (sourceDebts.length === 1 ? ' dívida' : ' dívidas') + ' · ' + brl(current.monthly) + '/mês</strong><small>Saldo: ' + brl(current.balance) + ' · Quitação: ' + brl(current.payoff) + '</small></div>' +
        '<div class="debt-overview-comparison-column is-proposed"><span>No acordo do Painel</span><strong>' + terms.installments + ' × ' + brl(terms.installmentValue) + (terms.downPayment ? ' + entrada ' + brl(terms.downPayment) : '') + '</strong><small>Saldo: ' + brl(terms.installmentBalance) + ' · Quitação: ' + brl(terms.payoff) + '</small></div>' +
        '<div class="debt-overview-comparison-delta"><span>Parcelas/mês: ' + differenceLabel(monthlyDifference) + '</span><span>Total: ' + differenceLabel(totalDifference) + '</span></div>' +
      '</div>' +
      '<div class="debt-overview-simulation-grid">' +
        field('name', 'Nome do acordo', group.name, 'type="text"') +
        field('downPayment', 'Entrada', group.downPayment, 'type="number" min="0" step="0.01" inputmode="decimal"') +
        field('remainingInstallments', 'Parcelas', group.remainingInstallments, 'type="number" min="0" step="1" inputmode="numeric"') +
        field('installmentValue', 'Valor da parcela', group.installmentValue, 'type="number" min="0" step="0.01" inputmode="decimal"') +
        field('payoffToday', 'Quitação no Painel', group.payoffToday, 'type="number" min="0" step="0.01" inputmode="decimal"') +
      '</div>' +
      '<div class="debt-overview-consolidation-totals"><span>' + terms.installments + ' × ' + brl(terms.installmentValue) + (terms.downPayment ? ' + entrada ' + brl(terms.downPayment) : '') + '</span><strong>' + brl(terms.installmentBalance) + '</strong></div>' +
    '</div>';
    return '<section class="debt-overview-consolidation ' + (expanded ? 'is-expanded' : '') + '">' + summary + (expanded ? detail : '') +
    '</section>';
  }).join('');
}

function renderSelectionList(debts, selectedIds, excludedIds, groups) {
  const container = $('debtOverviewSelectionList');
  const selectionText = $('debtOverviewSelectionText');
  if (!container || !selectionText) return;
  const selectedCount = debts.filter((debt) => isSelected(debt, selectedIds)).length;
  selectionText.textContent = selectedCount + (selectedCount === 1 ? ' dívida selecionada no Painel.' : ' dívidas selecionadas no Painel.') + ' Clique nos credores para incluir ou remover todas as dívidas deles; use “Simular” para editar apenas neste Painel.';
  const selectedCreditorIds = new Set(debts
    .filter((debt) => isSelected(debt, selectedIds))
    .map((debt) => debt.creditorId)
    .filter(Boolean));
  const visibleDebts = debts.filter((debt) => selectedCreditorIds.has(debt.creditorId));
  if (!visibleDebts.length) {
    container.innerHTML = emptyCard('Nenhum credor selecionado', 'Escolha um credor acima para ver e simular as dívidas dele no Painel.');
    return;
  }
  const groupByDebtId = new Map(groups.flatMap((group) => group.debtIds.map((id) => [id, group])));
  const standaloneDebts = visibleDebts.filter((debt) => !groupByDebtId.has(debt.id));
  if (!standaloneDebts.length) {
    container.innerHTML = emptyCard('Dívidas substituídas por acordo', 'As dívidas deste recorte já estão representadas pelos acordos simulados acima. Desfaça um acordo para trazê-las de volta ao Painel.');
    return;
  }
  container.innerHTML = standaloneDebts.map((debt) => {
    const terms = overviewTerms(debt);
    const excluded = excludedIds.has(debt.id);
    const selected = isSelected(debt, selectedIds);
    const canUnify = selected && !excluded;
    return '<div class="debt-overview-selection-row ' + (excluded ? 'is-excluded' : '') + '">' +
      '<label class="debt-overview-check"><input type="checkbox" data-overview-debt-id="' + escapeHtml(debt.id) + '" ' + (selected ? 'checked' : '') + '><span class="sr-only">Incluir ' + escapeHtml(debt.name) + ' no Painel</span></label>' +
      '<label class="debt-overview-unify"><input type="checkbox" data-overview-unify-debt-id="' + escapeHtml(debt.id) + '" ' + (state.selectedOverviewConsolidationDebtIds.has(debt.id) ? 'checked' : '') + (canUnify ? '' : ' disabled') + '><span>Unir</span></label>' +
      '<div class="debt-head">' + creditorLogoHtml(debt.creditorId) + '<div><div class="debt-name">' + escapeHtml(debt.name) + '</div><div class="debt-meta"><span>' + escapeHtml(getCreditorName(debt.creditorId)) + '</span><span>' + escapeHtml(statusLabel(debt.status)) + '</span>' + (terms.simulated ? '<span class="tag blue">Simulada</span>' : '') + '</div></div></div>' +
      '<div class="debt-overview-row-value"><span>Parcelas no Painel</span><strong>' + terms.installments + ' × ' + brl(terms.installmentValue) + '</strong><small>' + (terms.downPayment ? 'Entrada ' + brl(terms.downPayment) + ' · ' : '') + brl(terms.installmentBalance) + '</small></div>' +
      '<div class="debt-overview-row-value"><span>Quitação no Painel</span><strong>' + brl(terms.payoff) + '</strong></div>' +
      '<button class="ghost-btn mini-action" type="button" data-toggle-overview-simulation="' + escapeHtml(debt.id) + '">' + (state.expandedOverviewSimulationDebtId === debt.id ? 'Fechar simulação' : 'Simular') + '</button>' +
      (selected ? '<button class="ghost-btn mini-action" type="button" data-toggle-overview-exclusion="' + escapeHtml(debt.id) + '">' + (excluded ? 'Devolver ao Painel' : 'Não contar') + '</button>' : '') +
      simulationFieldsHtml(debt, terms) +
    '</div>';
  }).join('');
}

function renderOverviewSummary(selected, groups = []) {
  const metrics = $('debtOverviewMetrics');
  if (!metrics) return;
  const groupDebtIds = new Set(groups.flatMap((group) => group.debtIds));
  const creditors = new Set([...selected, ...overviewDebts().filter((debt) => groupDebtIds.has(debt.id))].map((debt) => debt.creditorId).filter(Boolean));
  const installmentsBalance = selected.reduce((sum, debt) => sum + overviewTerms(debt).installmentBalance, 0);
  const payoff = selected.reduce((sum, debt) => sum + overviewTerms(debt).payoff, 0);
  const groupInstallments = groups.reduce((sum, group) => sum + consolidationTerms(group).installmentBalance, 0);
  const groupPayoff = groups.reduce((sum, group) => sum + consolidationTerms(group).payoff, 0);
  metrics.innerHTML =
    '<div class="debt-metric"><div class="metric-icon blue">▥</div><div><div class="metric-label">Dívidas/acordos</div><div class="debt-value">' + (selected.length + groups.length) + '</div></div></div>' +
    '<div class="debt-metric"><div class="metric-icon green">◌</div><div><div class="metric-label">Credores</div><div class="debt-value">' + creditors.size + '</div></div></div>' +
    '<div class="debt-metric"><div class="metric-icon amber">◷</div><div><div class="metric-label">Saldo das parcelas</div><div class="debt-value">' + brl(installmentsBalance + groupInstallments) + '</div></div></div>' +
    '<div class="debt-metric"><div class="metric-icon red">▣</div><div><div class="metric-label">Saldo para quitar</div><div class="debt-value">' + brl(payoff + groupPayoff) + '</div></div></div>';
  renderStatusSummary(selected);
}

export function renderDebtOverview() {
  renderDebtDecisionDashboard();
}

export function renderDebtOverviewSummary() {
  renderDebtDecisionDashboard();
}

export async function toggleOverviewCreditor(creditorId) {
  const debts = overviewDebts();
  const allIds = debts.map((debt) => debt.id);
  if (creditorId === 'all') {
    mainState.data.debtOverviewSelectedIds = allIds;
  } else {
    const ids = selectedDebtIds() || new Set(allIds);
    const creditorIds = debts.filter((debt) => debt.creditorId === creditorId).map((debt) => debt.id);
    const allCreditorsWereSelected = allIds.every((id) => ids.has(id));
    const creditorAlreadySelected = creditorIds.every((id) => ids.has(id));
    if (allCreditorsWereSelected) {
      mainState.data.debtOverviewSelectedIds = creditorIds;
    } else if (creditorAlreadySelected) {
      creditorIds.forEach((id) => ids.delete(id));
      mainState.data.debtOverviewSelectedIds = allIds.filter((id) => ids.has(id));
    } else {
      creditorIds.forEach((id) => ids.add(id));
      mainState.data.debtOverviewSelectedIds = allIds.filter((id) => ids.has(id));
    }
  }
  if (mainState.saveStateFn) await mainState.saveStateFn();
  else renderDebtOverview();
}

export async function toggleDebtOverviewDebt(debtId, selected) {
  const allIds = overviewDebts().map((debt) => debt.id);
  const ids = selectedDebtIds() || new Set(allIds);
  if (selected) ids.add(debtId);
  else ids.delete(debtId);
  mainState.data.debtOverviewSelectedIds = allIds.filter((id) => ids.has(id));
  if (mainState.saveStateFn) await mainState.saveStateFn();
  else renderDebtOverview();
}

export function toggleOverviewSimulation(debtId) {
  state.expandedOverviewSimulationDebtId = state.expandedOverviewSimulationDebtId === debtId ? null : debtId;
  renderDebtOverview();
}

export function updateOverviewSimulationInput(debtId, field, value) {
  const allowedFields = new Set(['downPayment', 'remainingInstallments', 'installmentValue', 'payoffToday']);
  if (!allowedFields.has(field)) return;
  const overrides = mainState.data.debtOverviewOverrides || (mainState.data.debtOverviewOverrides = {});
  const override = { ...(overrides[debtId] || {}) };
  const parsed = numberOrNull(value);
  if (parsed === null) delete override[field];
  else override[field] = Math.max(0, parsed);
  if (Object.keys(override).length) overrides[debtId] = override;
  else delete overrides[debtId];
  renderDebtOverviewSummary();
}

export function toggleOverviewDebtExclusion(debtId) {
  const excluded = excludedDebtIds();
  if (excluded.has(debtId)) excluded.delete(debtId);
  else excluded.add(debtId);
  mainState.data.debtOverviewExcludedIds = [...excluded];
  if (!excluded.has(debtId)) {
    const allIds = overviewDebts().map((debt) => debt.id);
    const selected = selectedDebtIds() || new Set(allIds);
    selected.add(debtId);
    mainState.data.debtOverviewSelectedIds = allIds.filter((id) => selected.has(id));
  }
  renderDebtOverviewSummary();
}

export function toggleOverviewConsolidationDebt(debtId, selected) {
  if (selected) state.selectedOverviewConsolidationDebtIds.add(debtId);
  else state.selectedOverviewConsolidationDebtIds.delete(debtId);
  renderDebtOverview();
}

export function toggleOverviewConsolidation(consolidationId) {
  state.expandedOverviewConsolidationId = state.expandedOverviewConsolidationId === consolidationId ? null : consolidationId;
  renderDebtOverview();
}

export async function createOverviewConsolidation() {
  const debts = overviewDebts();
  const selectedIds = selectedDebtIds();
  const excluded = excludedDebtIds();
  const grouped = new Set(validConsolidations(debts).flatMap((group) => group.debtIds));
  const selected = debts.filter((debt) => state.selectedOverviewConsolidationDebtIds.has(debt.id) && isSelected(debt, selectedIds) && !excluded.has(debt.id) && !grouped.has(debt.id));
  if (selected.length < 2) return showToast('Marque ao menos duas dívidas em “Unir”.');
  const total = selected.reduce((sum, debt) => sum + overviewTerms(debt).installmentBalance, 0);
  const installments = Math.max(1, ...selected.map((debt) => overviewTerms(debt).installments));
  const agreements = mainState.data.debtOverviewConsolidations || (mainState.data.debtOverviewConsolidations = []);
  agreements.push({
    id: crypto.randomUUID(),
    name: 'Acordo simulado',
    debtIds: selected.map((debt) => debt.id),
    downPayment: 0,
    remainingInstallments: installments,
    installmentValue: total / installments
  });
  state.selectedOverviewConsolidationDebtIds.clear();
  if (mainState.saveStateFn) await mainState.saveStateFn();
  else renderDebtOverview();
}

export function updateOverviewConsolidationInput(consolidationId, field, value) {
  const agreement = consolidations().find((item) => item.id === consolidationId);
  if (!agreement) return;
  if (field === 'name') agreement.name = String(value || '').slice(0, 120) || 'Acordo simulado';
  else if (['downPayment', 'remainingInstallments', 'installmentValue', 'payoffToday'].includes(field)) {
    const parsed = numberOrNull(value);
    if (parsed === null && field === 'payoffToday') delete agreement[field];
    else agreement[field] = parsed === null ? 0 : Math.max(0, parsed);
  }
  renderDebtOverviewSummary();
}

export async function removeOverviewConsolidation(consolidationId) {
  if (state.expandedOverviewConsolidationId === consolidationId) state.expandedOverviewConsolidationId = null;
  mainState.data.debtOverviewConsolidations = consolidations().filter((item) => item.id !== consolidationId);
  if (mainState.saveStateFn) await mainState.saveStateFn();
  else renderDebtOverview();
}

export async function saveOverviewSimulation() {
  if (mainState.saveStateFn) await mainState.saveStateFn();
  else renderDebtOverview();
}

export async function resetOverviewSimulation(debtId) {
  if (mainState.data?.debtOverviewOverrides) delete mainState.data.debtOverviewOverrides[debtId];
  if (mainState.saveStateFn) await mainState.saveStateFn();
  else renderDebtOverview();
}

export async function selectAllDebtOverview() {
  mainState.data.debtOverviewSelectedIds = overviewDebts().map((debt) => debt.id);
  if (mainState.saveStateFn) await mainState.saveStateFn();
  else renderDebtOverview();
}
