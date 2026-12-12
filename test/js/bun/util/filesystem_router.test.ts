import { FileSystemRouter } from "bun";
import { heapStats } from "bun:jsc";
import { expect, it } from "bun:test";
import fs, { mkdirSync, rmSync } from "fs";
import { bunEnv, bunExe, bunRun, isASAN, isMacOS, isWindows, normalizeBunSnapshot, tempDir, tmpdirSync } from "harness";
import path, { dirname } from "path";

function createTree(basedir: string, paths: string[]) {
  for (const end of paths) {
    const abs = path.join(basedir, end);
    try {
      const dir = dirname(abs);
      if (dir.length > 0 && dir !== "/") fs.mkdirSync(dir, { recursive: true });
    } catch (e) {}
    fs.writeFileSync(abs, "export default " + JSON.stringify(end) + ";\n");
  }
}
var count = 0;
function make(files: string[]) {
  const dir = tmpdirSync().replaceAll("\\", "/");
  rmSync(dir, {
    recursive: true,
    force: true,
  });

  createTree(dir, files);
  if (files.length === 0) mkdirSync(dir, { recursive: true });
  return {
    dir,
  };
}

it("should find files", () => {
  const { dir } = make([
    `index.tsx`,
    `[id].tsx`,
    `a.tsx`,
    `abc/index.tsx`,
    `abc/[id].tsx`,
    `abc/def/[id].tsx`,
    `abc/def/ghi/index.tsx`,
    `abc/def/ghi/[id].tsx`,
    `abc/def/ghi/jkl/index.tsx`,
    `abc/def/ghi/jkl/[id].tsx`,
    `abc/def/index.tsx`,
    `b.tsx`,
    `foo/[id].tsx`,
    `catch-all/[[...id]].tsx`,

    // https://github.com/oven-sh/bun/issues/8276
    // https://github.com/oven-sh/bun/issues/8278
    ...Array.from({ length: 65 }, (_, i) => `files/a${i}.tsx`),
  ]);

  const router = new FileSystemRouter({
    dir,
    fileExtensions: [".tsx"],
    style: "nextjs",
  });

  const routes = router.routes;
  const fixture: Record<string, string> = {
    "/": `${dir}/index.tsx`,
    "/[id]": `${dir}/[id].tsx`,
    "/a": `${dir}/a.tsx`,
    "/abc": `${dir}/abc/index.tsx`,
    "/abc/[id]": `${dir}/abc/[id].tsx`,
    "/abc/def/[id]": `${dir}/abc/def/[id].tsx`,
    "/abc/def/ghi": `${dir}/abc/def/ghi/index.tsx`,
    "/abc/def/ghi/[id]": `${dir}/abc/def/ghi/[id].tsx`,
    "/abc/def/ghi/jkl": `${dir}/abc/def/ghi/jkl/index.tsx`,
    "/abc/def/ghi/jkl/[id]": `${dir}/abc/def/ghi/jkl/[id].tsx`,
    "/abc/def": `${dir}/abc/def/index.tsx`,
    "/b": `${dir}/b.tsx`,
    "/foo/[id]": `${dir}/foo/[id].tsx`,
    "/catch-all/[[...id]]": `${dir}/catch-all/[[...id]].tsx`,

    // https://github.com/oven-sh/bun/issues/8276
    // https://github.com/oven-sh/bun/issues/8278
    ...Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`/files/a${i}`, `${dir}/files/a${i}.tsx`])),
  };

  for (const route in fixture) {
    if (!(route in routes)) {
      throw new Error(`Route ${route} not found`);
    }

    expect(routes[route]).toBe(fixture[route]);
  }

  expect(Object.keys(routes).length).toBe(Object.keys(fixture).length);
  expect(Object.values(routes).length).toBe(Object.values(fixture).length);
});

it("should handle routes under GC pressure", () => {
  // Regression test for BUN-1K54: fromEntries used ObjectInitializationScope
  // with putDirect, which could crash when GC triggers during string allocation.
  const files = Array.from({ length: 128 }, (_, i) => `route${i}/index.tsx`);
  const { dir } = make(files);

  const router = new FileSystemRouter({
    dir,
    fileExtensions: [".tsx"],
    style: "nextjs",
  });

  // Access routes repeatedly with GC pressure to exercise the fromEntries path
  for (let i = 0; i < 10; i++) {
    Bun.gc(true);
    const routes = router.routes;
    const keys = Object.keys(routes);
    expect(keys.length).toBe(128);
    for (let j = 0; j < 128; j++) {
      expect(routes[`/route${j}`]).toBe(`${dir}/route${j}/index.tsx`);
    }
  }
});

it("should handle empty dirs", () => {
  const { dir } = make([]);

  const router = new FileSystemRouter({
    dir,
    fileExtensions: [".tsx"],
    style: "nextjs",
  });

  // assert this doesn't crash
  // @ts-ignore
  expect(router.bar).toBeUndefined();

  const routes = router.routes;
  expect(Object.keys(routes).length).toBe(0);
  expect(Object.values(routes).length).toBe(0);
});

it("should match dynamic routes", () => {
  // set up the test
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  const { name, filePath } = router.match("/posts/hello-world")!;

  expect(name).toBe("/posts/[id]");
  expect(filePath).toBe(`${dir}/posts/[id].tsx`);
});

it(".params works on dynamic routes", () => {
  // set up the test
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  const {
    params: { id },
  } = router.match("/posts/hello-world")!;

  expect(id).toBe("hello-world");
});

it("should support static routes", () => {
  // set up the test
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx", "posts/hey.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  const { name, params, filePath } = router.match("/posts/hey")!;

  expect(name).toBe("/posts/hey");
  expect(filePath).toBe(`${dir}/posts/hey.tsx`);
});

it("should support optional catch-all routes", () => {
  // set up the test
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx", "posts/hey.tsx", "posts/[[...id]].tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  for (let fixture of ["/posts/123", "/posts/hey", "/posts/zorp", "/posts", "/index", "/posts/"]) {
    expect(router.match(fixture)?.name).not.toBe("/posts/[[...id]]");
  }

  for (let fixture of ["/posts/hey/there", "/posts/hey/there/you", "/posts/zorp/123"]) {
    const { name, params, filePath } = router.match(fixture)!;

    expect(name).toBe("/posts/[[...id]]");
    expect(filePath).toBe(`${dir}/posts/[[...id]].tsx`);
    expect(params.id).toBe(fixture.split("/").slice(2).join("/"));
  }
});

it("should support catch-all routes", () => {
  // set up the test
  const { dir } = make([
    "index.tsx",
    "posts/[id].tsx",
    "posts.tsx",
    "posts/hey.tsx",
    "posts/[...id].tsx",
    "posts/wow/[[...id]].tsx",
  ]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  for (let fixture of ["/posts/123", "/posts/hey", "/posts/zorp", "/posts", "/index", "/posts/"]) {
    const match = router.match(fixture);
    expect(match?.name).not.toBe("/posts/[...id]");
  }

  for (let fixture of ["/posts/hey/there", "/posts/hey/there/you", "/posts/zorp/123"]) {
    const { name, params, filePath } = router.match(fixture)!;

    expect(name).toBe("/posts/[...id]");
    expect(filePath).toBe(`${dir}/posts/[...id].tsx`);
    expect(params.id).toBe(fixture.split("/").slice(2).join("/"));
  }

  // The static "wow" beats "[...id]" at the same depth.
  for (const [fixture, params] of [
    ["/posts/wow", {}],
    ["/posts/wow/hey/there", { id: "hey/there" }],
  ] as const) {
    const match = router.match(fixture);
    expect({ fixture, match: match && { name: match.name, filePath: match.filePath, params: match.params } }).toEqual({
      fixture,
      match: { name: "/posts/wow/[[...id]]", filePath: `${dir}/posts/wow/[[...id]].tsx`, params },
    });
  }
});

type Expected = Record<string, { name: string; params: Record<string, string> } | null>;
function matchAll(files: readonly string[], urls: string[]) {
  const { dir } = make([...files]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });
  const actual: Expected = {};
  for (const url of urls) {
    const match = router.match(url);
    actual[url] = match && { name: match.name, params: match.params };
  }
  return actual;
}

// Next.js accepts each of these trees. The expected route and params are what next@16.4.3
// gives: getSortedRoutes() orders the pages, and the first page whose route regex matches
// the path wins. At the first segment where two pages differ, a static segment beats
// [param], which beats [...rest], which beats [[...rest]]. (Next.js splits a catch-all
// value into an array, Bun keeps it as one string.)
it.each([
  {
    title: "a static directory beats a dynamic segment beside it",
    files: ["[slug].tsx", "opt/[[...rest]].tsx"],
    expected: {
      "/opt": { name: "/opt/[[...rest]]", params: {} },
      "/opt/x/y": { name: "/opt/[[...rest]]", params: { rest: "x/y" } },
      "/other": { name: "/[slug]", params: { slug: "other" } },
      "/": null,
    },
  },
  {
    title: "a static directory beats a catch-all beside it",
    files: ["posts/[...id].tsx", "posts/wow/[[...id]].tsx"],
    expected: {
      "/posts/wow": { name: "/posts/wow/[[...id]]", params: {} },
      "/posts/wow/hey/there": { name: "/posts/wow/[[...id]]", params: { id: "hey/there" } },
      "/posts/hey": { name: "/posts/[...id]", params: { id: "hey" } },
      "/posts": null,
    },
  },
  {
    title: "a static directory below a dynamic one beats the catch-all beside it",
    files: ["[team]/[...rest].tsx", "[team]/docs/[[...path]].tsx"],
    expected: {
      "/acme/docs": { name: "/[team]/docs/[[...path]]", params: { team: "acme" } },
      "/acme/docs/intro": { name: "/[team]/docs/[[...path]]", params: { team: "acme", path: "intro" } },
      "/acme/billing": { name: "/[team]/[...rest]", params: { team: "acme", rest: "billing" } },
      "/acme": null,
    },
  },
  {
    title: "a static first segment beats a dynamic one, whatever follows",
    files: ["[org]/[repo].tsx", "docs/[...path].tsx", "blog/[[...slug]].tsx"],
    expected: {
      "/docs/intro": { name: "/docs/[...path]", params: { path: "intro" } },
      "/docs": null,
      "/blog": { name: "/blog/[[...slug]]", params: {} },
      "/blog/hello": { name: "/blog/[[...slug]]", params: { slug: "hello" } },
      "/acme/web": { name: "/[org]/[repo]", params: { org: "acme", repo: "web" } },
    },
  },
  {
    title: "[param] beats [...rest] at the same depth, however deep the [param] route goes on",
    files: ["[...all].tsx", "[a]/[b].tsx", "[a]/[b]/[c].tsx", "[a]/[...rest].tsx"],
    expected: {
      "/x": { name: "/[...all]", params: { all: "x" } },
      "/x/y": { name: "/[a]/[b]", params: { a: "x", b: "y" } },
      "/x/y/z": { name: "/[a]/[b]/[c]", params: { a: "x", b: "y", c: "z" } },
      "/x/y/z/w": { name: "/[a]/[...rest]", params: { a: "x", rest: "y/z/w" } },
    },
  },
  {
    title: "a route comes before the routes below it",
    files: [
      "blog.tsx",
      "blog/[slug].tsx",
      "blog/archive/[[...date]].tsx",
      "blog/[...rest].tsx",
      "[user].tsx",
      "[user]/[repo].tsx",
      "[user]/settings.tsx",
    ],
    expected: {
      "/blog": { name: "/blog", params: {} },
      "/blog/a": { name: "/blog/[slug]", params: { slug: "a" } },
      "/blog/a/b": { name: "/blog/[...rest]", params: { rest: "a/b" } },
      "/blog/archive": { name: "/blog/archive/[[...date]]", params: {} },
      "/blog/archive/2024/01": { name: "/blog/archive/[[...date]]", params: { date: "2024/01" } },
      "/u": { name: "/[user]", params: { user: "u" } },
      "/u/r": { name: "/[user]/[repo]", params: { user: "u", repo: "r" } },
      "/u/settings": { name: "/[user]/settings", params: { user: "u" } },
      "/u/r/x": null,
    },
  },
  {
    title: "a root-level [[...slug]] serves / when there is no index route",
    files: ["[[...slug]].tsx", "about.tsx"],
    expected: {
      "/": { name: "/[[...slug]]", params: {} },
      "/?q=1": { name: "/[[...slug]]", params: {} },
      "/about": { name: "/about", params: {} },
      "/a/b": { name: "/[[...slug]]", params: { slug: "a/b" } },
    },
  },
  {
    title: "[param] does not take a missing segment",
    files: ["docs/[page].tsx", "[org]/settings/[id].tsx"],
    expected: {
      "/docs/intro": { name: "/docs/[page]", params: { page: "intro" } },
      "/docs": null,
      "/docs/": null,
      "/acme/settings/7": { name: "/[org]/settings/[id]", params: { org: "acme", id: "7" } },
      "/acme/settings": null,
    },
  },
  {
    title: "[param] does not take an empty segment",
    files: ["blog/[slug]/[id].tsx", "docs/[page]/[[...rest]].tsx"],
    expected: {
      "/blog/hello/42": { name: "/blog/[slug]/[id]", params: { slug: "hello", id: "42" } },
      "/blog//42": null,
      "/blog/hello": null,
      "/docs/intro": { name: "/docs/[page]/[[...rest]]", params: { page: "intro" } },
      "/docs/intro/a/b": { name: "/docs/[page]/[[...rest]]", params: { page: "intro", rest: "a/b" } },
      "/docs//a": null,
      "/docs": null,
    },
  },
  {
    title: "a [param] that rejects a path leaves it to the [[...rest]] beside it",
    files: ["docs/[page].tsx", "docs/[[...rest]].tsx"],
    expected: {
      "/docs": { name: "/docs/[[...rest]]", params: {} },
      "/docs/intro": { name: "/docs/[page]", params: { page: "intro" } },
      "/docs/a/b": { name: "/docs/[[...rest]]", params: { rest: "a/b" } },
    },
  },
  {
    title: "a [param] that rejects a path leaves it to the [param] one level up",
    files: ["sources/[id].tsx", "sources/callback/[provider].tsx"],
    expected: {
      "/sources/callback": { name: "/sources/[id]", params: { id: "callback" } },
      "/sources/callback/github": { name: "/sources/callback/[provider]", params: { provider: "github" } },
      "/sources/7": { name: "/sources/[id]", params: { id: "7" } },
    },
  },
  {
    title: "a [param] that rejects a path leaves it to a root-level [...all]",
    files: ["[...all].tsx", "users/[id].tsx"],
    expected: {
      "/users": { name: "/[...all]", params: { all: "users" } },
      "/users/7": { name: "/users/[id]", params: { id: "7" } },
      "/users/7/x": { name: "/[...all]", params: { all: "users/7/x" } },
    },
  },
  {
    title: "two routes reject a path before a root-level [[...slug]] takes it",
    files: ["[org]/settings/[id].tsx", "[org]/settings/[...rest].tsx", "[[...slug]].tsx"],
    expected: {
      "/": { name: "/[[...slug]]", params: {} },
      "/acme/settings": { name: "/[[...slug]]", params: { slug: "acme/settings" } },
      "/acme/settings/7": { name: "/[org]/settings/[id]", params: { org: "acme", id: "7" } },
      "/acme/settings/7/8": { name: "/[org]/settings/[...rest]", params: { org: "acme", rest: "7/8" } },
    },
  },
  {
    title: "two names that differ only in the case of static text, the lowercase one in the .js file",
    files: ["[org]/Docs.tsx", "[org]/docs.js"],
    expected: {
      "/acme/docs": { name: "/[org]/docs", params: { org: "acme" } },
    },
  },
  {
    title: "two names that differ only in the case of static text, the lowercase one in the .tsx file",
    files: ["[org]/docs.tsx", "[org]/Docs.js"],
    expected: {
      "/acme/docs": { name: "/[org]/docs", params: { org: "acme" } },
    },
  },
] satisfies { title: string; files: string[]; expected: Expected }[])(
  "matches the route Next.js picks: $title",
  ({ files, expected }) => {
    expect(matchAll(files, Object.keys(expected))).toEqual(expected);
  },
);

// Next.js refuses to build these trees. Bun accepts them, so the order has to be defined:
// a route still comes before the routes below it, and a parameter name only breaks a tie.
it.each([
  {
    title: "the index route next to a root-level [[...slug]]",
    files: ["index.tsx", "[[...slug]].tsx"],
    expected: {
      "/": { name: "/", params: {} },
      "/index": { name: "/", params: {} },
      "/?q=1": { name: "/", params: {} },
      "/a/b": { name: "/[[...slug]]", params: { slug: "a/b" } },
    },
  },
  {
    title: "a [param] route next to the [[...rest]] below it",
    files: ["[user].tsx", "[user]/[[...rest]].tsx"],
    expected: {
      "/u": { name: "/[user]", params: { user: "u" } },
      "/u/a/b": { name: "/[user]/[[...rest]]", params: { user: "u", rest: "a/b" } },
    },
  },
  {
    title: "[...rest] next to [[...rest]]",
    files: ["docs/[page].tsx", "docs/[...rest].tsx", "docs/[[...optional]].tsx"],
    expected: {
      "/docs": { name: "/docs/[[...optional]]", params: {} },
      "/docs/intro": { name: "/docs/[page]", params: { page: "intro" } },
      "/docs/a/b": { name: "/docs/[...rest]", params: { rest: "a/b" } },
    },
  },
  {
    title: "two parameter names at one depth, the shorter name on the static route",
    files: ["[a]/settings.tsx", "[ab]/[page].tsx"],
    expected: {
      "/acme/settings": { name: "/[a]/settings", params: { a: "acme" } },
      "/acme/billing": { name: "/[ab]/[page]", params: { ab: "acme", page: "billing" } },
    },
  },
  {
    title: "two parameter names at one depth, the longer name on the static route",
    files: ["[abc]/settings.tsx", "[a]/[page].tsx"],
    expected: {
      "/acme/settings": { name: "/[abc]/settings", params: { abc: "acme" } },
      "/acme/billing": { name: "/[a]/[page]", params: { a: "acme", page: "billing" } },
    },
  },
  {
    title: "two routes that differ only in a parameter name, next to routes that differ in more",
    files: ["[ab]/x1.tsx", "[a]/x1.tsx", "[ab]/[page].tsx", "[a]/settings.tsx"],
    expected: {
      "/q/settings": { name: "/[a]/settings", params: { a: "q" } },
      "/q/x1": { name: "/[ab]/x1", params: { ab: "q" } },
      "/q/other": { name: "/[ab]/[page]", params: { ab: "q", page: "other" } },
    },
  },
  {
    title: "two root-level optional catch-alls serve / from the one that serves /x",
    files: ["[[...b]].tsx", "[[...ab]].tsx"],
    expected: {
      "/": { name: "/[[...ab]]", params: {} },
      "/x": { name: "/[[...ab]]", params: { ab: "x" } },
    },
  },
  {
    title: "two parameter names that differ only in case, the lowercase one in the .tsx file",
    files: ["[id].tsx", "[Id].js"],
    expected: {
      "/x": { name: "/[id]", params: { id: "x" } },
    },
  },
  {
    title: "two parameter names that differ only in case, the lowercase one in the .js file",
    files: ["[Id].tsx", "[id].js"],
    expected: {
      "/x": { name: "/[id]", params: { id: "x" } },
    },
  },
] satisfies { title: string; files: string[]; expected: Expected }[])(
  "orders routes that Next.js rejects: $title",
  ({ files, expected }) => {
    expect(matchAll(files, Object.keys(expected))).toEqual(expected);
  },
);

it("two names that differ only in case have one winner, whatever the other routes and the order of the files", () => {
  const others = Array.from({ length: 50 }, (_, i) => `d${i}/[p].tsx`);
  // Each tree comes twice, with the lowercase name in the other file. A tie gives one of the two to "/[Id]".
  const trees = [
    ["[id].tsx", "[Id].js", ...others],
    ["[Id].tsx", "[id].js", ...others],
    [...others, "[Id].js", "[id].tsx"],
    [...others, "[id].js", "[Id].tsx"],
    ["[id].tsx", "[Id].js", ...others.slice(0, 33)],
    ["[Id].tsx", "[id].js", ...others.slice(0, 33)],
  ];
  expect(trees.map(files => matchAll(files, ["/x"])["/x"])).toEqual(
    trees.map(() => ({ name: "/[id]", params: { id: "x" } })),
  );
});

it("every spelling of the root path reaches a root-level optional catch-all", () => {
  const { dir } = make(["[[...slug]].tsx"]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });

  for (const pathname of ["/", "", "/index", "/index/", "//", "/?q=1"]) {
    const match = router.match(pathname);
    expect({
      pathname,
      match: match && {
        name: match.name,
        kind: match.kind,
        filePath: match.filePath,
        pathname: match.pathname,
        params: match.params,
        query: match.query,
      },
    }).toEqual({
      pathname,
      match: {
        name: "/[[...slug]]",
        kind: "optional-catch-all",
        filePath: `${dir}/[[...slug]].tsx`,
        pathname: pathname === "" ? "/" : pathname,
        params: {},
        query: pathname === "/?q=1" ? { q: "1" } : {},
      },
    });
  }
});

it("only a root-level optional catch-all takes / when there is no index route", () => {
  expect(
    matchAll(["[id].tsx", "[...rest].tsx", "[team]/[[...rest]].tsx", "docs/[[...slug]].tsx"], ["/", "/index", "//"]),
  ).toEqual({ "/": null, "/index": null, "//": null });
});

it("reload() decides again which route serves /", () => {
  const { dir } = make(["[[...slug]].tsx"]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });
  const root = () => {
    const { name, kind, filePath } = router.match("/")!;
    return { name, kind, filePath };
  };
  const catchAll = { name: "/[[...slug]]", kind: "optional-catch-all", filePath: `${dir}/[[...slug]].tsx` };

  expect(root()).toEqual(catchAll);

  createTree(dir, ["index.tsx"]);
  router.reload();
  expect(root()).toEqual({ name: "/", kind: "exact", filePath: `${dir}/index.tsx` });

  rmSync(`${dir}/index.tsx`);
  router.reload();
  expect(root()).toEqual(catchAll);
});

it("routes lists static routes in the order it had, then dynamic routes in the order match() tries them", () => {
  const { dir } = make([
    "index.tsx",
    "blog.tsx",
    "blog/[slug].tsx",
    "blog/archive/[[...date]].tsx",
    "blog/[...rest].tsx",
    "[user].tsx",
    "[user]/[repo].tsx",
    "[user]/settings.tsx",
    "[[...fallback]].tsx",
  ]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });

  expect(Object.keys(router.routes)).toEqual([
    "/blog",
    "/",
    "/blog/archive/[[...date]]",
    "/blog/[slug]",
    "/blog/[...rest]",
    "/[user]",
    "/[user]/settings",
    "/[user]/[repo]",
    "/[[...fallback]]",
  ]);
});

it.each([
  [["[team]/settings.tsx", "[team]/[section]/[item].tsx"], { team: "bob", section: "settings", item: "profile" }],
  [["[a]/settings.tsx", "[z]/[b]/[c].tsx"], { z: "bob", b: "settings", c: "profile" }],
])("params from a route that didn't match aren't included in the result: %j", (files, params) => {
  const { dir } = make(files);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });
  expect(router.match("/bob/settings/profile")!.params).toEqual(params);
});

it("should support index routes", () => {
  // set up the test
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx", "posts/hey.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  for (let route of ["/", "/index"]) {
    const { name, params, filePath } = router.match(route)!;

    expect(name).toBe("/");
    expect(filePath).toBe(`${dir}/index.tsx`);
    expect(Object.keys(params).length).toBe(0);
  }

  for (let route of ["/posts", "/posts/index", "/posts/"]) {
    const { name, params, filePath } = router.match(route)!;

    expect(name).toBe("/posts");
    expect(filePath).toBe(`${dir}/posts.tsx`);
    expect(Object.keys(params).length).toBe(0);
  }
});

it("should support Request", async () => {
  // set up the test
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  for (let current of [
    new Request({ url: "https://example.com123/posts/hello-world" }),
    new Request({ url: "http://example.com/posts/hello-world" }),
  ]) {
    const {
      name,
      params: { id },
      filePath,
    } = router.match(current)!;
    expect(name).toBe("/posts/[id]");
    expect(filePath).toBe(`${dir}/posts/[id].tsx`);
    expect(id).toBe("hello-world");
  }
});

it("match(url) keeps the leading slashes of the pathname, as new URL() reads them", () => {
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx"]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });

  const pick = (url: string) => {
    const match = router.match(url)!;
    return { name: match.name, pathname: match.pathname, params: match.params };
  };
  expect(pick("http://example.com//posts/hello-world")).toEqual({
    name: "/posts/[id]",
    pathname: "//posts/hello-world",
    params: { id: "hello-world" },
  });
  expect(pick("http://example.com//posts")).toEqual({ name: "/posts", pathname: "//posts", params: {} });
  expect(pick("http://example.com//")).toEqual({ name: "/", pathname: "//", params: {} });
});

it("assetPrefix, src, and origin", async () => {
  // set up the test
  const { dir } = make(["index.tsx", "posts/[id].tsx", "posts.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
    assetPrefix: "/_next/static/",
    origin: "https://nextjs.org",
  });

  for (let current of [
    // Reuqest
    new Request({ url: "http://helloooo.com/posts/hello-world" }),
    new Request({ url: "https://nextjs.org/posts/hello-world" }),
  ]) {
    const {
      name,
      src,
      filePath,
      // @ts-ignore
      checkThisDoesntCrash,
    } = router.match(current)!;
    expect(name).toBe("/posts/[id]");

    // check nothing is weird on the MatchedRoute object
    expect(checkThisDoesntCrash).toBeUndefined();

    expect(src).toBe("https://nextjs.org/_next/static/posts/[id].tsx");
    expect(filePath).toBe(`${dir}/posts/[id].tsx`);
  }
});

it("src keeps a protocol-relative origin and a one-character host", () => {
  using dir = tempDir("fsr-origin", {
    "pages/index.tsx": "export default 1;",
    "pages/posts/[id].tsx": "export default 1;",
  });

  const srcFor = (origin: string) =>
    new Bun.FileSystemRouter({
      dir: path.join(String(dir), "pages"),
      style: "nextjs",
      assetPrefix: "/_next/static/",
      origin,
    }).match("/posts/hello-world")!.src;

  // `//host` used to parse with an empty host, and so did `a/` (any second byte
  // of `/` was taken as the start of a protocol-relative URL). Both silently
  // dropped the origin and the assetPrefix from `src`.
  expect({
    "//nextjs.org": srcFor("//nextjs.org"),
    "//nextjs.org:8080": srcFor("//nextjs.org:8080"),
    "//nextjs.org/ignored": srcFor("//nextjs.org/ignored"),
    "a/": srcFor("a/"),
    "https://nextjs.org/ignored": srcFor("https://nextjs.org/ignored"),
    "nextjs.org:8080": srcFor("nextjs.org:8080"),
    "ab/": srcFor("ab/"),
  }).toEqual({
    "//nextjs.org": "//nextjs.org/_next/static/posts/[id].tsx",
    "//nextjs.org:8080": "//nextjs.org:8080/_next/static/posts/[id].tsx",
    "//nextjs.org/ignored": "//nextjs.org/_next/static/posts/[id].tsx",
    "a/": "a/_next/static/posts/[id].tsx",
    "https://nextjs.org/ignored": "https://nextjs.org/_next/static/posts/[id].tsx",
    "nextjs.org:8080": "nextjs.org:8080/_next/static/posts/[id].tsx",
    "ab/": "ab/_next/static/posts/[id].tsx",
  });
});

it(".query works", () => {
  // set up the test
  const { dir } = make(["posts.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
    assetPrefix: "/_next/static/",
    origin: "https://nextjs.org",
  });

  for (let [current, object] of [
    [new URL("https://example.com/posts?hello=world").href, { hello: "world" }],
    [new URL("https://example.com/posts?hello=world&second=2").href, { hello: "world", second: "2" }],
    [
      new URL("https://example.com/posts?hello=world&second=2&third=3").href,
      { hello: "world", second: "2", third: "3" },
    ],
    [new URL("https://example.com/posts").href, {}],
  ] as const) {
    const {
      name,
      src,
      filePath,
      // @ts-ignore
      checkThisDoesntCrash,
      query,
    } = router.match(current)!;
    expect(name).toBe("/posts");

    // check nothing is weird on the MatchedRoute object
    expect(checkThisDoesntCrash).toBeUndefined();

    expect(JSON.stringify(query)).toBe(JSON.stringify(object));
    expect(filePath).toBe(`${dir}/posts.tsx`);
  }
});

it(".query skips empty-key pairs instead of terminating the parse", () => {
  const { dir } = make(["posts.tsx", "posts/[id].tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  // An empty-key pair ("=value") should be skipped, not treated as end-of-query.
  // Previously "?=v&x=1&y=2" yielded {} and "?x=1&=v&y=2" dropped y.
  for (const [current, expected] of [
    ["/posts?x=1&y=2", { x: "1", y: "2" }],
    ["/posts?=v&x=1&y=2", { x: "1", y: "2" }],
    ["/posts?x=1&=v&y=2", { x: "1", y: "2" }],
    ["/posts?x=1&y=2&=v", { x: "1", y: "2" }],
    ["/posts?=v", {}],
    ["/posts?=&x=1", { x: "1" }],
    ["/posts?==&x=1", { x: "1" }],
    ["/posts?=v&=w&x=1", { x: "1" }],
    ["/posts?&&&x=1", { x: "1" }],
    ["/posts?a=%20&=v&b=2", { a: " ", b: "2" }],
  ] as const) {
    expect({ input: current, query: router.match(current)!.query }).toEqual({ input: current, query: expected });
  }

  // Same scanner is used when path params are present (init_with_scanner path).
  for (const [current, expected] of [
    ["/posts/123?=v&x=1&y=2", { id: "123", x: "1", y: "2" }],
    ["/posts/123?x=1&=v&y=2", { id: "123", x: "1", y: "2" }],
  ] as const) {
    expect({ input: current, query: router.match(current)!.query }).toEqual({ input: current, query: expected });
  }
});

it(".query and .params hold a name that is an index once", () => {
  const { dir } = make(["posts.tsx", "[0].tsx"]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });

  for (const read of [() => router.match("/posts?0=a&x=y")!.query, () => router.match("/a")!.params]) {
    expect(Object.values(read()).filter(value => value === "a")).toHaveLength(1);
    expect(Object.isFrozen(Object.freeze(read()))).toBe(true);
    const written = read();
    written[0] = "b";
    expect(Object.entries(written)[0]).toEqual(["0", "b"]);
    const deleted = read();
    expect(delete deleted[0]).toBe(true);
    expect(Object.keys(deleted)).not.toContain("0");
  }
});

it("reload() works", () => {
  // set up the test
  const { dir } = make(["posts.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
    assetPrefix: "/_next/static/",
    origin: "https://nextjs.org",
  });

  expect(router.match("/posts")!.name).toBe("/posts");
  router.reload();
  expect(router.match("/posts")!.name).toBe("/posts");
});

it("reload() works with new dirs/files", () => {
  const { dir } = make(["posts.tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
    assetPrefix: "/_next/static/",
    origin: "https://nextjs.org",
  });

  expect(router.match("/posts")!.name).toBe("/posts");
  createTree(dir, ["test/recursive/index.ts"]);
  router.reload();
  expect(router.match("/test/recursive")!.name).toBe("/test/recursive");
  rmSync(`${dir}/test/recursive`, {
    recursive: true,
    force: true,
  });
  router.reload();
  expect(router.match("/test/recursive")).toBe(null);
  createTree(dir, ["test/test2/index.ts"]);
  router.reload();
  expect(router.match("/test/test2")!.name).toBe("/test/test2");
});

it("the constructor and reload() don't create allocator heaps", () => {
  const { dir } = make(["index.tsx", "posts/[id].tsx"]);
  const heapsCreatedBy = (fn: () => void) => {
    const before = heapStats().mimalloc.heaps.total;
    for (let i = 0; i < 50; i++) fn();
    return heapStats().mimalloc.heaps.total - before;
  };

  for (const fileExtensions of [undefined, [".tsx", ".ts"]]) {
    const create = () => new FileSystemRouter({ dir, style: "nextjs", fileExtensions });
    // The first router warms the resolver's directory cache.
    const router = create();
    router.reload();

    // The allocator counts another thread's heaps late, so a few can show up here.
    expect(heapsCreatedBy(create)).toBeLessThan(10);
    expect(heapsCreatedBy(() => router.reload())).toBeLessThan(10);
    expect(Object.keys(router.routes).sort()).toEqual(["/", "/posts/[id]"]);
  }
});

it(".query works with dynamic routes, including params", () => {
  // set up the test
  const { dir } = make(["posts/[id].tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
    assetPrefix: "/_next/static/",
    origin: "https://nextjs.org",
  });

  for (let [current, object] of [
    [new URL("https://example.com/posts/123?hello=world").href, { id: "123", hello: "world" }],
    [new URL("https://example.com/posts/123?hello=world&second=2").href, { id: "123", hello: "world", second: "2" }],
    [
      new URL("https://example.com/posts/123?hello=world&second=2&third=3").href,
      { id: "123", hello: "world", second: "2", third: "3" },
    ],
    [new URL("https://example.com/posts/123").href, { id: "123" }],
  ] as const) {
    const {
      name,
      src,
      filePath,
      // @ts-ignore
      checkThisDoesntCrash,
      query,
    } = router.match(current)!;
    expect(name).toBe("/posts/[id]");

    // check nothing is weird on the MatchedRoute object
    expect(checkThisDoesntCrash).toBeUndefined();

    expect(JSON.stringify(query)).toBe(JSON.stringify(object));
    expect(filePath).toBe(`${dir}/posts/[id].tsx`);
  }
});

it("dir should be validated", async () => {
  expect(() => {
    //@ts-ignore
    new Bun.FileSystemRouter({
      style: "nextjs",
    });
  }).toThrow("FileSystemRouterOptions.dir is required");

  expect(() => {
    new Bun.FileSystemRouter({
      //@ts-ignore
      dir: undefined,
      style: "nextjs",
    });
  }).toThrow("FileSystemRouterOptions.dir is required");

  expect(() => {
    new Bun.FileSystemRouter({
      //@ts-ignore
      dir: 123,
      style: "nextjs",
    });
  }).toThrow("FileSystemRouterOptions.dir must be a string");
});

it("rejects a dir with a null byte", () => {
  const { dir } = make(["index.tsx"]);
  expect(() => new FileSystemRouter({ style: "nextjs", dir: `${dir}\0suffix` })).toThrow(
    expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }),
  );
});

it("origin should be validated", async () => {
  const { dir } = make(["posts.tsx"]);

  expect(() => {
    new Bun.FileSystemRouter({
      dir,
      //@ts-ignore
      origin: 123,
      style: "nextjs",
    });
  }).toThrow("FileSystemRouterOptions.origin must be a string");
});

function routesWithExtension(extension: String) {
  using dir = tempDir("fsr-string-object", { "posts.tsx": "", "about.mdx": "" });
  const router = new Bun.FileSystemRouter({
    dir: String(dir),
    style: "nextjs",
    // @ts-expect-error
    fileExtensions: [extension],
  });
  return Object.keys(router.routes);
}

it("reads an extension that is a String object with its toString()", () => {
  expect(routesWithExtension(Object.assign(new String(""), { toString: () => ".mdx" }))).toEqual(["/about"]);
});

it("skips an extension that is a String object whose toString() is empty", () => {
  // None is left, so the default ones are used.
  expect(routesWithExtension(Object.assign(new String(".mdx"), { toString: () => "" }))).toEqual(["/posts"]);
});

it("takes options that are an array", () => {
  using dir = tempDir("fsr-array-options", { "posts.tsx": "" });
  const router = new Bun.FileSystemRouter(Object.assign([], { dir: String(dir), style: "nextjs" as const }));
  expect(Object.keys(router.routes)).toEqual(["/posts"]);
});

it("names a directory that is absent as it was joined", () => {
  using dir = tempDir("fsr-absent", {});
  for (const absent of [`${dir}${path.sep}absent`, `${dir}${path.sep}absent${path.sep}`]) {
    expect(() => new Bun.FileSystemRouter({ dir: absent, style: "nextjs" })).toThrow(
      expect.objectContaining({ name: "Error", message: `Unable to find directory: ${absent}` }),
    );
  }
});

it("refuses options that are not an object, and a route that is not a string, Request or Response", () => {
  using dir = tempDir("fsr-wrong-arguments", { "posts.tsx": "" });
  const router = new Bun.FileSystemRouter({ dir: String(dir), style: "nextjs" });
  const refusal = (message: string) =>
    expect.objectContaining({ name: "TypeError", code: "ERR_INVALID_ARG_TYPE", message });
  for (const wrong of [undefined, null, 1, "posts"]) {
    // @ts-expect-error
    expect(() => new Bun.FileSystemRouter(wrong)).toThrow(refusal("Expected object"));
  }
  for (const wrong of [undefined, null, 1, {}]) {
    // @ts-expect-error
    expect(() => router.match(wrong)).toThrow(refusal("Expected string, Request or Response"));
  }
});

it("assetPrefix and origin are what the router was given, or null", () => {
  using tmp = tempDir("fsr-asset-prefix", { "posts.tsx": "" });
  const dir = String(tmp);
  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
    assetPrefix: "_next/static/",
    origin: "https://a.test",
  });
  expect(router.assetPrefix).toBe("_next/static/");
  expect(router.origin).toBe("https://a.test");
  const bare = new Bun.FileSystemRouter({ dir, style: "nextjs" });
  expect(bare.assetPrefix).toBeNull();
  expect(bare.origin).toBeNull();
  const empty = new Bun.FileSystemRouter({ dir, style: "nextjs", assetPrefix: "", origin: "" });
  expect(empty.assetPrefix).toBeNull();
  expect(empty.origin).toBeNull();
});

// POSIX allows arbitrary bytes (except '/' and NUL) in filenames, including 0xFF.
// The route sorter's lookup table must cover the full u8 range.
// Windows and macOS (APFS/HFS+) require filenames to be valid Unicode, so skip there.
it.skipIf(isWindows || isMacOS)("handles filenames containing byte 0xFF", () => {
  using dir = tempDir("fsr-byte-ff", {});
  // Static routes sharing a prefix so the sorter must compare the 0xFF byte.
  // tempDir's string-keyed map can't express raw 0xFF, so write via Buffer paths.
  for (const name of [[0x61, 0xff], [0x61, 0x62], [0xff]]) {
    fs.writeFileSync(
      Buffer.concat([Buffer.from(String(dir) + "/"), Buffer.from(name), Buffer.from(".tsx")]),
      "export default 1;\n",
    );
  }

  const router = new FileSystemRouter({
    dir: String(dir),
    fileExtensions: [".tsx"],
    style: "nextjs",
  });

  const routes = Object.keys(router.routes);
  expect(routes.length).toBe(3);
  expect(routes).toContain("/ab");
});

it("src is relative to dir when no origin is given", () => {
  const { dir } = make(["index.tsx", "posts/[id].tsx"]);

  for (const opts of [{}, { assetPrefix: "/_next/static/" }]) {
    const router = new Bun.FileSystemRouter({ dir, style: "nextjs", ...opts });
    expect({
      index: router.match("/")!.src,
      post: router.match("/posts/hello-world")!.src,
    }).toEqual({
      index: "index.tsx",
      post: "posts/[id].tsx",
    });
  }
});

it.skipIf(isWindows)("src of a link to a file outside of dir", () => {
  using dir = tempDir("fsr-src-outside", { "other/a.tsx": "export default 1;", "pages/.keep": "" });
  fs.symlinkSync("../other/a.tsx", `${dir}/pages/a.tsx`);
  const src = (origin?: string) =>
    new Bun.FileSystemRouter({ dir: `${dir}/pages`, style: "nextjs", origin }).match("/a")!.src;

  expect(src("https://example.com")).toBe(`https://example.com/abs:${dir}/other/a.tsx`);
  expect(src()).toBe("../other/a.tsx");
});

// The 0xFF byte is not valid UTF-8, so the JS string gets U+FFFD in its place.
it.skipIf(isWindows || isMacOS)("src replaces invalid UTF-8 in the route path with U+FFFD", () => {
  using dir = tempDir("fsr-src-byte-ff", {});
  fs.writeFileSync(
    Buffer.concat([Buffer.from(String(dir) + "/a"), Buffer.from([0xff]), Buffer.from(".tsx")]),
    "export default 1;\n",
  );

  const relative = new Bun.FileSystemRouter({ dir: String(dir), style: "nextjs", fileExtensions: [".tsx"] });
  const absolute = new Bun.FileSystemRouter({
    dir: String(dir),
    style: "nextjs",
    fileExtensions: [".tsx"],
    assetPrefix: "/_next/static/",
    origin: "https://example.com",
  });

  expect({
    relative: relative.match("/a%FF")!.src,
    absolute: absolute.match("/a%FF")!.src,
  }).toEqual({
    relative: "a\uFFFD.tsx",
    absolute: "https://example.com/_next/static/a\uFFFD.tsx",
  });
});

it("MatchedRoute.params does not leak", async () => {
  using dir = tempDir("fsr-params-leak", {
    "pages/[a]/[b]/[c]/[d].tsx": "export default 1;",
  });

  // Each match()+.params access lazily allocates a QueryStringMap (param name/value
  // buffer + MultiArrayList of params) which must be freed when the MatchedRoute is
  // garbage-collected. Use long segment values so any leak is large enough to
  // dominate RSS noise.
  const code = /* ts */ `
    const rss = process.memoryUsage.rss;
    const router = new Bun.FileSystemRouter({
      dir: ${JSON.stringify(path.join(String(dir), "pages"))},
      style: "nextjs",
      fileExtensions: [".tsx"],
    });
    const seg = "x".repeat(512);
    const url = "/" + seg + "/" + seg + "/" + seg + "/" + seg;

    // warm up
    for (let i = 0; i < 1000; i++) router.match(url).params;
    Bun.gc(true);
    const before = rss();

    for (let i = 0; i < 30000; i++) router.match(url).params;
    Bun.gc(true);
    const growthMB = (rss() - before) / 1024 / 1024;
    console.error("RSS growth: " + growthMB.toFixed(2) + "MB");
    // ASAN's quarantine retains freed allocations (default 256 MB) so RSS
    // deltas run far higher under bun-asan; widen the threshold there.
    if (growthMB > ${isASAN ? 400 : 20}) throw new Error("leaked " + growthMB.toFixed(2) + "MB");
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "--smol", "-e", code],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).not.toContain("leaked");
  expect(stdout).toBe("");
  expect(exitCode).toBe(0);
}, 60_000);

it("throws a clean error for invalid route filenames (no use-after-free)", async () => {
  // The constructor's log is backed by an arena allocator. When route loading
  // produces errors (e.g. a filename like `[foo.tsx` missing its closing bracket),
  // the arena must not be freed before log.toJS() reads the messages.
  // Run in a subprocess so an ASAN crash doesn't take down the test runner.
  using dir = tempDir("fsr-invalid-route", {
    "pages/[foo.tsx": "export default 1;",
  });

  const code = /* ts */ `
    try {
      new Bun.FileSystemRouter({
        style: "nextjs",
        dir: ${JSON.stringify(path.join(String(dir), "pages"))},
        fileExtensions: [".tsx"],
      });
      console.log("no-throw");
    } catch (e) {
      console.log("caught:" + (e?.message ?? String(e)));
    }
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe('caught:Route is missing a closing bracket "]"');
  expect(exitCode).toBe(0);
});

it("decodes percent-encoded path segments and keeps params and pathname stable after later matches", async () => {
  // The buffer that backs a MatchedRoute's decoded pathname, query string and
  // param values must stay alive (and unshared) for as long as the MatchedRoute
  // object does. Two back-to-back matches with equal-length encoded segments
  // are used so that, if the first match's decode buffer were released or
  // shared, the second match would immediately reuse and overwrite it.
  // Run in a subprocess so a memory error in the child cannot take down the
  // test runner.
  using dir = tempDir("fsr-percent-decode", {
    "pages/posts/[id].tsx": "export default 1;",
  });

  const code = /* ts */ `
    const router = new Bun.FileSystemRouter({
      dir: ${JSON.stringify(path.join(String(dir), "pages"))},
      style: "nextjs",
      fileExtensions: [".tsx"],
    });
    const enc = s => [...s].map(c => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join("");

    const a = "alpha-" + "a".repeat(58);
    const b = "bravo-" + "b".repeat(58);
    const ma = router.match("/posts/" + enc(a));
    const mb = router.match("/posts/" + enc(b));
    if (!ma || !mb) throw new Error("expected both URLs to match");
    if (ma.name !== "/posts/[id]") throw new Error("bad name: " + ma.name);
    if (ma.params.id !== a) throw new Error("first param corrupted: " + JSON.stringify(ma.params.id));
    if (ma.pathname !== "/posts/" + a) throw new Error("first pathname corrupted: " + JSON.stringify(ma.pathname));
    if (mb.params.id !== b) throw new Error("second param corrupted: " + JSON.stringify(mb.params.id));
    if (mb.pathname !== "/posts/" + b) throw new Error("second pathname corrupted: " + JSON.stringify(mb.pathname));

    // Un-encoded URLs must keep working.
    const plain = router.match("/posts/hello-world");
    if (!plain || plain.params.id !== "hello-world") throw new Error("plain param: " + JSON.stringify(plain && plain.params.id));
    console.log("ok");
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("ok");
  expect(exitCode).toBe(0);
});

it(".params decodes percent escapes in a route segment exactly once", () => {
  const { dir } = make(["index.tsx", "posts/[id].tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  const spaced = router.match("/posts/a%20b")!;
  expect(spaced.name).toBe("/posts/[id]");
  expect(spaced.pathname).toBe("/posts/a b");
  expect(spaced.params.id).toBe("a b");

  const escaped = router.match("/posts/%252e%252e%252fetc")!;
  expect(escaped.name).toBe("/posts/[id]");
  expect(escaped.pathname).toBe("/posts/%2e%2e%2fetc");
  expect(escaped.params.id).toBe("%2e%2e%2fetc");

  const percent = router.match("/posts/100%2525")!;
  expect(percent.pathname).toBe("/posts/100%25");
  expect(percent.params.id).toBe("100%25");
});

it("caps the number of parsed query string parameters instead of crashing", async () => {
  // A query string with more parameters than the iterator's fixed-size visited
  // bitset (2048 entries) must not be able to take down the process when
  // `.query` is read. Run in a subprocess so an abort is observable as output
  // on stderr / a nonzero exit code instead of killing the test runner.
  using dir = tempDir("fsr-many-query-params", {
    "pages/posts.tsx": "export default 1;",
  });

  const code = /* ts */ `
    const router = new Bun.FileSystemRouter({
      dir: ${JSON.stringify(path.join(String(dir), "pages"))},
      style: "nextjs",
      fileExtensions: [".tsx"],
    });
    const qs = Array.from({ length: 3000 }, (_, i) => "k" + i + "=v" + i).join("&");
    const match = router.match("/posts?" + qs);
    if (!match) throw new Error("expected /posts to match");
    const query = match.query;
    const keys = Object.keys(query);
    if (keys.length < 1 || keys.length > 3000) throw new Error("unexpected key count: " + keys.length);
    if (query.k0 !== "v0") throw new Error("first param wrong: " + JSON.stringify(query.k0));
    console.log("ok " + keys.length);
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toMatch(/^ok \d+$/);
  expect(exitCode).toBe(0);
});

it("does not match a dynamic route whose static segment merely collides on length and 32-bit hash", () => {
  const low32 = (input: string) => Number(BigInt.asUintN(32, BigInt(Bun.hash.wyhash(input))));
  const seen = new Map<number, string>();
  let pair: [string, string] | null = null;
  for (let i = 0; i < 600_000; i++) {
    const candidate = "s" + i.toString(36).padStart(9, "0");
    const h = low32(candidate);
    const prev = seen.get(h);
    if (prev !== undefined) {
      pair = [prev, candidate];
      break;
    }
    seen.set(h, candidate);
  }
  expect(pair).not.toBeNull();
  const [routeSegment, collidingSegment] = pair!;
  expect(collidingSegment).not.toBe(routeSegment);
  expect(collidingSegment.length).toBe(routeSegment.length);

  const { dir } = make([`${routeSegment}/[id].tsx`]);
  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  expect(router.match(`/${routeSegment}/42`)?.name).toBe(`/${routeSegment}/[id]`);
  expect(router.match(`/${collidingSegment}/42`)).toBeNull();
}, 60_000);

it("match() does not panic on a leading '?' or a path that percent-decodes to empty", async () => {
  // URLPath::parse assumed the decoded pathname was non-empty and had a leading
  // byte to skip. A bare query string ("?", "?foo") makes the path slice end at 0
  // while the start is hardcoded to 1, and "%PUBLIC_URL%" (which the fault-tolerant
  // decoder consumes entirely) yields an empty decoded pathname; either case used
  // to trigger a slice bounds panic. Run in a subprocess so a panic is observable
  // as a nonzero exit / missing stdout instead of killing the test runner.
  using dir = tempDir("fsr-degenerate-path", {
    "pages/index.tsx": "export default 1;",
  });

  const code = /* ts */ `
    const router = new Bun.FileSystemRouter({
      dir: ${JSON.stringify(path.join(String(dir), "pages"))},
      style: "nextjs",
      fileExtensions: [".tsx"],
    });
    const out = {};
    for (const input of ["?", "?foo=bar", "%PUBLIC_URL%", "%PUBLIC_URL%?x=1"]) {
      const m = router.match(input);
      out[input] = m ? { name: m.name, query: m.query } : null;
    }
    console.log(JSON.stringify(out));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  // These inputs do not start with '/', so they are not valid path strings and
  // must not match any route (including the index route). The subprocess still
  // proves the original invariant: no panic on degenerate input.
  expect(JSON.parse(stdout.trim())).toEqual({
    "?": null,
    "?foo=bar": null,
    "%PUBLIC_URL%": null,
    "%PUBLIC_URL%?x=1": null,
  });
  expect(exitCode).toBe(0);
});

it("match() returns null when the path string does not start with '/'", () => {
  const { dir } = make(["index.tsx", "top.tsx", "op.tsx", "sub/[id].tsx"]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });

  // Control: '/'-prefixed inputs resolve.
  expect(router.match("/top")?.name).toBe("/top");
  expect(router.match("/op")?.name).toBe("/op");
  expect(router.match("/sub/x")).toMatchObject({ name: "/sub/[id]", params: { id: "x" } });
  expect(router.match("/")?.name).toBe("/");
  expect(router.match("/?q=1")).toMatchObject({ name: "/", query: { q: "1" } });
  expect(router.match("")?.name).toBe("/");

  // URLPath::parse used to strip byte 0 unconditionally, so any single junk byte
  // in the '/' position produced a match against the rest of the string.
  for (const input of ["Xtop", " top", "\ttop", "\\top", ".top", "%58top", "%2Ftop"]) {
    expect({ input, match: router.match(input) }).toEqual({ input, match: null });
  }
  // The bare name (no prefix at all) must not match either: previously "top"
  // became "op" and matched the /op route.
  expect(router.match("top")).toBeNull();
  expect(router.match("ttop")).toBeNull();
  // Dynamic routes were affected the same way.
  expect(router.match("Xsub/x")).toBeNull();
  expect(router.match("sub/x")).toBeNull();
  // A leading '?' has no path component and must not fall through to index.
  expect(router.match("?anything")).toBeNull();
});

it("reload() while Bun.build() resolves the same directory", async () => {
  // The router's route-load loop and Bun.build's entry-point resolution (which
  // runs on the bundler thread) share the process-global directory-entry cache.
  // Run in a subprocess so a crash is observable as a signal instead of taking
  // down the test runner.
  const files: Record<string, string> = {
    "fixture.ts": /* ts */ `
      import path from "path";
      const pagesDir = path.join(import.meta.dir, "pages");
      const entrypoints: string[] = [];
      for (let i = 1; i <= 40; i++) {
        entrypoints.push(path.join(pagesDir, "p" + i + ".tsx"));
        entrypoints.push(path.join(pagesDir, "sub", "s" + i + ".tsx"));
      }
      const router = new Bun.FileSystemRouter({
        dir: pagesDir,
        style: "nextjs",
        fileExtensions: [".tsx"],
      });
      // The first build completes with generation 0 and the bundle thread then
      // bumps its generation, so every later build's resolver re-reads the
      // directory listing in place. reload() iterates the same listing on the
      // main thread, and that in-place re-read is what the reload loop races.
      await Bun.build({ entrypoints, target: "bun", throw: false });
      let matches = 0;
      let buildsOk = true;
      for (let round = 0; round < 40; round++) {
        const builds = Array.from({ length: 4 }, () =>
          Bun.build({ entrypoints, target: "bun", throw: false }),
        );
        for (let i = 0; i < 50; i++) {
          router.reload();
          const m = router.match("/p7");
          if (m && m.filePath.endsWith("p7.tsx")) matches++;
        }
        const results = await Promise.all(builds);
        buildsOk &&= results.every(r => r.success);
      }
      console.log("matches", matches, "builds-ok", buildsOk);
    `,
  };
  for (let i = 1; i <= 40; i++) {
    files[`pages/p${i}.tsx`] = `export default ${i};\n`;
    files[`pages/sub/s${i}.tsx`] = `export default ${i};\n`;
  }
  using dir = tempDir("fsr-reload-build-race", files);

  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({
    stdout: normalizeBunSnapshot(stdout, String(dir)),
    stderr: normalizeBunSnapshot(stderr, String(dir)),
    exitCode,
    signalCode: proc.signalCode,
  }).toEqual({ stdout: "matches 2000 builds-ok true", stderr: "", exitCode: 0, signalCode: null });
}, 60_000);

it("loads routes from a directory already cached by Bun.build()", async () => {
  // The resolver caches the directory name without a trailing slash while the
  // router spells it with one; loading routes out of the already-populated
  // entry cache must accept either spelling. Run in a subprocess so a crash is
  // observable as a nonzero exit instead of taking down the test runner.
  using dir = tempDir("fsr-prewarmed-entry-cache", {
    "fixture.ts": /* ts */ `
      import path from "path";
      const pagesDir = path.join(import.meta.dir, "pages");
      await Bun.build({ entrypoints: [path.join(pagesDir, "a.tsx")], target: "bun", throw: false });
      const router = new Bun.FileSystemRouter({
        dir: pagesDir,
        style: "nextjs",
        fileExtensions: [".tsx"],
      });
      console.log(Object.keys(router.routes).sort().join(" "), router.match("/b")?.name);
    `,
    "pages/a.tsx": "export default 1;\n",
    "pages/b.tsx": "export default 2;\n",
    "pages/sub/c.tsx": "export default 3;\n",
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({
    stdout: normalizeBunSnapshot(stdout, String(dir)),
    stderr: normalizeBunSnapshot(stderr, String(dir)),
    exitCode,
    signalCode: proc.signalCode,
  }).toEqual({ stdout: "/a /b /sub/c /b", stderr: "", exitCode: 0, signalCode: null });
});

it(".query drops a pair with a malformed percent escape without shifting later parameters", () => {
  const { dir } = make(["posts.tsx", "shows/[id].tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  for (const [current, expected] of [
    ["/posts?a=x%25zz&b=hello", { b: "hello" }],
    ["/posts?a=xy%25zz&b=hello&c=3", { b: "hello", c: "3" }],
    ["/posts?a=%25zz&b=hello", { b: "hello" }],
    ["/shows/123?a=x%25zz&b=ok", { id: "123", b: "ok" }],
    ["/shows/123?a=xy%25zz&b=ok&c=3", { id: "123", b: "ok", c: "3" }],
  ] as const) {
    expect({ input: current, query: router.match(current)!.query }).toEqual({ input: current, query: expected });
  }
});

it(".query keeps the route parameter when a percent-encoded query name decodes to the same name", () => {
  const { dir } = make(["posts/[id].tsx"]);

  const router = new Bun.FileSystemRouter({
    dir,
    style: "nextjs",
  });

  for (const [current, expected] of [
    ["/posts/123?id=999", { id: "123" }],
    ["/posts/123?%2569d=999", { id: "123" }],
    ["/posts/123?%2569d=999&other=1", { id: "123", other: "1" }],
    ["/posts/123?other=1&%2569d=999", { id: "123", other: "1" }],
  ] as const) {
    expect({ input: current, query: router.match(current)!.query }).toEqual({ input: current, query: expected });
  }
});

it("match() returns null when the URL has fewer segments than a dynamic route requires", () => {
  {
    const { dir } = make(["[org]/settings/[id].tsx"]);
    const router = new Bun.FileSystemRouter({
      dir,
      style: "nextjs",
    });

    expect(router.match("/acme/settings/x")).toMatchObject({
      name: "/[org]/settings/[id]",
      params: { org: "acme", id: "x" },
    });
    expect(router.match("/acme")).toBeNull();
  }

  {
    const { dir } = make(["[team]/[...rest].tsx"]);
    const router = new Bun.FileSystemRouter({
      dir,
      style: "nextjs",
    });

    expect(router.match("/acme/a/b")).toMatchObject({
      name: "/[team]/[...rest]",
      params: { team: "acme", rest: "a/b" },
    });
    expect(router.match("/acme")).toBeNull();
  }
});

it.skipIf(isWindows || isMacOS)(
  "src is computed for a route whose path is longer than the fast-path buffer",
  async () => {
    using dir = tempDir("fsr-long-route-src", {
      "pages/keep.tsx": "export default 1;\n",
    });

    const code = /* ts */ `
    const fs = require("fs");
    const path = require("path");
    const pagesDir = ${JSON.stringify(path.join(String(dir), "pages"))};
    const seg = Buffer.alloc(200, "a").toString();
    const relDir = Array.from({ length: 11 }, (_, i) => seg + i).join("/");
    fs.mkdirSync(path.join(pagesDir, relDir), { recursive: true });
    fs.writeFileSync(path.join(pagesDir, relDir, "leaf.tsx"), "export default 1;\\n");
    const router = new Bun.FileSystemRouter({
      dir: pagesDir,
      style: "nextjs",
      fileExtensions: [".tsx"],
      assetPrefix: "/_next/static/",
      origin: "https://example.com",
    });
    const m = router.match("/" + relDir + "/leaf");
    if (!m) throw new Error("expected the deep route to match");
    const expected = "https://example.com/_next/static/" + relDir + "/leaf.tsx";
    if (m.src !== expected) throw new Error("unexpected src: " + JSON.stringify(m.src));
    console.log("ok " + m.src.length);
  `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", code],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("ok 2264");
    expect(exitCode).toBe(0);
  },
);

it("an absolute dir with '..' in it names routes like its normalized spelling", async () => {
  const { dir } = make([
    `pages/index.tsx`,
    `pages/api/x.tsx`,
    `pages/a-long-directory-name/deeper/page.tsx`,
    `other/keep.tsx`,
  ]);
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const routes = dir => Object.keys(new Bun.FileSystemRouter({ dir, style: "nextjs" }).routes).sort();
      console.log(JSON.stringify([routes(process.argv[1] + "/pages"), routes(process.argv[1] + "/other/../pages")]));
      `,
      dir,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const routes = ["/", "/a-long-directory-name/deeper/page", "/api/x"];
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: JSON.stringify([routes, routes]) + "\n",
    stderr: "",
    exitCode: 0,
  });
});

it("throws ERR_STRING_TOO_LONG for an origin or assetPrefix over the string limit", async () => {
  using dir = tempDir("fsr-string-limit", { "index.tsx": "export default 1;" });
  const code = /* js */ `
    const dir = process.argv[1];
    const LIMIT = 64 * 1024;
    const pad = (prefix, len) => prefix + Buffer.alloc(len - prefix.length, "x").toString();
    const attempt = (key, value) => {
      try {
        new Bun.FileSystemRouter({ dir, style: "nextjs", [key]: value });
        return "ok";
      } catch (e) {
        return e?.code ?? e?.name;
      }
    };
    console.log(
      JSON.stringify({
        originAtLimit: attempt("origin", pad("https://a.example/", LIMIT)),
        originPastLimit: attempt("origin", pad("https://b.example/", LIMIT + 1)),
        originPastLimitAgain: attempt("origin", pad("https://b.example/", LIMIT + 1)),
        assetPrefixPastLimit: attempt("assetPrefix", pad("/static/", LIMIT + 1)),
      }),
    );
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", code, String(dir)],
    env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(64 * 1024) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: JSON.parse(stdout || "null"), stderr, exitCode }).toEqual({
    stdout: {
      originAtLimit: "ok",
      originPastLimit: "ERR_STRING_TOO_LONG",
      originPastLimitAgain: "ERR_STRING_TOO_LONG",
      assetPrefixPastLimit: "ERR_STRING_TOO_LONG",
    },
    stderr: "",
    exitCode: 0,
  });
});

it("Array.prototype as fileExtensions is an empty array", () => {
  const { dir } = make(["index.tsx"]);
  const routes = (fileExtensions: string[]) =>
    Object.keys(new Bun.FileSystemRouter({ dir, style: "nextjs", fileExtensions }).routes);
  expect(routes(Array.prototype)).toEqual(routes([]));
});

it(".query and .params support names that look like array indices", () => {
  const { dir } = make(["posts.tsx", "[0].tsx"]);
  const router = new Bun.FileSystemRouter({ dir, style: "nextjs" });

  const query = router.match("/posts?0=a&0=b&1=c&x=y")!.query;
  expect(query).toEqual({ 0: ["a", "b"], 1: "c", x: "y" });
  expect(query[0]).toEqual(["a", "b"]);

  const params = router.match("/hello")!.params;
  expect(params).toEqual({ 0: "hello" });
  expect(params[0]).toBe("hello");
});

it.skipIf(isWindows)("a backslash is part of a name", async () => {
  using dir = tempDir("fs-router-backslash", {
    "outside.js": "",
    "pa\\ges": { "index.js": "", "a\\..": { "b.js": "" }, "c\\..\\..\\outside.js": "" },
    "main.js": String.raw`
      const router = new Bun.FileSystemRouter({ dir: "./pa\\ges", style: "nextjs" });
      router.reload();
      for (const [route, file] of Object.entries(router.routes).sort()) console.log(route, file.replace(__dirname, ""));
    `,
  });
  expect(await bunRun(path.join(String(dir), "main.js"))).toSpawn(
    ["/ /pa\\ges/index.js", "/a\\../b /pa\\ges/a\\../b.js", "/c\\..\\..\\outside /pa\\ges/c\\..\\..\\outside.js"].join(
      "\n",
    ),
  );
});
