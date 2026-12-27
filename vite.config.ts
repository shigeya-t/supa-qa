import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // dev:lan のとき、http://<PC名>.local:5173 でも開けるようにする
  server: { allowedHosts: ['.local'] },
})
