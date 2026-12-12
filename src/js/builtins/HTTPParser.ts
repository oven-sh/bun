// The parser gets the reads of the socket that owns `handle`.
$overriddenName = "consume";
export function consume(this: any) {
  if (!$bindgen("node_http_parser.bind.ts", "isHTTPParser")(this)) throw $ERR_INVALID_THIS("HTTPParser");
  const cancel = $getByIdDirectPrivate(this, "cancel") as (() => void) | undefined;
  if (cancel) cancel();
  $putByIdDirectPrivate(this, "cancel", undefined);
  const socket = $argument<any>(0)?.[require("internal/async_hooks_tick").symbols.owner_symbol];
  if (typeof socket?.on !== "function") return;
  const listener = (chunk: Buffer) => {
    const result = this.execute(chunk);
    const onExecute = this[5 /* kOnExecute */];
    if (typeof onExecute === "function") onExecute.$call(this, result);
  };
  $putByIdDirectPrivate(this, "cancel", socket.removeListener.bind(socket, "data", listener));
  socket.on("data", listener);
}

$overriddenName = "unconsume";
export function unconsume(this: any) {
  if (!$bindgen("node_http_parser.bind.ts", "isHTTPParser")(this)) throw $ERR_INVALID_THIS("HTTPParser");
  const cancel = $getByIdDirectPrivate(this, "cancel") as (() => void) | undefined;
  if (cancel) cancel();
  $putByIdDirectPrivate(this, "cancel", undefined);
}
