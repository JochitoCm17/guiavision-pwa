import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import "./globals.css";

export const metadata: Metadata = {
  title: "GuíaVisión — asistente de movilidad",
  description:
    "Asistente de movilidad en tiempo real para personas con discapacidad visual. Complementa el bastón blanco con descripciones breves por voz y avisos hápticos.",
  manifest: "/manifest.json",
  applicationName: "GuíaVisión",
  appleWebApp: { capable: true, title: "GuíaVisión", statusBarStyle: "black-translucent" },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body className="bg-black text-white antialiased">
        <a
          href="#contenido"
          className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-lg focus:bg-yellow-300 focus:px-4 focus:py-3 focus:text-xl focus:font-bold focus:text-black"
        >
          Saltar al contenido
        </a>
        <div id="contenido">{children}</div>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
