import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CrossDrop — Send files between your devices",
  description:
    "A simple, private way to share files between your phone, tablet, and computer.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
