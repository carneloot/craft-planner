import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
	plugins: [tailwindcss()],
	server: {
		allowedHosts: ['.onamp.dev'],
		proxy: {
			'/api': { target: 'http://127.0.0.1:8787', ws: true },
		},
	},
	test: { include: ['tests/**/*.test.ts'], environment: 'happy-dom' },
})
