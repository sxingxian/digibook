// Vite replaces this at build time: '/' for the app, '/admin/' for the admin portal.
interface ImportMetaEnv {
  readonly BASE_URL: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
