import type { HapticKind, HapticSensitivity } from "./types";

/**
 * Patrones hápticos intencionales (ms, alternando vibración / pausa):
 * - soft: toque breve de confirmación.
 * - warning: dos pulsos medios (obstáculo o cambio de entorno).
 * - urgent: pulsos largos y repetidos (interrupción inmediata).
 */
const BASE_PATTERNS: Record<HapticKind, number[]> = {
  soft: [35],
  warning: [140, 90, 140],
  urgent: [500, 120, 500, 120, 800],
};

const SCALE: Record<HapticSensitivity, number> = {
  baja: 0.6,
  media: 1,
  alta: 1.5,
};

export function hapticsSupported(): boolean {
  return typeof navigator !== "undefined" && "vibrate" in navigator;
}

export function buildPattern(kind: HapticKind, sensitivity: HapticSensitivity): number[] {
  const factor = SCALE[sensitivity];
  return BASE_PATTERNS[kind].map((ms, i) => (i % 2 === 0 ? Math.max(20, Math.round(ms * factor)) : ms));
}

/** Devuelve true si el dispositivo aceptó el patrón de vibración. */
export function vibrateDevice(kind: HapticKind, sensitivity: HapticSensitivity): boolean {
  if (!hapticsSupported()) return false;
  try {
    if (kind === "urgent") navigator.vibrate(0);
    return navigator.vibrate(buildPattern(kind, sensitivity));
  } catch {
    return false;
  }
}

let audioCtx: AudioContext | null = null;

/** Desbloquea el AudioContext (llamar dentro de un gesto) para el respaldo sonoro en iOS. */
export function primeAudio() {
  if (typeof window === "undefined") return;
  try {
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    audioCtx ??= new Ctor();
    if (audioCtx.state === "suspended") void audioCtx.resume();
  } catch {
    /* sin audio */
  }
}

/** Respaldo sonoro cuando no hay vibración (iOS Safari). */
export function playTone(kind: HapticKind) {
  if (!audioCtx) return;
  const ctx = audioCtx;
  const plan: Record<HapticKind, { freq: number; dur: number; gap: number; count: number }> = {
    soft: { freq: 660, dur: 0.08, gap: 0.05, count: 1 },
    warning: { freq: 880, dur: 0.15, gap: 0.1, count: 2 },
    urgent: { freq: 1200, dur: 0.3, gap: 0.1, count: 3 },
  };
  const { freq, dur, gap, count } = plan[kind];
  let t = ctx.currentTime;
  for (let i = 0; i < count; i++) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
    t += dur + gap;
  }
}
