// How util.inspect shows a URL and URLSearchParams, and the URL of a path, as DOMURL.rs and URLSearchParams.rs.

const CUSTOM = Symbol.for("nodejs.util.inspect.custom");
const PARTS = "href origin protocol username password host hostname port pathname search searchParams hash";
const inspect = (x, options) => require("internal/util/inspect").inspect(x, options);
const below = depth => (depth == null ? null : depth - 1);

function textOfURL(url, options) {
  const data = Object.fromEntries(PARTS.split(" ").map(key => [key, Reflect.get(URL.prototype, key, url)]));
  return `URL ${inspect(data, { ...options, depth: below(options.depth) })}`;
}
function textOfQuery(query, depth, options) {
  if (depth < 0) return options.stylize?.("[Object]", "special") ?? "[Object]";
  const [inner, lines] = [{ ...options, depth: below(depth) }, []];
  URLSearchParams.prototype.forEach.call(query, (text, name) =>
    lines.push(`${inspect(name, inner)} => ${inspect(text, inner)}`),
  );
  const line = lines.join(", ");
  if (!line) return "URLSearchParams {}";
  const isLong = line.replace(/\x1b\[\d\d?m/g, "").length > (options.breakLength ?? 128);
  return isLong ? `URLSearchParams {\n  ${lines.join(",\n  ")} }` : `URLSearchParams { ${line} }`;
}
/** Undefined leaves the call to the engine. */
function inspected(f, self, depth, options) {
  const C = [URL, URLSearchParams].find(C => f === C.prototype[CUSTOM]);
  if (!C || !$isObject(self) || !$isObject(options) || $prelude.isHost(self) || !$prelude.isNative(self)) return;
  if (self.constructor !== C || self === C.prototype) return;
  if (C === URLSearchParams) return textOfQuery(self, depth, options);
  if (!options.showHidden) return depth < 0 ? self : textOfURL(self, options);
}

/** Bun.pathToFileURL. Undefined for a path that needs more than joining. */
function urlOfPath(path) {
  if (typeof path !== "string" || /[^\w /.@+$-]|\/\/| $/.test(path)) return;
  if (path[0] === "/") return new URL(`file://${path}`);
  if (/\w$/.test(path)) return urlOfPath(require("node:path").resolve(path));
}

module.exports = { inspected, urlOfPath };
