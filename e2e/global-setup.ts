import { execSync } from 'node:child_process';

/** Build once so every test runs against the real production bundle. */
export default function globalSetup(): void {
  execSync('npx vite build', { stdio: 'inherit' });
}
