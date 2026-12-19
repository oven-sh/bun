declare module "bun" {
  /**
   * A status that represents the outcome of a sent message.
   *
   * - if **0**, the message was **dropped**.
   * - if **-1**, there is **backpressure** of messages.
   * - if **>0**, it represents the **number of bytes sent**.
   *
   * Sending an empty payload (`ws.send("")`, `ws.ping()`, `ws.pong()`) succeeds but also returns **0**.
   *
   * @example
   * ```js
   * const status = ws.send("Hello!");
   * if (status === 0) {
   *   console.log("Message was dropped");
   * } else if (status === -1) {
   *   console.log("Backpressure was applied");
   * } else {
   *   console.log(`Success! Sent ${status} bytes`);
   * }
   * ```
   */
  type ServerWebSocketSendStatus = number;

  /**
   * The connection state of a WebSocket.
   *
   * - `WebSocket.CONNECTING` is `0`, the connection is pending.
   * - `WebSocket.OPEN` is `1`, the connection is established and `send()` is possible.
   * - `WebSocket.CLOSING` is `2`, the connection is closing.
   * - `WebSocket.CLOSED` is `3`, the connection is closed or couldn't be opened.
   *
   * @link https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/readyState
   */
  type WebSocketReadyState = 0 | 1 | 2 | 3;

  /**
   * A fast WebSocket designed for servers.
   *
   * Features:
   * - **Message compression** - Messages can be compressed
   * - **Backpressure** - `send()` reports when the client is not ready to receive data.
   * - **Dropped messages** - `send()` reports when the client cannot receive data.
   * - **Topics** - Messages can be {@link ServerWebSocket.publish}ed to a specific topic and the client can {@link ServerWebSocket.subscribe} to topics
   *
   * This differs slightly from the browser {@link WebSocket}, which Bun supports for clients.
   *
   * Powered by [uWebSockets](https://github.com/uNetworking/uWebSockets).
   *
   * @example
   * ```ts
   * Bun.serve({
   *   websocket: {
   *     open(ws) {
   *       console.log("Connected", ws.remoteAddress);
   *     },
   *     message(ws, data) {
   *       console.log("Received", data);
   *       ws.send(data);
   *     },
   *     close(ws, code, reason) {
   *       console.log("Disconnected", code, reason);
   *     },
   *   }
   * });
   * ```
   */
  interface ServerWebSocket<T = undefined> {
    /**
     * Sends a message to the client.
     *
     * @param data The data to send.
     * @param compress Whether to compress the data. Defaults to `false`. Ignored if the client does not support compression
     * @example
     * ```ts
     * ws.send("Hello!");
     * ws.send("Compress this.", true);
     * ws.send(new Uint8Array([1, 2, 3, 4]));
     * ```
     */
    send(data: string | BufferSource | Blob, compress?: boolean): ServerWebSocketSendStatus;

    /**
     * Sends a text message to the client.
     *
     * @param data The data to send.
     * @param compress Whether to compress the data. Defaults to `false`. Ignored if the client does not support compression
     * @example
     * ```ts
     * ws.sendText("Hello!");
     * ws.sendText("Compress this.", true);
     * ```
     */
    sendText(data: string, compress?: boolean): ServerWebSocketSendStatus;

    /**
     * Sends a binary message to the client.
     *
     * @param data The data to send.
     * @param compress Whether to compress the data. Defaults to `false`. Ignored if the client does not support compression
     * @example
     * ```ts
     * ws.sendBinary(new TextEncoder().encode("Hello!"));
     * ws.sendBinary(new Uint8Array([1, 2, 3, 4]), true);
     * ```
     */
    sendBinary(data: BufferSource | Blob, compress?: boolean): ServerWebSocketSendStatus;

    /**
     * Closes the connection.
     *
     * Close codes:
     * - `1000` means "normal closure" **(default)**
     * - `1009` means a message was too big and was rejected
     * - `1011` means the server encountered an error
     * - `1012` means the server is restarting
     * - `1013` means the server is too busy or the client is rate-limited
     * - `3000` through `3999` are reserved for libraries and frameworks
     * - `4000` through `4999` are reserved for applications
     *
     * `0`, `1005` and `1006` send a Close frame with no code, so you can forward the code from a
     * `close` handler unchanged.
     *
     * To close the connection abruptly, use `terminate()`.
     *
     * @param code The close code to send
     * @param reason The close reason to send. Truncated to 123 bytes of UTF-8, at a character boundary.
     */
    close(code?: number, reason?: string): void;

    /**
     * Closes the connection abruptly, without sending a Close frame. Messages
     * already queued by `send()` and `publish()` are flushed first.
     *
     * To close the connection gracefully, use `close()`.
     */
    terminate(): void;

    /**
     * Sends a ping.
     *
     * @param data The data to send
     */
    ping(data?: string | BufferSource | Blob): ServerWebSocketSendStatus;

    /**
     * Sends a pong.
     *
     * @param data The data to send
     */
    pong(data?: string | BufferSource | Blob): ServerWebSocketSendStatus;

    /**
     * Sends a message to subscribers of the topic.
     *
     * @param topic The topic name.
     * @param data The data to send.
     * @param compress Whether to compress the data. Defaults to `false`. Ignored if the client does not support compression
     * @example
     * ```ts
     * ws.publish("chat", "Hello!");
     * ws.publish("chat", "Compress this.", true);
     * ws.publish("chat", new Uint8Array([1, 2, 3, 4]));
     * ```
     */
    publish(topic: string, data: string | BufferSource | Blob, compress?: boolean): ServerWebSocketSendStatus;

    /**
     * Sends a text message to subscribers of the topic.
     *
     * @param topic The topic name.
     * @param data The data to send.
     * @param compress Whether to compress the data. Defaults to `false`. Ignored if the client does not support compression
     * @example
     * ```ts
     * ws.publishText("chat", "Hello!");
     * ws.publishText("chat", "Compress this.", true);
     * ```
     */
    publishText(topic: string, data: string, compress?: boolean): ServerWebSocketSendStatus;

    /**
     * Sends a binary message to subscribers of the topic.
     *
     * @param topic The topic name.
     * @param data The data to send.
     * @param compress Whether to compress the data. Defaults to `false`. Ignored if the client does not support compression
     * @example
     * ```ts
     * ws.publishBinary("chat", new TextEncoder().encode("Hello!"));
     * ws.publishBinary("chat", new Uint8Array([1, 2, 3, 4]), true);
     * ```
     */
    publishBinary(topic: string, data: BufferSource | Blob, compress?: boolean): ServerWebSocketSendStatus;

    /**
     * Subscribes a client to the topic.
     *
     * @param topic The topic name.
     * @returns `true` if the client is now subscribed, `false` if the socket is closed.
     * @example
     * ```ts
     * ws.subscribe("chat");
     * ```
     */
    subscribe(topic: string): boolean;

    /**
     * Unsubscribes a client from the topic.
     *
     * @param topic The topic name.
     * @returns `true` if the client was subscribed and is now unsubscribed,
     * `false` if the socket is closed or the client was not subscribed to the topic.
     * @example
     * ```ts
     * ws.unsubscribe("chat");
     * ```
     */
    unsubscribe(topic: string): boolean;

    /**
     * Returns whether the client is subscribed to the topic.
     *
     * @param topic The topic name.
     * @example
     * ```ts
     * ws.subscribe("chat");
     * console.log(ws.isSubscribed("chat")); // true
     * ```
     */
    isSubscribed(topic: string): boolean;

    /**
     * Returns an array of all topics the client is currently subscribed to.
     *
     * @example
     * ```ts
     * ws.subscribe("chat");
     * ws.subscribe("notifications");
     * console.log(ws.subscriptions); // ["chat", "notifications"]
     * ```
     */
    readonly subscriptions: string[];

    /**
     * Batches `send()` and `publish()` operations, which makes it faster to send data.
     *
     * The `message`, `open`, and `drain` callbacks are automatically corked, so
     * you only need to call this if you are sending messages outside of those
     * callbacks or in async functions.
     *
     * @param callback The callback to run. It runs even if the socket is closed.
     * @returns The return value of `callback`.
     * @example
     * ```ts
     * ws.cork((ctx) => {
     *   ctx.send("These messages");
     *   ctx.sendText("are sent");
     *   ctx.sendBinary(new TextEncoder().encode("together!"));
     * });
     * ```
     */
    cork<R = unknown>(callback: (ws: ServerWebSocket<T>) => R): R;

    /**
     * The IP address of the client.
     *
     * @example
     * ```ts
     * console.log(socket.remoteAddress); // "127.0.0.1"
     * ```
     */
    readonly remoteAddress: string;

    /**
     * The ready state of the client.
     *
     * - if `1`, the client is connected.
     * - if `3`, the client is closed, or `close()` or `terminate()` was called.
     *
     * A `ServerWebSocket` is never `0` (connecting) or `2` (closing).
     *
     * @example
     * ```ts
     * console.log(socket.readyState); // 1
     * ```
     */
    readonly readyState: WebSocketReadyState;

    /**
     * Sets how binary data is returned in events.
     *
     * - if `nodebuffer`, binary data is returned as `Buffer` objects. **(default)**
     * - if `arraybuffer`, binary data is returned as `ArrayBuffer` objects.
     * - if `uint8array`, binary data is returned as `Uint8Array` objects.
     * - if `blob`, binary data is returned as `Blob` objects.
     *
     * This applies to binary messages and to the payloads of pings and pongs.
     *
     * @example
     * ```ts
     * Bun.serve({
     *   websocket: {
     *     open(ws) {
     *       ws.binaryType = "uint8array";
     *     },
     *     message(ws, message) {
     *       console.log(message instanceof Uint8Array); // true, for a binary message
     *     },
     *   },
     *   // ...
     * });
     * ```
     */
    binaryType?: "nodebuffer" | "arraybuffer" | "uint8array" | "blob";

    /**
     * Custom data you can assign to a client. It can be read and written at any time.
     *
     * @example
     * ```ts
     * import { serve } from "bun";
     *
     * serve({
     *   fetch(request, server) {
     *     const data = {
     *       accessToken: request.headers.get("Authorization"),
     *     };
     *     if (server.upgrade(request, { data })) {
     *       return;
     *     }
     *     return new Response();
     *   },
     *   websocket: {
     *     data: {} as {accessToken: string | null},
     *     message(ws) {
     *       console.log(ws.data.accessToken);
     *     }
     *   }
     * });
     * ```
     */
    data: T;

    /**
     * The number of bytes queued by `send()` or `publish()` that haven't been
     * written to the socket yet.
     */
    getBufferedAmount(): number;

    /**
     * Stops reading from the socket, so the client sees TCP backpressure. The
     * idle timeout is suspended until `resume()`. Sending still works.
     *
     * Messages already read from the socket are still delivered.
     *
     * @example
     * ```ts
     * message(ws, message) {
     *   if (!file.write(message)) {
     *     ws.pause();
     *     file.once("drain", () => ws.resume());
     *   }
     * }
     * ```
     */
    pause(): void;

    /**
     * Starts reading from the socket again after `pause()`.
     */
    resume(): void;

    /**
     * Whether the socket is paused. Always `false` on a closed socket.
     */
    readonly isPaused: boolean;
  }

  /**
   * Compression options for WebSocket messages.
   */
  type WebSocketCompressor =
    "disable" | "shared" | "dedicated" | "3KB" | "4KB" | "8KB" | "16KB" | "32KB" | "64KB" | "128KB" | "256KB";

  /**
   * Server-side {@link ServerWebSocket} event handlers for {@link Bun.serve}
   *
   * @example
   * ```ts
   * import { serve } from "bun";
   *
   * serve({
   *   port: 3000,
   *   websocket: {
   *     data: {} as { name: string | null },
   *     open: (ws) => {
   *       console.log("Client connected");
   *    },
   *     message: (ws, message) => {
   *       console.log(`${ws.data.name}: ${message}`);
   *    },
   *     close: (ws) => {
   *       console.log("Client disconnected");
   *    },
   *  },
   *
   *   fetch(req, server) {
   *     const url = new URL(req.url);
   *     if (url.pathname === "/chat") {
   *       const upgraded = server.upgrade(req, {
   *         data: {
   *           name: new URL(req.url).searchParams.get("name"),
   *        },
   *      });
   *       if (!upgraded) {
   *         return new Response("Upgrade failed", { status: 400 });
   *      }
   *      return;
   *    }
   *     return new Response("Hello World");
   *  },
   * });
   * ```
   */
  interface WebSocketHandler<T> {
    /**
     * Specify the type for the {@link ServerWebSocket.data} property on
     * connecting websocket clients. You can pass this value when you call
     * {@link Server.upgrade}.
     *
     * This pattern exists in Bun due to a [TypeScript limitation (#26242)](https://github.com/microsoft/TypeScript/issues/26242)
     *
     * @example
     * ```ts
     * Bun.serve({
     *   websocket: {
     *     data: {} as { name: string }, // ← Specify the type of `ws.data` like this
     *     message: (ws, message) => console.log(ws.data.name, 'says:', message);
     *   },
     *   // ...
     * });
     * ```
     */
    data?: T;

    /**
     * Called when the server receives a message.
     *
     * If the message is not a `string`, its type is based on the value of `binaryType`.
     * - if `nodebuffer`, then the message is a `Buffer`.
     * - if `arraybuffer`, then the message is an `ArrayBuffer`.
     * - if `uint8array`, then the message is a `Uint8Array`.
     * - if `blob`, then the message is a `Blob`.
     *
     * The declared type of `message` is the one of the default `binaryType`.
     *
     * @param ws The websocket that sent the message
     * @param message The message received
     */
    message?(ws: ServerWebSocket<T>, message: string | Buffer<ArrayBuffer>): void | Promise<void>;

    /**
     * Called when a connection is opened.
     *
     * @param ws The websocket that was opened
     */
    open?(ws: ServerWebSocket<T>): void | Promise<void>;

    /**
     * Called when a connection that was under backpressure (too many queued
     * messages) is ready to receive more data.
     *
     * @param ws The websocket that is ready for more data
     */
    drain?(ws: ServerWebSocket<T>): void | Promise<void>;

    /**
     * Called when a connection is closed.
     *
     * @param ws The websocket that was closed
     * @param code The close code
     * @param reason The close reason
     */
    close?(ws: ServerWebSocket<T>, code: number, reason: string): void | Promise<void>;

    /**
     * Called when a ping is received.
     *
     * Like a binary message, `data` has the type that `binaryType` selects.
     * The declared type is the one of the default `binaryType`.
     *
     * @param ws The websocket that received the ping
     * @param data The data sent with the ping
     */
    ping?(ws: ServerWebSocket<T>, data: Buffer): void | Promise<void>;

    /**
     * Called when a pong is received.
     *
     * Like a binary message, `data` has the type that `binaryType` selects.
     * The declared type is the one of the default `binaryType`.
     *
     * @param ws The websocket that received the pong
     * @param data The data sent with the pong
     */
    pong?(ws: ServerWebSocket<T>, data: Buffer): void | Promise<void>;

    /**
     * Called when one of the other handlers throws. Without it, the error is an
     * uncaught exception.
     *
     * Not called when an `async` handler rejects. That's an unhandled rejection.
     *
     * @param error The value that was thrown
     * @param ws The websocket whose handler threw
     */
    error?(error: Error, ws: ServerWebSocket<T>): void | Promise<void>;

    /**
     * Sets the maximum size of a received message, in bytes, after
     * decompression. Larger messages close the connection with code `1009`.
     *
     * An integer from `0` to `4294967295`. Larger values are clamped. `0` means
     * only empty messages are accepted.
     *
     * @default 1024 * 1024 * 16 // 16 MB
     */
    maxPayloadLength?: number;

    /**
     * Sets the maximum number of bytes that can be buffered on a single
     * connection. Past the limit, `send()` drops the message and returns `0`.
     *
     * An integer from `0` to `4294967295`. Larger values are clamped. `0` means
     * no limit.
     *
     * @default 1024 * 1024 * 16 // 16 MB
     */
    backpressureLimit?: number;

    /**
     * Whether to close the connection when `backpressureLimit` is reached.
     *
     * @default false
     */
    closeOnBackpressureLimit?: boolean;

    /**
     * Sets the number of seconds to wait before timing out a connection
     * due to no messages or pings.
     *
     * An integer from `0` to `960`. `0` disables the timeout and the automatic
     * pings from `sendPings`. `1` to `7` round up to `8`.
     *
     * @default 120
     */
    idleTimeout?: number;

    /**
     * Whether `ws.publish()` also sends the message to `ws` (itself), if it is subscribed.
     *
     * @default false
     */
    publishToSelf?: boolean;

    /**
     * Whether the server pings a client shortly before `idleTimeout` expires,
     * which keeps idle connections open as long as the client responds.
     *
     * The server always replies to client pings with a pong.
     *
     * @default true
     */
    sendPings?: boolean;

    /**
     * Enables the permessage-deflate extension, for clients that support it.
     *
     * `true` is the same as `{ compress: "shared", decompress: "shared" }`.
     *
     * @default false
     */
    perMessageDeflate?:
      | boolean
      | {
          /**
           * The compressor for messages the server sends.
           *
           * - `"shared"` or `true`: one compressor for all sockets, reset after each message.
           * - `"dedicated"` or a size: one compressor per socket that keeps context across
           *   messages. Compresses better, but uses that much memory per socket.
           *   `"dedicated"` is the same as `"256KB"`.
           * - `"disable"` or `false`: never compress, even if `send()` passes `true`.
           *
           * @default "shared" if `decompress` is enabled
           */
          compress?: WebSocketCompressor | boolean;
          /**
           * The decompressor for messages the server receives.
           *
           * - `"shared"` or `true`: one decompressor for all sockets. Clients are told to
           *   reset their compressor after each message.
           * - `"dedicated"` or a size: one decompressor per socket. The size is the window size,
           *   capped at 32 KB. `"dedicated"`, `"64KB"` and larger mean `"32KB"`. `"3KB"` means 2 KB.
           * - `"disable"` or `false`: no per-socket decompressor. permessage-deflate can't stop a
           *   client from compressing, so this falls back to `"shared"` if `compress` is enabled.
           *
           * @default "shared" if `compress` is enabled
           */
          decompress?: WebSocketCompressor | boolean;
        };
  }

  namespace Serve {
    type ExtractRouteParams<T> = string extends T
      ? Record<string, string>
      : T extends `${string}/:${infer Param}/${infer Rest}`
        ? { [K in Param]: string } & ExtractRouteParams<`/${Rest}`>
        : T extends `${string}/:${infer Param}`
          ? { [K in Param]: string }
          : {};

    /**
     * Development configuration for {@link Bun.serve}
     */
    type Development =
      | boolean
      | {
          /**
           * Enable Hot Module Replacement for routes (including React Fast Refresh, if React is in use)
           *
           * @default true
           */
          hmr?: boolean;

          /**
           * Enable console log streaming from browser to server
           * @default false
           */
          console?: boolean;

          /**
           * Enable automatic workspace folders for Chrome DevTools
           *
           * With this enabled, you can persistently edit files in the browser. Bun adds the following route to the server:
           * `/.well-known/appspecific/com.chrome.devtools.json`
           *
           * The response is a JSON object with the following shape:
           * ```json
           * {
           *   "workspace": {
           *     "root": "<cwd>",
           *     "uuid": "<uuid>"
           *   }
           * }
           * ```
           *
           * The `root` field is the current working directory of the server.
           * The `uuid` field is a hash of the file that started the server and a hash of the current working directory.
           *
           * For security, requests from a remote address other than localhost, 127.0.0.1, or ::1 are ignored.
           * @default true
           */
          chromeDevToolsAutomaticWorkspaceFolders?: boolean;

          /**
           * Extra `Host` header values the development server answers for.
           *
           * When HMR is on (the default in development), HTML routes, their
           * bundled assets under `/_bun/*` and the hot-reload WebSocket only
           * answer requests whose `Host` header is `localhost`, a
           * `*.localhost` name, an IP address, or the configured `hostname`.
           * Other requests get a `403`. This protects the bundled source code
           * from DNS rebinding attacks. With `hmr: false` there is no dev
           * server and no `Host` check.
           *
           * Add the hostnames you use to reach the server through an mDNS
           * name, a tunnel, or an `/etc/hosts` entry. An entry with a leading
           * `.` allows that domain and every subdomain of it. Entries are
           * hostnames without a port. Pass `true` to answer every `Host`,
           * which removes the DNS rebinding protection. The HMR WebSocket
           * still requires the `Origin` header to match the request's `Host`.
           *
           * The same option is `allowedHosts` under `[serve.static]` in
           * `bunfig.toml`, which also applies to `bun ./index.html`. A value
           * passed here takes precedence.
           *
           * @example
           * ```ts
           * Bun.serve({
           *   routes: { "/": homepage },
           *   development: {
           *     allowedHosts: ["mybox.local", ".ngrok-free.app"],
           *   },
           * });
           * ```
           */
          allowedHosts?: string[] | true | undefined;
        };

    type HTTPMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS";

    type Handler<Req extends Request, S, Res> = (request: Req, server: S) => MaybePromise<Res>;

    /**
     * Serve a directory tree at a URL prefix.
     *
     * The route path **must** end in `/*`. The part of the request URL after
     * the prefix is percent-decoded once and opened relative to `dir`.
     * Non-canonical paths (a segment that is exactly `.` or `..`, an empty
     * segment, `%2F`, or a `%XX` sequence encoding a character that may appear
     * literally in a path segment) are rejected with `404` so the served path
     * is always the path the router matched. A symlink never leads out of
     * `dir`: symlinks resolve as if `dir` were the root directory, so a `..`
     * stops at `dir` and an absolute target starts from it. Windows follows
     * symlinks wherever they lead. Dotfiles aren't filtered: any regular file
     * under `dir` is served, including `.env` or the contents of `.git/`, so
     * `dir` should only contain public files. Routing is case-sensitive but
     * filesystems on macOS and Windows are not by default: do not place
     * access-controlled content inside `dir` and rely on an overlapping route
     * to gate it.
     *
     * Responses carry `Content-Type` (from the file extension),
     * `Last-Modified`, a weak `ETag`, and support single-range `Range`
     * requests. A request that resolves to a directory without a trailing
     * `/` is redirected (`301`) to the trailing-slash URL; with the trailing
     * slash, `index.html` from that directory is served. Missing files
     * return `404`.
     *
     * @example
     * ```ts
     * Bun.serve({
     *   routes: {
     *     "/static/*": { dir: "./public" },
     *   },
     * });
     * ```
     */
    interface DirectoryRouteOptions {
      /** Path to the directory to serve. */
      dir: string;
      /**
       * Cache formatted `Last-Modified` strings per path so repeated requests
       * for an unchanged file skip the date formatter. Uses ~20 KB per route.
       * @default true
       */
      statCache?: boolean;
    }

    /**
     * `Bun.file(path)` is read from disk on each request. Any other `Blob`
     * (`new Blob()`, a file embedded in a compiled executable, a
     * {@link Bun.embeddedFiles} entry) is served from memory, like
     * `new Response(blob)`. An {@link S3File} is rejected.
     */
    type BaseRouteValue = Response | false | HTMLBundle | Blob | DirectoryRouteOptions;

    type Routes<WebSocketData, R extends string> = {
      [Path in R]:
        | BaseRouteValue
        | Handler<BunRequest<Path>, Server<WebSocketData>, Response>
        | Partial<
            Record<
              HTTPMethod,
              Handler<BunRequest<Path>, Server<WebSocketData>, Response> | Exclude<BaseRouteValue, false>
            >
          >;
    };

    type RoutesWithUpgrade<WebSocketData, R extends string> = {
      [Path in R]:
        | BaseRouteValue
        | Handler<BunRequest<Path>, Server<WebSocketData>, Response | undefined | void>
        | Partial<
            Record<
              HTTPMethod,
              | Handler<BunRequest<Path>, Server<WebSocketData>, Response | undefined | void>
              | Exclude<BaseRouteValue, false>
            >
          >;
    };

    type FetchOrRoutes<WebSocketData, R extends string> =
      | {
          /**
           * Handle HTTP requests
           *
           * Respond to {@link Request} objects with a {@link Response} object.
           */
          fetch?(this: Server<WebSocketData>, req: Request, server: Server<WebSocketData>): MaybePromise<Response>;

          routes: Routes<WebSocketData, R>;
        }
      | {
          /**
           * Handle HTTP requests
           *
           * Respond to {@link Request} objects with a {@link Response} object.
           */
          fetch(this: Server<WebSocketData>, req: Request, server: Server<WebSocketData>): MaybePromise<Response>;

          routes?: Routes<WebSocketData, R>;
        };

    type FetchOrRoutesWithWebSocket<WebSocketData, R extends string> = {
      /**
       * Enable websockets with {@link Bun.serve}
       *
       * Upgrade a {@link Request} to a {@link ServerWebSocket} with {@link Server.upgrade}
       *
       * Pass `data` in {@link Server.upgrade} to attach data to the {@link ServerWebSocket.data} property
       *
       * @example
       * ```ts
       * const server: Bun.Server<undefined> = Bun.serve({
       *  websocket: {
       *    open: (ws) => {
       *      console.log("Client connected");
       *    },
       *    message: (ws, message) => {
       *      console.log("Client sent message", message);
       *    },
       *    close: (ws) => {
       *      console.log("Client disconnected");
       *    },
       *  },
       *  fetch(req, server) {
       *    const url = new URL(req.url);
       *    if (url.pathname === "/chat") {
       *      const upgraded = server.upgrade(req);
       *      if (!upgraded) {
       *        return new Response("Upgrade failed", { status: 400 });
       *      }
       *    }
       *    return new Response("Hello World");
       *  },
       * });
       * ```
       */
      websocket: WebSocketHandler<WebSocketData>;
    } & (
      | {
          /**
           * Handle HTTP requests, or call {@link Server.upgrade} and return early
           *
           * Respond to {@link Request} objects with a {@link Response} object.
           */
          fetch?(
            this: Server<WebSocketData>,
            req: Request,
            server: Server<WebSocketData>,
          ): MaybePromise<Response | void | undefined>;

          routes: RoutesWithUpgrade<WebSocketData, R>;
        }
      | {
          /**
           * Handle HTTP requests, or call {@link Server.upgrade} and return early
           *
           * Respond to {@link Request} objects with a {@link Response} object.
           */
          fetch(
            this: Server<WebSocketData>,
            req: Request,
            server: Server<WebSocketData>,
          ): MaybePromise<Response | void | undefined>;

          routes?: RoutesWithUpgrade<WebSocketData, R>;
        }
    );

    interface BaseServeOptions<WebSocketData> {
      /**
       * Set options for using TLS with this server
       *
       * @example
       * ```ts
       * const server = Bun.serve({
       *   fetch: request => new Response("Welcome to Bun!"),
       *   tls: {
       *     cert: Bun.file("cert.pem"),
       *     key: Bun.file("key.pem"),
       *     ca: [Bun.file("ca1.pem"), Bun.file("ca2.pem")],
       *   },
       * });
       * ```
       */
      tls?: TLSOptions | TLSOptions[];

      /**
       * The maximum size of a request body, in bytes
       *
       * A request with a larger `Content-Length` gets a `413` before its
       * handler runs. A body without a declared length is counted as it
       * arrives. When it passes the limit, Bun aborts the request the way it
       * does when the client disconnects: `request.signal` aborts and reads of
       * the body reject. The client gets a `413`, or a connection reset if the
       * response has already started.
       *
       * @default 1024 * 1024 * 128 // 128MB
       */
      maxRequestBodySize?: number;

      /**
       * Sets the number of seconds to wait before timing out a connection
       * due to inactivity. `0` disables the timeout. The maximum is `255`.
       *
       * This is also how long an idle keep-alive connection stays open between requests.
       *
       * @default 10
       */
      idleTimeout?: number;

      /**
       * Whether to render contextual errors with Bun's error page, and hot reload HTML imports
       * @default false, or true under `bun --hot` and `bun --watch` unless `NODE_ENV` is `production`
       */
      development?: Development;

      /**
       * Called when an error is thrown during request handling
       *
       * Not called for a streamed response body that fails after the status
       * and headers are committed. See {@link onBodyError}.
       * @param error The error that was thrown
       * @returns A response to send to the client
       *
       * @example
       * ```ts
       * error: (error) => {
       *   return new Response("Internal Server Error", { status: 500 });
       * }
       * ```
       */
      error?: (this: Server<WebSocketData>, error: ErrorLike) => Response | Promise<Response> | void | Promise<void>;

      /**
       * Called when a streamed response body fails after Bun has committed
       * the status and headers, for example when a `ReadableStream` body
       * errors or the upstream of a proxied `fetch()` body closes early.
       *
       * The response can no longer change. Bun closes the connection (or
       * resets the HTTP/2 or HTTP/3 stream) without completing the body, and
       * {@link error} is not called.
       *
       * Without this handler, Bun prints the error to stderr. With it, Bun
       * prints nothing and the handler owns the report. The return value is
       * ignored. If the handler throws, or returns a promise that rejects, Bun
       * reports that error like an error that no `error` handler handled, and
       * then prints the body error. The server keeps running.
       *
       * Not called when the client aborts the request, when the body fails
       * with `undefined` or `null`, or for a `Bun.file()` body.
       * @param error The error that the body failed with
       *
       * @example
       * ```ts
       * onBodyError(error) {
       *   logger.error({ err: error }, "response body failed");
       * }
       * ```
       */
      onBodyError?: ((this: Server<WebSocketData>, error: ErrorLike) => void) | undefined;

      /**
       * Uniquely identify a server instance with an ID
       *
       * ---
       *
       * **When bun is started with the `--hot` flag**:
       *
       * Bun uses this string to hot reload the server without interrupting
       * pending requests or websockets. If not provided, a value is generated.
       * To disable hot reloading, set this value to `null`.
       *
       * **When bun is not started with the `--hot` flag**:
       *
       * This string has no effect.
       */
      id?: string | null;
    }

    interface HostnamePortServeOptions<WebSocketData> extends BaseServeOptions<WebSocketData> {
      /**
       * The hostname the server listens on
       *
       * @default
       * ```js
       * "0.0.0.0" // listen on all interfaces
       * ```
       * @example
       *  ```js
       * "127.0.0.1" // Only listen locally
       * ```
       * @example
       * ```js
       * "remix.run" // Only listen on remix.run
       * ````
       *
       * The hostname should not include a {@link port}
       */
      hostname?: "0.0.0.0" | "127.0.0.1" | "localhost" | (string & {});

      /**
       * The port the server listens on
       * @default process.env.PORT || "3000"
       */
      port?: string | number;

      /**
       * Whether the `SO_REUSEPORT` flag should be set.
       *
       * This allows multiple processes to bind to the same port, which is useful for load balancing.
       *
       * @default false
       */
      reusePort?: boolean;

      /**
       * Whether the `IPV6_V6ONLY` flag should be set.
       * @default false
       */
      ipv6Only?: boolean;

      /**
       * Also listen for HTTP/3 (QUIC) on the same port. Requires {@link tls}.
       * @default false
       * @experimental
       */
      http3?: boolean;

      /**
       * Also serve HTTP/2 on the same port. With {@link tls}, clients that
       * offer "h2" via ALPN get HTTP/2 and everyone else gets HTTP/1.1;
       * without it, connections that open with the HTTP/2 preface
       * ("prior knowledge") get HTTP/2.
       * @default false
       * @experimental
       */
      http2?: boolean;

      /**
       * Serve HTTP/1.1. Set to `false` together with `http2: true` and/or
       * `http3: true` to refuse HTTP/1.x clients.
       * @default true
       * @experimental
       */
      http1?: boolean;
    }

    interface UnixServeOptions<WebSocketData> extends BaseServeOptions<WebSocketData> {
      /**
       * If set, the HTTP server listens on a unix socket instead of a port.
       * (Cannot be used with hostname+port)
       */
      unix?: string;
    }

    /**
     * Options for {@link serve}, with support for `routes` and a safer
     * requirement for `fetch`
     *
     * @example
     * ```ts
     * export default {
     *   fetch: req => Response.json(req.url),
     *
     *   websocket: {
     *     message(ws) {
     *       ws.data.name; // string
     *     },
     *   },
     * } satisfies Bun.Serve.Options<{ name: string }>;
     * ```
     */
    type Options<WebSocketData, R extends string = string> = Bun.__internal.XOR<
      HostnamePortServeOptions<WebSocketData>,
      UnixServeOptions<WebSocketData>
    > &
      Bun.__internal.XOR<FetchOrRoutes<WebSocketData, R>, FetchOrRoutesWithWebSocket<WebSocketData, R>>;
  }

  interface BunRequest<T extends string = string> extends Request {
    readonly params: {
      [Key in keyof Serve.ExtractRouteParams<T>]: Serve.ExtractRouteParams<T>[Key];
    } & {};
    readonly cookies: CookieMap;
    clone(): BunRequest<T>;
  }

  /**
   * HTTP & HTTPS Server
   *
   * To start the server, see {@link serve}
   *
   * For performance, Bun pre-allocates most of the data for 2048 concurrent requests.
   * That means starting a new server allocates about 500 KB of memory. Try to
   * avoid starting and stopping the server often (unless it's a new instance of bun).
   *
   * Powered by a fork of [uWebSockets](https://github.com/uNetworking/uWebSockets).
   */
  interface Server<WebSocketData> extends Disposable {
    /**
     * Stop listening to prevent new connections from being accepted.
     *
     * By default, it does not cancel in-flight requests or websockets. Idle
     * keep-alive connections are closed right away, and connections with a
     * request in flight close as soon as their response completes. That means
     * it may take some time before all network activity stops.
     *
     * The returned promise resolves once every connection is closed.
     *
     * @param closeActiveConnections Immediately terminate in-flight requests, close websockets with code `1001`, and stop accepting new connections.
     * @default false
     */
    stop(closeActiveConnections?: boolean): Promise<void>;

    /**
     * Close every connection that is not currently sending a request or
     * waiting for a response, without stopping the server.
     *
     * In-flight requests and open WebSockets are untouched, and the server
     * keeps accepting new connections.
     *
     * @returns The number of connections that were closed.
     */
    closeIdleConnections(): number;

    /**
     * Update the `fetch` and `error` handlers without restarting the server.
     *
     * @example
     *
     * ```js
     * // create the server
     * const server = Bun.serve({
     *  fetch(request) {
     *    return new Response("Hello World v1")
     *  }
     * });
     *
     * // Update the server to return a different response
     * server.reload({
     *   fetch(request) {
     *     return new Response("Hello World v2")
     *   }
     * });
     * ```
     *
     * Passing other options such as `port` or `hostname` has no effect.
     */
    reload<R extends string>(options: Serve.Options<WebSocketData, R>): Server<WebSocketData>;

    /**
     * Mock the fetch handler for a running server. The handler receives
     * `(request, server)`, as it does for a request from a socket.
     *
     * `init` applies to a string or a `URL`. It is ignored for a `Request`.
     *
     * This feature is not fully implemented: it doesn't normalize URLs
     * consistently in all cases and it doesn't always call the `error`
     * handler.
     */
    fetch(request: Request | string | URL, init?: RequestInit): Response | Promise<Response>;

    /**
     * Upgrade a {@link Request} to a {@link ServerWebSocket}
     *
     * @param request The {@link Request} to upgrade
     * @param options Pass headers or attach data to the {@link ServerWebSocket}
     *
     * @returns `true` if the upgrade was successful and `false` if it failed
     *
     * @example
     * ```ts
     * import { serve } from "bun";
     * const server: Bun.Server<{ user: string }> = serve({
     *   websocket: {
     *     open: (ws) => {
     *       console.log("Client connected");
     *     },
     *     message: (ws, message) => {
     *       console.log("Client sent message", message);
     *     },
     *     close: (ws) => {
     *       console.log("Client disconnected");
     *     },
     *   },
     *   fetch(req, server) {
     *     const url = new URL(req.url);
     *     if (url.pathname === "/chat") {
     *       const upgraded = server.upgrade(req, {
     *         data: {user: "John Doe"}
     *       });
     *       if (!upgraded) {
     *         return new Response("Upgrade failed", { status: 400 });
     *       }
     *     }
     *     return new Response("Hello World");
     *   },
     * });
     * ```
     *
     * What you pass to `data` is available on the {@link ServerWebSocket.data} property
     */
    upgrade(
      request: Request,
      ...options: [WebSocketData] extends [undefined]
        ? [
            options?: {
              /**
               * Send any additional headers while upgrading, like cookies
               */
              headers?: HeadersInit;

              /**
               * Data to store on the WebSocket instance
               *
               * ---
               *
               * **Surprised this line is erroring?**
               *
               * Tell TypeScript about the WebSocket data by using `Bun.Server<MyWebSocketData>`
               *
               * ```ts
               * const server: Bun.Server<MyWebSocketData> = Bun.serve({
               *      fetch: (req, server) => {
               *          const didUpgrade = server.upgrade(req, {
               *              data: { ... }, // Works now!
               *          });
               *      },
               * });
               * ```
               */
              data?: undefined;
            },
          ]
        : [
            options: {
              /**
               * Send any additional headers while upgrading, like cookies
               */
              headers?: HeadersInit;

              /**
               * Data to store on the WebSocket instance
               */
              data: WebSocketData;
            },
          ]
    ): boolean;

    /**
     * Send a message to all connected {@link ServerWebSocket} clients subscribed to a topic
     *
     * @param topic The topic to publish to
     * @param data The data to send
     * @param compress Whether to compress the data. Defaults to `true`, unlike {@link ServerWebSocket.send} and
     * {@link ServerWebSocket.publish}, which default to `false`. Ignored for subscribers that don't support compression.
     *
     * @returns 0 if the message was dropped for any subscriber (or there were no subscribers), -1 if backpressure was applied for any subscriber, or the number of bytes sent.
     *
     * @example
     *
     * ```js
     * server.publish("chat", "Hello World");
     * ```
     *
     * @example
     * ```js
     * server.publish("chat", new Uint8Array([1, 2, 3, 4]));
     * ```
     *
     * @example
     * ```js
     * // uncompressed for every subscriber
     * server.publish("chat", new ArrayBuffer(4), false);
     * ```
     *
     * @example
     * ```js
     * server.publish("chat", new DataView(new ArrayBuffer(4)));
     * ```
     */
    publish(
      topic: string,
      data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer | Blob,
      compress?: boolean,
    ): ServerWebSocketSendStatus;

    /**
     * A count of connections subscribed to a given topic
     *
     * This loops through each topic internally to get the count.
     *
     * @param topic The websocket topic to count subscribers for
     * @returns The number of subscribers
     */
    subscriberCount(topic: string): number;

    /**
     * Returns the client IP address and port of the given Request. If the request was closed or is a unix socket, returns null.
     *
     * @example
     * ```js
     * export default {
     *  async fetch(request, server) {
     *    return new Response(server.requestIP(request));
     *  }
     * }
     * ```
     */
    requestIP(request: Request): SocketAddress | null;

    /**
     * Reset the idle timeout of the given Request to the given number of seconds. `0` means no timeout.
     * The maximum is `255`, and larger values are clamped to it.
     *
     * @example
     * ```js
     * export default {
     *  async fetch(request, server) {
     *    server.timeout(request, 60);
     *    await Bun.sleep(30000);
     *    return new Response("30 seconds have passed");
     *  }
     * }
     * ```
     */
    timeout(request: Request, seconds: number): void;

    /**
     * Undo a call to {@link Server.unref}
     *
     * If the Server has already been stopped, this does nothing.
     *
     * If {@link Server.ref} is called multiple times, this does nothing.
     */
    ref(): void;

    /**
     * Don't keep the process alive if this server is the only thing left.
     * Active connections may continue to keep the process alive.
     *
     * By default, the server is ref'd.
     *
     * To prevent new connections from being accepted, use {@link Server.stop}
     */
    unref(): void;

    /**
     * The number of in-flight requests
     */
    readonly pendingRequests: number;

    /**
     * The number of in-flight {@link ServerWebSocket}s
     */
    readonly pendingWebSockets: number;

    readonly url: URL;

    /**
     * The port the server is listening on.
     *
     * This is `undefined` when the server is listening on a unix socket.
     *
     * @example
     * ```js
     * 3000
     * ```
     */
    readonly port: number | undefined;

    /**
     * The hostname the server is listening on. Does not include the port.
     *
     * This is `undefined` when the server is listening on a unix socket.
     *
     * @example
     * ```js
     * "localhost"
     * ```
     */
    readonly hostname: string | undefined;

    /**
     * The protocol the server is listening on.
     *
     * - "http" for normal servers
     * - "https" when TLS is enabled
     * - null for unix sockets or when unavailable
     */
    readonly protocol: "http" | "https" | null;

    /**
     * Whether the server is running in development mode.
     *
     * In development mode, `Bun.serve()` returns rendered error messages with
     * stack traces instead of a generic 500 error. Don't use development mode
     * in production: it risks leaking sensitive information.
     */
    readonly development: boolean;

    /**
     * An identifier of the server instance
     *
     * When bun is started with the `--hot` flag, this ID is used to hot reload the server without interrupting pending requests or websockets.
     *
     * When bun is not started with the `--hot` flag, this ID is unused.
     */
    readonly id: string;
  }

  /**
   * Bun.serve starts a high-performance HTTP server with built-in routing.
   * Routes can be static responses, handler functions, or per-method handler
   * objects, with type-safe path parameters.
   *
   * @param options Server configuration options
   *
   * @example
   * **Basic Usage**
   *
   * ```ts
   * Bun.serve({
   *   port: 3000,
   *   fetch(req) {
   *     return new Response("Hello World");
   *   }
   * });
   * ```
   *
   * @example
   * **Route-based Handlers**
   *
   * ```ts
   * Bun.serve({
   *   routes: {
   *     // Static responses
   *     "/": new Response("Home page"),
   *
   *     // Function handlers with type-safe parameters
   *     "/users/:id": (req) => {
   *       // req.params.id is typed as string
   *       return new Response(`User ${req.params.id}`);
   *     },
   *
   *     // Method-specific handlers
   *     "/api/posts": {
   *       GET: () => new Response("Get posts"),
   *       POST: async (req) => {
   *         const body = await req.json();
   *         return new Response("Created post");
   *       },
   *       DELETE: (req) => new Response("Deleted post")
   *     },
   *
   *     // Wildcard routes
   *     "/static/*": (req) => {
   *       // Handle any path under /static/
   *       return new Response("Static file");
   *     },
   *
   *     // Disable route (fall through to fetch handler)
   *     "/api/legacy": false
   *   },
   *
   *   // Fallback handler for unmatched routes
   *   fetch(req) {
   *     return new Response("Not Found", { status: 404 });
   *   }
   * });
   * ```
   *
   * @example
   * **Path Parameters**
   *
   * ```ts
   * import type { BunRequest } from "bun";
   *
   * Bun.serve({
   *   routes: {
   *     // Single parameter
   *     "/users/:id": (req: BunRequest<"/users/:id">) => {
   *       return new Response(`User ID: ${req.params.id}`);
   *     },
   *
   *     // Multiple parameters
   *     "/posts/:postId/comments/:commentId": (
   *       req: BunRequest<"/posts/:postId/comments/:commentId">
   *     ) => {
   *       return new Response(JSON.stringify(req.params));
   *       // Output: {"postId": "123", "commentId": "456"}
   *     }
   *   }
   * });
   * ```
   *
   * @example
   * **Route Precedence**
   *
   * ```ts
   * // Routes are matched in the following order:
   * // 1. Exact static routes ("/about")
   * // 2. Parameter routes ("/users/:id")
   * // 3. Wildcard routes ("/api/*")
   *
   * Bun.serve({
   *   routes: {
   *     "/api/users": () => new Response("Users list"),
   *     "/api/users/:id": (req) => new Response(`User ${req.params.id}`),
   *     "/api/*": () => new Response("API catchall"),
   *     "/*": () => new Response("Root catchall")
   *   }
   * });
   * ```
   *
   * @example
   * **Error Handling**
   *
   * ```ts
   * Bun.serve({
   *   routes: {
   *     "/error": () => {
   *       throw new Error("Something went wrong");
   *     }
   *   },
   *   error(error) {
   *     // Custom error handler
   *     console.error(error);
   *     return new Response(`Error: ${error.message}`, {
   *       status: 500
   *     });
   *   }
   * });
   * ```
   *
   * @example
   * **Server Lifecycle**
   *
   * ```ts
   * const server = Bun.serve({
   *   // Server config...
   * });
   *
   * // Update routes at runtime
   * server.reload({
   *   routes: {
   *     "/": () => new Response("Updated route")
   *   }
   * });
   *
   * // Stop the server
   * server.stop();
   * ```
   *
   * @example
   * **Development Mode**
   *
   * ```ts
   * Bun.serve({
   *   development: true, // Enable hot reloading
   *   routes: {
   *     // Routes will auto-reload on changes
   *   }
   * });
   * ```
   *
   * @example
   * **Type-Safe Request Handling**
   *
   * ```ts
   * import type { BunRequest } from "bun";
   *
   * type Post = {
   *   id: string;
   *   title: string;
   * };
   *
   * Bun.serve({
   *  routes: {
   *     "/api/posts/:id": async (
   *       req: BunRequest<"/api/posts/:id">
   *     ) => {
   *       if (req.method === "POST") {
   *         const body: Post = await req.json();
   *         return Response.json(body);
   *       }
   *       return new Response("Method not allowed", {
   *         status: 405
   *       });
   *     }
   *   }
   * });
   * ```
   */
  function serve<WebSocketData = undefined, R extends string = never>(
    options: Serve.Options<WebSocketData, R>,
  ): Server<WebSocketData>;
}
