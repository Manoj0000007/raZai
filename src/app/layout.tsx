import type { Metadata } from "next";
import "./globals.css";
import { CartProvider } from "@/lib/cart-store";
import { Header } from "@/components/Header";

export const metadata: Metadata = {
  title: "Tapri Coffee Roasters — RaZAI",
  description:
    "Small-batch Indian coffee, and an agentic commerce control plane where every money action is explainable, bounded and gated.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <CartProvider>
          <Header />
          {children}
          <footer className="mt-24 border-t border-line">
            <div className="mx-auto max-w-6xl px-6 py-10 text-[11.5px] leading-relaxed text-faint">
              RaZAI is an independent student project. Not affiliated with, endorsed by, or
              connected to Razorpay. No live credentials are used and no real money moves.
              <br />
              Machine-readable entry points:{" "}
              <a className="machine underline" href="/.well-known/agentic-commerce.json">
                /.well-known/agentic-commerce.json
              </a>{" "}
              ·{" "}
              <a className="machine underline" href="/api/feed">
                /api/feed
              </a>{" "}
              ·{" "}
              <a className="machine underline" href="/api/ledger">
                /api/ledger
              </a>
            </div>
          </footer>
        </CartProvider>
      </body>
    </html>
  );
}
