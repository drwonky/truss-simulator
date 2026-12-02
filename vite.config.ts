import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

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
          const code = chunk.code.replace(/<\/script/gi, '<\\/script');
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

export default defineConfig({
  base: './',
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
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
