#!/usr/bin/env node

import { spawn } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const installationRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const maxCapturedBytes = 1024 * 1024;

export function isOfficialOrigin(value) {
  return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)lemonXGroup\/lemon-mcp(?:\.git)?\/?$/i.test(value);
}

function parseVersion(value) {
  if (typeof value !== "string") throw new Error("Missing package version.");
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match) throw new Error("The updater requires a stable SemVer version (for example, 1.0.1).");
  return match.slice(1).map(BigInt);
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

export function runCommand(command, args, { cwd, inherit = false }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderrBytes = 0;
    let tooLarge = false;
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > maxCapturedBytes) {
        tooLarge = true;
        child.kill();
      }
    });
    // Git errors can contain remote configuration. Do not echo them or tokens.
    child.stderr?.on("data", (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > maxCapturedBytes) {
        tooLarge = true;
        child.kill();
      }
    });
    child.on("error", () => reject(new Error(`Could not start ${command}; check that it is installed.`)));
    child.on("close", (code) => {
      if (tooLarge) reject(new Error(`${command} returned too much output.`));
      else resolve({ code: code ?? 1, stdout });
    });
  });
}

/** Update a standalone public checkout. The runner is injectable for local fixtures. */
export async function updateInstallation({
  root = installationRoot,
  checkOnly = false,
  run = runCommand,
  log = console.log,
  nodeVersion = process.versions.node,
} = {}) {
  if (Number(nodeVersion.split(".")[0]) < 20) throw new Error("Node.js 20 or newer is required.");
  root = await realpath(root);
  const gitResult = async (args) => run("git", args, { cwd: root });
  const git = async (args, message = "Git command failed.") => {
    const result = await gitResult(args);
    if (result.code !== 0) throw new Error(message);
    return result.stdout.trim();
  };
  const top = await git(["rev-parse", "--show-toplevel"], "This directory is not a Git checkout.");
  if (await realpath(top) !== root) {
    throw new Error("Run this updater only in a standalone lemon-mcp clone; the monorepo uses update_pub_lemon_mcp.sh.");
  }
  const branch = await git(["symbolic-ref", "--quiet", "--short", "HEAD"], "Switch to the main branch before updating.");
  if (branch !== "main") throw new Error("Switch to the main branch before updating.");
  const origin = await git(["remote", "get-url", "origin"], "The official origin remote is missing.");
  if (!isOfficialOrigin(origin)) {
    throw new Error("The origin must be the official github.com/lemonXGroup/lemon-mcp repository, without embedded credentials.");
  }
  const dirty = await git(["status", "--porcelain", "--untracked-files=all"]);
  if (!checkOnly && dirty) throw new Error("The worktree has local or untracked changes. Commit or move them before updating; no files were changed.");
  const current = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  if (current.name !== "lemonmcp") throw new Error("This checkout is not a LemonMCP installation.");
  parseVersion(current.version);
  const previousHead = await git(["rev-parse", "HEAD"]);
  log("Checking the official main branch...");
  await git(["fetch", "--no-tags", "origin", "refs/heads/main"], "Could not fetch the official main branch. Check network access and repository permissions.");
  const nextHead = await git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]);
  const candidate = JSON.parse(await git(["show", `${nextHead}:package.json`], "The remote package.json is missing."));
  const manifest = JSON.parse(await git(["show", `${nextHead}:version.json`], "The remote version.json is missing; a versioned update has not been published yet."));
  if (candidate.name !== "lemonmcp" || manifest.version !== candidate.version) {
    throw new Error("The remote package.json and version.json do not describe the same LemonMCP version.");
  }
  const order = compareVersions(candidate.version, current.version);
  if (order < 0) throw new Error("The remote version is older than the local version. Refusing to downgrade.");
  const ancestor = await gitResult(["merge-base", "--is-ancestor", previousHead, nextHead]);
  if (ancestor.code !== 0) throw new Error("Local main is ahead of or diverged from the official main branch. Resolve the Git history before updating; no working files were changed.");
  const result = {
    currentVersion: current.version,
    remoteVersion: candidate.version,
    currentCommit: previousHead,
    remoteCommit: nextHead,
    updateAvailable: previousHead !== nextHead,
    worktreeDirty: Boolean(dirty),
  };
  log(`Local LemonMCP ${current.version}; remote LemonMCP ${candidate.version}.`);
  if (checkOnly) {
    log(result.updateAvailable ? "An update is available. Run npm run update to install it." : "The checkout matches the official main branch.");
    return result;
  }
  // Recheck after the fetch in case an editor or another Git operation changed it.
  if (await git(["status", "--porcelain", "--untracked-files=all"]) || await git(["rev-parse", "HEAD"]) !== previousHead
    || await git(["symbolic-ref", "--quiet", "--short", "HEAD"]) !== "main") {
    throw new Error("The checkout changed during the update check. Retry after saving or committing your work.");
  }
  if (result.updateAvailable) {
    await git(["merge", "--ff-only", nextHead], "The fast-forward update failed. Inspect git status before retrying.");
  }
  try {
    for (const args of [["ci"], ["test"]]) {
      log(`Running npm ${args.join(" ")}...`);
      const command = await run("npm", args, { cwd: root, inherit: true });
      if (command.code !== 0) throw new Error(`npm ${args.join(" ")} failed.`);
    }
  } catch (error) {
    throw new Error(`${error.message} The checkout is now at ${candidate.version} (${nextHead.slice(0, 12)}), but installation validation did not finish. Fix the reported error and rerun npm run update. Keep the existing MCP session running until validation succeeds.`);
  }
  log(`LemonMCP ${candidate.version} is built and verified. Restart or reload this MCP server in your AI client, then use get_mcp_info to confirm the running version.`);
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/update.mjs [--check]\n\nChecks the official main branch. Without --check, fast-forwards a clean standalone clone, runs npm ci and npm test, and prints restart instructions.\n--check fetches metadata only; it does not change working files or install dependencies.");
    return;
  }
  if (args.some((arg) => arg !== "--check")) throw new Error("Unknown option. Use --help for usage.");
  await updateInstallation({ checkOnly: args.includes("--check") });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[LemonMCP update] ${error.message}`);
    process.exitCode = 1;
  });
}
