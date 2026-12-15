import { VOICE_LIMITS } from "./providers";

/**
 * Turn taking for continuous voice (ADR-017 §2-3), pure and testable without a microphone.
 * The browser feeds it audio levels; it decides when the user started, paused, finished, or
 * talked over ELISE. Every threshold lives here.
 */

export const VOICE_TURN = {
  tickMs: 50,
  /**
   * The room's noise floor is measured once per session, while arming (before "listening"),
   * never at the start of each utterance: a turn that starts right after ELISE speaks must
   * not be measured as "noise".
   */
  calibrateMs: 400,
  /** Of the calibration frames, this quantile is the floor (speech starting early is ignored). */
  floorQuantile: 0.25,
  /** A floor above this is someone talking, not a room. */
  maxFloor: 0.02,
  /** Quiet frames nudge the floor this much (slow adaptation to the room). */
  floorAdapt: 0.02,
  minThreshold: 0.012,
  floorFactor: 2.5,
  /** Voiced time before a pause can end the turn. */
  minSpeechMs: 250,
  /**
   * A pause this long starts a provisional transcription of what was said so far (ADR-036), so
   * the transcript is ready when the turn ends.
   */
  snapshotPauseMs: 450,
  /** ADR-131: silence that ends a turn, whatever was said (owner's rule: at least 2 s)… */
  endSilenceMs: 2_000,
  /** …and one that sounds unfinished ("y", "pero", "the", a comma). Conservative on purpose. */
  unfinishedSilenceMs: 2_400,
  /**
   * …and one that asked for something without saying what ("agregame por favor", "buscame"):
   * the person is still thinking of it. Cutting there was the worst interruption (2026-11-15).
   */
  openRequestSilenceMs: 4_000,
  /** Nothing said for this long: the utterance ends empty. */
  noSpeechMs: 8_000,
  maxUtteranceMs: VOICE_LIMITS.maxUtteranceMs,
  /**
   * Listening this long with nobody speaking (counted from the end of ELISE's reply) puts the
   * session to sleep: the mic closes on its own, no tap needed (owner's decision, 2026-10-28).
   */
  sleepAfterMs: 8_000,
  barge: {
    /** While ELISE speaks, this long estimates how much of her voice leaks into the mic. */
    calibrateMs: 600,
    /** User speech must last this long over the predicted echo. */
    holdMs: 280,
    margin: 0.02,
    echoFactor: 2.5,
    floorFactor: 3,
  },
} as const;

export type TurnSignal = "speech_start" | "pause" | "resumed" | "end" | "no_speech" | null;

/** What the provisional transcript says about the phrase so far (null: nothing yet). */
export type EndVerdict = "complete" | "unfinished" | "open_request" | null;

/**
 * One utterance's turn detection. `frame()` takes the input RMS every tick and returns at
 * most one signal. `verdict()` (from the provisional transcript) lengthens the silence that ends
 * the turn when the phrase sounds cut off.
 */
export class TurnDetector {
  private start = -1;
  private floor = 0;
  private voicedMs = 0;
  private lastVoice = -1;
  private speaking = false;
  private paused = false;
  private done = false;
  private verdictNow: EndVerdict = null;
  private calibrated = false;
  private resumed = false;
  private samples: number[] = [];

  constructor(
    private readonly cfg: typeof VOICE_TURN = VOICE_TURN,
    /**
     * `floor`: the session's calibrated floor — listening starts at once, with no deaf
     * window. `resumed` (barge-in): the user is already talking, so the turn counts as started.
     */
    known?: { floor: number; resumed?: boolean },
  ) {
    if (known) {
      this.calibrated = true;
      this.floor = known.floor;
      if (known.resumed) {
        this.resumed = true;
        this.speaking = true;
        this.voicedMs = cfg.minSpeechMs;
      }
    }
  }

  /** The calibrated noise floor (kept for a later barge-in). */
  get noiseFloor() {
    return this.floor;
  }

  /** Voiced time so far (ms). */
  get voiced() {
    return this.voicedMs;
  }

  get heard() {
    return this.voicedMs >= this.cfg.minSpeechMs;
  }

  verdict(v: EndVerdict) {
    this.verdictNow = v;
  }

  /** The verdict the turn ended with (telemetry: which rule cut it). */
  get endVerdict(): EndVerdict {
    return this.verdictNow;
  }

  /** When the user's voice was last heard (the real end of speech), or -1. */
  get lastVoiceAt() {
    return this.lastVoice;
  }

  frame(rms: number, now: number): TurnSignal {
    if (this.done) return null;
    if (this.start < 0) {
      this.start = now;
      // A resumed turn is mid-speech: its silence counts from now.
      if (this.resumed) this.lastVoice = now;
    }
    const elapsed = now - this.start;
    if (!this.calibrated) {
      if (elapsed < this.cfg.calibrateMs) {
        this.samples.push(rms);
        return null;
      }
      this.floor = calibrateFloor(this.samples, this.cfg);
      this.calibrated = true;
    }
    const threshold = Math.max(this.cfg.minThreshold, this.floor * this.cfg.floorFactor);
    // Only clearly quiet frames adapt the floor, slowly: speech never raises it.
    if (!this.speaking && rms < threshold * 0.6)
      this.floor += (rms - this.floor) * this.cfg.floorAdapt;
    if (rms > threshold) {
      this.voicedMs += this.cfg.tickMs;
      this.lastVoice = now;
      if (!this.speaking && this.voicedMs >= this.cfg.tickMs * 2) {
        this.speaking = true;
        return "speech_start";
      }
      if (this.paused) {
        this.paused = false;
        return "resumed";
      }
      return null;
    }
    if (elapsed >= this.cfg.maxUtteranceMs) return this.finish("end");
    if (!this.heard) return elapsed >= this.cfg.noSpeechMs ? this.finish("no_speech") : null;
    const silence = now - this.lastVoice;
    const needed =
      this.verdictNow === "open_request"
        ? this.cfg.openRequestSilenceMs
        : this.verdictNow === "unfinished"
          ? this.cfg.unfinishedSilenceMs
          : this.cfg.endSilenceMs;
    if (silence >= needed) return this.finish("end");
    if (!this.paused && silence >= this.cfg.snapshotPauseMs) {
      this.paused = true;
      return "pause";
    }
    return null;
  }

  private finish(signal: "end" | "no_speech"): TurnSignal {
    this.done = true;
    return signal;
  }
}

/**
 * The room's floor from calibration frames: a low quantile (someone already talking in part
 * of the window doesn't count), capped (a "floor" louder than a quiet room is speech).
 */
export function calibrateFloor(samples: number[], cfg: typeof VOICE_TURN = VOICE_TURN): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const q = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * cfg.floorQuantile))]!;
  return Math.min(q, cfg.maxFloor);
}

const UNFINISHED_WORDS = new Set(
  // Spanish: conjunctions, prepositions, articles, fillers.
  (
    "y e o u ni pero que de del la el los las un una unos unas con para por en a al como porque " +
    "entonces este esta eh em mm mmm o sea si cuando donde mi mis tu tus su sus le les lo me se " +
    "muy mas más tambien también hasta desde sobre entre sin " +
    // English.
    "and or but the a an to of for with in on at because so um uh er like my your his her their " +
    "is are was if when that which who about from into than then also"
  ).split(" "),
);

/**
 * The transcript sounds cut off mid-sentence: it ends on a word that needs a continuation, a
 * comma, or a filler. No psychology — only the last word.
 */
export function looksUnfinished(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t) return false;
  if (/[.!?¿¡]$/.test(t)) return false;
  if (/[,;:…-]$/.test(t) || t.endsWith("...")) return true;
  const last = t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-zñ0-9']+/)
    .filter(Boolean)
    .at(-1);
  return last ? UNFINISHED_WORDS.has(last) : false;
}

/**
 * The provisional transcript is a whole phrase: it ends like a sentence (the recognizer's
 * punctuation) on a word that doesn't ask for more, and it has at least two words. Anything
 * else waits the normal silence — a fast end is only for what clearly sounds finished.
 */
export function looksComplete(text: string): boolean {
  const t = text.trim();
  if (!/[.!?]$/.test(t) || t.endsWith("...")) return false;
  const bare = t.replace(/[.!?]+$/, "");
  if (bare.split(/\s+/).filter(Boolean).length < 2) return false;
  return !looksUnfinished(bare);
}

/**
 * A request that hasn't said what yet: "Agregame, por favor.", "Elise, buscame", "necesito".
 * Only the verb (with its pronoun) and courtesy words — anything more is the request itself.
 */
const OPEN_REQUEST =
  /^(?:(?:elise|eli|che|bueno|dale|ok|hola)[\s,.]+)*(?:(?:agrega|anota|agenda|recorda|busca|pone|pasa|manda|crea|suma|deci|conta|mostra|abri|escribi)(?:me|le|les|nos|melo|mela)|necesito|quiero|podrias|podes|add|remind me|find|show me|send|create|i need|i want)(?:[\s,.]+(?:por favor|porfa|elise|eli|please))*[\s,.!?]*$/;

/**
 * "Agregame 40,73 dólares neozelandeses": an amount with nothing about what it is yet. The
 * person is about to say it ("…de nafta", "…que gasté en el súper"); cutting there was the
 * interruption of 2026-12-15.
 */
const AMOUNT_ONLY =
  /^(?:(?:elise|eli|che|bueno|dale|ok)[\s,.]+)*(?:agrega|anota|suma|carga|pone|registra)(?:me|le|nos)?[\s,.]+(?:[\d.,]+|punto|coma|con|y|mil|millones?|dolares?|pesos?|euros?|reales?|usd|ars|nzd|eur|neozelandeses?|americanos?|argentinos?|uruguayos?|chilenos?|[\s,.$])+[\s,.!?]*$/;

export function isOpenRequest(text: string): boolean {
  const t = text.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  return OPEN_REQUEST.test(t) || (/\d/.test(t) && AMOUNT_ONLY.test(t));
}

/** The provisional transcript's verdict on the phrase so far. */
export function endVerdict(text: string): EndVerdict {
  const t = text.trim();
  if (isOpenRequest(t)) return "open_request";
  // A trailing ellipsis is a cut phrase even when the recognizer closes it ("…de Magic de...?").
  if (/(?:\.\.\.|…)[.!?]*$/.test(t)) return "unfinished";
  // Recognizers close even a cut phrase with a period or a question mark ("…que me digas y.",
  // "…un mazo de cartas de?"): look past it.
  if (looksUnfinished(t) || looksUnfinished(t.replace(/[.!?]+$/, ""))) return "unfinished";
  return looksComplete(text) ? "complete" : null;
}

/**
 * Barge-in while ELISE speaks (ADR-017 §3): the mic hears both her (through the speakers,
 * reduced by echo cancellation) and possibly the user. During calibration it learns how much
 * of her output reaches the mic; afterwards only input clearly above that predicted echo, held
 * for a moment, counts as the user talking. Headphones make the coupling ~0.
 */
export class BargeInDetector {
  private start = -1;
  private ratios: number[] = [];
  private coupling = 0;
  private floor = 0;
  private floorN = 0;
  private heldMs = 0;

  constructor(private readonly cfg = VOICE_TURN.barge) {}

  frame(mic: number, out: number, now: number): boolean {
    if (this.start < 0) this.start = now;
    if (now - this.start < this.cfg.calibrateMs) {
      if (out > 0.01) this.ratios.push(mic / out);
      else {
        this.floor = (this.floor * this.floorN + mic) / ++this.floorN;
      }
      return false;
    }
    // The typical leak (median), not the worst frame: echo cancellation leaks most in the first
    // instants of playback, and the maximum of that transient set a bar no voice ever cleared —
    // talking over ELISE didn't interrupt her.
    if (this.ratios.length) {
      const sorted = [...this.ratios].sort((a, b) => a - b);
      this.coupling = sorted[Math.floor(sorted.length / 2)]!;
      this.ratios = [];
    }
    const predicted = this.coupling * out * this.cfg.echoFactor;
    const threshold = Math.max(this.floor * this.cfg.floorFactor, this.cfg.margin) + predicted;
    this.heldMs = mic > threshold ? this.heldMs + VOICE_TURN.tickMs : 0;
    return this.heldMs >= this.cfg.holdMs;
  }
}

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length > 1);

/**
 * A transcript that is mostly what ELISE just said is her own voice leaking back, not the
 * user: dropped instead of being answered.
 */
export function isSelfEcho(transcript: string, spokenRecently: string, minWords = 2): boolean {
  const said = words(transcript);
  if (said.length < minWords) return false;
  const spoken = new Set(words(spokenRecently));
  if (!spoken.size) return false;
  const overlap = said.filter((w) => spoken.has(w)).length / said.length;
  return overlap >= 0.7;
}
