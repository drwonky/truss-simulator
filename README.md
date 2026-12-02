# Roof Truss Simulator

An interactive, browser-based simulator for residential roof trusses: describe a truss, apply loads,
and see member forces, stress colors and an animated deflected shape. An educational tool, not a
substitute for sealed truss designs. Built with TypeScript, Vite and Phaser 3, with its own 2D FEM solver.

See [PLAN.md](./PLAN.md) for the architecture and phased delivery plan.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Typecheck and build for production |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Run tests once (Vitest) |
| `npm run test:watch` | Tests in watch mode |
| `npm run test:coverage` | Tests with v8 coverage |
| `npm run docs:dev` / `docs:build` | VitePress docs (`docs/`) |
