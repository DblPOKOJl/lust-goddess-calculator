// Тесты калькулятора прокачки: node tests/core.test.mjs
// Ядро (script#core) тестируется как чистые функции, UI — на DOM-заглушке.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');

const coreMatch = html.match(/<script id="core">([\s\S]*?)<\/script>/);
assert.ok(coreMatch, 'в index.html должен быть <script id="core">');
const coreCode = coreMatch[1];
const uiMatch = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(uiMatch, 'в index.html должен быть UI-скрипт');
const uiCode = uiMatch[1];

const core = new Function(coreCode +
  '\nreturn { MAX_RANK, maxLevels, LEVEL_COSTS, transitionCost, applyDiscount, calculateCost, findMaxLevel, isValidPosition, isPositionGreaterOrEqual, isMaxPosition };')();
const { maxLevels, LEVEL_COSTS, applyDiscount, calculateCost, findMaxLevel, isValidPosition, isPositionGreaterOrEqual, isMaxPosition } = core;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok -', name);
}

// ---------- ядро ----------

test('таблица: 30 переходов, потолки рангов', () => {
  assert.equal(LEVEL_COSTS.length, 30);
  assert.deepEqual(maxLevels, { 0: 6, 1: 11, 2: 16, 3: 21, 4: 26, 5: 31, 6: 31, 7: 31 });
});

test('R0 ур.1 -> ур.6 без скидки: 90 карт, 7300 монет', () => {
  assert.deepEqual(calculateCost(1, 0, 6, 0, 0), { cards: 90, credits: 7300 });
});

test('полный путь R0 ур.1 -> R7 ур.31: 217810 карт, 4594400 монет', () => {
  assert.deepEqual(calculateCost(1, 0, 31, 7, 0), { cards: 217810, credits: 4594400 });
});

test('бесплатная перезагрузка на границе ранга', () => {
  assert.deepEqual(calculateCost(6, 0, 1, 1, 0), { cards: 0, credits: 0 });
  assert.deepEqual(calculateCost(26, 4, 1, 5, 0), { cards: 0, credits: 0 });
});

test('переход через ранг R1 ур.10 -> R2 ур.3', () => {
  assert.deepEqual(calculateCost(10, 1, 3, 2, 0), { cards: 165, credits: 12500 });
});

test('округление скидки пошагово', () => {
  assert.equal(applyDiscount(600, 0), 600);
  assert.equal(applyDiscount(600, 2.5), 585);
  assert.equal(applyDiscount(900, 2.5), 878);
  assert.equal(applyDiscount(600, 100), 0);
});

test('прямой и обратный расчёт согласованы при любой скидке', () => {
  for (const d of [0, 1, 2.5, 7.5, 12.5, 33.3, 50, 100]) {
    const cost = calculateCost(1, 0, 6, 0, d);
    const both = findMaxLevel(1, 0, cost.cards, cost.credits, d);
    assert.ok(isPositionGreaterOrEqual(6, 0, both.level, both.r), `d=${d}: точных ресурсов должно хватать до цели`);
    assert.ok(both.usedCards <= cost.cards && both.usedCredits <= cost.credits, `d=${d}: перерасход`);
    const creditsOnly = findMaxLevel(1, 0, null, cost.credits, d);
    assert.ok(isPositionGreaterOrEqual(6, 0, creditsOnly.level, creditsOnly.r), `d=${d}: только монеты, точная сумма`);
  }
});

test('нулевые ресурсы не двигают бойца', () => {
  const m = findMaxLevel(1, 0, 0, 0, 0);
  assert.equal(m.level, 1);
  assert.equal(m.r, 0);
});

test('R7 ур.31 — потолок, ресурсы не двигают', () => {
  const m = findMaxLevel(31, 7, 1e9, 1e9, 0);
  assert.equal(m.level, 31);
  assert.equal(m.r, 7);
  assert.ok(isMaxPosition(31, 7));
  assert.ok(!isMaxPosition(31, 6));
});

test('валидация позиций', () => {
  assert.ok(isValidPosition(1, 0));
  assert.ok(isValidPosition(6, 0));
  assert.ok(!isValidPosition(7, 0));
  assert.ok(isValidPosition(31, 7));
  assert.ok(!isValidPosition(32, 7));
  assert.ok(!isValidPosition(1, 8));
  assert.ok(!isValidPosition(0, 0));
  assert.ok(!isValidPosition(NaN, 0));
});

// эталонный расчёт независимым обходом: ровно до цели, без overshoot
function refCost(fl, fr, tl, tr, d) {
  let cards = 0, credits = 0, l = fl, r = fr;
  while (!(l === tl && r === tr)) {
    if (l === maxLevels[r]) { r++; l = 1; continue; }
    cards += LEVEL_COSTS[l - 1].cards;
    credits += Math.round(LEVEL_COSTS[l - 1].credits * (1 - d / 100));
    l++;
  }
  return { cards, credits };
}

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

test('300 случайных маршрутов совпадают с эталонным обходом', () => {
  const rnd = mulberry32(20261229);
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const discounts = [0, 1, 2.5, 7.5, 10, 33.3, 50, 100];
  for (let i = 0; i < 300; i++) {
    const fr = Math.floor(rnd() * 8);
    const fl = 1 + Math.floor(rnd() * maxLevels[fr]);
    let tr = fr + Math.floor(rnd() * (8 - fr));
    let tl = 1 + Math.floor(rnd() * maxLevels[tr]);
    if (tr === fr && tl < fl) tl = fl;
    const d = pick(discounts);
    assert.deepEqual(calculateCost(fl, fr, tl, tr, d), refCost(fl, fr, tl, tr, d),
      `маршрут ${fl} R${fr} -> ${tl} R${tr}, d=${d}`);
  }
});

test('стоимость монотонна по цели', () => {
  const a = calculateCost(1, 0, 16, 2, 7.5);
  const b = calculateCost(1, 0, 21, 3, 7.5);
  assert.ok(b.cards >= a.cards && b.credits >= a.credits);
});

// ---------- UI на DOM-заглушке ----------

function makeApp() {
  const els = {};
  const mkEl = () => ({
    value: '', innerHTML: '', className: '', style: {},
    classList: { add() {}, remove() {} },
    addEventListener() {}, appendChild() {}
  });
  const document = {
    getElementById(id) { return els[id] || (els[id] = mkEl()); },
    createElement() { return { value: '', textContent: '' }; }
  };
  const defaults = { fromR: '0', fromLevel: '1', toR: '', toLevel: '', cards: '', credits: '', clanDiscount: '0' };
  for (const [id, v] of Object.entries(defaults)) document.getElementById(id).value = v;
  const api = new Function('document', coreCode + '\n' + uiCode + '\nreturn { calculate, clearForm };')(document);
  return { api, els };
}

function run(values) {
  const { api, els } = makeApp();
  for (const [id, v] of Object.entries(values)) els[id].value = String(v);
  api.calculate();
  return { html: els.resultText.innerHTML, cls: els.resultPanel.className, els, api };
}

const fmt = n => n.toLocaleString();

test('UI: цель без ресурсов, дробная скидка — пошаговая сумма', () => {
  const r = run({ toR: '0', toLevel: '6', clanDiscount: '2.5' });
  assert.match(r.cls, /success/);
  assert.ok(r.html.includes(fmt(90)) && r.html.includes(fmt(7119)), r.html);
});

test('UI: регрессия старой скидки — 7118 монет при цене 7119 показывает нехватку', () => {
  const r = run({ toR: '0', toLevel: '6', cards: '90', credits: '7118', clanDiscount: '2.5' });
  assert.match(r.cls, /success/);
  assert.ok(r.html.includes('Не хватает до цели'), r.html);
  assert.ok(r.html.includes('Максимум'), r.html);
});

test('UI: ровно названная сумма — ресурсов достаточно', () => {
  const r = run({ toR: '0', toLevel: '6', cards: '90', credits: '7119', clanDiscount: '2.5' });
  assert.ok(r.html.includes('Ресурсов достаточно'), r.html);
  assert.ok(r.html.includes('Останется'), r.html);
});

test('UI: цель + только карты (раньше падало в unknown)', () => {
  const r = run({ toR: '0', toLevel: '6', cards: '90' });
  assert.ok(r.html.includes('Ресурсов достаточно'), r.html);
});

test('UI: цель + только монеты (раньше падало в unknown)', () => {
  const r = run({ toR: '0', toLevel: '6', credits: '7300' });
  assert.ok(r.html.includes('Ресурсов достаточно'), r.html);
});

test('UI: частично заполненная цель — явная ошибка', () => {
  const r = run({ toR: '3', cards: '100' });
  assert.match(r.cls, /error/);
  assert.ok(r.html.includes('Выбери уровень цели'), r.html);
});

test('UI: R7 ур.31 с ресурсами — уже максимум, не ошибка', () => {
  const r = run({ fromR: '7', fromLevel: '31', cards: '1000' });
  assert.match(r.cls, /success/);
  assert.ok(r.html.includes('уже на максимуме'), r.html);
});

test('UI: цель совпадает с текущей позицией', () => {
  const r = run({ fromR: '2', fromLevel: '5', toR: '2', toLevel: '5' });
  assert.ok(r.html.includes('уже на цели'), r.html);
});

test('UI: дробные карты отклоняются', () => {
  const r = run({ cards: '12.7' });
  assert.match(r.cls, /error/);
  assert.ok(r.html.includes('целые числа'), r.html);
});

test('UI: 1e3 читается как 1000', () => {
  const r = run({ cards: '1e3' });
  assert.match(r.cls, /success/);
  assert.ok(r.html.includes(fmt(1000)), r.html);
});

test('UI: скидка вне 0-100 отклоняется', () => {
  const r = run({ credits: '1000', clanDiscount: '150' });
  assert.match(r.cls, /error/);
  assert.ok(r.html.includes('от 0 до 100'), r.html);
});

test('UI: ничего не заполнено', () => {
  const r = run({});
  assert.match(r.cls, /error/);
  assert.ok(r.html.includes('экстрасенс'), r.html);
});

test('UI: цель ниже старта', () => {
  const r = run({ fromR: '3', fromLevel: '10', toR: '2', toLevel: '5' });
  assert.match(r.cls, /error/);
  assert.ok(r.html.includes('понизить'), r.html);
});

test('UI: обратный расчёт только по монетам, скидка 0% — без приписки о скидке', () => {
  const r = run({ credits: '7300' });
  assert.match(r.cls, /success/);
  assert.ok(!r.html.includes('со скидкой'), r.html);
});

test('UI: очистка возвращает стартовое состояние', () => {
  const r = run({ toR: '0', toLevel: '6' });
  r.api.clearForm();
  assert.equal(r.els.fromLevel.value, '1');
  assert.equal(r.els.btnClear.style.display, 'none');
  assert.ok(r.els.resultText.innerHTML.includes('Заполни любые'), r.els.resultText.innerHTML);
});

console.log(`\nВсе тесты пройдены: ${passed}`);
