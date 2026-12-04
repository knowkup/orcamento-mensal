import { inferFirstChargeMonthFromPurchaseDate } from "./domain/installments.js";

function _nextMonths(count) {
  const now = new Date();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() + index + 1, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

export function createDefaultData() {
  const months = _nextMonths(12);

  return {
    schemaVersion: 3,
    initialBalance: 0,
    accountBalance: 0,
    debtCommitmentLimit: null,
    quickAccess: [],
    uber: {
      schemaVersion: 1,
      config: {
        vehicleType: "combustion",
        workDays: [],
        workHolidays: false,
        daysOff: [],
        extraWorkDays: [],
        autoDaysOff: [],
        goals: [],
        withdrawal: 0,
        comfort: 0
      },
      entries: [],
      closings: {},
      activeMonth: null
    },
    paymentMethods: ["PIX", "Débito em conta", "Cartão de crédito", "Boleto"],
    creditors: [],
    creditCards: [],
    incomeLines: [],
    vacations: [],
    recurringIncomes: [],
    projectionLines: [],
    installments: [],
    cardGeneralPurchases: {},
    fixedCosts: [],
    plannedPurchases: [],
    paidOccurrences: [],
    receivedOccurrences: [],
    unreceivedIncomeOccurrences: [],
    paidAmounts: {},
    paidDates: {},
    expensePayments: {},
    receivedAmounts: {},
    receivedPayments: {},
    appliedCashMovements: {},
    systemStartMonth: "",
    closedMonths: [],
    closedMonthSnapshots: {},
    fixedCostAmountOverrides: {},
    fixedCostAdditions: {},
    debtOverviewSelectedIds: null,
    debtOverviewOverrides: {},
    debtOverviewExcludedIds: [],
    debtOverviewConsolidations: [],
    debtOverviewExcludedIds: [],
    debtOverviewConsolidations: [],
    car: {
      name: "Carro",
      creditorId: "",
      financed: 0,
      purchase: 0,
      monthly: 0,
      totalInstallments: 0,
      payments: []
    },
    fgts: {
      balance: 0,
      blocked: 0,
      available: 0,
      contracts: []
    },
    taxes: {
      inss: [
        { upTo: 1621.00, rate: 7.5 },
        { upTo: 2902.84, rate: 9 },
        { upTo: 4354.27, rate: 12 },
        { upTo: 8475.55, rate: 14 }
      ],
      irrf: {
        exemptionLimit: 5000,
        partialLimit: 7350,
        brackets: [
          { upTo: 2428.80, rate: 0, deduction: 0 },
          { upTo: 2826.65, rate: 7.5, deduction: 182.16 },
          { upTo: 3751.05, rate: 15, deduction: 394.16 },
          { upTo: 4664.68, rate: 22.5, deduction: 675.49 },
          { upTo: null, rate: 27.5, deduction: 908.73 }
        ]
      }
    }
  };
}

export function getCreditorNameFromList(id, creditors) {
  return creditors.find((creditor) => creditor.id === id)?.name || id || "Credor";
}

export function buildCardsFromInstallments(installments, creditors, creditorByName) {
  const cards = new Map();
  installments.forEach((item) => {
    const creditorId = item.creditorId || creditorByName.get(item.origin) || item.origin || "";
    if (!creditorId) return;
    const owner = item.owner || "Felipe";
    const paymentMethod = item.paymentMethod || "Cartão de crédito";
    const key = `${creditorId}|${owner}|${paymentMethod}`;
    if (cards.has(key)) return;
    cards.set(key, {
      id: `card-${key.replaceAll("|", "-").replaceAll(/\s+/g, "-")}`,
      name: `${getCreditorNameFromList(creditorId, creditors)} ${owner}`.trim(),
      creditorId,
      owner,
      paymentMethod,
      dueDay: 1
    });
  });
  return [...cards.values()];
}

export function normalizedIncomeChanges(income) {
  const changes = income.changes?.length
    ? income.changes
    : [{ month: income.startMonth || _nextMonths(1)[0], amount: Number(income.amount || 0) }];
  return changes
    .map((change) => {
      const month = String(change.month || change.effectiveDate || "").slice(0, 7);
      const day = String(income.receiveDay || 1).padStart(2, "0");
      const effectiveDate = /^\d{4}-\d{2}-\d{2}$/.test(String(change.effectiveDate || ""))
        ? String(change.effectiveDate)
        : month ? `${month}-${day}` : "";
      return { month, effectiveDate, amount: Number(change.amount || 0) };
    })
    .filter((change) => change.effectiveDate)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
}

export function incomeAmountAtDate(income, referenceDate) {
  return [...normalizedIncomeChanges(income)]
    .reverse()
    .find((change) => change.effectiveDate <= referenceDate)?.amount || 0;
}

export function migrateCashMovements(data) {
  const movements = {};
  const receivedKeys = new Set([
    ...(data.receivedOccurrences || []),
    ...Object.keys(data.receivedAmounts || {}),
    ...Object.keys(data.receivedPayments || {})
  ]);
  receivedKeys.forEach((key) => {
    const payments = data.receivedPayments?.[key];
    const amount = Array.isArray(payments)
      ? payments.reduce((total, payment) => total + Number(payment?.amount || 0), 0)
      : Number(data.receivedAmounts?.[key] || 0);
    if (amount) movements[key] = amount;
  });
  const paidKeys = new Set([
    ...(data.paidOccurrences || []),
    ...Object.keys(data.paidAmounts || {}),
    ...Object.keys(data.expensePayments || {})
  ]);
  paidKeys.forEach((key) => {
    if (key.startsWith("child-car|")) return;
    const payments = data.expensePayments?.[key];
    const amount = Array.isArray(payments)
      ? payments.reduce((total, payment) => total + Number(payment?.amount || 0), 0)
      : Number(data.paidAmounts?.[key] || 0);
    if (amount) movements[key] = -amount;
  });
  const delta = Object.values(movements).reduce((total, value) => total + Number(value || 0), 0);
  data.accountBalance = Number(data.accountBalance || data.initialBalance || 0) + delta;
  data.appliedCashMovements = movements;
}

export function normalizeData(data) {
  const defaults = createDefaultData();
  if (!data || Number(data.schemaVersion || 0) < 3) return defaults;
  const creditors = (data.creditors || defaults.creditors).map((creditor) => ({
    ...creditor,
    paymentForms: creditor.paymentForms || [creditor.type].filter(Boolean)
  }));
  const creditorByName = new Map(creditors.map((creditor) => [creditor.name, creditor.id]));
  const rawInstallments = data.installments || [];
  const creditCards = (data.creditCards?.length ? data.creditCards : buildCardsFromInstallments(rawInstallments, creditors, creditorByName))
    .map((card) => ({
      ...card,
      name: card.name || getCreditorNameFromList(card.creditorId, creditors),
      creditorId: card.creditorId || creditorByName.get(card.creditor) || card.creditor || "",
      owner: card.owner || "Felipe",
      dueDay: Number(card.dueDay || 1)
    }));
  const cardByLegacyKey = new Map(creditCards.map((card) => [`${card.creditorId}|${card.owner || "Felipe"}|${card.paymentMethod || "Cartão de crédito"}`, card.id]));
  const normalized = {
    ...defaults,
    ...data,
    quickAccess: Array.isArray(data.quickAccess)
      ? [...new Set(data.quickAccess.filter((item) => typeof item === "string" && item))]
      : defaults.quickAccess,
    uber: {
      ...defaults.uber,
      ...(data.uber || {}),
      config: { ...defaults.uber.config, ...(data.uber?.config || {}) },
      entries: Array.isArray(data.uber?.entries) ? data.uber.entries : [],
      closings: data.uber?.closings && typeof data.uber.closings === "object" ? data.uber.closings : {},
      activeMonth: /^\d{4}-\d{2}$/.test(data.uber?.activeMonth || "") ? data.uber.activeMonth : null
    },
    creditors,
    creditCards,
    paymentMethods: data.paymentMethods?.length ? data.paymentMethods : defaults.paymentMethods,
    incomeLines: data.incomeLines || defaults.incomeLines,
    vacations: data.vacations || defaults.vacations,
    recurringIncomes: (data.recurringIncomes || defaults.recurringIncomes).map((income) => {
      const isClt = income.isClt || false;
      return {
        ...income,
        owner: income.owner || "Felipe",
        logoUrl: income.logoUrl || "",
        receiveDay: Number(income.receiveDay || 1),
        changes: normalizedIncomeChanges(income),
        isClt,
        clt: isClt ? { consignado: Number(income.clt?.consignado || 0), alimentacao: Number(income.clt?.alimentacao ?? 1) } : null
      };
    }),
    projectionLines: (data.projectionLines || defaults.projectionLines).map((line) => ({
      ...line,
      match: creditorByName.get(line.match) || line.match,
      creditorId: line.creditorId || creditorByName.get(line.origin) || null
    })),
    installments: rawInstallments.map((item) => {
      const creditorId = item.creditorId || creditorByName.get(item.origin) || item.origin;
      const owner = item.owner || "Felipe";
      const paymentMethod = item.paymentMethod || "Cartão de crédito";
      const firstChargeMonth = item.firstChargeMonth
        || String(item.firstDueDate || "").slice(0, 7)
        || inferFirstChargeMonthFromPurchaseDate(item.purchaseDate);
      return { ...item, item: item.item || item.name || item.description || "Parcelamento", creditorId, owner, paymentMethod, cardId: item.cardId || cardByLegacyKey.get(`${creditorId}|${owner}|${paymentMethod}`) || "", firstChargeMonth };
    }),
    cardGeneralPurchases: data.cardGeneralPurchases || {},
    fixedCosts: (data.fixedCosts || []).map((item) => {
      const card = creditCards.find((entry) => entry.id === item.cardId);
      return { ...item, cardId: item.cardId || "", creditorId: card?.creditorId || item.creditorId || creditorByName.get(item.payment) || item.payment, owner: card?.owner || item.owner || "Felipe", paymentMethod: item.paymentMethod || item.payment || "Cartão de crédito" };
    }),
    plannedPurchases: (data.plannedPurchases || []).map((item) => ({ ...item, creditorId: item.creditorId || creditorByName.get(item.origin) || item.origin, date: item.date || (item.month ? `${item.month}-01` : ""), installments: item.installments || 1 })),
    paidOccurrences: data.paidOccurrences || [],
    receivedOccurrences: data.receivedOccurrences || [],
    unreceivedIncomeOccurrences: data.unreceivedIncomeOccurrences || [],
    paidAmounts: data.paidAmounts || {},
    paidDates: data.paidDates || {},
    expensePayments: data.expensePayments || {},
    receivedAmounts: data.receivedAmounts || {},
    receivedPayments: data.receivedPayments || {},
    appliedCashMovements: data.appliedCashMovements || {},
    systemStartMonth: /^\d{4}-\d{2}$/.test(String(data.systemStartMonth || "")) ? data.systemStartMonth : defaults.systemStartMonth,
    closedMonths: data.closedMonths || [],
    closedMonthSnapshots: data.closedMonthSnapshots || {},
    fixedCostAmountOverrides: data.fixedCostAmountOverrides || {},
    fixedCostAdditions: data.fixedCostAdditions && typeof data.fixedCostAdditions === "object" && !Array.isArray(data.fixedCostAdditions)
      ? data.fixedCostAdditions
      : defaults.fixedCostAdditions,
    debtOverviewSelectedIds: Array.isArray(data.debtOverviewSelectedIds)
      ? data.debtOverviewSelectedIds.filter((id) => typeof id === "string" && id)
      : defaults.debtOverviewSelectedIds,
    debtOverviewOverrides: data.debtOverviewOverrides && typeof data.debtOverviewOverrides === "object" && !Array.isArray(data.debtOverviewOverrides)
      ? data.debtOverviewOverrides
      : defaults.debtOverviewOverrides,
    debtOverviewExcludedIds: Array.isArray(data.debtOverviewExcludedIds)
      ? data.debtOverviewExcludedIds.filter((id) => typeof id === "string" && id)
      : defaults.debtOverviewExcludedIds,
    debtOverviewConsolidations: Array.isArray(data.debtOverviewConsolidations)
      ? data.debtOverviewConsolidations.filter((item) => item && typeof item === "object" && Array.isArray(item.debtIds))
      : defaults.debtOverviewConsolidations,
    debtOverviewExcludedIds: Array.isArray(data.debtOverviewExcludedIds)
      ? data.debtOverviewExcludedIds.filter((id) => typeof id === "string" && id)
      : defaults.debtOverviewExcludedIds,
    debtOverviewConsolidations: Array.isArray(data.debtOverviewConsolidations)
      ? data.debtOverviewConsolidations.filter((item) => item && typeof item === "object" && Array.isArray(item.debtIds))
      : defaults.debtOverviewConsolidations,
    car: { ...defaults.car, ...(data.car || {}) },
    fgts: { ...defaults.fgts, ...(data.fgts || {}), contracts: ((data.fgts?.contracts) || defaults.fgts.contracts).map((item) => ({ ...item, creditorId: item.creditorId || creditorByName.get(item.contract) || creditors[0]?.id })) },
    taxes: {
      inss: data.taxes?.inss?.length ? data.taxes.inss : defaults.taxes.inss,
      irrf: {
        exemptionLimit: Number(data.taxes?.irrf?.exemptionLimit ?? defaults.taxes.irrf.exemptionLimit),
        partialLimit: Number(data.taxes?.irrf?.partialLimit ?? defaults.taxes.irrf.partialLimit),
        brackets: data.taxes?.irrf?.brackets?.length ? data.taxes.irrf.brackets : defaults.taxes.irrf.brackets
      }
    }
  };
  if (!normalized.fgts.contracts.length) {
    normalized.fgts.balance = 0;
    normalized.fgts.blocked = 0;
    normalized.fgts.available = 0;
  }
  normalized.car.payments = (normalized.car.payments || []).map((payment) => ({
    ...payment,
    dueDate: payment.dueDate || (payment.month ? `${payment.month}-01` : "")
  }));
  normalized.car.firstDueDate = normalized.car.firstDueDate || normalized.car.payments[0]?.dueDate || "";
  if (!data.appliedCashMovements) migrateCashMovements(normalized);
  return normalized;
}
