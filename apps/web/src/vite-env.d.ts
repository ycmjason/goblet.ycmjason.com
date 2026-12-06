/// <reference types="vite/client" />

type ImportMetaEnv = {
  readonly VITE_TURNSTILE_SITE_KEY?: string;
};

interface ImportMeta {
  readonly env: ImportMetaEnv & {
    readonly PROD: boolean;
    readonly DEV: boolean;
    readonly MODE: string;
    readonly BASE_URL: string;
    readonly SSR: boolean;
  };
}
