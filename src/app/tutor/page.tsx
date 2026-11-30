import type { Metadata } from "next";
import TutorPanel from "@/components/TutorPanel";

export const metadata: Metadata = {
  title: "Modo Tutor / Familiar — GuíaVisión",
  description: "Historial de recorridos, clips de eventos y anotaciones geolocalizadas.",
};

export default function TutorPage() {
  return <TutorPanel />;
}
