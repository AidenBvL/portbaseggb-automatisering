'use strict';
/* Tests voor js/keuringsplicht.js: is een GGB nodig? (TARIC + samenstelling uit de documenten) */
const assert = require('assert');
const ENGINE = require('../js/engine.js');
const RENDER = require('../js/render.js');
const AI = require('../js/ggb-ai.js');
const KP = require('../js/keuringsplicht.js');

const R = RENDER.create({ ENGINE, TARIC: require('../data/taric-controls.json') });
const taric = R.taricMeasuresFor;
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ok  ' + name); }
const item = (gn, land, x = {}) => KP.beoordeelItem(Object.assign({ gn, land }, x), taric);

test('panko (GN 1905 90 30) uit China zonder dierlijke bestanddelen: niet keuringsplichtig (TARIC Y930)', () => {
  const r = item('19059030', 'CN', { dierlijk: 'nee' });
  assert.strictEqual(r.status, 'niet');
  assert.ok(/Y930/.test(r.redenen.join(' ')), r.redenen.join(' '));
});

test('zelfde GN-code: samenstelling onbekend -> controleren; met ei/boter (samengesteld) -> CHED-P', () => {
  assert.strictEqual(item('19059030', 'CN').status, 'controleren');
  const s = item('19059030', 'CN', { dierlijk: 'samengesteld' });
  assert.deepStrictEqual([s.status, s.type], ['keuringsplichtig', 'PRD']);
  assert.strictEqual(item('19059030', 'CN', { dierlijk: 'samengesteld', houdbaar: 'ja' }).status, 'controleren', 'houdbaar: mogelijk vrijgesteld (2021/630 art. 3)');
});

test('dierlijke producten: altijd CHED-P, ook als de AI anders zegt', () => {
  for (const [gn, land] of [['03061792', 'IN'], ['03074399', 'VN'], ['16023219', 'TH']]) {
    const r = item(gn, land, { ai: 'nee', dierlijk: 'nee' });
    assert.deepStrictEqual([r.status, r.type], ['keuringsplichtig', 'PRD'], gn);
  }
});

test('2019/1793: pinda\'s uit China CHED-D; zwarte peper uit India alleen als het onder de bijlage valt (Y937)', () => {
  assert.deepStrictEqual([item('12024200', 'CN').status, item('12024200', 'CN').type], ['keuringsplichtig', 'LNV']);
  assert.strictEqual(item('09042110', 'IN').status, 'controleren');
  assert.strictEqual(item('09042110', 'IN', { ai: 'nee' }).status, 'niet');
  assert.strictEqual(item('09042110', 'IN', { ai: 'ja' }).type, 'LNV');
});

test('geen maatregel in TARIC: niet keuringsplichtig; AI twijfelt -> controleren', () => {
  assert.strictEqual(item('22029919', 'CN').status, 'niet');
  assert.strictEqual(item('22029919', 'CN', { ai: 'ja' }).status, 'controleren');
});

test('onvolledige gegevens: onbekend (geen blokkade)', () => {
  assert.strictEqual(item('1905', 'CN').status, 'onbekend');
  assert.strictEqual(item('19059030', '').status, 'onbekend');
  assert.strictEqual(KP.beoordeelItem({ gn: '19059030', land: 'CN' }, null).status, 'onbekend');
});

test('hele zending: niets keuringsplichtig -> geen GGB; gemengd -> GGB zonder de niet-keuringsplichtige items', () => {
  const v = (waarde) => ({ waarde, bron: '', zekerheid: 'hoog' });
  const panko = AI.normaliseer({ landOorsprong: v('CN'), declaratieType: v('LNV'),
    goederen: [{ gnCode: '19059030', omschrijving: 'PANKO', ingredienten: 'wheat flour, yeast, glucose, salt', dierlijkeOorsprong: 'nee', keuringsplicht: 'nee', keuringsplichtReden: 'Geen dierlijke bestanddelen' }] });
  assert.strictEqual(panko.goederen[0].dierlijkeOorsprong, 'nee');
  const kp = KP.beoordeel(panko, taric);
  assert.strictEqual(kp.status, 'niet');
  assert.ok(/Niet keuringsplichtig: geen GGB nodig/.test(kp.tekst));
  const gemengd = KP.beoordeel({ landOorsprong: v('CN'), goederen: [{ gnCode: '12024200' }, { gnCode: '19059030', dierlijkeOorsprong: 'nee' }] }, taric);
  assert.deepStrictEqual([gemengd.status, gemengd.type, gemengd.items.map((x) => x.status)], ['keuringsplichtig', 'LNV', ['keuringsplichtig', 'niet']]);
  assert.ok(/1 goederenitem is niet keuringsplichtig/.test(gemengd.tekst));
});

test('prompt: eerst keuringsplicht bepalen, panko als voorbeeld, velden in het schema', () => {
  assert.ok(/Bepaal EERST of de zending keuringsplichtig is/.test(AI.SYSTEM));
  assert.ok(/panko/.test(AI.SYSTEM) && /284\/2011/.test(AI.SYSTEM));
  const req = AI.SCHEMA.properties.goederen.items.required;
  for (const k of ['ingredienten', 'dierlijkeOorsprong', 'houdbaar', 'keuringsplicht', 'keuringsplichtReden']) assert.ok(req.includes(k), k);
  // Niet-keuringsplichtige goederen tellen niet mee in de documentcheck van het voorstel
  const r = AI.normaliseer({ landOorsprong: { waarde: 'CN' }, goederen: [{ gnCode: '12024200' }, { gnCode: '19059030' }] });
  r.goederen[1].opnemen = false;
  assert.deepStrictEqual(AI.naarDeclaratie(r).goederen.map((g) => g.gn), ['12024200']);
});

console.log('\n' + passed + ' keuringsplicht-tests geslaagd');
