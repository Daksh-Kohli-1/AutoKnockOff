import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Knock-Off Generator",
  description: "Adjust credit notes and payments against sales invoices, party-wise.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
