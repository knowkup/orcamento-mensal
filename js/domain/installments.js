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

export function installmentChargeMonth(firstChargeMonth, monthOffset = 0) {
  const [year, month] = String(firstChargeMonth || '').slice(0, 7).split('-').map(Number);
  if (!year || !month) return '';

  const target = new Date(year, month - 1 + Number(monthOffset || 0), 1);
  const targetYear = target.getFullYear();
  const targetMonth = target.getMonth() + 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
}

export function inferFirstChargeMonthFromPurchaseDate(purchaseDate) {
  const [year, month, day] = String(purchaseDate || '').slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return '';

  // Mantem a mesma regra historica: a primeira parcela parte do mês seguinte
  // à compra, inclusive o ajuste automático de datas como o dia 31.
  const firstCharge = new Date(year, month, day);
  return `${firstCharge.getFullYear()}-${String(firstCharge.getMonth() + 1).padStart(2, '0')}`;
}

export function formatChargeMonth(month) {
  const [year, monthNumber] = String(month || '').slice(0, 7).split('-').map(Number);
  if (!year || !monthNumber || monthNumber > 12) return '';
  return `${String(monthNumber).padStart(2, '0')}/${year}`;
}

export function parseChargeMonth(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const match = text.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
  return match ? `${match[2]}-${match[1]}` : null;
}
