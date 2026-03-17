import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// O proxy roda no Node.js (server-side), então "localhost" sempre aponta para
// a mesma máquina onde o Go está rodando — independente de qual IP o cliente usa.
// Para apontar para outra máquina, defina: VITE_GO_HOST=192.168.x.x:8080
const GO_HOST = process.env.VITE_GO_HOST ?? 'localhost:8080'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // aceita conexões de outros dispositivos na rede
    proxy: {
      '/api': `http://${GO_HOST}`,
      '/ws':  { target: `ws://${GO_HOST}`, ws: true },
      '/sse': `http://${GO_HOST}`,
    },
  },
})
