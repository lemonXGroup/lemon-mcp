import { readFileSync } from "node:fs";

// Capture the launched version once without loading the MCP SDK or tool graph.
// Updating files on disk does not upgrade an already running MCP process.
export const MCP_VERSION: string = JSON.parse(readFileSync(require.resolve("../package.json"), "utf8")).version;
