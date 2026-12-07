import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
	plugins: [tailwindcss()],
	server: { allowedHosts: ['.onamp.dev'] },
	test: { include: ['tests/**/*.test.ts'], environment: 'happy-dom' },
})
