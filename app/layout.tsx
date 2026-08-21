import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Market Activity Scanner", description: "A beginner-friendly crypto market activity scanner" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
