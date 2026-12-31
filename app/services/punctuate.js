// Punctuation for the device's own recognition (0.59.4, ENTE: "Satzzeichen … auch zu erkennen, was ich gerade frage").
// Safari hands over bare words: Apple's recogniser could set full stops and commas, but Safari does not switch that on
// and gives a web app no way to. So Loom sets them itself, on this device, without a model and without a download, from
// two things: where you paused (the marker PAUSE between the words) and how the sentence is built ("kannst du …" asks,
// "…, weil …" takes a comma). It hears no melody: a question only your voice marks ("du kommst morgen") stays a
// statement; Whisper, which listens to the recording, can do that.
//
// Rather too few marks than wrong ones. Words are never added, dropped or moved, so word n stays word n (speech.js
// relies on that to show the moving words lighter). Text that comes with marks of its own is left alone.
//
// For Python readers: split at the pauses, decide "." or "?" per piece, put commas before a few conjunctions, join.
export const PAUSE = '\uE000';
const set = (s) => new Set(s.split(/\s+/).filter(Boolean));
const bare = (w) => String(w || '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

const DE = {
  // a sentence does not end on these, however long you think after them
  open: set(`und oder aber sondern denn weil dass ob wenn als wie also der die das den dem des ein eine einen einem einer eines
    mein meine meinen dein deine kein keine keinen im in am an auf aus bei beim mit nach von vom vor zu zum zur für über unter
    um ohne durch gegen bis ich wir ist sind war sehr ganz so noch zwischen sowie bzw beziehungsweise äh ähm`),
  // … and does not start with these: what follows belongs to what was said
  joins: set('und oder sowie dass weil sodass obwohl sondern ob bevor'),
  lead: set('und aber also ja nein okay ok hey so oder gut naja na'),
  asks: set('was wer wen wem wo wann warum wieso weshalb wie woher wohin womit wofür wozu worum wodurch wovon woran'),
  which: /^welche[rsnm]?$/,
  much: set('viel viele vielen lange oft weit groß hoch schnell gut teuer spät schwer warm kalt genau stark tief breit dick'),
  dangling: set('und oder aber dass weil ob wenn der die den dem ein eine einen einem einer mit für im in zum zur'),
  verbs: set(`ist sind bist seid war warst waren wäre wären hat hast haben habt hatte hattest hatten hätte kann kannst können könnt
    könnte könntest könnten soll sollst sollen sollte sollten will willst wollen wollte muss musst müssen müsste müssten darf darfst
    dürfen wird wirst werden würde würdest würden mag magst möchte möchtest gibt gibt's gab geht gehen ging macht machst machen
    mache kommt kommst kommen heißt bedeutet funktioniert funktionieren klappt läuft steht stehen liegt liegen passiert braucht
    brauchst brauchen brauche weiß weißt sagt sagst meinst denkst findest hältst siehst sieht nimmst nehmen kostet dauert fehlt
    passt reicht hält gehört stimmt bleibt finde bekomme kriege mach`),
  // verb first, then who it is about: a question ("kannst du", "ist das"). Left out on purpose: "muss ich", "habe ich",
  // "müssen wir", "hätte ich" (notes to yourself and conditions start like that)
  first: {
    kann: 'ich er sie es man das der die', kannst: 'du', können: 'wir sie die', könnt: 'ihr', könntest: 'du', könnten: 'wir sie',
    könnte: 'man er sie es das', ist: 'das es er sie der die da hier dein deine mein meine', sind: 'das sie die wir da', bist: 'du', seid: 'ihr',
    war: 'das es er sie der die', warst: 'du', hat: 'er sie es das der die man jemand', hast: 'du', habt: 'ihr', haben: 'wir sie die',
    soll: 'ich er sie es das man der die', sollen: 'wir sie', willst: 'du', wollt: 'ihr', darf: 'ich man er sie', darfst: 'du', dürfen: 'wir',
    musst: 'du', wird: 'das es er sie der die', wirst: 'du', würdest: 'du', magst: 'du', möchtest: 'du', gibt: 'es', "gibt's": '*',
    geht: 'das es', funktioniert: 'das es der die', klappt: 'das es', macht: 'das es er sie', machst: 'du', kommst: 'du', kommt: 'er sie das da',
    brauchst: 'du', weißt: 'du', meinst: 'du', denkst: 'du', findest: 'du', siehst: 'du', glaubst: 'du', kennst: 'du', heißt: 'das', gehst: 'du', nimmst: 'du', passt: 'das es',
  },
  tags: [['oder'], ['oder', 'nicht'], ['nicht', 'wahr'], ['oder', 'was']],
  comma(w, i) {
    const x = w[i]; const p = w[i - 1]; const n = w[i + 1];
    if (!n || !p) return false;
    if (['weil', 'obwohl', 'sondern', 'sodass'].includes(x)) return !set('und oder aber nur auch vor allem eben gerade').has(p);
    if (x === 'dass') return !set('und oder so ohne als auf anstatt statt bis außer kaum nur').has(p);
    if (x === 'ob') return !set('und oder als egal aber').has(p);
    if (x === 'wenn') return !set('und oder aber als auch nur immer selbst außer wie also besonders vor eben gerade dass weil').has(p);
    if (x === 'aber') return set('ich du er wir man ihr dann wenn').has(n) && !set('und oder').has(p) && !set('ist sind war hat habe bin').has(p);
    return false;
  },
};
const EN = {
  open: set('and or but because that if as than so the a an my your his her our their in on at of to for with from by about into i we is are was were very not um uh'),
  joins: set('and or because that if'),
  lead: set('and but so well okay ok hey yes no or'),
  asks: set('what who whom whose where when why how'),
  which: /^which$/,
  much: set('many much long often far big high fast good late hard deep'),
  dangling: set('and or but because if the a an with for in of to'),
  verbs: set("is are was were am do does did can could should would will has have had may might isn't aren't don't doesn't didn't can't won't"),
  first: Object.fromEntries("is are was were do does did can could should would will has have am isn't aren't don't doesn't didn't can't won't".split(' ')
    .map((v) => [v, 'i you he she it we they this that there the my your'])),
  tags: [['right'], ['or', 'not']],
  comma: (w, i) => w[i] === 'but' && set('i you he she it we they then').has(w[i + 1]) && !!w[i - 1],
};
for (const L of [DE, EN]) for (const k of Object.keys(L.first)) L.first[k] = set(L.first[k]);

// does this piece ask? keys: the bare words of the piece
function question(L, keys, last) {
  const n = keys.length;
  if (last && n >= 4 && L.tags.some((tg) => tg.every((x, i) => keys[n - tg.length + i] === x))) return true;
  if (n > 25) return false;   // too long to be one question; its end says nothing about its start
  let i = 0;
  while (i < 3 && i < n - 2 && L.lead.has(keys[i])) i += 1;
  const [a, b] = [keys[i], keys[i + 1]];
  if (!b) return false;
  if (L.first[a]?.has(b) || L.first[a]?.has('*')) return true;
  if (L.asks.has(a) && L.verbs.has(b)) return true;
  // "wie lange dauert", "welche Karte passt": the verb comes a little later, but not at the very end ("wie groß das ist")
  if (!L.much.has(b) && !L.which.test(a)) return false;
  if (a !== 'wie' && a !== 'how' && !L.which.test(a)) return false;
  if (L.verbs.has(keys[i + 2])) return true;
  return !!keys[i + 4] && !L.open.has(keys[i + 2]) && L.verbs.has(keys[i + 3]);
}
const upper = (w) => w.replace(/\p{L}/u, (c) => c.toUpperCase());

// text: words, PAUSE between two of them where you paused. open: you still speak, the last sentence is not over yet.
export function punctuate(text, { lang = 'de', open = false } = {}) {
  const raw = String(text || '').split(/\s+/).filter(Boolean);
  const words = raw.filter((x) => x !== PAUSE);
  const plain = words.join(' ');
  if (!words.length || /[.,;:!?…](\s|$)/.test(plain)) return plain;
  const L = String(lang).startsWith('en') ? EN : DE;
  const keys = words.map(bare);
  // the pauses that end a sentence
  const cuts = [];
  let n = 0; let from = 0;
  for (const x of raw) {
    if (x !== PAUSE) { n += 1; continue; }
    if (n - from < 3 || n >= words.length || L.open.has(keys[n - 1]) || L.joins.has(keys[n])) continue;
    cuts.push(n);
    from = n;
  }
  const out = [...words];
  let start = 0;
  for (const end of [...cuts, words.length]) {
    const last = end === words.length;
    const piece = keys.slice(start, end);
    for (let i = 1; i < piece.length; i++) if (L.comma(piece, i)) out[start + i - 1] += ',';
    const asks = question(L, piece, last);
    if (!last || !open) {
      // a word or two alone ("Milch", "Schleifpapier 120") is an entry, not a sentence; nor does "… und" end one
      const whole = piece.length >= 4 || cuts.length > 0;
      if (asks) out[end - 1] += '?';
      else if (whole && !(last && L.dangling.has(piece[piece.length - 1]))) out[end - 1] += '.';
      if (asks && last) for (const tg of L.tags) if (piece.length > tg.length + 1 && tg.every((x, i) => piece[piece.length - tg.length + i] === x)) { const at = end - tg.length - 1; if (!/[,.?]$/.test(out[at])) out[at] += ','; break; }
    }
    if (cuts.length > 0 || piece.length >= 4 || asks) out[start] = upper(out[start]);
    start = end;
  }
  return out.join(' ');
}
