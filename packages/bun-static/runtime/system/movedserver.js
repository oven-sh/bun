// A server of the engine that has taken over the port of a static one, since a reload has needed that.
// Each connection follows with its first event that finds no response pending. See passOnConnections in StaticLoop.cpp.

const { Response } = require("./bodies");
const { METHODS, contentOf } = require("./routes");

/** The same routes, with functions that "convert" has made of theirs. */
function convertedRoutes(routes, convert) {
  if (!$isObject(routes) || Array.isArray(routes)) return routes;
  const out = { __proto__: null };
  for (const path of Object.keys(routes)) {
    const value = routes[path];
    const isTable = typeof value === "object" && value && METHODS.some(method => Object.hasOwn(value, method));
    out[path] = isTable ? convertedRoutes(value, convert) : convert(value);
  }
  return out;
}
/** What a new WebSocket publishes also reaches those that the static server still has. */
function publishToBoth(listener, socket) {
  for (const name of ["publish", "publishText", "publishBinary"]) {
    const method = socket[name];
    function value(topic, message, compresses) {
      const size = Reflect.apply(method, this, arguments);
      return (topic && require("./peers").publish(listener, topic, [message, compresses === true])) || size;
    }
    Object.defineProperty(socket, name, { __proto__: null, value, writable: true, configurable: true });
  }
}
function convertedWebSocket(listener, given) {
  const open = given?.open;
  if (!$isObject(given) || (open != null && typeof open !== "function")) return given;
  return { __proto__: given, open: socket => (listener.isOpen && publishToBoth(listener, socket), open?.(socket)) };
}
/** With what its files had when the server started. */
function optionsOfCertificate({ options, context: { settings }, files }) {
  const out = { __proto__: null, ...options };
  const isBlob = x => $isObject(x) && $inheritsBlob(x);
  for (const [n, name] of require("./contexts").NAMES.entries()) {
    const list = [options[name]].flat();
    if (list.some(isBlob)) out[name] = list.map((x, at) => (isBlob(x) ? Buffer.from(settings[n][at], "latin1") : x));
  }
  return files ? require("./tlsFiles").withFirstFiles(out, settings, files) : out;
}
/** The handlers still get the server that the program has. */
function optionsForEngine(listener, given) {
  if (!$isObject(given)) return given;
  const { server } = listener;
  const convert = (f, rest = [server]) => (typeof f === "function" ? x => Reflect.apply(f, server, [x, ...rest]) : f);
  const options = $optionsIn(given);
  return {
    __proto__: given,
    fetch: convert(options.fetch),
    error: convert(options.error, []),
    routes: convertedRoutes(options.routes, convert),
    static: convertedRoutes(options.static, convert),
    webSocket: convertedWebSocket(listener, options.webSocket),
    websocket: convertedWebSocket(listener, options.websocket),
  };
}
/** Makes the client ask again, and by then the engine has the connection. The address is relative, since a proxy may have changed the rest. */
function askAgain({ url }) {
  const location = "./" + url.slice(url.split("?", 1)[0].lastIndexOf("/") + 1);
  return new Response(null, { status: 307, headers: { location } });
}
/** For requests that the static server reads before their connection can follow. It cannot send the contents of some routes. */
function withoutEngine(routes) {
  // Both servers have a copy of these bytes.
  let room = 2 ** 20;
  return convertedRoutes(routes, route => {
    if (typeof route !== "object" || !route) return route;
    const [add, , , body] = contentOf("/", route) ?? [];
    const size = add === $sys.serverBytesRoute ? body.length : 0;
    return add && size <= room ? ((room -= size), route) : askAgain;
  });
}

module.exports = { optionsForEngine, optionsOfCertificate, withoutEngine, askAgain };
