// Lays out objects of the web's classes, as console_print_runtime_object in src/runtime/jsc_hooks.rs and each "write_format".

const { BLUE, BOLD, CYAN, DIM, GREEN, RESET, YELLOW } = require("./printer");
const { NEEDS_ENGINE, dataOf, interfaceOf } = require("./printedMembers");

/** As bun_core::fmt::size. */
function sizeText(size) {
  if (size < 512) return size ? `${size} bytes` : "0 KB";
  const magnitude = Math.floor((size.toString(2).length - 1) / 9);
  const x = size / 1000 ** magnitude;
  // Rust rounds a tie to the even digit.
  const digits = (x % 0.5 === 0.125 ? x - 0.001 : x).toFixed(x % 1 <= 0.1 ? 1 : 2);
  return `${digits} ${" KMGTP"[magnitude]}B`;
}
function label(printer, key, color = RESET) {
  printer.newLine();
  (printer.style(color), printer.add(key), printer.styled(DIM, ":"), printer.add(" "));
}
function printHeaders(printer, headers, toJSON = Headers.prototype.toJSON) {
  (printer.style(RESET), printer.add("Headers ", 8));
  printer.withQuotedKeys(toJSON.call(headers));
}

function printSize(printer, name, size) {
  printer.styled(RESET, name);
  (printer.add(" ("), printer.styled(YELLOW, sizeText(size)), printer.add(")"));
}
function printBlob(printer, part) {
  const { range, name, isFile, lastModified, type } = part;
  if (range?.from || (range && (range.store.path === undefined || range.store.isEmbedded))) throw NEEDS_ENGINE;
  if (range) {
    (printer.styled(RESET, "FileRef"), printer.add(" ("));
    (printer.styled(GREEN, `"${range.store.path}"`), printer.add(")"), printer.style(RESET));
  } else printSize(printer, isFile ? "File" : "Blob", part.bytes.length);
  const hasName = isFile ? part.shownName !== undefined : name && !range && part.bytes.length;
  if (!hasName && !type && !lastModified) return;
  (printer.add(" {"), printer.indent++);
  if (hasName) (label(printer, "name", ""), printer.styled(GREEN, `"${part.shownName}"`));
  if (hasName && (type || lastModified)) printer.comma();
  if (type) (label(printer, "type", ""), printer.styled(GREEN, `"${part.mime.given}"`));
  if (type && lastModified) printer.comma();
  if (lastModified) (label(printer, "lastModified", ""), printer.styled(YELLOW, `${lastModified}`));
  (printer.indent--, printer.newLine(), printer.add("}"));
}

/** Begins a Request or a Response. One that has been received may know its size from a header. */
function beginMessage(printer, name, { body }, headers, isReceived) {
  const { TEXT, BYTES, BLOB, STREAM } = $optional("./bodies");
  if (!body.stream) body.lift();
  const { kind, content } = body;
  let size = 0;
  if (kind === TEXT || kind === BYTES) size = Buffer.byteLength(content);
  else if (kind === BLOB) size = content.bytes?.length;
  else if (kind === STREAM && isReceived) size = +headers.get("content-length");
  if (!Number.isSafeInteger(size) || size < 0) throw NEEDS_ENGINE;
  (printer.add(`${name} (${sizeText(size)}) {`), printer.indent++);
  return size;
}
function endMessage(printer, { kind, content, stream, isBroken }, size, needsComma) {
  const { TEXT, BYTES, BLOB } = $optional("./bodies");
  if (kind === TEXT || kind === BYTES || kind === BLOB || (stream && !isBroken)) {
    if (stream && $prelude.isHost(stream)) throw NEEDS_ENGINE;
    if (needsComma) printer.comma();
    printer.newLine();
    if (stream) printer.value(stream, "Object");
    else kind === BLOB ? printBlob(printer, content) : printSize(printer, "Blob", size);
  }
  (printer.indent--, printer.newLine(), printer.add("}"));
}
/** A subclass may have a getter of its own. */
const headersOf = (C, message) => Reflect.get(C.prototype, "headers", message);
function printResponse(printer, response) {
  const { Response, USED, stateOfResponse } = $optional("./bodies");
  const [state, headers] = [stateOfResponse(response), headersOf(Response, response)];
  const size = beginMessage(printer, "Response", state, headers, !!state.url);
  (label(printer, "ok"), printer.value(state.status >= 200 && state.status < 300), printer.comma());
  (label(printer, "url"), printer.add('"'), printer.colored(BOLD, state.url), printer.add('"'), printer.comma());
  (label(printer, "status"), printer.value(state.status), printer.comma());
  (label(printer, "statusText"), printer.style(RESET), printer.add('"'));
  (printer.styled(BOLD, state.statusText), printer.add('"'), printer.comma());
  (label(printer, "headers"), printHeaders(printer, headers), printer.comma());
  (label(printer, "redirected"), printer.value(state.redirected), printer.comma());
  (printer.resetWidth(), label(printer, "bodyUsed"), printer.value(state.body.kind === USED));
  (endMessage(printer, state.body, size, true), printer.resetWidth());
}
function printRequest(printer, request) {
  const { Request, stateOfRequest } = $optional("./bodies");
  const [state, headers] = [stateOfRequest(request), headersOf(Request, request)];
  const isOfRoute = state.Class !== Request;
  const size = beginMessage(printer, isOfRoute ? "BunRequest" : "Request", state, headers, !!state.arrival);
  (label(printer, "method"), printer.add(`"${state.method}"`), printer.comma());
  (label(printer, "url"), printer.add('"'), printer.styled(BOLD, state.url), printer.add('"'), printer.comma());
  if (isOfRoute) (label(printer, "params"), printer.value(request.params), printer.comma());
  (label(printer, "headers"), printHeaders(printer, headers));
  endMessage(printer, state.body, size, false);
}

function printEvent(printer, event) {
  const { type } = event;
  if (type !== "message" && type !== "error") return printer.record(event);
  const name = type === "error" ? "ErrorEvent" : "MessageEvent";
  if (printer.depth > printer.maxDepth) return printer.abridged(name);
  if (printer.isCompact) throw NEEDS_ENGINE;
  (printer.colored(CYAN, name), printer.add(" {"));
  const quotesStrings = printer.enter();
  (printer.newLine(), printer.style(RESET), printer.add("type: "));
  (printer.styled(GREEN, `"${type}"`), printer.styled(DIM, ","));
  const add = (key, value) => (label(printer, key, RESET + BLUE), printer.value(value), printer.comma());
  const { message } = event;
  if (typeof message === "string") add("message", message);
  const key = type === "error" ? "error" : "data";
  const value = event[key];
  if (value !== undefined || key === "data") add(key, value);
  (printer.leave(quotesStrings), printer.newLine(), printer.add("}"));
}

/** Returns whether it knows the class. */
function printInterface(printer, o) {
  if (dataOf(o, Symbol.toStringTag) === "Glob") return (printer.record(o), true);
  switch (!$prelude.crossed(o) && interfaceOf(o)) {
    case "Headers": {
      const { toJSON } = o;
      return typeof toJSON === "function" && (printHeaders(printer, o, toJSON), true);
    }
    case "FormData":
      return (printer.withQuotedKeys(o.toJSON()), true);
    case "URLSearchParams": {
      const json = Object.defineProperty({ ...o.toJSON() }, Symbol.toStringTag, {
        __proto__: null,
        value: "URLSearchParams",
      });
      return (printer.withQuotedKeys(json), true);
    }
    case "Blob":
      return (printBlob(printer, $optional("./blobs").partOf(o)), true);
    case "Response":
      return (printResponse(printer, o), true);
    case "Request":
      return (printRequest(printer, o), true);
    case "Event":
    case "CloseEvent":
    case "CustomEvent":
    case "ErrorEvent":
    case "MessageEvent":
      return (printEvent(printer, o), true);
    case "AbortController":
    case "AbortSignal":
    case "DOMException":
    case "EventTarget":
    case "MessageChannel":
    case "TextDecoder":
    case "TextEncoder":
    case "WebSocket":
      return (printer.record(o), true);
  }
  return !$prelude.crossed(o) && !!$isSecureContext?.(o) && (printer.record(o), true);
}

module.exports = { printInterface };
