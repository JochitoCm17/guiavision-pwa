import type { SpeechPriority } from "./types";

export interface SpeakOptions {
  priority?: SpeechPriority;
  rate?: number;
}

interface QueueItem {
  text: string;
  priority: SpeechPriority;
  rate: number;
}

export function truncateWords(text: string, maxWords: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!Number.isFinite(maxWords)) return clean;
  const words = clean.split(" ");
  if (words.length <= maxWords) return clean;
  return words
    .slice(0, Math.max(1, maxWords))
    .join(" ")
    .replace(/[,;:\-–]+$/, "");
}

function splitSentences(text: string): string[] {
  const parts = text.match(/[^.!?¡¿]+[.!?]?/g);
  if (!parts) return [text];
  const sentences = parts.map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
  return sentences.length > 0 ? sentences : [text];
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Motor de voz con prioridades sobre window.speechSynthesis.
 * - urgent: cancela inmediatamente lo que esté sonando y vacía la cola.
 * - high: espera su turno pero descarta mensajes pendientes obsoletos (normal/low).
 * - normal: se encola, descartando guías automáticas pendientes.
 * - low: solo se pronuncia si no hay nada hablando ni en cola (guía automática).
 * Las descripciones largas se parten en frases para poder interrumpirlas con limpieza.
 */
export class SpeechEngine {
  private synth: SpeechSynthesis | null = null;
  private queue: QueueItem[] = [];
  private current: QueueItem | null = null;
  private generation = 0;
  private watchdog: number | null = null;
  private muted = false;
  private voice: SpeechSynthesisVoice | null = null;
  private last = "";
  onSpeakingChange?: (speaking: boolean) => void;

  constructor() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      this.synth = window.speechSynthesis;
      this.pickVoice();
      this.synth.addEventListener?.("voiceschanged", this.handleVoices);
    }
  }

  private handleVoices = () => this.pickVoice();

  get supported(): boolean {
    return this.synth !== null;
  }

  get speaking(): boolean {
    return this.current !== null;
  }

  get lastSpoken(): string {
    return this.last;
  }

  private pickVoice() {
    if (!this.synth) return;
    const voices = this.synth.getVoices();
    const spanish = voices.filter((v) => v.lang.toLowerCase().startsWith("es"));
    const rank = (v: SpeechSynthesisVoice) => {
      const l = v.lang.toLowerCase().replace("_", "-");
      let score = 0;
      if (l === "es-mx" || l === "es-us" || l === "es-419") score += 3;
      else if (l === "es-es") score += 2;
      else score += 1;
      if (v.localService) score += 2;
      return score;
    };
    this.voice = spanish.sort((a, b) => rank(b) - rank(a))[0] ?? null;
  }

  /** Debe llamarse dentro de un gesto del usuario para desbloquear TTS en iOS/Safari. */
  unlock() {
    if (!this.synth) return;
    try {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      this.synth.speak(u);
    } catch {
      /* sin soporte */
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) this.stop();
  }

  isMuted(): boolean {
    return this.muted;
  }

  speak(text: string, options: SpeakOptions = {}) {
    if (!this.synth) return;
    const priority = options.priority ?? "normal";
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return;
    // Silenciar apaga todo salvo alertas urgentes de seguridad.
    if (this.muted && priority !== "urgent") return;

    this.last = clean;
    const rate = clamp(options.rate ?? 1, 0.5, 2.5);
    const items: QueueItem[] = splitSentences(clean).map((s) => ({ text: s, priority, rate }));

    switch (priority) {
      case "urgent":
        this.interrupt();
        this.queue = items;
        window.setTimeout(() => this.pump(), 40);
        return;
      case "high":
        this.queue = this.queue.filter((i) => i.priority === "urgent" || i.priority === "high");
        this.queue.push(...items);
        break;
      case "normal":
        this.queue = this.queue.filter((i) => i.priority !== "low");
        this.queue.push(...items);
        break;
      case "low":
        if (this.current || this.queue.length > 0) return;
        this.queue.push(...items);
        break;
    }
    this.pump();
  }

  /** Cancela todo lo que esté sonando o pendiente. */
  stop() {
    this.interrupt();
    this.queue = [];
    this.onSpeakingChange?.(false);
  }

  private interrupt() {
    this.generation++;
    this.clearWatchdog();
    this.current = null;
    try {
      this.synth?.cancel();
    } catch {
      /* noop */
    }
  }

  private clearWatchdog() {
    if (this.watchdog !== null) {
      window.clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }

  private pump() {
    if (!this.synth || this.current) return;
    const item = this.queue.shift();
    if (!item) {
      this.onSpeakingChange?.(false);
      return;
    }
    this.current = item;
    const gen = ++this.generation;

    const utterance = new SpeechSynthesisUtterance(item.text);
    utterance.lang = this.voice?.lang ?? "es-ES";
    if (this.voice) utterance.voice = this.voice;
    utterance.rate = item.rate;
    utterance.pitch = 1;
    utterance.volume = 1;

    const done = () => {
      if (gen !== this.generation) return;
      this.clearWatchdog();
      this.current = null;
      this.pump();
    };
    utterance.onend = done;
    utterance.onerror = done;

    const words = item.text.split(/\s+/).length;
    this.watchdog = window.setTimeout(() => {
      if (gen !== this.generation) return;
      try {
        this.synth?.cancel();
      } catch {
        /* noop */
      }
      this.generation++;
      this.current = null;
      this.pump();
    }, (words * 650 + 3500) / item.rate);

    this.onSpeakingChange?.(true);
    try {
      this.synth.resume();
      this.synth.speak(utterance);
    } catch {
      done();
    }
  }

  dispose() {
    this.stop();
    this.synth?.removeEventListener?.("voiceschanged", this.handleVoices);
  }
}
