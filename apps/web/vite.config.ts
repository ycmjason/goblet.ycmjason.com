import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {
  defineConfig,
  type HtmlTagDescriptor,
  type IndexHtmlTransformContext,
  type Plugin,
} from 'vite';

type Bundle = NonNullable<IndexHtmlTransformContext['bundle']>;

const preloadTags = (
  bundle: Bundle,
  moduleId: string,
  base: string,
): readonly HtmlTagDescriptor[] => {
  const chunks = Object.values(bundle).filter(output => output.type === 'chunk');
  const root = chunks.find(chunk => chunk.facadeModuleId?.endsWith(moduleId));
  if (root === undefined) {
    throw new Error(`preloadDynamicImport: no chunk in the build is the module "${moduleId}"`);
  }
  const byFileName = new Map(chunks.map(chunk => [chunk.fileName, chunk]));
  const reached = new Set([root]);
  for (const chunk of reached) {
    for (const fileName of chunk.imports) {
      const imported = byFileName.get(fileName);
      if (imported !== undefined) {
        reached.add(imported);
      }
    }
  }
  const stylesheets = new Set(
    [...reached].flatMap(chunk => [...(chunk.viteMetadata?.importedCss ?? [])]),
  );
  return [
    ...[...reached].map(chunk => ({
      tag: 'link',
      attrs: { rel: 'modulepreload', crossorigin: true, href: `${base}${chunk.fileName}` },
      injectTo: 'head' as const,
    })),
    ...[...stylesheets].map(fileName => ({
      tag: 'link',
      attrs: { rel: 'stylesheet', crossorigin: true, href: `${base}${fileName}` },
      injectTo: 'head' as const,
    })),
  ];
};

const preloadDynamicImport = (moduleId: string): Plugin => {
  let base = '/';
  return {
    name: 'goblet:preload-dynamic-import',
    apply: 'build',
    configResolved: config => {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html, { bundle }) =>
        bundle === undefined
          ? []
          : preloadTags(bundle, moduleId, base).filter(
              tag => typeof tag.attrs?.href !== 'string' || !html.includes(tag.attrs.href),
            ),
    },
  };
};

const stripHtmlComments = (): Plugin => ({
  name: 'goblet:strip-html-comments',
  apply: 'build',
  transformIndexHtml: html => html.replace(/\s*<!--[\s\S]*?-->/g, ''),
});

const webPort = Number(process.env.GOBLET_WEB_PORT ?? 5174);
const workerPort = Number(process.env.GOBLET_WORKER_PORT ?? 8788);

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadDynamicImport('/src/boot.tsx'), stripHtmlComments()],
  server: {
    port: webPort,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${workerPort}` },
      '/decide': { target: `http://127.0.0.1:${workerPort}` },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
