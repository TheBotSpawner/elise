import type { AnyToolDefinition } from "./tools";
import { namesAList } from "../capabilities/lists";
import { NUTRITION_SIGNAL } from "../nutrition/search";

/**
 * Which tools a turn sees (ADR-025). ELISE has ~150 tools; sending all of them on every model
 * call costs ~20k input tokens and makes routing harder. A turn gets a small always-on core plus
 * the groups its message, the visible Surfaces and the recent turns point to. Nothing becomes
 * unreachable: the rest stays one `tools.more` call away (see the runtime).
 *
 * Groups are tool-name prefixes ("email", "finance"): the same names the registry uses.
 */

/** Everyday capabilities every turn keeps. */
export const CORE_GROUPS: ReadonlySet<string> = new Set([
  "ui",
  "appearance",
  "settings",
  "notifications",
  "voice",
  "connections",
  // "Activame Hábitos", "quiero registrar gastos" (a module that is off): always reachable.
  "modules",
  "planning",
  "meeting",
  "work",
  "briefs",
  "history",
  "knowledge",
  "calendar",
  "tasks",
  // Two small tools; "¿cómo va a estar esta semana?" names no keyword and must never fall to web.
  "weather",
  // "¿Cuánto falta?", "pausalo", "¿qué hora es?" name no keyword; five small tools.
  "time",
]);

/**
 * A message about public markets: tickers (2–5 capitals), stock/market words, indices. Market
 * tools are loaded for these only; "¿cuánto gasté?" is Finance, never markets.
 */
const MARKET_WORDS =
  /(?<!\p{L})(acci[oó]n(es)?|stocks?|shares?|bolsa|burs[aá]til|mercados?|markets?|cotiza\p{L}*|ticker|nasdaq|nyse|s&p|sp500|dow jones|merval|etf|[ií]ndice|index|wall street|subi[oó]|baj[oó]|cay[oó]|cerr[oó]|cierre|apertura|inversion\p{L}*|invest\p{L}*|watchlist|activos?)(?!\p{L})/iu;
/** A ticker in capitals ("AAPL", "GOOGL") ending a question or before "hoy", "en bolsa"… */
const TICKER = /(?<!\p{L})[A-Z]{2,5}(?=\s*(\?|$|,| hoy| ahora| esta| en bolsa))/u;
/** "Seguí Alphabet en mis resúmenes", "lo que sigo": following assets names no market word. */
const FOLLOWING =
  /(?<!\p{L})(segu[ií]|seguir|follow|dej[aá] de seguir|sac[aá])(?!\p{L})[^.?!]*(?<!\p{L})(res[uú]menes|resumen|brief|programados)(?!\p{L})|(?<!\p{L})(lo que sigo|what I follow)(?!\p{L})/iu;
/** "Prendé la luz", "poné el aire a 24", "apagá todo el living", "activá Modo Estudio". */
const HOME_WORDS =
  /(?<!\p{L})(luz|luces|l[aá]mpara\p{L}*|foco\p{L}*|aire( acondicionado)?|split|ventilador\p{L}*|humidificador\p{L}*|enchufe\p{L}*|tele|tv|televisor|calefacci[oó]n|termostato|persiana\p{L}*|living|dormitorio|habitaci[oó]n|cocina|ba[ñn]o|modo (estudio|cine|dormir|trabajo|lectura|fiesta)|modos?|escenas?|hogar|dispositivos?|prend[eéií]\p{L}*|apag[aáuo]\p{L}*|encend[eé]\p{L}*|light|lights|lamp|thermostat|turn (on|off)|scene)(?!\p{L})/iu;
export const HOME_SIGNAL = { test: (m: string) => HOME_WORDS.test(m) };
/**
 * "Investigá…", "buscá en internet / en la web / en Google…", "fijate en internet": the person
 * wants a web search, not ELISE's general knowledge (decided before the model, every turn).
 */
const WEB_REQUEST =
  /(?<!\p{L})(investig[aá]\p{L}*|averigu[aá]\p{L}*|busc[aá](lo|la|me)? (en|por) (internet|la web|la red|google|la internet)|fijate (en|por) (internet|la web|google)|search (the web|online|the internet)|look (it )?up online|google it|googlealo|gugleal[oa])(?!\p{L})/iu;
export const wantsWebSearch = (message: string) => WEB_REQUEST.test(message);
/**
 * "Recordá que…", "acordate que…", "tené en cuenta que…": a fact for Memory, not a reminder.
 * "Recordame / acordame / avisame…" (remind ME) never match: those are tasks.
 */
const REMEMBER_FACT =
  /(?<!\p{L})(record[aá]|recuerd[ae]|acord[aá]te|acu[eé]rdate|no te olvides|ten[eé] en cuenta|ten[eé] presente|guard[aá] en (tu )?memoria|remember)(?!\p{L}),?\s+(de\s+)?(que|that)(?!\p{L})/iu;
export const wantsToRemember = (message: string) => REMEMBER_FACT.test(message);
/**
 * A recipe or instructions to follow ("¿cómo hago un pollo al verdeo?", "paso a paso para armar…"):
 * the answer belongs on screen as a card too (decided before the model, every turn).
 */
const PRACTICAL_REQUEST =
  /(?<!\p{L})(recetas?|ingredientes|paso a paso|instrucciones (para|de)|c[oó]mo (se )?(hago|hace[ns]?|prepar\p{L}*|cocin\p{L}*|arm\p{L}*|instal\p{L}*|configur\p{L}*|mont\p{L}*|ensambl\p{L}*|reemplaz\p{L}*|cambi[oa]r?)|recipe|step by step|how (do i|to) (make|cook|build|assemble|install|set up))(?!\p{L})/iu;
export const wantsPracticalCard = (message: string) => PRACTICAL_REQUEST.test(message);

/** Holidays: the tool is in the always-on calendar group; this only brings its guidance. */
export const HOLIDAY_WORDS =
  /(?<!\p{L})(feriad\p{L}*|no laborable|fin de semana largo|finde largo|holidays?)(?!\p{L})/iu;
/**
 * Argentina's economy (ADR-094): the dollar by market, inflation, deposit rates, indicators.
 * "¿Cuánto gasté en dólares?" also matches (Finance stays loaded through its own signal).
 */
export const ECONOMY_SIGNAL =
  /(?<!\p{L})(d[oó]lar\p{L}*|blue|mep|ccl|contado con liqui\p{L}*|mayorista|cotizaci[oó]n\p{L}*|tipo de cambio|inflaci[oó]n|ipc|(sub|aument)\p{L}* (de )?(los )?precios|precios (sub|aument)\p{L}*|acumulad\p{L}*|interanual|plazos? fijos?|tasas?|tna|tea|riesgo pa[ií]s|uva|cer|le gan[eé] a la inflaci[oó]n|exchange rate|inflation)(?!\p{L})/iu;
/**
 * Supermarket prices (ADR-111): the súper, chains, a list's prices, groceries by name. "¿Cuánto
 * aumentó la leche?" also brings economy (inflation stays a separate reference).
 */
export const SHOPPING_SIGNAL =
  /(?<!\p{L})(mercado ?libre|meli|mejor precio|al mejor precio|buscame (un|una|unos|unas)|comprar(me|lo|la)?|quiero comprar|cu[aá]nto (me |te |nos |le )?(est[aá]n?|salen?|cuestan?|valen?|anda|ronda) (un|una|unos|unas|el|la|los|las)|lucas|ofertas?|en cuotas|env[ií]o (gratis|a)|vendedor confiable|conviene comprar(lo|la)?|s[uú]per|supermercados?|hiper\p{L}*|almac[eé]n|changuito|lista (de|del) (las )?(compras|s[uú]per)|mis compras|comprame|m[aá]s barat\p{L}*|d[oó]nde (me )?conviene|d[oó]nde (la |lo |las |los )?consigo|conviene comprar|compar[aá]\p{L}* (mi |la )?lista|precios? (de|del|en) (la |el |los |las )?(s[uú]per|leche|yerba|aceite|az[uú]car|harina|fideos|arroz|caf[eé]|pan|carne|pollo|huevos?|gaseosa|agua|cerveza|vino|detergente|lavandina|papel)|por (litro|kilo)|c[oó]digo de barras|coto|carrefour|jumbo|changomas|la an[oó]nima|cooperativa obrera|toledo|comod[ií]n|baje de \$|leche|yerba|aceite|az[uú]car|harina|fideos|arroz|grocer\p{L}*|supermarket)(?!\p{L})/iu;
export const MARKET_SIGNAL = {
  test: (m: string) => MARKET_WORDS.test(m) || TICKER.test(m) || FOLLOWING.test(m),
};

/** A message about places or travel (the browser also refreshes the device location for it). */
export const LOCATION_SIGNAL =
  /\b(tard[oa]\w*|ruta|c[oó]mo llego|d[oó]nde (queda|est[aá])|cerca|near\w*|mapa|maps?|direcci[oó]n|address|km|kil[oó]metros?|viaje|llegar|desde .+ hasta|caf[eé]s?|restaurant\w*|farmacias?|routes?|how long|drive|walk\w*|en auto|caminando|colectivo|subte|bondi|micro|tren|trenes|l[ií]nea|combinaci[oó]n|transbordo|parada|estaci[oó]n|ramal|me (tomo|bajo)|qu[eé] me tomo|transporte p[uú]blico|tr[aá]nsito|por ac[aá]|around here|d[oó]nde estoy|where am i|comer|cenar|almorz\w*|desayun\w*|merend\w*|ramen|sushi|pizzer\w*|parrillas?|hamburgueser\w*|helader\w*|cervecer\w*|bar|bares|boliches?|un resto|lugar(es)?|barrio|d[oó]nde (ir|salir)|eat|dinner|lunch)\b/i;

/** Weather "here" questions: the browser refreshes the device position for them too. */
export const WEATHER_HERE_SIGNAL =
  /(?<!\p{L})(llov\p{L}*|lluev\p{L}*|lluvia|clima|tiempo hace|temperatura|pron[oó]stico|fr[ií]o|calor|weather|rain\p{L}*|forecast)(?!\p{L})[^.?!]*(?<!\p{L})(ac[aá]|aqu[ií]|donde estoy|here|where i am)(?!\p{L})/iu;

/**
 * Single tools every turn keeps, outside their groups: the ones most often loaded late with
 * tools.more (one extra model round trip, ~2.5 s) in real turns — a general question for the
 * web, a route, a song, a quote. Each costs a few hundred cached tokens; the rest of their
 * group still comes with its signal (ADR-123).
 */
export const ALWAYS_TOOLS: ReadonlySet<string> = new Set([
  "web.search",
  "location.getRoute",
  // ADR-133: where to go is said in a thousand ways, and without it the question falls to the web.
  "location.searchPlaces",
  "music.play",
  "markets.getQuote",
]);

/** Words that point to a group (Spanish and English). Deliberately generous: a false positive
 * costs a few hundred tokens, a false negative an extra round trip. */
const SIGNALS: readonly [string, { test(message: string): boolean }][] = [
  [
    "email",
    /\b(e-?mails?|mails?|correos?|casilla|inbox|gmail|bandeja|remitente|respond\w*|contest\w*|reenvi\w*|forward|reply|comunicaci\w*|me escribi\w*|escribieron|intercambio|novedades de)\b/i,
  ],
  [
    "finance",
    /\b(gast\w*|plata|dinero|saldos?|balances?|finanz\w*|presupuest\w*|ingres\w*|expens\w*|budget|spend\w*|money|pesos|d[oó]lar\w*|transacci\w*|pagu[eé]|pag[oó]|cobr\w*|sueldo|salary)\b|\$/i,
  ],
  [
    "teamMessaging",
    /\b(slack|canal(es)?|channels?|threads?|hilos?|dijeron|dijo|habl[oó]|hablaron|hablamos|coment[oó]|mensajes?|mand[aá]le|escribile|avisale|reacci[oó]n|reaccion[aá]|workspace|equipo|team)\b|#[\w-]+|👍|✅/i,
  ],
  // "¿Cuál es mi último post publicado?" (ADR-114): posts live in a database.
  [
    "structured",
    /\b(base de datos|database|registros?|records?|crm|tablas?|notion|posts?|posteos?|publicad[oa]s?)\b/i,
  ],
  // Memory (ADR-107): "acordate que…", "olvidate de eso", "¿qué sabés de mí?", "¿cómo suelo…?".
  [
    "memory",
    /(?<!\p{L})(record[aá]\p{L}*|acord[aá]\p{L}*|acu[eé]rdate|olvid\p{L}*|no recuerdes|memoria|sab[eé]s de m[ií]|conoc[eé]s de m[ií]|qu[eé] sab[eé]s|suelo|sol[ií]a|prefer[ií]\p{L}*|prefiero|aprend\p{L}*|ya no es (cierto|as[ií])|eso cambi[oó]|remember|forget|about me|do i usually|learn\p{L}*)(?!\p{L})/iu,
  ],
  [
    "contexts",
    /\b(contextos?|contexts?|clientes?|clients?|secci[oó]n|section|perfil|carrera|materias?|proyectos?|projects?|poneme al d[ií]a|catch me up)\b/i,
  ],
  ["shortcuts", /\b(atajos?|shortcuts?|rutinas?|routines?|cuando (te )?diga|when i say)\b/i],
  [
    "study",
    /\b(estudi\w*|study|quiz|ex[aá]men\w*|exams?|oral|repas\w*|tomame|preguntame|practic\w*|flashcards?|parcial\w*|evaluame|consignas?|preguntas (de|del|para)|tirame (una|otra|alguna))\b/i,
  ],
  // "¿Cómo vengo con Vida saludable?" names a Vision, not the word "objetivo" (ADR-055).
  [
    "goals",
    /\b(metas?|objetivos?|goals?|visi[oó]n(es)?|visions?|logros?|c[oó]mo (vengo|voy)|how am i doing|progreso|avance)\b/i,
  ],
  ["habits", /\b(h[aá]bitos?|habits?|rachas?|streaks?|check-?in|gym|gimnasio|entren\w*)\b/i],
  // Nutrition (ADR-145): eating, drinking water, foods, calories and macros.
  ["nutrition", NUTRITION_SIGNAL],
  ["lists", /\b(listas?|lists?|compras|shopping|packing|valija|supermercado)\b/i],
  ["notes", /\b(notas?|notes?|anot\w*|apunt[aá]\w*)\b/i],
  [
    "schedules",
    /\b(program[aá]\w*|todos los d[ií]as|cada (d[ií]a|lunes|martes|mi[eé]rcoles|jueves|viernes|semana|mañana)|every (day|morning|week\w*)|morning brief|resumen (matutino|diario|del d[ií]a)|recordame cada)\b/i,
  ],
  ["location", LOCATION_SIGNAL],
  // Public markets (ADR-074): tickers, listed companies in a market context, prices, indices.
  ["markets", MARKET_SIGNAL],
  // Argentina's economy (ADR-094): dollar, inflation, deposit rates — public data, never Finance.
  ["economy", ECONOMY_SIGNAL],
  // Supermarket prices (ADR-111): public SEPA data for the person's lists and groceries.
  ["shopping", SHOPPING_SIGNAL],
  // ELISE Home (ADR-079): devices, rooms, modes, on/off — never a Finance or Knowledge question.
  ["home", HOME_SIGNAL],
  [
    "music",
    /\b(m[uú]sica|music|canci[oó]n\w*|songs?|temas?|playlists?|[aá]lbum(es)?|albums?|spotify|youtube|reproduc\w*|videos?|videoclips?|canal(es)? de youtube|youtube channels?|pon[eé]me|pas[aá] (esta|este)|siguiente canci[oó]n|paus[aá] la m[uú]sica|volumen|volume|subilo|bajalo|parlante|speaker)\b/i,
  ],
  [
    "methods",
    /\b(m[eé]todos?|methods?|procedimientos?|procedures?|a partir de ahora|de ahora en (m[aá]s|adelante)|siempre|always|from now on|next time|la pr[oó]xima vez|aprend[eé]\w*|learn|guard[aá] (esta|este) (forma|manera)|formato|plantilla|template)\b/i,
  ],
  [
    "web",
    /\b(noticias?|news|investig\w*|research|web|internet|google|[uú]ltim\w*|latest|actual\w*|precio\w*|prices?|versi[oó]n|version|qu[eé] pas[oó]|cotizaci\w*|publicaci\w*|anuncios?|listings?|ofertas?|productos?|opciones|departamentos?|alquiler\w*|en venta|comprar|usados?|cursos?|buscame|encontrame|find me|fotos?|im[aá]genes|imagen|photos?|pictures?|images?|c[oó]mo (es|son|se ve\w*)|mostrame|playas?|viaj\w*|turismo|hotel(es)?|excursi\w*|itinerario|qui[eé]n (es|era|fue)|who (is|was)|logos?|diagramas?|diagrams?|mapas?|cu[aá]l es mejor|compar\w*|empresas?|marcas?|qu[eé] (es|son|era|eran|significa) (el|la|los|las|un|una)|c[oó]mo (es|son) (el|la|los|las|un|una)|animal(es)?|insectos?|aves?|p[aá]jaros?|peces|reptiles?|ara[ñn]as?|mariposas?|polillas?|plantas?|flor(es)?|[aá]rbol(es)?|hongos?|razas?|especies?|dinosaurios?|monumentos?|edificios?|museos?|cuadros?|pinturas?|esculturas?|obras? de arte|platos? t[ií]picos?|volc[aá]n(es)?|monta[ñn]as?|cataratas?|planetas?|constelaci\w*)\b/i,
  ],
];

/**
 * The user names a database, not documents (ADR-048): "mi base de Oportunidades en Notion",
 * "la database de Proyectos", "mi CRM", "los registros de…". Then the structured source is the
 * answer's source; Knowledge search isn't offered up front (still loadable with tools.more for
 * an intentional supplement). Pages and documents ("la página de Notion que dice…") are Knowledge.
 */
const DATABASE_WORDS =
  /\b(bases? de datos|databases?|crm|tablas?|registros?|records?|filas|rows|pipeline|embudo|base de (?!conocimiento)\p{L}+|base \p{L}+ (en|de) notion)\b/iu;
const DOCUMENT_WORDS =
  /\b(p[aá]ginas?|pages?|documentos?|documents?|docs?|plantillas?|templates?|qu[eé] dice|what does .* say|escribimos|wrote|apuntes?|pdf)\b/i;

export function explicitStructured(message: string): boolean {
  return DATABASE_WORDS.test(message) && !DOCUMENT_WORDS.test(message);
}

/** Visible Surfaces keep their capability's tools at hand ("open the second email"). */
const SURFACE_GROUPS: Readonly<Record<string, string>> = {
  calendar: "calendar",
  email_list: "email",
  email_thread: "email",
  web_results: "web",
  web_source: "web",
  web_news: "web",
  web_research: "web",
  web_collection: "web",
  image_gallery: "web",
  context_overview: "contexts",
  context_proposal: "contexts",
  study_question: "study",
  study_progress: "study",
  study_summary: "study",
  shortcut: "shortcuts",
  schedule: "schedules",
  map: "location",
  place: "location",
  weather: "weather",
  market: "markets",
  economy: "economy",
  shopping: "shopping",
  home: "home",
  music: "music",
  timer: "time",
  clock: "time",
  goal: "goals",
  goals_overview: "goals",
  vision: "goals",
  team_messages: "teamMessaging",
  team_thread: "teamMessaging",
};

export interface ToolSelection {
  tools: AnyToolDefinition[];
  /** Everything else, loadable with `tools.more`. */
  rest: AnyToolDefinition[];
  groups: string[];
}

const groupOf = (t: AnyToolDefinition) => t.name.split(".")[0] ?? t.name;

export function selectTools(
  all: readonly AnyToolDefinition[],
  signals: {
    message: string;
    /** Types of the Surfaces on screen. */
    surfaceTypes?: readonly string[];
    /** Tool names used in recent turns (from their notes). */
    recentTools?: readonly string[];
    /** The active context's kind ("subject", "client"…), if any. */
    contextKind?: string | null;
    /** The user's ELISE list names: naming one brings the Lists tools ("agregalos a Compras"). */
    listNames?: readonly string[];
  },
): ToolSelection {
  const groups = new Set(CORE_GROUPS);
  for (const [g, re] of SIGNALS) if (re.test(signals.message)) groups.add(g);
  if (wantsWebSearch(signals.message)) groups.add("web");
  if (signals.listNames?.length && namesAList(signals.message, signals.listNames))
    groups.add("lists");
  for (const s of signals.surfaceTypes ?? []) if (SURFACE_GROUPS[s]) groups.add(SURFACE_GROUPS[s]);
  for (const n of signals.recentTools ?? []) groups.add(n.split(".")[0] ?? n);
  if (signals.contextKind) {
    groups.add("contexts");
    if (signals.contextKind === "subject") groups.add("study");
    else groups.add("email");
  }
  // An explicit database request goes to the database (ADR-048): structured tools in, document
  // search out of the first pass — it can be loaded on purpose, never cascaded into by default.
  const structured = explicitStructured(signals.message);
  if (structured) groups.add("structured");
  const held = (t: AnyToolDefinition) => structured && t.name === "knowledge.search";
  // Core groups first, in registry order, then the rest in registry order: the stable part of
  // the list stays a stable prefix for prompt caching.
  const always = (t: AnyToolDefinition) => CORE_GROUPS.has(groupOf(t)) || ALWAYS_TOOLS.has(t.name);
  const core = all.filter((t) => always(t) && !held(t));
  const extra = all.filter((t) => !always(t) && groups.has(groupOf(t)));
  const rest = all.filter((t) => (!groups.has(groupOf(t)) && !always(t)) || held(t));
  return { tools: [...core, ...extra], rest, groups: [...groups] };
}

const EMAIL_WORDS = SIGNALS.find(([g]) => g === "email")![1];
const KNOWLEDGE_WORDS =
  /(?<!\p{L})(conocimiento|knowledge|drive|notion|archivos?|files?|material|sub[ií]|uploaded)(?!\p{L})/iu;

/** The user asks about their email and names no document or Knowledge source. */
export function explicitEmail(message: string): boolean {
  return (
    EMAIL_WORDS.test(message) && !DOCUMENT_WORDS.test(message) && !KNOWLEDGE_WORDS.test(message)
  );
}

/** Tool names a turn's notes mention ("email.search ✓ 3 messages" → "email.search"). */
export function toolsInNotes(notes: readonly string[]): string[] {
  return notes
    .map((n) => n.split(" ")[0] ?? "")
    .filter((n) => /^[a-z][A-Za-z]*\.[A-Za-z]+$/.test(n));
}
