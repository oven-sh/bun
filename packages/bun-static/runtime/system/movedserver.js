// A server of the engine that has taken over the port of a static one, since a reload has needed that.

const { Response } = require("./bodies");
const { METHODS } = require("./routes");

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
/** Makes the client ask again on a new connection. The address is relative, since a proxy may have changed the rest. */
function reconnect({ url }) {
  const location = "./" + url.slice(url.split("?", 1)[0].lastIndexOf("/") + 1);
  return new Response(null, { status: 307, headers: { location, connection: "close" } });
}
/** For requests that had begun to arrive at the static server. The contents of the other routes are the engine's. */
const onlyHandlers = routes =>
  convertedRoutes(routes, route => (typeof route === "object" && route ? reconnect : route));

module.exports = { optionsForEngine, onlyHandlers, reconnect };
