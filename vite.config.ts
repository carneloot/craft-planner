import tailwindcss from '@tailwindcss/vite'
import { cn } from 'cn/vite'
import type { ClientRequest, IncomingMessage } from 'node:http'
import { defineConfig } from 'vitest/config'

export default defineConfig({
	plugins: [
		tailwindcss(),
		cn({
			content: ['src/**/*.ts', 'index.html'],
			config: 'src/fluid/lib/cn.config.ts',
			css: false,
			out: 'src/fluid/lib/cn-tables.ts',
		}),
	],
	server: {
		allowedHosts: ['.onamp.dev'],
		proxy: {
			'/api': {
				target: 'http://127.0.0.1:8787',
				ws: true,
				configure: (proxy) => {
					// Behind an HTTPS tunnel the room server sees this page as http,
					// so its same-origin check needs the page's origin to match.
					const matchScheme = (
						proxyReq: ClientRequest,
						req: IncomingMessage
					) => {
						const host = req.headers.host
						if (
							req.headers['x-forwarded-proto'] === 'https' &&
							req.headers.origin === `https://${host}`
						)
							proxyReq.setHeader('origin', `http://${host}`)
					}
					proxy.on('proxyReq', matchScheme)
					proxy.on('proxyReqWs', matchScheme)
				},
			},
		},
	},
	test: { include: ['tests/**/*.test.ts'], environment: 'happy-dom' },
})
