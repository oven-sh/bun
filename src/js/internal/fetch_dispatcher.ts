// Hands the hops of a fetch() to an undici dispatcher, as undici 5 to 8 do. The other half is FetchDispatch.rs.

// Keep in sync with FetchDispatch.rs
const enum Command {
  Send,
  Resume,
  Leave,
}

type Abort = (reason: unknown) => void;
/** `undefined`: the body is the stream or the file. */
type Bytes = Uint8Array | null | undefined;

/** Options of fetch() that say what the dispatcher would do. `null`: what fetch() does by itself. `undefined`: none can. */
const routeOf = (dispatcher: any) => dispatcher.$fetchRoute && dispatcher.$fetchRoute();

function carry(
  native: $Bindgen.FetchDispatch,
  dispatcher: any,
  timeout: number | undefined,
  stream: any,
  isText: boolean,
  file: Blob | undefined,
) {
  let resumeHop: () => void;
  let leaveHop: Abort | undefined;
  const toRawHeaders = (headers: any) => ($isArray(headers) ? headers : native.toFields(headers));

  function send(method: string, origin: string, path: string, headers: object, bytes: Bytes, reset: boolean) {
    let abort: Abort | undefined;
    let resume: (() => void) | undefined;
    let hasHead = false;
    let isOver = false;
    let left: { reason: unknown } | undefined;

    function leave(reason: unknown) {
      if (isOver) return;
      isOver = true;
      left = { reason };
      abort?.(reason);
    }

    function fail(reason: any) {
      if (isOver) return;
      const message = reason && reason.$nativeFetchError ? undefined : hasHead ? "terminated" : "fetch failed";
      native.fail(message, reason, reason?.code);
      leave(reason);
    }

    let chunks: any;
    let unsent = bytes;
    const upload = {
      // For Bun's Agent.
      $wholeBody: bytes ?? file,
      [Symbol.asyncIterator]: () => upload,
      async next() {
        if (bytes) {
          const value = unsent;
          unsent = undefined;
          return { value, done: !value };
        }
        try {
          chunks ??= (file ? native.toStream(file) : stream)[Symbol.asyncIterator]();
          const { value, done } = await chunks.next();
          if (!done) return { value: native.toBytes(value), done: false };
        } catch (error) {
          fail(error);
        }
        return { value: undefined, done: true };
      },
      async return() {
        await chunks?.return?.();
        return { value: undefined, done: true };
      },
    };

    // A program can replace the callbacks of undici 5 to 7, also on a copy of the handler. Those of undici 7 and 8 go through them.
    const legacy = (receiver: any) => ($isCallable(receiver?.onData) ? receiver : handler);
    const handler = {
      onConnect(next?: Abort) {
        const previous = abort;
        if (left) next?.(left.reason);
        else abort = previous ? reason => (next?.(reason), previous(reason)) : next;
      },
      onHeaders(status: number, rawHeaders: any, onResume: () => void, statusText?: string) {
        if (isOver || (+status >= 100 && +status < 200)) return true;
        native.head(status, `${statusText ?? ""}`, toRawHeaders(rawHeaders));
        hasHead = true;
        resume = onResume;
        return true;
      },
      onData(chunk: any) {
        if (isOver) return true;
        const hasRoom = native.data(chunk);
        if (hasRoom === undefined) leave(undefined);
        return hasRoom !== false;
      },
      onComplete(_trailers?: any) {
        if (isOver) return;
        isOver = true;
        native.end();
      },
      onError(error: unknown) {
        abort = undefined;
        fail(error);
      },
      onUpgrade(_status: number, _rawHeaders: any, socket: any) {
        socket?.destroy();
        fail(new TypeError("fetch() did not ask for an upgrade"));
      },
      onRequestStart(controller: any) {
        legacy(this).onConnect((reason: unknown) => controller?.abort(reason));
      },
      onResponseStart(controller: any, status: number, parsed: any, statusText?: string) {
        const rawHeaders = toRawHeaders(parsed ?? controller?.rawHeaders);
        if (legacy(this).onHeaders(status, rawHeaders, () => controller?.resume(), statusText) === false) {
          controller?.pause();
        }
      },
      onResponseData(controller: any, chunk: any) {
        if (legacy(this).onData(chunk) === false) controller?.pause();
      },
      onResponseEnd(_controller: any, trailers: any) {
        legacy(this).onComplete(toRawHeaders(trailers));
      },
      onResponseError(_controller: any, error: unknown) {
        legacy(this).onError(error);
      },
      onRequestUpgrade(_controller: any, status: number, parsed: any, socket: any) {
        legacy(this).onUpgrade(status, toRawHeaders(parsed), socket);
      },
    };

    leaveHop = leave;
    resumeHop = () => isOver || resume?.();

    try {
      const body = bytes === null ? null : upload;
      const source = bytes === undefined ? (file ?? stream) : bytes;
      const opts: any = {
        path,
        origin,
        method,
        body: !dispatcher.isMockActive ? body : isText && bytes ? native.toText(bytes) : source,
        __mockAgentBodyForDispatch: body,
        __bunFetch: true,
        headers,
        maxRedirections: 0,
      };
      if (timeout !== undefined) opts.headersTimeout = opts.bodyTimeout = timeout;
      if (reset) opts.reset = true;
      dispatcher.dispatch(opts, handler);
    } catch (error) {
      fail(error);
    }
  }

  return function control(command: Command, a: any, b: any, c: any, d: any, e: any, f: any) {
    if (command === Command.Send) send(a, b, c, d, e, f);
    else if (command === Command.Resume) resumeHop();
    else leaveHop?.(a);
  };
}

/** What a global object that is not extensible did not take. */
const fallback: any = { __proto__: null };
const fallbackOf = (version: number) => (version === 1 ? fallback.first : fallback.second);

// Every compiled program whose fetch() may get a dispatcher has these, and what they use of the engine: `bun check --aot --explain=trim`.
export default { carry, fallback, fallbackOf, routeOf };
