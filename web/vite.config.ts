import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * 兜底修复：保证 esbuild 的 loader 不会被错误值覆盖（例如 "map"），避免 dev 模式直接崩溃。
 */
function sanitizeEsbuildLoader(): Plugin {
  return {
    name: "codex-web:sanitize-esbuild-loader",
    config() {
      return {
        esbuild: {
          // 某些环境会把 loader 误传为 "map"（导致 esbuild 直接报错）。
          // 这里显式置空，让 Vite 按文件扩展名推断 loader（tsx/ts/jsx/js...）。
          // 注意：Vite 的 mergeConfig 会忽略 `null/undefined`，所以这里用空字符串占位覆盖。
          loader: "" as any,
        },
      };
    },
  };
}

export default defineConfig({
  plugins: [react(), sanitizeEsbuildLoader()],
  server: {
    host: true,
    // 允许通过任意 Host 访问 dev server，避免域名白名单限制。
    allowedHosts: true,
    proxy: {
      "/socket.io": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
        ws: true,
      },
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://127.0.0.1:8787",
        ws: true,
      },
    },
  },
});
