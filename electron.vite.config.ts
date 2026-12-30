import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import type { Plugin, ViteDevServer } from 'vite'
import type { IncomingMessage, ServerResponse } from 'http'

// يفعّله scripts/dev.js عند وجود شهادة محلية: يحوّل طلبات الهاتف (LAN) إلى HTTPS
// حتى تعمل الكاميرا المباشرة، بينما يبقى سطح المكتب على http://localhost.
const LAN_HTTPS_PROXY = process.env.LAN_HTTPS_PROXY === '1'
const LAN_HTTPS_PORT = Number(process.env.LAN_HTTPS_PORT || 5443)
// يُثبَّت وقت البناء: بناء التجربة لا يمكن أن يتحول إلى نسخة كاملة بتعديل ملفات المستخدم.
const TRIAL_BUILD = process.env.VEXNAR_TRIAL_BUILD === '1'

function lanHttpsRedirectPlugin(): Plugin {
  return {
    name: 'cosmetic-lan-https-redirect',
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => {
        if (String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https') {
          next()
          return
        }
        const hostname = String(req.headers.host || '').replace(/:\d+$/, '')
        if (!hostname || ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname)) {
          next()
          return
        }
        res.statusCode = 302
        res.setHeader('Location', `https://${hostname}:${LAN_HTTPS_PORT}${req.url || '/'}`)
        res.end()
      })
    },
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    define: {
      __VEXNAR_TRIAL_BUILD__: JSON.stringify(TRIAL_BUILD),
    },
    resolve: {
      alias: {
        '@common': resolve(__dirname, 'src/common'),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    root: '.',
    define: {
      __VEXNAR_TRIAL_BUILD__: JSON.stringify(TRIAL_BUILD),
    },
    plugins: [react(), ...(LAN_HTTPS_PROXY ? [lanHttpsRedirectPlugin()] : [])],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer'),
        '@common': resolve(__dirname, 'src/common'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: Number(process.env.RENDERER_PORT || 5173),
      strictPort: true,
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${process.env.PORT || process.env.SERVER_PORT || 3001}`,
          changeOrigin: true,
        },
        '/health': {
          target: `http://127.0.0.1:${process.env.PORT || process.env.SERVER_PORT || 3001}`,
          changeOrigin: true,
        },
      },
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'index.html'),
        output: {
          // code-splitting: heavy libraries into separate chunks => faster load/parse per window
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined
            if (/[\\/]node_modules[\\/](recharts|victory-vendor|d3-|internmap|delaunator|robust-predicates)[\\/]/.test(id)) return 'charts'
            if (/[\\/]node_modules[\\/](antd|@ant-design|rc-[^\\/]+)[\\/]/.test(id)) return 'antd'
            return undefined
          },
        },
      },
    },
  },
})
