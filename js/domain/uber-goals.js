const cents = (value) => Math.round(Number(value || 0) * 100);

// Abastecimentos não têm uma categoria digitada. Os demais custos usam a
// descrição do lançamento, sem distinguir acentos, maiúsculas ou espaços.
export function costKey(name) {
  const text = String(name || "").trim().toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  return /\b(gas|gasolina|combustiveis|combustivel|recargas?|abastecimentos?|etanol|diesel|gnv)\b/.test(text)
    ? "combustivel" : text;
}

export function operationGoals(base, goals, entries, fuelLabel) {
  const categories = new Map();
  function category(name) {
    const key = costKey(name);
    if (!categories.has(key)) categories.set(key, { name, planned: 0, actual: 0 });
    return categories.get(key);
  }

  // Uma despesa só entra uma vez, mesmo se houver dois nomes para combustível.
  for (const goal of goals) category(goal.name).planned += cents(goal.amount);
  for (const entry of entries) {
    if (entry.type === "fuel") category(fuelLabel).actual += cents(entry.amount);
    if (entry.type === "expense") category(entry.description || "Outros").actual += cents(entry.amount);
  }

  let excess = 0;
  const rows = Array.from(categories.values(), ({ name, planned, actual }) => {
    const balance = planned - actual;
    excess += Math.max(0, -balance);
    return { name, planned: planned / 100, actual: actual / 100, balance: balance / 100 };
  });
  const adjusted = (amount) => (cents(amount) + excess) / 100;
  return {
    rows,
    excess: excess / 100,
    survival: adjusted(base.survival),
    stable: adjusted(base.stable),
    comfort: adjusted(base.comfort)
  };
}
