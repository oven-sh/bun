// The built-in `@next/next` rules under an ESLint config, where they report what `@next/eslint-plugin-next` reports.
//
// Each expectation is what ESLint 10.17.0 reports for the same files with the package: with 16.5.3, or with the
// version that the test names. A comment says so where the built-in rule reports something else on purpose.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { mkdirSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

// A debug build takes seconds to start.
const timeout = isDebug || isASAN ? 120_000 : 10_000;

/** A stand-in for the package. Its rule reports nothing, so every report is the built-in rule's. */
const installed = (version: string) => ({
  "node_modules/@next/eslint-plugin-next/package.json": JSON.stringify({
    name: "@next/eslint-plugin-next",
    version,
    main: "index.js",
  }),
  "node_modules/@next/eslint-plugin-next/index.js": `module.exports = {
  meta: { name: "@next/eslint-plugin-next" },
  rules: { "no-html-link-for-pages": { create() { return {}; } } },
};\n`,
});

const pages = (names: string[]) => Object.fromEntries(names.map(it => [it, "export default () => null;\n"]));

/** A file of `<a>` elements with the attributes `links`, linted with `rootDir` as `settings.next.rootDir`. */
type Probe = { name: string; rootDir?: string | string[]; links: string[] };

/**
 * Returns what `@next/next/no-html-link-for-pages` reports for each probe: the attributes of the `<a>` and the path
 * in the message, as `href="/about" => /about/`.
 */
async function reported(
  files: Record<string, string>,
  probes: Probe[],
  { version = "16.5.3", symlinks = {} as Record<string, string> } = {},
) {
  const blocks = probes.map((it, index) => ({
    files: [`probes/${index}.jsx`],
    ...(it.rootDir === undefined ? {} : { settings: { next: { rootDir: it.rootDir } } }),
  }));
  const probe = (it: Probe) =>
    `export default () => (\n  <>\n${it.links.map(link => `    <a ${link}>x</a>\n`).join("")}  </>\n);\n`;
  using dir = tempDir("next-rules", {
    ...installed(version),
    ...files,
    ...Object.fromEntries(probes.map((it, index) => [`probes/${index}.jsx`, probe(it)])),
    "eslint.config.js": `const next = require("@next/eslint-plugin-next");
module.exports = [
  {
    files: ["**/*.jsx"],
    plugins: { "@next/next": next },
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { "@next/next/no-html-link-for-pages": "error" },
  },
  ...${JSON.stringify(blocks)},
];\n`,
  });
  for (const [path, target] of Object.entries(symlinks)) {
    mkdirSync(dirname(join(String(dir), path)), { recursive: true });
    symlinkSync(target, join(String(dir), path));
  }
  await using proc = spawn({
    cmd: [bunExe(), "lint", "-f", "json", "probes"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (!stdout.startsWith("["))
    throw new Error(`bun lint printed no results (exit code ${exitCode}):\n${stdout}${stderr}`);
  const results: { filePath: string; messages: { ruleId: string; message: string; line: number }[] }[] =
    JSON.parse(stdout);
  const reports = Object.fromEntries(probes.map(it => [it.name, [] as string[]]));
  for (const { filePath, messages } of results) {
    const it = probes[Number(/(\d+)\.jsx$/.exec(filePath)![1])];
    for (const { ruleId, message, line } of messages) {
      const path = /^Do not use an `<a>` element to navigate to `(.*)`\. Use `<Link \/>` from `next\/link` instead\./;
      // The elements start on the third line.
      reports[it.name].push(`${it.links[line - 3]} => ${path.exec(message)?.[1] ?? `${ruleId}: ${message}`}`);
    }
  }
  return { reports, exitCode };
}

/** What is reported for `<a href="/about">` and so on: `href="/about" => /about/`. */
const to = (...paths: string[]) => paths.map(it => `href="${it}" => ${it}/`);

describe.concurrent("@next/next/no-html-link-for-pages", () => {
  test(
    "looks for pages in the directories that settings.next.rootDir matches",
    async () => {
      const files = pages([
        "pages/home.js",
        "apps/web/pages/about.js",
        "apps/docs/pages/guide.js",
        "packages/ui/pages/deep.js",
        "apps/.hidden/pages/secret.js",
        "apps/web/sub/pages/nested.js",
      ]);
      const links = ["/home", "/about", "/guide", "/deep", "/secret", "/nested"].map(it => `href="${it}"`);
      const table: [rootDir: string | string[] | undefined, reports: string[]][] = [
        [undefined, to("/home")],
        ["apps/*/", to("/about", "/guide")],
        [["apps/*/", "packages/*/"], to("/about", "/guide", "/deep")],
        ["apps/**", to("/about", "/guide", "/nested")],
        ["apps/{web,docs}", to("/about", "/guide")],
        // fast-glob expands the braces first, so `apps/web` is where it starts, not a result.
        ["apps/{web,docs}/**", to("/nested")],
        ["{.,packages/ui}", to("/home", "/deep")],
        ["apps/web", to("/about")],
        ["./apps/web/", to("/about")],
        ["apps\\web", to("/about")],
        ["apps/.*", to("/secret")],
        ["apps/w?b", to("/about")],
        ["apps/[wd]*", to("/about", "/guide")],
        ["nope/*", []],
        // The rule finds no root for what it can't match exactly as fast-glob does, so it reports nothing, where
        // ESLint reports `/about` and `/secret`, `/about` and `/guide`, and `/about` and `/guide`.
        ["apps/!(docs)", []],
        ["apps/@(web|docs)", []],
        ["apps/{web,docs,!x}", []],
      ];
      const probes = table.map(([rootDir]) => ({ name: JSON.stringify(rootDir) ?? "none", rootDir, links }));
      expect(await reported(files, probes)).toEqual({
        reports: Object.fromEntries(table.map(([, reports], index) => [probes[index].name, reports])),
        exitCode: 1,
      });
    },
    timeout,
  );

  test.skipIf(isWindows)(
    "reads a link to a file as a page, and no link to a directory but a root",
    async () => {
      const files = pages([
        "site/pages/index.js",
        "elsewhere/dir/inner.js",
        "elsewhere/real.js",
        "shared-pages/x.js",
        "shared-pages/nested/y.js",
        "packages/real/pages/r.js",
        "other/pages/l.js",
      ]);
      const symlinks = {
        "site/pages/linkeddir": "../../elsewhere/dir",
        "site/pages/linkedfile.js": "../../elsewhere/real.js",
        "site/pages/self": ".",
        "site/pages/old.js": "gone.js",
        "linked-pages/pages": "../shared-pages",
        "packages/linked": "../other",
        "packages/real/up": "..",
      };
      const paths = ["/", "/linkeddir/inner", "/inner", "/linkedfile", "/real", "/self", "/self/linkedfile", "/old"];
      const links = [...paths, "/x", "/nested/y", "/r", "/l"].map(it => `href="${it}"`);
      const table: [rootDir: string, reports: string[]][] = [
        // ESLint also reports `/old`: the package takes the name of a link to nothing for a page.
        ["site", ['href="/" => /', ...to("/linkedfile")]],
        ["linked-pages", to("/x", "/nested/y")],
        ["packages/*/", to("/r", "/l")],
        // `packages/real/up` is a link to `packages`.
        ["packages/**", to("/r", "/l")],
        ["packages/l*", to("/l")],
        ["packages/linked", to("/l")],
      ];
      const probes = table.map(([rootDir]) => ({ name: rootDir, rootDir, links }));
      expect(await reported(files, probes, { symlinks })).toEqual({
        reports: Object.fromEntries(table),
        exitCode: 1,
      });
    },
    timeout,
  );

  // With the package, ESLint goes around such links until the system refuses the path: 2^40 directories for two.
  test.skipIf(isWindows)(
    "finds each directory once under `**` where links lead back up",
    async () => {
      const files = pages(["mono/a/pages/in-a.js", "mono/b/pages/in-b.js", "mono/b/deep/c/pages/in-c.js"]);
      const symlinks = {
        "mono/a/up": "..",
        "mono/a/self": ".",
        "mono/b/up": "..",
        "mono/b/deep/top": "../..",
        "mono/b/deep/c/a": "../../../a",
      };
      const links = ["/in-a", "/in-b", "/in-c", "/nope"].map(it => `href="${it}"`);
      const probes = [{ name: "mono/**", rootDir: "mono/**", links }];
      expect(await reported(files, probes, { symlinks })).toEqual({
        reports: { "mono/**": to("/in-a", "/in-b", "/in-c") },
        exitCode: 1,
      });
    },
    timeout,
  );

  test(
    "makes the regular expressions of the package from the names of the pages",
    async () => {
      const trees: Record<string, { files: string[]; links: string[]; reports: string[] }> = {
        // A route group is no part of the path, and a page without a parameter at its end never matches.
        "groups": {
          files: ["app/(site)/page.tsx", "app/docs/[[...slug]]/page.tsx", "app/about/page.tsx"],
          links: [
            'href="/"',
            'href="/docs"',
            'href="/docs/a/b"',
            'href="/docs/v1.2/x"',
            'href="/docsx"',
            'href="/about"',
          ],
          reports: ['href="/" => /', ...to("/docs", "/docs/a/b")],
        },
        "src-app": {
          files: ["src/app/[slug]/page.tsx"],
          links: [
            'href="/anything"',
            'href="/a/b"',
            'href="/a.b/c"',
            'href="anything"',
            'href="https://example.com/a"',
          ],
          reports: to("/anything", "/a/b"),
        },
        // The name of a page is the source of a regular expression.
        "quantifiers": {
          files: ["pages/a{2}.tsx", "pages/e.f.tsx", "app/g{0,1}/page.tsx"],
          links: ['href="/aa"', 'href="/a{2}"', 'href="/exf"', 'href="/ef"', 'href="/"', 'href="/g"'],
          reports: [...to("/aa", "/exf"), 'href="/" => /'],
        },
        // ESLint ends with exit code 2 there: the package throws for a name that is no regular expression.
        "invalid": {
          files: ["pages/c++.tsx", "pages/ok.tsx"],
          links: ['href="/c"', 'href="/ok"'],
          reports: to("/ok"),
        },
        ...(isWindows
          ? {}
          : {
              "pipe": {
                files: ["pages/a|b.tsx"],
                links: ['href="/abc"', 'href="/xb"', 'href="b"', 'href="/x"', 'href="/ba"'],
                reports: [...to("/abc", "/xb"), 'href="b" => b/'],
              },
              // The package tests `undefined` where the path is empty.
              "undefined": {
                files: ["app/x|undefined/page.tsx"],
                links: ['href=""', 'href="#top"', 'href="/x"', 'href="/undefined"'],
                reports: ['href="" => undefined', ...to("/x")],
              },
            }),
      };
      const names = Object.keys(trees);
      const files = pages(names.flatMap(name => trees[name].files.map(file => `trees/${name}/${file}`)));
      const probes = names.map(name => ({ name, rootDir: `trees/${name}`, links: trees[name].links }));
      expect(await reported(files, probes)).toEqual({
        reports: Object.fromEntries(names.map(name => [name, trees[name].reports])),
        exitCode: 1,
      });
    },
    timeout,
  );

  // Before 16.5 the package only read an `href` and a `target` that are string literals, and it reported an element
  // once for each page that the link matches: here `about`, `[id]` and `[slug]`.
  test.each([
    ["16.5.3", ['href="/about" => /about/', 'href={"/about"} => /about/']],
    [
      "16.4.6",
      [...Array(3).fill('href="/about" => /about/'), ...Array(3).fill('href="/about" target={"_blank"} => /about/')],
    ],
  ])(
    "reports what version %s of the package reports",
    async (version, reports) => {
      const files = pages(["pages/about.js", "pages/[id].js", "pages/[slug].js"]);
      const links = [
        'href="/about"',
        'href={"/about"}',
        'href="/about" target={"_blank"}',
        'href="/about" target="_blank"',
        'href="/a.b"',
      ];
      expect(await reported(files, [{ name: version, links }], { version })).toEqual({
        reports: { [version]: reports },
        exitCode: 1,
      });
    },
    timeout,
  );
});
