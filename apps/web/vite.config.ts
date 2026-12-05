import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), react()],
  server: {
    port: 5180,
    strictPort: true,
    // Cùng origin với API khi dev → cookie session và OAuth callback hoạt động như production.
    proxy: { "/api": { target: "http://localhost:8787", changeOrigin: false } },
  },
});
