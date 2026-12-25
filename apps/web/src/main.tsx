import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import App from "./App";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { onIdentityChange, renewSession } from "./lib/auth";
import { watchErrors } from "./lib/client-errors";
import { ToastProvider } from "./hooks/useToast";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/outfit";
import "@fontsource-variable/plus-jakarta-sans";
import "./styles/theme.css";
import "./styles/global.css";
import "leaflet/dist/leaflet.css";

// Also without a connection: requests then answer from what was kept, and changes fail at once instead of waiting in silence.
const queryClient = new QueryClient({ defaultOptions: { queries: { networkMode: "always" }, mutations: { networkMode: "always" } } });

// Nothing one person loaded may be shown to the next.
onIdentityChange(() => queryClient.clear());

async function enableMocking() {
  // Unregister existing service workers to avoid version conflicts
  if ('serviceWorker' in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const registration of registrations) {
      if (registration.active?.scriptURL.includes('mockServiceWorker')) {
        await registration.unregister();
      }
    }
  }

  const { worker } = await import("./mocks/browser");
  await worker.start({
    onUnhandledRequest: "bypass",
    serviceWorker: {
      url: "/mockServiceWorker.js"
    }
  });
}

async function disableMocking() {
  if ('serviceWorker' in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const registration of registrations) {
      if (registration.active?.scriptURL.includes('mockServiceWorker')) {
        await registration.unregister();
      }
    }
  }
}

async function bootstrap() {
  if (import.meta.env.DEV && import.meta.env.VITE_USE_MSW === "true") {
    await enableMocking();
  } else {
    await disableMocking();
  }

  // Failures show up on the page that needs the answer.
  renewSession().catch(() => undefined);

  const rootElement = document.getElementById("root") as HTMLElement;

  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        {/* No startTransition around navigations: in a transition React keeps the previous
            route's DOM mounted and interactive (for up to ~1s while /map renders) even though
            the URL has already changed, so clicks land on a page that is about to unmount.
            Route chunks still show the per-route <Suspense> skeleton in App. */}
        <BrowserRouter useTransitions={false}>
          <ToastProvider>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          </ToastProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </React.StrictMode>
  );
}

bootstrap();

if (import.meta.env.PROD) {
  watchErrors();
  window.addEventListener("load", () => {
    navigator.serviceWorker?.register("/sw.js").catch(() => undefined);
  });
  // A page from before a new release asks for a file that is gone: once more, from the start.
  window.addEventListener("vite:preloadError", () => {
    const last = Number(window.sessionStorage.getItem("petakeu-reloaded"));
    if (Date.now() - last < 60_000) return;
    window.sessionStorage.setItem("petakeu-reloaded", String(Date.now()));
    window.location.reload();
  });
}
