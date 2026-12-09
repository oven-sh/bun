// usage: bun tools/train/install.js <executable> [pm]     It installs made-up packages from a registry on the loopback interface. pm: the commands around that
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const exe = process.argv[2], root = join(__dirname, "../.."), COUNT = 320;

let state = 12345;
const below = n => (state = (Math.imul(state, 1103515245) + 12345) >>> 0, Math.floor((state / 2 ** 32) * n));
const pick = all => all[below(all.length)], chance = n => below(n) === 0;
const word = () => Array.from({ length: 2 + below(2) }, () => pick("ba ce di fo gu ha ke li mo nu pa re si to vu za str qu in ex".split(" "))).join("");
const texts = ["engine/host/js/**/*.js", "lib/*.ts", "compiler/*.ts", "*.md"].flatMap(it => [...new Bun.Glob(it).scanSync(root)]).sort().map(it => readFileSync(join(root, it)));
const binary = readFileSync(process.execPath);

const scopes = Array.from({ length: 12 }, word), names = new Set();
while (names.size < COUNT) names.add((chance(4) ? `@${pick(scopes)}/` : "") + word() + (chance(2) ? "-" + word() : ""));
const all = [...names].map((name, at) => ({ name, at, isNative: at > COUNT - 30, tops: Array.from({ length: chance(3) ? 2 + below(2) : 1 }, (_, i) => [i + 1 + (at % 5), below(20), below(9)]) }));

function range({ name, tops }) {
  const [major, minor, patch] = pick(tops), last = tops.at(-1)[0];
  return pick([`^${major}.0.0`, `^${major}.${minor}.0`, `^${major}.${minor}.${patch}`, `^${major}.0.0`, `~${major}.${minor}.0`, `${major}.${minor}.${patch}`, `${major}.x`,
    `>=${major}.0.0 <${major + 1}.0.0`, `^${major}.0.0 || ^${last}.0.0`, `>= ${major}`, "*", `^${major}.0.0-0`, `${major}`, `${major}.0.0 - ${major}.${minor}.${patch}`, `npm:${name}@^${major}`]);
}
const later = (it, most, holds) => Object.fromEntries(Array.from({ length: below(most) }, () => all[it.at + 1 + below(COUNT - it.at - 1)]).filter(other => other && holds(other)).map(other => [other.name, range(other)]));
const unlessEmpty = (key, value) => (Object.keys(value).length > 0 ? { [key]: value } : {});

function describe(it, version) {
  const peers = chance(5) ? later(it, 3, other => !other.isNative && other.tops.length === 1) : {};
  return {
    name: it.name, version,
    ...unlessEmpty("dependencies", it.isNative || chance(3) ? {} : later(it, chance(8) ? 24 : 7, other => !other.isNative)),
    ...unlessEmpty("optionalDependencies", it.at % 40 === 3 ? Object.fromEntries(all.filter(other => other.isNative && chance(3)).map(other => [other.name, other.tops[0].join(".")])) : {}),
    ...unlessEmpty("peerDependencies", peers),
    ...unlessEmpty("peerDependenciesMeta", Object.fromEntries(Object.keys(peers).filter(() => chance(2)).map(name => [name, { optional: true }]))),
    ...unlessEmpty("devDependencies", later(it, 16, () => true)),
    ...(it.at % 9 === 0 && { bin: it.at % 2 ? "bin/cli.js" : { [it.name.split("/").at(-1)]: "bin/cli.js", [word()]: "./bin/cli.js" } }),
    ...(it.isNative && { os: [["linux", "darwin", "win32", "!win32"][it.at % 4]], cpu: [["x64", "arm64", "x64"][it.at % 3]], ...(it.at % 5 === 0 && { libc: ["glibc"] }) }),
    ...(chance(2) && { engines: { node: `>=${8 + below(12)}` } }),
    ...(version === "" && chance(8) && { deprecated: `Please use "${word()}" — this is no longer supported` }),
    ...(chance(6) && { funding: { url: "https://example.com/" + word() } }),
    ...(it.at % 50 === 7 && { hasInstallScript: true, scripts: { postinstall: "exit 0" } }),
  };
}

function filesOf(it, about) {
  const files = { "package/package.json": JSON.stringify({ ...about, description: word(), main: "index.js", keywords: [word(), word()], license: "MIT" }, null, 2), "package/bin/cli.js": "#!/usr/bin/env node\n" };
  const folders = ["", "lib/", "dist/", "dist/esm/", `src/${word()}/`, `src/${word()}/${word()}/`, ...(chance(20) ? [Array.from({ length: 24 }, word).join("/") + "/"] : [])];
  for (let i = chance(20) ? 100 + below(300) : 2 + below(chance(3) ? 40 : 8); i > 0; i--) {
    const text = pick(texts), from = below(text.length);
    files[`package/${pick(folders)}${word()}${i}${pick([".js", ".d.ts", ".mjs", ".json", ".md", ".js.map"])}`] = text.subarray(from, from + (chance(12) ? 60000 : 200 + below(3000)));
  }
  if (it.isNative) files["package/addon.node"] = binary.subarray(it.at << 15, (it.at << 15) + (it.at % 12 === 0 ? 7 << 20 : 1 << 16));
  return files;
}

async function main() {
  const served = new Map(), server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: ({ url }) => served.get(decodeURIComponent(new URL(url).pathname))?.() ?? new Response("{}", { status: 404 }) });
  const dist = (path, integrity) => ({ shasum: Bun.SHA1.hash(path, "hex"), tarball: server.url + path, fileCount: below(99), integrity, signatures: [{ sig: Bun.SHA512.hash(path, "base64"), keyid: "SHA256:" + word() }], unpackedSize: below(1e6) });
  for (const it of all) {
    const versions = {}, pathOf = version => `${it.name}/-/${it.name.split("/").at(-1)}-${version}.tgz`, some = chance(30) ? 300 : 3 + below(40);
    for (const [major, minor, patch] of it.tops) {
      let about = describe(it, "");
      for (let i = 0; i < some; i++) {
        if (chance(6)) about = describe(it, "");
        const version = `${major}.0.0-${pick(["alpha", "beta", "rc", "canary-" + word()])}.${i}`;
        versions[version] = { ...about, version, dist: dist(pathOf(version), "sha512-" + Bun.SHA512.hash(version, "base64")) };
      }
      for (let i = 0; i < minor; i++) versions[`${major}.${i}.0`] = { ...about, version: `${major}.${i}.0`, dist: dist(pathOf(`${major}.${i}.0`), "sha512-" + Bun.SHA512.hash(it.name, "base64")) };
      const version = `${major}.${minor}.${patch}`, { scripts, ...shown } = (about = describe(it, version));
      const bytes = await new Bun.Archive(filesOf(it, about), { compress: "gzip" }).bytes();
      served.set("/" + pathOf(version), () => new Response(bytes));
      versions[version] = { ...shown, dist: dist(pathOf(version), "sha512-" + Bun.SHA512.hash(bytes, "base64")) };
    }
    const manifest = Bun.gzipSync(JSON.stringify({ name: it.name, "dist-tags": { latest: it.tops.at(-1).join(".") }, versions, modified: "2020-02-03T04:05:06.789Z" }));
    served.set("/" + it.name, () => new Response(manifest, { headers: { "content-type": "application/vnd.npm.install-v1+json", "content-encoding": "gzip", "cache-control": "public, max-age=300", etag: `"${it.at}"` } }));
  }

  const home = mkdtempSync(join(require("node:os").tmpdir(), "lesson-")), project = join(home, "project"), cache = join(home, "cache");
  const wanted = (from, count) => Object.fromEntries(all.slice(from, from + count).map(it => [it.name, "^" + it.tops.at(-1).join(".")]));
  const write = (path, value) => (mkdirSync(join(project, path, ".."), { recursive: true }), writeFileSync(join(project, path), typeof value === "string" ? value : JSON.stringify(value, null, 2)));
  const remove = (...paths) => paths.forEach(path => rmSync(path === "cache" ? cache : join(project, path), { recursive: true, force: true }));
  const forgetManifests = () => [...new Bun.Glob("*.npm").scanSync(cache)].forEach(it => rmSync(join(cache, it)));
  // No variable names another registry or a proxy.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(PATH|DOUGH_\w+)$/.test(name))), HOME: home, TMPDIR: home, BUN_INSTALL_CACHE_DIR: cache, DO_NOT_TRACK: "1" };
  async function run(...args) {
    const it = Bun.spawn([exe, ...args], { cwd: project, env, stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([it.stdout.text(), it.stderr.text(), it.exited]);
    console.log(args.join(" "), code, (code === 0 ? out : err).trim().split("\n").at(-1));
  }
  async function around(hasWorkspaces) {
    const [some, other] = [all[3].name, all[7].name], lines = "pm ls|pm ls --all|pm licenses ls|pm licenses ls --json|pm hash|pm hash-string|pm bin|pm cache|pm untrusted|pm default-trusted|pm pkg get name|pm pkg set a.b=1|" +
      `pm pkg delete a|pm version patch --no-git-tag-version|why ${all[200].name}|why ${some}|info ${some}|info ${other} version|outdated|audit|audit --json|dedupe|prune|install --dry-run|install --lockfile-only|link|unlink|` +
      `pm pack --dry-run|pm pack --quiet --destination ../packed|publish --dry-run|pm diff ./node_modules/${some} ./node_modules/${other}|pm diff --stat ./node_modules/${some} ./node_modules/${other}|run|run one|run --shell=bun two|run --parallel one two|` +
      `getcompletes z|--help|install --help|create mine ../made --no-git${hasWorkspaces ? "|run --filter * one|run --filter w2 one|run --workspaces one|install --filter w3|outdated --filter *" : ""}`;
    for (let i = 0; i < 2; i++) {
      for (const line of lines.split("|")) await run(...line.split(" "));
      await run("exec", "echo a | cat && ls");
      await run("patch", other);
      write(`node_modules/${other}/added${i}.js`, "1;\n");
      await run("patch", "--commit", "node_modules/" + other);
      await run("init", "-y", "../new");
      remove("../made", "../new", "../packed");
    }
    await run("install", "--yarn");
    remove("bun.lock");
    await run("pm", "migrate");
  }
  served.set("/-/npm/v1/security/advisories/bulk", () => Response.json({ [all[3].name]: [{ id: 7, url: "https://example.com/7", title: word(), severity: "moderate", vulnerable_versions: "<50.0.0", cwe: [], cvss: { score: 5 } }] }));
  Object.assign(env, { BUN_INSTALL: join(home, "global"), BUN_CREATE_DIR: join(home, "templates"), BUN_CONFIG_REGISTRY: server.url.href, NPM_CONFIG_TOKEN: "none" });
  write("../templates/mine/package.json", { name: "mine", dependencies: wanted(10, 3) });
  for (const [linker, hasWorkspaces] of [["hoisted", false], ["isolated", true], ["hoisted", true], ["isolated", false]].slice(0, process.argv[3] === "pm" ? 2 : 4)) {
    remove("", "cache");
    write("bunfig.toml", `[install]\nregistry = "${server.url}"\nlinker = "${linker}"\n`);
    write("package.json", { name: "lesson", version: "1.0.0", files: ["packages", "*.toml"], scripts: { one: "echo one", two: "echo a && echo b" }, dependencies: wanted(0, 30), devDependencies: wanted(30, 20), ...(hasWorkspaces && { workspaces: { packages: ["packages/*"], catalog: wanted(60, 5) } }) });
    for (let i = 0; hasWorkspaces && i < 6; i++) write(`packages/w${i}/package.json`, { name: "w" + i, version: "1.0.0", scripts: { one: "echo w" }, dependencies: { ...wanted(70 + i * 8, 12), [all[60].name]: "catalog:", ...(i > 0 && { ["w" + (i - 1)]: "workspace:*" }) } });
    await run("install");
    if (process.argv[3] === "pm") {
      await around(hasWorkspaces);
      continue;
    }
    for (let i = 0; i < 2; i++) {
      await run("install");
      remove("bun.lock");
      await run("install");
      remove("node_modules");
      await run("install", "--frozen-lockfile");
      remove("bun.lock");
      forgetManifests();
      await run("install", "--ignore-scripts");
    }
    remove("node_modules", "cache");
    await run("install");
    await run("add", all[150].name, `${all[151].name}@^${all[151].tops[0][0]}`);
    await run("remove", all[150].name);
    await run("update");
    await run("outdated");
    await run("why", all[200].name);
    await run("pm", "ls", "--all");
    await run("install", "--production");
  }
  rmSync(home, { recursive: true, force: true });
  process.exit();
}
main();
