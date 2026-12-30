// Browser flow tests: real Chrome against the real backend in dev mode, with
// stand-ins for every paid AI service. Run from frontend/:
//   npx playwright install chromium   (once)
//   npm run e2e
// The backend needs its venv (backend/.venv) set up as in the README.
import { defineConfig, devices } from '@playwright/test'
import os from 'os'
import fs from 'fs'
import path from 'path'

const API_PORT = 8091
const WEB_PORT = 5191
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voxmidi-e2e-'))
const python = process.env.VOXMIDI_PYTHON || path.resolve('../backend/.venv/bin/python')
const launchOptions = {
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
}

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    permissions: ['microphone'],
    acceptDownloads: true,
    launchOptions,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'iphone', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
    // Safari's engine (WebKit), when PW_WEBKIT=1. It can't use Chrome's fake
    // microphone, so tests that record use the pretend interface instead.
    ...(process.env.PW_WEBKIT ? [
      { name: 'safari', use: { ...devices['Desktop Safari'], permissions: [], launchOptions: {} } },
      { name: 'safari-iphone', use: { ...devices['iPhone 13'], permissions: [], launchOptions: {} } },
    ] : []),
  ],
  webServer: [
    {
      command: `${python} -m uvicorn main:app --port ${API_PORT}`,
      cwd: '../backend/app',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: { ...process.env, DEV_MODE: 'true', VOXMIDI_DATA_DIR: dataDir, ANTHROPIC_API_KEY: '', FAL_KEY: '', ELEVENLABS_API_KEY: '', MINIMAX_API_KEY: '', OPENAI_API_KEY: '', REPLICATE_API_TOKEN: '', ACESTEP_API_URL: '', DEMUCS_API_URL: '', SEPARATOR_PROVIDER: 'mock', DEV_USAGE_LIMIT: '100000' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { ...process.env, VOXMIDI_API: `http://127.0.0.1:${API_PORT}`, VITE_CLERK_PUBLISHABLE_KEY: '' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
