"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { BigButton, Card, inputClass, smallButtonClass } from "@/components/ui";
import type { DetailLevel, HapticSensitivity, Profile } from "@/lib/types";
import { buildPattern, vibrateDevice } from "@/lib/haptics";

interface Props {
  profile: Profile | null;
  onSave: (patch: {
    display_name: string | null;
    voice_rate: number;
    detail_level: DetailLevel;
    haptic_sensitivity: HapticSensitivity;
  }) => Promise<void>;
}

export default function SettingsTab({ profile, onSave }: Props) {
  const [name, setName] = useState("");
  const [rate, setRate] = useState(1);
  const [detail, setDetail] = useState<DetailLevel>("normal");
  const [haptic, setHaptic] = useState<HapticSensitivity>("media");
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!profile) return;
    setName(profile.display_name ?? "");
    setRate(profile.voice_rate);
    setDetail(profile.detail_level);
    setHaptic(profile.haptic_sensitivity);
  }, [profile]);

  const testVoice = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setStatus("Este navegador no ofrece síntesis de voz.");
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance("Escalón abajo, dos pasos. Prueba de velocidad de voz.");
    u.lang = "es-ES";
    u.rate = rate;
    window.speechSynthesis.speak(u);
  };

  const testHaptic = () => {
    const ok = vibrateDevice("warning", haptic);
    setStatus(
      ok
        ? `Vibración de aviso: ${buildPattern("warning", haptic).join(", ")} ms.`
        : "Este dispositivo no admite vibración (por ejemplo iPhone).",
    );
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await onSave({ display_name: name.trim() || null, voice_rate: rate, detail_level: detail, haptic_sensitivity: haptic });
      setStatus("Preferencias guardadas.");
    } catch (err) {
      setStatus(err instanceof Error ? `Error: ${err.message}` : "No se pudieron guardar las preferencias.");
    }
  };

  return (
    <Card title="Preferencias de la persona usuaria" id="settings-title">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <label className="text-xl font-bold" htmlFor="set-name">
          Nombre
        </label>
        <input id="set-name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />

        <label className="text-xl font-bold" htmlFor="set-rate">
          Velocidad de voz: {rate.toFixed(2)}×
        </label>
        <input
          id="set-rate"
          type="range"
          min={0.5}
          max={2}
          step={0.05}
          value={rate}
          onChange={(e) => setRate(Number(e.target.value))}
          className="h-12 w-full accent-yellow-300"
        />
        <button type="button" onClick={testVoice} className={smallButtonClass}>
          🔊 Probar voz
        </button>

        <label className="text-xl font-bold" htmlFor="set-detail">
          Nivel de detalle (cuando está quieto)
        </label>
        <select id="set-detail" value={detail} onChange={(e) => setDetail(e.target.value as DetailLevel)} className={inputClass}>
          <option value="breve">Breve (hasta 15 palabras)</option>
          <option value="normal">Normal (hasta 35 palabras)</option>
          <option value="detallado">Detallado (hasta 80 palabras)</option>
        </select>

        <label className="text-xl font-bold" htmlFor="set-haptic">
          Sensibilidad háptica
        </label>
        <select
          id="set-haptic"
          value={haptic}
          onChange={(e) => setHaptic(e.target.value as HapticSensitivity)}
          className={inputClass}
        >
          <option value="baja">Baja (vibración corta)</option>
          <option value="media">Media</option>
          <option value="alta">Alta (vibración larga)</option>
        </select>
        <button type="button" onClick={testHaptic} className={smallButtonClass}>
          📳 Probar vibración
        </button>

        <BigButton type="submit" variant="primary">
          Guardar preferencias
        </BigButton>
        <p role="status" aria-live="polite" className="min-h-[1.5rem] text-lg font-semibold text-yellow-300">
          {status}
        </p>
      </form>
    </Card>
  );
}
