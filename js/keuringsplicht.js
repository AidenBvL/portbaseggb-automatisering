/*
 * Keuringsplicht – is voor deze zending (per goederenitem) een GGB nodig?
 * (browser + Node, geen dependencies)
 *
 * Een GGB (CHED) in Portbase is alleen nodig voor keuringsplichtige goederen:
 *  - GGB-P (CHED-P, TARIC-documentcode N853): producten van dierlijke oorsprong
 *    en samengestelde producten (Uitv. Ver. (EU) 2021/632);
 *  - GGB-D (CHED-D, C678): levensmiddelen/diervoeders van niet-dierlijke
 *    oorsprong die in bijlage I/II van Uitv. Ver. (EU) 2019/1793 staan (en
 *    bijzondere maatregelen zoals 2011/884, 2020/1158);
 *  - GGB-A (CHED-A, C640): levende dieren.
 * Andere levensmiddelen (bijv. panko/paneermeel van tarwebloem, gist, glucose
 * en zout uit China) zijn niet keuringsplichtig: geen GGB, alleen een gewone
 * douaneaangifte. Een algemeen gezondheidscertificaat van het land van herkomst
 * maakt een product niet keuringsplichtig.
 *
 * Werkwijze per goederenitem:
 *  1. TARIC-maatregelen voor GN-code + land van oorsprong (taricFn). Zonder
 *     maatregel met N853/C678/C640 is het item niet keuringsplichtig.
 *  2. Een maatregel zonder inhoudelijke vrijstellingscode = verplicht.
 *  3. Met een inhoudelijke vrijstelling (bijv. Y930 "valt niet onder 2021/632",
 *     Y931 samengestelde producten 2021/630, Y937 "valt niet onder 2019/1793")
 *     beslissen de feiten uit de documenten: dierlijke oorsprong (ja / nee /
 *     samengesteld), houdbaarheid en het oordeel van de AI. Ontbreken die:
 *     "controleren".
 * Het oordeel van de AI kan een verplichte TARIC-maatregel nooit opheffen.
 */
(function (root) {
  'use strict';

  /* Inhoudelijke vrijstellingen: wanneer de maatregel NIET geldt. Overige Y-codes
   * (persoonlijke bagage, terugkerende EU-goederen, monsters, ...) zijn
   * procedureel en veranderen niets aan de keuringsplicht van een handelszending. */
  var VRIJSTELLING = {
    Y930: 'alleen als het product producten van dierlijke oorsprong bevat (anders Y930: valt niet onder Uitv. Ver. (EU) 2021/632)',
    Y931: 'samengestelde producten die voldoen aan art. 3 Gedel. Ver. (EU) 2021/630 zijn vrijgesteld (Y931)',
    Y980: 'afwijking op grond van art. 4 Gedel. Ver. (EU) 2019/2126 (Y980)',
    Y937: 'alleen als het product onder bijlage I/II van Uitv. Ver. (EU) 2019/1793 valt (anders Y937)',
    Y062: 'alleen bij producten met rijst (Uitv. Besluit 2011/884, anders Y062)',
    Y063: 'alleen bij producten uit China (anders Y063)',
    Y854: 'alleen als Uitv. Ver. (EU) 2020/1158 (Tsjernobyl) van toepassing is (anders Y854)'
  };
  var GGB_CODES = { N853: 'PRD', C678: 'LNV', C640: 'DIER' };
  var TYPE_NAAM = { PRD: 'GGB-P (CHED-P)', LNV: 'GGB-D (CHED-D)', DIER: 'GGB-A (CHED-A)' };
  var DIERLIJK = ['ja', 'nee', 'samengesteld', 'onbekend'];

  function s(v) { return v == null ? '' : String(v).trim(); }
  function certs(p) {
    var c = [];
    (p.voorwaarden || []).forEach(function (v) { if (v.cert && c.indexOf(v.cert) < 0) c.push(v.cert); });
    return c;
  }

  /**
   * Oordeel voor één goederenitem.
   * @param it      {gn, land, dierlijk ('ja'|'nee'|'samengesteld'|'onbekend'), houdbaar ('ja'|'nee'|'onbekend'), ai ('ja'|'nee'|'onbekend'), aiReden}
   * @param taricFn function(gn, land) -> [{profiel, codes}] (GGB_RENDER.create(...).taricMeasuresFor), of null
   * @returns {status: 'keuringsplichtig'|'niet'|'controleren'|'onbekend', type: 'PRD'|'LNV'|'DIER'|'', redenen: [..], maatregelen: [..]}
   */
  function beoordeelItem(it, taricFn) {
    var gn = s(it.gn).replace(/\D/g, ''), land = s(it.land).toUpperCase();
    var dierlijk = DIERLIJK.indexOf(it.dierlijk) >= 0 ? it.dierlijk : 'onbekend';
    var ai = it.ai === 'ja' || it.ai === 'nee' ? it.ai : 'onbekend';
    var uit = { status: 'onbekend', type: '', redenen: [], maatregelen: [] };
    if (!taricFn) { uit.redenen.push('TARIC-gegevens niet geladen; keuringsplicht niet te bepalen.'); return uit; }
    if (gn.length < 6) { uit.redenen.push('Geen (volledige) GN-code; keuringsplicht niet te bepalen.'); return uit; }
    if (!/^[A-Z]{2}$/.test(land)) { uit.redenen.push('Geen land van oorsprong; keuringsplicht niet te bepalen.'); return uit; }

    var lijst = (taricFn(gn, land) || []).filter(function (o) { return certs(o.profiel).some(function (c) { return GGB_CODES[c]; }); });
    // Alleen maatregelen voor deze code (of een bredere code); een maatregel op een fijnere onderverdeling geldt misschien niet.
    var precies = lijst.filter(function (o) { return !o.specifieker; });
    var fijner = lijst.filter(function (o) { return o.specifieker; });
    var verplicht = [], voorwaardelijk = [], vrij = [];

    precies.forEach(function (o) {
      var p = o.profiel, c = certs(p);
      var typen = c.filter(function (x) { return GGB_CODES[x]; }).map(function (x) { return GGB_CODES[x]; });
      var y = c.filter(function (x) { return VRIJSTELLING[x]; });
      var m = { naam: p.typeNaam, basis: p.basis, codes: c, typen: typen, vrijstellingen: y };
      uit.maatregelen.push(m);
      if (!y.length) { verplicht.push(m); return; }
      // Vrijstelling die per definitie geldt
      if (y.indexOf('Y063') >= 0 && land !== 'CN') { vrij.push(m); m.oordeel = 'vrijgesteld (niet uit China)'; return; }
      var o2 = oordeelVoorwaardelijk(m, dierlijk, it.houdbaar, ai);
      m.oordeel = o2.tekst;
      if (o2.uitkomst === 'verplicht') verplicht.push(m);
      else if (o2.uitkomst === 'vrij') vrij.push(m);
      else voorwaardelijk.push(m);
    });

    var typeVan = function (ms) {
      var t = [];
      ms.forEach(function (m) { m.typen.forEach(function (x) { if (t.indexOf(x) < 0) t.push(x); }); });
      if (t.length > 1) t = t.filter(function (x) { return dierlijk === 'nee' ? x !== 'PRD' : x !== 'LNV'; });
      return t[0] || '';
    };
    if (verplicht.length) {
      uit.status = 'keuringsplichtig';
      uit.type = typeVan(verplicht);
      verplicht.forEach(function (m) { uit.redenen.push('TARIC: ' + m.naam + ' (' + m.basis + ', ' + m.codes.filter(function (c) { return GGB_CODES[c]; }).join('/') + ')' + (m.oordeel ? ' – ' + m.oordeel : '') + '.'); });
    } else if (voorwaardelijk.length) {
      uit.status = 'controleren';
      uit.type = typeVan(voorwaardelijk);
      voorwaardelijk.forEach(function (m) { uit.redenen.push('TARIC: ' + m.naam + ' (' + m.basis + '): ' + m.vrijstellingen.map(function (y) { return VRIJSTELLING[y]; }).join('; ') + '. ' + m.oordeel + '.'); });
    } else {
      uit.status = 'niet';
      if (vrij.length) vrij.forEach(function (m) { uit.redenen.push('TARIC: ' + m.naam + ' (' + m.basis + ') is niet van toepassing: ' + m.oordeel + '.'); });
      else uit.redenen.push('TARIC: geen veterinaire controle (N853) of controle volgens Ver. (EU) 2019/1793 (C678) voor GN ' + gn + ' uit ' + land + '.');
      if (fijner.length) uit.redenen.push('Let op: voor een fijnere onderverdeling (' + fijner.map(function (o) { return o.codes.join(', '); }).join('; ') + ') geldt wel een maatregel; controleer of de GN-code klopt.');
    }
    if (it.aiReden) uit.redenen.push('Documenten (AI): ' + s(it.aiReden));
    if (uit.status === 'niet' && ai === 'ja') {
      uit.status = 'controleren';
      uit.redenen.push('De AI vindt het product wel keuringsplichtig; controleer de GN-code en de samenstelling.');
    }
    // Keukengerei van polyamide/melamine uit China/Hongkong (Ver. (EU) 284/2011): eigen aangifte, geen GGB-P/D in deze tool.
    if (/^3924(10|90)/.test(gn) && (land === 'CN' || land === 'HK')) uit.redenen.push('Keukengerei van polyamide of melamine uit China/Hongkong valt onder Ver. (EU) 284/2011 (eerste document van binnenkomst); controleer het materiaal.');
    return uit;
  }

  /** Beslist een maatregel met inhoudelijke vrijstellingen op de feiten uit de documenten. */
  function oordeelVoorwaardelijk(m, dierlijk, houdbaar, ai) {
    var y = m.vrijstellingen;
    if (y.indexOf('Y930') >= 0) {
      if (dierlijk === 'nee') return { uitkomst: 'vrij', tekst: 'geen producten van dierlijke oorsprong in het product (Y930)' };
      if (dierlijk === 'ja') return { uitkomst: 'verplicht', tekst: 'het product is van dierlijke oorsprong' };
      if (dierlijk === 'samengesteld') {
        if (y.indexOf('Y931') >= 0 && houdbaar === 'ja') return { uitkomst: 'controleren', tekst: 'samengesteld en houdbaar: mogelijk vrijgesteld volgens art. 3 Gedel. Ver. (EU) 2021/630 (geen vlees, ingrediënten uit erkende inrichtingen, verpakt voor de eindverbruiker); controleer' };
        return { uitkomst: 'verplicht', tekst: 'samengesteld product met dierlijke bestanddelen' };
      }
      return { uitkomst: 'controleren', tekst: 'samenstelling onbekend: bevat het product iets van dierlijke oorsprong (vlees, vis, zuivel, ei, honing, gelatine, ...)?' };
    }
    if (ai === 'nee') return { uitkomst: 'vrij', tekst: 'volgens de documenten niet van toepassing' };
    if (ai === 'ja') return { uitkomst: 'verplicht', tekst: 'volgens de documenten van toepassing' };
    return { uitkomst: 'controleren', tekst: 'controleer of het product hieronder valt' };
  }

  /**
   * Oordeel voor een (genormaliseerd) voorstel of een declaratie.
   * @param r       {landOorsprong: {waarde}, goederen: [{gnCode, dierlijkeOorsprong, houdbaar, keuringsplicht, keuringsplichtReden}]}
   * @returns {status, type, items: [...], tekst}
   *   status: 'niet' (geen enkel item keuringsplichtig: geen GGB), 'keuringsplichtig', 'controleren' of 'onbekend'
   */
  function beoordeel(r, taricFn) {
    var land = s(r.landOorsprong && r.landOorsprong.waarde !== undefined ? r.landOorsprong.waarde : r.landOorsprong);
    var items = (r.goederen || []).map(function (g) {
      return beoordeelItem({ gn: g.gnCode || g.gn, land: land, dierlijk: g.dierlijkeOorsprong, houdbaar: g.houdbaar, ai: g.keuringsplicht, aiReden: g.keuringsplichtReden }, taricFn);
    });
    var tel = function (st) { return items.filter(function (x) { return x.status === st; }).length; };
    var status = !items.length ? 'onbekend' : tel('keuringsplichtig') ? 'keuringsplichtig' : tel('controleren') ? 'controleren' : tel('onbekend') ? 'onbekend' : 'niet';
    var typen = [];
    items.forEach(function (x) { if ((x.status === 'keuringsplichtig' || (status !== 'keuringsplichtig' && x.status === 'controleren')) && x.type && typen.indexOf(x.type) < 0) typen.push(x.type); });
    var type = typen.indexOf('PRD') >= 0 ? 'PRD' : typen[0] || '';
    var tekst = status === 'niet' ? 'Niet keuringsplichtig: geen GGB nodig. Alleen een gewone douaneaangifte; het product moet wel voldoen aan de algemene levensmiddelenwetgeving.'
      : status === 'keuringsplichtig' ? 'Keuringsplichtig: ' + (TYPE_NAAM[type] || 'GGB') + ' nodig' + (tel('niet') ? '; ' + tel('niet') + ' goederenitem' + (tel('niet') === 1 ? ' is' : 's zijn') + ' niet keuringsplichtig en hoort niet in de GGB' : '') + '.'
      : status === 'controleren' ? 'Keuringsplicht niet zeker: controleer voordat je een GGB aanmaakt.'
      : 'Keuringsplicht onbekend (geen GN-code, land of TARIC-gegevens).';
    return { status: status, type: type, items: items, tekst: tekst };
  }

  var exported = { beoordeel: beoordeel, beoordeelItem: beoordeelItem, VRIJSTELLING: VRIJSTELLING, TYPE_NAAM: TYPE_NAAM, DIERLIJK: DIERLIJK };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  else root.GGB_KEURINGSPLICHT = exported;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : this));
