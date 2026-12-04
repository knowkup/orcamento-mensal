export function isInstallmentComplete(item = {}) {
  const total = Number(item.totalInstallments || 0);
  return total > 0 && Number(item.paidInstallments || 0) >= total;
}

export function removeCompletedInstallments(items = []) {
  return items.filter((item) => !isInstallmentComplete(item));
}

export function sortInstallmentsByCreditorAndPurchaseDate(items = [], getCreditorName) {
  return [...items].sort((a, b) => {
    const creditorOrder = String(getCreditorName(a) || '').localeCompare(
      String(getCreditorName(b) || ''),
      'pt-BR',
      { sensitivity: 'base' }
    );
    if (creditorOrder) return creditorOrder;

    const dateOrder = String(a.purchaseDate || '9999-12-31').localeCompare(String(b.purchaseDate || '9999-12-31'));
    if (dateOrder) return dateOrder;

    return String(a.item || '').localeCompare(String(b.item || ''), 'pt-BR', { sensitivity: 'base' });
  });
}

export function invoiceDueDateForMonth(month, dueDay) {
  const [year, monthNumber] = String(month || '').split('-').map(Number);
  if (!year || !monthNumber) return '';

  const lastDay = new Date(year, monthNumber, 0).getDate();
  const safeDay = Math.min(Math.max(1, Number(dueDay || 1)), lastDay);
  return `${year}-${String(monthNumber).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

export function installmentDueDateFromFirstCharge(firstDueDate, monthOffset = 0) {
  const [year, month, day] = String(firstDueDate || '').slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return '';

  const target = new Date(year, month - 1 + Number(monthOffset || 0), 1);
  const targetYear = target.getFullYear();
  const targetMonth = target.getMonth() + 1;
  const lastDay = new Date(targetYear, targetMonth, 0).getDate();
  const safeDay = Math.min(day, lastDay);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}
