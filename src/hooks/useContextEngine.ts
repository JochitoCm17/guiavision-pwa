"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SpeechEngine, truncateWords } from "@/lib/speech";
import { playTone, primeAudio, vibrateDevice } from "@/lib/haptics";
import type { HapticKind, MotionState, ProfilePrefs, SpeechPriority } from "@/lib/types";

/* Umbrales de clasificación de movimiento (m/s²) */
const GRAVITY = 9.80665;
const WINDOW_MS = 1500; // ventana deslizante de muestras
const EVAL_EVERY_MS = 200;
const WALK_MEAN = 0.7; // aceleración media sostenida que indica marcha
const JERK_PEAK = 22; // pico (~2 g) que indica movimiento brusco / caída / golpe
const ALERT_HOLD_MS = 3000;
const WALK_HOLD_MS = 2000; // histéresis: tarda en volver a QUIETO
const WALKING_MAX_WORDS = 6;

export type CameraState = "idle" | "starting" | "active" | "error";
export type MotionPermission = "unknown" | "granted" | "denied" | "unsupported";

export interface EngineOptions {
  prefs: ProfilePrefs;
  onMotionChange?: (next: MotionState, prev: MotionState) => void;
}

export interface SpeakExtras {
  /** Límite de palabras explícito (se combina con el límite de 6 palabras al caminar). */
  maxWords?: number;
  /** Ignora cualquier límite (p. ej. avisos del tutor). */
  unlimited?: boolean;
}

export interface SpokenMessage {
  id: number;
  text: string;
  priority: SpeechPriority;
}

export interface RecordedClip {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

interface Sample {
  t: number;
  dev: number;
}

function pickRecorderMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c));
}

function cameraErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Permiso de cámara denegado. Actívelo en los ajustes del navegador.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No se encontró ninguna cámara.";
    case "NotReadableError":
    case "TrackStartError":
      return "La cámara está siendo usada por otra aplicación.";
    default:
      return "No se pudo activar la cámara.";
  }
}

export function useContextEngine({ prefs, onMotionChange }: EngineOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speechRef = useRef<SpeechEngine | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const recordingRef = useRef(false);

  const motionRef = useRef<MotionState>("QUIETO");
  const samplesRef = useRef<Sample[]>([]);
  const lastEvalRef = useRef(0);
  const lastWalkRef = useRef(-Infinity);
  const alertUntilRef = useRef(0);
  const motionEventsSeenRef = useRef(false);
  const motionListenerRef = useRef<((e: DeviceMotionEvent) => void) | null>(null);
  const startedRef = useRef(false);
  const messageSeqRef = useRef(0);

  const prefsRef = useRef(prefs);
  const onMotionChangeRef = useRef(onMotionChange);

  const [started, setStarted] = useState(false);
  const [cameraState, setCameraState] = useState<CameraState>("idle");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [motion, setMotion] = useState<MotionState>("QUIETO");
  const [motionPermission, setMotionPermission] = useState<MotionPermission>("unknown");
  const [motionSupported, setMotionSupported] = useState<boolean | null>(null);
  const [saver, setSaver] = useState(false);
  const [muted, setMutedState] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [lastMessage, setLastMessage] = useState<SpokenMessage | null>(null);

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    onMotionChangeRef.current = onMotionChange;
  }, [onMotionChange]);

  /* ------------------------------- Voz ------------------------------- */

  useEffect(() => {
    if (typeof window === "undefined") return;
    const engine = new SpeechEngine();
    engine.onSpeakingChange = setSpeaking;
    speechRef.current = engine;
    return () => {
      engine.dispose();
      speechRef.current = null;
    };
  }, []);

  const speak = useCallback((text: string, priority: SpeechPriority = "normal", extras: SpeakExtras = {}) => {
    const engine = speechRef.current;
    if (!engine) return;
    const walking = motionRef.current !== "QUIETO";
    const base = prefsRef.current.voice_rate;
    // Caminando: voz más rápida y frases de máximo 6 palabras. Quieto: ritmo pausado y detallado.
    const rate = walking ? Math.min(2, base * 1.2) : Math.max(0.5, base * 0.95);
    const cap = extras.unlimited
      ? Infinity
      : Math.min(extras.maxWords ?? Infinity, walking ? WALKING_MAX_WORDS : Infinity);
    const finalText = truncateWords(text, cap);
    if (!finalText) return;
    engine.speak(finalText, { priority, rate });
    messageSeqRef.current += 1;
    setLastMessage({ id: messageSeqRef.current, text: finalText, priority });
  }, []);

  const stopSpeaking = useCallback(() => {
    speechRef.current?.stop();
  }, []);

  const repeatLast = useCallback(() => {
    const last = speechRef.current?.lastSpoken;
    if (last) speak(last, "normal", { unlimited: true });
  }, [speak]);

  const setMuted = useCallback((value: boolean) => {
    speechRef.current?.setMuted(value);
    setMutedState(value);
  }, []);

  /* ------------------------------ Háptica ----------------------------- */

  const vibrate = useCallback((kind: HapticKind) => {
    const ok = vibrateDevice(kind, prefsRef.current.haptic_sensitivity);
    if (!ok) playTone(kind); // iOS u otros sin vibración: respaldo sonoro
  }, []);

  /* ----------------------------- Movimiento --------------------------- */

  const handleMotion = useCallback((e: DeviceMotionEvent) => {
    const now = performance.now();
    let dev: number | null = null;
    const lin = e.acceleration;
    const g = e.accelerationIncludingGravity;
    if (lin && lin.x !== null && lin.y !== null && lin.z !== null) {
      dev = Math.hypot(lin.x, lin.y, lin.z);
    } else if (g && g.x !== null && g.y !== null && g.z !== null) {
      dev = Math.abs(Math.hypot(g.x, g.y, g.z) - GRAVITY);
    }
    if (dev === null) return;
    motionEventsSeenRef.current = true;

    const samples = samplesRef.current;
    samples.push({ t: now, dev });
    while (samples.length > 0 && now - samples[0].t > WINDOW_MS) samples.shift();

    if (now - lastEvalRef.current < EVAL_EVERY_MS) return;
    lastEvalRef.current = now;

    let sum = 0;
    let peak = 0;
    for (const s of samples) {
      sum += s.dev;
      if (s.dev > peak) peak = s.dev;
    }
    const mean = sum / samples.length;

    if (peak >= JERK_PEAK) alertUntilRef.current = now + ALERT_HOLD_MS;
    let next: MotionState;
    if (now < alertUntilRef.current) {
      next = "ALERTA_BRUSCA";
    } else {
      if (mean >= WALK_MEAN) lastWalkRef.current = now;
      next = now - lastWalkRef.current < WALK_HOLD_MS ? "CAMINANDO" : "QUIETO";
    }

    const prev = motionRef.current;
    if (next !== prev) {
      motionRef.current = next;
      setMotion(next);
      onMotionChangeRef.current?.(next, prev);
    }
  }, []);

  const startMotion = useCallback(async () => {
    if (typeof window === "undefined" || !("DeviceMotionEvent" in window)) {
      setMotionPermission("unsupported");
      setMotionSupported(false);
      return;
    }
    // iOS 13+ exige permiso explícito dentro de un gesto del usuario.
    const DME = window.DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    if (typeof DME.requestPermission === "function") {
      try {
        const result = await DME.requestPermission();
        if (result !== "granted") {
          setMotionPermission("denied");
          setMotionSupported(false);
          return;
        }
      } catch {
        setMotionPermission("denied");
        setMotionSupported(false);
        return;
      }
    }
    setMotionPermission("granted");
    if (motionListenerRef.current) window.removeEventListener("devicemotion", motionListenerRef.current);
    motionListenerRef.current = handleMotion;
    window.addEventListener("devicemotion", handleMotion);
    window.setTimeout(() => {
      if (startedRef.current) setMotionSupported(motionEventsSeenRef.current);
    }, 3000);
  }, [handleMotion]);

  const stopMotion = useCallback(() => {
    if (typeof window === "undefined") return;
    if (motionListenerRef.current) {
      window.removeEventListener("devicemotion", motionListenerRef.current);
      motionListenerRef.current = null;
    }
    samplesRef.current = [];
    motionRef.current = "QUIETO";
    setMotion("QUIETO");
  }, []);

  /* ------------------------------- Cámara ----------------------------- */

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    const v = videoRef.current;
    if (v) v.srcObject = null;
  }, []);

  const startCamera = useCallback(async (): Promise<boolean> => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraState("error");
      setCameraError("Este navegador no permite usar la cámara (se requiere HTTPS).");
      return false;
    }
    releaseStream();
    setCameraState("starting");
    setCameraError(null);
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, max: 30 },
          },
          audio: false,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "OverconstrainedError") {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw err;
        }
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play().catch(() => undefined);
      }
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        setCameraState("error");
        setCameraError("La cámara se desconectó.");
      });
      setCameraState("active");
      return true;
    } catch (err) {
      setCameraState("error");
      setCameraError(cameraErrorMessage(err));
      return false;
    }
  }, [releaseStream]);

  const captureFrame = useCallback((maxDim = 640, quality = 0.6): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return null;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * scale);
    const h = Math.round(video.videoHeight * scale);
    const canvas = (canvasRef.current ??= document.createElement("canvas"));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const comma = dataUrl.indexOf(",");
    return comma >= 0 ? dataUrl.slice(comma + 1) : null;
  }, []);

  /* ----------------------- Wake Lock (pantalla encendida) -------------- */

  const acquireWakeLock = useCallback(async () => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    try {
      wakeLockRef.current = await navigator.wakeLock.request("screen");
    } catch {
      /* el navegador puede rechazarlo (batería baja, pestaña oculta) */
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    void wakeLockRef.current?.release().catch(() => undefined);
    wakeLockRef.current = null;
  }, []);

  /* --------------------- Clips por evento (MediaRecorder) -------------- */

  /** Graba un clip corto bajo demanda (por defecto 10 s). No hay streaming continuo hacia la nube. */
  const recordClip = useCallback(async (seconds = 10): Promise<RecordedClip | null> => {
    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === "undefined" || recordingRef.current) return null;
    const mimeType = pickRecorderMime();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 1_000_000,
      });
    } catch {
      return null;
    }
    recordingRef.current = true;
    setRecording(true);
    const chunks: Blob[] = [];
    const startedAt = Date.now();

    return new Promise<RecordedClip | null>((resolve) => {
      const finish = () => {
        recordingRef.current = false;
        setRecording(false);
        const type = recorder.mimeType || mimeType || "video/webm";
        const blob = new Blob(chunks, { type });
        resolve(blob.size > 0 ? { blob, mimeType: type, durationMs: Date.now() - startedAt } : null);
      };
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = finish;
      recorder.onerror = () => {
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {
          finish();
        }
      };
      recorder.start(1000);
      window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, seconds * 1000);
    });
  }, []);

  /* ------------------------ Ciclo de vida público ---------------------- */

  const start = useCallback(async (): Promise<{ camera: boolean }> => {
    if (typeof window === "undefined") return { camera: false };
    // Todo lo síncrono primero: iOS exige que estas llamadas ocurran dentro del gesto.
    primeAudio();
    speechRef.current?.unlock();
    startedRef.current = true;
    setStarted(true);
    const motionPromise = startMotion();
    const camera = await startCamera();
    await motionPromise;
    await acquireWakeLock();
    return { camera };
  }, [acquireWakeLock, startCamera, startMotion]);

  const stop = useCallback(() => {
    startedRef.current = false;
    setStarted(false);
    stopMotion();
    releaseStream();
    releaseWakeLock();
    speechRef.current?.stop();
    setCameraState("idle");
    setSaver(false);
  }, [releaseStream, releaseWakeLock, stopMotion]);

  // Recupera cámara y wake lock al volver a la pestaña.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !startedRef.current) return;
      const live = streamRef.current?.getVideoTracks().some((t) => t.readyState === "live");
      if (!live) void startCamera();
      void acquireWakeLock();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [acquireWakeLock, startCamera]);

  // Limpieza total al desmontar.
  useEffect(() => {
    return () => {
      startedRef.current = false;
      if (typeof window !== "undefined" && motionListenerRef.current) {
        window.removeEventListener("devicemotion", motionListenerRef.current);
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      void wakeLockRef.current?.release().catch(() => undefined);
    };
  }, []);

  return {
    videoRef,
    motionRef,
    started,
    cameraState,
    cameraError,
    motion,
    motionPermission,
    motionSupported,
    saver,
    setSaver,
    muted,
    setMuted,
    speaking,
    recording,
    lastMessage,
    start,
    stop,
    speak,
    stopSpeaking,
    repeatLast,
    vibrate,
    captureFrame,
    recordClip,
  };
}

export type ContextEngine = ReturnType<typeof useContextEngine>;
