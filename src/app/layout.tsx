import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "Exptracker — Personal Expense Splitter & EOD Google Messages",
  description:
    "Personal expense splitter, Paid on Behalf IOU tracker, and end-of-day Google Messages reminder automation.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="skip-link visually-hidden">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
