/**
 * Food search helpers (ADR-145): USDA only speaks English, people say "palta" or "frutilla".
 * A small dictionary of everyday foods (Rioplatense first) translates the query; anything not in
 * it passes through untouched. Never used to decide that two foods are the same.
 */

const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

// Multi-word phrases first: they are matched before single words.
const PHRASES: [string, string][] = [
  ["carne picada", "ground beef"],
  ["pechuga de pollo", "chicken breast"],
  ["muslo de pollo", "chicken thigh"],
  ["dulce de leche", "dulce de leche"],
  ["queso crema", "cream cheese"],
  ["queso rallado", "parmesan cheese grated"],
  ["pan integral", "whole wheat bread"],
  ["pan blanco", "white bread"],
  ["arroz integral", "brown rice"],
  ["arroz blanco", "white rice"],
  ["aceite de oliva", "olive oil"],
  ["manteca de mani", "peanut butter"],
  ["mantequilla de mani", "peanut butter"],
  ["leche descremada", "milk nonfat"],
  ["leche entera", "milk whole"],
  ["batata", "sweet potato"],
  ["papa", "potato"],
  ["porotos negros", "black beans"],
  ["clara de huevo", "egg white"],
  ["yema de huevo", "egg yolk"],
  ["avena arrollada", "oats rolled"],
];

const WORDS: Record<string, string> = {
  palta: "avocado",
  aguacate: "avocado",
  frutilla: "strawberry",
  frutillas: "strawberries",
  fresa: "strawberry",
  fresas: "strawberries",
  manteca: "butter",
  mantequilla: "butter",
  pollo: "chicken",
  carne: "beef",
  vacuna: "beef",
  cerdo: "pork",
  pescado: "fish",
  salmon: "salmon",
  atun: "tuna",
  merluza: "hake",
  huevo: "egg",
  huevos: "eggs",
  arroz: "rice",
  fideos: "pasta",
  pasta: "pasta",
  pan: "bread",
  avena: "oats",
  leche: "milk",
  yogur: "yogurt",
  yogurt: "yogurt",
  queso: "cheese",
  manzana: "apple",
  banana: "banana",
  platano: "banana",
  naranja: "orange",
  mandarina: "tangerine",
  pera: "pear",
  uva: "grapes",
  uvas: "grapes",
  durazno: "peach",
  anana: "pineapple",
  pina: "pineapple",
  sandia: "watermelon",
  melon: "melon",
  kiwi: "kiwi",
  arandanos: "blueberries",
  tomate: "tomato",
  lechuga: "lettuce",
  zanahoria: "carrot",
  cebolla: "onion",
  zapallo: "squash",
  zapallito: "zucchini",
  calabaza: "pumpkin",
  espinaca: "spinach",
  brocoli: "broccoli",
  pepino: "cucumber",
  morron: "bell pepper",
  pimiento: "bell pepper",
  choclo: "corn",
  maiz: "corn",
  lentejas: "lentils",
  garbanzos: "chickpeas",
  porotos: "beans",
  frijoles: "beans",
  nueces: "walnuts",
  almendras: "almonds",
  mani: "peanuts",
  aceite: "oil",
  azucar: "sugar",
  miel: "honey",
  cafe: "coffee",
  te: "tea",
  harina: "flour",
  crudo: "raw",
  cruda: "raw",
  crudos: "raw",
  crudas: "raw",
  cocido: "cooked",
  cocida: "cooked",
  cocidos: "cooked",
  cocidas: "cooked",
  hervido: "boiled",
  hervida: "boiled",
  asado: "roasted",
  asada: "roasted",
  frito: "fried",
  frita: "fried",
  seco: "dry",
  seca: "dry",
  integral: "whole grain",
  descremada: "nonfat",
  descremado: "nonfat",
  entera: "whole",
  entero: "whole",
};

const STOP = new Set([
  "de",
  "del",
  "la",
  "el",
  "los",
  "las",
  "con",
  "y",
  "a",
  "al",
  "en",
  "un",
  "una",
]);

/** English for USDA, or null when nothing was translated (the query is already English). */
export function toEnglishQuery(query: string): string | null {
  let q = ` ${fold(query)} `;
  let changed = false;
  for (const [es, en] of PHRASES)
    if (q.includes(` ${es} `)) {
      q = q.replace(` ${es} `, ` ${en} `);
      changed = true;
    }
  const words = q
    .trim()
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map((w) => {
      const en = WORDS[w];
      if (en) changed = true;
      return en ?? w;
    });
  return changed ? words.join(" ") : null;
}

/** EAN-8, UPC-A (12), EAN-13, GTIN-14 or UPC-E (6–8 digits), kept as text with leading zeros. */
export function asBarcode(raw: string): string | null {
  const code = raw.replace(/[\s-]/g, "");
  return /^\d{6,14}$/.test(code) ? code : null;
}

/** Simple, explainable relevance: every query word present ranks first, then shorter names. */
export function rankByName<T extends { name: string; brand?: string | null }>(
  items: T[],
  query: string,
): T[] {
  const words = fold(query)
    .split(" ")
    .filter((w) => w.length > 1 && !STOP.has(w));
  const score = (t: T) => {
    const hay = fold(`${t.name} ${t.brand ?? ""}`);
    const hits = words.filter((w) => hay.includes(w.replace(/s$/, ""))).length;
    return hits * 1000 - hay.length;
  };
  return [...items].sort((a, b) => score(b) - score(a));
}

/** A message about eating, drinking water or nutrition: selects the tools and their guidance. */
export const NUTRITION_SIGNAL =
  /(?<!\p{L})(nutrici[oó]n|nutrition|calor[ií]as?|calories|kcal|macros?|prote[ií]nas?|protein|carbohidratos?|carbs|grasas?|fibra|fiber|diario de comidas|diario nutricional|food diary|food log|desayun\p{L}*|almorc[eé]|almorz\p{L}*|almuerzo|merend\p{L}*|merienda|cen[eé]|cenamos|cena|com[ií]|comida|comidas|comimos|ate|eaten|tom[eé] (?:agua|un|una|medio|\d)|agua|water|alimentos?|foods?|suplementos?|supplements?|scoop|porci[oó]n(?:es)?|servings?)(?!\p{L})/iu;
