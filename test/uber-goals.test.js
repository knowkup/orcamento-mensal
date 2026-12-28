import test from "node:test";
import assert from "node:assert/strict";
import { operationGoals } from "../js/domain/uber-goals.js";

const base = Object.freeze({ survival: 1600, stable: 4000, comfort: 4500 });
const goals = [{ name: "Gasolina", amount: 1100 }, { name: "Manutenção", amount: 500 }];
const fuel = (amount) => ({ type: "fuel", amount });
const expense = (description, amount) => ({ type: "expense", description, amount });
const calculate = (entries) => operationGoals(base, goals, entries, "Abastecimento");

test("excesso de combustível reajusta as três metas sem consumir a reserva de manutenção", () => {
  const result = calculate([fuel(850), fuel(500), { type: "gain", amount: 3000 }, { type: "km", amount: 100 }]);
  assert.deepEqual(result.rows[0], { name: "Gasolina", planned: 1100, actual: 1350, balance: -250 });
  assert.equal(result.rows[1].balance, 500);
  assert.equal(result.excess, 250);
  assert.equal(result.survival, 1850);
  assert.equal(result.stable, 4250);
  assert.equal(result.comfort, 4750);
  assert.equal(result.stable - result.survival, base.stable - base.survival);
});

test("soma só os excedentes em centavos e reverte ao remover lançamentos", () => {
  const entries = [fuel(1100), fuel(0.1), expense(" manutencao ", 500.23)];
  assert.equal(calculate(entries).excess, 0.33);
  assert.equal(calculate(entries).excess, 0.33);
  assert.equal(calculate(entries.slice(0, 1)).excess, 0);
  assert.equal(calculate([]).comfort, 4500);
});

test("recarga e combustível compartilham os lançamentos sem duplicá-los", () => {
  const items = [{ name: "Combustível", amount: 1000 }, { name: "Recarga", amount: 600 }];
  const result = operationGoals(base, items, [fuel(1650)], "Recarga");
  assert.equal(result.rows.length, 1);
  assert.equal(result.excess, 50);
});

test("custos sem previsão ficam visíveis e gastos gerais não são combustível", () => {
  const result = calculate([expense("Pedágio", 20), expense("Gastos gerais", 5), fuel(400)]);
  assert.equal(result.rows[0].actual, 400);
  assert.equal(result.rows[1].balance, 500);
  assert.equal(result.rows[2].balance, -20);
  assert.equal(result.excess, 25);
});
