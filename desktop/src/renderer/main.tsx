import "@fontsource-variable/inter";
import "@fontsource/rajdhani/500.css";
import "@fontsource/rajdhani/600.css";
import "@fontsource/rajdhani/700.css";
import "@fontsource/share-tech-mono";
import "@/app/globals.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app";

// The web's fonts and system theme, before first paint (ADR-081: same look, local assets).
const root = document.documentElement;
root.style.setProperty("--font-body", '"Inter Variable", system-ui, sans-serif');
root.style.setProperty("--font-heading", '"Rajdhani", system-ui, sans-serif');
root.style.setProperty("--font-code", '"Share Tech Mono", ui-monospace, monospace');
root.dataset.theme ??= "system";
root.classList.toggle("dark", window.matchMedia("(prefers-color-scheme: dark)").matches);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
