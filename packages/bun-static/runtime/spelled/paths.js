// The rest of node:path, and paths as URLs.
// Spelled: "(node:)?(path(\/\w+)?|url)"

provide("node:path", {
  toNamespacedPath: path => path,
  format: function format(parts) {
    if (typeof parts !== "object" || !parts || $is(parts, "array")) return textOnly(onBytes(format, undefined, parts));
    if (__open && mayInheritOptions() && ["root", "dir", "base", "name", "ext"].some(key => isAddition(parts, key)))
      return textOnly(onBytes(format, undefined, parts));
    const { root = "", dir = "", base = "", name = "", ext = "" } = parts;
    if (![root, dir, base, name, ext].every(x => typeof x === "string"))
      return textOnly(onBytes(format, undefined, parts));
    const last = textOnly(base) || textOnly(name) + (ext && textOnly(ext)[0] !== "." ? "." : "") + textOnly(ext);
    return !dir || dir === root ? textOnly(root) + last : `${textOnly(dir)}/${last}`;
  },
});

// The numbers are those of static_tier_utilities.rs.
const isSeparator = c => c === "/" || c === "\\";
function plainPaths(paths, count) {
  "use shared";
  "use rare";
  for (let n = 0; n < paths.length && (n < count || count > 2); n++) paths[n] = plainPath(paths[n]);
  return paths;
}
const onWindows =
  (name, number, count) =>
  (...given) => {
    const paths = __open && given.some(path => typeof path === "object") ? plainPaths(given, count) : given;
    return (
      (paths.length <= count && paths.length > 0 && paths.every(path => typeof path === "string" && isWellFormed(path))
        ? nativeText(Native.windowsPath, number, ...(count > 2 ? paths.filter(Boolean) : [paths[0], paths[1] ?? ""]))
        : undefined) ?? askModule("node:path/win32", name, ...paths)
    );
  };
provide("node:path.win32", {
  isAbsolute: path =>
    typeof (path = plainPath(path)) === "string"
      ? isSeparator(path[0]) || (path[1] === ":" && isSeparator(path[2]) && ((path.charCodeAt(0) | 32) - 97) >>> 0 < 26)
      : refuse("node:path", "isAbsolute", path),
  parse(path) {
    path = plainPath(path);
    callNative(Native.windowsPath, 1, typeof path === "string" ? path : refuse("node:path", "parse", path));
    const part = n => textOnly($c_native_take_text(n));
    return { root: part(0), dir: part(1), base: part(2), ext: part(3), name: part(4) };
  },
  basename: onWindows("basename", 2, 2),
  dirname: onWindows("dirname", 3, 1),
  extname: onWindows("extname", 4, 1),
  normalize: onWindows("normalize", 5, 1),
  join: onWindows("join", 6, 14),
});

const isSafe = c => digitValue(c.charCodeAt(0)) < 36 || "/._-+@$ ".includes(c);
provide("node:url", {
  fileURLToPath: function fileURLToPath(given, options) {
    const url = ($runtimeOnly(), typeof given === "string" && given.startsWith("file:///") ? new URL(given) : given);
    const path =
      !$is(url, "remote") && url instanceof URL && url.href.startsWith("file:///")
        ? textOnly(url.pathname).split("%20").join(" ")
        : "%";
    return options === undefined && !path.includes("%")
      ? path
      : textOnly(onBytes(fileURLToPath, undefined, given, options));
  },
  pathToFileURL: function pathToFileURL(path, options) {
    const whole =
      ($runtimeOnly(), typeof path === "string" && options === undefined ? `/${absoluteParts(path).join("/")}` : "%");
    return new URL(
      [...whole].every(isSafe) && !path.endsWith("/") && !path.endsWith(".") && !path.includes("//")
        ? `file://${whole.split(" ").join("%20")}`
        : textOnly(hostOnly(onBytes(pathToFileURL, undefined, path, options)).href),
    );
  },
});
