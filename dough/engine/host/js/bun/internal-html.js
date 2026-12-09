// From Bun's src/js/internal/html by tools/port-node.ts
"use strict";
var initial = performance.now(), argv = process.argv, path = require("path"), {
  defaultServeFlags,
  parseServeFlag,
  serveOnFreePort,
  printBannerAndHandleShortcuts
} = require("internal/bun/serve_cli"), env = Bun.env;
async function start() {
  let args = [], cwd = process.cwd(), flags = defaultServeFlags();
  for (let i = 1, argvLength = argv.length;i < argvLength; i++) {
    let arg = argv[i];
    if (!arg.endsWith(".html")) {
      let used = parseServeFlag(argv, i, flags);
      if (used > 1)
        i += used - 1;
      if (arg === "--help")
        console.log(`
Bun v${Bun.version} (html)

Usage:
  bun [...html-files] [options]

Options:

  --port <NUM>
  --host <STR>, --hostname <STR>
  --console # print console logs from browser
  --no-console # don't print console logs from browser
Examples:

  bun index.html
  bun ./index.html ./about.html --port=3000
  bun index.html --host=localhost:3000
  bun index.html --hostname=localhost:3000
  bun ./*.html
  bun index.html --console

This is a small wrapper around Bun.serve() that automatically serves the HTML files you pass in without
having to manually call Bun.serve() or write the boilerplate yourself. This runs Bun's bundler on
the HTML files, their JavaScript, and CSS, and serves them up. This doesn't do anything you can't do
yourself with Bun.serve().
`), process.exit(0);
      continue;
    }
    if (arg.includes("*") || arg.includes("**") || arg.includes("{")) {
      let glob = new Bun.Glob(arg);
      for (let file of glob.scanSync(cwd)) {
        let resolved = path.resolve(cwd, file);
        if (resolved.includes(path.sep + "node_modules" + path.sep))
          continue;
        try {
          resolved = Bun.resolveSync(resolved, cwd);
        } catch {
          resolved = Bun.resolveSync("./" + resolved, cwd);
        }
        if (resolved.includes(path.sep + "node_modules" + path.sep))
          continue;
        args.push(resolved);
      }
    } else {
      let resolved = Bun.resolveSync(arg.startsWith("file://") ? arg : path.resolve(cwd, arg), cwd);
      if (resolved.includes(path.sep + "node_modules" + path.sep))
        continue;
      args.push(resolved);
    }
    if (args.length > 1)
      args = [...new Set(args)];
  }
  if (args.length === 0)
    throw Error("No HTML files found matching " + JSON.stringify(Bun.main));
  args.sort((a, b) => a.localeCompare(b));
  let needsPop = !1;
  if (args.length === 1)
    args.push(process.cwd()), needsPop = !0;
  let longestCommonPath = args.reduce((acc, curr) => {
    if (!acc)
      return curr;
    let i = 0;
    while (i < acc.length && i < curr.length && acc[i] === curr[i])
      i++;
    return acc.slice(0, i);
  });
  if (needsPop)
    args.pop();
  let servePaths = args.map((arg) => {
    let isIndexHtml = path.basename(arg) === "index.html", servePath = arg;
    if (servePath.startsWith(longestCommonPath))
      servePath = servePath.slice(longestCommonPath.length);
    else {
      let relative = path.relative(longestCommonPath, servePath);
      if (!relative.startsWith(".."))
        servePath = relative;
    }
    if (isIndexHtml && servePath.length === 0)
      servePath = "/";
    else if (isIndexHtml)
      servePath = servePath.slice(0, -10);
    if (servePath.endsWith(".html"))
      servePath = servePath.slice(0, -5);
    if (servePath.endsWith("/"))
      servePath = servePath.slice(0, -1);
    if (servePath.startsWith("/"))
      servePath = servePath.slice(1);
    if (servePath === "/")
      servePath = "";
    return servePath;
  }), htmlImports = await Promise.all(args.map((arg) => import(arg).then((m) => m.default)));
  if (htmlImports.length === 1)
    servePaths[0] = "*";
  let staticRoutes = htmlImports.reduce((acc, htmlImport, index) => {
    let html = htmlImport, servePath = servePaths[index];
    return acc["/" + servePath] = html, acc;
  }, {}), server = serveOnFreePort("bun html", (port) => ({
    routes: staticRoutes,
    development: env.NODE_ENV !== "production" ? {
      console: flags.console,
      hmr: void 0
    } : !1,
    hostname: flags.hostname ?? "localhost",
    port,
    fetch(_req) {
      return new Response("Not found", { status: 404 });
    }
  }), flags.port), elapsed = (performance.now() - initial).toFixed(2), pathnameToPrint;
  if (servePaths.length === 1)
    pathnameToPrint = servePaths[0];
  else {
    let indexRoute = servePaths.find((a) => a === "index" || a === "" || a === "/");
    pathnameToPrint = indexRoute !== void 0 ? indexRoute : servePaths[0];
  }
  if (pathnameToPrint ||= "/", pathnameToPrint === "*")
    pathnameToPrint = "/";
  let routes = htmlImports.length > 1 || servePaths[0] !== "" && servePaths[0] !== "*" ? servePaths.map((route, i) => ({ route, file: args[i] })) : [];
  printBannerAndHandleShortcuts({ server, elapsed, pathname: pathnameToPrint, routes });
}
var in_default = start;
module.exports = in_default;
