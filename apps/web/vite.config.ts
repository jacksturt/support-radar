import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { docsPlugin } from "./docs-plugin";

export default defineConfig({
  plugins: [react(), tailwindcss(), docsPlugin()],
  envDir: "../..",
  server: { port: 5173 },
});
