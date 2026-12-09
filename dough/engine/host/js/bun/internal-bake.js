// From Bun's src/js/internal/bake by tools/port-node.ts
"use strict";
const { $isArray, $isCallable, $natives } = require("internal/node-natives");
var initial = performance.now(), argv = process.argv, path = require("path"), {
  defaultServeFlags,
  parseServeFlag,
  serveOnFreePort,
  printBannerAndHandleShortcuts
} = require("internal/bun/serve_cli"), setConfigPlugins = $natives.setConfigPlugins, isRestart = $natives.isRestart, restartProcess = $natives.restartProcess, setPages = $natives.setPages, checkFramework = $natives.checkFramework, { keys: ObjectKeys, create: ObjectCreate, defineProperty: ObjectDefineProperty } = Object, help = `
Bun v${Bun.version} (bake)

Usage:
  bun bake [options]

Serves the app in the working directory, with hot reloading:

  app/pages/**/*.html   Pages. The path is the URL: app/pages/docs/index.html is /docs.
  bake.config.ts        Optional. Build plugins, as Bun plugins:
                        export default defineConfig({ plugins: [...] }), with
                        defineConfig from "bun:bake". "bun bake" starts again when it changes.
  app/server.ts         Optional. Its default export holds options of Bun.serve(), as
                        for "export default" in "bun app.ts" (a Hono app works). "fetch"
                        gets the requests that no page and no route matched.

Changes to app/server.ts and the files it imports apply without a restart.

Options:

  --port <NUM>
  --host <STR>, --hostname <STR>
  --console # print console logs from browser
  --no-console # don't print console logs from browser
  --check # type check the project first, and again after each change. With errors, do not serve it
  --no-clear-screen # do not clear the terminal on a reload
`;

class BakeError extends Error {
  fixable;
  constructor(message, fixable) {
    super(message);
    this.fixable = fixable;
  }
}
function display(file) {
  return path.relative(process.cwd(), file).replaceAll("\\", "/");
}
function routeOfPage(file) {
  let route = file.replaceAll("\\", "/").slice(0, -5);
  if (route === "index")
    return "";
  if (route.endsWith("/index"))
    route = route.slice(0, -6);
  return route;
}
async function loadPages(pagesDir) {
  let files;
  try {
    files = [...new Bun.Glob("**/*.html").scanSync({ cwd: pagesDir, onlyFiles: !0, followSymlinks: !0 })];
  } catch (error) {
    if (error?.code === "ENOENT")
      return [];
    throw error;
  }
  files.sort((a, b) => a.localeCompare(b));
  let pages = [], fileOfRoute = { __proto__: null };
  for (let relative of files) {
    let file = path.join(pagesDir, relative);
    if (/[[\]:*?#%]/.test(relative))
      throw new BakeError(`"${display(file)}": a page cannot have "[", "]", ":", "*", "?", "#" or "%" in its path. Its URL must be fixed.`, !1);
    let route = routeOfPage(relative), other = fileOfRoute[route];
    if (other !== void 0)
      throw new BakeError(`"${display(other)}" and "${display(file)}" are both the page "/${route}".`, !1);
    fileOfRoute[route] = file;
    let url = new URL("/" + route, "http://localhost").pathname;
    pages.push({ route, url, file, bundle: (await import(file)).default });
  }
  return pages;
}
var configKeyInServer, frameworkRoutesInServer;
async function loadConfig(cwd) {
  let file;
  try {
    file = Bun.resolveSync("./bake.config", cwd);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND")
      return { plugins: [], names: [], name: "bake.config.ts", key: "", framework: void 0 };
    throw error;
  }
  let name = display(file), key = file + "\x00" + Bun.hash(await Bun.file(file).bytes()), config = await (await import(file)).default;
  if ($isCallable(config))
    config = await config({ mode: "development" });
  if (config === null || typeof config !== "object")
    throw new BakeError(`"${name}" must have a default export: a config object, or a function that returns one.`, !0);
  let keys = ObjectKeys(config);
  for (let i = 0;i < keys.length; i++)
    if (keys[i] !== "plugins")
      throw new BakeError(`"${name}": the config has "${keys[i]}", but "bun bake" only uses "plugins".`, !0);
  let list = config.plugins;
  if (list === void 0)
    return { plugins: [], names: [], name, key, framework: void 0 };
  if (!$isArray(list))
    throw new BakeError(`"${name}": "plugins" must be an array.`, !0);
  let plugins = [], names = [], framework;
  for (let i = 0, length = list.length;i < length; i++) {
    let plugin = list[i];
    if (plugin === null || typeof plugin !== "object" && typeof plugin !== "function")
      throw new BakeError(`"${name}": plugins[${i}] is not a plugin object.`, !0);
    let pluginName = plugin.name;
    if (typeof pluginName !== "string" || pluginName === "")
      throw new BakeError(`"${name}": plugins[${i}] has no "name".`, !0);
    let pluginFramework = plugin.framework;
    if (pluginFramework !== void 0)
      framework = loadFramework(name, path.dirname(file), pluginName, pluginFramework, framework);
    if (pluginFramework !== void 0 && plugin.setup === void 0)
      continue;
    if (!$isCallable(plugin.setup))
      throw new BakeError(`"${name}": the plugin "${pluginName}" has no setup() function. "bun bake" takes Bun plugins.`, !0);
    plugins.push(plugin), names.push(pluginName);
  }
  return { plugins, names, name, key, framework };
}
function loadFramework(name, dir, pluginName, value, other) {
  if (other !== void 0)
    throw new BakeError(`"${name}": the plugins "${other.plugin}" and "${pluginName}" both have a framework.`, !0);
  let fail = (message) => new BakeError(`"${name}": the framework of "${pluginName}": ${message}`, !0);
  if (value?.plugins !== void 0)
    throw fail(`"plugins" is not supported in "bun bake". Add build plugins to "plugins" of ${name}.`);
  try {
    checkFramework(value);
  } catch (error) {
    throw fail(error?.message ?? String(error));
  }
  let builtIn = /* @__PURE__ */ new Set;
  for (let module of value.builtInModules ?? [])
    builtIn.add(module?.import);
  let resolve = (specifier, what) => {
    if (typeof specifier !== "string" || builtIn.has(specifier))
      return;
    try {
      Bun.resolveSync(specifier, dir);
    } catch {
      throw fail(`cannot find "${specifier}", its ${what}.`);
    }
  };
  for (let router of value.fileSystemRouterTypes ?? []) {
    let root = router?.root;
    if (typeof root === "string" && !require("fs").existsSync(path.resolve(root)))
      throw fail(`its router's root folder "${root}" does not exist.`);
    resolve(router.serverEntryPoint, "serverEntryPoint"), resolve(router.clientEntryPoint, "clientEntryPoint");
  }
  return resolve(value.serverComponents?.serverRuntimeImportSource, "serverRuntimeImportSource"), resolve(value.reactFastRefresh === !0 ? "react-refresh/runtime" : value.reactFastRefresh?.importSource, "reactFastRefresh.importSource"), { object: value, plugin: pluginName };
}
function componentPages(pagesDir) {
  try {
    return [
      ...new Bun.Glob("**/*.{tsx,jsx}").scanSync({ cwd: pagesDir, onlyFiles: !0, followSymlinks: !0 })
    ].filter((relative) => !relative.split(/[\\/]/).some((part) => part.startsWith("_")));
  } catch (error) {
    if (error?.code === "ENOENT")
      return [];
    throw error;
  }
}
function checkPageClashes(pagesDir, components, pages) {
  let htmlOfRoute = new Map(pages.map((page) => [page.route, page.file]));
  for (let relative of components) {
    let route = relative.replaceAll("\\", "/").replace(/\.[jt]sx$/, "");
    if (route === "index")
      route = "";
    else if (route.endsWith("/index"))
      route = route.slice(0, -6);
    let html = htmlOfRoute.get(route);
    if (html !== void 0)
      throw new BakeError(`"${display(path.join(pagesDir, relative))}" and "${display(html)}" are both the page "/${route}". Move the script of the .html page out of app/pages/.`, !1);
  }
}
var minimumReactMajor = 18;
function installedVersion(name, cwd) {
  let file;
  try {
    file = Bun.resolveSync(`${name}/package.json`, cwd);
  } catch {
    return;
  }
  return JSON.parse(require("fs").readFileSync(file, "utf8")).version;
}
function checkReactForPages(cwd) {
  let react = installedVersion("react", cwd), reactDom = installedVersion("react-dom", cwd);
  if (react === void 0 || reactDom === void 0) {
    let missing = [react === void 0 && "react", reactDom === void 0 && "react-dom"].filter(Boolean).join(" ");
    throw new BakeError(`app/pages/ has .tsx pages, which need React. Install it: bun add ${missing}`, !1);
  }
  if (Number(react.split(".")[0]) < minimumReactMajor && !react.startsWith("0.0.0-"))
    throw new BakeError(`"bun bake" renders .tsx pages with React ${minimumReactMajor} or newer, but this project has react ${react}. Upgrade React.`, !1);
  if (react !== reactDom)
    throw new BakeError(`react ${react} and react-dom ${reactDom} must be the same version. Install matching versions: bun add react@${react} react-dom@${react}`, !1);
}
async function loadAppServer(cwd) {
  let file;
  try {
    file = Bun.resolveSync("./app/server", cwd);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND")
      return;
    throw error;
  }
  let server = (await import(file)).default, name = display(file);
  if (server === null || typeof server !== "object")
    throw new BakeError(`"${name}" must have a default export with "routes", "fetch" or "websocket".`, !0);
  let { fetch, websocket } = server;
  if (fetch !== void 0 && !$isCallable(fetch))
    throw new BakeError(`"${name}": "fetch" must be a function.`, !0);
  let routes = server.routes;
  if (routes === void 0)
    routes = server.static;
  if ($isArray(routes))
    routes = void 0;
  if (routes !== void 0 && (routes === null || typeof routes !== "object"))
    throw new BakeError(`"${name}": "routes" must be an object.`, !0);
  if (websocket !== void 0 && (websocket === null || typeof websocket !== "object"))
    throw new BakeError(`"${name}": "websocket" must be an object.`, !0);
  return { file, server, routes, fetch };
}
var runs = 0, restarted = !1;
async function start() {
  if (++runs === 1)
    restarted = isRestart();
  let flags = defaultServeFlags();
  for (let i = 1, argvLength = argv.length;i < argvLength; ) {
    let arg = argv[i];
    if (arg === "--help" || arg === "-h")
      console.log(help), process.exit(0);
    let used;
    try {
      used = parseServeFlag(argv, i, flags);
    } catch (error) {
      throw new BakeError(error.message, !1);
    }
    if (used === 0)
      throw new BakeError(`Unknown argument "${arg}". Run "bun bake --help" for the usage.`, !1);
    i += used;
  }
  let cwd = process.cwd(), config = await loadConfig(cwd);
  if (configKeyInServer !== void 0 && config.key !== configKeyInServer)
    restartProcess();
  setConfigPlugins(config.plugins, config.names);
  let pagesDir = path.join(cwd, "app", "pages"), pages = await loadPages(pagesDir), components = config.framework === void 0 ? componentPages(pagesDir) : [];
  checkPageClashes(pagesDir, components, pages);
  let defaultFrameworkPages = components.length > 0;
  if (defaultFrameworkPages)
    checkReactForPages(cwd);
  let frameworkRoutes = config.framework !== void 0 || defaultFrameworkPages;
  if (frameworkRoutesInServer !== void 0 && frameworkRoutes !== frameworkRoutesInServer)
    restartProcess();
  let app = await loadAppServer(cwd);
  if (pages.length === 0 && !frameworkRoutes && app === void 0)
    throw new BakeError(`Nothing to serve in "${cwd}". Add a page, such as app/pages/index.html, or an app/server.ts.`, !1);
  let routes = {}, pageOfRoute = { __proto__: null };
  for (let i = 0;i < pages.length; i++) {
    let page = pages[i];
    routes[page.url] = page.bundle, pageOfRoute[page.url] = page;
  }
  let appRoutes = app?.routes;
  if (appRoutes !== void 0) {
    let names = ObjectKeys(appRoutes);
    for (let i = 0;i < names.length; i++) {
      let route = names[i], page = pageOfRoute[route];
      if (page !== void 0)
        throw new BakeError(`The route "${route}" in "${display(app.file)}" is also the page "${display(page.file)}".`, !0);
      routes[route] = appRoutes[route];
    }
  }
  let fetch = app?.fetch ?? (() => new Response("Not found", { status: 404 })), exported = app?.server, exportedHostname = (exported?.hostname ?? exported?.host) || void 0, exportedPort = exported?.port, useUnix = exported?.unix !== void 0 && flags.hostname === void 0 && flags.port === void 0, server;
  try {
    server = serveOnFreePort("bun bake", (port) => {
      if (frameworkRoutes)
        setPages(config.framework?.object);
      let options = ObjectCreate(exported ?? null), own = (key, value) => ObjectDefineProperty(options, key, { value, writable: !0, enumerable: !0, configurable: !0 });
      if (own("routes", routes), own("fetch", fetch), own("development", { console: flags.console, hmr: void 0 }), useUnix)
        own("hostname", void 0), own("host", void 0), own("port", void 0);
      else
        own("unix", void 0), own("hostname", flags.hostname ?? exportedHostname ?? "localhost"), own("port", port);
      return options;
    }, useUnix ? void 0 : flags.port ?? exportedPort);
  } catch (error) {
    let addressFromExport = useUnix || flags.port === void 0 && flags.hostname === void 0 && (exportedPort !== void 0 || exportedHostname !== void 0);
    if (error?.syscall === "listen" && !addressFromExport)
      throw new BakeError(error.message, !1);
    throw error;
  }
  configKeyInServer ??= config.key, frameworkRoutesInServer ??= frameworkRoutes;
  let elapsed = (performance.now() - initial).toFixed(2), listed = [];
  for (let i = 0;i < pages.length; i++)
    listed[i] = { route: pages[i].route, file: pages[i].file };
  printBannerAndHandleShortcuts({ server, elapsed, pathname: "/", routes: listed });
}
async function main() {
  try {
    await start();
  } catch (error) {
    if (!(error instanceof BakeError))
      throw error;
    if (console.error(`error: ${error.message}`), !error.fixable && runs === 1 && !restarted)
      process.exit(1);
  }
}
var in_default = main;
module.exports = in_default;
