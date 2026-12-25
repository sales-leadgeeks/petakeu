/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_PUBLIC_MODE?: string;
  readonly VITE_SCENARIO?: string;
  readonly VITE_USE_MSW?: string;
}

/** Changes with every release; see `vite.config.ts`. */
declare const __RELEASE__: string;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
