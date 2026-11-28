import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** The bar's pages that live at a short address: /staff is staff.html, /admin is admin.html. */
const EXTRA_PAGES = ['/staff', '/admin'];

/** Serves those pages at their short address, in dev and in `vite preview`. On Render the same is done with rewrite rules. */
function pageRoutes(): Plugin {
  const rewrite = (url: string | undefined) => {
    const page = EXTRA_PAGES.find((path) => url === path || url?.startsWith(`${path}?`));
    return page && url ? `${page}.html${url.slice(page.length)}` : url;
  };
  return {
    name: 'page-routes',
    configureServer: (server) => {
      server.middlewares.use((req, _res, next) => {
        req.url = rewrite(req.url);
        next();
      });
    },
    configurePreviewServer: (server) => {
      server.middlewares.use((req, _res, next) => {
        req.url = rewrite(req.url);
        next();
      });
    },
  };
}

/**
 * VITE_API_URL is baked into the build. If it is missing, the site would deploy fine and then show every
 * customer "We couldn't load the menu", so stop the build on the host instead. (Render sets RENDER=true.)
 */
function requireApiUrlOnHost(mode: string): Plugin {
  return {
    name: 'require-api-url',
    apply: 'build',
    buildStart() {
      const env = loadEnv(mode, process.cwd(), 'VITE_');
      if (process.env.RENDER && !env.VITE_API_URL) {
        throw new Error('VITE_API_URL is not set. Set it on the static site to the API address, for example https://kape-api.onrender.com, then deploy again.');
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), pageRoutes(), requireApiUrlOnHost(mode)],
  build: {
    rollupOptions: {
      // Three pages: the customer app, the bar's order board, and the manager's admin.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        staff: fileURLToPath(new URL('./staff.html', import.meta.url)),
        admin: fileURLToPath(new URL('./admin.html', import.meta.url)),
      },
    },
  },
}));
