import { AlertTriangle } from "lucide-react";
import { Component, type ReactNode } from "react";

import { reportError } from "../../lib/client-errors";

import { primaryButtonClass, secondaryButtonClass } from "./form";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** For a part of a page; otherwise the whole page is replaced by an explanation. */
  fallback?: ReactNode;
}

/** When a page breaks, the rest of the app stays, and people learn what they can do. Without it React removes everything. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidCatch(error: unknown) {
    reportError(error);
  }

  render() {
    if (!this.state.broken) return this.props.children;
    if (this.props.fallback) return this.props.fallback;
    return (
      <div role="alert" className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-16 text-center">
        <AlertTriangle className="h-10 w-10 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Halaman ini tidak dapat ditampilkan</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Terjadi kesalahan di aplikasi, bukan karena tindakan Anda. Data yang sudah tersimpan tidak terpengaruh. Muat ulang halaman; bila terulang, hubungi admin.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => window.location.reload()} className={primaryButtonClass}>Muat ulang</button>
          <a href="/map" className={secondaryButtonClass}>Buka peta</a>
        </div>
      </div>
    );
  }
}
