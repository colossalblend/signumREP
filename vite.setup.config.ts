import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "setup-index-html",
      closeBundle() {
        const from = path.resolve(import.meta.dirname, "setup-dist/setup.html");
        const to = path.resolve(import.meta.dirname, "setup-dist/index.html");
        if (fs.existsSync(from)) fs.renameSync(from, to);
      },
    },
  ],
  clearScreen: false,
  build: {
    outDir: "setup-dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: path.resolve(import.meta.dirname, "setup.html"),
    },
  },
});
