// What Bun's own "undici" needs of native code.

$provideLazily("Undici.cpp:createUndiciInternalBinding", () => {
  const [Response, Request, , ...others] = require("./nodefetch").classes();
  const [{ WebSocket }, { CloseEvent, ErrorEvent, MessageEvent }] = [require("./websocket"), require("./events")];
  return [
    Response,
    Request,
    ...others,
    URL,
    AbortSignal,
    URLSearchParams,
    WebSocket,
    CloseEvent,
    ErrorEvent,
    MessageEvent,
  ];
});
