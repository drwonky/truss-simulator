# Roof Truss Simulator

An interactive, browser-based simulator for residential roof trusses: describe a truss, apply loads,
and see member forces, stress colors and an animated deflected shape. An educational tool, not a
substitute for sealed truss designs. Built with TypeScript, Vite and Phaser 3, with its own 2D FEM solver.

See [PLAN.md](./PLAN.md) for the architecture and phased delivery plan.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Typecheck and build `dist/index.html`, a single self-contained file you can open directly from disk |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Run tests once (Vitest) |
| `npm run test:watch` | Tests in watch mode |
| `npm run test:coverage` | Tests with v8 coverage |
| `npm run test:e2e` | Build, then run end-to-end tests in headless Google Chrome (desktop and touch), from `file://` and over HTTP |
| `npm run docs:dev` / `docs:build` | VitePress docs (`docs/`) |

## Running the app

Do not open the repository's root `index.html` directly: it is the development source page and loads
TypeScript through Vite. Either run `npm run dev` and open the address it prints, or run
`npm run build` and open `dist/index.html` (works from disk, no server needed).

## License

This project is licensed under the GNU General Public License, version 2 (GPL-2.0-only). See [LICENSE](LICENSE).
