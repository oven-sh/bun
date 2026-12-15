declare module "bun" {
  namespace __internal {
    type NodeCryptoWebcryptoCryptoKey = import("crypto").webcrypto.CryptoKey;
    type NodeCryptoWebcryptoCryptoKeyPair = import("crypto").webcrypto.CryptoKeyPair;

    type LibEmptyOrNodeCryptoWebcryptoSubtleCrypto = LibDomIsLoaded extends true
      ? {}
      : import("crypto").webcrypto.SubtleCrypto;

    type LibWorkerOrBunWorker = LibDomIsLoaded extends true ? {} : Bun.Worker;
    type LibEmptyOrBunWebSocket = LibDomIsLoaded extends true ? {} : Bun.WebSocket;

    type LibEmptyOrNodeStreamWebCompressionStream = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").CompressionStream;
    type LibEmptyOrNodeStreamWebDecompressionStream = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").DecompressionStream;

    type LibPerformanceOrNodePerfHooksPerformance = LibDomIsLoaded extends true
      ? {}
      : import("node:perf_hooks").Performance;
    type LibEmptyOrPerformanceEntry = LibDomIsLoaded extends true ? {} : import("node:perf_hooks").PerformanceEntry;
    type LibEmptyOrPerformanceMark = LibDomIsLoaded extends true ? {} : import("node:perf_hooks").PerformanceMark;
    type LibEmptyOrPerformanceMeasure = LibDomIsLoaded extends true ? {} : import("node:perf_hooks").PerformanceMeasure;
    type LibEmptyOrPerformanceObserver = LibDomIsLoaded extends true
      ? {}
      : import("node:perf_hooks").PerformanceObserver;
    type LibEmptyOrPerformanceObserverEntryList = LibDomIsLoaded extends true
      ? {}
      : import("node:perf_hooks").PerformanceObserverEntryList;
    type LibEmptyOrPerformanceResourceTiming = LibDomIsLoaded extends true
      ? {}
      : import("node:perf_hooks").PerformanceResourceTiming;

    type LibEmptyOrNodeUtilTextEncoder = LibDomIsLoaded extends true ? {} : import("node:util").TextEncoder;
    type LibEmptyOrNodeStreamWebTextEncoderStream = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").TextEncoderStream;

    type LibEmptyOrNodeUtilTextDecoder = LibDomIsLoaded extends true ? {} : import("node:util").TextDecoder;
    type LibEmptyOrNodeStreamWebTextDecoderStream = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").TextDecoderStream;

    type LibEmptyOrNodeReadableStream<T> = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").ReadableStream<T>;

    type LibEmptyOrNodeWritableStream<T> = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").WritableStream<T>;

    type LibEmptyOrNodeMessagePort = LibDomIsLoaded extends true ? {} : import("node:worker_threads").MessagePort;
    type LibEmptyOrBroadcastChannel = LibDomIsLoaded extends true ? {} : import("node:worker_threads").BroadcastChannel;
    type LibEmptyOrEventSource = LibDomIsLoaded extends true ? {} : import("undici-types").EventSource;

    type LibEmptyOrReadableByteStreamController = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").ReadableByteStreamController;

    type LibEmptyOrReadableStreamBYOBReader = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").ReadableStreamBYOBReader;

    type LibEmptyOrReadableStreamBYOBRequest = LibDomIsLoaded extends true
      ? {}
      : import("node:stream/web").ReadableStreamBYOBRequest;

    /**
     * The methods Bun adds to `ReadableStreamDefaultReader`. The global
     * interface and the one that `node:stream/web` exports (see overrides.d.ts)
     * both have them, so a reader has them whichever of the two `getReader()`
     * returns.
     */
    interface BunReadableStreamDefaultReaderMethods<R> {
      /**
       * Only available in Bun. If there are multiple chunks in the queue, returns all of them at once.
       * Returns a promise only if the data is not immediately available.
       */
      readMany(): Promise<Bun.ReadableStreamDefaultReadManyResult<R>> | Bun.ReadableStreamDefaultReadManyResult<R>;
    }

    /**
     * The Node.js-flavored members of the global `Event`. The global interface
     * picks them up only when lib.dom.d.ts is not loaded: lib.dom declares
     * `composedPath(): EventTarget[]`, which is incompatible with the tuple
     * type below, so when lib.dom is loaded its declarations win.
     */
    interface BunEvent {
      /** This is not used in Node.js and is provided purely for completeness. */
      readonly bubbles: boolean;
      /** Alias for event.stopPropagation(). This is not used in Node.js and is provided purely for completeness. */
      cancelBubble: boolean;
      /** True if the event was created with the cancelable option */
      readonly cancelable: boolean;
      /** This is not used in Node.js and is provided purely for completeness. */
      readonly composed: boolean;
      /** Returns an array containing the current EventTarget as the only entry or empty if the event is not being dispatched. This is not used in Node.js and is provided purely for completeness. */
      composedPath(): [EventTarget?];
      /** Alias for event.target. */
      readonly currentTarget: EventTarget | null;
      /** `true` if `cancelable` is `true` and `event.preventDefault()` has been called. */
      readonly defaultPrevented: boolean;
      /** This is not used in Node.js and is provided purely for completeness. */
      readonly eventPhase: number;
      /** The `AbortSignal` "abort" event is emitted with `isTrusted` set to `true`. The value is `false` in all other cases. */
      readonly isTrusted: boolean;
      /** Sets the `defaultPrevented` property to `true` if `cancelable` is `true`. */
      preventDefault(): void;
      /** This is not used in Node.js and is provided purely for completeness. */
      returnValue: boolean;
      /** Alias for event.target. */
      readonly srcElement: EventTarget | null;
      /** Stops the invocation of event listeners after the current one completes. */
      stopImmediatePropagation(): void;
      /** This is not used in Node.js and is provided purely for completeness. */
      stopPropagation(): void;
      /** The `EventTarget` dispatching the event */
      readonly target: EventTarget | null;
      /** The millisecond timestamp when the Event object was created. */
      readonly timeStamp: number;
      /** The type of event, for example "click", "hashchange", or "submit". */
      readonly type: string;
      readonly NONE: 0;
      readonly CAPTURING_PHASE: 1;
      readonly AT_TARGET: 2;
      readonly BUBBLING_PHASE: 3;
    }

    type LibEmptyOrBunEvent = LibDomIsLoaded extends true ? {} : BunEvent;

    /**
     * The Node.js-flavored members of the global `EventTarget`, used only when
     * lib.dom.d.ts is not loaded, same as {@link BunEvent}.
     */
    interface BunEventTarget {
      /**
       * Adds a new handler for the `type` event. Any given `listener` is added only once per `type` and per `capture` option value.
       *
       * If the `once` option is true, the `listener` is removed after the next time a `type` event is dispatched.
       *
       * The `capture` option is not used by Node.js in any functional way other than tracking registered event listeners per the `EventTarget` specification.
       * Specifically, the `capture` option is used as part of the key when registering a `listener`.
       * Any individual `listener` may be added once with `capture = false`, and once with `capture = true`.
       */
      addEventListener(
        type: string,
        listener: Bun.EventListener | Bun.EventListenerObject,
        options?: Bun.AddEventListenerOptions | boolean,
      ): void;
      /** Dispatches a synthetic event `event` to target and returns true if either event's cancelable attribute value is false or its preventDefault() method was not invoked, and false otherwise. */
      dispatchEvent(event: Event): boolean;
      /** Removes the event listener in target's event listener list with the same type, callback, and options. */
      removeEventListener(
        type: string,
        listener: Bun.EventListener | Bun.EventListenerObject,
        options?: Bun.EventListenerOptions | boolean,
      ): void;
    }

    type LibEmptyOrBunEventTarget = LibDomIsLoaded extends true ? {} : BunEventTarget;

    /**
     * Like a `BodyMixin`, but implemented by more types, such as
     * `Blob`, `ReadableStream`, and `Response`.
     *
     * It has no `blob()` method because it's the lowest common
     * denominator of these objects: a `Blob` in Bun does not have a
     * `.blob()` method.
     */
    interface BunConsumerConvenienceMethods {
      /**
       * Consume as text
       */
      text(): Promise<string>;

      /**
       * Consume as a Uint8Array, backed by an ArrayBuffer
       */
      bytes(): Promise<Uint8Array<ArrayBuffer>>;

      /**
       * Consume as JSON
       */
      json(): Promise<any>;
    }

    /**
     * The methods Bun adds to `ReadableStream`. Both the global `ReadableStream`
     * interface (whether lib.dom.d.ts declares it or not) and the one exported
     * by `node:stream/web` (see overrides.d.ts) extend this, so a stream has
     * them whichever of the two it is typed as.
     */
    interface BunReadableStreamConsumerMethods extends BunConsumerConvenienceMethods {
      /**
       * Consume as a Blob
       */
      blob(): Promise<Blob>;
    }

    /** `{}` when lib.dom.d.ts is loaded, so that the declaration of lib.dom is the only one. `Fallback` when it is not. */
    type LibOrFallback<Fallback> = LibDomIsLoaded extends true ? {} : Fallback;

    /**
     * `true` when the iteration members of lib.dom are loaded. Before TypeScript 6.0 they are in
     * lib.dom.iterable.d.ts (`"DOM.Iterable"`), and a project can load lib.dom.d.ts without it.
     *
     * `MediaKeyStatusMap` is an interface of lib.dom that gets `entries()` from that file. A
     * library of polyfills that gives `NodeList` its iteration members does not declare it.
     */
    type LibDomIterableIsLoaded = typeof globalThis extends { MediaKeyStatusMap: { prototype: { entries: any } } }
      ? true
      : false;

    /**
     * `{}` when lib.dom.d.ts and its iteration members are loaded. `Fallback` when lib.dom.d.ts is
     * not loaded, and when it is loaded without its iteration members.
     */
    type LibIterableOrFallback<Fallback> = LibDomIsLoaded extends true
      ? LibDomIterableIsLoaded extends true
        ? {}
        : Fallback
      : Fallback;

    interface FallbackFormData {
      /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/FormData/append) */
      append(name: string, value: string | Blob): void;
      append(name: string, value: string): void;
      append(name: string, blobValue: Blob, filename?: string): void;
      /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/FormData/delete) */
      delete(name: string): void;
      /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/FormData/get) */
      get(name: string): Bun.FormDataEntryValue | null;
      /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/FormData/getAll) */
      getAll(name: string): Bun.FormDataEntryValue[];
      /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/FormData/has) */
      has(name: string): boolean;
      /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/FormData/set) */
      set(name: string, value: string | Blob): void;
      set(name: string, value: string): void;
      set(name: string, blobValue: Blob, filename?: string): void;
      forEach(callbackfn: (value: Bun.FormDataEntryValue, key: string, parent: FormData) => void, thisArg?: any): void;
    }

    interface FallbackFormDataIterable {
      /** Returns a list of keys in the list. */
      keys(): IterableIterator<string>;
      /** Returns a list of values in the list. */
      values(): IterableIterator<Bun.FormDataEntryValue>;
      /** Returns an array of key, value pairs for every entry in the list. */
      entries(): IterableIterator<[string, Bun.FormDataEntryValue]>;
      [Symbol.iterator](): IterableIterator<[string, Bun.FormDataEntryValue]>;
    }
  }
}

interface ReadableStream<R = any>
  extends Bun.__internal.LibEmptyOrNodeReadableStream<R>, Bun.__internal.BunReadableStreamConsumerMethods {}
declare var ReadableStream: Bun.__internal.UseLibDomIfAvailable<
  "ReadableStream",
  {
    prototype: ReadableStream;
    new <R = any>(underlyingSource?: Bun.UnderlyingSource<R>, strategy?: QueuingStrategy<R>): ReadableStream<R>;
    new <R = any>(underlyingSource?: Bun.DirectUnderlyingSource<R>, strategy?: QueuingStrategy<R>): ReadableStream<R>;
    new <R extends Uint8Array = Uint8Array<ArrayBuffer>>(
      underlyingSource: import("node:stream/web").UnderlyingByteSource,
      strategy?: { highWaterMark?: number },
    ): ReadableStream<R>;
  }
>;

interface WritableStream<W = any> extends Bun.__internal.LibEmptyOrNodeWritableStream<W> {}
declare var WritableStream: Bun.__internal.UseLibDomIfAvailable<
  "WritableStream",
  {
    prototype: WritableStream;
    new <W = any>(underlyingSink?: Bun.UnderlyingSink<W>, strategy?: QueuingStrategy<W>): WritableStream<W>;
  }
>;

interface CompressionStream extends Bun.__internal.LibEmptyOrNodeStreamWebCompressionStream {}
declare var CompressionStream: Bun.__internal.UseLibDomIfAvailable<
  "CompressionStream",
  {
    prototype: CompressionStream;
    /**
     * @param strategy Bun extension. Its `highWaterMark` (bytes, default 64 KiB) bounds how much
     * output one input chunk produces per step: the largest piece a reader receives per `read()`,
     * and how far decoding runs ahead of a slow reader. A chunk larger than that may produce up to
     * its own size per step. Its `level` selects the compression level: 0-9 for the zlib formats,
     * 0-11 for brotli (quality), 1-22 for zstd. Omitted means the format's default
     * (zlib default, brotli 11, zstd 3).
     */
    new (format: Bun.CompressionFormat, strategy?: { highWaterMark?: number; level?: number }): CompressionStream;
  }
>;

interface DecompressionStream extends Bun.__internal.LibEmptyOrNodeStreamWebDecompressionStream {}
declare var DecompressionStream: Bun.__internal.UseLibDomIfAvailable<
  "DecompressionStream",
  {
    prototype: DecompressionStream;
    /**
     * @param strategy Bun extension. Its `highWaterMark` (bytes, default 64 KiB) bounds how much
     * output one input chunk produces per step: the largest piece a reader receives per `read()`,
     * and how far decoding runs ahead of a slow reader. A chunk larger than that may produce up to
     * its own size per step.
     */
    new (format: Bun.CompressionFormat, strategy?: { highWaterMark?: number }): DecompressionStream;
  }
>;

interface Worker extends Bun.__internal.LibWorkerOrBunWorker {}
declare var Worker: Bun.__internal.UseLibDomIfAvailable<
  "Worker",
  {
    prototype: Worker;
    new (scriptURL: string | URL, options?: Bun.WorkerOptions | undefined): Worker;
  }
>;

/**
 * A WebSocket client implementation.
 */
interface WebSocket extends Bun.__internal.LibEmptyOrBunWebSocket {}
/**
 * A WebSocket client implementation.
 */
declare var WebSocket: Bun.__internal.UseLibDomIfAvailable<
  "WebSocket",
  {
    prototype: WebSocket;

    /**
     * Creates a new WebSocket instance with the given URL and options.
     *
     * @param url The URL to connect to
     * @param options Connection options: protocols, headers, TLS, proxy, and compression
     *
     * @example
     * ```ts
     * const ws = new WebSocket("wss://dev.local", {
     *  protocols: ["proto1", "proto2"],
     *  headers: {
     *    "Cookie": "session=123456",
     *  },
     * });
     * ```
     */
    new (url: string | URL, options?: Bun.WebSocketOptions): WebSocket;

    /**
     * Creates a new WebSocket instance with the given URL and protocols.
     *
     * @param url The URL to connect to
     * @param protocols One or more subprotocols to request from the server
     *
     * @example
     * ```ts
     * const ws = new WebSocket("wss://dev.local");
     * const ws = new WebSocket("wss://dev.local", ["proto1", "proto2"]);
     * ```
     */
    new (url: string | URL, protocols?: string | string[]): WebSocket;

    /**
     * The connection is not yet open
     */
    readonly CONNECTING: 0;

    /**
     * The connection is open and ready to communicate
     */
    readonly OPEN: 1;

    /**
     * The connection is in the process of closing
     */
    readonly CLOSING: 2;

    /**
     * The connection is closed or couldn't be opened
     */
    readonly CLOSED: 3;
  }
>;

interface Crypto {
  readonly subtle: SubtleCrypto;

  /**
   * Fills `array` with cryptographically strong random values and returns it.
   *
   * Throws a `TypeError` if `array` is a view on a `SharedArrayBuffer` or on a resizable
   * `ArrayBuffer`. `randomFillSync()` of `node:crypto` fills a view on either.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/Crypto/getRandomValues)
   */
  getRandomValues<T extends ArrayBufferView | null>(array: T): T;

  /**
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/Crypto/randomUUID)
   */
  randomUUID(): `${string}-${string}-${string}-${string}-${string}`;

  timingSafeEqual: typeof import("node:crypto").timingSafeEqual;
}
declare var Crypto: {
  prototype: Crypto;
  new (): Crypto;
};
declare var crypto: Crypto;

/**
 * An implementation of the [WHATWG Encoding Standard](https://encoding.spec.whatwg.org/) `TextEncoder` API. All
 * instances of `TextEncoder` only support UTF-8 encoding.
 *
 * ```js
 * const encoder = new TextEncoder();
 * const uint8array = encoder.encode('this is some data');
 * ```
 */
interface TextEncoder extends Bun.__internal.LibEmptyOrNodeUtilTextEncoder {
  /**
   * UTF-8 encodes the `src` string to the `dest` Uint8Array and returns an object
   * containing the read Unicode code units and written UTF-8 bytes.
   *
   * ```js
   * const encoder = new TextEncoder();
   * const src = 'this is some data';
   * const dest = new Uint8Array(10);
   * const { read, written } = encoder.encodeInto(src, dest);
   * ```
   * @param src The text to encode.
   * @param dest The array that receives the encoded bytes.
   */
  encodeInto(src: string, dest: Bun.BufferSource): { read: number; written: number };
}
declare var TextEncoder: Bun.__internal.UseLibDomIfAvailable<
  "TextEncoder",
  {
    prototype: TextEncoder;
    new (encoding?: Bun.Encoding, options?: { fatal?: boolean; ignoreBOM?: boolean }): TextEncoder;
  }
>;

/**
 * An implementation of the [WHATWG Encoding Standard](https://encoding.spec.whatwg.org/) `TextDecoder` API.
 * Supports every encoding label the standard defines, except the labels of the
 * `replacement` encoding.
 *
 * ```js
 * const decoder = new TextDecoder();
 * const text = decoder.decode(new Uint8Array([104, 105])); // "hi"
 * ```
 */
interface TextDecoder extends Bun.__internal.LibEmptyOrNodeUtilTextDecoder {}
declare var TextDecoder: Bun.__internal.UseLibDomIfAvailable<
  "TextDecoder",
  {
    prototype: TextDecoder;
    new (encoding?: Bun.Encoding, options?: { fatal?: boolean; ignoreBOM?: boolean }): TextDecoder;
  }
>;

interface Event extends Bun.__internal.LibEmptyOrBunEvent {}
declare var Event: {
  prototype: Event;
  readonly NONE: 0;
  readonly CAPTURING_PHASE: 1;
  readonly AT_TARGET: 2;
  readonly BUBBLING_PHASE: 3;
  new (type: string, eventInitDict?: Bun.EventInit): Event;
};

interface EventTarget extends Bun.__internal.LibEmptyOrBunEventTarget {}
declare var EventTarget: {
  prototype: EventTarget;
  new (): EventTarget;
};

interface File extends Blob {
  readonly lastModified: number;
  readonly name: string;
}
declare var File: Bun.__internal.UseLibDomIfAvailable<
  "File",
  {
    prototype: File;
    /**
     * Create a new [File](https://developer.mozilla.org/en-US/docs/Web/API/File)
     *
     * @param parts An array of strings, numbers, BufferSource, or [Blob](https://developer.mozilla.org/en-US/docs/Web/API/Blob) objects
     * @param name The name of the file
     * @param options Properties for the file, such as `type` and `lastModified`
     */
    new (
      parts: Bun.BlobPart[],
      name: string,
      options?: BlobPropertyBag & { lastModified?: Date | number | undefined },
    ): File;
  }
>;

/**
 * A [ShadowRealm](https://github.com/tc39/proposal-shadowrealm/blob/main/explainer.md#introduction)
 * is a distinct global environment with its own global object containing its
 * own intrinsics and built-ins (standard objects that are not bound to global
 * variables, like the initial value of Object.prototype).
 *
 * @example
 *
 * ```js
 * const red = new ShadowRealm();
 *
 * // Realms can import modules that execute within their own environment.
 * // When the module resolves, it captures the binding value, or creates a new
 * // wrapped function that is connected to the callable binding.
 * const redAdd = await red.importValue('./inside-code.js', 'add');
 *
 * // redAdd is a wrapped function exotic object that chains its call to the
 * // respective imported binding.
 * let result = redAdd(2, 3);
 *
 * console.assert(result === 5); // yields true
 *
 * // The evaluate method runs code inside the ShadowRealm without loading a
 * // module, though it still requires CSP relaxing.
 * globalThis.someValue = 1;
 * red.evaluate('globalThis.someValue = 2'); // Affects only the ShadowRealm's global
 * console.assert(globalThis.someValue === 1);
 *
 * // The wrapped functions can also wrap other functions the other way around.
 * const setUniqueValue =
 * await red.importValue('./inside-code.js', 'setUniqueValue');
 *
 * // setUniqueValue = (cb) => (cb(globalThis.someValue) * 2);
 *
 * result = setUniqueValue((x) => x ** 3);
 *
 * console.assert(result === 16); // yields true
 * ```
 */
interface ShadowRealm {
  /**
   * Imports `bindingName` from the module at `specifier`, executed inside the
   * realm, and resolves with its value. Functions come back as wrapped
   * functions that chain their calls to the binding inside the realm.
   *
   * @example
   *
   * ```js
   * const red = new ShadowRealm();
   * const redAdd = await red.importValue('./inside-code.js', 'add');
   * console.assert(redAdd(2, 3) === 5);
   * ```
   */
  importValue(specifier: string, bindingName: string): Promise<any>;
  evaluate(sourceText: string): any;
}

declare var ShadowRealm: {
  prototype: ShadowRealm;
  new (): ShadowRealm;
};

declare function queueMicrotask(callback: (...args: any[]) => void): void;
/**
 * Log an error using the default exception handler
 * @param error Error or string
 */
declare function reportError(error: any): void;

interface Timer {
  ref(): Timer;
  unref(): Timer;
  hasRef(): boolean;
  refresh(): Timer;

  [Symbol.toPrimitive](): number;
}

/**
 * Cancel a repeating timer.
 * @param id the timer returned by {@link setInterval}, or its numeric id
 */
declare function clearInterval(id?: number | Timer): void;
/**
 * Cancel a delayed function call.
 * @param id the timer returned by {@link setTimeout}, or its numeric id
 */
declare function clearTimeout(id?: number | Timer): void;
/**
 * Cancel an immediate function call.
 * @param id the immediate returned by {@link setImmediate}, or its numeric id
 */
declare function clearImmediate(id?: number | Timer): void;
/**
 * Run a function immediately after the main event loop is vacant
 * @param handler function to call
 */
declare function setImmediate(handler: Bun.TimerHandler, ...arguments: any[]): Timer;
/**
 * Run a function every `interval` milliseconds
 * @param handler function to call
 * @param interval milliseconds to wait between calls
 */
declare function setInterval(handler: Bun.TimerHandler, interval?: number, ...arguments: any[]): Timer;
/**
 * Run a function after `timeout` milliseconds
 * @param handler function to call
 * @param timeout milliseconds to wait before the call
 */
declare function setTimeout(handler: Bun.TimerHandler, timeout?: number, ...arguments: any[]): Timer;

declare function addEventListener<K extends keyof EventMap>(
  type: K,
  listener: (this: object, ev: EventMap[K]) => any,
  options?: boolean | AddEventListenerOptions,
): void;
declare function addEventListener(
  type: string,
  listener: Bun.EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions,
): void;
declare function removeEventListener<K extends keyof EventMap>(
  type: K,
  listener: (this: object, ev: EventMap[K]) => any,
  options?: boolean | Bun.EventListenerOptions,
): void;
declare function removeEventListener(
  type: string,
  listener: Bun.EventListenerOrEventListenerObject,
  options?: boolean | Bun.EventListenerOptions,
): void;

/**
 * An event that provides information about an error in a script or in a file.
 */
interface ErrorEvent extends Event {
  readonly colno: number;
  readonly error: any;
  readonly filename: string;
  readonly lineno: number;
  readonly message: string;
}

declare var ErrorEvent: {
  prototype: ErrorEvent;
  new (type: string, eventInitDict?: Bun.ErrorEventInit): ErrorEvent;
};

/** A CloseEvent is sent to clients using WebSockets when the connection is closed. This is delivered to the listener indicated by the WebSocket object's onclose attribute. */
interface CloseEvent extends Event {
  /** Returns the WebSocket connection close code provided by the server. */
  readonly code: number;
  /** Returns the WebSocket connection close reason provided by the server. */
  readonly reason: string;
  /** Returns true if the connection closed cleanly; false otherwise. */
  readonly wasClean: boolean;
}

declare var CloseEvent: {
  prototype: CloseEvent;
  new (type: string, eventInitDict?: Bun.CloseEventInit): CloseEvent;
};

interface MessageEvent<T = any> extends Bun.MessageEvent<T> {}
declare var MessageEvent: Bun.__internal.UseLibDomIfAvailable<
  "MessageEvent",
  {
    prototype: MessageEvent;
    new <T>(type: string, eventInitDict?: Bun.MessageEventInit<T>): MessageEvent<any>;
  }
>;

interface CustomEvent<T = any> extends Event {
  /** Any custom data the event was created with. Typically used for synthetic events. */
  readonly detail: T;
  /** @deprecated */
  initCustomEvent(type: string, bubbles?: boolean, cancelable?: boolean, detail?: T): void;
}

declare var CustomEvent: {
  prototype: CustomEvent;
  new <T>(type: string, eventInitDict?: Bun.CustomEventInit<T>): CustomEvent<T>;
};

interface EventListener {
  (evt: Event): void;
}

interface EventListenerObject {
  handleEvent(object: Event): void;
}

interface FetchEvent extends Event {
  readonly request: Request;
  readonly url: string;

  waitUntil(promise: Promise<any>): void;
  respondWith(response: Response | Promise<Response>): void;
}

interface EventMap {
  fetch: FetchEvent;
  message: MessageEvent;
  messageerror: MessageEvent;
  // exit: Event;
}

interface AddEventListenerOptions extends Bun.EventListenerOptions {
  once?: boolean;
  passive?: boolean;
  signal?: AbortSignal;
}

interface QueuingStrategy<T = any> {
  highWaterMark?: number;
  size?: QueuingStrategySize<T>;
}

interface QueuingStrategyInit {
  /**
   * The high water mark for the new queuing strategy.
   *
   * The value is not validated ahead of time. If it is negative, NaN, or not a
   * number, the stream constructor the strategy is passed to throws.
   */
  highWaterMark: number;
}

/** A built-in byte-length queuing strategy for use when constructing streams. */
interface ByteLengthQueuingStrategy extends QueuingStrategy<ArrayBufferView> {
  readonly highWaterMark: number;
  // changed from QueuingStrategySize<BufferSource>
  // to avoid conflict with lib.dom.d.ts
  readonly size: QueuingStrategySize<ArrayBufferView>;
}

declare var ByteLengthQueuingStrategy: {
  prototype: ByteLengthQueuingStrategy;
  new (init: QueuingStrategyInit): ByteLengthQueuingStrategy;
};

interface ReadableStreamDefaultController<R = any> {
  readonly desiredSize: number | null;
  close(): void;
  enqueue(chunk?: R): void;
  error(e?: any): void;
}

interface ReadableStreamDirectController {
  /**
   * Finish the stream. With no argument this flushes buffered bytes and ends,
   * like {@link end}. With an `error`, the stream fails: buffered bytes are
   * dropped and the consumer rejects with `error`.
   */
  close(error?: Error): void;
  /**
   * Write a chunk directly to the destination.
   *
   * Returns the number of bytes written, or a **pending `Promise<number>`**
   * when the destination's internal buffer is full (backpressure). The chunk
   * *was* accepted either way; `await`ing the result is enough:
   *
   * ```ts
   * await controller.write(chunk);
   * ```
   *
   * The promise resolves once the destination has drained.
   * `await controller.flush(true)` is equivalent.
   *
   * Returns `0` once the destination has gone away (for example, the HTTP
   * client disconnected).
   */
  write(data: Bun.BufferSource | ArrayBuffer | string): number | Promise<number>;
  end(): number | Promise<number>;
  /**
   * Flush any locally buffered data to the destination.
   *
   * @param wait When `true`, the returned promise resolves only once the
   * destination has drained its own internal buffer (i.e. backpressure has
   * cleared). Use this after {@link write} returns a `Promise`.
   */
  flush(wait?: boolean): number | Promise<number>;
  start(): void;
}

declare var ReadableStreamDefaultController: {
  prototype: ReadableStreamDefaultController;
  new (): ReadableStreamDefaultController;
};

interface ReadableStreamDefaultReader<R = any>
  extends ReadableStreamGenericReader, Bun.__internal.BunReadableStreamDefaultReaderMethods<R> {
  read(): Promise<Bun.ReadableStreamDefaultReadResult<R>>;
  releaseLock(): void;
}

declare var ReadableStreamDefaultReader: {
  prototype: ReadableStreamDefaultReader;
  new <R = any>(stream: ReadableStream<R>): ReadableStreamDefaultReader<R>;
};

interface ReadableStreamGenericReader {
  readonly closed: Promise<void>;
  cancel(reason?: any): Promise<void>;
}

interface ReadableStreamDefaultReadDoneResult {
  done: true;
  value: undefined;
}

interface ReadableStreamDefaultReadValueResult<T> {
  done: false;
  value: T;
}

/**
 * A `{ readable, writable }` pair, such as a transform stream.
 *
 * `pipeThrough()` pipes the source stream into the pair's writable side and
 * returns the readable side for further use. Piping locks the source stream
 * for the duration of the pipe, preventing any other consumer from acquiring
 * a reader.
 */
interface ReadableWritablePair<R = any, W = any> {
  readable: ReadableStream<R>;
  writable: WritableStream<W>;
}

interface WritableStreamDefaultController {
  /**
   * An `AbortSignal` that aborts when the stream is aborted. The underlying
   * sink can use it to stop a pending write or close.
   */
  readonly signal: AbortSignal;
  error(e?: any): void;
}

declare var WritableStreamDefaultController: {
  prototype: WritableStreamDefaultController;
  new (): WritableStreamDefaultController;
};

/** The object returned by `WritableStream.getWriter()`. Once created, it locks the writer to the `WritableStream`, ensuring that no other streams can write to the underlying sink. */
interface WritableStreamDefaultWriter<W = any> {
  readonly closed: Promise<void>;
  readonly desiredSize: number | null;
  readonly ready: Promise<void>;
  abort(reason?: any): Promise<void>;
  close(): Promise<void>;
  releaseLock(): void;
  write(chunk?: W): Promise<void>;
}

declare var WritableStreamDefaultWriter: {
  prototype: WritableStreamDefaultWriter;
  new <W = any>(stream: WritableStream<W>): WritableStreamDefaultWriter<W>;
};

interface TransformStream<I = any, O = any> {
  readonly readable: ReadableStream<O>;
  readonly writable: WritableStream<I>;
}

declare var TransformStream: {
  prototype: TransformStream;
  new <I = any, O = any>(
    transformer?: Transformer<I, O>,
    writableStrategy?: QueuingStrategy<I>,
    readableStrategy?: QueuingStrategy<O>,
  ): TransformStream<I, O>;
};

interface TransformStreamDefaultController<O = any> {
  readonly desiredSize: number | null;
  enqueue(chunk?: O): void;
  error(reason?: any): void;
  terminate(): void;
}

declare var TransformStreamDefaultController: {
  prototype: TransformStreamDefaultController;
  new (): TransformStreamDefaultController;
};

/**
 * Options that control how piping behaves under errors and closure.
 *
 * Piping a stream locks it for the duration of the pipe, preventing any other
 * consumer from acquiring a reader. Errors and closures of the source and
 * destination streams propagate as follows:
 *
 * An error in the source readable stream aborts the destination, unless
 * `preventAbort` is truthy. The returned promise rejects with the source's
 * error, or with any error that occurs while aborting the destination.
 *
 * An error in the destination cancels the source readable stream, unless
 * `preventCancel` is truthy. The returned promise rejects with the
 * destination's error, or with any error that occurs while canceling the source.
 *
 * When the source readable stream closes, the destination is closed, unless
 * `preventClose` is truthy. The returned promise fulfills once this process
 * completes, unless an error occurs while closing the destination, in which
 * case it rejects with that error.
 *
 * If the destination starts out closed or closing, the source readable stream
 * is canceled, unless `preventCancel` is true. The returned promise rejects
 * with an error indicating piping to a closed stream failed, or with any error
 * that occurs while canceling the source.
 *
 * `signal` can be set to an `AbortSignal` to abort an ongoing pipe operation
 * with the corresponding `AbortController`. In this case, the source readable
 * stream is canceled and the destination aborted, unless `preventCancel` or
 * `preventAbort` is set.
 */
interface StreamPipeOptions {
  preventAbort?: boolean;
  preventCancel?: boolean;
  preventClose?: boolean;
  signal?: AbortSignal;
}

/** A built-in chunk-counting queuing strategy for use when constructing streams. */
interface CountQueuingStrategy extends QueuingStrategy {
  readonly highWaterMark: number;
  readonly size: QueuingStrategySize;
}

declare var CountQueuingStrategy: {
  prototype: CountQueuingStrategy;
  new (init: QueuingStrategyInit): CountQueuingStrategy;
};

interface QueuingStrategySize<T = any> {
  (chunk?: T): number;
}

interface Transformer<I = any, O = any> {
  flush?: Bun.TransformerFlushCallback<O>;
  readableType?: undefined;
  start?: Bun.TransformerStartCallback<O>;
  transform?: Bun.TransformerTransformCallback<I, O>;
  writableType?: undefined;
}

interface Dict<T> {
  [key: string]: T | undefined;
}

interface ReadOnlyDict<T> {
  readonly [key: string]: T | undefined;
}

interface ErrnoException extends Error {
  errno?: number | undefined;
  code?: string | undefined;
  path?: string | undefined;
  syscall?: string | undefined;
}

/**
 * An abnormal event (called an exception) that occurs when calling a method or
 * accessing a property of a web API
 */
interface DOMException extends Error {
  readonly message: string;
  readonly name: string;
  /** @deprecated */
  readonly code: number;
  readonly INDEX_SIZE_ERR: 1;
  readonly DOMSTRING_SIZE_ERR: 2;
  readonly HIERARCHY_REQUEST_ERR: 3;
  readonly WRONG_DOCUMENT_ERR: 4;
  readonly INVALID_CHARACTER_ERR: 5;
  readonly NO_DATA_ALLOWED_ERR: 6;
  readonly NO_MODIFICATION_ALLOWED_ERR: 7;
  readonly NOT_FOUND_ERR: 8;
  readonly NOT_SUPPORTED_ERR: 9;
  readonly INUSE_ATTRIBUTE_ERR: 10;
  readonly INVALID_STATE_ERR: 11;
  readonly SYNTAX_ERR: 12;
  readonly INVALID_MODIFICATION_ERR: 13;
  readonly NAMESPACE_ERR: 14;
  readonly INVALID_ACCESS_ERR: 15;
  readonly VALIDATION_ERR: 16;
  readonly TYPE_MISMATCH_ERR: 17;
  readonly SECURITY_ERR: 18;
  readonly NETWORK_ERR: 19;
  readonly ABORT_ERR: 20;
  readonly URL_MISMATCH_ERR: 21;
  readonly QUOTA_EXCEEDED_ERR: 22;
  readonly TIMEOUT_ERR: 23;
  readonly INVALID_NODE_TYPE_ERR: 24;
  readonly DATA_CLONE_ERR: 25;
}
declare var DOMException: {
  prototype: DOMException;
  new (message?: string, name?: string): DOMException;
  readonly INDEX_SIZE_ERR: 1;
  readonly DOMSTRING_SIZE_ERR: 2;
  readonly HIERARCHY_REQUEST_ERR: 3;
  readonly WRONG_DOCUMENT_ERR: 4;
  readonly INVALID_CHARACTER_ERR: 5;
  readonly NO_DATA_ALLOWED_ERR: 6;
  readonly NO_MODIFICATION_ALLOWED_ERR: 7;
  readonly NOT_FOUND_ERR: 8;
  readonly NOT_SUPPORTED_ERR: 9;
  readonly INUSE_ATTRIBUTE_ERR: 10;
  readonly INVALID_STATE_ERR: 11;
  readonly SYNTAX_ERR: 12;
  readonly INVALID_MODIFICATION_ERR: 13;
  readonly NAMESPACE_ERR: 14;
  readonly INVALID_ACCESS_ERR: 15;
  readonly VALIDATION_ERR: 16;
  readonly TYPE_MISMATCH_ERR: 17;
  readonly SECURITY_ERR: 18;
  readonly NETWORK_ERR: 19;
  readonly ABORT_ERR: 20;
  readonly URL_MISMATCH_ERR: 21;
  readonly QUOTA_EXCEEDED_ERR: 22;
  readonly TIMEOUT_ERR: 23;
  readonly INVALID_NODE_TYPE_ERR: 24;
  readonly DATA_CLONE_ERR: 25;
};

declare function alert(message?: string): void;
declare function confirm(message?: string): boolean;
declare function prompt(message?: string, _default?: string): string | null;

interface SubtleCrypto extends Bun.__internal.LibEmptyOrNodeCryptoWebcryptoSubtleCrypto {}
declare var SubtleCrypto: {
  prototype: SubtleCrypto;
  new (): SubtleCrypto;
};

interface CryptoKey extends Bun.__internal.NodeCryptoWebcryptoCryptoKey {}
declare var CryptoKey: {
  prototype: CryptoKey;
  new (): CryptoKey;
};

interface CryptoKeyPair extends Bun.__internal.NodeCryptoWebcryptoCryptoKeyPair {}

interface Position {
  lineText: string;
  file: string;
  namespace: string;
  line: number;
  column: number;
  length: number;
  offset: number;
}

declare class ResolveMessage {
  readonly name: "ResolveMessage";
  readonly position: Position | null;
  readonly code: string;
  readonly message: string;
  readonly referrer: string;
  readonly specifier: string;
  readonly importKind:
    | "entry_point"
    | "stmt"
    | "require"
    | "import"
    | "dynamic"
    | "require_resolve"
    | "at"
    | "at_conditional"
    | "url"
    | "internal";
  readonly level: "error" | "warning" | "info" | "debug" | "verbose";

  toString(): string;
}

/**
 * @deprecated Renamed to `ResolveMessage`
 */
declare var ResolveError: typeof ResolveMessage;

declare class BuildMessage {
  readonly name: "BuildMessage";
  readonly position: Position | null;
  readonly message: string;
  readonly level: "error" | "warning" | "info" | "debug" | "verbose";
}

/**
 * @deprecated Renamed to `BuildMessage`
 */
declare var BuildError: typeof BuildMessage;

interface ErrorOptions {
  /**
   * The cause of the error.
   */
  cause?: unknown;
}

interface Error {
  /**
   * The cause of the error.
   */
  cause?: unknown;
}

interface ErrorConstructor {
  new (message?: string, options?: ErrorOptions): Error;

  /**
   * Check if a value is an instance of Error
   *
   * @param value - The value to check
   * @returns True if the value is an instance of Error, false otherwise
   */
  isError(value: unknown): value is Error;

  /**
   * Create .stack property on a target object
   */
  captureStackTrace(targetObject: object, constructorOpt?: Function): void;

  /**
   * The maximum number of stack frames to capture.
   */
  stackTraceLimit: number;
}

interface ArrayBufferConstructor {
  new (byteLength: number, options: { maxByteLength?: number }): ArrayBuffer;
}

interface ArrayBuffer {
  /**
   * The length of the ArrayBuffer in bytes.
   */
  readonly byteLength: number;

  /**
   * Resize an ArrayBuffer in-place.
   */
  resize(byteLength: number): ArrayBuffer;

  /**
   * Returns a section of an ArrayBuffer.
   */
  slice(begin: number, end?: number): ArrayBuffer;
}

interface SharedArrayBuffer {
  /**
   * Grow the SharedArrayBuffer in-place.
   */
  grow(size: number): SharedArrayBuffer;
}

interface ArrayConstructor {
  /**
   * Create an array from an iterable or async iterable object.
   * Values from the iterable are awaited.
   *
   * ```ts
   * await Array.fromAsync([1]); // [1]
   * await Array.fromAsync([Promise.resolve(1)]); // [1]
   * await Array.fromAsync((async function*() { yield 1 })()); // [1]
   * ```
   *
   * @param arrayLike - The iterable or async iterable to convert to an array.
   * @returns A {@link Promise} that resolves with a new {@link Array} containing the awaited values
   */
  fromAsync<T>(arrayLike: AsyncIterable<T> | Iterable<T> | ArrayLike<T>): Promise<Awaited<T>[]>;

  /**
   * Create an array from an iterable or async iterable object.
   * Values from the iterable are awaited. Results of the map function are also awaited.
   *
   * ```ts
   * await Array.fromAsync([1]); // [1]
   * await Array.fromAsync([Promise.resolve(1)]); // [1]
   * await Array.fromAsync((async function*() { yield 1 })()); // [1]
   * await Array.fromAsync([1], (n) => n + 1); // [2]
   * await Array.fromAsync([1], (n) => Promise.resolve(n + 1)); // [2]
   * ```
   *
   * @param arrayLike - The iterable or async iterable to convert to an array.
   * @param mapFn - A mapper function that transforms each element of `arrayLike` after awaiting them.
   * @param thisArg - The `this` to which `mapFn` is bound.
   * @returns A {@link Promise} that resolves with a new {@link Array} containing the awaited values
   */
  fromAsync<T, U>(
    arrayLike: AsyncIterable<T> | Iterable<T> | ArrayLike<T>,
    mapFn?: (value: T, index: number) => U,
    thisArg?: any,
  ): Promise<Awaited<U>[]>;
}

interface ConsoleOptions {
  stdout: import("stream").Writable;
  stderr?: import("stream").Writable;
  ignoreErrors?: boolean;
  colorMode?: boolean | "auto";
  inspectOptions?: import("util").InspectOptions;
  groupIndentation?: number;
}

interface Console {
  /**
   * Asynchronously read lines from standard input (fd 0)
   *
   * ```ts
   * for await (const line of console) {
   *   console.log(line);
   * }
   * ```
   */
  [Symbol.asyncIterator](): AsyncIterableIterator<string>;

  /**
   * Write text or bytes to stdout
   *
   * Unlike {@link console.log}, this does no formatting and doesn't add a
   * newline or spaces between arguments. You can pass it strings or bytes or
   * any combination of the two.
   *
   * Not available in browsers.
   *
   * ```ts
   * console.write("hello world!", "\n"); // "hello world!\n"
   * ```
   *
   * When stdout cannot take the data right away (a pipe whose reader is slow),
   * the data is buffered and a Promise is returned instead of a number. Await it
   * to wait until the data has been written; it rejects if the write fails, for
   * example with `EPIPE` when the reader has closed the pipe.
   *
   * ```ts
   * await console.write(largeOutput);
   * ```
   *
   * @param data - The data to write
   * @returns The number of bytes written, or a Promise of it when stdout is backed up
   */
  write(...data: Array<string | ArrayBufferView | ArrayBuffer>): number | Promise<number>;

  /**
   * Clear the console
   */
  clear(): void;

  assert(condition?: boolean, ...data: any[]): void;

  /**
   * Increment a [count](https://www.youtube.com/watch?v=2AoxCkySv34&t=22s)
   * @param label Label for the counter
   */
  count(label?: string): void;
  countReset(label?: string): void;
  debug(...data: any[]): void;
  dir(item?: any, options?: any): void;
  dirxml(...data: any[]): void;
  /**
   * Log to stderr in your terminal
   *
   * Appears in red
   *
   * @param data something to display
   */
  error(...data: any[]): void;
  /**
   * Start a group. Logs `data` as the label of the group, if there is any,
   * then indents later `log`, `info`, `debug`, `warn`, `error`, `dir` and
   * `trace` output by two more spaces.
   */
  group(...data: any[]): void;
  /** An alias for {@link group}. */
  groupCollapsed(...data: any[]): void;
  /** End the most recent group that is still open, and remove its indent. */
  groupEnd(): void;
  info(...data: any[]): void;
  log(...data: any[]): void;
  /**
   * Try to construct a table with the columns of the properties of `tabularData` (or use `properties`) and rows of `tabularData` and log it. Falls back to
   * logging the argument if it can't be parsed as tabular.
   *
   * ```js
   * // These can't be parsed as tabular data
   * console.table(Symbol());
   * // Symbol()
   *
   * console.table(undefined);
   * // undefined
   *
   * console.table([{ a: 1, b: 'Y' }, { a: 'Z', b: 2 }]);
   * // ┌────┬─────┬─────┐
   * // │    │  a  │  b  │
   * // ├────┼─────┼─────┤
   * // │  0 │  1  │ 'Y' │
   * // │  1 │ 'Z' │  2  │
   * // └────┴─────┴─────┘
   *
   * console.table([{ a: 1, b: 'Y' }, { a: 'Z', b: 2 }], ['a']);
   * // ┌────┬─────┐
   * // │    │  a  │
   * // ├────┼─────┤
   * // │ 0  │  1  │
   * // │ 1  │ 'Z' │
   * // └────┴─────┘
   * ```
   * @param properties Alternate properties for constructing the table.
   */
  table(tabularData?: any, properties?: string[]): void;
  /**
   * Begin a timer to log with {@link console.timeEnd}
   *
   * @param label - The label to use for the timer
   *
   * ```ts
   *  console.time("how long????");
   * for (let i = 0; i < 999999; i++) {
   *    // do stuff
   *    let x = i * i;
   * }
   * console.timeEnd("how long????");
   * ```
   */
  time(label?: string): void;
  /**
   * End a timer to log with {@link console.time}
   *
   * @param label - The label to use for the timer
   *
   * ```ts
   *  console.time("how long????");
   * for (let i = 0; i < 999999; i++) {
   *  // do stuff
   *  let x = i * i;
   * }
   * console.timeEnd("how long????");
   * ```
   */
  timeEnd(label?: string): void;
  timeLog(label?: string, ...data: any[]): void;
  timeStamp(label?: string): void;
  trace(...data: any[]): void;
  warn(...data: any[]): void;

  /**
   * Creates a new Console with one or two writable stream instances. stdout is a writable stream to print log or info output. stderr is used for warning or error output. If stderr is not provided, stdout is used for stderr.
   */
  // Console: {
  //   new (options: ConsoleOptions): Console;
  //   new (
  //     stdout: import("stream").Writable,
  //     stderr?: import("stream").Writable,
  //     ignoreErrors?: boolean,
  //   ): Console;
  // };
}

declare var console: Console;

interface ImportMetaEnv {
  [key: string]: string | undefined;
}

declare module "bun" {
  /** Options for {@link ImportMeta.glob} */
  interface ImportMetaGlobOptions {
    /**
     * Import the modules with `import` statements instead of `() => import()`
     *
     * @default false
     */
    eager?: boolean;
    /**
     * Import this export, such as `"default"`, instead of the module namespace object
     */
    import?: string;
    /**
     * Query string to append to each import path
     */
    query?: string | Record<string, string | number | boolean>;
    /**
     * The directory that relative patterns and the result's keys are relative
     * to. It starts with `./` or `../` (from the importing file) or `/` (from the
     * project root).
     */
    base?: string;
    /**
     * Also match dotfiles and files in `node_modules`
     *
     * @default false
     */
    exhaustive?: boolean;
  }

  namespace __internal {
    // `ImportMeta` inherits `glob` so that another package's `ImportMeta.glob`, such as
    // the one in `vite/client`, overrides it no matter which of the two is loaded first.
    interface ImportMetaGlob {
      /**
       * Import every module that matches a glob pattern. Compatible with
       * [Vite's `import.meta.glob`](https://vite.dev/guide/features#glob-import).
       *
       * Bun's transpiler and bundler replace the call with an object literal, so
       * the arguments must be literals.
       *
       * @example
       * ```ts
       * const pages = import.meta.glob("./pages/*.tsx");
       * // {
       * //   "./pages/about.tsx": () => import("./pages/about.tsx"),
       * //   "./pages/home.tsx": () => import("./pages/home.tsx"),
       * // }
       * ```
       */
      glob<TModule = unknown>(
        pattern: string | string[],
        options?: Bun.ImportMetaGlobOptions & { eager?: false },
      ): Record<string, () => Promise<TModule>>;
      /**
       * @example
       * ```ts
       * const pages = import.meta.glob("./pages/*.tsx", { eager: true });
       * // import * as about from "./pages/about.tsx";
       * // import * as home from "./pages/home.tsx";
       * // { "./pages/about.tsx": about, "./pages/home.tsx": home }
       * ```
       */
      glob<TModule = unknown>(
        pattern: string | string[],
        options: Bun.ImportMetaGlobOptions & { eager: true },
      ): Record<string, TModule>;
    }
  }
}

interface ImportMeta extends Bun.__internal.ImportMetaGlob {
  /**
   * `file://` url string for the current module.
   *
   * @example
   * ```ts
   * console.log(import.meta.url);
   * "file:///Users/me/projects/my-app/src/my-app.ts"
   * ```
   */
  url: string;
  /**
   * Absolute path to the source file
   */
  readonly path: string;
  /**
   * Absolute path to the directory containing the source file, without a
   * trailing slash
   */
  readonly dir: string;
  /**
   * Filename of the source file
   */
  readonly file: string;
  /**
   * The environment variables of the process
   *
   * ```ts
   * import.meta.env === process.env
   * ```
   *
   * Under `bun test`, it's a view of `process.env` that also has Vite's `MODE`,
   * `DEV`, `PROD`, `SSR` and `BASE_URL`.
   */
  readonly env: Bun.Env & NodeJS.ProcessEnv & ImportMetaEnv;

  /**
   * Resolve a module ID the same as if you imported it
   *
   * The `parent` argument is optional, and defaults to the current module's path.
   *
   * @deprecated Use `require.resolve` or `Bun.resolveSync(moduleId, path.dirname(parent))` instead
   */
  resolveSync(moduleId: string, parent?: string): string;

  /**
   * Load a CommonJS module within an ES Module. Bun's transpiler rewrites all
   * calls to `require` with `import.meta.require` when transpiling ES Modules
   * for the runtime.
   *
   * Warning: **This API is not stable** and may change or be removed in the
   * future. Use at your own risk.
   */
  require: NodeJS.Require;

  /**
   * `true` if the current file started the process
   *
   * @example
   * ```ts
   * if (import.meta.main) {
   *  console.log("I started the process!");
   * }
   * ```
   *
   * @example
   * ```ts
   * console.log(
   *   import.meta.main === (import.meta.path === Bun.main)
   * )
   * ```
   */
  main: boolean;

  /** Alias of `import.meta.dir`. Exists for Node.js compatibility */
  dirname: string;

  /** Alias of `import.meta.path`. Exists for Node.js compatibility */
  filename: string;
}

/**
 * NodeJS-style `require` function
 *
 * @param moduleId - The module ID to resolve
 */
declare var require: NodeJS.Require;

/** Same as module.exports */
declare var exports: any;

interface NodeModule {
  exports: any;
}

declare var module: NodeModule;

/**
 * Creates a deep clone of an object.
 *
 * [MDN Reference](https://developer.mozilla.org/docs/Web/API/structuredClone)
 */
declare function structuredClone<T>(value: T, options?: Bun.StructuredSerializeOptions): T;

/**
 * Post a message to the parent thread.
 *
 * Only useful in a worker thread; calling this from the main thread does nothing.
 */
declare function postMessage(message: any, options?: Bun.StructuredSerializeOptions): void;
/**
 * Post a message to the parent thread.
 *
 * Only useful in a worker thread; calling this from the main thread does nothing.
 */
declare function postMessage(message: any, transfer?: Bun.Transferable[]): void;

interface EventSourceInit {
  withCredentials?: boolean;
}

interface PromiseConstructor {
  /**
   * Create a deferred promise with its `resolve` and `reject` functions exposed,
   * so code outside the promise can settle it.
   *
   * @example
   * ```ts
   * const { promise, resolve, reject } = Promise.withResolvers();
   *
   * setTimeout(() => {
   *  resolve("Hello world!");
   * }, 1000);
   *
   * await promise; // "Hello world!"
   * ```
   */
  withResolvers<T>(): {
    promise: Promise<T>;
    resolve: (value?: T | PromiseLike<T>) => void;
    reject: (reason?: any) => void;
  };

  /**
   * Run a function and return a promise of its result. If the function throws,
   * the returned promise rejects with the thrown error.
   *
   * @param fn - The function to run
   * @param args - The arguments to pass to the function. This is similar to `setTimeout` and avoids the extra closure.
   * @returns A promise that resolves with the function's result
   */
  try<T, A extends any[] = []>(fn: (...args: A) => T | PromiseLike<T>, ...args: A): Promise<T>;

  /**
   * Wait for every value of an object, like `Promise.all` does for the elements of a list.
   *
   * The returned promise fulfills with a new object without a prototype. It holds each
   * fulfilled value under the key of its promise, in the order of the keys. If a promise
   * rejects, the returned promise rejects with that reason.
   *
   * Only own enumerable properties are read. Their keys can be strings or symbols.
   *
   * @example
   * ```ts
   * const { user, posts } = await Promise.allKeyed({
   *   user: fetchUser(id),
   *   posts: fetchPosts(id),
   * });
   * ```
   *
   * @param promises - An object whose values are promises or plain values
   * @returns A promise of an object with the same keys and the fulfilled values
   */
  allKeyed<T extends object>(promises: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }>;

  /**
   * Wait until every value of an object has settled, like `Promise.allSettled` does for
   * the elements of a list.
   *
   * The returned promise fulfills with a new object without a prototype. Under the key of
   * each promise it holds `{ status: "fulfilled", value }` or `{ status: "rejected", reason }`.
   * A rejection of one of the promises does not reject the returned promise.
   *
   * Only own enumerable properties are read. Their keys can be strings or symbols.
   *
   * @example
   * ```ts
   * const results = await Promise.allSettledKeyed({
   *   user: fetchUser(id),
   *   posts: fetchPosts(id),
   * });
   * if (results.posts.status === "rejected") console.error(results.posts.reason);
   * ```
   *
   * @param promises - An object whose values are promises or plain values
   * @returns A promise of an object with the same keys and the outcome of each value
   */
  allSettledKeyed<T extends object>(
    promises: T,
  ): Promise<{ -readonly [K in keyof T]: PromiseSettledResult<Awaited<T[K]>> }>;
}

interface Navigator {
  readonly userAgent: string;
  readonly platform: "MacIntel" | "Win32" | "Linux x86_64" | "FreeBSD arm64" | "FreeBSD amd64";
  readonly hardwareConcurrency: number;
}

declare var navigator: Navigator;

interface BlobPropertyBag {
  /** Set a default "type". Not yet implemented. */
  type?: string;
  /** Not implemented in Bun yet. */
  // endings?: "transparent" | "native";
}

interface WorkerOptions extends Bun.WorkerOptions {}

interface Blob {
  /**
   * The size of this Blob in bytes
   */
  readonly size: number;

  /**
   * The MIME type of this Blob
   */
  readonly type: string;

  /**
   * Returns a new `Blob` with the bytes from `start` up to but not including
   * `end`. Negative indices count from the end.
   *
   * @param start byte offset to start at. Defaults to 0.
   * @param end byte offset to stop at. Defaults to `size`.
   * @param contentType the `type` of the new `Blob`.
   */
  slice(start?: number, end?: number, contentType?: string): Blob;

  /**
   * Read the data from the blob as a JSON object.
   *
   * This first decodes the data from UTF-8, then parses it as JSON.
   */
  json(): Promise<any>;

  /**
   * Wrap this blob in a {@link Bun.Image} pipeline. Equivalent to
   * `new Bun.Image(this, options)` — the constructor is synchronous (the
   * underlying read happens lazily when an Image terminal is awaited), so
   * this works on `Bun.file()`, `Bun.s3()`, fd-backed and in-memory blobs
   * alike:
   *
   * ```ts
   * await Bun.file("photo.jpg").image().resize(400).webp().write("thumb.webp");
   * ```
   */
  image(options?: Bun.Image.ConstructorOptions): Bun.Image;

  /**
   * Read the data from the blob as a {@link FormData} object.
   *
   * Bun parses the data as a `multipart/form-data` body or an
   * `application/x-www-form-urlencoded` body. It decodes names and text values
   * as UTF-8. A file part keeps its bytes.
   *
   * A byte order mark (U+FEFF) at the start of a name or a text value stays in
   * it. `text()` and `json()` remove one from the start of the data.
   *
   * The blob's `type` property determines the format of the body.
   *
   * This is a non-standard addition to the `Blob` API, to make it conform more
   * closely to the `BodyMixin` API.
   */
  formData(): Promise<FormData>;

  /**
   * Returns a promise that resolves to the contents of the blob as a string
   */
  text(): Promise<string>;

  /**
   * Returns a promise that resolves to the contents of the blob as an ArrayBuffer
   */
  arrayBuffer(): Promise<ArrayBuffer>;

  /**
   * Returns a promise that resolves to the contents of the blob as a Uint8Array (array of bytes). Equivalent to `new Uint8Array(await blob.arrayBuffer())`
   */
  bytes(): Promise<Uint8Array<ArrayBuffer>>;

  /**
   * Returns a readable stream of the blob's contents
   *
   * @param chunkSize the number of bytes to read at a time
   */
  stream(chunkSize?: number): ReadableStream<Uint8Array<ArrayBuffer>>;
}

declare var Blob: Bun.__internal.UseLibDomIfAvailable<
  "Blob",
  {
    prototype: Blob;
    new (blobParts?: Bun.BlobPart[], options?: BlobPropertyBag): Blob;
  }
>;

interface Uint8Array {
  /**
   * Convert the Uint8Array to a base64 encoded string
   */
  toBase64(options?: { alphabet?: "base64" | "base64url" | undefined; omitPadding?: boolean | undefined }): string;

  /**
   * Set the contents of the Uint8Array from a base64 encoded string
   * @param base64 The base64 encoded string to decode into the array
   * @param options Options for decoding the base64 string
   */
  setFromBase64(
    base64: string,
    options?: {
      alphabet?: "base64" | "base64url" | undefined;
      lastChunkHandling?: "loose" | "strict" | "stop-before-partial" | undefined;
    },
  ): {
    /**
     * The number of bytes read from the base64 string
     */
    read: number;
    /**
     * The number of bytes written to the Uint8Array.
     * Never greater than the `.byteLength` of this Uint8Array
     */
    written: number;
  };

  /**
   * Convert the Uint8Array to a hex encoded string
   */
  toHex(): string;

  /**
   * Set the contents of the Uint8Array from a hex encoded string
   * @param hex The hex encoded string to decode into the array. The string must have
   * an even number of characters, contain only hexadecimal characters, and contain no whitespace.
   */
  setFromHex(hex: string): {
    /**
     * The number of bytes read from the hex string
     */
    read: number;
    /**
     * The number of bytes written to the Uint8Array.
     * Never greater than the `.byteLength` of this Uint8Array
     */
    written: number;
  };
}

interface Uint8ArrayConstructor {
  /**
   * Create a new Uint8Array from a base64 encoded string
   * @param base64 The base64 encoded string to convert to a Uint8Array
   * @param options Options for decoding the base64 string
   * @returns A new Uint8Array containing the decoded data
   */
  fromBase64(
    base64: string,
    options?: {
      alphabet?: "base64" | "base64url" | undefined;
      lastChunkHandling?: "loose" | "strict" | "stop-before-partial" | undefined;
    },
  ): Uint8Array<ArrayBuffer>;

  /**
   * Create a new Uint8Array from a hex encoded string
   * @param hex The hex encoded string to convert to a Uint8Array
   * @returns A new Uint8Array containing the decoded data
   */
  fromHex(hex: string): Uint8Array<ArrayBuffer>;
}

interface BroadcastChannel extends Bun.__internal.LibEmptyOrBroadcastChannel {}
declare var BroadcastChannel: Bun.__internal.UseLibDomIfAvailable<
  "BroadcastChannel",
  typeof import("node:worker_threads").BroadcastChannel
>;

declare var URL: Bun.__internal.UseLibDomIfAvailable<
  "URL",
  {
    prototype: URL;
    new (url: string | URL, base?: string | URL): URL;
    /**
     * Check if a URL can be parsed.
     *
     * @param url - The URL to check.
     * @param base - The base URL to use.
     */
    canParse(url: string | URL, base?: string | URL): boolean;
    /**
     * Create a `blob:` URL for a {@link Blob}.
     *
     * @param object - The Blob to create a URL for.
     */
    createObjectURL(object: Blob): `blob:${string}`;
    /**
     * Revoke a `blob:` URL created with `URL.createObjectURL`.
     *
     * @param url - The URL to revoke.
     */
    revokeObjectURL(url: string): void;
    /**
     * Parse a string into a {@link URL}. Returns `null` if the string is not a
     * valid URL.
     *
     * @param url - The URL to parse.
     * @param base - The base URL to use.
     */
    parse(url: string | URL, base?: string | URL): URL | null;
  }
>;

/**
 * An **`AbortController`** cancels one or more Web requests: pass its `signal`
 * to a request, then call `abort()`.
 *
 * [MDN Reference](https://developer.mozilla.org/docs/Web/API/AbortController)
 */
interface AbortController {
  readonly signal: AbortSignal;
  abort(reason?: any): void;
}
declare var AbortController: Bun.__internal.UseLibDomIfAvailable<
  "AbortController",
  {
    prototype: AbortController;
    new (): AbortController;
  }
>;

interface AbortSignal extends EventTarget {
  readonly aborted: boolean;
  onabort: ((this: AbortSignal, ev: Event) => any) | null;
  readonly reason: any;
  throwIfAborted(): void;
}
declare var AbortSignal: Bun.__internal.UseLibDomIfAvailable<
  "AbortSignal",
  {
    prototype: AbortSignal;
    new (): AbortSignal;
    /**
     * Create an AbortSignal that aborts after a timeout
     * @param ms The timeout in milliseconds
     */
    timeout(ms: number): AbortSignal;
    /**
     * Create an immediately-aborted AbortSignal
     * @param reason The reason for the abort
     */
    abort(reason?: any): AbortSignal;
    /**
     * Create an AbortSignal that aborts as soon as any of the given signals aborts
     * @param signals The signals to combine
     */
    any(signals: AbortSignal[]): AbortSignal;
  }
>;

interface FormData
  extends
    Bun.__internal.LibOrFallback<Bun.__internal.FallbackFormData>,
    Bun.__internal.LibIterableOrFallback<Bun.__internal.FallbackFormDataIterable> {}
declare var FormData: Bun.__internal.UseLibDomIfAvailable<"FormData", { prototype: FormData; new (): FormData }>;

/**
 * Bun does not implement `EventSource` yet: https://github.com/oven-sh/bun/issues/8474
 *
 * The global does not exist at runtime: `typeof EventSource` is `"undefined"`
 * and reading the bare name throws a `ReferenceError`. Test for it with
 * `typeof EventSource` or `globalThis.EventSource`. The variable is declared
 * only because `@types/node` derives the type of its own `EventSource` global
 * from it.
 */
interface EventSource extends Bun.__internal.LibEmptyOrEventSource {}
declare var EventSource: Bun.__internal.UseLibDomIfAvailable<"EventSource", undefined>;

interface Performance extends Bun.__internal.LibPerformanceOrNodePerfHooksPerformance {}
declare var performance: Bun.__internal.UseLibDomIfAvailable<"performance", Performance>;
declare var Performance: Bun.__internal.UseLibDomIfAvailable<
  "Performance",
  { new (): Performance; prototype: Performance }
>;

interface PerformanceEntry extends Bun.__internal.LibEmptyOrPerformanceEntry {}
declare var PerformanceEntry: Bun.__internal.UseLibDomIfAvailable<
  "PerformanceEntry",
  { prototype: PerformanceEntry; new (): PerformanceEntry }
>;

interface PerformanceMark extends Bun.__internal.LibEmptyOrPerformanceMark {}
declare var PerformanceMark: Bun.__internal.UseLibDomIfAvailable<
  "PerformanceMark",
  { prototype: PerformanceMark; new (): PerformanceMark }
>;

interface PerformanceMeasure extends Bun.__internal.LibEmptyOrPerformanceMeasure {}
declare var PerformanceMeasure: Bun.__internal.UseLibDomIfAvailable<
  "PerformanceMeasure",
  { prototype: PerformanceMeasure; new (): PerformanceMeasure }
>;

interface PerformanceObserver extends Bun.__internal.LibEmptyOrPerformanceObserver {}
declare var PerformanceObserver: Bun.__internal.UseLibDomIfAvailable<
  "PerformanceObserver",
  {
    prototype: PerformanceObserver;
    new (callback: import("node:perf_hooks").PerformanceObserverCallback): PerformanceObserver;
    readonly supportedEntryTypes: readonly string[];
  }
>;

interface PerformanceObserverEntryList extends Bun.__internal.LibEmptyOrPerformanceObserverEntryList {}
declare var PerformanceObserverEntryList: Bun.__internal.UseLibDomIfAvailable<
  "PerformanceObserverEntryList",
  { prototype: PerformanceObserverEntryList; new (): PerformanceObserverEntryList }
>;

interface PerformanceResourceTiming extends Bun.__internal.LibEmptyOrPerformanceResourceTiming {}
declare var PerformanceResourceTiming: Bun.__internal.UseLibDomIfAvailable<
  "PerformanceResourceTiming",
  { prototype: PerformanceResourceTiming; new (): PerformanceResourceTiming }
>;

interface ReadableByteStreamController extends Bun.__internal.LibEmptyOrReadableByteStreamController {}
declare var ReadableByteStreamController: Bun.__internal.UseLibDomIfAvailable<
  "ReadableByteStreamController",
  { prototype: ReadableByteStreamController; new (): ReadableByteStreamController }
>;

interface ReadableStreamBYOBReader extends Bun.__internal.LibEmptyOrReadableStreamBYOBReader {}
declare var ReadableStreamBYOBReader: Bun.__internal.UseLibDomIfAvailable<
  "ReadableStreamBYOBReader",
  { prototype: ReadableStreamBYOBReader; new (): ReadableStreamBYOBReader }
>;

interface ReadableStreamBYOBRequest extends Bun.__internal.LibEmptyOrReadableStreamBYOBRequest {}
declare var ReadableStreamBYOBRequest: Bun.__internal.UseLibDomIfAvailable<
  "ReadableStreamBYOBRequest",
  { prototype: ReadableStreamBYOBRequest; new (): ReadableStreamBYOBRequest }
>;

interface TextDecoderStream extends Bun.__internal.LibEmptyOrNodeStreamWebTextDecoderStream {}
declare var TextDecoderStream: Bun.__internal.UseLibDomIfAvailable<
  "TextDecoderStream",
  {
    prototype: TextDecoderStream;
    new (encoding?: Bun.Encoding, options?: { fatal?: boolean; ignoreBOM?: boolean }): TextDecoderStream;
  }
>;

interface TextEncoderStream extends Bun.__internal.LibEmptyOrNodeStreamWebTextEncoderStream {}
declare var TextEncoderStream: Bun.__internal.UseLibDomIfAvailable<
  "TextEncoderStream",
  { prototype: TextEncoderStream; new (): TextEncoderStream }
>;

interface URLSearchParams {}
declare var URLSearchParams: Bun.__internal.UseLibDomIfAvailable<
  "URLSearchParams",
  {
    prototype: URLSearchParams;
    new (
      init?:
        | URLSearchParams
        | string
        | Record<string, string | readonly string[]>
        | Iterable<[string, string]>
        | ReadonlyArray<[string, string]>,
    ): URLSearchParams;
  }
>;

interface MessageChannel {
  /**
   * Returns the first MessagePort object.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/MessageChannel/port1)
   */
  readonly port1: MessagePort;
  /**
   * Returns the second MessagePort object.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/MessageChannel/port2)
   */
  readonly port2: MessagePort;
}
declare var MessageChannel: Bun.__internal.UseLibDomIfAvailable<
  "MessageChannel",
  { prototype: MessageChannel; new (): MessageChannel }
>;

interface MessagePort extends Bun.__internal.LibEmptyOrNodeMessagePort {}
declare var MessagePort: Bun.__internal.UseLibDomIfAvailable<
  "MessagePort",
  {
    prototype: MessagePort;
    new (): MessagePort;
  }
>;

//#region Fetch
interface RequestInit extends Bun.__internal.LibOrFallbackRequestInit {}
interface ResponseInit extends Bun.__internal.LibOrFallbackResponseInit {}

interface Headers extends Bun.__internal.BunHeadersOverride {}
declare var Headers: Bun.__internal.UseLibDomIfAvailable<
  "Headers",
  {
    prototype: Headers;
    new (init?: Bun.HeadersInit): Headers;
  }
>;

interface Request extends Bun.__internal.BunRequestOverride {}
declare var Request: Bun.__internal.UseLibDomIfAvailable<
  "Request",
  {
    prototype: Request;
    new (requestInfo: string, init?: RequestInit): Request;
    new (requestInfo: RequestInit & { url: string | URL }): Request;
    new (requestInfo: string | URL | Request, init?: RequestInit): Request;
  }
>;

interface Response extends Bun.__internal.BunResponseOverride {}
declare var Response: Bun.__internal.UseLibDomIfAvailable<
  "Response",
  {
    new (body?: Bun.BodyInit | null | undefined, init?: ResponseInit | undefined): Response;
    /**
     * Create a new {@link Response} with a JSON body.
     *
     * Syntactic sugar for:
     * ```js
     * new Response(JSON.stringify(body), {headers: { "Content-Type": "application/json" }})
     * ```
     *
     * @example
     * ```ts
     * const response = Response.json({hi: "there"});
     * console.assert(
     *   await response.text(),
     *   `{"hi":"there"}`
     * );
     * ```
     *
     * @param body Value to serialize with `JSON.stringify`
     * @param init Options for the response
     * @throws {TypeError} If `JSON.stringify(body)` returns `undefined`, as it does for `undefined`, a symbol or a function
     * @link https://github.com/whatwg/fetch/issues/1389
     */
    json(body?: any, init?: ResponseInit | number): Response;

    /**
     * Create a new {@link Response} that redirects to `url`.
     *
     * @param url The URL to redirect to
     * @param status The HTTP status code to use for the redirect
     */
    redirect(url: string | URL, status?: number): Response;

    /**
     * Create a new {@link Response} that redirects to `url`.
     *
     * @param url The URL to redirect to
     * @param init Options for the response
     */
    redirect(url: string | URL, init?: ResponseInit): Response;

    /**
     * Create a new {@link Response} that represents a network error.
     */
    error(): Response;
  }
>;

/**
 * Extends Bun.TLSOptions with extra properties that are only supported in `fetch(url, {tls: ...})`
 */
interface BunFetchRequestInitTLS extends Bun.TLSOptions {
  /**
   * Custom function to check the server identity. It runs after the
   * certificate chain verifies. With `rejectUnauthorized: false` it still
   * runs, but what it returns is ignored.
   *
   * A request that passes its own function opens a connection of its own and
   * closes it afterwards. To verify once per connection and reuse it, put the
   * function on a {@link Bun.FetchSession}.
   *
   * @param hostname - The hostname of the server
   * @param cert - The certificate of the server
   * @returns An error if the server is unauthorized, otherwise undefined. Any
   * other truthy value also fails the request, and a `Promise` is one: the
   * function cannot be `async`. Every falsy value approves the certificate, as
   * in Node, so `false` does not reject it. For that reason the type allows
   * only `undefined` and `Error`.
   */
  checkServerIdentity?: NonNullable<import("node:tls").ConnectionOptions["checkServerIdentity"]>;
}

/**
 * Extra options Bun supports in `fetch()`.
 *
 * These extensions are not part of `RequestInit` because they don't work
 * when passed to `new Request()`.
 */
interface BunFetchRequestInit extends RequestInit {
  /**
   * Override the default TLS options
   */
  tls?: BunFetchRequestInitTLS;

  /**
   * Log the raw HTTP request and response to stdout, as a debugging aid.
   * This API may be removed in a future version of Bun without notice.
   * Not part of the Fetch API specification.
   */
  verbose?: boolean;

  /**
   * The proxy to send the request through, overriding the `http_proxy`,
   * `HTTPS_PROXY` and `ALL_PROXY` environment variables. Accepts a URL string,
   * a URL instance, or an object with `url` and optional `headers` and
   * `respectNoProxy`.
   *
   * `false` connects directly, ignoring the proxy environment variables.
   *
   * Hosts listed in `NO_PROXY` bypass the proxy unless `respectNoProxy` is
   * `false`.
   *
   * If a `Proxy-Authorization` header is provided in `proxy.headers`, it takes
   * precedence over credentials parsed from the proxy URL.
   *
   * Not part of the Fetch API specification.
   *
   * @example
   * ```js
   * // String format
   * const response = await fetch("http://example.com", {
   *  proxy: "https://username:password@127.0.0.1:8080"
   * });
   *
   * // Object format with custom headers sent to the proxy
   * const response = await fetch("http://example.com", {
   *  proxy: {
   *    url: "https://127.0.0.1:8080",
   *    headers: {
   *      "Proxy-Authorization": "Bearer token",
   *      "X-Custom-Proxy-Header": "value"
   *    }
   *  }
   * });
   *
   * // Never use a proxy for this request
   * const direct = await fetch("http://example.com", { proxy: false });
   * ```
   */
  proxy?: Bun.FetchProxyOption | undefined;

  /**
   * Take connection settings, and the keep-alive pool, from a
   * {@link Bun.FetchSession}. Options given on the request take precedence over
   * the session's; a request's `tls` replaces the session's `tls` as a whole.
   *
   * Not part of the Fetch API specification.
   */
  session?: Bun.FetchSession | undefined;

  /**
   * Override the default S3 options
   *
   * @example
   * ```js
   * const response = await fetch("s3://bucket/key", {
   *   s3: {
   *     accessKeyId: "AKIAIOSFODNN7EXAMPLE",
   *     secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
   *     region: "us-east-1",
   *   }
   * });
   * ```
   */
  s3?: Bun.S3Options;

  /**
   * Make the request over a Unix socket
   *
   * @example
   * ```js
   * const response = await fetch("http://example.com", { unix: "/path/to/socket" });
   * ```
   */
  unix?: string;

  /**
   * Force the underlying HTTP version. `"http2"` advertises only `h2` in
   * the TLS ALPN list and the request fails with `HTTP2Unsupported` if the
   * server doesn't select it. `"http3"` sends the request over HTTP/3
   * (QUIC). `"http1.1"` pins the request to HTTP/1.1, overriding
   * `--experimental-http2-fetch` /
   * `BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT` if set. Omit to use the
   * default (h2 is offered iff the flag is on). `"h2"`, `"h3"` and `"h1"`
   * are aliases.
   *
   * Without this option, a request the server refuses over HTTP/2 with
   * `HTTP_1_1_REQUIRED` before sending a response is sent again over
   * HTTP/1.1, unless its body is a stream.
   *
   * Requires `https`. Not part of the Fetch API specification.
   * @experimental
   */
  protocol?: "http2" | "http1.1" | "http3" | "h2" | "h1" | "h3";

  /**
   * Control automatic decompression of the response body. When `false`, the
   * body is not decompressed and the `Content-Encoding` header is preserved.
   * This can improve performance when you handle compressed data yourself or
   * forward it as-is.
   *
   * If the response ends before the compressed data does, Bun gives you the
   * bytes it decoded. To reject such a response, pass `false` and pipe the body
   * through a `DecompressionStream`.
   *
   * Not part of the Fetch API specification.
   *
   * @default true
   * @example
   * ```js
   * // Disable automatic decompression for a proxy server
   * const response = await fetch("https://example.com/api", {
   *   decompress: false
   * });
   * // response.headers.get('content-encoding') might be 'gzip' or 'br'
   * ```
   */
  decompress?: boolean;

  /**
   * Automatically compress the request body before sending and set the
   * `Content-Encoding` request header accordingly.
   *
   * - `true` is equivalent to `"gzip"`.
   * - A string selects the encoding with its default level.
   * - An object selects the encoding and an explicit compression `level`.
   *
   * Only buffered bodies (string, `ArrayBuffer`/`TypedArray`, `Blob`) are
   * compressed; `ReadableStream` bodies are sent as-is. If the request
   * already has a `Content-Encoding` header, the body is left unchanged.
   * Not part of the Fetch API specification.
   *
   * @default false
   * @example
   * ```js
   * await fetch("https://example.com/upload", {
   *   method: "POST",
   *   body: JSON.stringify(bigPayload),
   *   compress: "gzip",
   * });
   * ```
   */
  compress?:
    boolean | "gzip" | "deflate" | "br" | "zstd" | { encoding: "gzip" | "deflate" | "br" | "zstd"; level?: number };

  /**
   * The maximum number of redirects to follow when `redirect` is `"follow"`.
   * If the response chain redirects more than this many times, the request
   * rejects with a "too many redirects" error.
   * Not part of the Fetch API specification.
   *
   * @default 126
   * @example
   * ```js
   * const response = await fetch("https://example.com/", { maxRedirects: 3 });
   * ```
   */
  maxRedirects?: number;

  /**
   * Control the socket idle timeout for this request. The timer is reset on
   * every byte sent or received; if the connection stays idle for longer than
   * this, the request fails with a timeout error.
   *
   * - A finite positive number sets the idle deadline in milliseconds,
   *   overriding the `BUN_CONFIG_HTTP_IDLE_TIMEOUT` default (5 minutes).
   * - `0`, `false`, or a non-finite number disables the idle timer for this
   *   request.
   * - `true` or an omitted value uses the default.
   *
   * This is not a whole-request deadline; use `AbortSignal.timeout(ms)` for
   * that. Not part of the Fetch API specification.
   *
   * @example
   * ```js
   * // Allow a slow streaming response to stay idle for up to an hour
   * const response = await fetch("https://example.com/llm", {
   *   timeout: 60 * 60 * 1000,
   * });
   * ```
   */
  timeout?: number | boolean;
}

/**
 * Send an HTTP(S) request.
 *
 * @param input URL string, {@link URL}, or {@link Request} object
 * @param init Options for the request
 *
 * @returns A promise that resolves to the {@link Response}
 */
declare function fetch(input: string | URL | Request, init?: BunFetchRequestInit): Promise<Response>;

/**
 * Bun's extensions of the `fetch` API
 *
 * @see {@link fetch} The `fetch` function itself
 */
declare namespace fetch {
  /**
   * Resolve a URL's DNS and establish a TCP connection before a request is
   * made, to speed up the eventual `fetch`.
   *
   * Not part of the Fetch API specification.
   *
   * @param url The URL to preconnect to
   * @param options Which stages of the connection to set up
   */
  export function preconnect(
    url: string | URL,
    options?: {
      /** Resolve the URL's DNS */
      dns?: boolean;
      /** Open the TCP connection */
      tcp?: boolean;
      /** Establish the HTTP connection */
      http?: boolean;
      /** Establish the HTTPS connection */
      https?: boolean;
    },
  ): void;
}
//#endregion

interface RegExpConstructor {
  /**
   * Escapes any potential regex syntax characters in a string, and returns a
   * new string that can be safely used as a literal pattern for the RegExp()
   * constructor.
   *
   * [MDN Reference](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/RegExp/escape)
   *
   * @example
   * ```ts
   * const re = new RegExp(RegExp.escape("foo.bar"));
   * re.test("foo.bar"); // true
   * re.test("foo!bar"); // false
   * ```
   */
  escape(string: string): string;
}
