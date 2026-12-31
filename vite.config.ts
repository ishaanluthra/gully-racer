import { defineConfig } from 'vite'

// Google's height files don't allow direct reads from a browser, so the game's own server passes them on.
const proxy = { '/heights': { target: 'https://storage.googleapis.com', changeOrigin: true, rewrite: (p: string) => p.replace(/^\/heights/, '/open-buildings-temporal-data') } }
export default defineConfig({ server: { proxy }, preview: { proxy } })
