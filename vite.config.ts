import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/**
 * Inline the built JS and CSS into index.html so dist/index.html is one self-contained file.
 * Browsers block separate module scripts and stylesheets on file:// pages (CORS, origin 'null'),
 * so without this the built app only works from a web server.
 */
function inlineBundle(): Plugin {
  return {
    name: 'inline-bundle',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset') return;
      let source = String(html.source);
      for (const [name, chunk] of Object.entries(bundle)) {
        const ref = new RegExp(`<script[^>]*src="[^"]*${escape(name)}"[^>]*></script>`);
        const link = new RegExp(`<link[^>]*href="[^"]*${escape(name)}"[^>]*>`);
        if (chunk.type === 'chunk' && ref.test(source)) {
          // Escape '</script' inside the code so it cannot close the inline tag early.
          // A dynamic import() (the PDF code) leaves a placeholder for its preload list that a single
          // inlined chunk never fills in; with no list the helper simply runs the import.
          const code = chunk.code.replace(/<\/script/gi, '<\\/script').replace(/__VITE_PRELOAD__[0-9a-f]+/g, 'void 0');
          source = source.replace(ref, () => `<script type="module">${code}</script>`);
          delete bundle[name];
        } else if (chunk.type === 'asset' && name.endsWith('.css') && link.test(source)) {
          source = source.replace(link, () => `<style>${String(chunk.source)}</style>`);
          delete bundle[name];
        }
      }
      html.source = source;
    },
  };
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Short git commit of the build, or 'unknown' outside a checkout. */
function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
}
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(gitCommit()),
  },
  base: './',
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // jsPDF's optional HTML/SVG import helpers: not used by the report, left out of the bundle.
      canvg: fileURLToPath(new URL('./src/report/optionalStub.ts', import.meta.url)),
      html2canvas: fileURLToPath(new URL('./src/report/optionalStub.ts', import.meta.url)),
      dompurify: fileURLToPath(new URL('./src/report/optionalStub.ts', import.meta.url)),
    },
  },
  plugins: [inlineBundle()],
  build: {
    chunkSizeWarningLimit: 4000,
    // One JS chunk and one CSS file, so both can be inlined.
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
