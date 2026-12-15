/**
 * Wake phrase (ADR-017 §7-8): an allowlisted phrase that wakes a sleeping voice session.
 * Detection runs on the device (the browser's local speech recognition); this module only
 * decides, from a recognized text, whether it was the wake phrase — strictly — and what came
 * after it ("Elise, Morning Brief" → "Morning Brief").
 */

import { soundSimilarity } from "../lexicon";

export const WAKE_PHRASES = ["elise", "hey_elise", "oye_elise", "liz"] as const;
export type WakePhrase = (typeof WAKE_PHRASES)[number];

/** How each phrase is said, plus the close spellings a recognizer produces for it. */
const FORMS: Record<WakePhrase, { lead: string[] | null; name: string[] }> = {
  elise: { lead: null, name: ["elise", "elis", "elisse", "eliss", "elize", "elice"] },
  hey_elise: { lead: ["hey", "ey", "hei"], name: ["elise", "elis", "elisse", "elize", "elice"] },
  oye_elise: { lead: ["oye"], name: ["elise", "elis", "elisse", "elize", "elice"] },
  liz: { lead: null, name: ["liz", "lis", "liss"] },
};

/** How the phrase reads in the UI and in the recognizer's biasing list. */
export const WAKE_LABELS: Record<WakePhrase, string> = {
  elise: "Elise",
  hey_elise: "Hey Elise",
  oye_elise: "Oye Elise",
  liz: "Liz",
};

/** Courtesy words allowed before a bare name ("ok Elise", "hola Elise"). */
const SOFT_LEAD = new Set(["ok", "okay", "hey", "ey", "oye", "hola", "che"]);

/** Recognizer confidence below this is ignored (when the recognizer reports one at all). */
export const WAKE_MIN_CONFIDENCE = 0.5;

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export interface WakeMatch {
  matched: boolean;
  /** What the user said after the wake phrase, as recognized ("Morning Brief"). */
  remainder: string;
}

/**
 * ADR-109: the name said over ELISE's own reply. The capture can begin with what's left of her
 * voice (echo cancellation is never perfect), so the transcript may read "…de la noche. Elise,
 * ¿va a llover?". The detector already heard the word open what the person said; here it is
 * found anywhere and what follows it is the request. Only for interruptions — a normal wake
 * still needs the name first (matchWake).
 */
export function findWake(text: string, phrase: WakePhrase): WakeMatch {
  const words = [...text.normalize("NFC").matchAll(/[\p{L}\p{N}]+/gu)];
  const names = FORMS[phrase].name;
  // The last mention: anything of hers before it is echo; the person's request comes after.
  for (let i = words.length - 1; i >= 0; i--) {
    if (!names.includes(fold(words[i]![0]))) continue;
    const w = words[i]!;
    const rest = text
      .normalize("NFC")
      .slice(w.index! + w[0].length)
      .replace(/^[\s,.:;!¡?¿-]+/, "")
      .trim();
    return { matched: true, remainder: rest };
  }
  return { matched: false, remainder: "" };
}

/**
 * ADR-130: what the transcription of a capture says about a wake candidate. Nothing else starts a
 * conversation: a silent or unreadable capture is not a call, whatever the detector heard. Over
 * her reply the name may come after her own voice (findWake); otherwise it must open (matchWake).
 */
export function wakeVerdict(
  text: string | null,
  overReply: boolean,
): { kind: "call"; remainder: string } | { kind: "not_a_call" } | { kind: "unread" } {
  if (text === null) return { kind: "unread" };
  const m = overReply ? findWake(text, "elise") : matchWake(text, "elise");
  if (!m.matched && !overReply) {
    const loose = heardName(text);
    if (loose !== null) return { kind: "call", remainder: loose };
  }
  return m.matched ? { kind: "call", remainder: m.remainder } : { kind: "not_a_call" };
}

/**
 * The wake phrase must open the utterance (or be all of it): "Elise", "ok Elise, …",
 * "Hey Elise …". The name in the middle of a sentence ("le dije a Elise que…") never wakes.
 */
export function matchWake(
  text: string,
  phrase: WakePhrase,
  confidence: number | null = null,
): WakeMatch {
  const none = { matched: false, remainder: "" };
  if (confidence !== null && confidence > 0 && confidence < WAKE_MIN_CONFIDENCE) return none;
  const tokens = [...fold(text).matchAll(/[a-z0-9ñ]+/g)];
  if (!tokens.length) return none;
  const form = FORMS[phrase];
  let i = 0;
  if (form.lead) {
    if (!form.lead.includes(tokens[0]![0])) return none;
    i = 1;
  } else if (SOFT_LEAD.has(tokens[0]![0]) && tokens.length > 1) i = 1;
  const name = tokens[i];
  if (!name || !form.name.includes(name[0])) return none;
  // Folding changes lengths, so cut the original text after the same number of words.
  const words = [...text.normalize("NFC").matchAll(/[\p{L}\p{N}]+/gu)];
  const last = words[i];
  const rest = last
    ? text
        .normalize("NFC")
        .slice(last.index! + last[0].length)
        .replace(/^[\s,.:;!¡?¿-]+/, "")
        .trim()
    : "";
  return { matched: true, remainder: rest };
}

/**
 * The detector already heard the name; the transcription only confirms it opens the utterance.
 * Speech-to-text spells it many ways ("Elisa", "Ellis", "Alice", "Lise", "El ise"): the first word
 * (or the first two together) sounding like it is enough. Mid-sentence still never counts.
 * Returns what came after it, or null.
 */
function heardName(text: string): string | null {
  const words = [...text.normalize("NFC").matchAll(/[\p{L}\p{N}]+/gu)];
  let i = words.length > 1 && SOFT_LEAD.has(fold(words[0]![0])) ? 1 : 0;
  const one = words[i]?.[0] ?? "";
  const two = one + (words[i + 1]?.[0] ?? "");
  // Doubled letters are spelling, not sound: "Ellis" is "Elis".
  const like = (w: string) =>
    w.length >= 4 && soundSimilarity(w.replace(/(.)\1+/gu, "$1"), "elise") >= 0.75;
  if (!like(one)) {
    if (one.length > 3 || !words[i + 1] || !like(two)) return null;
    i += 1;
  }
  const last = words[i]!;
  return text
    .normalize("NFC")
    .slice(last.index! + last[0].length)
    .replace(/^[\s,.:;!¡?¿-]+/, "")
    .trim();
}
