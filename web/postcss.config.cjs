const postcssColorMixFunction = require("@csstools/postcss-color-mix-function");
const postcssPresetEnv = require("postcss-preset-env");

/**
 * Web 端 PostCSS 兼容链：
 * 1) 先处理 color-mix() 的兼容降级；
 * 2) 再由 preset-env 做统一语法兼容。
 */
module.exports = {
  plugins: [
    // preserve=true：保留原始 color-mix 声明，支持现代浏览器继续使用高质量混色。
    postcssColorMixFunction({ preserve: true }),
    postcssPresetEnv({
      // 仅启用稳定阶段特性，减少构建期意外行为。
      stage: 3,
      // 目标浏览器范围：覆盖主流桌面/移动端稳定版本。
      browsers: "last 2 versions, > 0.2%, not dead",
    }),
  ],
};
