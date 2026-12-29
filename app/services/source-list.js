// The sources of the research as one list (0.57.0): each stands once, by subject, with a tick for "Learn" and one for
// "Papers" where it has something to give. learn: its id in LEARN_SOURCES, papers: its id in SOURCES ('web': SearXNG).
// via: 'fetcher' or 'helper', what it needs besides the browser.
export const SOURCE_LIST = [
  { id: 'all', rows: [
    { name: 'Wikipedia', learn: 'wikipedia', what: { en: 'overview in a few sentences', de: 'Überblick in wenigen Sätzen' } },
    { name: 'Wikibooks', learn: 'wikibooks', what: { en: 'textbooks and courses', de: 'Lehrbücher und Kurse' } },
    { name: 'Open Library', learn: 'openlibrary', what: { en: 'books to read or borrow', de: 'Bücher zum Lesen oder Leihen' } },
    { name: 'OERSI', learn: 'oersi', via: 'fetcher', what: { en: 'free course material', de: 'freies Lehrmaterial' } },
    { name: 'OpenAlex', learn: 'openalex', papers: 'openalex', what: { en: 'reviews, books, papers', de: 'Reviews, Bücher, Paper' } },
    { name: 'DOAB', learn: 'doab', papers: 'doab', what: { en: 'open access books', de: 'Open-Access-Bücher' } },
    { name: 'Crossref', papers: 'crossref', what: { en: 'every DOI, published versions', de: 'alle DOIs, veröffentlichte Fassungen' } },
    { name: 'Semantic Scholar', papers: 's2', what: { en: 'links to free PDFs', de: 'Links zu freien PDFs' } },
    { name: 'DOAJ', papers: 'doaj', what: { en: 'open access journals', de: 'Open-Access-Zeitschriften' } },
    { name: 'DNB', papers: 'dnb', what: { en: 'dissertations from Germany', de: 'Dissertationen aus Deutschland' } },
  ] },
  { id: 'physics', rows: [
    { name: 'nLab', learn: 'nlab', papers: 'nlab', via: 'fetcher', what: { en: 'definitions and proofs', de: 'Definitionen und Beweise' } },
    { name: 'INSPIRE', learn: 'inspire', papers: 'inspire', what: { en: 'high energy physics', de: 'Hochenergiephysik' } },
    { name: 'arXiv', learn: 'arxiv', papers: 'arxiv', via: 'fetcher', what: { en: 'lecture notes, preprints', de: 'Skripte, Preprints' } },
    { name: 'Physics Stack Exchange', learn: 'physicsse', what: { en: 'questions with answers', de: 'Fragen mit Antworten' } },
  ] },
  { id: 'care', rows: [
    { name: 'Europe PMC', learn: 'europepmc', papers: 'europepmc', what: { en: 'reviews, all of PubMed', de: 'Reviews, ganz PubMed' } },
    { name: 'OpenStax', learn: 'openstax', what: { en: 'textbooks, also on nursing', de: 'Lehrbücher, auch zur Pflege' } },
    { name: 'NCBI Bookshelf', learn: 'bookshelf', what: { en: 'StatPearls and handbooks', de: 'StatPearls und Handbücher' } },
  ] },
  { id: 'web', rows: [
    { name: 'GitHub', learn: 'github', what: { en: 'code and examples', de: 'Code und Beispiele' } },
    { name: 'SearXNG', learn: 'web', papers: 'web', via: 'helper', what: { en: 'the web', de: 'das Netz' } },
  ] },
];
