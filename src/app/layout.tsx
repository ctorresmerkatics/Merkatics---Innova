import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Merkatics",
  description: "Plataforma de inteligencia de marketing con IA (Fase 0: fundaciones multi-tenant)",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <div style={{ maxWidth: 720, margin: "0 auto", padding: "2rem 1rem" }}>{children}</div>
      </body>
    </html>
  );
}
