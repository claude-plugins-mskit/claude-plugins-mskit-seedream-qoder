/** `?raw` 导入：构建时被 vite 替换成文件内容字符串（配置面板 HTML、技能 Markdown）。 */
declare module "*?raw" {
  const content: string;
  export default content;
}
