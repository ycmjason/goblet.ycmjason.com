import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

const workerPort = Number(process.env.GOBLET_WORKER_PORT ?? 8788);

export default defineConfig({
  publicDir: 'public-assets',
  plugins: [cloudflare()],
  server: {
    port: workerPort,
    strictPort: true,
  },
});
