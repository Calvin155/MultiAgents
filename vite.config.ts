import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:3001', '/lessons': 'http://127.0.0.1:3001' },
    // Saving a lesson must not reload the page, or the reply could be lost.
    watch: { ignored: ['**/lessons/**', '**/data/**'] },
  },
})
