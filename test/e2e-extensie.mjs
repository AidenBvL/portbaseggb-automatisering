/*
 * End-to-end test van de extensie in Chromium (Playwright):
 *  - laadt de uitgepakte extensie;
 *  - serveert test/fixtures/portbase-new-declaration.html op de Portbase-URL;
 *  - beantwoordt api.anthropic.com met een vast AI-antwoord (geen echte aanroep);
 *  - uploadt een HC, klikt "Uitlezen met AI" en "Invullen in Portbase";
 *  - controleert de ingevulde formuliervelden.
 *
 * Draaien: PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1 node test/e2e-extensie.mjs
 * (vereist Playwright + Chromium; niet onderdeel van de gewone tests)
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const fixture = fs.readFileSync(path.join(here, 'fixtures', 'portbase-new-declaration.html'), 'utf8');
const URL_PB = 'https://food-and-consumer-products.pcs.portbase.com/declarations/new';

const v = (waarde, zekerheid = 'hoog', bron = 'HC') => ({ waarde, bron, zekerheid });
const AI_JSON = {
  declaratieType: v('PRD'), bol: v('HLCUMA3260712342', 'hoog', 'B/L'), bestemming: v('Import', 'middel'),
  exporteur: { naam: 'GHAN MARINE PRODUCTS', adres: 'Plot 12, Port Road', plaats: 'Kakinada', land: 'IN', erkenningsnummer: '', bron: 'HC I.1', zekerheid: 'hoog' },
  importeur: { naam: 'EUROFOODLINK B.V.', adres: 'Waalhaven 10', plaats: 'Rotterdam', land: 'NL', erkenningsnummer: '', bron: 'HC I.5', zekerheid: 'hoog' },
  grenscontrolepost: v('Rotterdam (NLRTM1)', 'middel'),
  plaatsBestemming: { naam: 'KOELHUIS ONBEKEND', adres: 'Havenweg 1', plaats: 'Rotterdam', land: 'NL', erkenningsnummer: '', bron: 'HC I.7', zekerheid: 'middel' },
  landOorsprong: v('IN'), landLading: v('IN'), gecertificeerdVoor: v('Human consumption'), transportconditie: v('Frozen'),
  vervoermiddel: v('Vessel'), vervoermiddelNaam: v('MSC ANNA'), vervoermiddelNationaliteit: v('PA'),
  aankomstDatum: v('26-09-2026', 'laag', 'Extra info'), aankomstTijd: v('07:00', 'laag'),
  containers: [{ containernummer: 'HLBU9066045', zegelnummer: 'EIA123', bron: 'HC' }],
  documenten: [
    { type: 'HC', identificatie: 'EIA/VSP/2026-27/02937', imsocReferentie: 'IMPORT.EU.IN.2026.0012345', certificaatReferentie: 'EIA/VSP/2026-27/02937', datumAfgifte: '07-08-2026', landAfgifte: 'IN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'hc.pdf', zekerheid: 'hoog' },
    { type: 'LAB', identificatie: 'EIA/VZ/26-27/0003572', datumAfgifte: '07-08-2026', landAfgifte: 'IN', inrichtingOorsprong: '', verwijstNaar: 'EIA/VSP/2026-27/02937', bestand: 'hc.pdf', zekerheid: 'hoog' },
    { type: 'COMM', identificatie: 'INV-2026-0815', datumAfgifte: '05-08-2026', landAfgifte: 'IN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'hc.pdf', zekerheid: 'hoog' },
    { type: 'COMM', identificatie: 'HLCUMA3260712342', datumAfgifte: '12-08-2026', landAfgifte: 'IN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'hc.pdf', zekerheid: 'hoog' }
  ],
  goederen: [
    { gnCode: '03061792', gnCodeHc: '030617', omschrijving: 'Frozen shrimps (Penaeus vannamei)', brutoGewicht: '21516', nettoGewicht: '13447.5', aantalColli: '1600', verpakkingstype: 'Carton', batchnummer: 'L123', aanvullendeEenheden: '', erkenningsnummer: '1234', containernummer: 'HLBU9066045', animoCode: '206107', wetenschappelijkeNaam: 'Penaeus vannamei', aardProduct: 'Farmed, frozen', bron: 'HC', zekerheid: 'hoog' },
    { gnCode: '03061791', omschrijving: 'Frozen shrimps (Penaeus monodon)', brutoGewicht: '500', nettoGewicht: '400', aantalColli: '40', verpakkingstype: 'Drum', batchnummer: 'L124', aanvullendeEenheden: '', erkenningsnummer: '1234', containernummer: 'HLBU9066045', animoCode: '102108', wetenschappelijkeNaam: 'Penaeus monodon', aardProduct: 'Wild caught, frozen', bron: 'HC', zekerheid: 'hoog' }
  ],
  waarschuwingen: ['Aankomstdatum niet in de documenten; overgenomen uit extra info.']
};

function sseBody(json) {
  const tekst = JSON.stringify(json);
  const ev = [
    { type: 'message_start', message: { id: 'msg_e2e', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5000, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: tekst } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 900 } },
    { type: 'message_stop' }
  ];
  return ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

const profiel = fs.mkdtempSync(path.join(os.tmpdir(), 'ggb-e2e-'));
const context = await chromium.launchPersistentContext(profiel, {
  headless: true,
  channel: 'chromium',
  args: [`--disable-extensions-except=${repo}`, `--load-extension=${repo}`],
});

let apiVerzoek = null;
await context.route('https://api.anthropic.com/**', async (route) => {
  apiVerzoek = JSON.parse(route.request().postData());
  await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: sseBody(AI_JSON) });
});
await context.route('https://food-and-consumer-products.pcs.portbase.com/**', async (route) => {
  const url = new URL(route.request().url());
  // Nagebootste Portbase-API (zoekvensters): antwoord na ?ms= milliseconden
  if (url.pathname.startsWith('/api/')) {
    await new Promise((r) => setTimeout(r, Number(url.searchParams.get('ms')) || 0));
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }).catch(() => {});
  }
  return route.fulfill({ status: 200, contentType: 'text/html', body: fixture });
});

try {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  await sw.evaluate(() => new Promise((r) => chrome.storage.local.set({ 'ggb.ai': { apiKey: 'sk-test', model: 'claude-opus-5-5', effort: 'high' } }, r)));

  const page = await context.newPage();
  const fouten = [];
  page.on('pageerror', (e) => fouten.push(e.message));
  await page.goto(URL_PB);
  await page.locator('#ggb-documentcheck-host').waitFor({ state: 'attached' });

  await page.locator('#tab-ai').click();
  await page.locator('#file').setInputFiles({ name: 'hc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%test\n') });
  await page.locator('#ai-run').click();
  await page.locator('#ai-fill').waitFor({ timeout: 30000 });

  assert.ok(apiVerzoek, 'API-verzoek verstuurd');
  assert.strictEqual(apiVerzoek.model, 'claude-opus-5-5');
  assert.strictEqual(apiVerzoek.messages[0].content[0].type, 'document');
  assert.strictEqual(apiVerzoek.messages[0].content[0].title, 'hc.pdf');

  // Alleen HC en labrapport in de GGB (regels garnalen India); factuur en B/L alleen bron
  const samenvatting = await page.locator('#doc-samenvatting').innerText();
  assert.ok(/In de GGB: Gezondheidscertificaat, Gecertificeerd laboratoriumrapport \(2 van 4\)/.test(samenvatting), samenvatting);
  assert.ok(await page.locator('input[data-opnemen="0"]').isChecked());
  assert.ok(!(await page.locator('input[data-opnemen="2"]').isChecked()));
  assert.strictEqual(await page.locator('select[data-doctype="1"]').inputValue(), 'Certified lab report (162)');
  const check = await page.locator('#ai-check').innerText();
  assert.ok(/Gezondheidscertificaat/i.test(check), 'documentcheck toont HC');
  // HC: IMSOC-referentie als nummer; het labrapport verwijst naar de certificate reference en dat telt ook
  assert.strictEqual(await page.locator('input[data-pad="documenten.0.identificatie"]').inputValue(), 'IMPORT.EU.IN.2026.0012345');
  assert.strictEqual(await page.locator('input[data-pad="documenten.0.certificaatReferentie"]').inputValue(), 'EIA/VSP/2026-27/02937');
  assert.ok(/Verwijst correct naar HC/.test(check), check);
  // Samenvatting, stappen en datumnotatie van Portbase onder het datumveld
  assert.ok(/IMPORT\.EU\.IN\.2026\.0012345/.test(await page.locator('#feiten').innerText()));
  assert.ok(/Controleren/.test(await page.locator('#stepper li.actief').innerText()));
  assert.strictEqual(await page.locator('input[data-pad="documenten.0.datumAfgifte"] + .datum-hint').innerText(), 'In Portbase: 08/07/2026');
  // Filter "Alleen te controleren" verbergt velden met zekerheid hoog
  await page.locator('#res-filter').click();
  assert.ok(!(await page.locator('input[data-pad="bol.waarde"]').isVisible()), 'hoog verborgen');
  assert.ok(await page.locator('input[data-pad="bestemming.waarde"]').isVisible(), 'middel zichtbaar');
  await page.locator('#res-filter').click();
  assert.strictEqual(await page.locator('#res-filter').getAttribute('aria-pressed'), 'false', 'filter weer uit');

  // Aandachtspunten: één voor één afvinken tot een schone staat
  const open = await page.locator('#triage [data-akkoord]').count();
  assert.ok(open >= 1, 'aandachtspunten open');
  assert.ok(new RegExp('0 / ' + open + ' gecontroleerd').test(await page.locator('#triage-teller').innerText()));
  await page.locator('#triage [data-akkoord]').first().click();
  await page.locator('#triage-teller', { hasText: '1 / ' + open }).waitFor();
  if (open > 1) await page.locator('#alles-akkoord').click();
  await page.locator('#triage .schoon', { hasText: 'Alles gecontroleerd' }).waitFor();
  await page.locator('#triage .tp-klaar [data-ongedaan]').first().click();
  await page.locator('#triage-teller', { hasText: (open - 1) + ' / ' + open }).waitFor();
  await page.locator('#triage [data-akkoord]').first().click();
  await page.locator('#triage .schoon').waitFor();
  // Smart Memory: nieuwe route
  assert.ok(/Nieuw profiel/i.test(await page.locator('#profiel').innerText()));
  assert.ok(/GHAN MARINE PRODUCTS → KOELHUIS ONBEKEND/.test(await page.locator('#profiel-chip').innerText()));
  // Werkruimte: klik op een bron opent het document in de viewer
  await page.locator('#layout').click();
  assert.strictEqual(await page.locator('.wrap').getAttribute('data-layout'), 'werkruimte');
  await page.locator('tr:has(input[data-pad="grenscontrolepost.waarde"]) button.badge').click();
  await page.frameLocator('#viewer').locator('body[data-bestand="hc.pdf"]').waitFor({ timeout: 10000 });
  assert.strictEqual(await page.frameLocator('#viewer').locator('body').getAttribute('data-pagina'), '1');
  await page.locator('.wrap').screenshot({ path: path.join(os.tmpdir(), 'ggb-paneel-werkruimte.png') }).catch(() => {});
  await page.locator('#layout').click();
  assert.strictEqual(await page.locator('.wrap').getAttribute('data-layout'), 'compact');
  await page.locator('.dnr input').fill('426248');

  // Correctie door de gebruiker in het voorstel
  await page.locator('input[data-pad="vervoermiddelNaam.waarde"]').fill('MSC ANNA / IMO 9000000');

  const t0 = Date.now();
  await page.locator('#ai-fill').click();
  await page.locator('#ai-verslag h3').waitFor({ timeout: 300000 });
  console.log('Invullen duurde ' + Math.round((Date.now() - t0) / 1000) + ' s');
  const verslag = await page.locator('#ai-verslag').innerText();
  // Escape sluit in Portbase de zijbalk met het formulier: de extensie mag die nooit sturen
  assert.strictEqual(await page.evaluate(() => window.__zijbalkDicht), 0, 'zijbalk met het formulier bleef open');
  assert.ok(await page.evaluate(() => window.__backdrop) >= 1, 'keuzelijst zonder passende optie gesloten via de backdrop');
  assert.ok(/Package type \(I\.32\): Drum.*handmatig.*geen passende optie/s.test(verslag) || /Package type \(I\.32\)[^\n]*Drum[\s\S]{0,80}geen passende optie/.test(verslag), verslag);
  assert.strictEqual(await page.locator('[data-test="packaging-package-type"]').nth(1).locator('.cdk-overlay-popover').count(), 0, 'lijst weer dicht');

  const waarde = (sel, n = 0) => page.locator(sel).nth(n).inputValue();
  const tekst = (sel, n = 0) => page.locator(sel).nth(n).innerText();
  const keuze = (sel, n = 0) => tekst(sel + ' .mat-mdc-select-value', n);
  assert.ok(await page.locator('input[name="goodsClassificationCode"][value="PRD"]').isChecked(), 'CHED-P gekozen');
  assert.strictEqual(await waarde('app-form-general [data-test="bill-of-lading-number"]'), 'HLCUMA3260712342');
  assert.strictEqual(await keuze('[data-test="purpose-code"]'), 'Import');
  assert.strictEqual(await waarde('#countryOfOriginUnCode'), 'IN - India');
  assert.strictEqual(await waarde('app-form-general #countryOfLoadingUnCode'), 'IN - India');
  assert.strictEqual(await keuze('[data-test="goods-intended-use-code"]'), 'Human consumption');
  assert.strictEqual(await keuze('[data-test="transport-conditions-code"]'), 'Frozen', 'Transport conditions via toetsenbord (klik op optie wordt genegeerd)');
  assert.strictEqual(await waarde('#cargoHandler'), 'Cory Brothers B.V.', 'cargo handler altijd Cory Brothers B.V.');
  const toggle = (sel, n = 0) => page.locator(sel).nth(n).locator('button[aria-checked="true"]').innerText();
  assert.strictEqual((await toggle('[data-test="eu-standard"]')).trim(), 'Yes', 'EU standard altijd Yes');
  assert.strictEqual(await keuze('[data-test="arrival-means-of-transport-mode"]'), 'Sea transport', 'Vessel -> Sea transport');
  assert.strictEqual(await waarde('[data-test="arrival-means-of-transport-identification"]'), 'MSC ANNA / IMO 9000000');
  assert.strictEqual(await waarde('[data-test="arrival-means-of-transport-nationality-un-code"]'), 'PA - Panama');
  assert.strictEqual(await waarde('app-form-means-of-transport-before-border [data-test="arrival-date-time-estimated"]'), '09/26/2026', 'datum als MM/DD/YYYY');
  assert.strictEqual(await waarde('app-form-means-of-transport-before-border [data-test="start-time"]'), '07:00');
  // Verborgen secties met dezelfde data-test-namen blijven onaangeroerd
  assert.strictEqual(await waarde('app-form-means-of-transport-after-border [data-test="start-time"]'), '');
  for (const sel of ['app-form-transit [data-test="country-of-loading-un-code"]', 'app-form-transhipment [data-test="country-of-loading-un-code"]', 'app-form-transhipment #billOfLadingNumber']) {
    assert.strictEqual(await waarde(sel), '', sel + ' moet leeg blijven');
  }
  assert.strictEqual(await waarde('input[formcontrolname="equipmentNumber"]'), 'HLBU9066045');
  assert.strictEqual(await waarde('input[formcontrolname="sealNumber"]'), 'EIA123');
  // Documenten: tweede kaart via "Add document"
  assert.strictEqual(await page.locator('app-form-documents form > mat-card').count(), 2);
  assert.strictEqual(await keuze('[data-test="document-type"]', 0), 'Health certificate (636)');
  assert.strictEqual(await keuze('[data-test="document-type"]', 1), 'Certified lab report (162)');
  assert.strictEqual(await waarde('[data-test="document-number"]', 1), 'EIA/VZ/26-27/0003572');
  assert.strictEqual(await waarde('[data-test="document-date-of-issue"]', 0), '08/07/2026', 'afgiftedatum als MM/DD/YYYY');
  assert.strictEqual(await waarde('[data-test="document-number"]', 0), 'IMPORT.EU.IN.2026.0012345', 'HC: IMSOC-referentie, niet de certificate reference');
  assert.strictEqual(await waarde('[data-test="document-country-un-code-of-issue"]', 1), 'IN - India');
  assert.strictEqual(await tekst('app-form-documents .file-name', 0), 'hc.pdf', 'HC geüpload in documentregel');
  // Goederen: twee items
  assert.strictEqual(await page.locator('app-form-goods-items form > mat-card').count(), 2);
  // Omschrijving niet door de extensie: Portbase vult die na het kiezen van de GN-code
  assert.strictEqual(await waarde('[data-test="goods-description"]', 1), 'Garnalen, bevroren');
  assert.ok(!/Goods description/.test(verslag), 'omschrijving wordt niet ingevuld');
  assert.strictEqual(await waarde('[data-test="gross-weight"]', 0), '21516');
  assert.strictEqual(await waarde('[data-test="nett-weight"]', 0), '13447.5');
  assert.strictEqual(await waarde('[data-test="packaging-number-of-packages"]', 0), '1600');
  assert.strictEqual(await keuze('[data-test="packaging-package-type"]', 0), 'Carton (CT)');
  assert.strictEqual(await keuze('app-form-goods-items mat-select[formcontrolname="equipmentNumber"]', 1), 'HLBU9066045', 'container per goederenitem');
  assert.strictEqual(await waarde('input[formcontrolname="batchNumber"]', 1), 'L124');
  for (const n of [0, 1]) assert.strictEqual((await toggle('[data-test="consumer-package-indicator"]', n)).trim(), 'Yes', 'consumer package indicator item ' + (n + 1));
  // GN-code: eerst gezocht op de code zoals op het HC + wetenschappelijke naam
  const gnZoek = await page.evaluate(() => window.__gnZoek);
  assert.strictEqual(gnZoek[0], '030617 + penaeus vannamei', gnZoek.join(' | '));
  // Zoekvensters automatisch afgehandeld: zoeken, juiste regel kiezen, Save in het venster
  const knopTekst = (sel, n = 0) => tekst(sel, n);
  assert.strictEqual(await knopTekst('[data-test="organisation-dialog-exporter"]'), 'GHAN MARINE PRODUCTS | KAKINADA | 1234 | EX - exporter', 'exporteur (niet GHAN MARINE EXPORTS)');
  assert.strictEqual(await knopTekst('[data-test="organisation-dialog-importer"]'), 'EUROFOODLINK B.V. | ROTTERDAM | NL 1001 EG | IM - importer', 'importeur (niet EUROFOODLINK LOGISTICS)');
  assert.strictEqual(await knopTekst('[data-test="border-control-post-dialog"]'), 'Rotterdam', 'BCP NLRTM1');
  assert.ok(/1234/.test(await knopTekst('app-form-documents [data-test="organisation-dialog"]', 0)), 'inrichting van oorsprong document 1 via erkenningsnummer');
  assert.ok(/1234/.test(await knopTekst('app-form-documents [data-test="organisation-dialog"]', 1)), 'inrichting van oorsprong document 2');
  // Nieuwe opbouw: keuze staat in het alleen-lezen veld naast de knop "Edit"
  assert.strictEqual(await waarde('[data-test="gn-code-selector"]', 0), '030617 Visserijproducten (aquacultuur)', 'GN item 1: 8 -> 6 cijfers, soort vannamei');
  assert.strictEqual(await waarde('[data-test="gn-code-selector"]', 1), '030617 Visserijproducten (wild gevangen)', 'GN item 2: producttype via "Wild caught" + Animo 102108');
  assert.strictEqual(await waarde('[data-test="animo-code-selector"]', 0), '206107', 'Animo item 1 (via zoeken in de lijst)');
  assert.strictEqual(await waarde('[data-test="animo-code-selector"]', 1), '102108', 'Animo item 2');
  assert.ok(/1234/.test(await waarde('app-form-goods-items [data-test="organisation-selector"]', 0)), 'erkenningsnummer goederenitem 1 via establishment-dialog');
  assert.strictEqual(await knopTekst('[data-test="gn-code-dialog"]', 0), 'Edit');
  assert.strictEqual(await page.locator('mat-dialog-container').count(), 0, 'alle zoekvensters weer dicht');
  assert.ok(/Exporter \(I\.1\): .*gekozen: GHAN MARINE PRODUCTS · KAKINADA · 1234 · EX - exporter/.test(verslag), verslag);

  // Geen treffer (plaats van bestemming): venster gesloten met Cancel, veld handmatig met "Zoek in Portbase"
  assert.strictEqual(await knopTekst('[data-test="place-of-destination-dialog"]'), 'Select place of destination');
  const dlg = page.locator('mat-dialog-container');
  const li = page.locator('#ai-verslag li', { hasText: 'Place of destination' });
  assert.ok(/handmatig/.test(await li.innerText()) && /geen resultaten voor "KOELHUIS ONBEKEND" \(NL\)/.test(await li.innerText()), await li.innerText());
  await li.locator('button[data-dialoog]').click();
  await li.locator('.dlg-melding').waitFor({ timeout: 20000 });
  assert.strictEqual(await dlg.locator('[data-test="search-term"]').inputValue(), 'KOELHUIS ONBEKEND');
  assert.strictEqual(await dlg.locator('[data-test="search-country"]').inputValue(), 'NL', 'landveld toont na de keuze alleen de code');
  await dlg.locator('[data-test="cancel"]').click();
  await dlg.waitFor({ state: 'detached' });

  // Inspectiecentrum vult de declarant zelf in: geen regel in het verslag, knop niet aangeraakt
  assert.ok(!/Inspection centre/.test(verslag), 'inspectiecentrum hoort niet in het verslag');

  // Nooit opslaan of verzenden
  const klikken = await page.evaluate(() => window.__klikken);
  assert.ok(!klikken.some((k) => /^(save|send)-declaration$/.test(k)), 'Save/Send van de declaratie niet aangeklikt: ' + klikken.join(','));
  assert.ok(!klikken.includes('inspection-centre-dialog'), 'inspectiecentrum niet aangeraakt');
  // Save in vensters: exporteur, importeur, BCP, 2x inrichting (documenten), 2x GN, 2x Animo, 2x erkenningsnummer = 11
  assert.strictEqual(klikken.filter((k) => k === 'save').length, 11, 'Save alleen in de zoekvensters: ' + klikken.join(','));
  assert.deepStrictEqual(fouten, []);

  await page.screenshot({ path: path.join(os.tmpdir(), 'ggb-e2e.png'), fullPage: false });
  console.log(verslag.split('\n').slice(0, 3).join('\n'));

  /* ================= Instellingenpagina ================= */
  const extId = new URL(sw.url()).host;
  let openaiVerzoek = null;
  await context.route('https://api.openai.com/v1/models', (route) => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ data: [{ id: 'gpt-oud', created: 1 }, { id: 'gpt-nieuw', created: 9 }, { id: 'text-embedding-3-small', created: 5 }] }) }));
  await context.route('https://api.openai.com/v1/chat/completions', async (route) => {
    openaiVerzoek = JSON.parse(route.request().postData());
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ model: 'gpt-nieuw', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(AI_JSON) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) });
  });
  const opties = await context.newPage();
  opties.on('pageerror', (e) => fouten.push('opties: ' + e.message));
  await opties.setViewportSize({ width: 1180, height: 860 });
  await opties.goto(`chrome-extension://${extId}/extension/options.html`);
  // Oud formaat is omgezet; Claude is actief met de bestaande sleutel
  await opties.locator('.kaart[data-provider="claude"][aria-checked="true"]').waitFor();
  assert.strictEqual(await opties.locator('#sleutel').inputValue(), 'sk-test');
  const opgeslagen = () => sw.evaluate(() => new Promise((r) => chrome.storage.local.get('ggb.ai', (x) => r(x['ggb.ai']))));
  assert.strictEqual((await opgeslagen()).provider, 'claude', 'oud formaat omgezet naar nieuw');
  // Overstappen naar ChatGPT: sleutel invullen, modellen ophalen -> nieuwste chatmodel gekozen
  await opties.locator('.kaart[data-provider="openai"]').click();
  await opties.locator('#sleutel').fill('sk-openai-test');
  await opties.locator('#ophalen').click();
  await opties.locator('.melding.ok').waitFor();
  assert.ok(/Sleutel werkt · 2 modellen gevonden/.test(await opties.locator('.melding.ok').innerText()));
  assert.strictEqual(await opties.locator('#model').inputValue(), 'gpt-nieuw');
  await opties.waitForTimeout(600);
  const inst = await opgeslagen();
  assert.strictEqual(inst.provider, 'openai');
  assert.deepStrictEqual(inst.openai, { apiKey: 'sk-openai-test', model: 'gpt-nieuw' });
  assert.strictEqual(inst.claude.apiKey, 'sk-test', 'Claude-sleutel blijft bewaard');
  await opties.screenshot({ path: path.join(os.tmpdir(), 'ggb-opties.png') });
  // Handmatige prompt
  await opties.locator('nav a[data-pagina="prompt"]').click();
  await opties.waitForFunction(() => document.querySelector('#prompt-tekst').value.includes('"goederen"'), null, { timeout: 5000 });
  assert.ok((await opties.locator('#prompt-tekst').inputValue()).includes('Keuzehulp'), 'Animo-keuzehulp in de prompt');
  // Invullen: standaard MM/DD/YYYY; wachttijd aanpassen wordt bewaard
  await opties.locator('nav a[data-pagina="invullen"]').click();
  await opties.locator('#pagina-invullen:not([hidden])').waitFor();
  assert.strictEqual(await opties.locator('#datumformaat button[aria-pressed="true"]').getAttribute('data-formaat'), 'MM/DD/YYYY');
  await opties.locator('#maxwacht').selectOption('180');
  await opties.waitForTimeout(300);
  assert.deepStrictEqual((await opgeslagen()).invullen, { datumFormaat: 'MM/DD/YYYY', maxWacht: 180, trefwoorden: true });
  await opties.screenshot({ path: path.join(os.tmpdir(), 'ggb-opties-invullen.png') });
  await opties.screenshot({ path: path.join(os.tmpdir(), 'ggb-opties-prompt.png') });

  /* ================= Paneel met ChatGPT ================= */
  const p2 = await context.newPage();
  p2.on('pageerror', (e) => fouten.push('p2: ' + e.message));
  await p2.goto(URL_PB);
  await p2.locator('#ggb-documentcheck-host').waitFor({ state: 'attached' });
  await p2.locator('#tab-ai').click();
  // Smart Memory: de route van de eerste zending staat als recent patroon klaar
  await p2.locator('#start .patroon', { hasText: 'GHAN MARINE PRODUCTS → KOELHUIS ONBEKEND' }).waitFor();
  assert.ok(/1 zending · laatst .* · dossier 426248/.test(await p2.locator('#start .patroon').innerText()));
  await p2.locator('#ai-via', { hasText: 'ChatGPT' }).waitFor();
  assert.ok(/gpt-nieuw/.test(await p2.locator('#ai-via').innerText()));
  await p2.locator('#file').setInputFiles({ name: 'hc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%test\n') });
  assert.strictEqual(await p2.locator('#ai-run').innerText(), 'Uitlezen met ChatGPT');
  await p2.locator('#ai-run').click();
  await p2.locator('#ai-fill').waitFor({ timeout: 30000 });
  assert.strictEqual(openaiVerzoek.model, 'gpt-nieuw');
  assert.strictEqual(openaiVerzoek.messages[1].content[0].file.filename, 'hc.pdf');
  assert.strictEqual(await p2.locator('input[data-pad="bol.waarde"]').inputValue(), 'HLCUMA3260712342');
  assert.ok(/1 eerdere zending/i.test(await p2.locator('#profiel').innerText()), 'route herkend');
  // Aandachtspunt dat bij de eerste zending akkoord was: nu "eerder 1× akkoord" (pas na 2× vanzelf voorgevinkt)
  assert.ok(/eerder 1× akkoord/i.test(await p2.locator('#triage').innerText()));

  /* ================= Handmatige modus ================= */
  await sw.evaluate(() => new Promise((r) => chrome.storage.local.set({ 'ggb.ai': { provider: 'handmatig' } }, r)));
  const p3 = await context.newPage();
  p3.on('pageerror', (e) => fouten.push('p3: ' + e.message));
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://food-and-consumer-products.pcs.portbase.com' });
  await p3.goto(URL_PB);
  await p3.locator('#ggb-documentcheck-host').waitFor({ state: 'attached' });
  await p3.locator('#tab-ai').click();
  await p3.locator('#blok-hand:not([hidden])').waitFor();   // handmatig staat vooraan door de instelling
  await p3.locator('#file').setInputFiles({ name: 'hc-scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') });
  await p3.locator('#ctx').fill('ETA 26-09-2026 07:00');
  await p3.locator('#prompt-kopie').click();
  await p3.locator('.toast', { hasText: 'Prompt gekopieerd' }).waitFor();
  const klembord = await p3.evaluate(() => navigator.clipboard.readText());
  assert.ok(klembord.includes('hc-scan.pdf') && klembord.includes('ETA 26-09-2026 07:00') && klembord.includes('"goederen"'), 'prompt met bestandsnamen, extra info en schema');
  // Chat-antwoord met tekst eromheen plakken
  await p3.locator('#json-in').fill('Hier is het JSON-object:\n```json\n' + JSON.stringify(AI_JSON) + '\n```');
  await p3.locator('#json-verwerk').click();
  await p3.locator('#ai-fill').waitFor();
  assert.ok(/handmatig/.test(await p3.locator('#ai-status').innerText()));
  assert.strictEqual(await p3.locator('input[data-pad="goederen.0.gnCode"]').inputValue(), '03061792');
  // Fout antwoord geeft duidelijke melding
  await p3.locator('#json-in').fill('Sorry, ik kan de PDF niet openen.');
  await p3.locator('#json-verwerk').click();
  assert.ok(/Geen JSON-object gevonden/.test(await p3.locator('#ai-status').innerText()));
  await p3.locator('.wrap').screenshot({ path: path.join(os.tmpdir(), 'ggb-paneel-handmatig.png') }).catch(() => {});

  /* ================= Echte Portbase-resultaten: Quang Phu (VN) ================= */
  // Opbouw van een echte zending (HC, factuur, paklijst, B/L); nummers, adressen en afnemer zijn verzonnen
  const ADRES_QP = 'LAND PLOT NUMBER 1358, MAP SHEET 3, GROUP 2, AN PHUOC HAMLET, BINH AN COMMUNE, AN GIANG PROVINCE';
  const QUANG = {
    declaratieType: v('PRD'), bol: v('TESTBL000000001', 'hoog', 'HC I.17'), bestemming: v('Import', 'hoog', 'HC I.22'),
    landOorsprong: v('VN'), landLading: v('VN'), grenscontrolepost: v('Rotterdam (NLRTM1)', 'hoog', 'HC I.16'),
    gecertificeerdVoor: v('Human consumption', 'hoog', 'HC I.20'), transportconditie: v('Frozen', 'hoog', 'HC I.18'),
    vervoermiddel: v('Vessel'), vervoermiddelNaam: v('TEST VESSEL 001W'), vervoermiddelNationaliteit: v('SG'),
    aankomstDatum: v(''), aankomstTijd: v(''),
    exporteur: { naam: 'QUANG PHU SEAFOOD IMPORT-EXPORT CO., LTD', adres: ADRES_QP, plaats: 'Binh An', land: 'VN', erkenningsnummer: '', bron: 'HC I.1', zekerheid: 'hoog' },
    importeur: { naam: 'EUROFOODLINK B.V.', adres: 'Waalhaven 10', plaats: 'Rotterdam', land: 'NL', erkenningsnummer: '', bron: 'HC I.5', zekerheid: 'hoog' },
    plaatsBestemming: { naam: 'Testbestemming GmbH', adres: 'Teststraße 1', plaats: 'Teststadt', land: 'DE', erkenningsnummer: '99999ES', bron: 'HC I.12', zekerheid: 'hoog' },
    plaatsVerzending: { naam: 'Quang Phu Seafood Import Export Company Limited', adres: ADRES_QP, plaats: 'Binh An', land: 'VN', erkenningsnummer: 'DL 1022', bron: 'HC I.11', zekerheid: 'hoog' },
    containers: [{ containernummer: 'CSQU3054383', zegelnummer: 'SEAL0001', bron: 'HC I.19' }],
    documenten: [
      { type: 'HC', identificatie: 'IMPORT.EU.VN.2026.0000001', datumAfgifte: '10-11-2026', landAfgifte: 'VN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'quang.pdf', zekerheid: 'hoog' },
      { type: 'COMM', identificatie: 'INV-TEST-001', datumAfgifte: '06-11-2026', landAfgifte: 'VN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'quang.pdf', zekerheid: 'hoog' },
      { type: 'COMM', identificatie: 'TESTBL000000001', datumAfgifte: '10-11-2026', landAfgifte: 'VN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'quang.pdf', zekerheid: 'hoog' },
      { type: 'OTHER', identificatie: 'LAB-TEST-01', datumAfgifte: '05-09-2026', landAfgifte: 'VN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'quang.pdf', zekerheid: 'hoog' },
      { type: 'CATCH', identificatie: '', datumAfgifte: '11-11-2026', landAfgifte: 'VN', inrichtingOorsprong: '', verwijstNaar: '', bestand: 'quang.pdf', zekerheid: 'middel' }
    ],
    goederen: [
      { gnCode: '03074399', omschrijving: '', brutoGewicht: '', nettoGewicht: '4000', aantalColli: '500', verpakkingstype: 'Carton', batchnummer: 'LOT-TEST-1', aanvullendeEenheden: '', erkenningsnummer: 'DL 1022', containernummer: '', animoCode: '102108', wetenschappelijkeNaam: 'Sepia lycidas', aardProduct: 'Fishery products, Wild stock; Frozen', bron: 'HC I.27 #1', zekerheid: 'hoog' },
      { gnCode: '03074399', omschrijving: '', brutoGewicht: '', nettoGewicht: '1500', aantalColli: '200', verpakkingstype: 'Carton', batchnummer: 'LOT-TEST-1', aanvullendeEenheden: '', erkenningsnummer: 'DL 1022', containernummer: '', animoCode: '102108', wetenschappelijkeNaam: 'Sepia lycidas', aardProduct: 'Fishery products, Wild stock; Frozen', bron: 'HC I.27 #2', zekerheid: 'hoog' },
      { gnCode: '03074399', omschrijving: '', brutoGewicht: '', nettoGewicht: '1200', aantalColli: '150', verpakkingstype: 'Carton', batchnummer: 'LOT-TEST-1', aanvullendeEenheden: '', erkenningsnummer: 'DL 1022', containernummer: '', animoCode: '102108', wetenschappelijkeNaam: 'Sepia lycidas', aardProduct: 'Fishery products, Wild stock; Frozen', bron: 'HC I.27 #3', zekerheid: 'hoog' },
      { gnCode: '03074399', omschrijving: '', brutoGewicht: '', nettoGewicht: '3800', aantalColli: '550', verpakkingstype: 'Carton', batchnummer: 'LOT-TEST-1', aanvullendeEenheden: '', erkenningsnummer: 'DL 1022', containernummer: '', animoCode: '102108', wetenschappelijkeNaam: 'Sepia lycidas', aardProduct: 'Fishery products, Wild stock; Frozen', bron: 'HC I.27 #4', zekerheid: 'hoog' },
      { gnCode: '03075200', omschrijving: '', brutoGewicht: '', nettoGewicht: '2300', aantalColli: '300', verpakkingstype: 'Carton', batchnummer: 'LOT-TEST-1', aanvullendeEenheden: '', erkenningsnummer: 'DL 1022', containernummer: '', animoCode: '102108', wetenschappelijkeNaam: 'Octopus membranaceus', aardProduct: 'Fishery products, Wild stock; Frozen', bron: 'HC I.27 #5', zekerheid: 'hoog' },
      { gnCode: '03075200', omschrijving: '', brutoGewicht: '', nettoGewicht: '2200', aantalColli: '300', verpakkingstype: 'Carton', batchnummer: 'LOT-TEST-1', aanvullendeEenheden: '', erkenningsnummer: 'DL 1022', containernummer: '', animoCode: '102108', wetenschappelijkeNaam: 'Octopus membranaceus', aardProduct: 'Fishery products, Wild stock; Frozen', bron: 'HC I.27 #6', zekerheid: 'hoog' }
    ],
    totaalColli: v('2000'), totaalNettoGewicht: v('15000'), totaalBrutoGewicht: v('22280'),
    waarschuwingen: []
  };
  const p4 = await context.newPage();
  p4.on('pageerror', (e) => fouten.push('p4: ' + e.message));
  await p4.goto(URL_PB);
  await p4.locator('#ggb-documentcheck-host').waitFor({ state: 'attached' });
  await p4.locator('#tab-ai').click();
  await p4.locator('#blok-hand:not([hidden])').waitFor();
  await p4.locator('#json-in').fill(JSON.stringify(QUANG));
  await p4.locator('#json-verwerk').click();
  // Portbase traag: de eerste twee zoekopdrachten (exporteur) duren 20 s en tonen intussen al "No results";
  // de extensie moet wachten tot het zoekverzoek terug is (geen vaste time-out)
  await p4.evaluate(() => { window.__trageZoek = 2; });
  const t4 = Date.now();
  await p4.locator('#ai-fill').click();
  await p4.locator('#ai-voortgang:not([hidden])').waitFor();
  await p4.locator('#ai-fase', { hasText: 'wachten op Portbase' }).waitFor({ timeout: 15000 });
  await p4.locator('#ai-verslag h3').waitFor({ timeout: 400000 });
  assert.strictEqual(await p4.evaluate(() => window.__zijbalkDicht), 0, 'zijbalk bleef open (Quang Phu)');
  console.log('Quang Phu invullen duurde ' + Math.round((Date.now() - t4) / 1000) + ' s');
  const k4 = (sel, n = 0) => p4.locator(sel).nth(n).innerText();
  const w4 = (sel, n = 0) => p4.locator(sel).nth(n).inputValue();
  // Keuzelijsten (popover-panelen zoals in de echte Portbase) met de echte optieteksten
  assert.strictEqual(await k4('[data-test="purpose-code"] .mat-mdc-select-value'), 'Import');
  assert.strictEqual(await k4('[data-test="goods-intended-use-code"] .mat-mdc-select-value'), 'Human consumption');
  assert.strictEqual(await k4('[data-test="transport-conditions-code"] .mat-mdc-select-value'), 'Frozen');
  assert.strictEqual(await k4('[data-test="arrival-means-of-transport-mode"] .mat-mdc-select-value'), 'Sea transport');
  assert.strictEqual(await w4('[data-test="arrival-means-of-transport-identification"]'), 'TEST VESSEL 001W');
  assert.strictEqual(await w4('[data-test="arrival-means-of-transport-nationality-un-code"]'), 'SG - Singapore');
  assert.strictEqual(await w4('#countryOfOriginUnCode'), 'VN - Viet Nam');
  // Zoekvensters: van de 5 regels "Quang Phu…" de exporteur in Binh An met EX (zoals de declarant deed)
  assert.strictEqual(await k4('[data-test="organisation-dialog-exporter"]'), 'QUANG PHU SEAFOOD IMPORT EXPORT COMPANY LIMITED | Binh An | EX - exporter');
  const v4 = await p4.locator('#ai-verslag').innerText();
  assert.ok(/Exporter \(I\.1\): .*via trefwoord "quang phu seafood import export"/.test(v4), 'exporteur gevonden na "No results" via trefwoorden (trage zoekopdracht afgewacht)');
  assert.strictEqual(await w4('[data-test="document-date-of-issue"]'), '11/10/2026');
  assert.strictEqual(await k4('[data-test="organisation-dialog-importer"]'), 'EUROFOODLINK B.V. | ROTTERDAM | NL 1001 EG | IM - importer');
  assert.strictEqual(await k4('[data-test="place-of-destination-dialog"]'), 'Testbestemming GmbH | Teststadt | 99999ES | ES - establishment', 'HC I.12 via approval number, land DE');
  assert.strictEqual(await k4('[data-test="border-control-post-dialog"]'), 'Rotterdam');
  // Alleen het HC in de GGB (vangstcertificaat "ter beoordeling", labrapport niet gevraagd)
  assert.strictEqual(await p4.locator('app-form-documents form > mat-card').count(), 1);
  assert.strictEqual(await k4('[data-test="document-type"] .mat-mdc-select-value'), 'Health certificate (636)');
  assert.strictEqual(await w4('[data-test="document-number"]'), 'IMPORT.EU.VN.2026.0000001');
  assert.strictEqual(await k4('app-form-documents [data-test="organisation-dialog"]'), 'Quang Phu Seafood Import Export Company Limited | Binh An | DL 1022 | PP - establish_pp');
  // Goederen: HC-regels met dezelfde GN-code, soort en bedrijf samengevoegd (#1-#4 inktvis, #5-#6 octopus -> 2 goederenitems)
  assert.strictEqual(await p4.locator('app-form-goods-items form > mat-card').count(), 2, '6 HC-regels -> 2 goederenitems');
  assert.strictEqual(await p4.locator('#samen-0').innerText(), 'Samengevoegd: HC-regels #1, #2, #3, #4');
  assert.strictEqual(await p4.locator('#samen-1').innerText(), 'Samengevoegd: HC-regels #5, #6');
  assert.ok(/2 items \(6 HC-regels\)/.test(await p4.locator('#feiten').textContent()), await p4.locator('#feiten').textContent());
  const aandacht4 = await p4.locator('.wrap').textContent();
  assert.ok(aandacht4.includes('Goederenitem 1 = HC-regels #1, #2, #3, #4 samengevoegd (zelfde GN-code 03074399, soort Sepia lycidas, bedrijf DL 1022): colli 500 + 200 + 150 + 550 = 1400, netto 4000 + 1500 + 1200 + 3800 = 10500 kg'), 'waarschuwing samenvoegen');
  assert.ok(/Goods item 1 \(HC-regels #1, #2, #3, #4 samengevoegd\)/.test(await p4.locator('#ai-verslag').innerText()), 'verslag noemt het samenvoegen');
  for (let i = 0; i < 2; i++) {
    assert.strictEqual(await w4('[data-test="gn-code-selector"]', i), i < 1 ? '03074399 Wilde dieren' : '030752 Wilde dieren', 'GN item ' + (i + 1) + ': "Wild stock" -> Wilde dieren (8 cijfers; octopus via 6 cijfers)');
    assert.strictEqual(await w4('[data-test="animo-code-selector"]', i), '102108', 'Animo item ' + (i + 1));
    assert.ok(/DL 1022/.test(await w4('app-form-goods-items [data-test="organisation-selector"]', i)), 'erkenningsnummer item ' + (i + 1));
    assert.strictEqual(await k4('app-form-goods-items mat-select[formcontrolname="equipmentNumber"] .mat-mdc-select-value', i), 'CSQU3054383', 'container item ' + (i + 1));
  }
  assert.ok(/^Weekdieren/.test(await w4('[data-test="goods-description"]', 0)), 'omschrijving door Portbase na GN-keuze');
  assert.strictEqual(await w4('[data-test="packaging-number-of-packages"]', 0), '1400', 'colli opgeteld');
  assert.strictEqual(await w4('[data-test="nett-weight"]', 1), '4500', 'netto opgeteld');
  // Brutogewicht: totaal HC I.26 (22280) naar rato van netto verdeeld, som klopt exact
  let somBruto = 0;
  for (let i = 0; i < 2; i++) somBruto += Number(await w4('[data-test="gross-weight"]', i));
  assert.strictEqual(Math.round(somBruto * 10) / 10, 22280);
  assert.strictEqual(await w4('[data-test="gross-weight"]', 0), (22280 * 10500 / 15000).toFixed(2));
  // Herkomst per regel en controle van de som (in het voorstel en na het invullen in Portbase)
  assert.strictEqual(await p4.locator('#bruto-bron-0').innerText(), 'BEREKEND (RATO)');
  assert.ok(/Brutogewicht klopt: som per regel = totaal 22280\.00 kg · 2 berekend \(rato\)/.test(await p4.locator('#bruto-check').innerText()));
  assert.ok(/Gross weight in Portbase: som 22280\.00 kg = totaal brutogewicht \(2 regels\)/.test(await p4.locator('#bruto-portbase').innerText()));
  // Aanpassen in het voorstel: herkomst "aangepast" en direct een duidelijke melding bij een verschil
  await p4.locator('input[data-pad="goederen.1.brutoGewicht"]').fill('1000');
  assert.strictEqual(await p4.locator('#bruto-bron-1').innerText(), 'AANGEPAST');
  assert.ok(/Som brutogewicht per regel ≠ totaal\. Som .* kg, totaal 22280\.00 kg \(HC I\.26\), verschil -5684\.00 kg/.test(await p4.locator('#bruto-verschil').innerText()));
  assert.strictEqual(await w4('input[formcontrolname="equipmentNumber"]'), 'CSQU3054383');
  const verslag4 = await p4.locator('#ai-verslag').innerText();
  assert.ok(!/HANDMATIG|NIET GEVONDEN|FOUT/i.test(verslag4.split('\n').slice(0, 2).join(' ')), verslag4.slice(0, 300));
  console.log('Quang Phu: ' + (verslag4.split('\n').filter((l) => /ingevuld/.test(l))[0] || ''));
  await p4.screenshot({ path: path.join(os.tmpdir(), 'ggb-quang.png') });
  assert.deepStrictEqual(fouten, []);

  /* ================= Geheugen: Portbase-regel per organisatie leren ================= */
  // Importeur "Kühne + Heitz": drie regels KUHNE + HEITZ HOLLAND B.V. in Portbase, de assistent kan niet kiezen.
  const KH = { declaratieType: v('PRD'), landOorsprong: v('VN'), bestemming: v('Import'),
    importeur: { naam: 'Kühne + Heitz', adres: '', plaats: '', land: 'NL', erkenningsnummer: '', bron: 'HC I.5', zekerheid: 'hoog' },
    documenten: [], goederen: [], containers: [], waarschuwingen: [] };
  const vulKH = async (pg) => {
    pg.on('pageerror', (e) => fouten.push('kh: ' + e.message));
    await pg.goto(URL_PB);
    await pg.locator('#ggb-documentcheck-host').waitFor({ state: 'attached' });
    await pg.locator('#tab-ai').click();
    await pg.locator('#blok-hand:not([hidden])').waitFor();
    await pg.locator('#json-in').fill(JSON.stringify(KH));
    await pg.locator('#json-verwerk').click();
    await pg.locator('#ai-fill').click();
    await pg.locator('#ai-verslag h3').waitFor({ timeout: 300000 });
  };
  const p5 = await context.newPage();
  await vulKH(p5);
  assert.ok(/Nog niet geleerd/.test(await p5.locator('[data-geleerd="importeur"]').textContent()));
  const imp5 = p5.locator('#ai-verslag li', { hasText: 'Importer' });
  assert.ok(/handmatig|kies zelf/i.test(await imp5.innerText()), 'zonder geheugen geen keuze: ' + await imp5.innerText());
  // De gebruiker opent het venster via het verslag, kiest zelf de importeur in Dordrecht en klikt Save
  await imp5.locator('button[data-dialoog]').click();
  await imp5.locator('.dlg-melding').waitFor({ timeout: 120000 });
  const dlg5 = p5.locator('mat-dialog-container');
  await dlg5.locator('mat-row', { hasText: '2404021' }).locator('input[type="radio"]').click();
  await dlg5.locator('[data-test="save"]').click();
  await dlg5.waitFor({ state: 'detached' });
  const mem = await sw.evaluate(() => new Promise((r) => chrome.storage.local.get('ggb.geheugen', (x) => r(x['ggb.geheugen']))));
  assert.strictEqual(mem.organisaties.length, 1, 'één organisatie geleerd');
  const org = mem.organisaties[0];
  assert.strictEqual(org.rol, 'importer');
  assert.deepStrictEqual(org.namen, ['Kühne + Heitz']);
  assert.deepStrictEqual(org.rij, { naam: 'KUHNE + HEITZ HOLLAND B.V.', adres: 'Wilgenbos 20', postcode: '3311 JX', plaats: 'Dordrecht', erkenningsnummer: '',
    idType: 'OAI EOR', idNummer: '2404021 NL806694324', activiteit: 'IM - importer', sectie: 'OTH-OPER', hoofdstuk: 'veterinary' });
  assert.ok(/Bekend in Portbase/.test(await p5.locator('[data-geleerd="importeur"]').textContent()), 'paneel toont het meteen');

  // Volgende zending met "Kühne + Heitz": de geleerde regel wordt direct gekozen
  const p6 = await context.newPage();
  await vulKH(p6);
  assert.strictEqual(await p6.locator('[data-test="organisation-dialog-importer"]').innerText(), 'KUHNE + HEITZ HOLLAND B.V. | Dordrecht | IM - importer');
  const imp6 = await p6.locator('#ai-verslag li', { hasText: 'Importer' }).innerText();
  assert.ok(/gekozen: KUHNE \+ HEITZ HOLLAND B\.V\. · Dordrecht · IM - importer \(geleerd\)/.test(imp6), imp6);
  assert.ok(/Dordrecht · OAI EOR 2404021 NL806694324 · IM - importer/.test(await p6.locator('[data-geleerd="importeur"]').textContent()));

  // Instellingen: geleerde organisaties bekijken en zelf toevoegen door een regel te plakken
  const o2 = await context.newPage();
  await o2.goto(`chrome-extension://${extId}/extension/options.html#organisaties`);
  await o2.locator('.org', { hasText: 'Wilgenbos 20' }).waitFor();
  assert.ok(/Kühne \+ Heitz/.test(await o2.locator('.org').first().innerText()));
  await o2.locator('#org-rol').selectOption('bestemming');
  await o2.locator('#org-namen').fill('Kühne + Heitz');
  await o2.locator('#org-plak').fill('Name\nAddress\nPostal code\nCity\nApproval number\nID type\nID number\nActivity\nSection\nChapter\n\nKUHNE + HEITZ HOLLAND B.V.\nWilgenbos 20\n3311 JX\nDordrecht\nNL 9999 EG\nOAI\n2404022\nES - establishment\nFOOD-OTH\nfood');
  assert.strictEqual(await o2.locator('#ov-erkenningsnummer').inputValue(), 'NL 9999 EG');
  await o2.locator('#org-opslaan').click();
  await o2.locator('.org-groep', { hasText: 'Plaats van bestemming' }).waitFor();
  const mem2 = await sw.evaluate(() => new Promise((r) => chrome.storage.local.get('ggb.geheugen', (x) => r(x['ggb.geheugen']))));
  assert.strictEqual(mem2.organisaties.length, 2);
  await o2.screenshot({ path: path.join(os.tmpdir(), 'ggb-opties-organisaties.png'), fullPage: true });
  assert.deepStrictEqual(fouten, []);

  /* ================= Keuringsplicht: geen GGB voor niet-keuringsplichtige levensmiddelen ================= */
  // Panko (paneermeel: tarwebloem, gist, glucose, zout) uit China, met een algemeen Chinees gezondheidscertificaat.
  // Opbouw zoals een echt AI-voorstel; namen en nummers zijn verzonnen.
  const PANKO = {
    declaratieType: v('LNV', 'middel'), bol: v('TESTBL0000PANKO'), bestemming: v('Import', 'middel'),
    exporteur: { naam: 'TEST TRADING CO.,LTD.', adres: '1 Teststraat', plaats: 'QINGDAO', land: 'CN', erkenningsnummer: '', bron: 'HC p.4', zekerheid: 'hoog' },
    importeur: { naam: 'EUROFOODLINK B.V.', adres: 'Waalhaven 10', plaats: 'Rotterdam', land: 'NL', erkenningsnummer: '', bron: 'HC p.4', zekerheid: 'hoog' },
    grenscontrolepost: v('Rotterdam (NLRTM1)', 'middel'), landOorsprong: v('CN'), landLading: v('CN'),
    gecertificeerdVoor: v('Human consumption'), transportconditie: v('Ambient', 'middel'), vervoermiddel: v('Vessel'),
    totaalColli: v('1950'), totaalNettoGewicht: v('19500'), totaalBrutoGewicht: v('19890'),
    containers: [{ containernummer: 'CSQU3054383', zegelnummer: 'SEAL0002', bron: 'B/L p.3' }],
    documenten: [{ type: 'HC', identificatie: '000N00000000000001', datumAfgifte: '20-10-2026', landAfgifte: 'CN', bestand: 'panko.pdf', zekerheid: 'hoog' }],
    goederen: [{ gnCode: '19059030', omschrijving: 'PANKO', brutoGewicht: '19890', nettoGewicht: '19500', aantalColli: '1950', verpakkingstype: 'Bag', batchnummer: 'TEST-01', erkenningsnummer: '3700/00000', bron: 'HC p.4', zekerheid: 'middel' }],
    waarschuwingen: ['Panko is een product van niet-dierlijke oorsprong; controleer of een CHED-D nodig is.']
  };
  const p7 = await context.newPage();
  p7.on('pageerror', (e) => fouten.push('p7: ' + e.message));
  const laadPanko = async (json) => {
    await p7.goto(URL_PB);
    await p7.locator('#ggb-documentcheck-host').waitFor({ state: 'attached' });
    await p7.locator('#tab-ai').click();
    await p7.locator('#blok-hand:not([hidden])').waitFor();
    await p7.locator('#json-in').fill(JSON.stringify(json));
    await p7.locator('#json-verwerk').click();
    await p7.locator('#keuringsplicht:not([data-status="onbekend"])').waitFor();
  };
  // 1. Voorstel zonder samenstelling (oude prompt): controleren, invullen pas na bevestiging
  await laadPanko(PANKO);
  assert.strictEqual(await p7.locator('#keuringsplicht').getAttribute('data-status'), 'controleren');
  assert.ok(await p7.locator('#ai-fill').isDisabled(), 'niet invullen zolang de keuringsplicht niet zeker is');
  // De declarant ziet: niets dierlijks -> geen GGB nodig
  await p7.locator('select[data-dierlijk="0"]').selectOption('nee');
  assert.strictEqual(await p7.locator('#keuringsplicht').getAttribute('data-status'), 'niet');
  assert.ok(/Geen GGB nodig/.test(await p7.locator('#keuringsplicht').innerText()));
  assert.ok(/Y930/.test(await p7.locator('#keuringsplicht').textContent()));
  assert.ok(await p7.locator('#ai-fill').isDisabled(), 'invullen uitgeschakeld');
  assert.ok(/Niet keuringsplichtig: geen GGB nodig/.test(await p7.locator('#ai-fill-hint').innerText()));
  assert.ok(/Nee – geen GGB/.test(await p7.locator('#feiten').textContent()));
  // Bewust toch een GGB maken kan, na bevestiging
  p7.once('dialog', (d) => d.accept());
  await p7.locator('button[data-kp="toch"]').click();
  await p7.locator('button[data-kp="terug"]').waitFor();
  assert.ok(!(await p7.locator('#ai-fill').isDisabled()), 'na "Toch een GGB maken" weer in te vullen');
  // 2. Voorstel met de nieuwe prompt (samenstelling en oordeel van de AI): meteen "geen GGB nodig" als eerste aandachtspunt
  await laadPanko(Object.assign({}, PANKO, { goederen: [Object.assign({}, PANKO.goederen[0], { ingredienten: 'wheat flour, yeast, glucose, salt', dierlijkeOorsprong: 'nee', houdbaar: 'ja', keuringsplicht: 'nee', keuringsplichtReden: 'Geen dierlijke bestanddelen; GN 1905 uit CN niet in bijlage I/II van 2019/1793' })] }));
  assert.strictEqual(await p7.locator('#keuringsplicht').getAttribute('data-status'), 'niet');
  assert.ok(await p7.locator('#ai-fill').isDisabled());
  assert.ok((await p7.locator('.wrap').textContent()).includes('Niet keuringsplichtig: geen GGB nodig. Goederenitem 1 (GN 19059030)'));
  await p7.locator('.wrap').screenshot({ path: path.join(os.tmpdir(), 'ggb-panko.png') }).catch(() => {});
  // Garnalen uit India (eerste test) blijven gewoon in te vullen: keuringsplichtig CHED-P
  assert.deepStrictEqual(fouten, []);

  console.log('\nE2E geslaagd');
} finally {
  await context.close();
}
