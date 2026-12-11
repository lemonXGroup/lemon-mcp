import { MCP_VERSION } from "./packageVersion";

if (process.argv.includes("--version")) {
  console.log(MCP_VERSION);
} else {
  // Load the server dependency graph only when starting an MCP session.
  void import("./server.js").then(({ startServer }) => startServer()).catch((error) => {
    console.error("Fatal Error initializing MCP Server: ", error);
    process.exit(1);
  });
}
