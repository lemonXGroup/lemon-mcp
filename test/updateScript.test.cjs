const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const updater = import("../scripts/update.mjs");

async function git(cwd, args) {
  const result = await exec("git", ["-c", "user.name=LemonMCP fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd });
  return result.stdout.trim();
}

async function fixture(t, version = "1.0.9") {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lemonmcp-update-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const remote = path.join(directory, "remote");
  const local = path.join(directory, "local");
  await fs.mkdir(remote);
  await git(remote, ["init", "--initial-branch=main"]);
  async function publish(nextVersion, manifestVersion = nextVersion) {
    await fs.writeFile(path.join(remote, "package.json"), JSON.stringify({ name: "lemonmcp", version: nextVersion }));
    await fs.writeFile(path.join(remote, "version.json"), JSON.stringify({ version: manifestVersion }));
    await git(remote, ["add", "."]);
    await git(remote, ["commit", "-m", `Fixture ${nextVersion}`]);
  }
  await publish(version);
  await git(directory, ["clone", remote, local]);
  await git(local, ["remote", "set-url", "origin", "https://github.com/lemonXGroup/lemon-mcp.git"]);
  const calls = [];
  const messages = [];
  let failNpm;
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (command === "npm") return { code: args[0] === failNpm ? 1 : 0, stdout: "" };
    const localArgs = args[0] === "fetch" ? ["fetch", "--no-tags", remote, "refs/heads/main"] : args;
    try { return { code: 0, stdout: await git(local, localArgs) }; }
    catch (error) { return { code: typeof error.code === "number" ? error.code : 1, stdout: error.stdout || "" }; }
  };
  return {
    local,
    remote,
    publish,
    calls,
    messages,
    failNpm(command) { failNpm = command; },
    options: { root: local, run, log: (message) => messages.push(message) },
  };
}

test("updater accepts official origins and compares stable versions numerically", async () => {
  const { isOfficialOrigin, compareVersions } = await updater;
  for (const origin of ["https://github.com/lemonXGroup/lemon-mcp.git", "git@github.com:lemonXGroup/lemon-mcp.git", "ssh://git@github.com/lemonXGroup/lemon-mcp.git"]) assert.equal(isOfficialOrigin(origin), true);
  for (const origin of ["https://token@github.com/lemonXGroup/lemon-mcp.git", "https://github.com.attacker.invalid/lemonXGroup/lemon-mcp.git", "https://github.com/another/lemon-mcp.git", "file:///tmp/lemon-mcp"]) assert.equal(isOfficialOrigin(origin), false);
  assert.equal(compareVersions("1.0.10", "1.0.9"), 1);
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareVersions("1.9.0", "2.0.0"), -1);
  for (const invalid of ["01.0.0", "1.0", "1.0.1-beta", "1.0.0+metadata"]) assert.throws(() => compareVersions(invalid, "1.0.0"), /stable SemVer/);
});

test("check fetches a newer commit without changing files or running npm, even with local edits", async (t) => {
  const { updateInstallation } = await updater;
  const f = await fixture(t);
  await f.publish("1.0.10");
  await fs.writeFile(path.join(f.local, "notes.txt"), "Keep my notes");
  const before = await git(f.local, ["rev-parse", "HEAD"]);
  const result = await updateInstallation({ ...f.options, checkOnly: true });
  assert.equal(result.updateAvailable, true);
  assert.equal(result.remoteVersion, "1.0.10");
  assert.equal(result.worktreeDirty, true);
  assert.equal(await git(f.local, ["rev-parse", "HEAD"]), before);
  assert.equal(JSON.parse(await fs.readFile(path.join(f.local, "package.json"))).version, "1.0.9");
  assert.equal(await fs.readFile(path.join(f.local, "notes.txt"), "utf8"), "Keep my notes");
  assert.equal(f.calls.some(([command]) => command === "npm"), false);
});

test("apply fast-forwards and validates installation, then tells the user to restart", async (t) => {
  const { updateInstallation } = await updater;
  const f = await fixture(t);
  await f.publish("1.0.10");
  const result = await updateInstallation(f.options);
  assert.equal(await git(f.local, ["rev-parse", "HEAD"]), result.remoteCommit);
  assert.deepEqual(f.calls.filter(([command]) => command === "npm"), [["npm", "ci"], ["npm", "test"]]);
  assert.match(f.messages.at(-1), /Restart or reload.*get_mcp_info/);
  // A retry at the same commit must repair/verify an interrupted installation.
  f.calls.length = 0;
  assert.equal((await updateInstallation(f.options)).updateAvailable, false);
  assert.deepEqual(f.calls.filter(([command]) => command === "npm"), [["npm", "ci"], ["npm", "test"]]);
});

test("apply refuses untracked and staged changes before fetching or mutating", async (t) => {
  const { updateInstallation } = await updater;
  const f = await fixture(t);
  await f.publish("1.0.10");
  await fs.writeFile(path.join(f.local, "notes.txt"), "Keep this");
  const before = await git(f.local, ["rev-parse", "HEAD"]);
  await assert.rejects(updateInstallation(f.options), /local or untracked changes/);
  await git(f.local, ["add", "notes.txt"]);
  await assert.rejects(updateInstallation(f.options), /local or untracked changes/);
  assert.equal(f.calls.some(([, operation]) => operation === "fetch"), false);
  assert.equal(await git(f.local, ["rev-parse", "HEAD"]), before);
});

test("apply refuses a diverged history and mismatched or downgraded remote versions", async (t) => {
  const { updateInstallation } = await updater;
  const f = await fixture(t);
  await f.publish("1.0.10", "1.0.11");
  await assert.rejects(updateInstallation(f.options), /same LemonMCP version/);
  await f.publish("1.0.8");
  await assert.rejects(updateInstallation(f.options), /Refusing to downgrade/);
  await f.publish("1.0.12");
  await fs.writeFile(path.join(f.local, "local.txt"), "A committed local change");
  await git(f.local, ["add", "."]);
  await git(f.local, ["commit", "-m", "Local branch work"]);
  const before = await git(f.local, ["rev-parse", "HEAD"]);
  await assert.rejects(updateInstallation(f.options), /ahead of or diverged/);
  assert.equal(await git(f.local, ["rev-parse", "HEAD"]), before);
  assert.equal(f.calls.some(([command]) => command === "npm"), false);
});

test("updater rejects monorepo paths, non-main branches, and credential-bearing origins", async (t) => {
  const { updateInstallation } = await updater;
  const f = await fixture(t);
  const subdirectory = path.join(f.local, "nested");
  await fs.mkdir(subdirectory);
  // The injected runner deliberately runs Git at the same parent checkout.
  await assert.rejects(updateInstallation({ ...f.options, root: subdirectory }), /standalone lemon-mcp clone/);
  await fs.rmdir(subdirectory);
  await git(f.local, ["switch", "-c", "work"]);
  await assert.rejects(updateInstallation(f.options), /main branch/);
  await git(f.local, ["switch", "main"]);
  await git(f.local, ["remote", "set-url", "origin", "https://secret-token@github.com/lemonXGroup/lemon-mcp.git"]);
  await assert.rejects(updateInstallation(f.options), (error) => /without embedded credentials/.test(error.message) && !error.message.includes("secret-token"));
  assert.equal(f.calls.some(([, operation]) => operation === "fetch"), false);
});

test("failed validation reports that the checkout moved and never claims a successful update", async (t) => {
  const { updateInstallation } = await updater;
  const f = await fixture(t);
  await f.publish("1.0.10");
  f.failNpm("test");
  await assert.rejects(updateInstallation(f.options), /npm test failed.*checkout is now at 1\.0\.10.*rerun npm run update/);
  assert.equal(JSON.parse(await fs.readFile(path.join(f.local, "package.json"))).version, "1.0.10");
  assert.equal(f.messages.some((message) => message.includes("is built and verified")), false);
});

test("an older local installation without version.json can receive its first versioned update", async (t) => {
  const { updateInstallation } = await updater;
  const f = await fixture(t);
  await fs.rm(path.join(f.remote, "version.json"));
  await git(f.remote, ["add", "."]);
  await git(f.remote, ["commit", "-m", "Old unversioned installation"]);
  // Bring the local fixture to that historical state without the updater.
  await git(f.local, ["fetch", f.remote, "main"]);
  await git(f.local, ["merge", "--ff-only", "FETCH_HEAD"]);
  await f.publish("1.0.10");
  const result = await updateInstallation(f.options);
  assert.equal(result.remoteVersion, "1.0.10");
  assert.equal(JSON.parse(await fs.readFile(path.join(f.local, "version.json"))).version, "1.0.10");
});
