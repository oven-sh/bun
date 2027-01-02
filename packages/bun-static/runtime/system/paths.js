// node:path for Windows. The numbers are those of static_tier_utilities.rs.

const [PARSE, BASENAME, DIRNAME, EXTNAME, NORMALIZE, JOIN, RESOLVE, RELATIVE, NAMESPACED] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const isText = x => typeof x === "string";
/** The function gets so many strings, and returns undefined for those that are left to the engine. */
function onPaths(name, count, f) {
  const call = (...args) => {
    const paths = count ? args.slice(0, count) : args;
    const isOurs = paths.length >= count && paths.length < 15 && paths.every(isText);
    return (isOurs ? f(...args) : undefined) ?? $prelude.original(`node:path.win32.${name}`)(...args);
  };
  return Object.defineProperty(call, "name", { value: name });
}
// Native code would ask the engine's resolver for the working directory, so it only gets paths that have a drive or a share.
const isComplete = path => /^([a-z]:[\\/]|[\\/]{2}[^\\/.?][^\\/]*[\\/]+[^\\/])/i.test(path);
const lacksDrive = path => !/^([a-z]:|[\\/]{2})/i.test(path);
const onSomeDrive = (...paths) => $sys.windowsPath(RESOLVE, `Z:${process.cwd()}`, ...paths);

$provide("node:path.win32.sep", "\\");
$provide("node:path.win32.delimiter", ";");
$provide(
  "node:path.win32.isAbsolute",
  onPaths("isAbsolute", 1, path => /^([a-z]:)?[\\/]/i.test(path)),
);
$provide(
  "node:path.win32.dirname",
  onPaths("dirname", 1, path => $sys.windowsPath(DIRNAME, path)),
);
$provide(
  "node:path.win32.extname",
  onPaths("extname", 1, path => $sys.windowsPath(EXTNAME, path)),
);
$provide(
  "node:path.win32.normalize",
  onPaths("normalize", 1, path => $sys.windowsPath(NORMALIZE, path)),
);
$provide(
  "node:path.win32.join",
  onPaths("join", 0, (...paths) => $sys.windowsPath(JOIN, ...paths.filter(Boolean))),
);
$provide(
  "node:path.win32.basename",
  onPaths("basename", 1, (path, suffix = "") =>
    isText(suffix) ? $sys.windowsPath(BASENAME, path, suffix) : undefined,
  ),
);
$provide(
  "node:path.win32.parse",
  onPaths("parse", 1, path => {
    const [root, dir, base, ext, name] = $sys.windowsPath(PARSE, path);
    return { root, dir, base, ext, name };
  }),
);
$provide(
  "node:path.win32.resolve",
  onPaths("resolve", 0, (...given) => {
    const paths = given.filter(Boolean);
    const last = paths.findLastIndex(path => !lacksDrive(path));
    if (last < 0) return onSomeDrive(...paths).slice(2);
    if (isComplete(paths[last])) return $sys.windowsPath(RESOLVE, ...paths.slice(last));
  }),
);
$provide(
  "node:path.win32.relative",
  onPaths("relative", 2, (from, to) => {
    if (isComplete(from) && isComplete(to)) return $sys.windowsPath(RELATIVE, from, to);
  }),
);
$provide(
  "node:path.win32.toNamespacedPath",
  onPaths("toNamespacedPath", 1, path => (isComplete(path) ? $sys.windowsPath(NAMESPACED, path) : undefined)),
);
$provide("node:path.toNamespacedPath", function toNamespacedPath(path) {
  return path;
});
$provideLazily("node:path._makeLong", () => $provided("node:path.toNamespacedPath"));
$provideLazily("node:path.win32._makeLong", () => $provided("node:path.win32.toNamespacedPath"));
