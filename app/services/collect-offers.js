// The price of the product on a shop's page, for "Daten sammeln" and the parts of a build. ENTE 30.12.: the ESP32 query gave
// "total falsche Preise": the lowest price anywhere in the page's data, or the first "€" in its text, often belonged to an
// accessory, a delivery or a recommendation. Here a price always comes with the name it belongs to:
//   1. what the shop states for machines: JSON-LD and microdata (schema.org Product), Amazon's buying box, meta tags
//   2. a list of offers (a shop's search, a comparison): the cards whose own title is your product
//   3. the price that stands right below the product's heading
// and collect-match.js productFit says whether that name is what you look for. What does not fit is not dropped in
// silence: it comes back with the reason. No price is ever guessed from somewhere else in the page.
// For Python readers: like BeautifulSoup over the page; no code of the page runs.
import { otherSize, productFit, toNumber, VALUE } from './collect-match.js';

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const PRICE_RE = new RegExp(VALUE.price, 'i');
const SIGNS = [['€', 'EUR'], ['EUR', 'EUR'], ['US$', 'USD'], ['USD', 'USD'], ['£', 'GBP'], ['GBP', 'GBP'], ['CHF', 'CHF'], ['$', 'USD']];
export const currencyIn = (s) => SIGNS.find(([sign]) => String(s).includes(sign))?.[1] || '';
export function moneyIn(text) {
  const m = String(text || '').match(PRICE_RE);
  const n = m ? toNumber(m.slice(1).find((x) => x != null)) : null;
  return n != null && n > 0 ? { price: n, currency: currencyIn(m[0]) } : null;
}

// places in a page whose prices are not the price now, or not of this product
const OLD = /(?:^|[\s_-])(?:strike\w*|line-through|old|was|before|uvp|rrp|msrp|crossed|streich\w*|compare|unit|base|grundpreis|trend|history|saving\w*|discount|rabatt)(?:$|[\s_-])|(?:^|\s)list-price(?:$|\s)/i;
const AWAY = /(?:^|[\s_-])(?:relat\w*|recommend\w*|similar|cross-?sell\w*|up-?sell\w*|accessor\w*|zubeh\w*|carousel|slider|cart|basket|warenkorb|minicart|shipping|versand|delivery|footer|header|navigation|menu|filter|facet|sponsored|recently)(?:$|[\s_-])/i;
const classOf = (el) => `${el.getAttribute?.('class') || ''} ${el.id || ''}`;
function up(el, test, stop) { for (let e = el; e && e !== stop && e.tagName !== 'BODY'; e = e.parentElement) if (test(e)) return true; return false; }
export const isOldPrice = (el, stop = null) => up(el, (e) => /^(?:S|DEL|STRIKE)$/.test(e.tagName) || e.getAttribute('data-a-strike') === 'true' || OLD.test(classOf(e)), stop?.parentElement || el.parentElement?.parentElement?.parentElement);
const isAway = (el, stop) => up(el, (e) => /^(?:NAV|HEADER|FOOTER|ASIDE)$/.test(e.tagName) || AWAY.test(classOf(e)), stop);

// ------------------------------------------------------------------ schema.org
const types = (x) => [].concat(x?.['@type'] || []).map((t) => String(t).replace(/^.*[/#]/, ''));
const text = (x) => clean(Array.isArray(x) ? text(x[0]) : x && typeof x === 'object' ? x.name || x['@value'] || '' : x);
const money = (x) => { const n = toNumber(Array.isArray(x) ? x[0] : x); return n != null && n > 0 ? n : null; };
// all offers in an "offers" entry: { price, high, currency, out, used, net }
function offersIn(x, depth = 0) {
  if (!x || typeof x !== 'object' || depth > 4) return [];
  if (Array.isArray(x)) return x.slice(0, 200).flatMap((y) => offersIn(y, depth + 1));
  // WooCommerce keeps the price one level deeper; a list price, a struck one and a price per kilogram are not it
  const spec = [].concat(x.priceSpecification || []).filter((s) => s && typeof s === 'object' && !/List|Strike|SRP|MSRP|Regular/i.test(String(s.priceType || '')) && !(s.referenceQuantity && !types(x).includes('Offer')));
  const at = spec.find((s) => money(s.price) != null);
  const price = money(x.lowPrice) ?? money(x.price) ?? money(at?.price);
  const rest = { currency: text(x.priceCurrency) || text(at?.priceCurrency), out: /OutOfStock|SoldOut|Discontinued/i.test(String(x.availability || '')), used: /Used|Refurbished|Damaged/i.test(String(x.itemCondition || '')), net: (x.valueAddedTaxIncluded ?? at?.valueAddedTaxIncluded) === false || (x.valueAddedTaxIncluded ?? at?.valueAddedTaxIncluded) === 'false', url: text(x.url) };
  const inner = offersIn(x.offers, depth + 1);
  if (price != null && (x.lowPrice != null || !inner.length)) return [{ price, high: money(x.highPrice), ...rest, currency: rest.currency || inner[0]?.currency || '' }];
  return inner;
}
const best = (offers) => {
  const pool = [(o) => !o.used && !o.out, (o) => !o.used, () => true].map((f) => offers.filter(f)).find((l) => l.length);
  if (!pool) return null;
  const low = pool.reduce((a, b) => (b.price < a.price ? b : a));
  const high = Math.max(...pool.map((o) => o.high || o.price));
  return { ...low, high: high > low.price ? high : null };
};
function product(x, list, group = null) {
  const o = best(offersIn(x.offers)) || (money(x.price) != null ? { price: money(x.price), currency: text(x.priceCurrency) } : null);
  const name = text(x.name) || group?.name || '';
  const brand = text(x.brand) || group?.brand || '';
  return { name, brand, model: text(x.mpn) || text(x.model), url: text(x.url) || text(x['@id']) || o?.url || '', list, ...(o || {}) };
}
function fromJsonLd(dom) {
  const out = [];
  const byId = new Map();
  // a page may state one product in several blocks (billiger.de): the same @id is one product
  const add = (p, id) => {
    const had = id && byId.get(id);
    if (had) { for (const k of Object.keys(p)) if (had[k] == null || had[k] === '') had[k] = p[k]; return; }
    if (id) byId.set(id, p);
    out.push(p);
  };
  const walk = (x, list, depth) => {
    if (!x || typeof x !== 'object' || depth > 10 || out.length > 300) return;
    if (Array.isArray(x)) { for (const y of x) walk(y, list, depth + 1); return; }
    const ty = types(x);
    const many = ty.some((t) => /^(?:ItemList|OfferCatalog|SearchResultsPage|CollectionPage)$/.test(t));
    if (ty.includes('ProductGroup') && [].concat(x.hasVariant || []).some((v) => offersIn(v?.offers).length)) {
      const group = { name: text(x.name), brand: text(x.brand) };
      for (const v of [].concat(x.hasVariant)) if (v && typeof v === 'object') add({ ...product(v, list, group), group: group.name }, '');
      return;
    }
    if (ty.some((t) => /^(?:Product|ProductGroup|ProductModel|IndividualProduct|Vehicle|Car|Book|SoftwareApplication)$/.test(t))) { add(product(x, list), typeof x['@id'] === 'string' ? x['@id'] : ''); return; }
    // not into isRelatedTo, isSimilarTo, review: another product's price stands there
    for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']) if (x[k]) walk(x[k], list || many, depth + 1);
  };
  for (const sc of dom.querySelectorAll('script[type="application/ld+json"]')) {
    // shops put real line breaks into their strings; JSON forbids them
    try { walk(JSON.parse(sc.textContent.replace(/[\u0000-\u001f]+/g, ' ')), false, 0); } catch { /* a broken block stays out */ }
  }
  return out.filter((p) => p.price != null);
}
function fromMicrodata(dom) {
  const own = (scope, sel) => [...scope.querySelectorAll(sel)].filter((e) => e.closest('[itemscope][itemtype*="/Product"]') === scope);
  const val = (e) => (e ? e.getAttribute('content') ?? e.getAttribute('href') ?? e.textContent : '');
  const all = [...dom.querySelectorAll('[itemscope][itemtype*="schema.org/Product"]')].slice(0, 200);
  const out = [];
  for (const s of all) {
    if (s.closest('[itemprop="isRelatedTo"], [itemprop="isSimilarTo"], [itemprop="isAccessoryOrSparePartFor"]')) continue;
    const nameEl = own(s, '[itemprop="name"]').find((e) => !e.closest('[itemprop="brand"], [itemprop="manufacturer"], [itemprop="review"], [itemprop="seller"]'));
    const prices = own(s, '[itemprop="lowPrice"], [itemprop="price"]').filter((e) => !isOldPrice(e, s)).map((e) => money(e.getAttribute('content') ?? e.textContent)).filter((n) => n != null);
    if (!prices.length) continue;
    const low = Math.min(...prices);
    out.push({ name: clean(val(nameEl)), model: clean(val(own(s, '[itemprop="mpn"], [itemprop="model"]')[0])), brand: clean(val(own(s, '[itemprop="brand"]')[0])), url: clean(val(own(s, '[itemprop="url"]')[0]), 600), list: all.length > 1, price: low, high: Math.max(...prices) > low ? Math.max(...prices) : null,
      currency: clean(val(own(s, '[itemprop="priceCurrency"]')[0]), 5), out: /OutOfStock|SoldOut/i.test(own(s, '[itemprop="availability"]').map(val).join(' ')) });
  }
  return out;
}

// ------------------------------------------------------------------ what you see
const PRICE_EL = '[class*="price" i], [class*="preis" i], [data-price]';
const CARD = 'li, article, tr, [data-asin], [class*="card" i], [class*="tile" i], [class*="product-box" i], [class*="product-item" i], [class*="grid-item" i]';
// one of several cards with a price each: a list, not the product of this page
function inList(el, stop) {
  for (let c = el.closest(CARD); c && c !== stop && !c.contains(stop); c = c.parentElement?.closest(CARD)) {
    const twins = [...(c.parentElement?.children || [])].filter((x) => x !== c && x.tagName === c.tagName && x.querySelector('a[href]') && moneyIn(x.textContent));
    if (twins.length >= 2 && c.querySelector('a[href]')) return true;
  }
  return false;
}
const NOT_IT = /versand|shipping|lieferkosten|frei ab|ab .{0,12}(?:versandkosten)?frei|gratis|rabatt|sparen|spare |save |uvp|statt |instead|gutschein|coupon|mindest|minimum|monat|month|\/\s?(?:kg|g|l|m)\b|pro (?:kg|m|liter)|grundpreis|rate|leihen/i;
function belowHeading(dom) {
  const h1 = [...dom.querySelectorAll('h1')].find((x) => clean(x.textContent));
  if (!h1) return null;
  const after = (e) => !!(h1.compareDocumentPosition(e) & 4);   // Node.DOCUMENT_POSITION_FOLLOWING
  const good = (e) => after(e) && !isOldPrice(e) && !isAway(e, null) && !inList(e, h1);
  const name = clean(h1.textContent);
  let box = h1.parentElement;
  for (let k = 0; box && k < 8; k++, box = box.parentElement) {
    for (const e of box.querySelectorAll(PRICE_EL)) {
      const txt = clean(e.textContent, 120);
      if (e.querySelector(PRICE_EL) || NOT_IT.test(txt)) continue;
      const m = moneyIn(txt) || (e.hasAttribute('data-price') && money(e.getAttribute('data-price')) != null ? { price: money(e.getAttribute('data-price')), currency: '' } : null);
      if (m && good(e)) return { name, ...m };
    }
    if (box.tagName === 'BODY') break;
  }
  // no marked price: the first line with money soon after the heading
  let seen = 0;
  for (const e of dom.querySelectorAll('p, div, span, strong, b, td, dd, li, h2, h3')) {
    if (!after(e) || [...e.children].some((c) => /^(?:P|DIV|SPAN|TD|DD|LI|UL|OL|TABLE|SECTION|STRONG|B)$/.test(c.tagName) && moneyIn(c.textContent))) continue;
    const txt = clean(e.textContent, 400);
    if (!e.children.length) seen += txt.length;
    if (seen > 1500) break;
    if (txt.length > 160 || NOT_IT.test(txt)) continue;
    const m = moneyIn(txt);
    if (m && good(e)) return { name, ...m };
  }
  return null;
}
function amazonBox(dom) {
  const title = clean(dom.querySelector('#productTitle')?.textContent);
  if (!title) return null;
  for (const sel of ['#corePriceDisplay_desktop_feature_div', '#corePriceDisplay_mobile_feature_div', '#corePrice_feature_div', '#corePrice_desktop', '#apex_desktop']) {
    for (const e of dom.querySelectorAll(`${sel} .a-price`)) {
      if (isOldPrice(e, e)) continue;
      const m = moneyIn(e.querySelector('.a-offscreen')?.textContent) || moneyIn(clean(e.textContent));
      if (m) return { name: title, ...m };
    }
  }
  return { name: title };   // the product, but no price of its own ("see all offers")
}
// a page that only asks whether you are a person
export const isGate = (dom) => {
  const body = clean(dom.body?.textContent, 4000);
  return !!dom.querySelector('form[action*="validateCaptcha" i], #challenge-form, #cf-challenge-running, #px-captcha')
    || (body.length < 1500 && /captcha|are you a (?:human|robot)|bist du ein (?:mensch|roboter)|just a moment|access denied|zugriff verweigert|unusual traffic/i.test(`${dom.title} ${body}`));
};

const samePath = (a, b) => { try { const [x, y] = [new URL(a, b), new URL(b)]; return x.hostname === y.hostname && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '') && x.pathname.length > 1; } catch { return false; } };
const flat = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// → { offers: [{ name, price, currency, high, out, net, src, url }], aside: { why, name, price } | null, gate }
//   src: data (stated for machines) · box (Amazon's buying box) · list (a card of a list) · near (below the heading)
//   why: other | variant | set | accessory | used | noprice
// want: productWanted(…) or null (then the product of the page counts); cards: listedOffers of the page.
export function readOffers(html, base, want, { cards = [], all = false } = {}) {
  const dom = new DOMParser().parseFromString(String(html || ''), 'text/html');
  if (isGate(dom)) return { offers: [], aside: null, gate: true };
  const h1 = clean(dom.querySelector('h1')?.textContent);
  const meta = (p) => clean(dom.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.getAttribute('content'), 300);
  const names = (p) => [p.name, `${p.brand || ''} ${p.name}`, p.group && `${p.group} ${p.name}`, p.model];
  const fit = (p) => (p.used ? 'used' : productFit(want, names(p)));
  let stated = [...fromJsonLd(dom), ...fromMicrodata(dom)].map((p) => ({ ...p, src: 'data' }));
  const single = stated.filter((p) => !p.list);
  // the product of this page: named by its address, by its heading, or the only one
  let main = single.filter((p) => p.group);   // variants of one product
  if (!main.length) {
    const m = single.find((p) => samePath(p.url, base) && p.name) || single.find((p) => h1 && p.name && (flat(h1).includes(flat(p.name)) || flat(p.name).includes(flat(h1)))) || (single.length === 1 ? single[0] : null)
      || stated.find((p) => p.list && h1 && p.name && flat(p.name) === flat(h1));
    main = m ? [m] : [];
  }
  const box = amazonBox(dom);
  if (box) main = box.price ? [{ ...box, src: 'box' }] : [];
  const mp = money(meta('product:price:amount') || meta('og:price:amount'));
  if (!main.length && !box && mp != null) main = [{ name: h1 || meta('og:title'), price: mp, currency: meta('product:price:currency') || meta('og:price:currency'), src: 'data' }];
  main = main.map((p) => ({ ...p, name: p.name || h1 || meta('og:title') || clean(dom.title), url: '' }));
  const judged = main.map((p) => ({ p, why: fit(p) }));
  const good = judged.filter((x) => x.why === 'ok').map((x) => x.p);
  if (good.length) return { offers: [best(good.filter((p) => !p.out).length ? good.filter((p) => !p.out) : good)], aside: null };
  // the page of a sister (4 GB instead of 8 GB): the cards below are "similar products", and the row would lead to the wrong page
  const sister = judged.find((x) => x.why === 'other' && !x.p.group && h1 && flat(h1).includes(flat(x.p.name)) && otherSize(want, x.p.name));
  if (sister) return { offers: [], aside: { why: 'other', name: sister.p.name, price: sister.p.price, currency: sister.p.currency || '' } };
  // a list: only cards that are your product themselves
  const list = [...stated.filter((p) => p.list && p.name && !main.some((m) => m.name === p.name && m.price === p.price)).map((p) => { let url = ''; try { url = p.url ? new URL(p.url, base).href : ''; } catch { url = ''; } return { ...p, url, src: 'list' }; }), ...cards.map((c) => ({ ...c, name: c.title, src: 'list' }))];
  const seen = new Set();
  let hits = want ? list.filter((p) => { const k = flat(p.name); if (seen.has(k + p.price) || fit(p) !== 'ok') return false; seen.add(k + p.price); return true; }).sort((a, b) => a.price - b.price) : [];
  if (hits.length >= 4) { const mid = hits[Math.floor(hits.length / 2)].price; hits = hits.filter((p) => p.price >= mid * 0.4); }
  if (hits.length) return { offers: all ? hits : hits.slice(0, 1), aside: null };
  if (judged.length) { const { p, why } = judged.find((x) => x.why !== 'other') || judged[0]; return { offers: [], aside: { why, name: p.name, price: p.price, currency: p.currency || '' } }; }
  const near = box ? null : belowHeading(dom);
  const title = box?.name || h1 || meta('og:title') || clean(dom.title);
  const why = productFit(want, [near?.name || title, meta('og:title'), clean(dom.title)]);
  if (near && why === 'ok') return { offers: [{ ...near, src: 'near', url: '' }], aside: null };
  return { offers: [], aside: { why: why === 'ok' ? 'noprice' : why, name: title, price: near?.price ?? null, currency: near?.currency || '', product: !!box } };
}

// Prices far away from the others: { row → how many times the usual one }. "Usual" is the middle of the other prices of the
// same fetch, in a history also of the same page before. Not kept anywhere, so it changes as you hide rows.
export function oddPrices(rows, col) {
  const val = (r) => r.values?.[col];
  const rowsIn = rows.filter((r) => typeof val(r) === 'number' && val(r) > 0);
  const odd = new Map();
  const groups = new Map();
  for (const r of rowsIn) for (const k of r.at ? [`t${r.at}`, `p${r.page}`] : ['all']) groups.set(k, [...(groups.get(k) || []), r]);
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const sorted = list.map(val).sort((a, b) => a - b);
    for (const r of list) {
      const others = sorted.slice(); others.splice(others.indexOf(val(r)), 1);
      const mid = (others[Math.floor((others.length - 1) / 2)] + others[Math.ceil((others.length - 1) / 2)]) / 2;
      const f = val(r) / mid;
      if (f >= 2.5 || f <= 0.4) odd.set(r, f);
    }
  }
  return odd;
}
