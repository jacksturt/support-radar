import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";

// /docs is a separate, lazily loaded bundle (markdown + highlighting).
const DocsApp = lazy(() => import("./docs/DocsApp").then((m) => ({ default: m.DocsApp })));
const isDocs = location.pathname === "/docs" || location.pathname.startsWith("/docs/");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isDocs ? (
      <Suspense fallback={<div className="grid h-dvh place-items-center text-ink-500">Loading docs…</div>}>
        <DocsApp />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
