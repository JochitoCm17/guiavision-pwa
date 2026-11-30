"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BigButton, linkButtonClass } from "@/components/ui";
import { useContextEngine } from "@/hooks/useContextEngine";
import { useGeoTrip } from "@/hooks/useGeoTrip";
import { useGestures } from "@/hooks/useGestures";
import { useVoiceCommands } from "@/hooks/useVoiceCommands";
import { parseCommand } from "@/lib/commands";
import {
  initSession,
  listAnnotations,
  loadProfile,
  saveClip,
  syncPendingTrips,
  LOCAL_SESSION,
  type Session,
} from "@/lib/repository";
import {
  DEFAULT_PREFS,
  type Annotation,
  type AnalyzeMode,
  type AnalyzeResponse,
  type MotionState,
  type ProfilePrefs,
  type SpeechPriority,
  type VoiceCommand,
} from "@/lib/types";

const AUTO_GUIDE_INTERVAL_MS = 7000;
const REPEAT_SUPPRESS_MS = 30_000;
const ALERT_COOLDOWN_MS = 15_000;

const MOTION_LABEL: Record<MotionState, string> = {
  QUIETO: "Quieto",
  CAMINANDO: "Caminando",
  ALERTA_BRUSCA: "¡Alerta brusca!",
};

function normalizeText(t: string) {
  return t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, "")
    .trim();
}

export default function GuideApp() {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [prefs, setPrefs] = useState<ProfilePrefs>(DEFAULT_PREFS);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [autoGuide, setAutoGuide] = useState(true);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);
  const [listeningUi, setListeningUi] = useState(false);

  const busyRef = useRef(false);
  const lastAutoRef = useRef<{ text: string; t: number }>({ text: "", t: 0 });
  const lastAutoAtRef = useRef(0);
  const lastAlertAtRef = useRef(0);
  const motionHandlerRef = useRef<(next: MotionState, prev: MotionState) => void>(() => undefined);

  const engine = useContextEngine({
    prefs,
    onMotionChange: (next, prev) => motionHandlerRef.current(next, prev),
  });
  const voice = useVoiceCommands();

  const geo = useGeoTrip({
    session,
    active: engine.started && session !== null,
    annotations,
    onNear: (a) => {
      engine.vibrate("warning");
      engine.speak(`Aviso del tutor: ${a.message}`, "high", { unlimited: true });
    },
  });

  /* Los callbacks de temporizadores/gestos leen siempre la última versión de estas funciones. */
  const fnRef = useRef<{
    analyze: (mode: AnalyzeMode) => Promise<void>;
    describe: () => void;
    requestHelp: () => Promise<void>;
    toggleMute: () => void;
    runCommand: (c: VoiceCommand) => void;
    voiceCommand: () => Promise<void>;
  } | null>(null);

  /* ----------------------------- Inicialización ---------------------------- */

  const refreshRemote = useCallback(async (s: Session) => {
    const [profile, notes] = await Promise.all([loadProfile(s), listAnnotations(s)]);
    setPrefs({
      voice_rate: profile.voice_rate,
      detail_level: profile.detail_level,
      haptic_sensitivity: profile.haptic_sensitivity,
    });
    setAnnotations(notes);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await initSession();
      if (cancelled) return;
      setSession(s);
      await refreshRemote(s);
      void syncPendingTrips(s);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshRemote]);

  // Si el tutor cambió anotaciones o preferencias, se recargan al volver a la app.
  useEffect(() => {
    if (!session) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshRemote(session);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [session, refreshRemote]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  /* ----------------------------- Análisis de escena ------------------------- */

  const analyze = async (mode: AnalyzeMode) => {
    const manual = mode !== "guia";
    if (busyRef.current) {
      if (manual) engine.speak("Analizando, un momento.", "normal");
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (manual) engine.speak("Sin conexión. No puedo analizar la imagen.", "high");
      return;
    }
    const frame = engine.captureFrame();
    if (!frame) {
      if (manual) engine.speak("La cámara todavía no está lista.", "high");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const pos = geo.positionRef.current;
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: frame,
          mimeType: "image/jpeg",
          context: {
            motion: engine.motionRef.current,
            detail: prefs.detail_level,
            mode,
            location: pos ? { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy } : null,
          },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `Error ${res.status}`);
      }
      const data = (await res.json()) as AnalyzeResponse;

      if (mode === "guia" && data.urgency === "info") {
        const norm = normalizeText(data.text);
        const prev = lastAutoRef.current;
        const now = Date.now();
        if (norm === prev.text && now - prev.t < REPEAT_SUPPRESS_MS) return;
        lastAutoRef.current = { text: norm, t: now };
      }

      const priority: SpeechPriority =
        data.urgency === "peligro" ? "urgent" : data.urgency === "aviso" ? "high" : mode === "guia" ? "low" : "normal";
      if (data.urgency === "peligro") engine.vibrate("urgent");
      else if (data.urgency === "aviso") engine.vibrate("warning");
      else if (manual) engine.vibrate("soft");

      engine.speak(data.text, priority, { maxWords: data.maxWords });

      if (data.urgency !== "info") {
        geo.addEvent(data.urgency === "peligro" ? "obstaculo" : "cambio_entorno", data.text);
      }
    } catch (e) {
      if (manual) {
        engine.speak("No pude analizar la escena. Intente de nuevo.", "high");
      }
      console.warn("[GuíaVisión] analyze:", e instanceof Error ? e.message : e);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const captureEventClip = async (reason: string, eventId?: string) => {
    const clip = await engine.recordClip(10);
    if (!clip) return null;
    const saved = await saveClip(session ?? LOCAL_SESSION, clip.blob, {
      reason,
      durationMs: clip.durationMs,
    });
    if (eventId) geo.updateEvent(eventId, { clip_id: saved.id, clip_path: saved.remotePath });
    return saved;
  };

  const describe = () => {
    if (!engine.started) {
      engine.speak("Primero active GuíaVisión.", "normal");
      return;
    }
    void analyze("describir");
  };

  const requestHelp = async () => {
    if (!engine.started) {
      engine.speak("Primero active GuíaVisión.", "normal");
      return;
    }
    engine.vibrate("urgent");
    engine.speak("Pidiendo ayuda. Grabo diez segundos y describo su entorno.", "urgent", { unlimited: true });
    const ev = geo.addEvent("ayuda", "El usuario pidió ayuda");
    const clipPromise = captureEventClip("ayuda", ev?.id);
    await analyze("ayuda");
    const saved = await clipPromise;
    engine.vibrate("soft");
    engine.speak(saved ? "Clip de ayuda guardado." : "No se pudo guardar el clip.", "normal");
  };

  const toggleMute = () => {
    if (engine.muted) {
      engine.setMuted(false);
      engine.speak("Voz activada.", "normal");
    } else {
      engine.speak("Voz silenciada. Las alertas urgentes seguirán sonando.", "normal", { unlimited: true });
      window.setTimeout(() => engine.setMuted(true), 2800);
    }
    engine.vibrate("soft");
  };

  const runCommand = (cmd: VoiceCommand) => {
    switch (cmd) {
      case "describir":
        describe();
        break;
      case "ayuda":
        void requestHelp();
        break;
      case "silenciar":
        if (!engine.muted) toggleMute();
        break;
      case "hablar":
        if (engine.muted) toggleMute();
        else engine.speak("La voz ya está activa.", "normal");
        break;
      case "repetir":
        engine.repeatLast();
        break;
      case "ahorro_on":
        engine.setSaver(true);
        engine.speak("Ahorro de pantalla activado.", "normal");
        break;
      case "ahorro_off":
        engine.setSaver(false);
        engine.speak("Pantalla encendida.", "normal");
        break;
      case "guia_on":
        setAutoGuide(true);
        engine.speak("Guía automática activada.", "normal");
        break;
      case "guia_off":
        setAutoGuide(false);
        engine.speak("Guía automática desactivada.", "normal");
        break;
      case "tutor":
        engine.speak("Abriendo modo tutor.", "normal");
        router.push("/tutor");
        break;
      case "detener":
        stopAll();
        break;
      default:
        engine.speak("No entendí. Diga: describir, ayuda, silencio o guía automática.", "normal", { unlimited: true });
    }
  };

  const voiceCommand = async () => {
    engine.vibrate("soft");
    if (!voice.supported) {
      // Sin reconocimiento de voz: el mantener presionado alterna el silencio.
      toggleMute();
      return;
    }
    engine.stopSpeaking();
    setListeningUi(true);
    const heard = await voice.listen();
    setListeningUi(false);
    if (!heard) {
      engine.speak("No te escuché.", "normal");
      return;
    }
    runCommand(parseCommand(heard));
  };

  useEffect(() => {
    fnRef.current = { analyze, describe, requestHelp, toggleMute, runCommand, voiceCommand };
  });

  /* ------------------------- Reacción a movimiento brusco ------------------- */

  useEffect(() => {
    motionHandlerRef.current = (next) => {
      if (next !== "ALERTA_BRUSCA") return;
      const now = Date.now();
      if (now - lastAlertAtRef.current < ALERT_COOLDOWN_MS) return;
      lastAlertAtRef.current = now;
      engine.vibrate("urgent");
      engine.speak("¡Alto! Movimiento brusco.", "urgent", { unlimited: true });
      const ev = geo.addEvent("alerta_brusca", "Movimiento brusco detectado");
      void captureEventClip("alerta_brusca", ev?.id);
      window.setTimeout(() => void fnRef.current?.analyze("describir"), 1800);
    };
  });

  /* ---------------------------- Guía automática ----------------------------- */

  useEffect(() => {
    if (!engine.started || !autoGuide) return;
    const id = window.setInterval(() => {
      if (document.hidden || busyRef.current) return;
      if (engine.motionRef.current !== "CAMINANDO") return;
      if (Date.now() - lastAutoAtRef.current < AUTO_GUIDE_INTERVAL_MS) return;
      lastAutoAtRef.current = Date.now();
      void fnRef.current?.analyze("guia");
    }, 1000);
    return () => window.clearInterval(id);
  }, [engine.started, autoGuide, engine.motionRef]);

  /* --------------------------------- Gestos --------------------------------- */

  const gestures = useGestures({
    onDoubleTap: () => fnRef.current?.describe(),
    onLongPress: () => void fnRef.current?.voiceCommand(),
  });

  /* ------------------------------ Inicio / parada --------------------------- */

  const startAll = async () => {
    const result = await engine.start();
    engine.vibrate("soft");
    if (!result.camera) {
      engine.speak("No se pudo activar la cámara. Revise los permisos.", "high", { unlimited: true });
      return;
    }
    engine.speak(
      "GuíaVisión activo. Toque dos veces en cualquier parte para describir. Mantenga presionado para dar una orden de voz.",
      "normal",
      { unlimited: true },
    );
  };

  function stopAll() {
    engine.speak("GuíaVisión detenido.", "normal");
    window.setTimeout(() => engine.stop(), 1500);
  }

  /* --------------------------------- Render --------------------------------- */

  const alertMessage =
    engine.lastMessage && (engine.lastMessage.priority === "urgent" || engine.lastMessage.priority === "high")
      ? engine.lastMessage
      : null;
  const motionClass =
    engine.motion === "ALERTA_BRUSCA"
      ? "border-red-500 bg-red-800 text-white"
      : engine.motion === "CAMINANDO"
        ? "border-yellow-300 bg-yellow-300 text-black"
        : "border-white bg-black text-white";
  const gpsLabel =
    geo.geoState === "tracking"
      ? `GPS ±${Math.round(geo.position?.accuracy ?? 0)} m`
      : geo.geoState === "searching"
        ? "GPS buscando"
        : geo.geoState === "error"
          ? "GPS sin permiso"
          : "GPS apagado";

  return (
    <main
      {...gestures}
      aria-label="GuíaVisión, asistente de movilidad"
      className="relative flex min-h-dvh touch-manipulation select-none flex-col gap-4 bg-black p-4 pb-10 text-white"
    >
      <h1 className="text-center text-4xl font-black tracking-tight text-yellow-300">GuíaVisión</h1>

      {/* Regiones en vivo: alertas asertivas y estado cortés para lectores de pantalla */}
      <div role="alert" aria-live="assertive" aria-atomic="true" className="sr-only">
        {alertMessage ? <span key={alertMessage.id}>{alertMessage.text}</span> : null}
      </div>
      <div role="status" aria-live="polite" className="sr-only">
        {engine.started
          ? `Estado: ${MOTION_LABEL[engine.motion]}. ${engine.recording ? "Grabando clip. " : ""}${busy ? "Analizando escena. " : ""}`
          : "GuíaVisión detenido."}
      </div>

      {/* Vista previa de cámara (decorativa; el análisis se hace en segundo plano) */}
      <video
        ref={engine.videoRef}
        playsInline
        muted
        autoPlay
        aria-hidden="true"
        tabIndex={-1}
        className={
          engine.started
            ? "h-40 w-full rounded-2xl border-4 border-yellow-300 bg-black object-cover"
            : "pointer-events-none absolute h-px w-px opacity-0"
        }
      />

      {!engine.started ? (
        <section aria-label="Inicio" className="flex flex-1 flex-col justify-center gap-6">
          <p className="text-center text-2xl font-semibold leading-snug text-white">
            Asistente de movilidad que complementa su bastón blanco. Necesita acceso a la cámara, sensores de movimiento y
            ubicación.
          </p>
          <BigButton
            variant="primary"
            onClick={() => void startAll()}
            aria-label="Activar GuíaVisión. Solicita permisos de cámara, movimiento y ubicación."
            className="min-h-[140px] text-3xl"
          >
            Activar GuíaVisión
          </BigButton>
          <Link href="/tutor" className={linkButtonClass("ghost")} aria-label="Abrir panel del modo tutor o familiar">
            Modo tutor / familiar
          </Link>
          {engine.cameraError ? (
            <p role="alert" className="rounded-xl border-4 border-red-500 p-4 text-xl font-bold text-white">
              {engine.cameraError}
            </p>
          ) : null}
        </section>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" aria-hidden="true">
            <span className={`rounded-full border-4 px-4 py-2 text-lg font-extrabold uppercase ${motionClass}`}>
              {MOTION_LABEL[engine.motion]}
            </span>
            <span className="rounded-full border-2 border-white px-3 py-2 text-base font-bold">{gpsLabel}</span>
            <span className="rounded-full border-2 border-white px-3 py-2 text-base font-bold">
              {online ? "En línea" : "Sin conexión"}
            </span>
            {engine.recording ? (
              <span className="rounded-full border-4 border-red-500 bg-red-800 px-3 py-2 text-base font-extrabold">
                ● Grabando
              </span>
            ) : null}
            {busy ? (
              <span className="rounded-full border-2 border-yellow-300 px-3 py-2 text-base font-bold text-yellow-300">
                Analizando…
              </span>
            ) : null}
            {listeningUi ? (
              <span className="rounded-full border-4 border-yellow-300 bg-yellow-300 px-3 py-2 text-base font-extrabold text-black">
                Escuchando…
              </span>
            ) : null}
          </div>

          {engine.motionSupported === false ? (
            <p className="text-lg font-semibold text-yellow-300">
              Sensores de movimiento no disponibles: la guía automática no se activará al caminar.
            </p>
          ) : null}
          {engine.cameraError ? (
            <p role="alert" className="rounded-xl border-4 border-red-500 p-3 text-xl font-bold">
              {engine.cameraError}
            </p>
          ) : null}

          <p
            aria-hidden="true"
            className="min-h-[96px] rounded-2xl border-2 border-zinc-500 p-4 text-3xl font-extrabold leading-tight text-yellow-300"
          >
            {engine.lastMessage?.text ?? "Toque dos veces para describir la escena."}
          </p>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <BigButton
              variant="primary"
              onClick={describe}
              aria-label="Describir la escena actual. También puede tocar dos veces en cualquier parte de la pantalla."
              className="min-h-[120px] md:col-span-2"
            >
              Describir escena
            </BigButton>
            <BigButton
              variant="danger"
              onClick={() => void requestHelp()}
              aria-label="Pedir ayuda. Graba un clip de diez segundos y describe su entorno."
            >
              Pedir ayuda
            </BigButton>
            <BigButton
              aria-pressed={autoGuide}
              onClick={() => {
                setAutoGuide((v) => !v);
                engine.speak(autoGuide ? "Guía automática desactivada." : "Guía automática activada.", "normal");
                engine.vibrate("soft");
              }}
              aria-label={`Guía automática al caminar: ${autoGuide ? "activada" : "desactivada"}. Toque para cambiar.`}
              hint={autoGuide ? "Activada" : "Desactivada"}
            >
              Guía automática
            </BigButton>
            <BigButton
              aria-pressed={engine.muted}
              onClick={toggleMute}
              aria-label={`Voz: ${engine.muted ? "silenciada" : "activada"}. Toque para cambiar. Las alertas urgentes siguen sonando.`}
              hint={engine.muted ? "Silenciada" : "Activada"}
            >
              Voz
            </BigButton>
            <BigButton
              onClick={() => {
                engine.setSaver(true);
                engine.speak("Ahorro de pantalla activado.", "normal");
              }}
              aria-label="Activar ahorro de pantalla: pantalla negra para ahorrar batería. La guía sigue funcionando."
            >
              Ahorro de pantalla
            </BigButton>
            <Link href="/tutor" className={linkButtonClass("ghost")} aria-label="Abrir panel del modo tutor o familiar">
              Modo tutor
            </Link>
            <BigButton variant="ghost" onClick={stopAll} aria-label="Detener GuíaVisión y apagar la cámara">
              Detener
            </BigButton>
          </div>

          <p className="text-center text-lg font-semibold text-zinc-200">
            Doble toque en cualquier parte: describir. Mantener presionado: {voice.supported ? "comando de voz" : "silenciar"}.
          </p>
        </>
      )}

      {/* Modo ahorro de pantalla: negro puro, la cámara y los sensores siguen activos */}
      {engine.saver ? (
        <div
          role="region"
          aria-label="Modo ahorro de pantalla activo"
          className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-black p-6"
        >
          <p className="mt-10 text-center text-2xl font-bold text-yellow-300">
            Ahorro activo{engine.motion === "ALERTA_BRUSCA" ? ": ¡ALERTA!" : ""}
            <br />
            <span className="text-xl font-semibold text-white">Doble toque: describir. Mantener: voz.</span>
          </p>
          <button
            type="button"
            onClick={() => {
              engine.setSaver(false);
              engine.speak("Pantalla encendida.", "normal");
            }}
            aria-label="Salir del ahorro de pantalla"
            className="min-h-[120px] w-full rounded-2xl border-4 border-yellow-300 bg-black text-3xl font-extrabold uppercase text-yellow-300"
          >
            Salir del ahorro
          </button>
        </div>
      ) : null}
    </main>
  );
}
