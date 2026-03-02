import { defineConfig, mergeConfig } from "vite";
import baseConfig from "./vite.config";

export default mergeConfig(
  baseConfig,
  defineConfig({
    server: {
      host: "0.0.0.0",
      port: 3333,
      strictPort: true,
      proxy: {
        "/socket.io": {
          target: "http://127.0.0.1:8877",
          changeOrigin: true,
          ws: true,
        },
        "/api": {
          target: "http://127.0.0.1:8877",
          changeOrigin: true,
        },
        "/ws": {
          target: "ws://127.0.0.1:8877",
          ws: true,
        },
      },
    },
  }),
);
