export { analyzeDiff, PRSIGNAL_VERSION, shouldFailGate } from "./analyzer.js";
export { RULE_CATALOG } from "./catalog.js";
export {
  DEFAULT_CONFIG,
  globToRegExp,
  isPathIgnored,
  loadConfigFile,
  mergeConfig,
  parseSimpleYaml,
} from "./config.js";
export { getGitAuthor, getGitDiff, parseUnifiedDiff } from "./diff.js";
export { formatMarkdown, STICKY_COMMENT_MARKER } from "./formatters/markdown.js";
export { formatSarif } from "./formatters/sarif.js";
export { formatTerminal } from "./formatters/terminal.js";
export { findHiddenUnicode } from "./rules/riskSurface.js";
export { computeShingleSimilarity, extractDiffShingles } from "./rules/duplicatePr.js";
export type * from "./types.js";
