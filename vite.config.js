import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// The Svelte page builds into dist/, which celld serves as static assets.
export default defineConfig({ root: "web", plugins: [svelte()], build: { outDir: "../dist", emptyOutDir: true } });
