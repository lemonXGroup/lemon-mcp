const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { mkdtemp, mkdir, readFile, realpath, rm, writeFile, copyFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const publisher = import("../scripts/release.mjs");
const quiet = () => {};
const json = async (filename) => JSON.parse(await readFile(filename, "utf8"));

async function git(cwd, args) {
  const result = await exec("git", ["-c", "user.name=LemonMCP fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd });
  return result.stdout.trim();
}

async function fixture(t) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "lemonmcp-public-release-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, "standalone-clone");
  const remote = path.join(directory, "public.git");
  const pkg = { name: "lemonmcp", version: "1.0.0", description: "Public project", scripts: { test: "public tests", "docs:generate": "public docs" } };
  const files = {
    "package.json": JSON.stringify(pkg, null, 2) + "\n",
    "package-lock.json": JSON.stringify({ name: "lemonmcp", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "lemonmcp", version: "1.0.0" } } }, null, 2) + "\n",
    "version.json": JSON.stringify({ version: "1.0.0", message: "Existing notes" }, null, 2) + "\n",
    ".gitignore": "node_modules/\nbuild/\n",
    "src/index.ts": "export const source = 'public';\n",
    "test/public.test.cjs": "// This public test must remain intact.\n",
    "docs/reference/tools.md": "# Public tool reference\n",
  };
  for (const [relative, text] of Object.entries(files)) {
    const filename = path.join(root, relative);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, text);
  }
  await git(root, ["init", "--initial-branch=main"]);
  await git(root, ["add", "."]);
  await git(root, ["commit", "-m", "Public baseline"]);
  await git(directory, ["clone", "--bare", root, remote]);
  await git(root, ["remote", "add", "origin", "https://github.com/lemonXGroup/lemon-mcp.git"]);
  const calls = [];
  const verifyCalls = [];
  let failNpm;
  let failVisibility = false;
  const run = async (command, args, options) => {
    assert.equal(options.cwd, root, "Every release subprocess must use the standalone public root.");
    calls.push([command, ...args]);
    if (command === "npm") return { code: args[0] === failNpm ? 1 : 0, stdout: "" };
    assert.equal(command, "git");
    let localArgs = args;
    if (args[0] === "fetch") {
      assert.deepEqual(args, ["fetch", "--no-tags", "origin", "refs/heads/main"]);
      localArgs = ["fetch", "--no-tags", remote, "refs/heads/main"];
    } else if (args[0] === "push") {
      assert.deepEqual(args, ["push", "origin", "HEAD:refs/heads/main"]);
      localArgs = ["push", remote, "HEAD:refs/heads/main"];
    } else if (args[0] === "ls-remote") {
      assert.deepEqual(args, ["ls-remote", "--exit-code", "origin", "refs/heads/main"]);
      localArgs = ["ls-remote", "--exit-code", remote, "refs/heads/main"];
    }
    try { return { code: 0, stdout: await git(root, localArgs) }; }
    catch (error) { return { code: typeof error.code === "number" ? error.code : 1, stdout: error.stdout || "" }; }
  };
  const verify = async (version, commit) => {
    verifyCalls.push({ version, commit });
    if (failVisibility) throw new Error("Fixture CDN still has the old file.");
    assert.equal(await git(remote, ["rev-parse", "main"]), commit);
    assert.equal(JSON.parse(await git(remote, ["show", "main:version.json"])).version, version);
  };
  return {
    directory, root, remote, calls, verifyCalls,
    options: { root, run, verify, log: quiet },
    failNpm(command) { failNpm = command; },
    failVisibility(value) { failVisibility = value; },
  };
}

test("standalone public preparation needs no internal project and never commits or pushes", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  await assert.rejects(readFile(path.join(f.directory, "LemonMCP/package.json")), { code: "ENOENT" });
  const head = await git(f.root, ["rev-parse", "HEAD"]);
  const source = await readFile(path.join(f.root, "src/index.ts"), "utf8");
  const result = await releaseLemonMCP({ ...f.options, version: "1.1.0", message: "Public-only release" });
  assert.deepEqual(result, { version: "1.1.0", published: false });
  const pkg = await json(path.join(f.root, "package.json"));
  assert.equal(pkg.version, "1.1.0");
  assert.equal(pkg.description, "Public project");
  assert.equal(pkg.scripts.test, "public tests");
  const lock = await json(path.join(f.root, "package-lock.json"));
  assert.equal(lock.version, "1.1.0");
  assert.equal(lock.packages[""].version, "1.1.0");
  assert.deepEqual(await json(path.join(f.root, "version.json")), { version: "1.1.0", message: "Public-only release" });
  assert.equal(await readFile(path.join(f.root, "src/index.ts"), "utf8"), source);
  assert.equal(await git(f.root, ["rev-parse", "HEAD"]), head);
  assert.equal(await git(f.remote, ["rev-parse", "main"]), head);
  assert.equal(f.calls.some(([, command]) => ["fetch", "commit", "push"].includes(command)), false);
  const npm = f.calls.filter(([command]) => command === "npm");
  assert.deepEqual(npm.map(([, command]) => command), ["ci", "run", "test"]);
  assert.deepEqual(npm[1].slice(0, 5), ["npm", "run", "docs:generate", "--", "--date"]);
});

test("preparation preserves reviewed public edits and ignores even conflicting sibling implementations", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  const sibling = path.join(f.directory, "LemonMCP");
  await mkdir(sibling);
  await writeFile(path.join(sibling, "package.json"), "not valid JSON; never read or change this\n");
  await writeFile(path.join(f.root, "src/index.ts"), "// Reviewed public candidate edit.\n");
  await writeFile(path.join(f.root, "src/public-only.ts"), "// This untracked source belongs to the public project.\n");
  await releaseLemonMCP({ ...f.options, version: "1.0.1" });
  assert.equal(await readFile(path.join(sibling, "package.json"), "utf8"), "not valid JSON; never read or change this\n");
  assert.equal(await readFile(path.join(f.root, "src/index.ts"), "utf8"), "// Reviewed public candidate edit.\n");
  assert.equal(await readFile(path.join(f.root, "src/public-only.ts"), "utf8"), "// This untracked source belongs to the public project.\n");
  assert.equal(await readFile(path.join(f.root, "test/public.test.cjs"), "utf8"), "// This public test must remain intact.\n");
});

test("repeat preparation retains same-version notes and document date, while a new version clears old notes", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  await releaseLemonMCP(f.options);
  assert.deepEqual(await json(path.join(f.root, "version.json")), { version: "1.0.0", message: "Existing notes" });
  assert.deepEqual(f.calls.find(([command, subcommand]) => command === "npm" && subcommand === "run"), ["npm", "run", "docs:generate"]);
  await releaseLemonMCP({ ...f.options, version: "1.0.1" });
  assert.deepEqual(await json(path.join(f.root, "version.json")), { version: "1.0.1" });
});

test("publisher CLI can load inside an isolated clone using only its own scripts", async (t) => {
  const f = await fixture(t);
  await mkdir(path.join(f.root, "scripts"));
  for (const filename of ["release.mjs", "update.mjs"]) {
    await copyFile(path.join(__dirname, "../scripts", filename), path.join(f.root, "scripts", filename));
  }
  const result = await exec(process.execPath, [path.join(f.root, "scripts/release.mjs"), "--help"], { cwd: f.directory, timeout: 30000 });
  assert.match(result.stdout, /prepare this public repository/);
  assert.equal(result.stderr, "");
});

test("version changes refresh current distribution metadata while retaining historical evidence and retry bytes", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  const historical = {
    sourceBaseline: { gitHead: "historical-app-sha", checkedAt: "2026-11-14", note: "Original audit" },
    sourceHashes: { "src/index.ts": "historical-source-hash" },
    validation: { device: "Historical Stack check", checkedAt: "2026-11-14" },
  };
  const manifestPath = path.join(f.root, "docs/manifest.json");
  await writeFile(manifestPath, JSON.stringify({
    manifestVersion: 1, checkedAt: "2026-01-01", package: { name: "lemonmcp", version: "1.0.0" },
    toolCount: 70, resourceCount: 1, canonicalSource: "old-location", ...historical,
  }, null, 2) + "\n");
  await writeFile(path.join(f.root, "docs/reference/tools.schema.json"), JSON.stringify({ toolCount: 77, resourceCount: 2 }));
  await releaseLemonMCP({ ...f.options, version: "1.1.0" });
  const manifest = await json(manifestPath);
  assert.deepEqual(manifest.package, { name: "lemonmcp", version: "1.1.0" });
  assert.equal(manifest.toolCount, 77);
  assert.equal(manifest.resourceCount, 2);
  assert.equal(manifest.canonicalSource, ".");
  assert.notEqual(manifest.checkedAt, "2026-01-01");
  for (const [key, value] of Object.entries(historical)) assert.deepEqual(manifest[key], value);
  const preparedBytes = await readFile(manifestPath, "utf8");
  await releaseLemonMCP(f.options);
  assert.equal(await readFile(manifestPath, "utf8"), preparedBytes);
});

test("malformed existing distribution JSON cannot reach the release commit", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  await writeFile(path.join(f.root, "docs/manifest.json"), "not JSON\n");
  const head = await git(f.root, ["rev-parse", "HEAD"]);
  await assert.rejects(releaseLemonMCP({ ...f.options, version: "1.1.0", publish: true }), SyntaxError);
  assert.equal(await git(f.root, ["rev-parse", "HEAD"]), head);
  assert.equal(f.calls.some(([, command]) => command === "commit" || command === "push"), false);
});

test("publish commits and pushes the public repository and verifies the exact version", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  const before = await git(f.root, ["rev-parse", "HEAD"]);
  const result = await releaseLemonMCP({ ...f.options, version: "1.1.0", message: "Ship public-only", publish: true });
  assert.equal(result.published, true);
  assert.notEqual(result.commit, before);
  assert.equal(await git(f.root, ["rev-parse", "HEAD"]), result.commit);
  assert.equal(await git(f.remote, ["rev-parse", "main"]), result.commit);
  assert.equal(await git(f.root, ["status", "--porcelain"]), "");
  assert.deepEqual(f.verifyCalls, [{ version: "1.1.0", commit: result.commit }]);
});

test("changed publication requires a version greater than remote main", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  const before = await git(f.root, ["rev-parse", "HEAD"]);
  await writeFile(path.join(f.root, "src/index.ts"), "// Changed public code.\n");
  await assert.rejects(releaseLemonMCP({ ...f.options, publish: true }), /version greater than origin\/main/);
  assert.equal(await git(f.root, ["rev-parse", "HEAD"]), before);
  assert.equal(f.calls.some(([, command]) => command === "push" || command === "commit"), false);
});

test("failed public tests leave candidate files but never create a release commit or push", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  const before = await git(f.root, ["rev-parse", "HEAD"]);
  f.failNpm("test");
  await assert.rejects(releaseLemonMCP({ ...f.options, version: "1.1.0", publish: true }), /npm test failed/);
  assert.equal((await json(path.join(f.root, "package.json"))).version, "1.1.0");
  assert.equal(await git(f.root, ["rev-parse", "HEAD"]), before);
  assert.equal(await git(f.remote, ["rev-parse", "main"]), before);
});

test("publish refuses non-main, unofficial origins or push destinations, and existing staged changes", async (t) => {
  const { releaseLemonMCP } = await publisher;
  for (const [kind, setup, pattern] of [
    ["branch", (f) => git(f.root, ["switch", "-c", "feature"]), /main branch/],
    ["origin", (f) => git(f.root, ["remote", "set-url", "origin", "https://example.invalid/lemon-mcp.git"]), /official.*origin/],
    ["push", (f) => git(f.root, ["remote", "set-url", "--push", "origin", "https://example.invalid/lemon-mcp.git"]), /single official origin push URL/],
    ["index", async (f) => { await writeFile(path.join(f.root, "staged.txt"), "Keep staged work.\n"); await git(f.root, ["add", "staged.txt"]); }, /already contains staged/],
  ]) {
    await t.test(kind, async (t) => {
      const f = await fixture(t);
      await setup(f);
      await assert.rejects(releaseLemonMCP({ ...f.options, version: "1.1.0", publish: true }), pattern);
      assert.equal((await json(path.join(f.root, "package.json"))).version, "1.0.0");
      assert.equal(f.calls.some(([, command]) => command === "push" || command === "commit"), false);
    });
  }
});

test("publisher rejects a child directory of another Git repository", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  await mkdir(path.join(f.root, "child"));
  const run = async (command, args, options) => {
    assert.equal(command, "git");
    return { code: 0, stdout: await git(options.cwd, args) };
  };
  await assert.rejects(releaseLemonMCP({ root: path.join(f.root, "child"), run, log: quiet }), /root of its standalone/);
});

test("arguments and API reject malformed versions, downgrades and oversized update notes", async (t) => {
  const { parseArguments, releaseLemonMCP } = await publisher;
  for (const args of [["--unknown"], ["--version"], ["--version", "1.0"], ["--version", "1.0.0-beta"], ["--message", "x".repeat(2001)]]) assert.throws(() => parseArguments(args));
  const f = await fixture(t);
  await assert.rejects(releaseLemonMCP({ ...f.options, version: "0.9.9" }), /decrease/);
  await assert.rejects(releaseLemonMCP({ ...f.options, message: "x".repeat(2001) }), /2000/);
  assert.equal(f.calls.some(([command]) => command === "npm"), false);
});

test("verification failure resumes the same candidate without another commit or push", async (t) => {
  const { releaseLemonMCP } = await publisher;
  const f = await fixture(t);
  f.failVisibility(true);
  await assert.rejects(releaseLemonMCP({ ...f.options, version: "1.1.0", publish: true }), /Remote main is at .*static version.json verification failed/);
  const pushed = await git(f.remote, ["rev-parse", "main"]);
  const commits = f.calls.filter(([, command]) => command === "commit").length;
  const pushes = f.calls.filter(([, command]) => command === "push").length;
  f.failVisibility(false);
  const result = await releaseLemonMCP({ ...f.options, publish: true });
  assert.equal(result.commit, pushed);
  assert.equal(f.calls.filter(([, command]) => command === "commit").length, commits);
  assert.equal(f.calls.filter(([, command]) => command === "push").length, pushes);
});
