/**
 * Playwright (phase B — browser E2E). Owner: Agente 05 (QA).
 *
 * Builds the app and serves it with `vite preview` on :4173 under the GitHub
 * Pages base path (/bingo/). The app talks to the local Supabase stack unless
 * VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY say otherwise. Specs also use the
 * stack directly (supabase-js for a second device, pg for audit queries).
 *
 * Projects:
 *  - chromium: every spec (players inside the specs use Pixel 7 contexts);
 *  - mobile (Pixel 7): only the specs tagged @mobile (player-facing screens).
 */
import { defineConfig, devices } from '@playwright/test'

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH'

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173/bingo/',
    trace: 'off',
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
  },
  webServer: {
    command: 'npm run build && npx vite preview --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173/bingo/',
    env: {
      VITE_SUPABASE_URL: SUPABASE_URL,
      VITE_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
    },
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@mobile/ },
  ],
})
