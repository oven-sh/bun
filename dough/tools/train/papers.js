// Differences between texts, patches, archives, and modules that plugins make up.
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const repository = process.env.REPOSITORY, at = mkdtempSync(require("node:os").tmpdir() + "/papers-");
const find = (pattern, where) => [...new Bun.Glob(pattern).scanSync({ cwd: `${repository}/${where}` })].sort().map(path => [path, readFileSync(`${repository}/${where}/${path}`, "utf8")]);
const texts = [...find("**/*.mdx", "docs/runtime"), ...find("*.ts", "scripts/build"), ...find("*.rs", "src/semver")];

let seed = 3;
const below = most => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % most;
const edited = (text, seldom) =>
  text.split("\n").flatMap(line => (below(seldom) > 0 ? [line] : [[], [line, "// " + line], [line.replace(/\w+/, "changed")], ["  " + line]][below(4)])).join("\n");

function differences() {
  for (const [name, text] of texts)
    for (const seldom of [3, 20, 150]) {
      const other = edited(text, seldom), most = 500 + below(14000), start = [text.slice(0, most), other.slice(0, most)];
      for (const options of [undefined, { ignoreWhitespace: true }, { ignoreCase: true }, { stripTrailingCr: true }, { maxEditLength: 1 + below(200) }])
        Bun.diff.lines(text, other, options);
      Bun.diff.words(...start), Bun.diff.chars(start[0].slice(0, most >> 2), start[1].slice(0, most >> 2)), Bun.diff.hunks(text, other);
      const [a, b] = start.map(it => it.split(/\s+/));
      Bun.diff.arrays(a, b), Bun.diff.arrays(a.map(it => it.charCodeAt(0)), b.map(it => it.charCodeAt(0)));
      for (let i = 1; i < a.length; i += 9) Bun.diff.chars(a[i - 1], a[i]), Bun.diff.lines(a.slice(i, i + 4).join("\n"), b.slice(i, i + 4).join("\n"));
      const patch = Bun.diff.createPatch(text, other, { oldFileName: name, newFileName: name });
      Bun.diff.parsePatch(patch), Bun.diff.applyPatch(text, patch);
    }
}

async function archives() {
  for (let round = 0; round < 16; round++) {
    const files = Object.fromEntries(texts.filter((_, i) => (i + round) % (2 + (round % 9)) === 0));
    for (const options of [undefined, { compress: "gzip" }, { format: "zip" }, { format: "zip", level: 1 }]) {
      const bytes = await new Bun.Archive(files, options).bytes();
      for (const file of (await new Bun.Archive(bytes).files()).values()) await file.text();
      await new Bun.Archive(bytes).files("**/*.ts"), await new Bun.Archive(bytes).extract(`${at}/${round}`);
    }
    await Bun.Archive.write(`${at}/written.zip`, files);
  }
}

async function plugins() {
  Bun.plugin({
    name: "makes up",
    setup(build) {
      build.onResolve({ filter: /^text\d+$/, namespace: "made" }, ({ path }) => ({ path, namespace: "made" }));
      build.onLoad({ filter: /[0-6]$/, namespace: "made" }, ({ path }) => ({ contents: `export const name: string = "${path}";`, loader: "ts" }));
      build.onLoad({ filter: /[78]$/, namespace: "made" }, async ({ path }) => ({ contents: `{"name":"${path}"}`, loader: "json" }));
      build.onLoad({ filter: /9$/, namespace: "made" }, ({ path }) => ({ exports: { name: path }, loader: "object" }));
    },
  });
  for (let i = 0; i < 3000; i++) await import("made:text" + i);
}

differences();
archives().then(plugins).finally(() => rmSync(at, { recursive: true, force: true }));
