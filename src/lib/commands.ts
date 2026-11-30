import type { VoiceCommand } from "./types";

function normalize(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Interpreta una frase dictada en español y devuelve el comando de GuíaVisión correspondiente. */
export function parseCommand(raw: string): VoiceCommand {
  const t = normalize(raw);
  if (!t) return "desconocido";

  if (/\b(ayuda|auxilio|socorro|emergencia|me perdi)\b/.test(t)) return "ayuda";
  if (/\b(detener|termina|terminar|finaliza|finalizar|salir|apagar guia)\b/.test(t)) return "detener";
  if (/\b(tutor|familiar|anotacion|anotaciones)\b/.test(t)) return "tutor";
  if (/(quita|quitar|sal de|salir del|enciende|encender|muestra|mostrar|activa|activar) .*(pantalla|ahorro)/.test(t) ||
      /(pantalla|ahorro).*(encendida|normal|visible)/.test(t)) return "ahorro_off";
  if (/(ahorro|pantalla negra|apaga la pantalla|apagar pantalla|bateria)/.test(t)) return "ahorro_on";
  if (/guia|automatic/.test(t)) {
    return /(desactiv|apag|deten|para|quita|no )/.test(t) ? "guia_off" : "guia_on";
  }
  if (/(repite|repetir|otra vez|que dijiste)/.test(t)) return "repetir";
  if (/(silenc|calla|callate|mute|sin voz|no hables)/.test(t)) return "silenciar";
  if (/(activa la voz|habla|voz activa|quita el silencio|con voz|sonido)/.test(t)) return "hablar";
  if (/(describe|descripcion|que hay|que ves|que veo|escena|alrededor|delante|frente)/.test(t)) return "describir";
  return "desconocido";
}
