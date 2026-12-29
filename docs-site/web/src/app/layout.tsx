import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "ChargePilot documentation",
    template: "%s | ChargePilot docs",
  },
  description:
    "Practical guides for setting up ChargePilot, managing devices, and understanding battery automation.",
  metadataBase: new URL(
    process.env.DOCS_SITE_URL ??
      "https://docs-chargepilot.endusercompute.in",
  ),
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
