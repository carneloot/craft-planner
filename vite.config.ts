import tailwindcss from '@tailwindcss/vite'
import { cn } from 'cn/vite'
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
			'/api': { target: 'http://127.0.0.1:8787', ws: true },
		},
	},
	test: { include: ['tests/**/*.test.ts'], environment: 'happy-dom' },
})
