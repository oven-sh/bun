// From Bun's src/js/internal/serve_cli by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var path = require("path"), env = Bun.env, isRestarting = $natives.isRestarting;
function defaultServeFlags() {
  return { hostname: void 0, port: void 0, console: !1 };
}
function parsePort(name, value) {
  let port = Number(value);
  if (!/^\d+$/.test(value) || port > 65535)
    throw Error(`"${name}" needs a port from 0 to 65535, not "${value}".`);
  return port;
}
function applyHost(name, value, flags) {
  let end = value.startsWith("[") ? value.indexOf("]") : -1;
  if (end !== -1) {
    flags.hostname = value.slice(1, end);
    let rest = value.slice(end + 1);
    if (rest.startsWith(":"))
      flags.port = parsePort(name, rest.slice(1));
  } else {
    let colon = value.indexOf(":");
    if (colon !== -1 && colon === value.lastIndexOf(":"))
      flags.hostname = value.slice(0, colon), flags.port = parsePort(name, value.slice(colon + 1));
    else
      flags.hostname = value;
  }
  if (flags.hostname === "")
    throw Error(`"${name}" needs a hostname.`);
}
function parseServeFlag(args, i, flags) {
  let arg = args[i];
  if (arg === "--console")
    return flags.console = !0, 1;
  if (arg === "--no-console")
    return flags.console = !1, 1;
  for (let name of ["--hostname", "--host", "--port"]) {
    let value, used;
    if (arg.startsWith(name + "="))
      value = arg.slice(name.length + 1), used = 1;
    else if (arg === name) {
      if (i + 1 >= args.length)
        throw Error(`"${name}" needs a value.`);
      value = args[i + 1], used = 2;
    } else
      continue;
    if (name === "--port")
      flags.port = parsePort(name, value);
    else
      applyHost(name, value, flags);
    return used;
  }
  return 0;
}
function serveOnFreePort(id, options, port) {
  let withId = (port) => {
    let opts = options(port);
    return Object.defineProperty(opts, "id", { value: id, writable: !0, enumerable: !0, configurable: !0 }), opts;
  };
  try {
    return Bun.serve(withId(port));
  } catch (error) {
    if (error?.code === "EADDRINUSE") {
      let defaultPort = port || parseInt(env.PORT || env.BUN_PORT || env.NODE_PORT || "3000", 10);
      for (let remainingTries = 5;remainingTries > 0; remainingTries--)
        try {
          return Bun.serve(withId(defaultPort++));
        } catch (error) {
          if (error?.code === "EADDRINUSE")
            continue;
          throw error;
        }
    }
    throw error;
  }
}
var latestServer, printLatestBanner;
function printBannerAndHandleShortcuts(banner) {
  let { server, elapsed, pathname, routes } = banner, enableANSIColors = Bun.enableANSIColors;
  function printInitialMessage(isFirst) {
    if (enableANSIColors) {
      let topLine = `${server.development ? "\x1B[34;7m DEV \x1B[0m " : ""}\x1B[1;34m\x1B[5mBun\x1B[0m \x1B[1;34mv${Bun.version}\x1B[0m`;
      if (isFirst)
        topLine += ` \x1B[2mready in\x1B[0m \x1B[1m${elapsed}\x1B[0m ms`;
      console.log(topLine + `
`), console.log(`\x1B[1;34m\u279C\x1B[0m \x1B[36m${new URL(pathname, server.url)}\x1B[0m`);
    } else {
      let topLine = `Bun v${Bun.version}`;
      if (isFirst) {
        if (server.development)
          topLine += " dev server";
        topLine += ` ready in ${elapsed} ms`;
      }
      console.log(topLine + `
`), console.log(`url: ${new URL(pathname, server.url)}`);
    }
    if (routes.length > 0) {
      console.log(`
Routes:`);
      let pairs = routes.slice();
      pairs.sort((a, b) => {
        if (b.route === "")
          return 1;
        if (a.route === "")
          return -1;
        return a.route.localeCompare(b.route);
      });
      for (let i = 0, length = pairs.length;i < length; i++) {
        let { route, file } = pairs[i], prefix = i === length - 1 ? "  \u2514\u2500\u2500 " : "  \u251C\u2500\u2500 ";
        if (enableANSIColors)
          console.log(`${prefix}\x1B[36m/${route}\x1B[0m \x1B[2m\u2192 ${path.relative(process.cwd(), file)}\x1B[0m`);
        else
          console.log(`${prefix}/${route} \u2192 ${path.relative(process.cwd(), file)}`);
      }
    }
    if (isFirst && process.stdin.isTTY)
      if (enableANSIColors)
        console.log(), console.log("\x1B[2mPress \x1B[2;36mh + Enter\x1B[39;2m to show shortcuts\x1B[0m");
      else
        console.log(), console.log("Press h + Enter to show shortcuts");
  }
  printInitialMessage(!0);
  let installed = latestServer !== void 0;
  if (latestServer = server, printLatestBanner = printInitialMessage, !installed && process.stdin.isTTY) {
    let exit = () => {
      if (!isRestarting())
        process.exit();
    };
    process.on("SIGINT", exit), process.on("SIGHUP", exit), process.on("SIGTERM", exit), process.stdin.on("data", (data) => {
      switch (data.toString().toLowerCase().replaceAll(`\r
`, `
`)) {
        case "\x03":
        case `q
`:
          process.exit();
          break;
        case `c
`:
          console.clear(), printLatestBanner(!1);
          break;
        case `o
`:
          let url = latestServer.url.toString(), opener = ["xdg-open", url];
          try {
            Bun.spawn(opener).exited.catch(() => {});
          } catch {
            console.log(`Could not open a browser. Open ${url}`);
          }
          break;
        case `h
`:
          console.clear(), printLatestBanner(!1), console.log(`
  Shortcuts\x1B[2m:\x1B[0m
`), console.log("  \x1B[2m\u2192\x1B[0m   \x1B[36mc + Enter\x1B[0m   clear screen"), console.log("  \x1B[2m\u2192\x1B[0m   \x1B[36mo + Enter\x1B[0m   open in browser"), console.log(`  \x1B[2m\u2192\x1B[0m   \x1B[36mq + Enter\x1B[0m   quit (or Ctrl+C)
`);
          break;
      }
    });
  }
}
var in_default = {
  defaultServeFlags,
  parseServeFlag,
  serveOnFreePort,
  printBannerAndHandleShortcuts
};
module.exports = in_default;
