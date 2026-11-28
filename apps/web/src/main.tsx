import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";

// /docs and /dev/checklist are separate, lazily loaded bundles.
const DocsApp = lazy(() => import("./docs/DocsApp").then((m) => ({ default: m.DocsApp })));
const ChecklistApp = lazy(() => import("./checklist/ChecklistApp").then((m) => ({ default: m.ChecklistApp })));

// Dev tools (the QA checklist) are on in `vite dev`, and in a build only when
// VITE_DEV_TOOLS=true. It's a build flag, not a role: there is no developer
// identity to check, and a build without the flag shows "not found" no matter
// what runtime config says.
const devTools = import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === "true";

const path = location.pathname.replace(/\/$/, "");
const isDocs = path === "/docs" || path.startsWith("/docs/");
const isChecklist = path === "/dev/checklist" || path === "/checklist";

const loading = (what: string) => <div className="grid h-dvh place-items-center text-ink-500">Loading {what}…</div>;

function NotFound() {
  return (
    <div className="grid h-dvh place-items-center p-6 text-center">
      <div>
        <div className="text-4xl">📡</div>
        <p className="mt-3 text-ink-300">Not found.</p>
        <a href="/" className="mt-2 inline-block text-sm text-brand hover:underline">
          Back to the dashboard
        </a>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isDocs ? (
      <Suspense fallback={loading("docs")}>
        <DocsApp />
      </Suspense>
    ) : isChecklist ? (
      devTools ? (
        <Suspense fallback={loading("checklist")}>
          <ChecklistApp />
        </Suspense>
      ) : (
        <NotFound />
      )
    ) : (
      <App />
    )}
  </StrictMode>,
);
