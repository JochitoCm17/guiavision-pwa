"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  0: RecognitionAlternative;
  length: number;
}
interface RecognitionEvent {
  results: ArrayLike<RecognitionResult>;
}
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionCtor = new () => RecognitionLike;

function getCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Reconocimiento de voz de una sola frase (comandos). Si no existe, `supported` es false. */
export function useVoiceCommands() {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<RecognitionLike | null>(null);

  useEffect(() => {
    setSupported(getCtor() !== null);
    return () => recognitionRef.current?.abort();
  }, []);

  const listen = useCallback((): Promise<string | null> => {
    const Ctor = getCtor();
    if (!Ctor) return Promise.resolve(null);
    recognitionRef.current?.abort();

    return new Promise<string | null>((resolve) => {
      const rec = new Ctor();
      recognitionRef.current = rec;
      rec.lang = "es-ES";
      rec.interimResults = false;
      rec.continuous = false;
      rec.maxAlternatives = 3;
      let transcript = "";
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        setListening(false);
        resolve(transcript.trim() || null);
      };
      const timeout = window.setTimeout(() => {
        try {
          rec.stop();
        } catch {
          finish();
        }
      }, 7000);
      rec.onresult = (e) => {
        const parts: string[] = [];
        for (let i = 0; i < e.results.length; i++) {
          const res = e.results[i];
          for (let j = 0; j < res.length; j++) parts.push((res as unknown as RecognitionAlternative[])[j].transcript);
        }
        transcript = parts.join(" ");
      };
      rec.onerror = finish;
      rec.onend = finish;
      try {
        setListening(true);
        rec.start();
      } catch {
        finish();
      }
    });
  }, []);

  const cancel = useCallback(() => {
    recognitionRef.current?.abort();
    setListening(false);
  }, []);

  return { supported, listening, listen, cancel };
}
