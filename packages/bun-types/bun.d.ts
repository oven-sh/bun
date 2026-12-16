/**
 * Bun runtime APIs
 *
 * @example
 *
 * ```js
 * import {file} from 'bun';
 *
 * // Log the file to the console
 * const input = await file('/path/to/file.txt').text();
 * console.log(input);
 * ```
 *
 * This module aliases `globalThis.Bun`.
 */
declare module "bun" {
  /**
   * A whole number from -2147483648 to 2147483647.
   *
   * To TypeScript, and under `bun run`, this is a `number`. With `--aot`, a variable, field, parameter
   * or return value of this type takes four bytes, and arithmetic on it skips the checks for fractions.
   * The build must prove that every value stored in an `int32` is one, and reports an error where it
   * can't. `| 0` turns any number into an int32.
   *
   * ```ts
   * import type { int32 } from "bun";
   * class Cursor { line: int32 = 0; column: int32 = 0; }
   * function advance(cursor: Cursor, by: int32) {
   *   cursor.column = (cursor.column + by) | 0; // without `| 0` the sum could overflow: error TS100031
   * }
   * ```
   */
  type int32 = number & { readonly "bun.int32"?: true };
  type PathLike = string | NodeJS.TypedArray | ArrayBufferLike | URL;
  type ArrayBufferView<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> =
    NodeJS.TypedArray<TArrayBuffer> | DataView<TArrayBuffer>;
  type BufferSource = NodeJS.TypedArray<ArrayBufferLike> | DataView<ArrayBufferLike> | ArrayBufferLike;
  type StringOrBuffer = string | NodeJS.TypedArray | ArrayBufferLike;
  type XMLHttpRequestBodyInit = Blob | BufferSource | FormData | URLSearchParams | string;
  type ReadableStreamController<T> = ReadableStreamDefaultController<T>;
  type ReadableStreamDefaultReadResult<T> =
    ReadableStreamDefaultReadValueResult<T> | ReadableStreamDefaultReadDoneResult;
  type ReadableStreamReader<T> = ReadableStreamDefaultReader<T>;
  type Transferable = ArrayBuffer | MessagePort;
  type MessageEventSource = Bun.__internal.UseLibDomIfAvailable<"MessageEventSource", undefined>;
  /**
   * An encoding label from the WHATWG Encoding Standard, as accepted by the
   * `TextDecoder` constructor.
   *
   * The labels of the `replacement` encoding are excluded: the `TextDecoder`
   * constructor rejects them with a `RangeError`.
   *
   * @see https://encoding.spec.whatwg.org/#names-and-labels
   */
  type Encoding =
    // utf-8
    | "unicode-1-1-utf-8"
    | "unicode11utf8"
    | "unicode20utf8"
    | "utf-8"
    | "utf8"
    | "x-unicode20utf8"
    // ibm866
    | "866"
    | "cp866"
    | "csibm866"
    | "ibm866"
    // iso-8859-2
    | "csisolatin2"
    | "iso-8859-2"
    | "iso-ir-101"
    | "iso8859-2"
    | "iso88592"
    | "iso_8859-2"
    | "iso_8859-2:1987"
    | "l2"
    | "latin2"
    // iso-8859-3
    | "csisolatin3"
    | "iso-8859-3"
    | "iso-ir-109"
    | "iso8859-3"
    | "iso88593"
    | "iso_8859-3"
    | "iso_8859-3:1988"
    | "l3"
    | "latin3"
    // iso-8859-4
    | "csisolatin4"
    | "iso-8859-4"
    | "iso-ir-110"
    | "iso8859-4"
    | "iso88594"
    | "iso_8859-4"
    | "iso_8859-4:1988"
    | "l4"
    | "latin4"
    // iso-8859-5
    | "csisolatincyrillic"
    | "cyrillic"
    | "iso-8859-5"
    | "iso-ir-144"
    | "iso8859-5"
    | "iso88595"
    | "iso_8859-5"
    | "iso_8859-5:1988"
    // iso-8859-6
    | "arabic"
    | "asmo-708"
    | "csiso88596e"
    | "csiso88596i"
    | "csisolatinarabic"
    | "ecma-114"
    | "iso-8859-6"
    | "iso-8859-6-e"
    | "iso-8859-6-i"
    | "iso-ir-127"
    | "iso8859-6"
    | "iso88596"
    | "iso_8859-6"
    | "iso_8859-6:1987"
    // iso-8859-7
    | "csisolatingreek"
    | "ecma-118"
    | "elot_928"
    | "greek"
    | "greek8"
    | "iso-8859-7"
    | "iso-ir-126"
    | "iso8859-7"
    | "iso88597"
    | "iso_8859-7"
    | "iso_8859-7:1987"
    | "sun_eu_greek"
    // iso-8859-8
    | "csiso88598e"
    | "csisolatinhebrew"
    | "hebrew"
    | "iso-8859-8"
    | "iso-8859-8-e"
    | "iso-ir-138"
    | "iso8859-8"
    | "iso88598"
    | "iso_8859-8"
    | "iso_8859-8:1988"
    | "visual"
    // iso-8859-8-i
    | "csiso88598i"
    | "iso-8859-8-i"
    | "logical"
    // iso-8859-10
    | "csisolatin6"
    | "iso-8859-10"
    | "iso-ir-157"
    | "iso8859-10"
    | "iso885910"
    | "l6"
    | "latin6"
    // iso-8859-13
    | "iso-8859-13"
    | "iso8859-13"
    | "iso885913"
    // iso-8859-14
    | "iso-8859-14"
    | "iso8859-14"
    | "iso885914"
    // iso-8859-15
    | "csisolatin9"
    | "iso-8859-15"
    | "iso8859-15"
    | "iso885915"
    | "iso_8859-15"
    | "l9"
    // iso-8859-16
    | "iso-8859-16"
    // koi8-r
    | "cskoi8r"
    | "koi"
    | "koi8"
    | "koi8-r"
    | "koi8_r"
    // koi8-u
    | "koi8-ru"
    | "koi8-u"
    // macintosh
    | "csmacintosh"
    | "mac"
    | "macintosh"
    | "x-mac-roman"
    // windows-874
    | "dos-874"
    | "iso-8859-11"
    | "iso8859-11"
    | "iso885911"
    | "tis-620"
    | "windows-874"
    // windows-1250
    | "cp1250"
    | "windows-1250"
    | "x-cp1250"
    // windows-1251
    | "cp1251"
    | "windows-1251"
    | "x-cp1251"
    // windows-1252
    | "ansi_x3.4-1968"
    | "ascii"
    | "cp1252"
    | "cp819"
    | "csisolatin1"
    | "ibm819"
    | "iso-8859-1"
    | "iso-ir-100"
    | "iso8859-1"
    | "iso88591"
    | "iso_8859-1"
    | "iso_8859-1:1987"
    | "l1"
    | "latin1"
    | "us-ascii"
    | "windows-1252"
    | "x-cp1252"
    // windows-1253
    | "cp1253"
    | "windows-1253"
    | "x-cp1253"
    // windows-1254
    | "cp1254"
    | "csisolatin5"
    | "iso-8859-9"
    | "iso-ir-148"
    | "iso8859-9"
    | "iso88599"
    | "iso_8859-9"
    | "iso_8859-9:1989"
    | "l5"
    | "latin5"
    | "windows-1254"
    | "x-cp1254"
    // windows-1255
    | "cp1255"
    | "windows-1255"
    | "x-cp1255"
    // windows-1256
    | "cp1256"
    | "windows-1256"
    | "x-cp1256"
    // windows-1257
    | "cp1257"
    | "windows-1257"
    | "x-cp1257"
    // windows-1258
    | "cp1258"
    | "windows-1258"
    | "x-cp1258"
    // x-mac-cyrillic
    | "x-mac-cyrillic"
    | "x-mac-ukrainian"
    // gbk
    | "chinese"
    | "csgb2312"
    | "csiso58gb231280"
    | "gb2312"
    | "gb_2312"
    | "gb_2312-80"
    | "gbk"
    | "iso-ir-58"
    | "x-gbk"
    // gb18030
    | "gb18030"
    // big5
    | "big5"
    | "big5-hkscs"
    | "cn-big5"
    | "csbig5"
    | "x-x-big5"
    // euc-jp
    | "cseucpkdfmtjapanese"
    | "euc-jp"
    | "x-euc-jp"
    // iso-2022-jp
    | "csiso2022jp"
    | "iso-2022-jp"
    // shift_jis
    | "csshiftjis"
    | "ms932"
    | "ms_kanji"
    | "shift-jis"
    | "shift_jis"
    | "sjis"
    | "windows-31j"
    | "x-sjis"
    // euc-kr
    | "cseuckr"
    | "csksc56011987"
    | "euc-kr"
    | "iso-ir-149"
    | "korean"
    | "ks_c_5601-1987"
    | "ks_c_5601-1989"
    | "ksc5601"
    | "ksc_5601"
    | "windows-949"
    // utf-16be
    | "unicodefffe"
    | "utf-16be"
    // utf-16le
    | "csunicode"
    | "iso-10646-ucs-2"
    | "ucs-2"
    | "unicode"
    | "unicodefeff"
    | "utf-16"
    | "utf-16le"
    // x-user-defined
    | "x-user-defined";
  type UncaughtExceptionOrigin = "uncaughtException" | "unhandledRejection";
  type MultipleResolveType = "resolve" | "reject";
  type BeforeExitListener = (code: number) => void;
  type DisconnectListener = () => void;
  type ExitListener = (code: number) => void;
  type RejectionHandledListener = (promise: Promise<unknown>) => void;
  type FormDataEntryValue = File | string;
  type WarningListener = (warning: Error) => void;
  type MessageListener = (message: unknown, sendHandle: unknown) => void;
  type SignalsListener = (signal: NodeJS.Signals) => void;
  type BlobPart = string | Blob | BufferSource;
  type TimerHandler = (...args: any[]) => void;
  type DOMHighResTimeStamp = number;
  type EventListenerOrEventListenerObject = EventListener | EventListenerObject;
  type BlobOrStringOrBuffer = string | NodeJS.TypedArray | ArrayBufferLike | Blob;
  type MaybePromise<T> = T | Promise<T>;

  namespace __internal {
    type LibDomIsLoaded = typeof globalThis extends { onabort: any } ? true : false;

    /**
     * Uses the lib.dom.d.ts definition of a global if it exists, otherwise falls back to `Otherwise`.
     *
     * Some symbols can't be declared in a way that satisfies both \@types/bun and lib.dom.d.ts,
     * so when lib.dom.d.ts is loaded, its definition wins.
     */
    type UseLibDomIfAvailable<GlobalThisKeyName extends PropertyKey, Otherwise> =
      // `onabort` is defined in lib.dom.d.ts, so we can check to see if lib dom is loaded by checking if `onabort` is defined
      LibDomIsLoaded extends true
        ? typeof globalThis extends { [K in GlobalThisKeyName]: infer T } // if it is loaded, infer it from `globalThis` and use that value
          ? T
          : Otherwise // Not defined in lib dom (or anywhere else), so no conflict. We can safely use our own definition
        : Otherwise; // Lib dom not loaded anyway, so no conflict. We can safely use our own definition

    /**
     * Like Omit, but correctly distributes over unions. Most useful for removing
     * properties from union options objects, like {@link Bun.SQL.Options}
     *
     * @example
     * ```ts
     * type X = Bun.DistributedOmit<{type?: 'a', url?: string} | {type?: 'b', flag?: boolean}, "url">
     * // `{type?: 'a'} | {type?: 'b', flag?: boolean}` (Omit applied to each union item instead of entire type)
     *
     * type X = Omit<{type?: 'a', url?: string} | {type?: 'b', flag?: boolean}, "url">;
     * // `{type?: "a" | "b" | undefined}` (Missing `flag` property and no longer a union)
     * ```
     */
    type DistributedOmit<T, K extends PropertyKey> = T extends T ? Omit<T, K> : never;

    type KeysInBoth<A, B> = Extract<keyof A, keyof B>;
    type MergeInner<A, B> = Omit<A, KeysInBoth<A, B>> &
      Omit<B, KeysInBoth<A, B>> & {
        [Key in KeysInBoth<A, B>]: A[Key] | B[Key];
      };
    type Merge<A, B> = MergeInner<A, B> & MergeInner<B, A>;
    type DistributedMerge<T, Else = T> = T extends T ? Merge<T, Exclude<Else, T>> : never;

    type Without<A, B> = A & {
      [Key in Exclude<keyof B, keyof A>]?: never;
    };

    type XOR<A, B> = Without<A, B> | Without<B, A>;
  }

  interface ErrorEventInit extends EventInit {
    colno?: number;
    error?: any;
    filename?: string;
    lineno?: number;
    message?: string;
  }

  interface CloseEventInit extends EventInit {
    code?: number;
    reason?: string;
    wasClean?: boolean;
  }

  interface MessageEventInit<T = any> extends EventInit {
    data?: T;
    lastEventId?: string;
    origin?: string;
    source?: Bun.MessageEventSource | null;
  }

  interface EventInit {
    bubbles?: boolean;
    cancelable?: boolean;
    composed?: boolean;
  }

  interface EventListenerOptions {
    capture?: boolean;
  }

  interface CustomEventInit<T = any> extends Bun.EventInit {
    detail?: T;
  }

  /** A message received by a target object. */
  interface BunMessageEvent<T = any> extends Event {
    /** Returns the data of the message. */
    readonly data: T;
    /** Returns the last event ID string, for server-sent events. */
    readonly lastEventId: string;
    /** Returns the origin of the message, for server-sent events and cross-document messaging. */
    readonly origin: string;
    /** Returns the MessagePort array sent with the message, for cross-document messaging and channel messaging. */
    readonly ports: readonly MessagePort[]; // ReadonlyArray<typeof import("worker_threads").MessagePort["prototype"]>;
    readonly source: Bun.MessageEventSource | null;
    /**
     * @deprecated
     */
    initMessageEvent(
      type: string,
      bubbles?: boolean,
      cancelable?: boolean,
      data?: any,
      origin?: string,
      lastEventId?: string,
      source?: null,
    ): void;
  }

  type MessageEvent<T = any> = Bun.__internal.UseLibDomIfAvailable<"MessageEvent", BunMessageEvent<T>>;

  interface ReadableStreamDefaultReadManyResult<T> {
    done: boolean;
    /** Number of bytes */
    size: number;
    value: T[];
  }

  interface AddEventListenerOptions extends EventListenerOptions {
    /** When `true`, the listener is automatically removed when it is first invoked. Default: `false`. */
    once?: boolean;
    /** When `true`, serves as a hint that the listener will not call the `Event` object's `preventDefault()` method. Default: false. */
    passive?: boolean;
    signal?: AbortSignal;
  }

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

  interface StructuredSerializeOptions {
    transfer?: Bun.Transferable[];
  }

  interface TransformerFlushCallback<O> {
    (controller: TransformStreamDefaultController<O>): void | PromiseLike<void>;
  }

  interface TransformerStartCallback<O> {
    (controller: TransformStreamDefaultController<O>): any;
  }

  interface TransformerTransformCallback<I, O> {
    (chunk: I, controller: TransformStreamDefaultController<O>): void | PromiseLike<void>;
  }

  interface UnderlyingSinkAbortCallback {
    (reason?: any): void | PromiseLike<void>;
  }

  interface UnderlyingSinkCloseCallback {
    (): void | PromiseLike<void>;
  }

  interface UnderlyingSinkStartCallback {
    (controller: WritableStreamDefaultController): any;
  }

  interface UnderlyingSinkWriteCallback<W> {
    (chunk: W, controller: WritableStreamDefaultController): void | PromiseLike<void>;
  }

  interface UnderlyingSourceCancelCallback {
    (reason?: any): void | PromiseLike<void>;
  }

  interface UnderlyingSink<W = any> {
    abort?: UnderlyingSinkAbortCallback;
    close?: UnderlyingSinkCloseCallback;
    start?: UnderlyingSinkStartCallback;
    type?: undefined | "default" | "bytes";
    write?: UnderlyingSinkWriteCallback<W>;
  }

  interface UnderlyingSource<R = any> {
    cancel?: UnderlyingSourceCancelCallback;
    pull?: UnderlyingSourcePullCallback<R>;
    start?: UnderlyingSourceStartCallback<R>;
    type?: undefined;
  }

  interface DirectUnderlyingSource<R = any> {
    cancel?: UnderlyingSourceCancelCallback;
    /**
     * Write the stream's data with `controller.write()` (await it for
     * backpressure) and finish with `controller.close()`.
     *
     * A destination that takes the whole body (`Bun.serve`, `Bun.write`,
     * `.text()`, ...) calls `pull()` once. If it returns a promise, the stream
     * stays open while it is pending, ends when it resolves, and errors if it
     * rejects. If it returns synchronously without closing, the stream stays
     * open until `controller.close()` is called.
     *
     * A reader (`getReader()`, `for await`, `pipeTo()`) calls `pull()` again
     * for a later read, once the previous call has settled.
     */
    pull: (controller: ReadableStreamDirectController) => void | PromiseLike<void>;
    type: "direct";
  }

  interface UnderlyingSourcePullCallback<R> {
    (controller: ReadableStreamController<R>): void | PromiseLike<void>;
  }

  interface UnderlyingSourceStartCallback<R> {
    (controller: ReadableStreamController<R>): any;
  }

  interface GenericTransformStream {
    readonly readable: ReadableStream;
    readonly writable: WritableStream;
  }

  interface AbstractWorkerEventMap {
    error: ErrorEvent;
  }

  interface WorkerEventMap extends AbstractWorkerEventMap {
    message: MessageEvent;
    messageerror: MessageEvent;
    close: CloseEvent;
    open: Event;
  }

  type WorkerType = "classic" | "module";

  interface AbstractWorker {
    /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/ServiceWorker/error_event) */
    onerror: ((this: AbstractWorker, ev: ErrorEvent) => any) | null;
    addEventListener<K extends keyof AbstractWorkerEventMap>(
      type: K,
      listener: (this: AbstractWorker, ev: AbstractWorkerEventMap[K]) => any,
      options?: boolean | AddEventListenerOptions,
    ): void;
    addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ): void;
    removeEventListener<K extends keyof AbstractWorkerEventMap>(
      type: K,
      listener: (this: AbstractWorker, ev: AbstractWorkerEventMap[K]) => any,
      options?: boolean | EventListenerOptions,
    ): void;
    removeEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ): void;
  }

  /**
   * Bun's Web Worker constructor supports some extra options on top of the API browsers have.
   */
  interface WorkerOptions {
    /**
     * An identifying name for the worker's `DedicatedWorkerGlobalScope`, mainly
     * useful for debugging.
     */
    name?: string;

    /**
     * Use less memory, but make the worker slower.
     *
     * Internally, this sets the heap size configuration in JavaScriptCore to be
     * the small heap instead of the large heap.
     */
    smol?: boolean;

    /**
     * When `true`, the worker keeps the parent thread alive until the worker is terminated or `unref`'d.
     * When `false`, it does not. Passing `false` is equivalent to calling `worker.unref()`.
     *
     * @default true
     */
    ref?: boolean;

    /**
     * In Bun, this does nothing.
     */
    type?: Bun.WorkerType | undefined;

    /**
     * List of arguments to stringify and append to `Bun.argv` / `process.argv`
     * in the worker. The values are available on the global `Bun.argv` as if
     * they were passed as CLI options to the script.
     */
    argv?: any[] | undefined;

    /** If `true` and the first argument is a string, interpret the first argument to the constructor as a script that is executed once the worker is online. */
    // eval?: boolean | undefined;

    /**
     * If set, the initial value of `process.env` inside the Worker thread. Pass `worker.SHARE_ENV`
     * from `node:worker_threads` to share environment variables between the parent and worker threads;
     * changes to one thread's `process.env` then affect the other thread as well. Default: `process.env`.
     */
    env?: Record<string, string> | (typeof import("node:worker_threads"))["SHARE_ENV"] | undefined;

    /**
     * In Bun, this does nothing.
     */
    credentials?: import("undici-types").RequestCredentials | undefined;

    /**
     * An array of module specifiers to preload in the worker.
     *
     * These modules load before the worker's entry point is executed.
     *
     * Equivalent to passing the `--preload` CLI argument, but only for this Worker.
     */
    preload?: string[] | string | undefined;
  }

  interface Worker extends EventTarget, AbstractWorker {
    /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/Worker/message_event) */
    onmessage: ((this: Worker, ev: MessageEvent) => any) | null;
    /** [MDN Reference](https://developer.mozilla.org/docs/Web/API/Worker/messageerror_event) */
    onmessageerror: ((this: Worker, ev: MessageEvent) => any) | null;
    /**
     * Clones message and transmits it to worker's global environment. transfer can be passed as a list of objects that are to be transferred rather than cloned.
     *
     * [MDN Reference](https://developer.mozilla.org/docs/Web/API/Worker/postMessage)
     */
    postMessage(message: any, transfer: Transferable[]): void;
    postMessage(message: any, options?: StructuredSerializeOptions): void;
    /**
     * Aborts worker's associated global environment.
     *
     * [MDN Reference](https://developer.mozilla.org/docs/Web/API/Worker/terminate)
     */
    terminate(): void;
    addEventListener<K extends keyof WorkerEventMap>(
      type: K,
      listener: (this: Worker, ev: WorkerEventMap[K]) => any,
      options?: boolean | AddEventListenerOptions,
    ): void;
    addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ): void;
    removeEventListener<K extends keyof WorkerEventMap>(
      type: K,
      listener: (this: Worker, ev: WorkerEventMap[K]) => any,
      options?: boolean | EventListenerOptions,
    ): void;
    removeEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ): void;

    /**
     * Opposite of `unref()`: calling `ref()` on a previously `unref()`ed worker does _not_ let the
     * program exit if it's the only active handle left (the default behavior).
     * If the worker is already `ref()`ed, calling `ref()` again has no effect.
     */
    ref(): void;

    /**
     * Calling `unref()` on a worker allows the thread to exit if this is the only
     * active handle in the event system. If the worker is already `unref()`ed,
     * calling `unref()` again has no effect.
     */
    unref(): void;

    /**
     * An integer identifier for the referenced thread. Inside the worker thread,
     * it is available as `require('node:worker_threads').threadId`.
     * This value is unique for each `Worker` instance inside a single process.
     */
    threadId: number;
  }

  interface Env {
    NODE_ENV?: string;
    /**
     * Set to change the default timezone at runtime
     */
    TZ?: string;
  }

  /**
   * The environment variables of the process
   *
   * Defaults to `process.env` as it was when the current Bun process launched.
   *
   * Changes to `process.env` at runtime won't automatically be reflected in the default value. For that, you can pass `process.env` explicitly.
   */
  const env: Env & NodeJS.ProcessEnv & ImportMetaEnv;

  /**
   * The raw arguments passed to the process, including flags passed to Bun.
   * To read the flags passed to your script, use `process.argv` instead.
   */
  const argv: string[];

  interface WhichOptions {
    /**
     * Overrides the `PATH` environment variable
     */
    PATH?: string;

    /**
     * When `command` is a relative path, resolve it against this directory.
     */
    cwd?: string;
  }

  /**
   * Find the path to an executable, like the `which` command in your terminal.
   * Reads the `PATH` environment variable unless overridden with `options.PATH`.
   *
   * @category Utilities
   *
   * @param command The name of the executable or script to find
   * @param options Options for the search
   * @returns The path to the executable, or `null` if it isn't found
   */
  function which(command: string, options?: WhichOptions): string | null;

  interface StringWidthOptions {
    /**
     * If `true`, count ANSI escape codes as part of the string width. If `false`, ignore them.
     *
     * @default false
     */
    countAnsiEscapeCodes?: boolean;

    /**
     * If `true`, count ambiguous-width characters as 1 character wide. If `false`, count them as 2 characters wide.
     *
     * @default true
     */
    ambiguousIsNarrow?: boolean;

    /**
     * If `true`, measure every Unicode code point individually (East Asian
     * Width plus emoji presentation, the algorithm Node.js uses for
     * `console.table` and `util.inspect` alignment), so each member of an
     * emoji ZWJ sequence is counted: `"👨‍👩‍👧‍👦"` measures 8. If `false`,
     * emoji sequences and other grapheme clusters count once: `"👨‍👩‍👧‍👦"`
     * measures 2.
     *
     * @default false
     */
    perCodePoint?: boolean;
  }

  /**
   * Get the column count of a string as it would be displayed in a terminal.
   * Supports ANSI escape codes, emoji, and wide characters.
   *
   * This API is designed to match the `string-width` npm package, so existing
   * code can be ported in either direction.
   *
   * @category Utilities
   *
   * @returns The width of the string in columns
   *
   * @example
   * ```ts
   * import { stringWidth } from "bun";
   *
   * console.log(stringWidth("abc")); // 3
   * console.log(stringWidth("👩‍👩‍👧‍👦")); // 1
   * console.log(stringWidth("\u001b[31mhello\u001b[39m")); // 5
   * console.log(stringWidth("\u001b[31mhello\u001b[39m", { countAnsiEscapeCodes: false })); // 5
   * console.log(stringWidth("\u001b[31mhello\u001b[39m", { countAnsiEscapeCodes: true })); // 13
   * ```
   */
  function stringWidth(
    /**
     * The string to measure
     */
    input: string,
    options?: StringWidthOptions,
  ): number;

  /**
   * Remove ANSI escape codes from a string.
   *
   * @category Utilities
   *
   * @param input The string to remove ANSI escape codes from.
   * @returns The string with ANSI escape codes removed.
   *
   * @example
   * ```ts
   * import { stripANSI } from "bun";
   *
   * console.log(stripANSI("\u001b[31mhello\u001b[39m")); // "hello"
   * ```
   */
  function stripANSI(input: string): string;

  interface SliceAnsiOptions {
    /**
     * If set, and content was cut at either edge of the requested range,
     * insert this string at the cut edge(s). The ellipsis is counted against
     * the visible-width budget and is emitted *inside* any active SGR styles
     * (color, bold, etc.) so it inherits them, but *outside* any active OSC 8
     * hyperlink.
     *
     * This turns `sliceAnsi` into a drop-in `cli-truncate` replacement:
     * - truncate-end: `sliceAnsi(str, 0, max, { ellipsis: "\u2026" })`
     * - truncate-start: `sliceAnsi(str, -max, undefined, { ellipsis: "\u2026" })`
     */
    ellipsis?: string;

    /**
     * Count characters with East Asian Width "Ambiguous" as 1 column (narrow)
     * instead of 2 (wide). Affects Greek, Cyrillic, some symbols, etc. that
     * render wide in CJK-encoded terminals but narrow in Western ones.
     *
     * Matches the option of the same name in {@link stringWidth} and
     * {@link wrapAnsi}.
     *
     * @default true
     */
    ambiguousIsNarrow?: boolean;
  }

  /**
   * Slice a string by visible column width, preserving ANSI escape codes.
   *
   * Like `String.prototype.slice`, but indices are terminal column widths
   * (accounting for wide CJK characters, emoji grapheme clusters, and
   * zero-width joiners), and ANSI escape sequences (SGR colors, OSC 8
   * hyperlinks, etc.) are preserved and correctly re-opened/closed at the
   * slice boundaries.
   *
   * @category Utilities
   *
   * @param input The string to slice
   * @param start Starting column (default 0). Negative counts from end.
   * @param end Ending column, exclusive (default end of string). Negative counts from end.
   * @param options Optional behavior flags (such as `ellipsis` for truncation)
   * @returns The sliced string with ANSI codes intact
   *
   * @example
   * ```ts
   * import { sliceAnsi } from "bun";
   *
   * // Plain slice (replaces the `slice-ansi` npm package)
   * sliceAnsi("hello", 1, 4);                              // "ell"
   * sliceAnsi("\u001b[31mhello\u001b[39m", 1, 4);          // "\u001b[31mell\u001b[39m"
   * sliceAnsi("\u5b89\u5b81\u54c8", 0, 4);                 // "\u5b89\u5b81" (CJK: width 2 each)
   *
   * // Truncation (replaces the `cli-truncate` npm package)
   * sliceAnsi("unicorn", 0, 4, "\u2026");           // "uni\u2026"
   * sliceAnsi("unicorn", -4, undefined, "\u2026");  // "\u2026orn"
   * ```
   */
  function sliceAnsi(
    input: string,
    start?: number,
    end?: number,
    /**
     * Shorthand for common options (avoids `{}` allocation):
     * - `string` → ellipsis (equivalent to `{ ellipsis: string }`)
     * - `boolean` → ambiguousIsNarrow (equivalent to `{ ambiguousIsNarrow: boolean }`)
     * - `SliceAnsiOptions` → full options object
     */
    options?: string | boolean | SliceAnsiOptions,
    /**
     * ambiguousIsNarrow as a positional arg, usable when the 4th arg is an
     * ellipsis string (or `undefined`). Lets you pass both options without
     * an object: `sliceAnsi(s, 0, n, "\u2026", false)`.
     */
    ambiguousIsNarrow?: boolean,
  ): string;

  interface WrapAnsiOptions {
    /**
     * If `true`, break words in the middle if they don't fit on a line.
     * If `false`, only break at word boundaries.
     *
     * @default false
     */
    hard?: boolean;

    /**
     * If `true`, wrap at word boundaries when possible.
     * If `false`, break every line at exactly the column width (characters
     * are split wherever the limit falls, ignoring word boundaries).
     *
     * @default true
     */
    wordWrap?: boolean;

    /**
     * If `true`, trim leading and trailing whitespace from each line.
     * If `false`, preserve whitespace.
     *
     * @default true
     */
    trim?: boolean;

    /**
     * If `true`, count ambiguous-width characters as 1 character wide.
     * If `false`, count them as 2 characters wide.
     *
     * @default true
     */
    ambiguousIsNarrow?: boolean;
  }

  /**
   * Wrap a string to fit within the specified column width, preserving ANSI escape codes.
   *
   * Designed to be compatible with the `wrap-ansi` npm package.
   *
   * Features:
   * - Preserves ANSI escape codes (colors, styles) across line breaks
   * - Supports SGR codes (colors, bold, italic, etc.) and OSC 8 hyperlinks
   * - Respects Unicode display widths (full-width characters, emoji)
   * - Word wrapping at word boundaries (configurable)
   *
   * @category Utilities
   *
   * @param input The string to wrap
   * @param columns The maximum column width
   * @param options Wrapping options
   * @returns The wrapped string
   *
   * @example
   * ```ts
   * import { wrapAnsi } from "bun";
   *
   * console.log(wrapAnsi("hello world", 5));
   * // Output:
   * // hello
   * // world
   *
   * // Preserves ANSI colors across line breaks
   * console.log(wrapAnsi("\u001b[31mhello world\u001b[0m", 5));
   * // Output:
   * // \u001b[31mhello\u001b[0m
   * // \u001b[31mworld\u001b[0m
   *
   * // Hard wrap long words
   * console.log(wrapAnsi("abcdefghij", 3, { hard: true }));
   * // Output:
   * // abc
   * // def
   * // ghi
   * // j
   * ```
   */
  function wrapAnsi(
    /**
     * The string to wrap
     */
    input: string,
    /**
     * The maximum column width
     */
    columns: number,
    /**
     * Wrapping options
     */
    options?: WrapAnsiOptions,
  ): string;

  /**
   * TOML related APIs
   */
  namespace TOML {
    /**
     * Parse a TOML (v1.1.0) document into a JavaScript object.
     *
     * Date/time values parse as Temporal objects: offset date-times as
     * `Temporal.Instant`, local date-times as `Temporal.PlainDateTime`,
     * local dates as `Temporal.PlainDate`, and local times as
     * `Temporal.PlainTime`. Integers outside `Number.MAX_SAFE_INTEGER`
     * throw, since they cannot be represented losslessly as JavaScript
     * numbers.
     *
     * @category Utilities
     *
     * @param input The TOML document to parse, as a string or UTF-8 bytes. A `Blob` that is backed by a file, such
     * as `Bun.file()`, throws: pass `await file.text()`.
     * @returns A JavaScript object
     * @throws {SyntaxError} If the input is not valid TOML
     */
    export function parse(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike | Blob,
    ): object;

    /**
     * Serialize a JavaScript object to a TOML document.
     *
     * The top-level value must be an object (a TOML document is a table).
     * `Temporal.Instant`, `Temporal.PlainDateTime`, `Temporal.PlainDate`,
     * and `Temporal.PlainTime` values become the corresponding TOML
     * date/time literals, `Temporal.ZonedDateTime` becomes an offset
     * date-time, and `Date` becomes an offset date-time in UTC; time-zone
     * and calendar annotations are dropped, since TOML has no syntax for
     * them. `null`, `BigInt`, circular structures, invalid `Date`s, date
     * values outside years 0000–9999, and Temporal types with no TOML form
     * (`Temporal.PlainYearMonth`, `Temporal.PlainMonthDay`,
     * `Temporal.Duration`) throw, since TOML cannot represent them;
     * `undefined`, function, and symbol properties are skipped (inside
     * arrays they throw, since TOML arrays cannot have holes).
     *
     * @category Utilities
     *
     * @param input The JavaScript object to serialize.
     * @param replacer Not supported; pass `undefined` or `null`.
     * @param space Accepted for signature parity with `YAML.stringify` and
     * `JSON5.stringify`, but ignored: TOML output is line-oriented.
     * @returns A TOML document string, or `undefined` if the input is `undefined`, a function, or a symbol.
     *
     * @example
     * ```js
     * import { TOML } from "bun";
     * TOML.stringify({ name: "app", server: { port: 8080 } });
     * // 'name = "app"\n\n[server]\nport = 8080\n'
     * ```
     */
    export function stringify<T>(
      input: T,
      replacer?: undefined | null,
      space?: string | number,
    ): T extends Function | symbol | undefined ? undefined : T extends object ? string : string | undefined;
  }

  /**
   * XML related APIs
   */
  namespace XML {
    // ── compact shape ──────────────────────────────────────────────────────

    /**
     * An element in the compact shape {@link parse} returns by default: its
     * character data (a string) when it has no attributes and no child
     * elements, otherwise an {@link Element}.
     */
    type Value = string | Element;

    /**
     * An element that has attributes or child elements, in the compact shape.
     *
     * - `"@name"` — one per attribute, holding its value.
     * - `"#text"` — the element's own character data, exactly, when it has any:
     *   its text runs concatenated, leaving out only whitespace-only runs that
     *   sit between child elements (layout).
     * - any other key — a child element name, holding that child's
     *   {@link Value}, or an array of them when the name occurs more than once
     *   in this element.
     *
     * Keys are in document order: attributes first, then child names and
     * `"#text"` in order of first appearance. `@` and `#` cannot begin an XML
     * name, so these keys never collide with element names.
     */
    interface Element {
      [key: string]: Value | Value[];
    }

    /**
     * A parsed document in the compact shape: exactly one key, the root
     * element's name. This is also what importing an `.xml` file evaluates to.
     */
    interface Document {
      [rootName: string]: Value;
    }

    // ── tree shape ─────────────────────────────────────────────────────────

    /** An element in the tree {@link parse} returns with `{ compact: false }`. */
    interface Node {
      /** The element name as written, including any namespace prefix (`"soap:Envelope"`). */
      name: string;
      /**
       * Attribute values by name as written, in document order, after
       * attribute-value normalization and with defaults declared in the
       * internal DTD subset applied. Namespace declarations (`xmlns`,
       * `xmlns:*`) are ordinary attributes.
       */
      attributes: Record<string, string>;
      /**
       * The element's content in document order: character data as strings
       * (exact — CDATA sections, character references and internal entities
       * expanded, whitespace untouched, adjacent text merged into one string),
       * child elements, comments and processing instructions. An object here is
       * an element if it has `name`, a comment if it has `comment`, and a
       * processing instruction if it has `target`.
       */
      children: Array<string | Node | Comment | ProcessingInstruction>;
    }

    /** `<!--comment-->` among a {@link Node}'s children. */
    interface Comment {
      comment: string;
    }

    /** `<?target data?>` among a {@link Node}'s children. */
    interface ProcessingInstruction {
      target: string;
      /** The text after the whitespace that follows the target; `""` when there is none. */
      data: string;
    }

    // ── parse ──────────────────────────────────────────────────────────────

    interface ParseOptions {
      /**
       * Selects the shape of the result.
       *
       * - `true` (default): the compact {@link Document} — elements keyed by
       *   name, leaves as strings. The shape for data. It does not keep the
       *   relative order of differently named siblings, where text sat relative
       *   to child elements, comments, or processing instructions.
       * - `false`: the root element as a {@link Node} tree, which keeps all of
       *   those, in document order. The shape for documents.
       *
       * Neither shape represents the XML declaration, the document type
       * declaration, or anything outside the root element.
       *
       * @default true
       */
      compact?: boolean;
    }

    /**
     * Parse an XML 1.0 document.
     *
     * `Bun.XML` is a conforming, non-validating XML processor. The document —
     * including any internal DTD subset — must be well-formed or a
     * `SyntaxError` is thrown; there is no lenient mode. Internal entities are
     * expanded (within an expansion limit), attribute values are normalized,
     * and attribute defaults declared in the internal subset are applied.
     * External DTDs and external entities are never read. Nothing is coerced:
     * every value is a string.
     *
     * `compact` selects a structure; it never alters character data. The text
     * of an element is the same in both shapes — as written, whitespace
     * included. The compact shape only does what having a single `"#text"`
     * forces: an element's text runs are concatenated, and a whitespace-only
     * run between child elements (the document's layout) is left out.
     *
     * A reference to an entity that only an unread external DTD could declare
     * is not an error (XML 1.0 §4.1) and is kept in the text as written
     * (`"&name;"` — indistinguishable afterwards from an escaped `&amp;name;`).
     *
     * A string is parsed as already-decoded text. Bytes (`Buffer`,
     * `TypedArray`, `DataView`, `ArrayBuffer`, `Blob`) are decoded per the XML
     * rules: a byte-order mark or the `encoding` declared in `<?xml ...?>`
     * selects UTF-8, UTF-16, or ISO-8859-1; other encodings throw.
     *
     * @category Utilities
     *
     * @param input The XML document
     * @throws {SyntaxError} If the document is not well-formed, uses an
     * unsupported encoding, or exceeds the entity-expansion limits
     * @throws {RangeError} If elements are nested too deeply
     *
     * @example
     * ```ts
     * import { XML } from "bun";
     *
     * XML.parse(`<order id="A1"><item sku="x">Tea</item><item sku="y">Mug</item><paid/></order>`);
     * // {
     * //   order: {
     * //     "@id": "A1",
     * //     item: [ { "@sku": "x", "#text": "Tea" }, { "@sku": "y", "#text": "Mug" } ],
     * //     paid: "",
     * //   },
     * // }
     *
     * XML.parse(`<p>Hello <b>world</b>!<!-- bye --></p>`, { compact: false });
     * // {
     * //   name: "p",
     * //   attributes: {},
     * //   children: [ "Hello ", { name: "b", attributes: {}, children: ["world"] }, "!", { comment: " bye " } ],
     * // }
     * ```
     */
    function parse(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike | Blob,
      options?: ParseOptions & { compact?: true },
    ): Document;
    function parse(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike | Blob,
      options: ParseOptions & { compact: false },
    ): Node;
    function parse(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike | Blob,
      options?: ParseOptions,
    ): Document | Node;

    // ── stringify ──────────────────────────────────────────────────────────

    /** A value {@link stringify} writes as text: `String(v)`, or the ISO string of a `Date`. */
    type Scalar = string | number | boolean | bigint | Date;

    /**
     * A {@link Node} as {@link stringify} accepts it: `attributes` and
     * `children` may be omitted, scalars may stand where text goes, and
     * `null`/`undefined` entries are skipped.
     */
    interface NodeInput {
      name: string;
      attributes?: { [name: string]: Scalar | null | undefined } | null;
      children?: Array<Scalar | NodeInput | Comment | ProcessingInstruction | null | undefined> | null;
    }

    /**
     * Serialize one element to XML: a {@link NodeInput} tree (any object with a
     * string `name` and a `children` or `attributes` property), or a compact
     * object with exactly one key naming the root element whose value follows
     * the {@link Element} conventions.
     *
     * The result is that element's markup only — no XML declaration and no
     * document type declaration; prepend them as text when writing a file
     * (`'<?xml version="1.0" encoding="UTF-8"?>\n' + XML.stringify(doc)`).
     * Because of that, results can be concatenated inside an enclosing element.
     *
     * The output is well-formed or `stringify` throws. `& < >` are escaped
     * everywhere; `"`, tabs and newlines in attribute values, and carriage
     * returns anywhere, are written as character references so they survive
     * being parsed again. It throws for element, attribute or processing
     * instruction names that are not XML names; for characters XML cannot
     * contain (U+0000, other C0 controls except tab/newline/carriage return,
     * U+FFFE, U+FFFF, unpaired surrogates); for `--` inside a comment or `?>`
     * inside processing-instruction data; for an array at the root or inside
     * another array; for anything but whitespace in the first 10 characters
     * of a `space` string; and for circular structures.
     *
     * Strings, numbers, booleans and bigints become text via `String()`, a
     * `Date` its ISO string; `null` becomes an empty element (or leaves an
     * attribute out); `undefined`, functions and symbols are skipped, as are
     * symbol-keyed, non-enumerable and inherited properties. In the compact
     * shape an array is one element per item and any other object is a child
     * element.
     *
     * `XML.parse(XML.stringify(value))` deep-equals `value` for anything
     * `XML.parse` returned, in either shape.
     *
     * @category Utilities
     *
     * @param value The element to serialize
     * @param replacer Reserved; must be `undefined` or `null`
     * @param space Indentation for element-only content, as in `JSON.stringify`:
     * a number of spaces (at most 10) or a string (its first 10 characters).
     * Those characters are written between elements as is, so they can only
     * be XML whitespace (space, tab, newline, carriage return); anything else
     * throws. An element with any text child is written on one line so
     * character data is unchanged.
     * @returns The XML, or `undefined` if `value` is `undefined`, a function, or a symbol
     *
     * @example
     * ```ts
     * import { XML } from "bun";
     *
     * XML.stringify({ order: { "@id": "A1", item: ["Tea", "Mug"], paid: null } });
     * // '<order id="A1"><item>Tea</item><item>Mug</item><paid/></order>'
     *
     * XML.stringify({ name: "p", attributes: { class: "x" }, children: ["Hi ", { name: "b", children: ["!"] }] }, null, 2);
     * // '<p class="x">Hi <b>!</b></p>'
     * ```
     */
    function stringify(value: NodeInput | Document, replacer?: undefined | null, space?: string | number): string;
    function stringify(value: unknown, replacer?: undefined | null, space?: string | number): string | undefined;
  }

  /**
   * JSONC related APIs
   */
  namespace JSONC {
    /**
     * Parse a JSONC (JSON with Comments) string into a JavaScript value.
     *
     * Supports both single-line (`//`) and block comments (`/* ... *\/`), as well as
     * trailing commas in objects and arrays.
     *
     * @category Utilities
     *
     * @param input The JSONC string to parse
     * @returns A JavaScript value
     * @throws {SyntaxError} If the input is not valid JSONC
     *
     * @example
     * ```js
     * const result = Bun.JSONC.parse(`{
     *   // This is a comment
     *   "name": "my-app",
     *   "version": "1.0.0", // trailing comma is allowed
     * }`);
     * ```
     */
    export function parse(input: string): unknown;
  }

  /**
   * JSONL (JSON Lines) related APIs.
   *
   * Each line of the input is a JSON value.
   */
  namespace JSONL {
    /**
     * The result of `Bun.JSONL.parseChunk`.
     */
    interface ParseChunkResult {
      /** The successfully parsed JSON values. */
      values: unknown[];
      /** How much of the input was consumed. When the input is a string, this is a character offset. When the input is a `TypedArray`, this is a byte offset. Use `input.slice(read)` or `input.subarray(read)` to get the unconsumed remainder. */
      read: number;
      /** `true` if all input was consumed successfully. `false` if the input ends with an incomplete value or a parse error occurred. */
      done: boolean;
      /** A `SyntaxError` if a parse error occurred, otherwise `null`. Values parsed before the error are still available in `values`. */
      error: SyntaxError | null;
    }

    /**
     * Parse a JSONL (JSON Lines) string into an array of JavaScript values.
     *
     * If a parse error occurs and no values were successfully parsed, throws
     * a `SyntaxError`. If values were parsed before the error, returns the
     * successfully parsed values without throwing.
     *
     * Incomplete trailing values (for example, from a partial chunk) are
     * silently ignored.
     *
     * When a `TypedArray` is passed, the bytes are parsed directly without
     * copying if the content is ASCII.
     *
     * @param input The JSONL string or typed array to parse
     * @returns An array of parsed values
     * @throws {SyntaxError} If the input starts with invalid JSON and no values could be parsed
     *
     * @example
     * ```js
     * const items = Bun.JSONL.parse('{"a":1}\n{"b":2}\n');
     * // [{ a: 1 }, { b: 2 }]
     *
     * // From a Uint8Array (zero-copy for ASCII):
     * const buf = new TextEncoder().encode('{"a":1}\n{"b":2}\n');
     * const items = Bun.JSONL.parse(buf);
     * // [{ a: 1 }, { b: 2 }]
     *
     * // Partial results on error after valid values:
     * const partial = Bun.JSONL.parse('{"a":1}\n{bad}\n');
     * // [{ a: 1 }]
     *
     * // Throws when no valid values precede the error:
     * Bun.JSONL.parse('{bad}\n'); // throws SyntaxError
     * ```
     */
    export function parse(input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike): unknown[];

    /**
     * Parse a JSONL chunk, designed for streaming use.
     *
     * Never throws on parse errors. Instead, returns whatever values were
     * successfully parsed along with an `error` property containing the
     * `SyntaxError` (or `null` on success). Use `read` to determine how
     * much input was consumed and `done` to check if all input was parsed.
     *
     * When a `TypedArray` is passed, the bytes are parsed directly without
     * copying if the content is ASCII. Optional `start` and `end` parameters
     * select a window of the input without copying. For typed arrays these
     * are byte offsets and `read` is a byte offset into the original
     * typed array. For strings these are character offsets and `read` is
     * a character offset into the original string.
     *
     * @param input The JSONL string or typed array to parse
     * @param start Offset to start parsing from (bytes for typed arrays, characters for strings, default: 0)
     * @param end Offset to stop parsing at (bytes for typed arrays, characters for strings, default: input length)
     * @returns An object with `values`, `read`, `done`, and `error` properties
     *
     * @example
     * ```js
     * let buffer = new Uint8Array(0);
     * for await (const chunk of stream) {
     *   buffer = Buffer.concat([buffer, chunk]);
     *   const { values, read, error } = Bun.JSONL.parseChunk(buffer);
     *   if (error) throw error;
     *   for (const value of values) handle(value);
     *   buffer = buffer.subarray(read);
     * }
     * ```
     */
    export function parseChunk(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike,
      start?: number,
      end?: number,
    ): ParseChunkResult;
  }

  /**
   * YAML related APIs
   */
  namespace YAML {
    /**
     * Parse a YAML string into a JavaScript value. Every alias (`*name`) of an anchored collection yields the
     * same object, and an alias may refer to a collection that contains it, so the result can be cyclic.
     *
     * @category Utilities
     *
     * @param input The YAML document to parse, as a string or UTF-8 bytes. A `Blob` that is backed by a file, such
     * as `Bun.file()`, throws: pass `await file.text()`.
     * @returns A JavaScript value, or an array of them for a multi-document stream
     *
     * @example
     * ```ts
     * import { YAML } from "bun";
     *
     * console.log(YAML.parse("123")) // 123
     * console.log(YAML.parse("null")) // null
     * console.log(YAML.parse("false")) // false
     * console.log(YAML.parse("abc")) // "abc"
     * console.log(YAML.parse("- abc")) // [ "abc" ]
     * console.log(YAML.parse("abc: def")) // { "abc": "def" }
     * ```
     */
    export function parse(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike | Blob,
    ): unknown;

    /**
     * Convert a JavaScript value into a YAML string. Strings are double quoted if they contain keywords, non-printable or
     * escaped characters, or if a YAML parser would parse them as numbers. Anchors and aliases are inferred from objects, allowing cycles.
     *
     * @category Utilities
     *
     * @param input The JavaScript value to stringify.
     * @param replacer Not supported.
     * @param space A number for how many spaces each level of indentation gets, or a string used as indentation.
     *              Without this parameter, outputs flow-style (single-line) YAML.
     *              With this parameter, outputs block-style (multi-line) YAML.
     *              The number is clamped between 0 and 10, and the first 10 characters of the string are used.
     * @returns A string containing the YAML document.
     *
     * @example
     * ```ts
     * import { YAML } from "bun";
     *
     * const input = {
     *   abc: "def",
     *   num: 123
     * };
     *
     * // Without space - flow style (single-line)
     * console.log(YAML.stringify(input));
     * // {abc: def,num: 123}
     *
     * // With space - block style (multi-line)
     * console.log(YAML.stringify(input, null, 2));
     * // abc: def
     * // num: 123
     *
     * const cycle: Record<string, unknown> = {};
     * cycle.obj = cycle;
     * console.log(YAML.stringify(cycle, null, 2));
     * // &1
     * // obj: *1
     * ```
     */
    export function stringify(input: unknown, replacer?: undefined | null, space?: string | number): string;
  }

  /**
   * Markdown related APIs.
   *
   * Parses and renders markdown with four output modes:
   * - `html()` — render to an HTML string
   * - `ansi()` — render to an ANSI-colored string for terminals
   * - `render()` — render with custom callbacks for each element
   * - `react()` — parse to React-compatible JSX elements
   *
   * Supports GFM extensions (tables, strikethrough, task lists, autolinks) and
   * component overrides to replace default HTML tags with custom components.
   *
   * @example
   * ```tsx
   * // Render markdown to HTML
   * const html = Bun.markdown.html("# Hello **world**");
   * // "<h1>Hello <strong>world</strong></h1>\n"
   *
   * // Render with custom callbacks
   * const ansi = Bun.markdown.render("# Hello **world**", {
   *   heading: (children, { level }) => `\x1b[1m${children}\x1b[0m\n`,
   *   strong: (children) => `\x1b[1m${children}\x1b[22m`,
   *   paragraph: (children) => children + "\n",
   * });
   *
   * // Render as a React component
   * function Markdown({ text }: { text: string }) {
   *   return Bun.markdown.react(text);
   * }
   *
   * // With component overrides
   * const element = Bun.markdown.react("# Hello", { h1: MyHeadingComponent });
   * ```
   */
  namespace markdown {
    /**
     * Options for configuring the markdown parser.
     *
     * By default, GFM extensions (tables, strikethrough, task lists) are enabled.
     */
    interface Options {
      /** Enable GFM tables. Default: `true`. */
      tables?: boolean;
      /** Enable GFM strikethrough (`~~text~~`). Default: `true`. */
      strikethrough?: boolean;
      /** Enable GFM task lists (`- [x] item`). Default: `true`. */
      tasklists?: boolean;
      /** Treat soft line breaks as hard line breaks. Default: `false`. */
      hardSoftBreaks?: boolean;
      /** Enable wiki-style links (`[[target]]` or `[[target|label]]`). Default: `false`. */
      wikiLinks?: boolean;
      /** Enable underline syntax (`__text__` renders as `<u>` instead of `<strong>`). Default: `false`. */
      underline?: boolean;
      /** Enable LaTeX math (`$inline$` and `$$display$$`). Default: `false`. */
      latexMath?: boolean;
      /** Collapse whitespace in text content. Default: `false`. */
      collapseWhitespace?: boolean;
      /** Allow ATX headers without a space after `#`. Default: `false`. */
      permissiveAtxHeaders?: boolean;
      /** Disable indented code blocks. Default: `false`. */
      noIndentedCodeBlocks?: boolean;
      /** Disable HTML blocks. Default: `false`. */
      noHtmlBlocks?: boolean;
      /** Disable inline HTML spans. Default: `false`. */
      noHtmlSpans?: boolean;
      /**
       * Enable the GFM tag filter, which replaces `<` with `&lt;` for disallowed
       * HTML tags (e.g. `<script>`, `<style>`, `<iframe>`). Default: `false`.
       */
      tagFilter?: boolean;
      /**
       * Enable autolinks. Pass `true` to enable all autolink types (URL, WWW, email),
       * or an object to enable individually.
       *
       * @example
       * ```ts
       * // Enable all autolinks
       * { autolinks: true }
       * // Enable only URL and email autolinks
       * { autolinks: { url: true, email: true } }
       * ```
       */
      autolinks?: boolean | { url?: boolean; www?: boolean; email?: boolean };
      /**
       * Configure heading IDs and autolink headings. Pass `true` to enable both
       * heading IDs and autolink headings, or an object to configure individually.
       *
       * @example
       * ```ts
       * // Enable both heading IDs and autolink headings
       * { headings: true }
       * // Enable only heading IDs
       * { headings: { ids: true } }
       * ```
       */
      headings?: boolean | { ids?: boolean; autolink?: boolean };
    }

    /** A component that accepts props `P`: a function, class, or HTML tag name. */
    type Component<P = {}> = string | ((props: P) => any) | (new (props: P) => any);

    interface ChildrenProps {
      children: import("./jsx.d.ts").JSX.Element[];
    }
    interface HeadingProps extends ChildrenProps {
      /** Heading ID slug. Set when `headings: { ids: true }` is enabled. */
      id?: string;
    }
    interface OrderedListProps extends ChildrenProps {
      /** The start number. */
      start: number;
    }
    interface ListItemProps extends ChildrenProps {
      /** Task list checked state. Set for `- [x]` / `- [ ]` items. */
      checked?: boolean;
    }
    interface CodeBlockProps extends ChildrenProps {
      /** The info-string language (e.g. `"js"`). */
      language?: string;
    }
    interface CellProps extends ChildrenProps {
      /** Column alignment. */
      align?: "left" | "center" | "right";
    }
    interface LinkProps extends ChildrenProps {
      /** Link URL. */
      href: string;
      /** Link title attribute. */
      title?: string;
    }
    interface ImageProps {
      /** Image URL. */
      src: string;
      /** Alt text. */
      alt?: string;
      /** Image title attribute. */
      title?: string;
    }

    /**
     * Component overrides for `react()`.
     *
     * Replace default HTML tags with custom React components. Each override
     * receives the same props the default element would get.
     *
     * @example
     * ```tsx
     * function Code({ language, children }: { language?: string; children: React.ReactNode }) {
     *   return <pre data-language={language}><code>{children}</code></pre>;
     * }
     * Bun.markdown.react(text, { pre: Code });
     * ```
     */
    interface ComponentOverrides {
      h1?: Component<HeadingProps>;
      h2?: Component<HeadingProps>;
      h3?: Component<HeadingProps>;
      h4?: Component<HeadingProps>;
      h5?: Component<HeadingProps>;
      h6?: Component<HeadingProps>;
      p?: Component<ChildrenProps>;
      blockquote?: Component<ChildrenProps>;
      ul?: Component<ChildrenProps>;
      ol?: Component<OrderedListProps>;
      li?: Component<ListItemProps>;
      pre?: Component<CodeBlockProps>;
      hr?: Component<{}>;
      html?: Component<ChildrenProps>;
      table?: Component<ChildrenProps>;
      thead?: Component<ChildrenProps>;
      tbody?: Component<ChildrenProps>;
      tr?: Component<ChildrenProps>;
      th?: Component<CellProps>;
      td?: Component<CellProps>;
      em?: Component<ChildrenProps>;
      strong?: Component<ChildrenProps>;
      a?: Component<LinkProps>;
      img?: Component<ImageProps>;
      code?: Component<ChildrenProps>;
      del?: Component<ChildrenProps>;
      math?: Component<ChildrenProps>;
      u?: Component<ChildrenProps>;
      br?: Component<{}>;
    }

    /** Meta passed to the `heading` callback. */
    interface HeadingMeta {
      /** Heading level (1–6). */
      level: number;
      /** Heading ID slug. Set when `headings: { ids: true }` is enabled. */
      id?: string;
    }

    /** Meta passed to the `code` callback. */
    interface CodeBlockMeta {
      /** The info-string language (e.g. `"js"`). */
      language?: string;
    }

    /** Meta passed to the `list` callback. */
    interface ListMeta {
      /** Whether this is an ordered list. */
      ordered: boolean;
      /** The start number for ordered lists. */
      start?: number;
      /** Nesting depth. `0` for a top-level list, `1` for a list inside a list item, etc. */
      depth: number;
    }

    /** Meta passed to the `listItem` callback. */
    interface ListItemMeta {
      /** 0-based index of this item within its parent list. */
      index: number;
      /** Nesting depth of the parent list. `0` for items in a top-level list. */
      depth: number;
      /** Whether the parent list is ordered. */
      ordered: boolean;
      /** The start number of the parent list (only set when `ordered` is true). */
      start?: number;
      /** Task list checked state. Set for `- [x]` / `- [ ]` items. */
      checked?: boolean;
    }

    /** Meta passed to `th` and `td` callbacks. */
    interface CellMeta {
      /** Column alignment. */
      align?: "left" | "center" | "right";
    }

    /** Meta passed to the `link` callback. */
    interface LinkMeta {
      /** Link URL. */
      href: string;
      /** Link title attribute. */
      title?: string;
    }

    /** Meta passed to the `image` callback. */
    interface ImageMeta {
      /** Image URL. */
      src: string;
      /** Image title attribute. */
      title?: string;
    }

    /**
     * Callbacks for `render()`. Each callback receives the accumulated children
     * as a string and optional metadata, and returns a string.
     *
     * Return `null` or `undefined` to omit the element from the output.
     * If no callback is registered for an element, its children pass through unchanged.
     */
    interface RenderCallbacks {
      /** Heading (level 1–6). `id` is set when `headings: { ids: true }` is enabled. */
      heading?: (children: string, meta: HeadingMeta) => string | null | undefined;
      /** Paragraph. */
      paragraph?: (children: string) => string | null | undefined;
      /** Blockquote. */
      blockquote?: (children: string) => string | null | undefined;
      /** Code block. `meta.language` is the info-string (e.g. `"js"`). Only passed for fenced code blocks with a language. */
      code?: (children: string, meta?: CodeBlockMeta) => string | null | undefined;
      /** Ordered or unordered list. `start` is the first item number for ordered lists. */
      list?: (children: string, meta: ListMeta) => string | null | undefined;
      /** List item. `meta` always includes `{index, depth, ordered}`. `meta.start` is set for ordered lists; `meta.checked` is set for task list items. */
      listItem?: (children: string, meta: ListItemMeta) => string | null | undefined;
      /** Horizontal rule. */
      hr?: (children: string) => string | null | undefined;
      /** Table. */
      table?: (children: string) => string | null | undefined;
      /** Table head. */
      thead?: (children: string) => string | null | undefined;
      /** Table body. */
      tbody?: (children: string) => string | null | undefined;
      /** Table row. */
      tr?: (children: string) => string | null | undefined;
      /** Table header cell. `meta.align` is set when column alignment is specified. */
      th?: (children: string, meta?: CellMeta) => string | null | undefined;
      /** Table data cell. `meta.align` is set when column alignment is specified. */
      td?: (children: string, meta?: CellMeta) => string | null | undefined;
      /** Raw HTML content. */
      html?: (children: string) => string | null | undefined;
      /** Strong emphasis (`**text**`). */
      strong?: (children: string) => string | null | undefined;
      /** Emphasis (`*text*`). */
      emphasis?: (children: string) => string | null | undefined;
      /** Link. `href` is the URL, `title` is the optional title attribute. */
      link?: (children: string, meta: LinkMeta) => string | null | undefined;
      /** Image. `src` is the URL, `title` is the optional title attribute. */
      image?: (children: string, meta: ImageMeta) => string | null | undefined;
      /** Inline code (`` `code` ``). */
      codespan?: (children: string) => string | null | undefined;
      /** Strikethrough (`~~text~~`). */
      strikethrough?: (children: string) => string | null | undefined;
      /** Plain text content. */
      text?: (text: string) => string | null | undefined;
    }

    /** Options for `react()` — parser options and element symbol configuration. */
    interface ReactOptions extends Options {
      /**
       * Which `$$typeof` symbol to use on the generated elements.
       * - `19` (default): `Symbol.for('react.transitional.element')`
       * - `18`: `Symbol.for('react.element')` — use this for React 18 and older
       */
      reactVersion?: 18 | 19;
    }

    /**
     * Render markdown to an HTML string.
     *
     * @param input The markdown string or buffer to render
     * @param options Parser options
     * @returns An HTML string
     *
     * @example
     * ```ts
     * const html = Bun.markdown.html("# Hello **world**");
     * // "<h1>Hello <strong>world</strong></h1>\n"
     *
     * // With options
     * const html = Bun.markdown.html("## Hello", { headings: { ids: true } });
     * // '<h2 id="hello">Hello</h2>\n'
     * ```
     */
    export function html(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike,
      options?: Options,
    ): string;

    /**
     * Theme for ANSI terminal rendering.
     */
    export interface AnsiTheme {
      /**
       * Emit ANSI color + styling escape sequences. When `false`, the
       * renderer falls back to plain ASCII chrome (no box drawing,
       * no emoji, no escape codes).
       * @default true
       */
      colors?: boolean;
      /**
       * Emit OSC 8 hyperlinks (clickable links in modern terminals).
       * When `false`, links render as `text (url)`.
       * @default false
       */
      hyperlinks?: boolean;
      /**
       * True when the terminal background is light. Affects the color
       * palette chosen for inline code backgrounds. Defaults to
       * detecting from the `COLORFGBG` environment variable.
       */
      light?: boolean;
      /**
       * Line width used for word-wrapping paragraphs and headings and
       * for the horizontal rule. Pass `0` to disable wrapping.
       * @default 80
       */
      columns?: number;
      /**
       * Inline images using the Kitty Graphics Protocol when the `src`
       * resolves to a local file on disk. Falls through to the text alt
       * for remote URLs. Supported by Kitty, WezTerm, and Ghostty.
       * @default false
       */
      kittyGraphics?: boolean;
    }

    /**
     * Render markdown to an ANSI-colored terminal string.
     *
     * Supports headings, lists, tables, inline styles, syntax-highlighted
     * code blocks, links, images, and blockquotes. By default, enables all
     * GFM extensions plus wikilinks, underline, and LaTeX math.
     *
     * @param input The markdown string or buffer to render
     * @param theme Optional theme overrides
     * @returns An ANSI-colored string
     *
     * @example
     * ```ts
     * const out = Bun.markdown.ansi("# Hello\n\n**bold** and *italic*\n");
     * process.stdout.write(out);
     *
     * // Plain text, no escape codes
     * const plain = Bun.markdown.ansi("# Hello", { colors: false });
     *
     * // Enable clickable OSC 8 hyperlinks
     * const linked = Bun.markdown.ansi("[docs](https://bun.com)", {
     *   hyperlinks: true,
     * });
     *
     * // Inline images via Kitty Graphics Protocol
     * const withImg = Bun.markdown.ansi("![alt](./logo.png)", {
     *   kittyGraphics: true,
     * });
     *
     * // Custom width
     * const wrapped = Bun.markdown.ansi(longText, { columns: 60 });
     * ```
     */
    export function ansi(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike,
      theme?: AnsiTheme,
    ): string;

    /**
     * Render markdown with custom JavaScript callbacks for each element.
     *
     * Each callback receives the accumulated children as a string and optional
     * metadata, and returns a string. Return `null` or `undefined` to omit
     * an element. If no callback is registered, children pass through unchanged.
     *
     * Parser options are passed as a separate third argument.
     *
     * @param input The markdown string to render
     * @param callbacks Callbacks for each element type
     * @param options Parser options
     * @returns The accumulated string output
     *
     * @example
     * ```ts
     * // Custom HTML with classes
     * const html = Bun.markdown.render("# Title\n\nHello **world**", {
     *   heading: (children, { level }) => `<h${level} class="title">${children}</h${level}>`,
     *   paragraph: (children) => `<p>${children}</p>`,
     *   strong: (children) => `<b>${children}</b>`,
     * });
     *
     * // ANSI terminal output
     * const ansi = Bun.markdown.render("# Hello\n\n**bold**", {
     *   heading: (children) => `\x1b[1;4m${children}\x1b[0m\n`,
     *   paragraph: (children) => children + "\n",
     *   strong: (children) => `\x1b[1m${children}\x1b[22m`,
     * });
     *
     * // With parser options as third argument
     * const text = Bun.markdown.render("Visit www.example.com", {
     *   link: (children, { href }) => `[${children}](${href})`,
     *   paragraph: (children) => children,
     * }, { autolinks: true });
     * ```
     */
    export function render(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike,
      callbacks?: RenderCallbacks,
      options?: Options,
    ): string;

    /**
     * Render markdown to React JSX elements.
     *
     * Returns a React Fragment containing the parsed markdown as children.
     * Can be returned directly from a component or passed to `renderToString()`.
     *
     * Override any HTML element with a custom component by passing it in the
     * second argument, keyed by tag name. Custom components receive the same props
     * the default elements would (e.g. `href` for links, `language` for code blocks).
     *
     * Parser options (including `reactVersion`) are passed as a separate third argument.
     * Uses `Symbol.for('react.transitional.element')` by default (React 19).
     * Pass `reactVersion: 18` for React 18 and older.
     *
     * @param input The markdown string or buffer to parse
     * @param components Component overrides keyed by HTML tag name
     * @param options Parser options and element symbol configuration
     * @returns A React Fragment element containing the parsed markdown
     *
     * @example
     * ```tsx
     * // Use directly as a component return value
     * function Markdown({ text }: { text: string }) {
     *   return Bun.markdown.react(text);
     * }
     *
     * // Server-side rendering
     * import { renderToString } from "react-dom/server";
     * const html = renderToString(Bun.markdown.react("# Hello **world**"));
     *
     * // Custom components receive element props
     * function Code({ language, children }: { language?: string; children: React.ReactNode }) {
     *   return <pre data-language={language}><code>{children}</code></pre>;
     * }
     * function Link({ href, children }: { href: string; children: React.ReactNode }) {
     *   return <a href={href} target="_blank">{children}</a>;
     * }
     * const el = Bun.markdown.react(text, { pre: Code, a: Link });
     *
     * // For React 18 and older
     * const el18 = Bun.markdown.react(text, undefined, { reactVersion: 18 });
     * ```
     */
    export function react(
      input: string | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike,
      components?: ComponentOverrides,
      options?: ReactOptions,
    ): import("./jsx.d.ts").JSX.Element;
  }

  /**
   * JSON5 related APIs
   */
  namespace JSON5 {
    /**
     * Parse a JSON5 string into a JavaScript value.
     *
     * JSON5 is a superset of JSON based on ECMAScript 5.1 that supports
     * comments, trailing commas, unquoted keys, single-quoted strings,
     * hex numbers, `Infinity`, `NaN`, and more.
     *
     * @category Utilities
     *
     * @param input The JSON5 string to parse
     * @returns A JavaScript value
     *
     * @example
     * ```ts
     * import { JSON5 } from "bun";
     *
     * const result = JSON5.parse(`{
     *   // This is a comment
     *   name: 'my-app',
     *   version: '1.0.0', // trailing comma is allowed
     *   hex: 0xDEADbeef,
     *   half: .5,
     *   infinity: Infinity,
     * }`);
     * ```
     */
    export function parse(input: string): unknown;

    /**
     * Convert a JavaScript value into a JSON5 string. Object keys that are
     * valid identifiers are unquoted, strings use double quotes, `Infinity`
     * and `NaN` are represented as literals, and indented output includes
     * trailing commas.
     *
     * @category Utilities
     *
     * @param input The JavaScript value to stringify.
     * @param replacer Not supported.
     * @param space A number for how many spaces each level of indentation gets, or a string used as indentation.
     *              The number is clamped between 0 and 10, and the first 10 characters of the string are used.
     * @returns A JSON5 string, or `undefined` if the input is `undefined`, a function, or a symbol.
     *
     * @example
     * ```ts
     * import { JSON5 } from "bun";
     *
     * console.log(JSON5.stringify({ a: 1, b: "two" }));
     * // {a:1,b:"two"}
     *
     * console.log(JSON5.stringify({ a: 1, b: 2 }, null, 2));
     * // {
     * //   a: 1,
     * //   b: 2,
     * // }
     * ```
     */
    export function stringify(input: unknown, replacer?: undefined | null, space?: string | number): string | undefined;
  }

  /**
   * Synchronously resolve a `moduleId` as though it were imported from `parent`
   *
   * On failure, throws a `ResolveMessage`
   */
  function resolveSync(moduleId: string, parent: string): string;

  /**
   * Resolve a `moduleId` as though it were imported from `parent`
   *
   * On failure, throws a `ResolveMessage`
   *
   * Use {@link resolveSync} instead. This async version has no performance benefit; it exists for future-proofing.
   */
  function resolve(moduleId: string, parent: string): Promise<string>;

  /**
   * Use the fastest syscalls available to copy from `input` into `destination`.
   *
   * If `destination` exists, it must be a regular file or symlink to a file. If `destination`'s directory does not exist, it is created by default.
   *
   * An existing file is overwritten in place and truncated to the new length. It keeps its inode and hard links, and
   * it keeps its permissions unless `mode` sets them. A file descriptor destination (a number or `Bun.file(fd)`) is
   * written at its current position and is not truncated.
   *
   * The write is not atomic: concurrent writers to one path can interleave. For an atomic replace, write to a
   * temporary path and `rename()` it over the destination. Writes to one path that overlap are not ordered either:
   * an earlier write can finish after a later one. Start a write to a path after the previous write to it settles.
   *
   * @category File System
   *
   * @param destination The file, file path, or file descriptor to write to
   * @param input The data to copy into `destination`
   * @param options Options for the write
   *
   * @returns A promise that resolves with the number of bytes written.
   */
  function write(
    destination: BunFile | S3File | PathLike | number,
    input: Blob | NodeJS.TypedArray | ArrayBufferLike | string | BlobPart[] | Archive | ReadableStream,
    options?: {
      /**
       * The permissions of the destination file, for example `0o600`.
       *
       * `mode` takes effect when `input` is a `BunFile`: the destination gets
       * exactly this mode, whether Bun creates it or it already exists. When
       * `input` is a `ReadableStream`, Bun uses `mode` only to create a file
       * that does not exist, and the process umask applies.
       *
       * `mode` has no effect when `input` is a string, a `TypedArray`, an
       * `ArrayBuffer`, an `Archive`, or a `Blob` that holds data.
       */
      mode?: number | undefined;
      /**
       * If `true`, create the parent directory if it doesn't exist.
       *
       * If `false`, the write throws an error when the directory doesn't exist.
       *
       * @default true
       */
      createPath?: boolean | undefined;
    },
  ): Promise<number>;

  /**
   * Persist a {@link Response} or {@link Request} body to disk. The body is
   * streamed into the file as it arrives.
   *
   * @param destination The file or file descriptor to write to. A
   * `Bun.file(path)` that doesn't exist is created. One that exists is
   * overwritten, and truncated if `input` is smaller. A file descriptor (a
   * number or `Bun.file(fd)`) is written at its current position and is not
   * truncated.
   * @param input The `Response` or `Request` whose body is written
   * @param options Options for the write
   *
   * @returns A promise that resolves with the number of bytes written.
   */
  function write(
    destination: BunFile | number,
    input: Response | Request,
    options?: {
      /**
       * If `true`, create the parent directory if it doesn't exist.
       *
       * If `false`, the write throws an error when the directory doesn't exist.
       *
       * @default true
       */
      createPath?: boolean | undefined;
    },
  ): Promise<number>;

  /**
   * Persist a {@link Response} or {@link Request} body to disk. The body is
   * streamed into the file as it arrives.
   *
   * @param destinationPath The file path to write to. If the file doesn't
   * exist, it is created; if it does, it is overwritten. If `input` is
   * smaller than the existing file, the file is truncated.
   * @param input The `Response` or `Request` whose body is written
   * @returns A promise that resolves with the number of bytes written.
   */
  function write(
    destinationPath: PathLike,
    input: Response | Request,
    options?: {
      /**
       * If `true`, create the parent directory if it doesn't exist.
       *
       * If `false`, the write throws an error when the directory doesn't exist.
       *
       * @default true
       */
      createPath?: boolean | undefined;
    },
  ): Promise<number>;

  /**
   * Use the fastest syscalls available to copy from `input` into `destination`.
   *
   * If `destination` exists, it must be a regular file or symlink to a file.
   *
   * On Linux, this uses `copy_file_range`.
   *
   * On macOS, when the destination doesn't already exist, this uses
   * [`clonefile()`](https://www.manpagez.com/man/2/clonefile/) and falls
   * back to [`fcopyfile()`](https://www.manpagez.com/man/2/fcopyfile/).
   *
   * @param destination The file or file descriptor to write to. A
   * `Bun.file(path)` that doesn't exist is created. One that exists is
   * overwritten, and truncated if `input` is smaller. A file descriptor (a
   * number or `Bun.file(fd)`) is written at its current position and is not
   * truncated.
   * @param input The file to copy from
   * @returns A promise that resolves with the number of bytes written.
   */

  function write(
    destination: BunFile | number,
    input: BunFile,
    options?: {
      /**
       * Set the file permissions of the destination when it is created or overwritten.
       *
       * Must be a valid Unix permission mode (0 to 0o777 / 511 in decimal).
       * If omitted, defaults to the system default based on umask (typically 0o644).
       *
       * @throws {RangeError} If the mode is outside the valid range (0 to 0o777).
       *
       * @example
       * ```ts
       * await Bun.write(Bun.file("./secret.txt"), Bun.file("./source.txt"), { mode: 0o600 });
       * ```
       */
      mode?: number | undefined;
      /**
       * If `true`, create the parent directory if it doesn't exist.
       *
       * If `false`, the write throws an error when the directory doesn't exist.
       *
       * @default true
       */
      createPath?: boolean | undefined;
    },
  ): Promise<number>;

  /**
   * Use the fastest syscalls available to copy from `input` into `destination`.
   *
   * If `destination` exists, it must be a regular file or symlink to a file.
   *
   * On Linux, this uses `copy_file_range`.
   *
   * On macOS, when the destination doesn't already exist, this uses
   * [`clonefile()`](https://www.manpagez.com/man/2/clonefile/) and falls
   * back to [`fcopyfile()`](https://www.manpagez.com/man/2/fcopyfile/).
   *
   * @param destinationPath The file path to write to. If the file doesn't
   * exist, it is created; if it does, it is overwritten. If `input` is
   * smaller than the existing file, the file is truncated.
   * @param input The file to copy from
   * @returns A promise that resolves with the number of bytes written.
   */
  function write(
    destinationPath: PathLike,
    input: BunFile,
    options?: {
      /**
       * Set the file permissions of the destination when it is created or overwritten.
       *
       * Must be a valid Unix permission mode (0 to 0o777 / 511 in decimal).
       * If omitted, defaults to the system default based on umask (typically 0o644).
       *
       * @throws {RangeError} If the mode is outside the valid range (0 to 0o777).
       *
       * @example
       * ```ts
       * await Bun.write("./secret.txt", Bun.file("./source.txt"), { mode: 0o600 });
       * ```
       */
      mode?: number | undefined;
      /**
       * If `true`, create the parent directory if it doesn't exist.
       *
       * If `false`, the write throws an error when the directory doesn't exist.
       *
       * @default true
       */
      createPath?: boolean | undefined;
    },
  ): Promise<number>;

  /**
   * An `Error` from a failed system call, with optional `errno`, `code`,
   * `path`, and `syscall` properties.
   */
  interface SystemError extends Error {
    errno?: number | undefined;
    code?: string | undefined;
    path?: string | undefined;
    syscall?: string | undefined;
  }

  /**
   * Concatenate an array of typed arrays into a single `ArrayBuffer`.
   *
   * About 30% faster than allocating an `ArrayBuffer` and copying each chunk
   * into it yourself: the total length is known up front, so Bun can copy into
   * uninitialized memory.
   *
   * If you want a `Uint8Array` instead, consider `Buffer.concat`.
   *
   * @param buffers An array of typed arrays to concatenate.
   * @returns An `ArrayBuffer` with the data from all the buffers.
   */
  function concatArrayBuffers(buffers: Array<ArrayBufferView | ArrayBufferLike>, maxLength?: number): ArrayBuffer;
  function concatArrayBuffers(
    buffers: Array<ArrayBufferView | ArrayBufferLike>,
    maxLength: number,
    asUint8Array: false,
  ): ArrayBuffer;
  function concatArrayBuffers(
    buffers: Array<ArrayBufferView | ArrayBufferLike>,
    maxLength: number,
    asUint8Array: true,
  ): Uint8Array<ArrayBuffer>;

  /**
   * Consume all data from a {@link ReadableStream} until it closes or errors,
   * concatenating the chunks into a single {@link ArrayBuffer}.
   *
   * Each chunk must be a TypedArray or an ArrayBuffer. If you need to support
   * chunks of different types, consider {@link readableStreamToBlob}.
   *
   * @param stream The stream to consume.
   * @returns A promise that resolves with the concatenated chunks as an `ArrayBuffer`.
   */
  function readableStreamToArrayBuffer(stream: ReadableStream<ArrayBufferView | ArrayBufferLike>): Promise<ArrayBuffer>;

  /**
   * Consume all data from a {@link ReadableStream} until it closes or errors.
   *
   * Reads the multipart or URL-encoded form data into a {@link FormData} object.
   *
   * @param stream The stream to consume.
   * @param multipartBoundaryExcludingDashes Optional boundary to use for multipart form data. If none is provided, assumes it is a URL-encoded form.
   * @returns A promise that resolves with the data encoded into a {@link FormData} object.
   *
   * @example
   * **Multipart form data example**
   * ```ts
   * // without dashes
   * const boundary = "WebKitFormBoundary" + Math.random().toString(16).slice(2);
   *
   * const stream = getStreamFromSomewhere() // ...
   * const formData = await Bun.readableStreamToFormData(stream, boundary);
   * formData.get("foo"); // "bar"
   * ```
   *
   * **URL-encoded form data example**
   * ```ts
   * const stream = new Response("hello=123").body;
   * const formData = await Bun.readableStreamToFormData(stream);
   * formData.get("hello"); // "123"
   * ```
   */
  function readableStreamToFormData(
    stream: ReadableStream<string | NodeJS.TypedArray | ArrayBufferView>,
    multipartBoundaryExcludingDashes?: string | NodeJS.TypedArray | ArrayBufferView,
  ): Promise<FormData>;

  /**
   * Consume all data from a {@link ReadableStream} until it closes or errors.
   *
   * @param stream The stream to consume
   * @returns A promise that resolves with the chunks as an array
   */
  function readableStreamToArray<T>(stream: ReadableStream<T>): Promise<T[]>;

  /**
   * Consumes all data from a {@link ReadableStream} until it closes or errors.
   *
   * Concatenates the chunks into a single {@link Uint8Array}.
   *
   * Each chunk must be a TypedArray or an ArrayBuffer. If you need to support
   * chunks of different types, consider {@link readableStreamToBlob}.
   *
   * @param stream The stream to consume.
   * @returns A promise that resolves with the concatenated chunks as a {@link Uint8Array}.
   *
   * @deprecated Use {@link ReadableStream.bytes}
   */
  function readableStreamToBytes(
    stream: ReadableStream<ArrayBufferView | ArrayBufferLike>,
  ): Promise<Uint8Array<ArrayBuffer>>;

  /**
   * Consumes all data from a {@link ReadableStream} until it closes or errors.
   *
   * Concatenates the chunks into a single {@link Blob}.
   *
   * @param stream The stream to consume.
   * @returns A promise that resolves with the concatenated chunks as a {@link Blob}.
   *
   * @deprecated Use {@link ReadableStream.blob}
   */
  function readableStreamToBlob(stream: ReadableStream): Promise<Blob>;

  /**
   * Consumes all data from a {@link ReadableStream} until it closes or errors.
   *
   * Concatenates the chunks into a single string. Each chunk must be a TypedArray or an ArrayBuffer. If you need to support chunks of different types, consider {@link readableStreamToBlob}.
   *
   * @param stream The stream to consume.
   * @returns A promise that resolves with the concatenated chunks as a {@link String}.
   *
   * @deprecated Use {@link ReadableStream.text}
   */
  function readableStreamToText(stream: ReadableStream): Promise<string>;

  /**
   * Consumes all data from a {@link ReadableStream} until it closes or errors.
   *
   * Concatenates the chunks into a single string and parses it as JSON. Each chunk must be a TypedArray or an ArrayBuffer. If you need to support chunks of different types, consider {@link readableStreamToBlob}.
   *
   * @param stream The stream to consume.
   * @returns A promise that resolves with the concatenated chunks parsed as JSON.
   *
   * @deprecated Use {@link ReadableStream.json}
   */
  function readableStreamToJSON(stream: ReadableStream): Promise<any>;

  /**
   * Escape the following characters in a string:
   *
   * - `"` becomes `"&quot;"`
   * - `&` becomes `"&amp;"`
   * - `'` becomes `"&#x27;"`
   * - `<` becomes `"&lt;"`
   * - `>` becomes `"&gt;"`
   *
   * This function is optimized for large input. On an M1X, it processes 480 MB/s -
   * 20 GB/s, depending on how much data is being escaped and whether there is non-ASCII
   * text.
   *
   * Non-string types are converted to a string before escaping.
   *
   * @category Security
   */
  function escapeHTML(input: string | object | number | boolean | bigint): string;

  /**
   * Convert a filesystem path to a file:// URL.
   *
   * @param path The path to convert.
   * @returns A {@link URL} with the file:// scheme.
   *
   * @category File System
   *
   * @example
   * ```js
   * const url = Bun.pathToFileURL("/foo/bar.txt");
   * console.log(url.href); // "file:///foo/bar.txt"
   * ```
   *
   * Internally, this function uses WebKit's URL API to
   * convert the path to a file:// URL.
   */
  function pathToFileURL(path: string): URL;

  /**
   * Extract the value from the Promise in the same tick of the event loop
   */
  function peek<T = undefined>(promise: T | Promise<T>): Promise<T> | T;
  namespace peek {
    /**
     * Read a promise's state without awaiting it: `"pending"`, `"fulfilled"`, or `"rejected"`.
     */
    function status<T = undefined>(promise: T | Promise<T>): "pending" | "fulfilled" | "rejected";
  }

  /**
   * Convert a {@link URL} to a filesystem path.
   *
   * @param url The URL to convert.
   * @returns A filesystem path.
   * @throws If `url` is not a valid URL.
   *
   * @category File System
   *
   * @example
   * ```js
   * const path = Bun.fileURLToPath(new URL("file:///foo/bar.txt"));
   * console.log(path); // "/foo/bar.txt"
   * ```
   */
  function fileURLToPath(url: URL | string): string;

  /**
   * Fast incremental writer that becomes an {@link ArrayBuffer} on end().
   */
  class ArrayBufferSink {
    start(options?: {
      asUint8Array?: boolean;
      /**
       * Preallocate an internal buffer of this size.
       * This can significantly improve performance when the chunk size is small.
       */
      highWaterMark?: number;
      /**
       * On {@link ArrayBufferSink.flush}, return the written data as a `Uint8Array`.
       * Writes restart from the beginning of the buffer.
       */
      stream?: boolean;
    }): void;

    write(chunk: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer): number;
    /**
     * Flush the internal buffer.
     *
     * - If {@link ArrayBufferSink.start} was passed a `stream` option, this returns an `ArrayBuffer`.
     * - If it was passed a `stream` option and `asUint8Array`, this returns a `Uint8Array`.
     * - Otherwise, this returns the number of bytes written since the last flush.
     *
     * This API might change later to separate Uint8ArraySink and ArrayBufferSink.
     */
    flush(): number | Uint8Array<ArrayBuffer> | ArrayBuffer;
    end(): ArrayBuffer | Uint8Array<ArrayBuffer>;
  }

  /** DNS-related APIs */
  namespace dns {
    /**
     * Look up the IP address for a hostname
     *
     * Uses non-blocking APIs by default
     *
     * @param hostname The hostname to lookup
     * @param options Options for the lookup
     *
     * @example
     * ## Basic usage
     * ```js
     * const [{ address }] = await Bun.dns.lookup('example.com');
     * ```
     *
     * ## Filter results to IPv4
     * ```js
     * import { dns } from 'bun';
     * const [{ address }] = await dns.lookup('example.com', {family: 4});
     * console.log(address); // "123.122.22.126"
     * ```
     *
     * ## Filter results to IPv6
     * ```js
     * import { dns } from 'bun';
     * const [{ address }] = await dns.lookup('example.com', {family: 6});
     * console.log(address); // "2001:db8::1"
     * ```
     *
     * ## DNS resolver client
     *
     * Bun supports three DNS resolvers:
     * - `c-ares` - Uses Bun's own asynchronous resolver, which is modeled on the c-ares library. This is the default on Linux.
     * - `system` - Uses the system's non-blocking DNS resolver API if available, falls back to `getaddrinfo`. This is the default on macOS and the same as `getaddrinfo` on Linux.
     * - `getaddrinfo` - Uses the POSIX standard `getaddrinfo` function. Causes performance issues under concurrent loads.
     *
     * To customize the DNS resolver, pass a `backend` option to `dns.lookup`:
     * ```js
     * import { dns } from 'bun';
     * const [{ address }] = await dns.lookup('example.com', {backend: 'getaddrinfo'});
     * console.log(address); // "19.42.52.62"
     * ```
     */
    function lookup(
      hostname: string,
      options?: {
        /**
         * Limit results to either IPv4, IPv6, or both
         */
        family?: 4 | 6 | 0 | "IPv4" | "IPv6" | "any";
        /**
         * Limit results to either UDP or TCP
         */
        socketType?: "udp" | "tcp";
        flags?: number;
        port?: number;

        /**
         * The DNS resolver implementation to use
         *
         * Defaults to `"c-ares"` on Linux and `"system"` on macOS. This default
         * may change in a future version of Bun if c-ares is not reliable
         * enough.
         *
         * On macOS, `system` uses the builtin macOS [non-blocking DNS
         * resolution
         * API](https://opensource.apple.com/source/Libinfo/Libinfo-222.1/lookup.subproj/netdb_async.h.auto.html).
         *
         * On Linux, `system` is the same as `getaddrinfo`.
         *
         * `c-ares` is more performant on Linux in some high concurrency
         * situations, but it lacks support for mDNS (`*.local`,
         * `*.localhost` domains) along with some other advanced features. If
         * you run into issues using `c-ares`, try `system`. If the
         * hostname ends with `.local` or `.localhost`, or the system's
         * configuration names no name server, Bun automatically uses
         * `system` instead of `c-ares`.
         *
         * [`getaddrinfo`](https://man7.org/linux/man-pages/man3/getaddrinfo.3.html)
         * is the POSIX standard function for blocking DNS resolution. Bun runs
         * it on a limited number of threads of its own, so slow lookups can
         * hold up other lookups, but not other I/O.
         *
         * On macOS, `"getaddrinfo"` shouldn't be necessary because
         * `"system"` uses the same API underneath (except non-blocking).
         *
         * On Windows, `GetAddrInfoW` runs on the same threads. It is used by
         * default, and when specifying backends "system", "libc", or "getaddrinfo".
         */
        backend?: "libc" | "c-ares" | "system" | "getaddrinfo";
      },
    ): Promise<DNSLookup[]>;

    interface TlsaRecord {
      certUsage: number;
      selector: number;
      match: number;
      data: ArrayBuffer;
    }

    /** What {@link dns.resolve} returns for each record type */
    interface Records {
      A: import("node:dns").RecordWithTtl[];
      AAAA: import("node:dns").RecordWithTtl[];
      ANY: Array<import("node:dns").AnyRecord | (TlsaRecord & { type: "TLSA" })>;
      CAA: import("node:dns").CaaRecord[];
      CNAME: string[];
      MX: import("node:dns").MxRecord[];
      NAPTR: import("node:dns").NaptrRecord[];
      NS: string[];
      PTR: string[];
      SOA: import("node:dns").SoaRecord;
      SRV: import("node:dns").SrvRecord[];
      TLSA: TlsaRecord[];
      /** The strings of each record, decoded as UTF-8 */
      TXT: string[][];
    }

    /**
     * Ask the name servers for the records of `hostname`
     *
     * The `code` of an error is that of `node:dns` with `DNS_` in front, such as `"DNS_ENOTFOUND"`.
     *
     * @param hostname The name to ask for
     * @param rrtype The record type. Default is `"A"`.
     *
     * @example
     * ```js
     * import { dns } from 'bun';
     * console.log(await dns.resolve('example.com', 'MX'));
     * // [{ exchange: "mail.example.com", priority: 10 }]
     * ```
     */
    function resolve<Type extends keyof Records = "A">(hostname: string, rrtype?: Type): Promise<Records[Type]>;

    /**
     * Ask the name servers for all records of `hostname`. Many servers answer with some of them or none.
     * See {@link dns.resolve}.
     */
    function resolveAny(hostname: string): Promise<Records["ANY"]>;
    /**
     * Ask the name servers for the `CAA` records of `hostname`. See {@link dns.resolve}.
     */
    function resolveCaa(hostname: string): Promise<Records["CAA"]>;
    /**
     * Ask the name servers for the `CNAME` record of `hostname`. See {@link dns.resolve}.
     */
    function resolveCname(hostname: string): Promise<Records["CNAME"]>;
    /**
     * Ask the name servers for the `MX` records of `hostname`. See {@link dns.resolve}.
     */
    function resolveMx(hostname: string): Promise<Records["MX"]>;
    /**
     * Ask the name servers for the `NAPTR` records of `hostname`. See {@link dns.resolve}.
     */
    function resolveNaptr(hostname: string): Promise<Records["NAPTR"]>;
    /**
     * Ask the name servers for the `NS` records of `hostname`. See {@link dns.resolve}.
     */
    function resolveNs(hostname: string): Promise<Records["NS"]>;
    /**
     * Ask the name servers for the `PTR` records of `hostname`. See {@link dns.resolve}.
     */
    function resolvePtr(hostname: string): Promise<Records["PTR"]>;
    /**
     * Ask the name servers for the `SOA` record of `hostname`. See {@link dns.resolve}.
     */
    function resolveSoa(hostname: string): Promise<Records["SOA"]>;
    /**
     * Ask the name servers for the `SRV` records of `hostname`. See {@link dns.resolve}.
     */
    function resolveSrv(hostname: string): Promise<Records["SRV"]>;
    /**
     * Ask the name servers for the `TLSA` records of `hostname`. See {@link dns.resolve}.
     */
    function resolveTlsa(hostname: string): Promise<Records["TLSA"]>;
    /**
     * Ask the name servers for the `TXT` records of `hostname`. See {@link dns.resolve}.
     */
    function resolveTxt(hostname: string): Promise<Records["TXT"]>;

    /**
     * Look up the host names of an IPv4 or IPv6 address
     */
    function reverse(ip: string): Promise<string[]>;

    /**
     * Look up the host name of an address and the service name of a port, without blocking a thread
     *
     * @example
     * ```js
     * import { dns } from 'bun';
     * console.log(await dns.lookupService('127.0.0.1', 22)); // ["localhost", "ssh"]
     * ```
     */
    function lookupService(address: string, port: number): Promise<[hostname: string, service: string | undefined]>;

    /**
     * The name servers in use, such as `"1.1.1.1"` or `"[::1]:5353"`. `node:dns` uses the same ones.
     */
    function getServers(): string[];

    /**
     * Replace the name servers, for `node:dns` too
     *
     * @example
     * ```js
     * import { dns } from 'bun';
     * dns.setServers([[4, '1.1.1.1', 53], [6, '2606:4700:4700::1111', 53]]);
     * ```
     */
    function setServers(servers: ReadonlyArray<[family: 4 | 6, address: string, port?: number]>): void;

    /**
     * **Experimental API**
     *
     * Prefetch a hostname so that later `fetch()` and `Bun.connect()` calls
     * can skip the DNS lookup.
     *
     * @param hostname The hostname to prefetch
     * @param port The port to prefetch. Default is 443. Port helps distinguish between IPv6 vs IPv4-only connections.
     *
     * @example
     * ```js
     * import { dns } from 'bun';
     * dns.prefetch('example.com');
     * // ... something expensive
     * await fetch('https://example.com');
     * ```
     */
    function prefetch(hostname: string, port?: number): void;

    /**
     * **Experimental API**
     */
    function getCacheStats(): {
      /**
       * The number of times a cached DNS entry that was already resolved was used.
       */
      cacheHitsCompleted: number;
      cacheHitsInflight: number;
      cacheMisses: number;
      size: number;
      errors: number;
      totalCount: number;
    };

    const ADDRCONFIG: number;
    const ALL: number;
    const V4MAPPED: number;
  }

  interface DNSLookup {
    /**
     * The IP address of the host as a string in IPv4 or IPv6 format.
     *
     * @example "127.0.0.1"
     * @example "192.168.0.1"
     * @example "2001:4860:4860::8888"
     */
    address: string;
    family: 4 | 6;

    /**
     * Time to live in seconds
     *
     * Only supported when using the `c-ares` DNS resolver via "backend" option
     * to {@link dns.lookup}. Otherwise, it's 0.
     */
    ttl: number;
  }

  interface FileBlob extends BunFile {}
  /**
   * [`Blob`](https://developer.mozilla.org/en-US/docs/Web/API/Blob) powered by the fastest system calls available for operating on files.
   *
   * This Blob is lazy: it does no work until you read from it.
   *
   * - `size` is not valid until the contents of the file are read at least once.
   * - `type` is auto-set based on the file extension when possible
   *
   * @category File System
   *
   * @example
   * ```js
   * const file = Bun.file("./hello.json");
   * console.log(file.type); // "application/json"
   * console.log(await file.text()); // '{"hello":"world"}'
   * ```
   *
   * @example
   * ```js
   * await Bun.write(
   *   Bun.file("./hello.txt"),
   *   "Hello, world!"
   * );
   * ```
   */
  interface BunFile extends Blob {
    /**
     * Offset any operation on the file starting at `begin` and ending at `end`. `end` is relative to 0
     *
     * Similar to [`TypedArray.subarray`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/TypedArray/subarray). Does not copy the file, open the file, or modify the file.
     *
     * If `begin` > 0, {@link Bun.write()} is slower on macOS
     *
     * @param begin - start offset in bytes
     * @param end - absolute offset in bytes (relative to 0)
     * @param contentType - MIME type for the new BunFile
     */
    slice(begin?: number, end?: number, contentType?: string): BunFile;

    /**
     * Offset any operation on the file starting at `begin`
     *
     * Similar to [`TypedArray.subarray`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/TypedArray/subarray). Does not copy the file, open the file, or modify the file.
     *
     * If `begin` > 0, {@link Bun.write}() is slower on macOS
     *
     * @param begin - start offset in bytes
     * @param contentType - MIME type for the new BunFile
     */
    slice(begin?: number, contentType?: string): BunFile;

    /**
     * Slice the file from the beginning to the end, optionally with a new MIME type.
     *
     * @param contentType - MIME type for the new BunFile
     */
    slice(contentType?: string): BunFile;

    /**
     * Incremental writer for files and pipes.
     *
     * For a path-backed `BunFile`, this opens the file immediately and creates
     * it if it does not exist (the parent directory must exist). Writes start
     * at the beginning of the file. There is no append mode: to append, open
     * the file with `fs.openSync(path, "a")` and call `Bun.file(fd).writer()`.
     * The writer does not close a file descriptor that you passed in.
     *
     * @example
     * ```ts
     * const writer = Bun.file("output.txt").writer();
     * writer.write("hello\n");
     * await writer.end();
     * ```
     */
    writer(options?: { highWaterMark?: number }): FileSink;

    // TODO
    // readonly readable: ReadableStream<Uint8Array>;
    // readonly writable: WritableStream<Uint8Array>;

    /**
     * A UNIX timestamp indicating when the file was last modified.
     */
    lastModified: number;
    /**
     * The name or path of the file, as specified in the constructor.
     */
    readonly name?: string;

    /**
     * Does the file exist?
     *
     * This returns true for regular files and FIFOs. It returns false for
     * directories. A race condition can occur where the file is deleted or
     * renamed after this is called but before you open it.
     *
     * This does a system call to check if the file exists, which can be
     * slow.
     *
     * If using this in an HTTP server, it's faster to instead use `return new
     * Response(Bun.file(path))` and then an `error` handler to handle
     * exceptions.
     *
     * Instead of checking for a file's existence and then performing the
     * operation, it is faster to just perform the operation and handle the
     * error.
     *
     * For empty Blob, this always returns true.
     */
    exists(): Promise<boolean>;

    /**
     * Write data to the file. This is equivalent to using {@link Bun.write} with a {@link BunFile}.
     * @param data - The data to write.
     * @param options - The options to use for the write.
     */
    write(
      data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer | Request | Response | BunFile | ReadableStream,
      options?: {
        /**
         * If `true`, create the parent directory if it doesn't exist.
         *
         * If `false`, the write rejects when the directory doesn't exist.
         *
         * @default true
         */
        createPath?: boolean | undefined;
        /**
         * Set the MIME type of this `BunFile`: the value of its `type`
         * property, and the `Content-Type` of a `Response` made from the file.
         * The file on disk does not record it. An empty string, or a string
         * with a character outside U+0020 to U+007E, is ignored.
         */
        type?: string | undefined;
      },
    ): Promise<number>;

    /**
     * Deletes the file.
     */
    unlink(): Promise<void>;

    /**
     * Deletes the file (same as unlink)
     */
    delete(): Promise<void>;

    /**
     *  Provides useful information about the file.
     */
    stat(): Promise<import("node:fs").Stats>;
  }

  type CSRFAlgorithm = "blake2b256" | "blake2b512" | "sha256" | "sha384" | "sha512" | "sha512-256";

  interface CSRFGenerateOptions {
    /**
     * The number of milliseconds until the token expires. 0 means the token never expires.
     * @default 24 * 60 * 60 * 1000 (24 hours)
     */
    expiresIn?: number;

    /**
     * The encoding of the token.
     * @default "base64url"
     */
    encoding?: "base64" | "base64url" | "hex";

    /**
     * The algorithm to use for the token.
     * @default "sha256"
     */
    algorithm?: CSRFAlgorithm;

    /**
     * Binds the token to the requesting principal (session ID, user ID, or
     * equivalent). A token generated with a `sessionId` only verifies when the
     * same `sessionId` is supplied to `verify()`. Without it, any token issued
     * under the same secret validates for every user.
     */
    sessionId?: string;
  }

  interface CSRFVerifyOptions {
    /**
     * The secret to use for the token. If not provided, Bun generates a random default secret in memory and uses it.
     */
    secret?: string;

    /**
     * The encoding of the token.
     * @default "base64url"
     */
    encoding?: "base64" | "base64url" | "hex";

    /**
     * The algorithm to use for the token.
     * @default "sha256"
     */
    algorithm?: CSRFAlgorithm;

    /**
     * The number of milliseconds until the token expires. 0 means the token never expires.
     * @default 24 * 60 * 60 * 1000 (24 hours)
     */
    maxAge?: number;

    /**
     * The principal (session ID, user ID, or equivalent) the token must be
     * bound to. A token generated with a `sessionId` only verifies when the
     * same `sessionId` is supplied here; a token generated without one only
     * verifies when this option is omitted.
     */
    sessionId?: string;
  }

  /**
   * Generate and verify CSRF tokens
   *
   * @category Security
   */
  namespace CSRF {
    /**
     * Generate a CSRF token.
     * @param secret The secret to use for the token. If not provided, Bun generates a random default secret in memory and uses it.
     * @param options The options for the token.
     * @returns The generated token.
     */
    function generate(secret?: string, options?: CSRFGenerateOptions): string;

    /**
     * Verify a CSRF token.
     * @param token The token to verify.
     * @param options The options for the token.
     * @returns True if the token is valid, false otherwise.
     */
    function verify(token: string, options?: CSRFVerifyOptions): boolean;
  }

  /**
   *   Use macros as regular imports.
   *   @example
   *   ```
   *   {
   *     "react-relay": {
   *       "graphql": "bun-macro-relay/bun-macro-relay.tsx"
   *     }
   *   }
   *  ```
   */
  type MacroMap = Record<string, Record<string, string>>;

  /**
   * Hash a string or array buffer using Wyhash
   *
   * This is not a cryptographic hash function.
   * @param data The data to hash.
   * @param seed The seed to use.
   */
  const hash: ((data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => bigint) &
    Hash;

  interface Hash {
    wyhash: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => bigint;
    adler32: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer) => number;
    crc32: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => number;
    cityHash32: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer) => number;
    cityHash64: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => bigint;
    xxHash32: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => number;
    xxHash64: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => bigint;
    xxHash3: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => bigint;
    murmur32v3: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => number;
    murmur32v2: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => number;
    murmur64v2: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => bigint;
    rapidhash: (data: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer, seed?: number | bigint) => bigint;
  }

  type JavaScriptLoader = "jsx" | "js" | "ts" | "tsx";

  /**
   * Fast deep-equality check two objects.
   *
   * This also powers expect().toEqual in `bun:test`
   */
  function deepEquals(
    a: any,
    b: any,
    /** @default false */
    strict?: boolean,
  ): boolean;

  /**
   * Returns true if all properties in the subset exist in the
   * other and have equal values.
   *
   * This also powers expect().toMatchObject in `bun:test`
   */
  function deepMatch(subset: unknown, a: unknown): boolean;

  /**
   * tsconfig.json options supported by Bun
   */
  interface TSConfig {
    extends?: string;
    compilerOptions?: {
      paths?: Record<string, string[]>;
      baseUrl?: string;
      /** "preserve" is not supported yet */
      jsx?: "preserve" | "react" | "react-jsx" | "react-jsxdev";
      jsxFactory?: string;
      jsxFragmentFactory?: string;
      jsxImportSource?: string;
      experimentalDecorators?: boolean;
      emitDecoratorMetadata?: boolean;
      useDefineForClassFields?: boolean;
      importsNotUsedAsValues?: "remove" | "preserve" | "error";
      /** moduleSuffixes is not supported yet */
      moduleSuffixes?: any;
    };
  }

  interface TranspilerOptions {
    /**
     * Replace key with value. Value must be a JSON string.
     * @example
     *  ```
     *  { "process.env.NODE_ENV": "\"production\"" }
     * ```
     */
    define?: Record<string, string>;

    /**
     * The loader used when `transform`, `transformSync`, and `scan` are not
     * given one.
     *
     * @default "jsx"
     */
    loader?: JavaScriptLoader;

    /**  What platform are we targeting? This may affect how import and/or require is used */
    /**  @example "browser" */
    target?: Target;

    /**
     *  TSConfig.json file as stringified JSON or an object
     *  Use this to set a custom JSX factory, fragment, or import source
     *  For example, if you want to use Preact instead of React. Or if you want to use Emotion.
     */
    tsconfig?: string | TSConfig;

    /**
     *    Replace an import statement with a macro.
     *
     *    This removes the import statement from the final output
     *    and replaces any function calls or template strings with the result returned by the macro
     *
     *    @example
     *    ```json
     *    {
     *        "react-relay": {
     *            "graphql": "bun-macro-relay"
     *        }
     *    }
     *    ```
     *
     *    Code that calls `graphql` is replaced with the result of the macro.
     *
     *    ```js
     *    import {graphql} from "react-relay";
     *
     *    // Input:
     *    const query = graphql`
     *        query {
     *            ... on User {
     *                id
     *            }
     *        }
     *    }`;
     *    ```
     *
     *    Will be replaced with:
     *
     *    ```js
     *    import UserQuery from "./UserQuery.graphql";
     *    const query = UserQuery;
     *    ```
     */
    macro?: MacroMap;

    autoImportJSX?: boolean;
    allowBunRuntime?: boolean;
    exports?: {
      eliminate?: string[];
      replace?: Record<string, string>;
    };
    treeShaking?: boolean;
    trimUnusedImports?: boolean;
    jsxOptimizationInline?: boolean;

    /**
     * **Experimental**
     *
     * Minify whitespace and comments from the output.
     */
    minifyWhitespace?: boolean;
    /**
     * **Experimental**
     *
     * Enabled by default, use this to disable dead code elimination.
     *
     * Some other transpiler options may still do some specific dead code elimination.
     */
    deadCodeElimination?: boolean;

    /**
     * This does two things:
     * 1. `const` declarations to primitive types (excluding Object/Array) at the top of a scope before any `let` or `var` declarations are inlined into their usages.
     * 2. `let` and `const` declarations only used once are inlined into their usages.
     *
     * JavaScript engines typically do these optimizations internally, however
     * it might only happen much later in the compilation pipeline, after code
     * has been executed many many times.
     *
     * This typically shrinks the output size of code, but it might increase
     * it in some cases. Do your own benchmarks.
     */
    inline?: boolean;

    /**
     * @default "warn"
     */
    logLevel?: "verbose" | "debug" | "info" | "warn" | "error";

    /**
     * Enable REPL mode transforms:
     * - Wraps top-level inputs that appear to be object literals (inputs starting with '{' without trailing ';') in parentheses
     * - Hoists all declarations as var for REPL persistence across vm.runInContext calls
     * - Wraps last expression in { __proto__: null, value: expr } for result capture
     * - Wraps code in sync/async IIFE to avoid parentheses around object literals
     *
     * @default false
     */
    replMode?: boolean;
  }

  /**
   * Quickly transpile TypeScript, JSX, or JS to modern JavaScript.
   *
   * @example
   * ```js
   * const transpiler = new Bun.Transpiler();
   * transpiler.transformSync(`
   *   const App = () => <div>Hello World</div>;
   * export default App;
   * `);
   * // This outputs:
   * const output = `
   * const App = () => jsx("div", {
   *   children: "Hello World"
   * }, undefined, false, undefined, this);
   * export default App;
   * `
   * ```
   */

  class Transpiler {
    constructor(options?: TranspilerOptions);

    /**
     * Transpile code from TypeScript or JSX into valid JavaScript.
     * This function does not resolve imports.
     * @param code The code to transpile
     * @param loader The loader for `code`. Defaults to the `loader` passed to
     * the constructor, which defaults to `"jsx"`.
     */
    transform(code: Bun.StringOrBuffer, loader?: JavaScriptLoader): Promise<string>;
    /**
     * Transpile code from TypeScript or JSX into valid JavaScript.
     * This function does not resolve imports.
     * @param code The code to transpile
     * @param loader The loader for `code`
     * @param ctx An object to pass to macros
     */
    transformSync(code: Bun.StringOrBuffer, loader: JavaScriptLoader, ctx: object): string;
    /**
     * Transpile code from TypeScript or JSX into valid JavaScript.
     * This function does not resolve imports.
     * @param code The code to transpile
     * @param ctx An object to pass to macros. They receive a copy, as if by `structuredClone()`
     */
    transformSync(code: Bun.StringOrBuffer, ctx: object): string;

    /**
     * Transpile code from TypeScript or JSX into valid JavaScript.
     * This function does not resolve imports.
     * @param code The code to transpile
     * @param loader The loader for `code`. Defaults to the `loader` passed to
     * the constructor, which defaults to `"jsx"`.
     */
    transformSync(code: Bun.StringOrBuffer, loader?: JavaScriptLoader): string;

    /**
     * Get a list of import paths and paths from a TypeScript, JSX, TSX, or JavaScript file.
     * @param code The code to scan
     * @example
     * ```js
     * const {imports, exports} = transpiler.scan(`
     * import {foo} from "baz";
     * export const hello = "hi!";
     * `);
     *
     * console.log(imports); // ["baz"]
     * console.log(exports); // ["hello"]
     * ```
     */
    scan(code: Bun.StringOrBuffer): { exports: string[]; imports: Import[] };

    /**
     *  Get a list of import paths from a TypeScript, JSX, TSX, or JavaScript file.
     * @param code The code to scan
     * @example
     * ```js
     * const imports = transpiler.scanImports(`
     * import {foo} from "baz";
     * import type {FooType} from "bar";
     * import type {DogeType} from "wolf";
     * `);
     *
     * console.log(imports); // ["baz"]
     * ```
     * This is a fast path which performs less work than `scan`.
     */
    scanImports(code: Bun.StringOrBuffer): Import[];
  }

  type ImportKind =
    | "import-statement"
    | "require-call"
    | "require-resolve"
    | "dynamic-import"
    | "import-rule"
    | "url-token"
    | "composes-from"
    | "internal"
    | "entry-point-run"
    | "entry-point-build";

  interface Import {
    path: string;
    kind: ImportKind;
  }

  namespace Build {
    type Architecture = "x64" | "arm64" | "aarch64";
    type Libc = "glibc" | "musl";
    type SIMD = "baseline" | "modern";
    type CompileTarget =
      | `bun-darwin-${Architecture}`
      | `bun-darwin-${Architecture}-${SIMD}`
      | `bun-linux-${Architecture}`
      | `bun-linux-${Architecture}-${Libc}`
      | `bun-linux-${Architecture}-${SIMD}`
      | `bun-linux-${Architecture}-${SIMD}-${Libc}`
      | `bun-windows-${Architecture}`
      | `bun-windows-x64-${SIMD}`;
    /**
     * The name of a feature of Bun that `compile.trim.allow` keeps in an executable and
     * `compile.trim.remove` takes out of it.
     *
     * @see https://bun.com/docs/compiler/size#feature-names
     */
    type TrimFeature =
      | "cli"
      | "lint"
      | "fmt"
      | "check"
      | "install"
      | "aot"
      | "repl"
      | "create"
      | "upgrade"
      | "run"
      | "spawn"
      | "execve"
      | "reload"
      | "open-in-editor"
      | "process-kill"
      | "process-report"
      | "dialogs"
      | "ipc"
      | "native-code"
      | "jit"
      | "interpreter"
      | "bundler"
      | "macros"
      | "test"
      | "inspector"
      | "profiler"
      | "source-maps"
      | "image"
      | "archive"
      | "sqlite"
      | "sql"
      | "redis"
      | "s3"
      | "html-rewriter"
      | "ffi"
      | "native-addons"
      | "webassembly"
      | "shell"
      | "webview"
      | "fetch"
      | "serve"
      | "bun-info"
      | "sockets"
      | "dns"
      | "http2"
      | "http3"
      | "bundled-root-certs"
      | "websocket"
      | "udp"
      | "worker"
      | "node-vm"
      | "node-crypto"
      | "web-crypto"
      | "password"
      | "brotli"
      | "intl"
      | "intl-segmenter"
      | "temporal"
      | "bun-jsc"
      | "serialize"
      | "shadow-realm"
      | "module-graph"
      | "mmap"
      | "alloc-unsafe"
      | "plugin"
      | "fs-router"
      | "terminal"
      | "cron"
      | "secrets"
      | "markdown"
      | "yaml"
      | "toml"
      | "json5"
      | "jsonc"
      | "jsonl"
      | "xml"
      | "glob"
      | "semver"
      | "diff"
      | "color"
      | "cookie"
      | "csrf"
      | "hash"
      | "crypto-hasher"
      | "url-pattern";
  }

  /**
   * @see [Bun.build API docs](https://bun.com/docs/bundler#api)
   */
  interface BuildConfig {
    /**
     * Enable code splitting
     */
    splitting?: boolean;

    /**
     * With `splitting` and `target: "bun"`, every `require()` of a bundled ES
     * module is a chunk boundary too. The call stays synchronous: it is
     * emitted as `import.meta.require("./chunk-…js")` and the chunk is
     * evaluated when the call runs, so a `require()` inside a function that
     * never runs costs nothing at startup. Set to `false` to keep such
     * modules inlined in the calling chunk. No effect for other targets.
     *
     * @default true
     */
    splitRequire?: boolean;

    /**
     * With `splitting`, chunks that are always loaded together are folded
     * into one (for example, code shared by an entry point and a module it
     * `import()`s lives in the entry point's chunk). This option additionally
     * folds chunks whose combined source size is below this many bytes and
     * whose modules have no top-level side effects into a chunk loaded by a
     * superset of their importers, so fewer modules are loaded at runtime.
     * Nothing lazy becomes eager and no side effect runs earlier; the chunk
     * that absorbs a folded chunk exports the symbols other chunks import
     * from it. Requires `splitting: true`. CLI: `--min-chunk-size`. For browser
     * builds, where every chunk is a request, 16384 is a good value.
     * Nothing folds into an entry point without `[hash]` in its name.
     *
     * @default 0 (disabled)
     */
    minChunkSize?: number;

    /**
     * With `splitting` and `target: "browser"`, HTML entrypoints get a
     * `<link rel="modulepreload">` for every chunk their script statically
     * imports, and each `import()` first adds one for every chunk its target
     * statically imports, so a chunk's dependencies download in parallel
     * instead of one import depth per round trip. CLI: `--no-module-preload`.
     *
     * @default true
     */
    modulePreload?: boolean;

    /**
     * List of entrypoints, usually file paths
     */
    entrypoints: string[];

    /**
     * @default "browser"
     */
    target?: Target; // default: "browser"

    /**
     * The oldest browsers to compile CSS for. Bun rewrites the CSS features
     * that one of them lacks (nesting, `oklch()`, media query ranges, ...) and
     * keeps the others as written. It has no effect on JavaScript.
     *
     * Each entry is `chrome`, `edge`, `firefox`, `ie`, `ios`, `opera` or
     * `safari` followed by a version, `es2015` to `es2023`, or `esnext`. A
     * string can hold several entries, separated by commas. `esnext` names no
     * browser, so on its own it turns the rewriting off. Any other entry throws.
     *
     * CLI: `--css-target`
     *
     * @default ["chrome111", "edge111", "firefox114", "ios16.4", "safari16.4"] for `target: "browser"`, otherwise `"esnext"`
     *
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ["./app.css"],
     *   cssTarget: ["chrome120", "firefox121", "safari17.2"],
     * });
     * ```
     */
    cssTarget?: string | string[] | undefined;

    /**
     * Output module format. Top-level await is only supported for `"esm"`.
     *
     * Can be:
     * - `"esm"`
     * - `"cjs"` (**experimental**)
     * - `"iife"` (**experimental**)
     *
     * @default "esm"
     */
    format?:
      /**
       * ECMAScript Module format
       */
      | "esm"
      /**
       * CommonJS format
       * **Experimental**
       */
      | "cjs"
      /**
       * IIFE format
       * **Experimental**
       */
      | "iife";
    /**
     * Output file name templates. Tokens: `[dir]`, `[name]`, `[ext]`,
     * `[target]`, and `[hash]` (8 characters of the content hash, more when
     * two outputs would otherwise share a name) or `[hash9]`…`[hash13]` for a
     * wider minimum.
     *
     * @default { entry: "[dir]/[name].[ext]", chunk: "./chunk-[hash].[ext]", asset: "./[name]-[hash].[ext]" }
     */
    naming?:
      | string
      | {
          chunk?: string;
          entry?: string;
          asset?: string;
        };
    root?: string; // project root
    plugins?: BunPlugin[];
    // manifest?: boolean; // whether to return manifest
    external?: string[];
    /**
     * Control whether dynamic `import()`, `require()`, or `require.resolve()` specifiers (non-literal
     * arguments like `` `./locales/${lang}.json` ``) are allowed to pass through
     * to runtime without being bundled.
     *
     * - `["*"]` (default) — allow all dynamic specifiers
     * - `[]` — fail the build on any dynamic specifier
     * - `["./locales/*.json", ...]` — allow only specifiers whose static
     *   template parts match one of these glob patterns
     *
     * Add `""` to the list to allow fully opaque specifiers like `import(fn())`.
     *
     * @default ["*"]
     */
    allowUnresolved?: string[];
    packages?: "bundle" | "external";
    publicPath?: string;
    define?: Record<string, string>;
    // origin?: string; // e.g. http://mydomain.com
    loader?: { [k in string]: Loader };
    /**
     * Specifies if and how to generate source maps.
     *
     * - `"none"` - No source maps are generated
     * - `"linked"` - A separate `*.ext.map` file is generated alongside each
     *   `*.ext` file. A `//# sourceMappingURL` comment is added to the output
     *   file to link the two. Requires `outdir` to be set.
     * - `"inline"` - an inline source map is appended to the output file.
     * - `"external"` - Generate a separate source map file for each input file.
     *   No `//# sourceMappingURL` comment is added to the output file.
     *
     * `true` and `false` are aliases for `"inline"` and `"none"`, respectively.
     *
     * @default "none"
     *
     * @see {@link outdir} required for `"linked"` maps
     * @see {@link publicPath} to customize the base url of linked source maps
     */
    sourcemap?: "none" | "linked" | "inline" | "external" | boolean;

    /**
     * Follow the `sourceMappingURL` comment of each input file, so that the generated
     * {@link sourcemap} points to the original source. Reading the maps makes the build slower.
     *
     * Equivalent to `--input-sourcemaps` in `bun build`.
     *
     * @default false
     */
    inputSourcemaps?: boolean;

    /**
     * package.json `exports` conditions used when resolving imports
     *
     * Equivalent to `--conditions` in `bun build` or `bun run`.
     *
     * https://nodejs.org/api/packages.html#exports
     */
    conditions?: Array<string> | string;

    /**
     * Controls how environment variables are handled during bundling.
     *
     * Can be one of:
     * - `"inline"`: Injects environment variables into the bundled output by converting `process.env.FOO`
     *   references to string literals containing the actual environment variable values
     * - `"disable"`: Disables environment variable injection entirely. When `target` is `"bun"` or `"node"`,
     *   Bun also keeps `process.env.NODE_ENV` and `process.env.BUN_ENV` as written, and the bundle reads them
     *   when it runs. In a bundle that a browser loads, Bun still replaces both with the mode of the build:
     *   the `BUN_ENV` or `NODE_ENV` of the build process, or `"development"`.
     * - A string ending in `*`: Inlines environment variables that match the given prefix.
     *   For example, `"MY_PUBLIC_*"` only includes env vars starting with "MY_PUBLIC_"
     *
     * @example
     * ```ts
     * Bun.build({
     *   env: "MY_PUBLIC_*",
     *   entrypoints: ["src/index.ts"],
     * })
     * ```
     */
    env?: "inline" | "disable" | `${string}*`;

    /**
     * Build for development (`true`) or for production (`false`), whatever `NODE_ENV` is. This chooses
     * the value of `process.env.NODE_ENV` and the JSX runtime. It doesn't change `minify`. `env` still
     * inlines the other variables, apart from those that `define` replaces.
     *
     * Equivalent CLI flag: `--development`
     *
     * @default false with `compile.aot`, unless `define` sets `process.env.NODE_ENV` to `"development"`.
     * Otherwise `NODE_ENV` chooses.
     */
    development?: boolean;

    /**
     * Whether to enable minification.
     *
     * Use `true`/`false` to enable/disable `whitespace`, `syntax` and `identifiers`. Alternatively,
     * you can pass an object for granular control over certain minifications.
     *
     * @default false
     */
    minify?:
      | boolean
      | {
          whitespace?: boolean;
          syntax?: boolean;
          identifiers?: boolean;
          /**
           * Also rewrite branches, loops and calls, and inline constants across files. Implies `syntax`.
           *
           * This changes what `fn.toString()` returns, which can break libraries that
           * read it, so `minify: true` does not enable it.
           *
           * @default false
           */
          restructure?: boolean;
          /** Preserve the `.name` of functions and classes that minifying or bundling renames. */
          keepNames?: boolean;
        };

    /**
     * Ignore dead code elimination/tree-shaking annotations such as @__PURE__ and package.json
     * "sideEffects" fields. This should only be used as a temporary workaround for incorrect
     * annotations in libraries.
     */
    ignoreDCEAnnotations?: boolean;

    /**
     * Use the path of a symlink instead of the real path of its target, like
     * `--preserve-symlinks` in Node.js. Imports are resolved from where the link is.
     *
     * @default false
     */
    preserveSymlinks?: boolean;

    /**
     * Force emitting @__PURE__ annotations even if minify.whitespace is true.
     */
    emitDCEAnnotations?: boolean;

    /**
     * Give bundled module namespace objects (`import * as ns`, `export * as ns`)
     * a setter per export, so assigning `ns.foo = value` is silently accepted
     * (reads still return the module's binding). When `false`, namespace objects
     * are getter-only, and assigning to one throws in strict mode like a real
     * module namespace object.
     *
     * @deprecated This exists for backwards compatibility with Bun 1.4 and
     * earlier, and will be removed (behaving as `false`) in a future release.
     * @default false
     */
    deprecatedNamespaceObjectSetters?: boolean;

    /**
     * Whether to enable tree-shaking (removal of unreferenced top-level
     * declarations and unused exports). Defaults to `true`. Set to `false` to
     * keep dead code in the output for debugging or test fixtures.
     */
    treeShaking?: boolean;

    // jsx?:
    //   | "automatic"
    //   | "classic"
    //   | /* later: "preserve" */ {
    //       runtime?: "automatic" | "classic"; // later: "preserve"
    //       /** Only works when runtime=classic */
    //       factory?: string; // default: "React.createElement"
    //       /** Only works when runtime=classic */
    //       fragment?: string; // default: "React.Fragment"
    //       /** Only works when runtime=automatic */
    //       importSource?: string; // default: "react"
    //     };

    /**
     * Generate bytecode for the output. This can dramatically improve cold
     * start times, but makes the final output larger and slightly increases
     * memory usage.
     *
     * - CommonJS: works with or without `compile: true`
     * - ESM: requires `compile: true`
     *
     * Without an explicit `format`, defaults to CommonJS.
     *
     * Must be `target: "bun"`
     * @default false
     */
    bytecode?: boolean;

    /**
     * How many levels of nested functions to compile to bytecode ahead of time.
     * `0` compiles only each module's top-level code; nested functions past the
     * limit are compiled from source when first called. Lower values make the
     * bytecode smaller at the cost of some startup work.
     *
     * Must be a non-negative integer. Only used when `bytecode: true`.
     * @default undefined (all nested functions)
     */
    bytecodeDepth?: number;

    /**
     * Build-time optimizations for `bytecode` builds.
     */
    optimize?: {
      /**
       * Run JavaScriptCore's build-time optimization passes over the generated
       * bytecode. Only used when `bytecode: true`.
       * @default true
       */
      bytecode?: boolean;
    };

    /**
     * Add a banner to the bundled code such as "use client";
     */
    banner?: string;

    /**
     * Add a footer to the bundled code such as a comment block like
     *
     * `// made with bun!`
     */
    footer?: string;

    /**
     * Where to use absolute instead of relative paths.
     *
     * - `"code"`: the file names in the generated code
     * - `"metafile"`: the inputs and outputs in the metafile
     * - `"log"`: no effect, the location of a message is always absolute
     */
    absPaths?: Array<"code" | "log" | "metafile">;

    /**
     * Break lines soon after they reach this many bytes. Lines can still be longer.
     *
     * @default 0 (no limit)
     */
    lineLimit?: number;

    /**
     * Where to put legal comments: those that start with `//!` or `/*!`, or contain `@license` or `@preserve`.
     *
     * - `"none"`: remove them
     * - `"inline"`: keep them in place
     * - `"eof"`: move them to the end of the file, without duplicates
     * - `"linked"`: move them to a `.LEGAL.txt` file and link to it with a comment
     * - `"external"`: move them to a `.LEGAL.txt` file
     *
     * By default, `//!` and `/*!` comments stay in place and the others are removed.
     */
    legalComments?: "none" | "inline" | "eof" | "linked" | "external";

    /**
     * Allow output files to overwrite input files, without a warning or an error.
     *
     * @default false
     */
    allowOverwrite?: boolean;

    /**
     * Drop function calls to matching property accesses.
     */
    drop?: string[];

    /**
     * Remove every labeled statement that has one of these labels.
     */
    dropLabels?: string[];

    /**
     * Enable feature flags for dead-code elimination via `import { feature } from "bun:bundle"`.
     *
     * When `feature("FLAG_NAME")` is called, it returns `true` if FLAG_NAME is in this array,
     * or `false` otherwise. This enables static dead-code elimination at bundle time.
     *
     * Equivalent to the CLI `--feature` flag.
     *
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ['./src/index.ts'],
     *   features: ['FEATURE_A', 'FEATURE_B'],
     * });
     * ```
     */
    features?: string[];

    /**
     * List of package names whose barrel files (re-export index files) should
     * be optimized. When a named import comes from one of these packages,
     * only the submodules actually used are parsed — unused re-exports are
     * skipped entirely.
     *
     * This is also enabled automatically for any package with
     * `"sideEffects": false` in its `package.json`.
     *
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ['./app.ts'],
     *   optimizeImports: ['antd', '@mui/material', 'lodash-es'],
     * });
     * ```
     */
    optimizeImports?: string[];

    /**
     * Type check the entrypoints and everything they import, like `bun check`.
     * Equivalent to `--check` in the CLI.
     *
     * A type error fails the build like any other build error: nothing is
     * written, and each error is a {@link BuildMessage} whose message starts
     * with TypeScript's error code.
     *
     * The compiler options come from the `tsconfig.json` of the project, or
     * from the file that `tsconfig` names. The check also uses the `conditions`
     * and the `loader` of the build.
     *
     * An object also turns the check on, and sets its options.
     *
     * @default false
     *
     * @example
     * ```ts
     * const result = await Bun.build({
     *   entrypoints: ['./src/index.ts'],
     *   outdir: './dist',
     *   check: true,
     *   throw: false,
     * });
     * for (const log of result.logs) {
     *   // TS2322: Type 'string' is not assignable to type 'number'.
     *   console.error(`${log.position?.file}:${log.position?.line}: ${log.message}`);
     * }
     * ```
     */
    check?:
      | boolean
      | {
          /**
           * Run the project's content mappers during the check. Equivalent to
           * `--check --runExternalCode` in the CLI.
           *
           * A content mapper is a program from a package in `node_modules`
           * that turns a file TypeScript cannot read, such as a `.vue` file,
           * into TypeScript. `contentMappers` in `tsconfig.json` lists the
           * packages, and the `package.json` of each package names the command.
           *
           * The programs run with the permissions of this process. Set this
           * only for a project whose `tsconfig.json` and `node_modules` you
           * trust.
           *
           * Each build starts the programs it needs, and they have exited when
           * the returned promise settles.
           *
           * Without it no program starts, and a project that lists content
           * mappers fails the check with TS18068. Bun reads it from this object
           * only: the flags of the running process and `tsconfig.json` do not
           * turn it on.
           *
           * @default false
           */
          runExternalCode?: boolean;
        };

    /**
     * Write a TypeScript declaration file (`.d.ts`) for each source file, and each
     * JavaScript output file once more with its types kept (`index.js` and `index.aot.ts`).
     * The entrypoints and everything they import are type checked first, as with `check`.
     * Equivalent to `--dts` in the CLI.
     *
     * `bun compile` compiles a package from its `.aot.ts` files where the `"aot"`
     * condition in the `"exports"` of its `package.json` names them. Every other tool reads
     * `index.js` and `index.d.ts`. `"compilerOptions"` in the `package.json` says how strict they
     * are. Without it they are checked as `strict`. The `.aot.ts` files are experimental.
     *
     * The files are in `outputs` with `kind: "declaration"` or `kind: "aot-source"`.
     * They are written to `outdir` if there is one.
     * Can't be used with `compile`.
     *
     * @default false
     *
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ['./src/index.ts'],
     *   outdir: './dist',
     *   dts: true,
     * });
     * // dist/index.js, dist/index.d.ts, dist/index.aot.ts
     * ```
     */
    dts?: boolean;

    /**
     * - When set to `true`, the returned promise rejects with an AggregateError when a build failure happens.
     * - When set to `false`, returns a {@link BuildOutput} with `{success: false}`
     *
     * @default true
     */
    throw?: boolean;

    /**
     * Custom tsconfig.json file path. This build reads it in place of every
     * `tsconfig.json` it would otherwise find, for `paths`, JSX and decorator
     * settings, and for `check`. A directory means the `tsconfig.json` in it.
     * Equivalent to `--tsconfig-override` in the CLI.
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ['./src/index.ts'],
     *   tsconfig: './custom-tsconfig.json'
     * });
     * ```
     */
    tsconfig?: string;

    /**
     * Like {@link tsconfig}, but the contents of the file instead of its path.
     * Paths in it are relative to the working directory. `check` and `dts` do
     * not read it. Equivalent to `--tsconfig-raw` in the CLI.
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ['./src/index.ts'],
     *   tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
     * });
     * ```
     */
    tsconfigRaw?: string | TSConfig;

    /**
     * JSX configuration options. An option given here wins over the same
     * option in the `tsconfig.json` of the project.
     */
    jsx?: {
      /**
       * Which JSX transform to use.
       *
       * - `"automatic"`: import the JSX functions from
       *   `<importSource>/jsx-runtime` or `<importSource>/jsx-dev-runtime`.
       * - `"classic"`: call `factory`, which is `React.createElement` by
       *   default.
       * - `"preserve"`: leave JSX in the output for another tool to compile.
       *
       * `runtime` also takes three of the names that `"jsx"` has in
       * `tsconfig.json`. Each name is shorthand for options of this object:
       *
       * - `"react"`: `runtime: "classic"`.
       * - `"react-jsx"`: `runtime: "automatic"` and `development: false`.
       * - `"react-jsxdev"`: `runtime: "automatic"` and `development: true`.
       *
       * When `development` is also set, it wins over the `development` of
       * the shorthand.
       *
       * @default "automatic"
       */
      runtime?: "automatic" | "classic" | "preserve" | "react" | "react-jsx" | "react-jsxdev";
      importSource?: string;
      factory?: string;
      fragment?: string;
      sideEffects?: boolean;
      /**
       * For the automatic runtime, which runtime the JSX calls. It has no effect
       * with `runtime: "classic"`.
       *
       * - `true`: `jsxDEV` from `<importSource>/jsx-dev-runtime`.
       * - `false`: `jsx` and `jsxs` from `<importSource>/jsx-runtime`.
       *
       * When not set, `"jsx": "react-jsx"` in `tsconfig.json` means `false`. A
       * `tsconfig.json` that says something else, or no `tsconfig.json`, means
       * `true`. Bun reads the `tsconfig.json` of the working directory, or the
       * file that the `tsconfig` option names. A `tsconfig.json` in a parent
       * directory or in `references` does not count.
       *
       * `NODE_ENV` goes before this option and before `tsconfig.json`, in this
       * order. A `define` of `process.env.NODE_ENV` to `"development"` means
       * `true`. `"production"`, in that `define` or in the environment, means
       * `false`. `NODE_ENV=development` in the environment means `true` when no
       * `define` sets `process.env.NODE_ENV`.
       */
      development?: boolean;
    };

    /**
     * Enable React Fast Refresh transform.
     *
     * This adds the necessary code transformations for React Fast Refresh (hot module
     * replacement for React components), but does not emit hot-module code itself.
     *
     * @default false
     */
    reactFastRefresh?: boolean;

    /**
     * Run the React Compiler over `.jsx`/`.tsx` source files, automatically
     * memoizing components and hooks.
     *
     * @default false
     * @experimental
     */
    reactCompiler?: boolean;

    /**
     * Output mode for the React Compiler. `"ssr"` skips memoization (the
     * `useMemoCache` runtime) for server-rendered output.
     *
     * Only applies when {@link reactCompiler} is `true`.
     *
     * @default `"client"` when {@link target} is `"browser"`; `"ssr"` when
     * {@link target} is `"bun"` or `"node"`.
     * @experimental
     */
    reactCompilerOutputMode?: "client" | "ssr";

    /**
     * A map of file paths to their contents for in-memory bundling.
     *
     * Use this to bundle virtual files that don't exist on disk, or override
     * the contents of files that do exist on disk. The keys are file paths (which should
     * match how they're imported) and the values are the file contents.
     *
     * File contents can be provided as:
     * - `string` - The source code as a string
     * - `Blob` - A Blob containing the source code
     * - `NodeJS.TypedArray` - A typed array (e.g., `Uint8Array`) containing the source code
     * - `ArrayBufferLike` - An ArrayBuffer containing the source code
     *
     * @example
     * ```ts
     * // Bundle entirely from memory (no files on disk needed)
     * await Bun.build({
     *   entrypoints: ["/app/index.ts"],
     *   files: {
     *     "/app/index.ts": `
     *       import { helper } from "./helper.ts";
     *       console.log(helper());
     *     `,
     *     "/app/helper.ts": `
     *       export function helper() {
     *         return "Hello from memory!";
     *       }
     *     `,
     *   },
     * });
     * ```
     *
     * @example
     * ```ts
     * // Override a file on disk with in-memory contents
     * await Bun.build({
     *   entrypoints: ["./src/index.ts"],
     *   files: {
     *     // This will be used instead of the actual ./src/config.ts file
     *     "./src/config.ts": `export const API_URL = "https://production.api.com";`,
     *   },
     * });
     * ```
     *
     * @example
     * ```ts
     * // Mix disk files with in-memory files
     * // Entry point is on disk, but imports a virtual file
     * await Bun.build({
     *   entrypoints: ["./src/index.ts"], // Real file on disk
     *   files: {
     *     // Virtual file that ./src/index.ts can import via "./generated.ts"
     *     "./src/generated.ts": `export const BUILD_TIME = ${Date.now()};`,
     *   },
     * });
     * ```
     */
    files?: Record<string, string | Blob | NodeJS.TypedArray | ArrayBufferLike>;

    /**
     * Generate a JSON file containing metadata about the build.
     *
     * The metafile contains information about inputs, outputs, imports, and exports
     * which can be used for bundle analysis, visualization, or integration with
     * other tools.
     *
     * When `true`, the metafile JSON string is included in the {@link BuildOutput.metafile} property.
     *
     * @default false
     *
     * @example
     * ```ts
     * const result = await Bun.build({
     *   entrypoints: ['./src/index.ts'],
     *   outdir: './dist',
     *   metafile: true,
     * });
     *
     * // Write metafile to disk for analysis
     * if (result.metafile) {
     *   await Bun.write('./dist/meta.json', result.metafile);
     * }
     *
     * // Parse and analyze the metafile
     * const meta = JSON.parse(result.metafile!);
     * console.log('Input files:', Object.keys(meta.inputs));
     * console.log('Output files:', Object.keys(meta.outputs));
     * ```
     */
    metafile?: boolean;

    outdir?: string;

    /**
     * Create a standalone executable or self-contained HTML.
     *
     * When `true`, creates an executable for the current platform.
     * When a target string, creates an executable for that platform.
     *
     * When used with `target: "browser"`, produces self-contained HTML files
     * with all scripts, styles, and assets inlined. All `<script>` tags become
     * inline `<script>` with bundled code, all `<link rel="stylesheet">` tags
     * become inline `<style>` tags, and all asset references become `data:` URIs.
     * All entrypoints must be HTML files. Cannot be used with `splitting`.
     *
     * @example
     * ```ts
     * // Create executable for current platform
     * await Bun.build({
     *   entrypoints: ['./app.js'],
     *   compile: {
     *     target: 'linux-x64',
     *   },
     *   outfile: './my-app'
     * });
     *
     * // Cross-compile for Linux x64
     * await Bun.build({
     *   entrypoints: ['./app.js'],
     *   compile: 'linux-x64',
     *   outfile: './my-app'
     * });
     *
     * // Produce self-contained HTML
     * await Bun.build({
     *   entrypoints: ['./index.html'],
     *   target: 'browser',
     *   compile: true,
     * });
     * ```
     */
    compile?: boolean | Bun.Build.CompileTarget | CompileBuildOptions;
  }

  type AotReport = "text" | "json" | "guards" | "guards-json" | "trim" | "allocations" | "forms" | "statistics";

  interface TrimOptions {
    /**
     * Features to keep even if your code never uses them, along with the features they need.
     *
     * Use it when something the compiler can't see uses an API: a string passed to `eval()`, a
     * native addon, or a module loaded at run time.
     */
    allow?: Bun.Build.TrimFeature[];
    /**
     * Features to remove even if your code uses them.
     *
     * Every import, global and property is still there, so `typeof` and `in` answer as before. A
     * call throws an `Error` whose `code` is `"ERR_FEATURE_REMOVED"`. Use it to make sure that an
     * executable can't do something, such as load native code: `remove: ["native-code"]`.
     *
     * A name can't be in both `allow` and `remove`.
     */
    remove?: Bun.Build.TrimFeature[];
    /**
     * The only locales to keep, such as `"en"` or `"de-AT"`.
     *
     * Without it, Bun keeps the locales your code passes to `Intl` as constants, and every locale
     * if one of them isn't a constant. If the program asks for a locale that was removed, the
     * process exits with code 70. It has no effect on macOS, where Bun uses the system's ICU.
     *
     * Equivalent CLI flag: `--trim-locales`, which implies `--trim`
     */
    locales?: string[];
    /**
     * Add notes to `BuildOutput.logs` that list what was removed and how much smaller the executable is.
     *
     * @default false
     */
    log?: boolean;
  }

  interface CompileBuildOptions {
    target?: Bun.Build.CompileTarget;
    execArgv?: string[];
    /**
     * In the executable, `eval()` and the `Function` constructors throw an
     * `EvalError`, as with Node.js's `--disallow-code-generation-from-strings`.
     * `"strict"` also blocks every other way to run code from a string.
     *
     * Equivalent CLI flag: `--disallow-code-generation-from-strings`
     */
    disallowCodeGenerationFromStrings?: boolean | "strict";
    executablePath?: string;
    /**
     * Remove the Bun and Node.js APIs your code never calls from the executable.
     *
     * With `aot`, the compiler knows which APIs the program uses, and Bun removes every other
     * feature. Without `aot`, Bun only removes the command-line tools. An object does what `true`
     * does, with the options in {@link TrimOptions}.
     *
     * Removing a feature removes its code, not its names: every global, constructor, prototype,
     * property and constant is still there. A call, a `new`, a getter or a setter of a removed
     * feature throws an `Error` whose message has the API's name and whose `code` is
     * `"ERR_FEATURE_REMOVED"`. Importing a removed built-in module, such as `bun:sqlite`, throws an
     * `Error` whose `code` is `"ERR_MODULE_NOT_FOUND"`. If code reaches a removed feature any other
     * way, the process prints the feature and exits with code 70.
     *
     * The build fails if `allow` has an unknown name, or `locales` has a locale that Bun has no
     * data for.
     *
     * Equivalent CLI flag: `--trim`
     *
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ["./server.ts"],
     *   compile: { outfile: "./server", aot: true, trim: { allow: ["sqlite"], locales: ["en"] } },
     * });
     * ```
     *
     * @default false
     * @experimental
     */
    trim?: boolean | TrimOptions;
    outfile?: string;
    /**
     * Files or directories to embed into the executable under their original
     * relative paths. At runtime they are reachable via `node:fs` and
     * `Bun.file()` relative to `import.meta.dir`.
     *
     * Equivalent CLI flag: `--asset` (repeatable)
     */
    assets?: string[];
    /**
     * With `aot`: embed each function's source code in the executable.
     *
     * With `false`, `fn.toString()` returns `function name() { [native code] }` and the executable
     * is smaller. `--preload` in `BUN_OPTIONS` is an error at startup, with `inspector` too.
     * `obfuscate` and `sourcemap: "external"` imply `false`.
     *
     * Equivalent CLI flag: `--no-compile-function-source`
     *
     * @default true
     */
    functionSource?: boolean;
    /**
     * With `aot`: include the Bun runtime, so the output is an executable.
     *
     * With `false`, the output only holds the compiled program. Run it with
     * `bun --aot-program-file <path>`, using the same build of Bun that compiled it. Without
     * `outfile`, the file's name ends in `.aot`. It cannot be combined with `trim`,
     * `executablePath` or `windows`.
     *
     * Equivalent CLI flag: `--no-compile-runtime`
     *
     * @example
     * ```ts
     * await Bun.build({
     *   entrypoints: ["./server.ts"],
     *   compile: { outfile: "./server.aot", aot: true, runtime: false },
     * });
     * ```
     *
     * @default true
     * @experimental
     */
    runtime?: boolean;
    /**
     * With `aot`: let a dynamic `import()`, `require()` or `new Worker()` load code that isn't in the
     * executable from disk when the program runs, such as a plugin or a config file. Bun interprets
     * that code.
     *
     * Without it, the executable only runs code that was compiled into it, and such a load throws.
     * The option keeps Bun's transpiler and the source code of Bun's built-in modules in the
     * executable, and the compiler can prove less about the program, so the executable is larger
     * and can run slower.
     *
     * Equivalent CLI flag: `--aot-allow-code-from-disk`
     *
     * @default false
     */
    aotAllowCodeFromDisk?: boolean;
    /**
     * Whether the standalone executable loads .env files when it runs
     *
     * Equivalent CLI flags: `--compile-autoload-dotenv`, `--no-compile-autoload-dotenv`
     *
     * @default true, or false with `aot`
     */
    autoloadDotenv?: boolean;
    /**
     * Whether the standalone executable loads bunfig.toml when it runs
     *
     * Equivalent CLI flags: `--compile-autoload-bunfig`, `--no-compile-autoload-bunfig`
     *
     * @default true, or false with `aot` or `trim`
     */
    autoloadBunfig?: boolean;
    /**
     * Whether the standalone executable loads tsconfig.json when it runs
     *
     * Equivalent CLI flags: `--compile-autoload-tsconfig`, `--no-compile-autoload-tsconfig`
     *
     * @default false
     */
    autoloadTsconfig?: boolean;
    /**
     * Whether the standalone executable loads package.json when it runs
     *
     * Equivalent CLI flags: `--compile-autoload-package-json`, `--no-compile-autoload-package-json`
     *
     * @default false
     */
    autoloadPackageJson?: boolean;
    /**
     * Compile the program's JavaScript and TypeScript to machine code at build time.
     * It cannot be combined with `bytecode`.
     *
     * The executable has no JIT. Code that only exists at run time, such as a string passed to
     * `eval()` or `new Function()`, runs in the interpreter.
     *
     * Built-in objects such as `Object.prototype`, `Array.prototype` and `Promise` are read-only in
     * the executable. Assigning to one throws a `TypeError`. Breakpoints aren't available.
     *
     * Requires a `target` that matches the platform and Bun version running the build. `format` has
     * no effect: each file keeps the module format it is written in.
     *
     * The build is for production by default. See `development`.
     *
     * With `aot`, `Bun.build` throws on a member of `compile` that it doesn't know.
     *
     * Equivalent CLI flag: `--aot`
     *
     * @default false
     * @experimental
     */
    aot?: boolean;
    /**
     * With `aot`: strip function names and file names from the executable and write a source map
     * next to it. `sourcemap: "external"` does the same for stack traces and leaves the `name` of
     * functions and classes alone. With `obfuscate` it is `""`.
     *
     * Equivalent CLI flag: `--obfuscate`
     *
     * @default false
     */
    obfuscate?: boolean;
    /**
     * With `aot`: let a debugger attach to the executable through `BUN_INSPECT`, or `--inspect`,
     * `--inspect-wait` and `--inspect-brk` in `BUN_OPTIONS`.
     *
     * A debugger can run any code in any scope, so the compiler can prove less about the program.
     * The executable is larger and slower.
     *
     * Equivalent CLI flag: `--compile-inspector`
     *
     * @default false
     */
    inspector?: boolean;
    /**
     * With `aot`: reports to add to `BuildOutput.logs`, at level `"verbose"`.
     *
     * - `"text"`: the lines that slow the compiled program down, worst first, with a fix for each
     * - `"json"`: the same, one JSON object per line, including the lines that the text leaves out
     * - `"guards"`: every type guard that can fail at run time, and what its failure costs
     * - `"guards-json"`: the same, one JSON object per line
     * - `"trim"`: which Bun and Node.js APIs the program uses, and why `trim` kept or removed each feature
     * - `"allocations"`: where each object is allocated (stack, heap or removed), and why
     * - `"forms"`: how many operations of each kind compiled to inline code, to a call of shared code, or to a call into the runtime
     * - `"statistics"`: what the build counted, one name and number per line
     *
     * Equivalent CLI flag: `--explain`
     */
    explain?: AotReport | AotReport[] | false;
    /**
     * With `aot`: add run-time checks, so that a bug in the compiler is harder to turn into a memory
     * bug. Each name costs speed, and none is on unless it is listed here.
     *
     * - `"proof-checks"`: check the type that the compiler has proven of a value again at each read,
     *   and check again what the compiler remembers from earlier code. Objects stay on the heap, not
     *   on the stack. The build also runs the compiler's own verifier.
     * - `"bounds-checks"`: check every index against the length, where the index is used.
     *
     * A check that fails aborts the process.
     *
     * Takes a list of names, or one string with commas between the names. `Bun.build` throws on a
     * name that it doesn't know.
     *
     * Equivalent CLI flag: `--aot-harden`
     */
    aotHarden?: string | string[];
    /**
     * Lay the executable out by the order in which a run of it entered its functions. Requires `aot: true`.
     *
     * Run an executable built with `aotRecordOrder: true` with `BUN_AOT_ORDER_OUT=<path>` to record a
     * start, then build again with that file. A file from an older build of the app still applies.
     *
     * With several files, list the most important one first. A function lies where the first file that
     * lists it places it.
     *
     * `false` and `null` mean no file, so `aotOrder: haveProfile && path` works.
     *
     * Equivalent CLI flag: `--aot-order <file>[,<file>...]`
     *
     * @see https://bun.com/docs/compiler/aot#order-the-executable-by-a-recorded-start
     */
    aotOrder?: string | string[] | false | null;
    /**
     * Build an executable that writes what `aotOrder` takes when it runs with `BUN_AOT_ORDER_OUT=<path>`.
     * Other executables have no recorder. Requires `aot: true`.
     *
     * Equivalent CLI flag: `--aot-record-order`
     */
    aotRecordOrder?: boolean;
    /**
     * Profile-guided layout for the executable's bytecode. Requires `bytecode: true`.
     *
     * Run an executable built with `bytecode: true` with `BUN_BYTECODE_ORDER_OUT=<path>`
     * to record which functions it uses, then build again with that file. Bun places
     * the bytecode the run used together at the front, so the executable starts faster
     * and uses less memory. A profile from an older build of the app still applies.
     *
     * With several files, list the most common way of starting the app first.
     * `false` and `null` mean no profile, so `bytecodeOrder: haveProfile && path` works.
     *
     * Equivalent CLI flag: `--bytecode-order <file>[,<file>...]`
     *
     * @see https://bun.com/docs/compiler/executables#profile-guided-bytecode-layout
     */
    bytecodeOrder?: string | string[] | false | null;
    /**
     * The JIT policy the executable starts with (see {@link Bun.unsafe.setJITPolicy}).
     * `1` is the normal policy. A value `> 1` multiplies JavaScriptCore's tier-up
     * thresholds so code that only runs during startup stays in the interpreter
     * longer; the app should call `Bun.unsafe.setJITPolicy(1)` once it is interactive.
     *
     * Equivalent CLI flag: `--compile-jit-policy <n>`
     *
     * @default 1
     */
    jitPolicy?: number;
    windows?: {
      hideConsole?: boolean;
      icon?: string;
      title?: string;
      publisher?: string;
      version?: string;
      description?: string;
      copyright?: string;
    };
  }

  /**
   * Hash and verify passwords using argon2 or bcrypt
   *
   * The asynchronous functions run in a worker thread.
   *
   * @see [Bun.password API docs](https://bun.com/guides/util/hash-a-password)
   *
   * @category Security
   */
  namespace Password {
    interface Argon2Algorithm {
      algorithm: "argon2id" | "argon2d" | "argon2i";

      /**
       * Memory usage, in kibibytes. Minimum 8.
       */
      memoryCost?: number;
      /**
       * Number of iterations. More iterations means more computation and a
       * longer hash time.
       */
      timeCost?: number;
    }

    interface BCryptAlgorithm {
      algorithm: "bcrypt";

      /**
       * A number between 4 and 31.
       *
       * @default 10
       */
      cost?: number;
    }

    type AlgorithmLabel = (BCryptAlgorithm | Argon2Algorithm)["algorithm"];
  }

  /**
   * Hash and verify passwords using argon2 or bcrypt. The default is argon2.
   * Password hashing functions are necessarily slow, so the asynchronous
   * functions run in a worker thread.
   *
   * The underlying implementation of these functions is provided by the
   * `rust-argon2` and `bcrypt` Rust crates.
   *
   * @see [Bun.password API docs](https://bun.com/guides/util/hash-a-password)
   *
   * @example
   * **Example with argon2**
   * ```ts
   * import {password} from "bun";
   *
   * const hash = await password.hash("hello world");
   * const verify = await password.verify("hello world", hash);
   * console.log(verify); // true
   * ```
   *
   * **Example with bcrypt**
   * ```ts
   * import {password} from "bun";
   *
   * const hash = await password.hash("hello world", "bcrypt");
   * // algorithm is optional, will be inferred from the hash if not specified
   * const verify = await password.verify("hello world", hash, "bcrypt");
   *
   * console.log(verify); // true
   * ```
   *
   * @category Security
   */
  const password: {
    /**
     * Verify a password against a previously hashed password.
     *
     * @returns true if the password matches, false otherwise
     *
     * @example
     * ```ts
     * import {password} from "bun";
     * await password.verify("hey", "$argon2id$v=19$m=65536,t=2,p=1$ddbcyBcbAcagei7wSkZFiouX6TqnUQHmTyS5mxGCzeM$+3OIaFatZ3n6LtMhUlfWbgJyNp7h8/oIsLK+LzZO+WI");
     * // true
     * ```
     *
     * @throws If the algorithm is specified and does not match the hash
     * @throws If the algorithm is invalid
     * @throws If the hash is invalid
     */
    verify(
      /**
       * The password to verify.
       *
       * If empty, always returns false
       */
      password: Bun.StringOrBuffer,
      /**
       * Previously hashed password.
       * If empty, always returns false
       */
      hash: Bun.StringOrBuffer,
      /**
       * If not specified, the algorithm is inferred from the hash.
       *
       * If specified and the algorithm does not match the hash, this function
       * throws an error.
       */
      algorithm?: Password.AlgorithmLabel,
    ): Promise<boolean>;
    /**
     * Asynchronously hash a password using argon2 or bcrypt. The default is argon2.
     *
     * @returns A promise that resolves to the hashed password
     *
     * @example
     * **Example with argon2**
     * ```ts
     * import {password} from "bun";
     * const hash = await password.hash("hello world");
     * console.log(hash); // $argon2id$v=1...
     * const verify = await password.verify("hello world", hash);
     * ```
     *
     * **Example with bcrypt**
     * ```ts
     * import {password} from "bun";
     * const hash = await password.hash("hello world", "bcrypt");
     * console.log(hash); // $2b$10$...
     * const verify = await password.verify("hello world", hash);
     * ```
     */
    hash(
      /**
       * The password to hash
       *
       * If empty, this function throws an error. It is usually a programming
       * mistake to hash an empty password.
       */
      password: Bun.StringOrBuffer,
      /**
       * When using bcrypt, passwords longer than 72 bytes are hashed with
       * SHA-512 before being passed to bcrypt
       *
       * @default "argon2id"
       */
      algorithm?: Password.AlgorithmLabel | Password.Argon2Algorithm | Password.BCryptAlgorithm,
    ): Promise<string>;

    /**
     * Synchronously verify a password against a previously hashed password using
     * argon2 or bcrypt. The default is argon2.
     *
     * Warning: password hashing is slow. Prefer {@link Bun.password.verify},
     * which runs in a worker thread.
     *
     * The underlying implementation of these functions is provided by the
     * `rust-argon2` and `bcrypt` Rust crates.
     *
     * @example
     * **Example with argon2**
     * ```ts
     * import {password} from "bun";
     *
     * const hash = await password.hashSync("hello world");
     * const verify = await password.verifySync("hello world", hash);
     * console.log(verify); // true
     * ```
     *
     * **Example with bcrypt**
     * ```ts
     * import {password} from "bun";
     *
     * const hash = await password.hashSync("hello world", "bcrypt");
     * // algorithm is optional, will be inferred from the hash if not specified
     * const verify = await password.verifySync("hello world", hash, "bcrypt");
     *
     * console.log(verify); // true
     * ```
     */
    verifySync(
      /**
       * The password to verify.
       */
      password: Bun.StringOrBuffer,
      /**
       * The hash to verify against.
       */
      hash: Bun.StringOrBuffer,
      /**
       * If not specified, the algorithm is inferred from the hash.
       */
      algorithm?: Password.AlgorithmLabel,
    ): boolean;

    /**
     * Synchronously hash a password using argon2 or bcrypt. The default is argon2.
     *
     * Warning: password hashing is slow. Prefer {@link Bun.password.hash},
     * which runs in a worker thread.
     *
     * The underlying implementation of these functions is provided by the
     * `rust-argon2` and `bcrypt` Rust crates.
     *
     * @example
     * **Example with argon2**
     * ```ts
     * import {password} from "bun";
     *
     * const hash = await password.hashSync("hello world");
     * const verify = await password.verifySync("hello world", hash);
     * console.log(verify); // true
     * ```
     *
     * **Example with bcrypt**
     * ```ts
     * import {password} from "bun";
     *
     * const hash = await password.hashSync("hello world", "bcrypt");
     * // algorithm is optional, will be inferred from the hash if not specified
     * const verify = await password.verifySync("hello world", hash, "bcrypt");
     *
     * console.log(verify); // true
     * ```
     */
    hashSync(
      /**
       * The password to hash
       *
       * If empty, this function throws an error. It is usually a programming
       * mistake to hash an empty password.
       */
      password: Bun.StringOrBuffer,

      /**
       * When using bcrypt, passwords longer than 72 bytes are hashed with
       * SHA-512 before being passed to bcrypt
       *
       * @default "argon2id"
       */
      algorithm?: Password.AlgorithmLabel | Password.Argon2Algorithm | Password.BCryptAlgorithm,
    ): string;
  };

  /**
   * Securely store and retrieve sensitive credentials using the operating system's native credential storage.
   *
   * Uses platform-specific secure storage:
   * - **macOS**: Keychain Services
   * - **Linux**: libsecret (GNOME Keyring, KWallet, and others)
   * - **Windows**: Windows Credential Manager
   *
   * @category Security
   *
   * @example
   * ```ts
   * import { secrets } from "bun";
   *
   * // Store a credential
   * await secrets.set({
   *   service: "my-cli-tool",
   *   name: "github-token",
   *   value: "ghp_xxxxxxxxxxxxxxxxxxxx"
   * });
   *
   * // Retrieve a credential
   * const token = await secrets.get({
   *   service: "my-cli-tool",
   *   name: "github-token"
   * });
   *
   * if (token) {
   *   console.log("Token found:", token);
   * } else {
   *   console.log("Token not found");
   * }
   *
   * // Delete a credential
   * const deleted = await secrets.delete({
   *   service: "my-cli-tool",
   *   name: "github-token"
   * });
   * console.log("Deleted:", deleted); // true if deleted, false if not found
   * ```
   *
   * @example
   * ```ts
   * // Replace plaintext config files
   * import { secrets } from "bun";
   *
   * // Instead of storing in ~/.npmrc
   * await secrets.set({
   *   service: "npm-registry",
   *   name: "https://registry.npmjs.org",
   *   value: "npm_xxxxxxxxxxxxxxxxxxxx"
   * });
   *
   * // Instead of storing in ~/.aws/credentials
   * await secrets.set({
   *   service: "aws-cli",
   *   name: "default",
   *   value: process.env.AWS_SECRET_ACCESS_KEY!
   * });
   *
   * // Load at runtime with fallback
   * const apiKey = await secrets.get({
   *   service: "my-app",
   *   name: "api-key"
   * }) || process.env.API_KEY;
   * ```
   */
  const secrets: {
    /**
     * Retrieve a stored credential from the operating system's secure storage.
     *
     * @param options The service and name identifying the credential
     * @returns The stored credential value, or null if not found
     *
     * @example
     * ```ts
     * const password = await Bun.secrets.get({
     *   service: "my-database",
     *   name: "admin"
     * });
     *
     * if (password) {
     *   await connectToDatabase(password);
     * }
     * ```
     *
     * @example
     * ```ts
     * // Check multiple possible locations
     * const token =
     *   await Bun.secrets.get({ service: "github", name: "token" }) ||
     *   await Bun.secrets.get({ service: "gh-cli", name: "github.com" }) ||
     *   process.env.GITHUB_TOKEN;
     * ```
     */
    get(options: {
      /**
       * The service or application name.
       *
       * Use a unique identifier for your application to avoid conflicts.
       * Consider reverse domain notation for production apps, for example
       * "com.example.myapp".
       */
      service: string;

      /**
       * The account name, username, or resource identifier (such as an email
       * address or URL) that identifies the credential within the service.
       */
      name: string;
    }): Promise<string | null>;

    /**
     * Store or update a credential in the operating system's secure storage.
     *
     * If a credential already exists for the given service/name combination, it is replaced.
     * The credential is encrypted by the operating system and only accessible to the current user.
     *
     * @param options The service and name identifying the credential, and the value to store
     * @param value The secret value to store, such as a password, API key, or token
     *
     * @example
     * ```ts
     * // Store an API key
     * await Bun.secrets.set({
     *   service: "openai-api",
     *   name: "production",
     *   value: "sk-proj-xxxxxxxxxxxxxxxxxxxx"
     * });
     * ```
     *
     * @example
     * ```ts
     * // Update an existing credential
     * const newPassword = generateSecurePassword();
     * await Bun.secrets.set({
     *   service: "email-server",
     *   name: "admin@example.com",
     *   value: newPassword
     * });
     * ```
     *
     * @example
     * ```ts
     * // Store credentials from environment variables
     * if (process.env.DATABASE_PASSWORD) {
     *   await Bun.secrets.set({
     *     service: "postgres",
     *     name: "production",
     *     value: process.env.DATABASE_PASSWORD
     *   });
     *   delete process.env.DATABASE_PASSWORD; // Remove from memory
     * }
     * ```
     *
     * @example
     * ```ts
     * // Delete a credential using empty string (equivalent to delete())
     * await Bun.secrets.set({
     *   service: "my-service",
     *   name: "api-key",
     *   value: "" // Empty string deletes the credential
     * });
     * ```
     *
     * @example
     * ```ts
     * // Store credential with unrestricted access for CI environments
     * await Bun.secrets.set({
     *   service: "github-actions",
     *   name: "deploy-token",
     *   value: process.env.DEPLOY_TOKEN,
     *   allowUnrestrictedAccess: true // Allows access without user interaction on macOS
     * });
     * ```
     */
    set(options: {
      /**
       * The service or application name.
       *
       * Use a unique identifier for your application to avoid conflicts.
       * Consider reverse domain notation for production apps, for example
       * "com.example.myapp".
       */
      service: string;

      /**
       * The account name, username, or resource identifier (such as an email
       * address or URL) that identifies the credential within the service.
       */
      name: string;

      /**
       * The secret value to store, such as a password, API key, or token.
       * The operating system encrypts the value before storing it.
       *
       * An empty string deletes the credential if it exists, the same as
       * calling `delete()`.
       */
      value: string;

      /**
       * Allow unrestricted access to stored credentials on macOS.
       *
       * When true, allows all applications to access this keychain item without user interaction.
       * This is useful for CI environments but reduces security.
       *
       * @default false
       * @platform macOS - Only affects macOS keychain behavior. Ignored on other platforms.
       */
      allowUnrestrictedAccess?: boolean;

      /**
       * Which computers can see the credential on Windows. Bun passes it to
       * Credential Manager as the `Persist` field of the entry.
       *
       * - `"enterprise"`: `CRED_PERSIST_ENTERPRISE`. The current user sees the
       *   credential on this computer. When the user account has roaming state,
       *   such as a roaming profile on a domain, the user also sees it on other
       *   computers.
       * - `"local"`: `CRED_PERSIST_LOCAL_MACHINE`. The current user sees the
       *   credential on this computer only. Use it for a secret that belongs to
       *   one device, such as a refresh token that rotates on use.
       *
       * Every `set()` replaces the whole entry, so the `persist` of the latest
       * `set()` applies. A value other than these two strings throws
       * `ERR_INVALID_ARG_VALUE` on every platform.
       *
       * @default "enterprise"
       * @platform Windows - Only affects Windows Credential Manager. Ignored on other platforms.
       */
      persist?: "local" | "enterprise" | undefined;
    }): Promise<void>;

    /**
     * Delete a stored credential from the operating system's secure storage.
     *
     * @param options The service and name identifying the credential
     * @returns true if a credential was deleted, false if not found
     *
     * @example
     * ```ts
     * // Delete a single credential
     * const deleted = await Bun.secrets.delete({
     *   service: "my-app",
     *   name: "api-key"
     * });
     *
     * if (deleted) {
     *   console.log("Credential removed successfully");
     * } else {
     *   console.log("Credential was not found");
     * }
     * ```
     *
     * @example
     * ```ts
     * // Clean up multiple credentials
     * const services = ["github", "npm", "docker"];
     * for (const service of services) {
     *   await Bun.secrets.delete({
     *     service,
     *     name: "token"
     *   });
     * }
     * ```
     *
     * @example
     * ```ts
     * // Clean up on uninstall
     * if (process.argv.includes("--uninstall")) {
     *   const deleted = await Bun.secrets.delete({
     *     service: "my-cli-tool",
     *     name: "config"
     *   });
     *   process.exit(deleted ? 0 : 1);
     * }
     * ```
     */
    delete(options: {
      /**
       * The service or application name.
       *
       * Use a unique identifier for your application to avoid conflicts.
       * Consider reverse domain notation for production apps, for example
       * "com.example.myapp".
       */
      service: string;

      /**
       * The account name, username, or resource identifier (such as an email
       * address or URL) that identifies the credential within the service.
       */
      name: string;
    }): Promise<boolean>;
  };

  /**
   * A file generated by the bundler.
   *
   * @see {@link Bun.build}
   *
   * @category Bundler
   */
  interface BuildArtifact extends Blob {
    path: string;
    loader: Loader;
    hash: string | null;
    kind: "entry-point" | "chunk" | "asset" | "sourcemap" | "bytecode" | "declaration" | "aot-source";
    sourcemap: BuildArtifact | null;
  }

  /**
   * The output of a build
   *
   * @category Bundler
   */
  interface BuildOutput {
    outputs: BuildArtifact[];
    success: boolean;
    logs: Array<BuildMessage | ResolveMessage>;
    /**
     * Metadata about the build:
     * - **inputs**: every bundled source file with its byte size, imports, and format
     * - **outputs**: every generated file with its byte size, the inputs that
     *   contributed to it, imports between chunks, and exports
     *
     * Only present when {@link BuildConfig.metafile} is `true`.
     *
     * Use it for bundle size analysis, inspecting the dependency graph, or as
     * input to bundle analyzer tools.
     *
     * @example
     * ```ts
     * const result = await Bun.build({
     *   entrypoints: ['./src/index.ts'],
     *   outdir: './dist',
     *   metafile: true,
     * });
     *
     * if (result.metafile) {
     *   // Analyze input files
     *   for (const [path, input] of Object.entries(result.metafile.inputs)) {
     *     console.log(`${path}: ${input.bytes} bytes, ${input.imports.length} imports`);
     *   }
     *
     *   // Analyze output files
     *   for (const [path, output] of Object.entries(result.metafile.outputs)) {
     *     console.log(`${path}: ${output.bytes} bytes`);
     *     for (const [inputPath, info] of Object.entries(output.inputs)) {
     *       console.log(`  - ${inputPath}: ${info.bytesInOutput} bytes`);
     *     }
     *   }
     *
     *   // Write to disk for external analysis tools
     *   await Bun.write('./dist/meta.json', JSON.stringify(result.metafile));
     * }
     * ```
     */
    metafile?: BuildMetafile;
  }

  /**
   * Build metadata: every input and output file, its size, and the imports
   * between them.
   *
   * @see {@link BuildOutput.metafile}
   *
   * @category Bundler
   */
  interface BuildMetafile {
    /** Input source files, keyed by path */
    inputs: {
      [path: string]: {
        /** Size of the input file in bytes */
        bytes: number;
        /** List of imports from this file */
        imports: Array<{
          /** Resolved path of the imported file */
          path: string;
          /** Type of import statement */
          kind: ImportKind;
          /** Original import specifier before resolution (if different from path) */
          original?: string;
          /**
           * With `splitting`, an `import()` (or, for `target: "bun"`, a
           * `require()` of an ES module) of a bundled file loads another
           * output file: `path` then points at that output instead of an
           * input, and `external` is `true`. `entryPoint` is the input file
           * that output was built from. It is a key of `inputs` and equals
           * that output's `outputs[...].entryPoint`.
           */
          entryPoint?: string;
          /** Whether this import is external to the bundle */
          external?: boolean;
          /** Import attributes, for example `{ type: "json" }` */
          with?: Record<string, string>;
        }>;
        /** Module format of the input file */
        format?: "esm" | "cjs" | "json" | "css";
      };
    };
    /** Output files, keyed by path */
    outputs: {
      [path: string]: {
        /** Size of the output file in bytes */
        bytes: number;
        /** Map of input files to their contribution in this output */
        inputs: {
          [path: string]: {
            /** Number of bytes this input contributed to the output */
            bytesInOutput: number;
          };
        };
        /** List of imports to other chunks */
        imports: Array<{
          /** Path to the imported chunk */
          path: string;
          /** Type of import */
          kind: ImportKind;
        }>;
        /** List of exported names from this output */
        exports: string[];
        /**
         * The strings whose characters are only in the machine code of this executable, such as the labels of
         * a `switch`. A search of the file's bytes doesn't find them. Only for builds with `compile.aot`.
         */
        inlinedStrings?: string[];
        /** Entrypoint path, if this output is an entrypoint */
        entryPoint?: string;
        /** Path to the associated CSS bundle (for JS entrypoints with CSS) */
        cssBundle?: string;
      };
    };
  }

  /**
   * Bundles JavaScript, TypeScript, CSS, HTML and other supported files into optimized outputs.
   *
   * @param config Build configuration options
   * @returns Promise that resolves to build output containing generated artifacts and build status
   * @throws {AggregateError} When build fails and config.throw is true (default in Bun 1.2+)
   *
   * @category Bundler
   *
   * @example
   * Basic usage - Bundle a single entrypoint and check results
   *```ts
   * const result = await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist'
   * });
   *
   * if (!result.success) {
   *   console.error('Build failed:', result.logs);
   *   process.exit(1);
   * }
   *```
   *
   * @example
   * Set up multiple entrypoints with code splitting enabled
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/app.tsx', './src/admin.tsx'],
   *   outdir: './dist',
   *   splitting: true,
   *   sourcemap: "external"
   * });
   *```
   *
   * @example
   * Configure minification and optimization settings
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   minify: {
   *     whitespace: true,
   *     identifiers: true,
   *     syntax: true
   *   },
   *   drop: ['console', 'debugger']
   * });
   *```
   *
   * @example
   * Set up custom loaders and mark packages as external
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   loader: {
   *     '.png': 'dataurl',
   *     '.svg': 'file',
   *     '.txt': 'text',
   *     '.json': 'json'
   *   },
   *   external: ['react', 'react-dom']
   * });
   *```
   *
   * @example
   * Configure environment variable handling with different modes
   *```ts
   * // Inline all environment variables
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   env: 'inline'
   * });
   *
   * // Only include specific env vars
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   env: 'PUBLIC_*'
   * });
   *```
   *
   * @example
   * Set up custom naming patterns for all output types
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   naming: {
   *     entry: '[dir]/[name]-[hash].[ext]',
   *     chunk: 'chunks/[name]-[hash].[ext]',
   *     asset: 'assets/[name]-[hash].[ext]'
   *   }
   * });
   *```
   *
   * @example
   * Work with build artifacts in different formats
   *```ts
   * const result = await Bun.build({
   *   entrypoints: ['./src/index.tsx']
   * });
   * for (const artifact of result.outputs) {
   *   const text = await artifact.text();
   *   const buffer = await artifact.arrayBuffer();
   *   const bytes = await artifact.bytes();
   *   new Response(artifact);
   *   await Bun.write(artifact.path, artifact);
   * }
   *```
   *
   * @example
   * Handle build errors with position info
   *```ts
   * try {
   *   const result = await Bun.build({
   *     entrypoints: ['./src/index.tsx'],
   *   });
   * } catch (e) {
   *   const error = e as AggregateError;
   *   console.error('Build failed:');
   *   for (const msg of error.errors) {
   *     if ('position' in msg) {
   *       console.error(
   *         `${msg.message} at ${msg.position?.file}:${msg.position?.line}:${msg.position?.column}`
   *       );
   *     } else {
   *       console.error(msg.message);
   *     }
   *   }
   * }
   *```
   *
   * @example
   * Set up Node.js target with specific configurations
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/server.ts'],
   *   outdir: './dist',
   *   target: 'node',
   *   format: 'cjs',
   *   sourcemap: 'external',
   *   minify: false,
   *   packages: 'external'
   * });
   *```
   *
   * @example
   * Configure experimental CSS bundling with multiple themes
   *```ts
   * await Bun.build({
   *   entrypoints: [
   *     './src/styles.css',
   *     './src/themes/dark.css',
   *     './src/themes/light.css'
   *   ],
   *   outdir: './dist/css',
   * });
   *```
   *
   * @example
   * Define compile-time constants and version information
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   define: {
   *     'process.env.NODE_ENV': JSON.stringify('production'),
   *     'CONSTANTS.VERSION': JSON.stringify('1.0.0'),
   *     'CONSTANTS.BUILD_TIME': JSON.stringify(new Date().toISOString())
   *   }
   * });
   *```
   *
   * @example
   * Create a custom plugin for handling special file types
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   plugins: [
   *     {
   *       name: 'my-plugin',
   *       setup(build) {
   *         build.onLoad({ filter: /\.custom$/ }, async (args) => {
   *           const content = await Bun.file(args.path).text();
   *           return {
   *             contents: `export default ${JSON.stringify(content)}`,
   *             loader: 'js'
   *           };
   *         });
   *       }
   *     }
   *   ]
   * });
   *```
   *
   * @example
   * Enable bytecode generation for faster startup
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/server.ts'],
   *   outdir: './dist',
   *   target: 'bun',
   *   format: 'cjs',
   *   bytecode: true
   * });
   *```
   *
   * @example
   * Add custom banner and footer to output files
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   banner: '"use client";\n// Built with Bun',
   *   footer: '// Generated on ' + new Date().toISOString()
   * });
   *```
   *
   * @example
   * Configure CDN public path for asset loading
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   publicPath: 'https://cdn.example.com/assets/',
   *   loader: {
   *     '.png': 'file',
   *     '.svg': 'file'
   *   }
   * });
   *```
   *
   * @example
   * Set up package export conditions for different environments
   *```ts
   * await Bun.build({
   *   entrypoints: ['./src/index.tsx'],
   *   outdir: './dist',
   *   conditions: ['production', 'browser', 'module'],
   *   packages: 'external'
   * });
   *```
   */
  function build(config: BuildConfig): Promise<BuildOutput>;

  interface ErrorLike extends Error {
    code?: string;
    errno?: number;
    syscall?: string;
  }

  /**
   * Options for TLS connections
   */
  interface TLSOptions {
    /**
     * Passphrase for the TLS key
     */
    passphrase?: string;

    /**
     * File path to a `.pem` file containing custom Diffie-Hellman parameters
     */
    dhParamsFile?: string;

    /**
     * Explicitly set a server name
     */
    serverName?: string;

    /**
     * Alias of {@link serverName}, the `node:tls` spelling. `serverName` wins if both are set.
     */
    servername?: string;

    /**
     * Sets `OPENSSL_RELEASE_BUFFERS` to 1.
     * Reduces overall performance but saves some memory.
     * @default false
     */
    lowMemoryMode?: boolean;

    /**
     * If set to `false`, any certificate is accepted.
     *
     * For a server, the default is `true`. `$NODE_TLS_REJECT_UNAUTHORIZED` does not change it.
     * For a client, the default is the `$NODE_TLS_REJECT_UNAUTHORIZED` environment variable, or `true` if it is not set.
     */
    rejectUnauthorized?: boolean;

    /**
     * If set to `true`, the server requests a client certificate, and refuses
     * a client without a valid one unless `rejectUnauthorized` is `false`.
     * This option alone decides it: `ca` does not request a certificate.
     *
     * Default is `false`.
     */
    requestCert?: boolean;

    /**
     * Optionally override the trusted CA certificates. Default is to trust
     * the well-known CAs curated by Mozilla. Mozilla's CAs are completely
     * replaced when CAs are explicitly specified using this option. An empty
     * array trusts no CA.
     *
     * On a server these verify client certificates, which it requests only
     * with `requestCert: true`.
     */
    ca?: string | BufferSource | BunFile | Array<string | BufferSource | BunFile> | undefined;
    /**
     * PEM formatted CRLs (Certificate Revocation Lists). A peer certificate
     * listed in one of them fails verification: a client certificate when a
     * server sets `requestCert`, or the server certificate when connecting.
     */
    crl?: string | BufferSource | BunFile | Array<string | BufferSource | BunFile> | undefined;
    /**
     *  Cert chains in PEM format. One cert chain should be provided per
     *  private key. Each cert chain should consist of the PEM formatted
     *  certificate for a provided private key, followed by the PEM
     *  formatted intermediate certificates (if any), in order, and not
     *  including the root CA (the root CA must be pre-known to the peer,
     *  see ca). When providing multiple cert chains, they do not have to
     *  be in the same order as their private keys in key. If the
     *  intermediate certificates are not provided, the peer cannot
     *  validate the certificate, and the handshake fails.
     */
    cert?: string | BufferSource | BunFile | Array<string | BufferSource | BunFile> | undefined;
    /**
     * Private keys in PEM format. PEM allows the option of private keys
     * being encrypted. Encrypted keys are decrypted with
     * options.passphrase. Multiple keys using different algorithms can be
     * provided either as an array of unencrypted key strings or buffers,
     * or an array of objects in the form {pem: <string|buffer>[,
     * passphrase: <string>]}. The object form can only occur in an array.
     * object.passphrase is optional. Encrypted keys are decrypted with
     * object.passphrase if provided, or options.passphrase if it is not.
     */
    key?: string | BufferSource | BunFile | Array<string | BufferSource | BunFile> | undefined;
    /**
     * Optionally affect the OpenSSL protocol behavior, which is not
     * usually necessary. Use it carefully, if at all. Value is a numeric
     * bitmask of the SSL_OP_* options from OpenSSL Options
     */
    secureOptions?: number | undefined; // Value is a numeric bitmask of the `SSL_OP_*` options

    /**
     * The minimum TLS protocol version to allow, by the same names as `node:tls`.
     *
     * @default "TLSv1.2"
     */
    minVersion?: "TLSv1" | "TLSv1.1" | "TLSv1.2" | "TLSv1.3" | undefined;

    /**
     * The maximum TLS protocol version to allow. A `maxVersion` below
     * `"TLSv1.2"` also needs a `minVersion`, because the default minimum is `"TLSv1.2"`.
     *
     * @default "TLSv1.3"
     */
    maxVersion?: "TLSv1" | "TLSv1.1" | "TLSv1.2" | "TLSv1.3" | undefined;

    ALPNProtocols?: string | BufferSource;

    ciphers?: string;

    clientRenegotiationLimit?: number;

    clientRenegotiationWindow?: number;

    /**
     * The key agreement groups for the handshake: one name, or a
     * colon-separated list in order of preference, such as
     * `"X25519:P-256:P-384"`. OpenSSL curve names such as `"prime256v1"` are
     * also accepted. A list with an unknown name is an error. A TLS 1.3
     * handshake fails when the peer supports none of the groups. A TLS 1.2
     * handshake can still complete with a cipher suite that has no ECDHE key
     * exchange.
     *
     * The default is `X25519MLKEM768`, `X25519`, `P-256` and `P-384`. `"auto"`
     * is the same as not setting the option. `X25519MLKEM768` is a
     * post-quantum hybrid group. Its key share makes a client's first
     * handshake message about 1500 bytes, which is more than one TCP segment
     * on most networks. If a server or a network device resets such
     * connections, pass a list without that group.
     */
    ecdhCurve?: string | undefined;

    /**
     * File path to a TLS key
     *
     * To enable TLS, this option is required.
     *
     * @deprecated since v0.6.3 - Use `key: Bun.file(path)` instead.
     */
    keyFile?: string;

    /**
     * File path to a TLS certificate
     *
     * To enable TLS, this option is required.
     *
     * @deprecated since v0.6.3 - Use `cert: Bun.file(path)` instead.
     */
    certFile?: string;

    /**
     * File path to a .pem file for a custom root CA
     *
     * @deprecated since v0.6.3 - Use `ca: Bun.file(path)` instead.
     */
    caFile?: string;
  }

  interface SocketAddress {
    /**
     * The IP address of the client.
     */
    address: string;

    /**
     * The port of the client.
     */
    port: number;

    /**
     * The IP family ("IPv4" or "IPv6").
     */
    family: "IPv4" | "IPv6";
  }

  /**
   * [`Blob`](https://developer.mozilla.org/en-US/docs/Web/API/Blob) powered by the fastest system calls available for operating on files.
   *
   * This Blob is lazy: it does no work until you read from it.
   *
   * - `size` is not valid until the contents of the file are read at least once.
   * - `type` is auto-set based on the file extension when possible
   *
   * @example
   * ```js
   * const file = Bun.file("./hello.json");
   * console.log(file.type); // "application/json"
   * console.log(await file.json()); // { hello: "world" }
   * ```
   *
   * @example
   * ```js
   * await Bun.write(
   *   Bun.file("./hello.txt"),
   *   "Hello, world!"
   * );
   * ```
   * @param path The path to the file (lazily loaded). If the path starts with `s3://`, the file behaves like {@link S3File}
   */
  function file(path: string | URL, options?: BlobPropertyBag): BunFile;

  /**
   * A list of files embedded into the standalone executable, lexicographically sorted by name.
   *
   * The `name` of each file is its name in the executable, such as `"icon-a1b2c3d4.png"`.
   *
   * If the process is not a standalone executable, this array is empty.
   */
  const embeddedFiles: ReadonlyArray<Blob & { readonly name: string }>;

  /**
   * `true` when the current process is a standalone executable produced by
   * `bun build --compile`, or runs a file produced by `--no-compile-runtime`.
   * `false` otherwise.
   *
   * Unlike checking `Bun.embeddedFiles.length > 0`, reading this property does
   * not materialize embedded files as `Blob` objects.
   *
   * @example
   * ```ts
   * if (Bun.isStandaloneExecutable) {
   *   console.log("Running from a compiled binary");
   * }
   * ```
   */
  const isStandaloneExecutable: boolean;

  /**
   * `Blob` that uses the fastest system calls available to operate on files.
   *
   * This Blob is lazy: it does no work until you read from it. Errors propagate as promise rejections.
   *
   * `Blob.size` is not valid until the contents of the file are read at least once.
   * `Blob.type` is set based on the file extension when possible
   *
   * @example
   * ```js
   * const file = Bun.file(new TextEncoder().encode("./hello.json"));
   * console.log(file.type); // "application/json"
   * ```
   *
   * @param path The path to the file as a byte buffer (the buffer is copied). If the path starts with `s3://`, the file behaves like {@link S3File}
   */
  function file(path: ArrayBufferLike | Uint8Array<ArrayBuffer>, options?: BlobPropertyBag): BunFile;

  /**
   * [`Blob`](https://developer.mozilla.org/en-US/docs/Web/API/Blob) powered by the fastest system calls available for operating on files.
   *
   * This Blob is lazy: it does no work until you read from it.
   *
   * - `size` is not valid until the contents of the file are read at least once.
   *
   * @example
   * ```js
   * const file = Bun.file(fd);
   * ```
   *
   * @param fileDescriptor An open file descriptor
   */
  function file(fileDescriptor: number, options?: BlobPropertyBag): BunFile;

  /**
   * Allocate a new [`Uint8Array`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint8Array) without zeroing the bytes.
   *
   * This can be 3.5x faster than `new Uint8Array(size)`, but if you send uninitialized memory to your users (even unintentionally), it can leak anything recently in memory.
   */
  function allocUnsafe(size: number): Uint8Array<ArrayBuffer>;

  /**
   * Options for `Bun.inspect`
   */
  interface BunInspectOptions {
    /**
     * Whether to colorize the output
     */
    colors?: boolean;
    /**
     * The depth of the inspection
     */
    depth?: number;
    /**
     * Whether to sort the properties of the object
     */
    sorted?: boolean;
    /**
     * Whether to compact the output
     */
    compact?: boolean;
  }

  type WebSocketOptionsProtocolsOrProtocol =
    | {
        /**
         * Protocols to use for the WebSocket connection
         */
        protocols?: string | string[];
      }
    | {
        /**
         * Protocol to use for the WebSocket connection
         */
        protocol?: string;
      };

  type WebSocketOptionsTLS = {
    /**
     * Options for the TLS connection.
     *
     * Supports full TLS configuration including custom CA certificates,
     * client certificates, and other TLS settings (same as fetch).
     *
     * @example
     * ```ts
     * // Using BunFile for certificates
     * const ws = new WebSocket("wss://example.com", {
     *   tls: {
     *     ca: Bun.file("./ca.pem")
     *   }
     * });
     *
     * // Using Buffer
     * const ws = new WebSocket("wss://example.com", {
     *   tls: {
     *     ca: fs.readFileSync("./ca.pem")
     *   }
     * });
     * ```
     */
    tls?: TLSOptions & {
      /**
       * The Node.js spelling of `serverName`.
       */
      servername?: string;
      /**
       * Replaces the built-in hostname check, as in `fetch()` and `tls.connect()`.
       * Any truthy return value rejects the server, including the Promise of an
       * `async` function.
       * Through an HTTPS proxy it runs for the target's certificate only. The
       * proxy's certificate goes to `proxy.tls.checkServerIdentity`.
       * With `rejectUnauthorized: false` it still runs when the certificate
       * chain verified, but its result is not enforced.
       * @param hostname - The name the certificate is verified against: `serverName` if set, else the URL host
       * @param cert - The leaf certificate of the server, as in `fetch()`. Unlike in `tls.connect()`, it has no `issuerCertificate`
       * @returns An error if the server is unauthorized, otherwise undefined
       */
      checkServerIdentity?: NonNullable<import("node:tls").ConnectionOptions["checkServerIdentity"]>;
    };
  };

  type WebSocketOptionsHeaders = {
    /**
     * Headers to send to the server
     */
    headers?: import("node:http").OutgoingHttpHeaders | Headers | [string, string][];
  };

  type WebSocketOptionsProxy = {
    /**
     * HTTP proxy to use for the WebSocket connection.
     *
     * Can be a string URL, a URL instance, or an object with `url` and
     * optional `headers` and `tls`.
     *
     * @example
     * ```ts
     * // String format
     * const ws = new WebSocket("wss://example.com", {
     *   proxy: "http://proxy.example.com:8080"
     * });
     *
     * // With credentials
     * const ws = new WebSocket("wss://example.com", {
     *   proxy: "http://user:pass@proxy.example.com:8080"
     * });
     *
     * // Object format with custom headers
     * const ws = new WebSocket("wss://example.com", {
     *   proxy: {
     *     url: "http://proxy.example.com:8080",
     *     headers: {
     *       "Proxy-Authorization": "Bearer token"
     *     }
     *   }
     * });
     * ```
     */
    proxy?:
      | string
      | URL
      | {
          /**
           * The proxy URL (http:// or https://), as a string or a `URL`.
           */
          url: string | URL;
          /**
           * Custom headers to send to the proxy server.
           * Supports plain objects or Headers class instances.
           */
          headers?: import("node:http").OutgoingHttpHeaders | Headers;
          /**
           * TLS options for the connection to an `https://` proxy.
           *
           * If set, even to `{}` or `true`, the proxy uses only these options and the
           * target uses only the top-level `tls` option. Otherwise `tls`
           * applies to both connections.
           *
           * `serverName` and `checkServerIdentity` are the exception: the
           * top-level ones never apply to the proxy, only the ones given here.
           * By default the proxy's certificate is checked against the hostname
           * in the proxy URL.
           *
           * @example
           * ```ts
           * const ws = new WebSocket("wss://example.com", {
           *   proxy: {
           *     url: "https://proxy.internal:8443",
           *     tls: { ca: Bun.file("./proxy-ca.pem") }
           *   }
           * });
           * ```
           */
          tls?: WebSocketOptionsTLS["tls"] | boolean;
        };
  };

  type WebSocketOptionsCompression = {
    /**
     * Whether to offer the `permessage-deflate` extension in the WebSocket
     * upgrade request. Pass `false` to suppress the `Sec-WebSocket-Extensions`
     * header entirely — matching the `ws` package's `perMessageDeflate: false`
     * option.
     *
     * Defaults to `true` (the upgrade request advertises
     * `permessage-deflate; client_max_window_bits`). Any falsy value
     * (`false`, `null`, `0`, `""`, explicit `undefined`) disables the offer.
     *
     * @default true
     */
    perMessageDeflate?: boolean;
  };

  /**
   * Constructor options for the `Bun.WebSocket` client
   */
  type WebSocketOptions = WebSocketOptionsProtocolsOrProtocol &
    WebSocketOptionsTLS &
    WebSocketOptionsHeaders &
    WebSocketOptionsProxy &
    WebSocketOptionsCompression;

  interface WebSocketEventMap {
    close: CloseEvent;
    error: ErrorEvent;
    message: globalThis.MessageEvent;
    open: Event;
    /**
     * Fired when a Ping frame is received. Bun has already replied with a Pong.
     * `data` is the payload, typed according to `binaryType`. Not available in browsers.
     */
    ping: globalThis.MessageEvent;
    /**
     * Fired when a Pong frame is received. `data` is the payload, typed according
     * to `binaryType`. Not available in browsers.
     */
    pong: globalThis.MessageEvent;
  }

  /**
   * A WebSocket client implementation
   *
   * @example
   * ```ts
   * const ws = new WebSocket("ws://localhost:8080", {
   *  headers: {
   *    "x-custom-header": "hello",
   *  },
   * });
   *
   * ws.addEventListener("open", () => {
   *   console.log("Connected to server");
   * });
   *
   * ws.addEventListener("message", (event) => {
   *   console.log("Received message:", event.data);
   * });
   *
   * ws.send("Hello, server!");
   * ws.terminate();
   * ```
   */
  interface WebSocket extends EventTarget {
    /**
     * The URL of the WebSocket connection
     */
    readonly url: string;

    /**
     * Legacy URL property (same as url)
     * @deprecated Use url instead
     */
    readonly URL: string;

    /**
     * The current state of the connection
     */
    readonly readyState:
      typeof WebSocket.CONNECTING | typeof WebSocket.OPEN | typeof WebSocket.CLOSING | typeof WebSocket.CLOSED;

    /**
     * The number of bytes of data that have been queued using send() but not yet transmitted to the network
     */
    readonly bufferedAmount: number;

    /**
     * The protocol selected by the server
     */
    readonly protocol: string;

    /**
     * The extensions selected by the server
     */
    readonly extensions: string;

    /**
     * The type of `data` for binary `message`, `ping` and `pong` events: `Buffer`
     * (`"nodebuffer"`, the default), `ArrayBuffer` or `Blob`.
     */
    binaryType: "arraybuffer" | "blob" | "nodebuffer";

    /**
     * Event handler for open event
     */
    onopen: ((this: WebSocket, ev: Event) => any) | null;

    /**
     * Event handler for message event
     */
    onmessage: ((this: WebSocket, ev: globalThis.MessageEvent) => any) | null;

    /**
     * Event handler for error event. Fires when the connection fails, followed by a
     * `close` event with code `1006`. `ev.message` describes the failure. `ev.error` is
     * an `Error` that may have a `code`, such as `"ECONNREFUSED"`, `"ENOTFOUND"`,
     * `"SELF_SIGNED_CERT_IN_CHAIN"` or `"WS_ERR_INVALID_UTF8"`.
     */
    onerror: ((this: WebSocket, ev: ErrorEvent) => any) | null;

    /**
     * Event handler for close event. Fires once the connection closes. `code` and
     * `reason` come from the server's Close frame (`1005` if the frame had no code).
     * `code` is `1006` if the connection ended without a Close frame.
     */
    onclose: ((this: WebSocket, ev: CloseEvent) => any) | null;

    /**
     * Transmits data to the server
     * @param data The data to send to the server
     */
    send(data: string | ArrayBufferLike | ArrayBufferView | Blob): void;

    /**
     * Starts the closing handshake. Sends a Close frame and sets `readyState` to `CLOSING`.
     * The `close` event fires once the server replies with its own Close frame and closes
     * the connection. If the server hasn't done so after 30 seconds, Bun closes the connection.
     * @param code A close code an endpoint is allowed to send (RFC 6455): `1000`-`1014` except
     * the reserved `1004`-`1006`, or `3000`-`4999`. Any other code throws an `InvalidAccessError`.
     * If omitted, the Close frame has no code or reason.
     * @param reason A human-readable string explaining why the connection is closing. Throws a
     * `SyntaxError` if longer than 123 bytes of UTF-8
     */
    close(code?: number, reason?: string): void;

    /**
     * Sends a ping frame to the server
     * @param data Optional data to include in the ping frame
     */
    ping(data?: string | ArrayBufferLike | ArrayBufferView | Blob): void;

    /**
     * Sends a pong frame to the server
     * @param data Optional data to include in the pong frame
     */
    pong(data?: string | ArrayBufferLike | ArrayBufferView | Blob): void;

    /**
     * Immediately terminates the connection
     */
    terminate(): void;

    /**
     * Stops reading from the underlying socket, so the peer sees TCP
     * backpressure instead of the client buffering in memory. Messages
     * already received may still be dispatched. A pause before the
     * connection opens takes effect once it does.
     * @returns `true` if the socket was paused (or will be on open), `false` if there is no socket to pause
     */
    pause(): boolean;

    /**
     * Resumes reading from the underlying socket after `pause()`.
     * @returns `true` if the socket was resumed (or will be on open), `false` if there is no socket to resume
     */
    resume(): boolean;

    /**
     * Whether the connection is currently paused via `pause()`.
     */
    readonly isPaused: boolean;

    /**
     * Registers an event handler of a specific event type on the WebSocket.
     * @param type A case-sensitive string representing the event type to listen for
     * @param listener The function to be called when the event occurs
     * @param options An options object that specifies characteristics about the event listener
     */
    addEventListener<K extends keyof WebSocketEventMap>(
      type: K,
      listener: (this: WebSocket, ev: WebSocketEventMap[K]) => any,
      options?: boolean | AddEventListenerOptions,
    ): void;
    addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ): void;

    /**
     * Removes an event listener previously registered with addEventListener()
     * @param type A case-sensitive string representing the event type to remove
     * @param listener The function to remove from the event target
     * @param options An options object that specifies characteristics about the event listener
     */
    removeEventListener<K extends keyof WebSocketEventMap>(
      type: K,
      listener: (this: WebSocket, ev: WebSocketEventMap[K]) => any,
      options?: boolean | EventListenerOptions,
    ): void;
    removeEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ): void;

    /** @deprecated Use instance property instead */
    readonly CONNECTING: 0;
    /** @deprecated Use instance property instead */
    readonly OPEN: 1;
    /** @deprecated Use instance property instead */
    readonly CLOSING: 2;
    /** @deprecated Use instance property instead */
    readonly CLOSED: 3;
  }

  /**
   * Pretty-prints an object to a `string`, the same as {@link console.log}
   *
   * Supports JSX
   *
   * @param arg The value to inspect
   * @param options Options for the inspection
   */
  function inspect(arg: any, options?: BunInspectOptions): string;
  namespace inspect {
    /**
     * Symbol for declaring a custom inspect function on an object. Same as `util.inspect.custom` in Node.js.
     */
    const custom: typeof import("util").inspect.custom;

    /**
     * Pretty-print an object or array as a table
     *
     * Like {@link console.table}, except it returns a string
     */
    function table(tabularData: object | unknown[], properties?: string[], options?: { colors?: boolean }): string;
    function table(tabularData: object | unknown[], options?: { colors?: boolean }): string;
  }

  interface MMapOptions {
    /**
     * Sets MAP_SYNC flag on Linux. Ignored on macOS due to lack of support.
     */
    sync?: boolean;
    /**
     * Whether other processes see writes immediately.
     * `true` maps with MAP_SHARED; `false` maps with MAP_PRIVATE.
     * @default true
     */
    shared?: boolean;
    /**
     * Byte offset into the file where the mapping starts.
     * @default 0
     */
    offset?: number | bigint;
    /**
     * Maximum number of bytes to map. Clamped to the file size
     * (minus `offset`). Defaults to mapping the rest of the file.
     */
    size?: number | bigint;
  }
  /**
   * Open a file as a live-updating `Uint8Array` without copying memory
   * - Writing to the array writes to the file.
   * - Reading from the array reads from the file.
   *
   * This uses the [`mmap()`](https://man7.org/linux/man-pages/man2/mmap.2.html) syscall.
   *
   * ---
   *
   * This API inherently has some rough edges:
   * - It does not support empty files. It throws a `SystemError` with `EINVAL`
   * - Usage on shared/networked filesystems is discouraged. It is very slow.
   * - Deleting or truncating the file crashes Bun with a segmentation fault.
   *
   * ---
   *
   * To close the file, set the array to `null`; it is garbage collected eventually.
   */
  function mmap(path: string, opts?: MMapOptions): Uint8Array<ArrayBuffer>;

  /**
   * Write to stdout
   */
  const stdout: BunFile;

  /**
   * Write to stderr
   */
  const stderr: BunFile;

  /**
   * Read from stdin
   *
   * This is a read-only BunFile
   */
  const stdin: BunFile;

  type StringLike = string | { toString(): string };

  /**
   * Valid inputs for {@link color}
   *
   * @category Utilities
   */
  type ColorInput =
    | { r: number; g: number; b: number; a?: number }
    | [number, number, number]
    | [number, number, number, number]
    | Uint8Array<ArrayBuffer>
    | Uint8ClampedArray<ArrayBuffer>
    | Float32Array
    | Float64Array
    | string
    | number
    | { toString(): string };

  /**
   * Converts a color to a different format
   *
   * @category Utilities
   *
   * @param input A value that could possibly be a color
   * @param outputFormat An optional output format
   */
  function color(
    input: ColorInput,
    outputFormat?:
      /**
       * True color ANSI color string, for use in terminals
       * @example \x1b[38;2;100;200;200m
       */
      | "ansi"
      | "ansi-16"
      /**
       * Alias of `ansi-16`
       */
      | "ansi_16"
      | "ansi-16m"
      /**
       * Aliases of `ansi-16m`
       */
      | "ansi_16m"
      | "ansi-24bit"
      | "ansi-truecolor"
      /**
       * 256 color ANSI color string, for use in terminals which don't support true color
       *
       * Tries to match closest 24-bit color to 256 color palette
       */
      | "ansi-256"
      /**
       * Aliases of `ansi-256`
       */
      | "ansi_256"
      | "ansi256"
      /**
       * Picks the format that produces the shortest output
       */
      | "css"
      /**
       * Lowercase hex color string without alpha
       * @example #ff9800
       */
      | "hex"
      /**
       * Uppercase hex color string without alpha
       * @example #FF9800
       */
      | "HEX"
      /**
       * @example hsl(35.764706, 100%, 50%)
       */
      | "hsl"
      /**
       * @example lab(72.732764% 33.938198 -25.311619)
       */
      | "lab"
      /**
       * @example 16750592
       */
      | "number"
      /**
       * RGB color string without alpha
       * @example rgb(255, 152, 0)
       */
      | "rgb"
      /**
       * RGB color string with alpha
       * @example rgba(255, 152, 0, 1)
       */
      | "rgba",
  ): string | null;

  /**
   * Convert any color input to rgb
   * @param input Any color input
   * @param outputFormat Specify `[rgb]` to output as a `[r, g, b]` array
   */
  function color(input: ColorInput, outputFormat: "[rgb]"): [number, number, number] | null;
  /**
   * Convert any color input to rgba
   * @param input Any color input
   * @param outputFormat Specify `[rgba]` to output as a `[r, g, b, a]` array
   */
  function color(input: ColorInput, outputFormat: "[rgba]"): [number, number, number, number] | null;
  /**
   * Convert any color input to rgba
   * @param input Any color input
   * @param outputFormat `[r,g,b,a]` is an alias of `[rgba]`
   */
  function color(input: ColorInput, outputFormat: "[r,g,b,a]"): [number, number, number, number] | null;
  /**
   * Convert any color input to rgb
   * @param input Any color input
   * @param outputFormat Specify `{rgb}` to output as an object with `r`, `g`, and `b` properties
   */
  function color(input: ColorInput, outputFormat: "{rgb}"): { r: number; g: number; b: number } | null;
  /**
   * Convert any color input to rgb
   * @param input Any color input
   * @param outputFormat `{r,g,b}` is an alias of `{rgb}`
   */
  function color(input: ColorInput, outputFormat: "{r,g,b}"): { r: number; g: number; b: number } | null;
  /**
   * Convert any color input to rgba
   * @param input Any color input
   * @param outputFormat Specify `{rgba}` to output as an object with `r`, `g`, `b`, and `a` properties
   */
  function color(input: ColorInput, outputFormat: "{rgba}"): { r: number; g: number; b: number; a: number } | null;
  /**
   * Convert any color input to a number
   * @param input Any color input
   * @param outputFormat Specify `number` to output as a number
   */
  function color(input: ColorInput, outputFormat: "number"): number | null;

  interface ModuleGraphOptions {
    /**
     * Values for free identifiers in all of the graph's module code
     * (e.g. `{ process: myProcess, fetch: myFetch }`). Graphs constructed
     * with the same set of names share their ES modules' compiled code with
     * each other.
     */
    globals?: Record<string, unknown> | undefined;
    /**
     * Called with the uncaught exceptions and unhandled rejections that happen
     * in this graph's context, instead of the process-wide
     * `uncaughtException` / `unhandledRejection` handling. `kind` says which.
     *
     * An error is the graph's when it happens in the graph's context, whoever
     * wrote the code that threw: the graph's modules and what they start, and
     * what the host calls through {@link ModuleGraph.run}. A function of the
     * graph's that the host calls directly runs in the host's context, and
     * its errors are the host's. The promise {@link ModuleGraph.import}
     * returns is its caller's.
     *
     * The handler runs in the context the graph was made in, so what it throws
     * or rejects is that context's: the host's, when the host made the graph.
     *
     * Without an `onError`, errors go to the `onError` of the graph in whose
     * context this graph was made, and to the process-wide path when the host
     * made it.
     *
     * @see https://bun.com/docs/runtime/module-graph#errors
     */
    onError?: ((error: unknown, kind: "uncaughtException" | "unhandledRejection") => void) | undefined;
  }

  /**
   * A further instantiation of ES module graphs in **this** global object.
   *
   * Every graph that loads a file shares that file's parsed code and
   * bytecode with every other graph and with the host, and for ES modules
   * the JIT-compiled code too; each graph gets its own module-level state
   * (top-level bindings, classes, closures), its own module registry for
   * `import` / `import()`, its own `require.cache` (`require()`,
   * `import.meta.require()` and `createRequire()` called from the graph's
   * code load into it), its own `import.meta`, and its own values for the
   * names in `globals`. Everything else — `globalThis`, `process`,
   * intrinsics, builtin modules (so `require("node:module")._cache` is the
   * host's cache), native
   * addons, the event loop — is the global object's, shared: this runs
   * instances of a program side by side, it is not a sandbox.
   *
   * A graph has a context of its own for timers and I/O. Everything its
   * code opens — timers, `Bun.serve` / `Bun.listen` servers, sockets,
   * `fetch()` requests, watchers, child processes — belongs to the graph,
   * and {@link ModuleGraph.dispose} closes all of it. The context follows
   * the graph's code through `await`, timers, socket handlers and the
   * listeners of what it made, the way `AsyncLocalStorage` stores do
   * (creating the first graph turns that tracking on for the process). Code
   * of the graph that the host calls directly runs in the host's context;
   * use {@link ModuleGraph.run} to call it in the graph's.
   *
   * @experimental
   * @example
   * ```ts
   * const graph = new Bun.ModuleGraph({
   *   globals: { process: Object.create(process, { env: { value: { NAME: "a" } } }) },
   *   onError: (err, kind) => console.error(kind, err),
   * });
   * const app = await graph.import("./app.mjs"); // app.mjs's exports, for this graph
   * graph.run(() => app.start()); // what start() opens is the graph's
   * graph.dispose(); // and is closed here
   * ```
   */
  class ModuleGraph {
    constructor(options?: ModuleGraphOptions);
    /**
     * The graph whose context the calling code is running in
     * (what it opens now would belong to that graph), or `undefined` in the
     * host's context. For host functions shared by several graphs, and for
     * asserting that a call went through {@link ModuleGraph.run}.
     */
    static readonly current: ModuleGraph | undefined;
    /**
     * Load `specifier` (resolved against `process.cwd()` when relative) and
     * instantiate it and its dependencies into this graph, evaluating what
     * has not been evaluated in this graph yet.
     *
     * The first module imported into a graph is its main module:
     * `import.meta.main` is true in it and in no other module of the graph.
     *
     * @param specifier module specifier, as for `import()`
     * @returns the module's namespace object for this graph
     */
    import<T = any>(specifier: string): Promise<T>;
    /**
     * Call `fn` inside the graph's context: what `fn` and everything it
     * starts open belongs to the graph.
     *
     * Throws `ERR_INVALID_STATE` once the graph is disposed.
     *
     * @returns what `fn` returns
     */
    run<A extends unknown[], R>(fn: (...args: A) => R, ...args: A): R;
    /**
     * Closes everything the graph's code opened (and disposes any graph its
     * code made), and drops the graph's modules: `graph.import()` and
     * `graph.run()` fail from here on, the graph's `require()` throws, and
     * modules that had not run yet never will.
     *
     * The graph is told nothing, like a worker that was terminated: no
     * `close` handler, `onExit` or `'error'` event is called, and no promise
     * is settled — one waiting on the graph's work (a `fetch()`, a child's
     * `exited`, an `import()` still loading) stays pending. Microtasks and
     * `process.nextTick` callbacks it had already queued still run once; what
     * they start reports nothing either. Objects the graph's code made (a
     * socket, a worker, a stream) no longer work, for the host either.
     *
     * Not a sandbox: synchronous calls run to completion. Idempotent.
     *
     * @see https://bun.com/docs/runtime/module-graph#disposing
     */
    dispose(): void;
    [Symbol.dispose](): void;
  }

  /**
   * Bun.semver parses and compares version numbers.
   */
  namespace semver {
    /**
     * Tests whether `version` satisfies `range`. Both arguments are stringified first.
     */
    function satisfies(version: StringLike, range: StringLike): boolean;

    /**
     * Returns 0 if the versions are equal, 1 if `v1` is greater, or -1 if `v2` is greater.
     * Throws an error if either version is invalid.
     */
    function order(v1: StringLike, v2: StringLike): -1 | 0 | 1;
  }

  /**
   * Compare text and arrays, and create, parse and apply unified diffs.
   *
   * @see https://bun.com/docs/runtime/diff
   *
   * @category Utilities
   */
  namespace diff {
    /**
     * A run of tokens that were kept, removed or added.
     */
    interface Change<T = string> {
      /** The tokens of the run: joined for text, an array for {@link arrays}. */
      value: T;
      /** The run is only in the new input. */
      added: boolean;
      /** The run is only in the old input. */
      removed: boolean;
      /** The number of tokens (lines, words, characters or elements) in `value`. */
      count: number;
    }

    interface Options {
      /**
       * Return `undefined` when the diff adds and removes more than this many tokens in total.
       * An integer from 0, or `Infinity`.
       *
       * @default Infinity
       */
      maxEditLength?: number | undefined;
    }

    interface TextOptions extends Options {
      /**
       * Tokens match if they are equal after `toLowerCase()`. What is kept comes from the new text.
       *
       * @default false
       */
      ignoreCase?: boolean | undefined;
    }

    interface LinesOptions extends TextOptions {
      /**
       * Lines match if they are equal after `trim()`. What is kept comes from the new text.
       *
       * @default false
       */
      ignoreWhitespace?: boolean | undefined;
      /**
       * Replace each `\r\n` with `\n` in both texts first, like `diff --strip-trailing-cr`.
       *
       * @default false
       */
      stripTrailingCr?: boolean | undefined;
    }

    interface HunksOptions extends LinesOptions {
      /**
       * The number of unchanged lines before and after each change, like `diff -U`.
       * An integer from 0, or `Infinity` for the whole file.
       *
       * @default 3
       */
      context?: number | undefined;
    }

    interface PatchOptions extends HunksOptions {
      /**
       * The name in the `---` line. Defaults to `newFileName`.
       * Without either name, the patch has no `---` and `+++` lines.
       */
      oldFileName?: string | undefined;
      /** The name in the `+++` line. Defaults to `oldFileName`. */
      newFileName?: string | undefined;
      /** Text after the name in the `---` line, such as a timestamp. It needs a file name and has to be one line. */
      oldHeader?: string | undefined;
      /** Text after the name in the `+++` line, such as a timestamp. It needs a file name and has to be one line. */
      newHeader?: string | undefined;
    }

    /**
     * One `@@` section of a unified diff.
     */
    interface Hunk {
      /** The first line of the hunk in the old text, from 1. If `oldLines` is 0, the line after the hunk. */
      oldStart: number;
      /** The number of lines the hunk keeps or removes. */
      oldLines: number;
      /** The first line of the hunk in the new text, from 1. If `newLines` is 0, the line after the hunk. */
      newStart: number;
      /** The number of lines the hunk keeps or adds. */
      newLines: number;
      /**
       * Each line without its `\n`, after `" "` (kept), `"-"` (removed) or `"+"` (added).
       * `"\\ No newline at end of file"` follows a line that has no `\n`.
       */
      lines: string[];
    }

    /**
     * What a patch changes in one file. A property is absent when the patch does not say.
     */
    interface FilePatch {
      /** The name in an `Index:` or `diff -r` line. */
      index?: string;
      oldFileName?: string;
      /** The text after the name in the `---` line. */
      oldHeader?: string;
      newFileName?: string;
      /** The text after the name in the `+++` line. */
      newHeader?: string;
      /** The file mode before the change, in octal, like `"100644"`. Git only. */
      oldMode?: string;
      /** The file mode after the change, in octal, like `"100755"`. Git only. */
      newMode?: string;
      /** The section starts with `diff --git`. */
      isGit?: boolean;
      isRename?: boolean;
      isCopy?: boolean;
      isCreate?: boolean;
      isDelete?: boolean;
      /** Git reports a change to a binary file, which has no hunks. */
      isBinary?: boolean;
      hunks: Hunk[];
    }

    /**
     * Compare two strings line by line. A line includes its `\n` or `\r\n`.
     *
     * @returns The changes, or `undefined` if there are more than `maxEditLength` edits
     *
     * @example
     * ```ts
     * Bun.diff.lines("a\nb\n", "a\nc\n");
     * // [
     * //   { value: "a\n", added: false, removed: false, count: 1 },
     * //   { value: "b\n", added: false, removed: true, count: 1 },
     * //   { value: "c\n", added: true, removed: false, count: 1 },
     * // ]
     * ```
     */
    function lines(oldText: string, newText: string, options?: LinesOptions & { maxEditLength?: undefined }): Change[];
    function lines(oldText: string, newText: string, options?: LinesOptions): Change[] | undefined;

    /**
     * Compare two strings word by word. A token is a word of letters, digits and `_`, a run of spaces,
     * a line ending, or any other single character. In scripts without spaces between words,
     * like Chinese, Japanese and Thai, each character is a token.
     *
     * @returns The changes, or `undefined` if there are more than `maxEditLength` edits
     */
    function words(oldText: string, newText: string, options?: TextOptions & { maxEditLength?: undefined }): Change[];
    function words(oldText: string, newText: string, options?: TextOptions): Change[] | undefined;

    /**
     * Compare two strings by Unicode code point.
     *
     * @returns The changes, or `undefined` if there are more than `maxEditLength` edits
     */
    function chars(oldText: string, newText: string, options?: TextOptions & { maxEditLength?: undefined }): Change[];
    function chars(oldText: string, newText: string, options?: TextOptions): Change[] | undefined;

    /**
     * Compare two arrays element by element, with `===`.
     *
     * @returns The changes, or `undefined` if there are more than `maxEditLength` edits
     */
    function arrays<T>(
      oldArray: readonly T[],
      newArray: readonly T[],
      options?: Options & { maxEditLength?: undefined },
    ): Change<T[]>[];
    function arrays<T>(oldArray: readonly T[], newArray: readonly T[], options?: Options): Change<T[]>[] | undefined;

    /**
     * Compare two strings line by line and group the changes into the hunks of a unified diff.
     *
     * @returns The hunks, or `undefined` if there are more than `maxEditLength` edits
     */
    function hunks(oldText: string, newText: string, options?: HunksOptions & { maxEditLength?: undefined }): Hunk[];
    function hunks(oldText: string, newText: string, options?: HunksOptions): Hunk[] | undefined;

    /**
     * Compare two strings line by line and format the result as a unified diff, like `diff -u`.
     *
     * @returns The patch, `""` if the strings are equal, or `undefined` if there are more than `maxEditLength` edits
     *
     * @example
     * ```ts
     * Bun.diff.createPatch("a\nb\n", "a\nc\n", { oldFileName: "file.txt" });
     * // --- file.txt
     * // +++ file.txt
     * // @@ -1,2 +1,2 @@
     * //  a
     * // -b
     * // +c
     * ```
     */
    function createPatch(
      oldText: string,
      newText: string,
      options?: PatchOptions & { maxEditLength?: undefined },
    ): string;
    function createPatch(oldText: string, newText: string, options?: PatchOptions): string | undefined;

    /**
     * Parse a unified diff, as written by `diff -u`, `git diff`, `git format-patch`, `svn diff` or `hg diff`.
     *
     * @returns One entry for each file
     * @throws SyntaxError if a hunk or a file header is malformed
     */
    function parsePatch(patch: string): FilePatch[];

    /**
     * Apply a patch for one file to `source`.
     *
     * The lines that a hunk keeps and removes have to match exactly. If they don't match at
     * `oldStart`, Bun uses the nearest line where they do, within a limit on the steps of that search.
     * If `source` only has `\r\n` line endings and the patch only has `\n`, or the reverse, the patch
     * is converted first.
     *
     * @param patch A unified diff, a file from {@link parsePatch}, or hunks
     * @returns The patched text
     * @throws Error with the code `ERR_PATCH_DOES_NOT_APPLY` if a hunk does not match
     * @throws SyntaxError if `patch` is not a unified diff, or is malformed
     * @throws TypeError if `patch` changes several files, or is a binary patch from `git diff`
     */
    function applyPatch(
      source: string,
      patch: string | Pick<FilePatch, "hunks" | "isBinary"> | Pick<Hunk, "oldStart" | "lines">[],
    ): string;
  }

  namespace unsafe {
    /**
     * Cast bytes to a `String` without copying. This is the fastest way to get a `String` from a `Uint8Array` or `ArrayBuffer`.
     *
     * **Only use this for ASCII strings**. If there are non-ASCII characters, your application may crash or hit confusing bugs such as `"foo" !== "foo"`.
     *
     * **The input buffer must not be garbage collected**. Hold a reference to it for the lifetime of the string.
     */
    function arrayBufferToString(buffer: Uint8Array<ArrayBuffer> | ArrayBufferLike): string;

    /**
     * Cast bytes to a `String` without copying. This is the fastest way to get a `String` from a `Uint16Array`
     *
     * **The input must be a UTF-16 encoded string**. This API does no validation whatsoever.
     *
     * **The input buffer must not be garbage collected**. Hold a reference to it for the lifetime of the string.
     */

    function arrayBufferToString(buffer: Uint16Array): string;

    /**
     * Force the garbage collector to run extremely often,
     * especially inside `bun:test`.
     *
     * - `0`: default, disable
     * - `1`: asynchronously call the garbage collector more often
     * - `2`: synchronously call the garbage collector more often.
     *
     * This is a global setting. It's useful for debugging seemingly random crashes.
     *
     * `BUN_GARBAGE_COLLECTOR_LEVEL` environment variable is also supported.
     *
     * @param level The level to set: `0`, `1`, or `2`
     * @returns The previous level
     */
    function gcAggressionLevel(level?: 0 | 1 | 2): 0 | 1 | 2;

    /**
     * Dump the mimalloc heap to the console
     */
    function mimallocDump(): void;

    /**
     * Scale JavaScriptCore's JIT tier-up thresholds for the current thread's VM.
     *
     * `1` is the normal JIT policy. A value `> 1` makes the JIT that many times more
     * reluctant to compile, e.g. during a burst of run-once startup code; it stays in
     * effect until the next call. `bun build --compile` executables can start with a
     * scale baked in (`compile.jitPolicy` / `--compile-jit-policy`) and call
     * `setJITPolicy(1)` once interactive.
     *
     * @param scale a finite number `>= 1`
     * @throws {TypeError} if `scale` is not a number
     * @throws {RangeError} if `scale` is not finite or `< 1`
     */
    function setJITPolicy(scale: number): void;

    /**
     * Per-process memory footprint in bytes: the memory that only this
     * process keeps the machine from reusing.
     *
     * Backed by `task_info(TASK_VM_INFO).phys_footprint` on macOS (the same
     * number `process.memoryUsage.rss()` reports there), `Pss:` from
     * `/proc/self/smaps_rollup` on Linux (shared pages are split between the
     * processes that map them), and `PrivateUsage` on Windows (this process's
     * commit charge). Returns `undefined` on platforms with no such accessor;
     * callers should fall back: `Bun.unsafe.memoryFootprint() ?? process.memoryUsage.rss()`.
     */
    function memoryFootprint(): number | undefined;
  }

  type DigestEncoding = "utf8" | "ucs2" | "utf16le" | "latin1" | "ascii" | "base64" | "base64url" | "hex";

  /**
   * Whether ANSI colors are enabled for stdin and stdout
   *
   * Used for {@link console.log}
   */
  const enableANSIColors: boolean;

  /**
   * Absolute path of the script that launched Bun
   *
   * @example "/never-gonna-give-you-up.js"
   */
  const main: string;

  /**
   * Manually trigger the garbage collector
   *
   * This does two things:
   * 1. It tells JavaScriptCore to run the garbage collector
   * 2. It tells [mimalloc](https://github.com/microsoft/mimalloc) to clean up fragmented memory. Mimalloc manages the heap not used in JavaScriptCore.
   *
   * @param force Synchronously run the garbage collector
   */
  function gc(force?: boolean): void;

  /**
   * JavaScriptCore engine's internal heap snapshot format
   *
   * For a snapshot Chrome DevTools can read, use {@link generateHeapSnapshot} with the `"v8"` format.
   */
  interface HeapSnapshot {
    /** 2 */
    version: number;

    /** "Inspector" */
    type: string;

    nodes: number[];

    nodeClassNames: string[];
    edges: number[];
    edgeTypes: string[];
    edgeNames: string[];
  }

  /**
   * Returns the number of nanoseconds since the process was started, measured with a
   * high-resolution monotonic system timer.
   *
   * JavaScript numbers are IEEE 754 doubles, which represent integers exactly only up to
   * 2^53 - 1 (`Number.MAX_SAFE_INTEGER`). After about 14.8 weeks of uptime the nanosecond
   * count exceeds that, so the returned value keeps counting but loses precision.
   *
   * @returns Nanoseconds since the process started
   */
  function nanoseconds(): number;

  /**
   * Generates a heap snapshot in JavaScriptCore's format. View it with `bun --inspect` or
   * Safari's Web Inspector
   */
  function generateHeapSnapshot(format?: "jsc"): HeapSnapshot;

  /**
   * Generates a V8 heap snapshot for use with Chrome DevTools or Visual Studio Code
   *
   * Returns a JSON string you can save to a file.
   *
   * @example
   * ```ts
   * const snapshot = Bun.generateHeapSnapshot("v8");
   * await Bun.write("heap.heapsnapshot", snapshot);
   * ```
   */
  function generateHeapSnapshot(format: "v8"): string;

  /**
   * Generates a V8 heap snapshot as an `ArrayBuffer` containing the UTF-8 encoded JSON.
   *
   * This avoids the overhead of creating a JavaScript string for large heap snapshots.
   *
   * @example
   * ```ts
   * const snapshot = Bun.generateHeapSnapshot("v8", "arraybuffer");
   * await Bun.write("heap.heapsnapshot", snapshot);
   * ```
   */
  function generateHeapSnapshot(format: "v8", encoding: "arraybuffer"): ArrayBuffer;

  /**
   * The next time JavaScriptCore is idle, clear unused memory and attempt to reduce the heap size.
   *
   * @deprecated
   */
  function shrink(): void;

  /**
   * Open a file in your local editor. The editor is detected from `$VISUAL` or `$EDITOR`
   *
   * @param path Path of the file to open
   * @param options Editor, line, and column overrides
   */
  function openInEditor(path: string, options?: EditorOptions): void;

  var fetch: typeof globalThis.fetch;

  interface EditorOptions {
    editor?: "vscode" | "subl";
    line?: number;
    column?: number;
  }

  /**
   * This class only exists in types
   */
  abstract class CryptoHashInterface<T> {
    /**
     * The number of bytes the hash produces
     */
    readonly byteLength: number;

    /**
     * Update the hash with data
     *
     * @param data Data to add to the hash
     */
    update(data: Bun.BlobOrStringOrBuffer): T;

    /**
     * Finalize the hash
     *
     * @param encoding `DigestEncoding` to return the hash in. If none is provided, the hash is returned as a `Uint8Array`
     */
    digest(encoding: DigestEncoding): string;

    /**
     * Finalize the hash
     *
     * @param hashInto `TypedArray` to write the hash into. Faster than creating a new one each time
     */
    digest(hashInto?: NodeJS.TypedArray): NodeJS.TypedArray;

    /**
     * Run the hash over the given data
     *
     * @param input `string`, `Uint8Array`, or `ArrayBuffer` to hash. `Uint8Array` or `ArrayBuffer` is faster.
     *
     * @param hashInto `TypedArray` to write the hash into. Faster than creating a new one each time
     */
    static hash(input: Bun.BlobOrStringOrBuffer, hashInto?: NodeJS.TypedArray): NodeJS.TypedArray;

    /**
     * Run the hash over the given data
     *
     * @param input `string`, `Uint8Array`, or `ArrayBuffer` to hash. `Uint8Array` or `ArrayBuffer` is faster.
     *
     * @param encoding `DigestEncoding` to return the hash in
     */
    static hash(input: Bun.BlobOrStringOrBuffer, encoding: DigestEncoding): string;
  }

  type SupportedCryptoAlgorithms =
    | "blake2b256"
    | "blake2b512"
    | "blake2s256"
    | "md4"
    | "md5"
    | "ripemd160"
    | "sha1"
    | "sha224"
    | "sha256"
    | "sha384"
    | "sha512"
    | "sha512-224"
    | "sha512-256"
    | "sha3-224"
    | "sha3-256"
    | "sha3-384"
    | "sha3-512"
    | "shake128"
    | "shake256";

  /**
   * Hardware-accelerated cryptographic hash functions
   *
   * Used for `crypto.createHash()`
   */
  class CryptoHasher {
    /**
     * The algorithm chosen to hash the data
     */
    readonly algorithm: SupportedCryptoAlgorithms;

    /**
     * The length of the output hash in bytes
     */
    readonly byteLength: number;

    /**
     * Create a new hasher
     *
     * @param algorithm The algorithm to use. See {@link algorithms} for a list of supported algorithms
     * @param hmacKey Optional key for HMAC. If not provided, the hasher is a regular (non-HMAC) hasher.
     */
    constructor(algorithm: SupportedCryptoAlgorithms, hmacKey?: string | NodeJS.TypedArray);

    /**
     * Update the hash with data
     *
     * @param input Data to add to the hash. `Uint8Array` or `ArrayBuffer` is faster than a string
     */
    update(input: Bun.BlobOrStringOrBuffer, inputEncoding?: import("crypto").Encoding): CryptoHasher;

    /**
     * Perform a deep copy of the hasher
     */
    copy(): CryptoHasher;

    /**
     * Finalize the hash. Resets the CryptoHasher so it can be reused.
     *
     * @param encoding `DigestEncoding` to return the hash in
     */
    digest(encoding: DigestEncoding): string;

    /**
     * Finalize the hash and return a `Buffer`
     */
    digest(): Buffer;

    /**
     * Finalize the hash
     *
     * @param hashInto `TypedArray` to write the hash into. Faster than creating a new one each time. It must hold at least {@link byteLength} bytes. `shake128` and `shake256` fill all of it.
     */
    digest(hashInto: NodeJS.TypedArray): NodeJS.TypedArray;

    /**
     * Run the hash over the given data
     *
     * @param input `string`, `Uint8Array`, or `ArrayBuffer` to hash. `Uint8Array` or `ArrayBuffer` is faster.
     */
    static hash(algorithm: SupportedCryptoAlgorithms, input: Bun.BlobOrStringOrBuffer): Buffer;

    /**
     * Run the hash over the given data
     *
     * @param input `string`, `Uint8Array`, or `ArrayBuffer` to hash. `Uint8Array` or `ArrayBuffer` is faster.
     *
     * @param hashInto `TypedArray` to write the hash into. Faster than creating a new one each time
     */
    static hash(
      algorithm: SupportedCryptoAlgorithms,
      input: Bun.BlobOrStringOrBuffer,
      hashInto: NodeJS.TypedArray,
    ): NodeJS.TypedArray;

    /**
     * Run the hash over the given data
     *
     * @param input `string`, `Uint8Array`, or `ArrayBuffer` to hash. `Uint8Array` or `ArrayBuffer` is faster.
     *
     * @param encoding `DigestEncoding` to return the hash in
     */
    static hash(
      algorithm: SupportedCryptoAlgorithms,
      input: Bun.BlobOrStringOrBuffer,
      encoding: DigestEncoding,
    ): string;

    /**
     * List of supported hash algorithms
     *
     * These are hardware accelerated with BoringSSL
     */
    static readonly algorithms: SupportedCryptoAlgorithms[];
  }

  /**
   * Returns a `Promise` that resolves after the given number of milliseconds,
   * or at the given {@link Date}. Like {@link setTimeout}, except it returns a
   * `Promise`.
   *
   * @category Utilities
   *
   * @param ms milliseconds to wait before resolving the promise. This is a
   * minimum; it may take longer. Pass a {@link Date} to sleep until that time
   * is reached.
   *
   * @example
   * ## Sleep for 1 second
   * ```ts
   * import { sleep } from "bun";
   *
   * await sleep(1000);
   * ```
   * ## Sleep for 10 milliseconds
   * ```ts
   * await Bun.sleep(10);
   * ```
   * ## Sleep until `Date`
   *
   * ```ts
   * const target = new Date();
   * target.setSeconds(target.getSeconds() + 1);
   * await Bun.sleep(target);
   * ```
   * Internally, `Bun.sleep` is the equivalent of
   * ```ts
   * await new Promise((resolve) => setTimeout(resolve, ms));
   * ```
   * `Bun.sleep` and the imported `sleep` function are interchangeable.
   */
  function sleep(ms: number | Date): Promise<void>;

  /**
   * Block the thread for a given number of milliseconds.
   *
   * Internally, it calls [nanosleep(2)](https://man7.org/linux/man-pages/man2/nanosleep.2.html)
   */
  function sleepSync(ms: number): void;

  /**
   * Hash `input` using [SHA-2 512/256](https://en.wikipedia.org/wiki/SHA-2#Comparison_of_SHA_functions)
   *
   * This hashing function balances speed with cryptographic strength. It does not encrypt or decrypt data.
   *
   * The implementation uses [BoringSSL](https://boringssl.googlesource.com/boringssl) (used in Chromium & Go)
   *
   * The equivalent `openssl` command is:
   *
   * ```bash
   * # You will need OpenSSL 3 or later
   * openssl sha512-256 /path/to/file
   * ```
   *
   * @category Utilities
   *
   * @param input `string`, `Uint8Array`, or `ArrayBuffer` to hash. `Uint8Array` or `ArrayBuffer` is faster
   * @param hashInto optional `Uint8Array` to write the hash to. 32 bytes minimum.
   */
  function sha(input: Bun.StringOrBuffer, hashInto?: NodeJS.TypedArray): NodeJS.TypedArray;

  /**
   * Hash `input` using [SHA-2 512/256](https://en.wikipedia.org/wiki/SHA-2#Comparison_of_SHA_functions)
   *
   * This hashing function balances speed with cryptographic strength. It does not encrypt or decrypt data.
   *
   * The implementation uses [BoringSSL](https://boringssl.googlesource.com/boringssl) (used in Chromium & Go)
   *
   * The equivalent `openssl` command is:
   *
   * ```bash
   * # You will need OpenSSL 3 or later
   * openssl sha512-256 /path/to/file
   * ```
   *
   * @category Utilities
   *
   * @param input `string`, `Uint8Array`, or `ArrayBuffer` to hash. `Uint8Array` or `ArrayBuffer` is faster
   * @param encoding `DigestEncoding` to return the hash in
   */
  function sha(input: Bun.StringOrBuffer, encoding: DigestEncoding): string;

  /**
   * This is not the default because it's not cryptographically secure and it's slower than {@link SHA512}
   *
   * Consider {@link SHA512_256} instead
   */
  class SHA1 extends CryptoHashInterface<SHA1> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 20;
  }
  class MD5 extends CryptoHashInterface<MD5> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 16;
  }
  class MD4 extends CryptoHashInterface<MD4> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 16;
  }
  class SHA224 extends CryptoHashInterface<SHA224> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 28;
  }
  class SHA512 extends CryptoHashInterface<SHA512> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 64;
  }
  class SHA384 extends CryptoHashInterface<SHA384> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 48;
  }
  class SHA256 extends CryptoHashInterface<SHA256> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 32;
  }
  /**
   * See also {@link sha}
   */
  class SHA512_256 extends CryptoHashInterface<SHA512_256> {
    constructor();

    /**
     * The number of bytes the hash produces
     */
    static readonly byteLength: 32;
  }

  /** Extends the standard web formats with `brotli` and `zstd` support. */
  type CompressionFormat = "gzip" | "deflate" | "deflate-raw" | "brotli" | "zstd";

  /** Options for `Bun.deflateSync`, `Bun.gzipSync`, `Bun.inflateSync` and `Bun.gunzipSync` */
  interface ZlibCompressionOptions {
    /**
     * The compression level to use. Must be between `-1` and `9`.
     * - `-1` uses the default compression level (`6`)
     * - `0` gives no compression
     * - `1` gives least compression, fastest speed
     * - `9` gives best compression, slowest speed
     */
    level?: -1 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
    /**
     * How much memory to allocate for the internal compression state.
     *
     * A value of `1` uses minimum memory but is slow and reduces compression ratio.
     *
     * A value of `9` uses maximum memory for optimal speed. The default is `8`. Any other value throws.
     */
    memLevel?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
    /**
     * The base 2 logarithm of the window size (the size of the history buffer).
     *
     * Larger values of this parameter result in better compression at the expense of memory usage.
     *
     * The following value ranges are supported:
     * - `0`: (`Bun.inflateSync` and `Bun.gunzipSync` only) the input is a zlib stream, and the window size is read from its header
     * - `9..15`: The output has a zlib header and footer (Deflate)
     * - `-9..-15`: The output does **not** have a zlib header or footer (Raw Deflate)
     * - `25..31` (16+`9..15`): The output has a gzip header and footer (gzip)
     *
     * The gzip header has no file name, no extra data, no comment, no modification time (set to zero) and no header CRC.
     */
    windowBits?:
      0 | -9 | -10 | -11 | -12 | -13 | -14 | -15 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 25 | 26 | 27 | 28 | 29 | 30 | 31;
    /**
     * Tunes the compression algorithm. One of these `constants` of `node:zlib`; any other value throws.
     *
     * - `Z_DEFAULT_STRATEGY` (`0`): For normal data **(Default)**
     * - `Z_FILTERED` (`1`): For data produced by a filter or predictor
     * - `Z_HUFFMAN_ONLY` (`2`): Force Huffman encoding only (no string match)
     * - `Z_RLE` (`3`): Limit match distances to one (run-length encoding)
     * - `Z_FIXED` (`4`): Prevents the use of dynamic Huffman codes
     *
     * `Z_RLE` is designed to be almost as fast as `Z_HUFFMAN_ONLY`, but give better compression for PNG image data.
     *
     * `Z_FILTERED` forces more Huffman coding and less string matching; it is
     * somewhat intermediate between `Z_DEFAULT_STRATEGY` and `Z_HUFFMAN_ONLY`.
     * Filtered data consists mostly of small values with a somewhat random distribution.
     */
    strategy?: number;

    library?: "zlib";
  }

  interface LibdeflateCompressionOptions {
    level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
    library?: "libdeflate";
  }

  /**
   * Compresses a chunk of data with the `zlib` DEFLATE algorithm.
   * @param data The buffer of data to compress
   * @param options Compression options to use
   * @returns The output buffer with the compressed data
   */
  function deflateSync(
    data: Uint8Array<ArrayBuffer> | string | ArrayBuffer,
    options?: ZlibCompressionOptions | LibdeflateCompressionOptions,
  ): Uint8Array<ArrayBuffer>;
  /**
   * Compresses a chunk of data with the `zlib` GZIP algorithm.
   * @param data The buffer of data to compress
   * @param options Compression options to use
   * @returns The output buffer with the compressed data
   */
  function gzipSync(
    data: Uint8Array<ArrayBuffer> | string | ArrayBuffer,
    options?: ZlibCompressionOptions | LibdeflateCompressionOptions,
  ): Uint8Array<ArrayBuffer>;
  /**
   * Decompresses a chunk of data with the `zlib` INFLATE algorithm.
   * @param data The buffer of data to decompress
   * @returns The output buffer with the decompressed data
   */
  function inflateSync(
    data: Uint8Array<ArrayBuffer> | string | ArrayBuffer,
    options?: ZlibCompressionOptions | LibdeflateCompressionOptions,
  ): Uint8Array<ArrayBuffer>;
  /**
   * Decompresses a chunk of data with the `zlib` GUNZIP algorithm.
   * @param data The buffer of data to decompress
   * @returns The output buffer with the decompressed data
   */
  function gunzipSync(
    data: Uint8Array<ArrayBuffer> | string | ArrayBuffer,
    options?: ZlibCompressionOptions | LibdeflateCompressionOptions,
  ): Uint8Array<ArrayBuffer>;

  /**
   * Compresses a chunk of data with the Zstandard (zstd) compression algorithm.
   * @param data The buffer of data to compress
   * @param options Compression options to use
   * @returns The output buffer with the compressed data
   */
  function zstdCompressSync(
    data: NodeJS.TypedArray | Buffer | string | ArrayBuffer,
    options?: { level?: number },
  ): Buffer;

  /**
   * Compresses a chunk of data with the Zstandard (zstd) compression algorithm.
   * @param data The buffer of data to compress
   * @param options Compression options to use
   * @returns A promise that resolves to the output buffer with the compressed data
   */
  function zstdCompress(
    data: NodeJS.TypedArray | Buffer | string | ArrayBuffer,
    options?: { level?: number },
  ): Promise<Buffer>;

  /**
   * Decompresses a chunk of data with the Zstandard (zstd) decompression algorithm.
   * @param data The buffer of data to decompress
   * @returns The output buffer with the decompressed data
   */
  function zstdDecompressSync(data: NodeJS.TypedArray | Buffer | string | ArrayBuffer): Buffer;

  /**
   * Decompresses a chunk of data with the Zstandard (zstd) decompression algorithm.
   * @param data The buffer of data to decompress
   * @returns A promise that resolves to the output buffer with the decompressed data
   */
  function zstdDecompress(data: NodeJS.TypedArray | Buffer | string | ArrayBuffer): Promise<Buffer>;

  type Target =
    /**
     * For bundles that run in the Bun runtime. Bundling server-side code is
     * often unnecessary, since Bun can run the source directly, but it can
     * reduce startup time and improve performance.
     *
     * All bundles generated with `target: "bun"` are marked with a special `// @bun` pragma, which
     * tells the Bun runtime that there's no need to re-transpile the file before execution.
     */
    | "bun"
    /**
     * For bundles that run in Node.js.
     */
    | "node"
    /**
     * For bundles that run in the browser. This is the default for `Bun.build`.
     */
    | "browser";

  /** https://bun.com/docs/bundler/loaders */
  type Loader =
    | "js"
    | "jsx"
    | "ts"
    | "tsx"
    | "json"
    | "jsonc"
    | "json5"
    | "toml"
    | "yaml"
    | "xml"
    | "file"
    | "napi"
    | "wasm"
    | "text"
    | "base64"
    | "dataurl"
    | "binary"
    | "empty"
    | "copy"
    | "local-css"
    | "global-css"
    | "md"
    | "css"
    | "html";

  interface PluginConstraints {
    /**
     * Only apply the plugin when the import specifier matches this regular expression
     *
     * @example
     * ```ts
     * // Only apply the plugin when the import specifier matches the regex
     * Bun.plugin({
     *  setup(builder) {
     *     builder.onLoad({ filter: /node_modules\/underscore/ }, (args) => {
     *      return { contents: "throw new Error('Please use lodash instead of underscore.')" };
     *     });
     *  }
     * })
     * ```
     */
    filter: RegExp;

    /**
     * Only apply the plugin when the import specifier has a namespace matching
     * this string
     *
     * Namespaces are prefixes in import specifiers. For example, `"bun:ffi"`
     * has the namespace `"bun"`.
     *
     * The default namespace is `"file"` and it can be omitted from import
     * specifiers.
     */
    namespace?: string;
  }

  interface PluginMessageLocation {
    file?: string;
    namespace?: string;
    /** 1-based */
    line?: number;
    /** 0-based */
    column?: number;
    length?: number;
    lineText?: string;
  }

  interface PluginMessage {
    text?: string;
    location?: PluginMessageLocation | null;
    notes?: { text?: string; location?: PluginMessageLocation | null }[];
  }

  /**
   * Messages that a bundler plugin adds to {@link BuildOutput.logs}
   */
  interface PluginMessages {
    /**
     * Any error fails the build
     */
    errors?: PluginMessage[];
    warnings?: PluginMessage[];
  }

  interface OnLoadResultSourceCode extends PluginMessages {
    /**
     * The source code of the module
     */
    contents: string | ArrayBufferView | ArrayBuffer | SharedArrayBuffer;
    /**
     * The loader to use for this file
     */
    loader?: Loader | undefined;
    /**
     * Passed to the `onResolve` callbacks for the imports of this module
     */
    pluginData?: any;
  }

  interface OnLoadResultObject {
    /**
     * The object to use as the module
     * @example
     * ```ts
     * // In your loader
     * builder.onLoad({ filter: /^hello:world$/ }, (args) => {
     *    return { exports: { foo: "bar" }, loader: "object" };
     * });
     *
     * // In your script
     * import {foo} from "hello:world";
     * console.log(foo); // "bar"
     * ```
     */
    exports: Record<string, unknown>;
    /**
     * The loader to use for this file
     */
    loader: "object";
  }

  interface OnLoadArgs {
    /**
     * The resolved import specifier of the module being loaded
     * @example
     * ```ts
     * builder.onLoad({ filter: /^hello:world$/ }, (args) => {
     *   console.log(args.path); // "hello:world"
     *   return { exports: { foo: "bar" }, loader: "object" };
     * });
     * ```
     */
    path: string;
    /**
     * The namespace of the module being loaded
     */
    namespace: string;
    /**
     * The default loader for this file extension
     */
    loader: Loader;
    /**
     * Defer the execution of this callback until all other modules have been parsed.
     *
     * @returns Promise that resolves when all modules have been parsed
     */
    defer: () => Promise<void>;
    /**
     * The `?query` or `#hash` that is not part of `path`, or `""`. Only in the bundler.
     */
    suffix?: string;
    /**
     * What the `onResolve` callback returned as `pluginData`. Only in the bundler.
     */
    pluginData?: any;
    /**
     * The import attributes, except for a `type` that names the file's own loader. Only in the bundler.
     */
    with?: Record<string, string>;
  }

  /**
   * Return `undefined` or `null` to skip the module. The next matching `onLoad`
   * callback runs instead. If every callback skips it, the module is loaded as
   * if no plugin had matched it.
   */
  type OnLoadResult = OnLoadResultSourceCode | OnLoadResultObject | undefined | null | void;
  type OnLoadMessages = PluginMessages & { contents?: undefined; loader?: undefined };
  type OnLoadCallback<Result = OnLoadResult> = (args: OnLoadArgs) => Result | Promise<Result>;
  type OnStartCallback<Result = void> = () => Result | Promise<Result>;
  type OnEndCallback<Result = void> = (result: BuildOutput) => Result | Promise<Result>;
  type OnBeforeParseCallback = {
    napiModule: unknown;
    symbol: string;
    external?: unknown | undefined;
  };

  interface OnResolveArgs {
    /**
     * The import specifier of the module being loaded, exactly as written:
     * `"react"`, `"@/utils"`, `"./file"`, `"./file.ts"`
     */
    path: string;
    /**
     * The module that imported the module being resolved
     */
    importer: string;
    /**
     * The namespace of the importer.
     */
    namespace: string;
    /**
     * The directory to perform file-based resolutions in.
     */
    resolveDir: string;
    /**
     * The kind of import this resolve is for.
     */
    kind: ImportKind;
    /**
     * The import attributes, such as `{ type: "json" }`. Only in the bundler.
     */
    with?: Record<string, string>;
    /**
     * What the `onLoad` callback of the importer returned as `pluginData`, or what
     * {@link PluginBuilder.resolve} was given. Only in the bundler.
     */
    pluginData?: any;
  }

  interface OnResolveResult extends PluginMessages {
    /**
     * The destination of the import
     *
     * In a runtime plugin, a path without a `namespace` is resolved from the
     * importing module like any other import, without running `onResolve`
     * callbacks on it. If nothing is found there, it is used as it is when an
     * `onLoad` callback matches it.
     *
     * A bare name could also be a package in the registry, so `onResolve`
     * callbacks run on it once more. If one of them returns a path, the name is
     * the plugin's own and is never auto-installed.
     */
    path: string;
    /**
     * The namespace of the destination
     * It is concatenated with `path` to form the final import specifier
     * @example
     * ```ts
     * "foo" // "foo:bar"
     * ```
     */
    namespace?: string;
    external?: boolean;
    /**
     * `false` lets the bundler remove the module if nothing that it exports is used
     */
    sideEffects?: boolean;
    /**
     * A `?query` or `#hash` that is not part of the path on disk. Each one makes
     * a module of its own, and stays on the URL of an asset.
     *
     * The development server, `--aot` and HTML files ignore it, and the
     * `pluginData` that is returned with it.
     */
    suffix?: string;
    /**
     * Passed to the `onLoad` callbacks for this module
     */
    pluginData?: any;
  }

  interface PluginResolveOptions extends Partial<Omit<OnResolveArgs, "kind">> {
    kind: ImportKind | "entry-point";
  }

  type OnResolveCallback<Result = OnResolveResult> = (
    args: OnResolveArgs,
  ) => Result | Promise<Result | undefined | null> | undefined | null;

  type FFIFunctionCallable = Function & {
    // Making a nominally typed function so that the user must get it from dlopen
    readonly __ffi_function_callable: typeof import("bun:ffi").FFIFunctionCallableSymbol;
  };

  /**
   * The builder object passed to `Bun.plugin`
   *
   * @category Bundler
   */
  interface PluginBuilder {
    /**
     * Register a callback that runs when bundling starts. With hot module
     * reloading, it runs at the start of each incremental rebuild.
     *
     * @example
     * ```ts
     * Bun.plugin({
     *   setup(builder) {
     *     builder.onStart(() => {
     *       console.log("bundle just started!!")
     *     });
     *   },
     * });
     * ```
     *
     * @returns `this` for method chaining
     */
    onStart(callback: OnStartCallback<PluginMessages | void>): this;
    /**
     * Register a callback that runs when bundling ends, after all modules
     * have been bundled and the build is complete.
     *
     * @example
     * ```ts
     * const plugin: Bun.BunPlugin = {
     *   name: "my-plugin",
     *   setup(builder) {
     *     builder.onEnd((result) => {
     *       console.log("bundle just finished!!", result);
     *     });
     *   },
     * };
     * ```
     *
     * @returns `this` for method chaining
     */
    onEnd(callback: OnEndCallback<PluginMessages | void>): this;
    /**
     * Register a callback that runs once the build is over and every
     * {@link onEnd} callback has finished, whether or not the build succeeded.
     * Only `Bun.build()` calls it, and the builder of `Bun.plugin()` lacks it.
     *
     * @returns `this` for method chaining
     */
    onDispose(callback: () => void): this;
    onBeforeParse(constraints: PluginConstraints, callback: OnBeforeParseCallback): this;
    /**
     * Register a callback to load imports with a specific import specifier
     * @param constraints The constraints to apply the plugin to
     * @param callback The callback to handle the import
     * @example
     * ```ts
     * Bun.plugin({
     *   setup(builder) {
     *     builder.onLoad({ filter: /^hello:world$/ }, (args) => {
     *       return { exports: { foo: "bar" }, loader: "object" };
     *     });
     *   },
     * });
     * ```
     *
     * @returns `this` for method chaining
     */
    onLoad(constraints: PluginConstraints, callback: OnLoadCallback<OnLoadResult | OnLoadMessages>): this;
    /**
     * Register a callback to resolve imports matching a filter and/or namespace
     * @param constraints The constraints to apply the plugin to
     * @param callback The callback to handle the import
     * @example
     * ```ts
     * Bun.plugin({
     *   setup(builder) {
     *     builder.onResolve({ filter: /^wat$/ }, (args) => {
     *       return { path: "/tmp/woah.js" };
     *     });
     *   },
     * });
     * ```
     *
     * @returns `this` for method chaining
     */
    onResolve(constraints: PluginConstraints, callback: OnResolveCallback<Partial<OnResolveResult>>): this;
    /**
     * Resolve a path as the build would: with the `onResolve` callbacks, then
     * with the bundler's resolver. Only in the bundler, and only while an
     * `onResolve` or `onLoad` callback is running.
     *
     * @returns A result that an `onResolve` callback can return. If the path
     * does not resolve, `errors` is not empty.
     *
     * @example
     * ```ts
     * builder.onResolve({ filter: /^react$/ }, ({ kind, resolveDir }) =>
     *   builder.resolve("preact/compat", { kind, resolveDir }),
     * );
     * ```
     */
    resolve(path: string, options: PluginResolveOptions): Promise<Required<OnResolveResult>>;
    /**
     * The config object passed to `Bun.build` as is. Can be mutated.
     *
     * Not set for plugins registered with {@link Bun.plugin}.
     */
    config: BuildConfig & { plugins: BunPlugin[] };

    /**
     * Create a lazy-loaded virtual module that can be `import`ed or `require`d from other modules
     *
     * @param specifier The module specifier to register the callback for
     * @param callback The function to run when the module is imported or required
     *
     * @example
     * ```ts
     * Bun.plugin({
     *   setup(builder) {
     *     builder.module("hello:world", () => {
     *       return { exports: { foo: "bar" }, loader: "object" };
     *     });
     *   },
     * });
     *
     * // sometime later
     * const { foo } = await import("hello:world");
     * console.log(foo); // "bar"
     *
     * // or
     * const { foo } = require("hello:world");
     * console.log(foo); // "bar"
     * ```
     *
     * @returns `this` for method chaining
     */
    module(specifier: string, callback: () => OnLoadResult | Promise<OnLoadResult>): this;
  }

  /**
   * A Bun plugin. Used for extending Bun's behavior at runtime, or with {@link Bun.build}
   *
   * @category Bundler
   */
  interface BunPlugin {
    /**
     * Human-readable name of the plugin
     *
     * In a future version of Bun, this will be used in error messages.
     */
    name: string;

    /**
     * The target JavaScript environment the plugin is intended for.
     * - `bun`: The default environment when using `bun run` or `bun` to load a script
     * - `browser`: Browser builds
     * - `node`: Node.js builds
     *
     * {@link Bun.plugin} validates this value but does not filter on it, and
     * {@link Bun.build} does not read it: the plugin runs for every target.
     * To apply a `Bun.build` plugin conditionally, check `build.config.target`
     * inside `setup` (`build.config` is only set for `Bun.build` plugins).
     */
    target?: Target;

    /**
     * Called when the plugin is loaded.
     *
     * This function may be called in the same tick that it is registered, or it
     * may be called later. It may be called multiple times for different
     * targets.
     */
    setup(
      /**
       * The builder object for registering plugin hooks
       * @example
       * ```ts
       * builder.onLoad({ filter: /\.yaml$/ }, ({ path }) => ({
       *   loader: "object",
       *   exports: require("js-yaml").load(fs.readFileSync(path, "utf8")),
       * }));
       * ```
       */
      build: PluginBuilder,
    ): void | Promise<void>;
  }

  /**
   * Extend Bun's module resolution and loading behavior
   *
   * Plugins are applied in the order they are defined.
   *
   * There are two kinds of hooks:
   * - `onLoad` returns source code or an object that becomes the module's exports
   * - `onResolve` redirects a module specifier to another module specifier. It does not chain.
   *
   * Plugin hooks must define a `filter` RegExp and only match when the
   * import specifier contains a "." or a ":".
   *
   * ES Module resolution semantics mean that plugins may be initialized _after_
   * a module is resolved. You might need to load plugins at the very beginning
   * of the application and then use a dynamic import to load the rest of the
   * application. A future version of Bun may also support specifying plugins
   * in `bunfig.toml`.
   *
   * @example
   * A YAML loader plugin
   *
   * ```js
   * Bun.plugin({
   *  name: "yaml",
   *  setup(builder) {
   *   builder.onLoad({ filter: /\.yaml$/ }, ({path}) => ({
   *     loader: "object",
   *     exports: require("js-yaml").load(fs.readFileSync(path, "utf8"))
   *   }));
   *  }
   * });
   *
   * // You can use require()
   * const {foo} = require("./file.yaml");
   *
   * // Or import
   * await import("./file.yaml");
   *
   * ```
   */
  interface BunRegisterPlugin {
    <T extends BunPlugin>(options: T): ReturnType<T["setup"]>;

    /**
     * Deactivate all plugins
     *
     * This prevents registered plugins from being applied to future builds.
     */
    clearAll(): void;
  }

  const plugin: BunRegisterPlugin;

  /**
   * Whether the current global scope is the main thread
   */
  const isMainThread: boolean;

  /**
   * The result of importing an HTML file, at runtime or at build time.
   *
   * @example
   *
   * ```ts
   * import app from "./index.html";
   * ```
   *
   */

  interface HTMLBundle {
    index: string;

    /** Array of generated output files with metadata. This only exists when built ahead of time with `Bun.build` or `bun build` */
    files?: Array<{
      /** Original source file path. */
      input?: string;
      /** Generated output file path (with content hash, if included in naming) */
      path: string;
      /** The loader used for this file, such as `js`, `css`, or `html` */
      loader: Loader;
      /** Whether this file is an entry point */
      isEntry: boolean;
      /** HTTP headers including ETag and Content-Type */
      headers: {
        /** ETag for caching */
        etag: string;
        /** MIME type with charset */
        "content-type": string;

        /**
         * Additional headers may be added in the future.
         */
        [key: string]: string;
      };
    }>;
  }

  /**
   * A TCP or TLS socket connection.
   *
   * Sockets are created with `Bun.connect()` or accepted by a `Bun.listen()` server.
   *
   * @category HTTP & Networking
   */
  interface Socket<Data = undefined> extends Disposable {
    /**
     * Writes `data` to the socket. This method is unbuffered and non-blocking. It uses the `sendto(2)` syscall internally.
     *
     * For best performance with many small writes, batch them into a single
     * `socket.write()` call.
     *
     * @param data The data to write. Can be a string (encoded as UTF-8), `ArrayBuffer`, `TypedArray`, or `DataView`.
     * @param byteOffset The offset in bytes within the buffer to start writing from. Defaults to 0. Ignored for strings.
     * @param byteLength The number of bytes to write from the buffer. Defaults to the remaining length of the buffer from the offset. Ignored for strings.
     * @returns The number of bytes written. Returns `-1` if the socket is closed or shutting down. Can return less than the input size if the socket's buffer is full (backpressure).
     * @example
     * ```ts
     * // Send a string
     * const bytesWritten = socket.write("Hello, world!\n");
     *
     * // Send binary data
     * const buffer = new Uint8Array([0x01, 0x02, 0x03]);
     * socket.write(buffer);
     *
     * // Send part of a buffer
     * const largeBuffer = new Uint8Array(1024);
     * // ... fill largeBuffer ...
     * socket.write(largeBuffer, 100, 50); // Write 50 bytes starting from index 100
     * ```
     */
    write(data: string | BufferSource, byteOffset?: number, byteLength?: number): number;

    /**
     * The user-defined data associated with this socket instance.
     * Set it when the socket is created with `Bun.connect({ data: ... })`.
     * It can be read or updated at any time.
     *
     * @example
     * ```ts
     * // In a socket handler
     * function open(socket: Socket<{ userId: string }>) {
     *   console.log(`Socket opened for user: ${socket.data.userId}`);
     *   socket.data.lastActivity = Date.now(); // Update data
     * }
     * ```
     */
    data: Data;

    /**
     * Sends the final data chunk and initiates a graceful shutdown of the socket's write side.
     * After calling `end()`, no more data can be written using `write()` or `end()`.
     * The socket remains readable until the remote end also closes its write side or the connection is terminated.
     * This sends a TCP FIN packet after writing the data.
     *
     * Unlike `write()`, `end(data)` accepts the whole chunk. Bytes the socket can't take right away are queued and sent
     * before the FIN. If they can't be, the {@link SocketHandler.close `close`} handler gets the error.
     *
     * @param data Optional final data to write before closing. Same types as `write()`.
     * @param byteOffset Optional offset for buffer data.
     * @param byteLength Optional length for buffer data.
     * @returns The byte length of the final chunk. Returns `-1` if the socket was already closed or shutting down, or if sending or queueing the chunk failed.
     * @example
     * ```ts
     * // send some data and close the write side
     * socket.end("Goodbye!");
     * // or close write side without sending final data
     * socket.end();
     * ```
     */
    end(data?: string | BufferSource, byteOffset?: number, byteLength?: number): number;

    /**
     * Close the socket immediately
     */
    end(): void;

    /**
     * Keep Bun's process alive at least until this socket is closed
     *
     * After the socket has closed, the socket is unref'd, the process may exit,
     * and this becomes a no-op
     */
    ref(): void;

    /**
     * Call the {@link SocketHandler.timeout `timeout`} handler once, `seconds` seconds from now.
     *
     * The socket stays open. Call {@link end `end()`} or {@link terminate `terminate()`} in the handler to close it.
     * If the peer took none of the data an earlier `end(data)` queued in that time, Bun resets the connection after the handler.
     *
     * Reads and writes don't restart the timer. To reset the timeout, call this function again. `0` cancels it.
     *
     * Bun checks socket timeouts every 4 seconds, so the handler can run up to 4 seconds late. It never runs early.
     */
    timeout(seconds: number): void;

    /**
     * Forcefully closes the socket connection immediately. This is an abrupt termination, unlike the graceful shutdown initiated by `end()`.
     * It uses `SO_LINGER` with `l_onoff=1` and `l_linger=0` before calling `close(2)`.
     * Consider using {@link close close()} or {@link end end()} for graceful shutdowns.
     *
     * In the `handshake` callback of a TLS 1.3 client, this refuses the server
     * before the client certificate is sent.
     *
     * @example
     * ```ts
     * socket.terminate();
     * ```
     */
    terminate(): void;

    /**
     * Shuts down one half of the connection.
     * With no argument, sends a FIN: the socket can still receive data but can no longer send it.
     * With `true`, stops receiving data.
     * Calls the `shutdown(2)` syscall internally.
     *
     * @param halfClose If `true`, shuts down the read side. If `false` or omitted, shuts down the write side. Defaults to `false`.
     * @example
     * ```ts
     * // Stop sending data, but allow receiving
     * socket.shutdown();
     *
     * // Stop receiving data
     * socket.shutdown(true);
     * ```
     */
    shutdown(halfClose?: boolean): void;

    /**
     * The ready state of the socket.
     *
     * A positive value means the socket is open and usable
     *
     * - `-2` = Shutdown
     * - `-1` = Detached
     * - `0` = Closed
     * - `1` = Established
     * - `2` = Else
     */
    readonly readyState: -2 | -1 | 0 | 1 | 2;

    /**
     * Allow Bun's process to exit even if this socket is still open
     *
     * After the socket has closed, this function does nothing.
     */
    unref(): void;

    /**
     * Flush any buffered data to the socket
     *
     * This attempts to send the data immediately, but success depends on the network conditions
     * and the receiving end.
     * It might be necessary after several `write` calls if immediate sending is critical,
     * though the OS often handles flushing efficiently. `write` calls outside
     * `open`/`data`/`drain` might benefit from manual `cork`/`flush`.
     */
    flush(): void;

    /**
     * Reset the socket's callbacks. This is useful with `bun --hot` for hot reloading.
     *
     * This applies to all sockets from the same {@link Listener}. It is per socket only for {@link Bun.connect}.
     */
    reload(options: Pick<SocketOptions<Data>, "socket">): void;

    /**
     * The server that created this socket
     *
     * This is `undefined` if the socket was created by {@link Bun.connect} or if the listener has already closed.
     */
    readonly listener?: SocketListener;

    /**
     * IP protocol family used for the remote endpoint of the socket
     * @example "IPv4" | "IPv6"
     */
    readonly remoteFamily: "IPv4" | "IPv6";

    /**
     * Remote IP address connected to the socket
     * @example "192.168.1.100" | "2001:db8::1"
     */
    readonly remoteAddress: string;

    /**
     * Remote port connected to the socket
     * @example 8080
     */
    readonly remotePort: number;

    /**
     * IP protocol family used for the local endpoint of the socket
     * @example "IPv4" | "IPv6"
     */
    readonly localFamily: "IPv4" | "IPv6";

    /**
     * Local IP address connected to the socket
     * @example "192.168.1.100" | "2001:db8::1"
     */
    readonly localAddress: string;

    /**
     * Local port connected to the socket
     * @example 8080
     */
    readonly localPort: number;

    /**
     * `true` if the peer certificate was signed by one of the CAs
     * specified when creating the `Socket` instance, otherwise `false`
     */
    readonly authorized: boolean;

    /**
     * The selected ALPN protocol.
     *
     * Before a handshake has completed, this value is always `null`.
     * When a handshake has completed but no ALPN protocol was selected, this is `false`.
     */
    readonly alpnProtocol: string | false | null;

    /**
     * Disables TLS renegotiation for this `Socket` instance. Once called, attempts
     * to renegotiate will trigger an `error` handler on the `Socket`.
     *
     * Bun does not support renegotiation as a server. (Attempts by clients result in a fatal alert so that ClientHello messages cannot be used to flood a server and escape higher-level limits.)
     */
    disableRenegotiation(): void;

    /**
     * Keying material is used for validations to prevent different kinds of attacks in
     * network protocols, for example in the specifications of IEEE 802.1X.
     *
     * @example
     * ```js
     * const keyingMaterial = socket.exportKeyingMaterial(
     *   128,
     *   'client finished');
     *
     * // Example return value of keyingMaterial:
     * // <Buffer 76 26 af 99 c5 56 8e 42 09 91 ef 9f 93 cb ad 6c 7b 65 f8 53 f1 d8 d9
     * //    12 5a 33 b8 b5 25 df 7b 37 9f e0 e2 4f b8 67 83 a3 2f cd 5d 41 42 4c 91
     * //    74 ef 2c ... 78 more bytes>
     * ```
     *
     * @param length number of bytes to retrieve from keying material
     * @param label an application specific label, typically this will be a value from the [IANA Exporter Label
     * Registry](https://www.iana.org/assignments/tls-parameters/tls-parameters.xhtml#exporter-labels).
     * @param context Optionally provide a context.
     * @return requested bytes of the keying material
     */
    exportKeyingMaterial(length: number, label: string, context: Buffer): Buffer;

    /**
     * Returns the reason why the peer's certificate was not verified. This is
     * only set when `socket.authorized === false`.
     */
    getAuthorizationError(): Error | null;

    /**
     * Returns an object representing the local certificate. The returned object has
     * some properties corresponding to the fields of the certificate.
     *
     * If there is no local certificate, an empty object is returned. If the
     * socket has been destroyed, `null` is returned.
     */
    getCertificate(): import("tls").PeerCertificate | object | null;
    getX509Certificate(): import("node:crypto").X509Certificate | undefined;

    /**
     * Returns an object containing information on the negotiated cipher suite.
     *
     * For example, a TLSv1.2 protocol with AES256-SHA cipher:
     *
     * ```json
     * {
     *     "name": "AES256-SHA",
     *     "standardName": "TLS_RSA_WITH_AES_256_CBC_SHA",
     *     "version": "SSLv3"
     * }
     * ```
     *
     */
    getCipher(): import("tls").CipherNameAndProtocol;

    /**
     * Returns an object representing the type, name, and size of parameter of
     * an ephemeral key exchange in `perfect forward secrecy` on a client
     * connection. It returns an empty object when the key exchange is not
     * ephemeral. This is only supported on a client socket; `null` is returned
     * if called on a server socket. The supported types are `'DH'` and `'ECDH'`. The `name` property is available only when type is `'ECDH'`.
     *
     * For example: `{ type: 'ECDH', name: 'prime256v1', size: 256 }`.
     */
    getEphemeralKeyInfo(): import("tls").EphemeralKeyInfo | object | null;

    /**
     * Returns an object representing the peer's certificate. If the peer does not
     * provide a certificate, an empty object is returned. If the socket has been
     * destroyed, `null` is returned.
     *
     * If the full certificate chain was requested, each certificate includes an `issuerCertificate` property containing an object representing its issuer's
     * certificate.
     * @return A certificate object.
     */
    getPeerCertificate(): import("node:tls").PeerCertificate;
    getPeerX509Certificate(): import("node:crypto").X509Certificate;

    /**
     * See [SSL\_get\_shared\_sigalgs](https://www.openssl.org/docs/man1.1.1/man3/SSL_get_shared_sigalgs.html) for more information.
     * @return List of signature algorithms shared between the server and the client in the order of decreasing preference.
     */
    getSharedSigalgs(): string[];

    /**
     * As the `Finished` messages are message digests of the complete handshake
     * (with a total of 192 bits for TLS 1.0 and more for SSL 3.0), they can
     * be used for external authentication procedures when the authentication
     * provided by SSL/TLS is not desired or is not enough.
     *
     * @return The latest `Finished` message that has been sent to the socket as part of a SSL/TLS handshake, or `undefined` if no `Finished` message has been sent yet.
     */
    getTLSFinishedMessage(): Buffer | undefined;

    /**
     * As the `Finished` messages are message digests of the complete handshake
     * (with a total of 192 bits for TLS 1.0 and more for SSL 3.0), they can
     * be used for external authentication procedures when the authentication
     * provided by SSL/TLS is not desired or is not enough.
     *
     * @return The latest `Finished` message that is expected or has actually been received from the socket as part of a SSL/TLS handshake, or `undefined` if there is no `Finished` message so
     * far.
     */
    getTLSPeerFinishedMessage(): Buffer | undefined;

    /**
     * For a client, returns the TLS session ticket if one is available, or `undefined`. For a server, always returns `undefined`.
     *
     * It may be useful for debugging.
     *
     * See `Session Resumption` for more information.
     */
    getTLSTicket(): Buffer | undefined;

    /**
     * Returns a string containing the negotiated SSL/TLS protocol version of the
     * current connection. The value `'unknown'` is returned for connected
     * sockets that have not completed the handshaking process. The value `null` is
     * returned for server sockets or disconnected client sockets.
     *
     * Protocol versions are:
     *
     * * `'SSLv3'`
     * * `'TLSv1'`
     * * `'TLSv1.1'`
     * * `'TLSv1.2'`
     * * `'TLSv1.3'`
     *
     */
    getTLSVersion(): string;

    /**
     * **TLS only:** Checks if the current TLS session was resumed from a previous session.
     *
     * See `Session Resumption` for more information.
     * @return `true` if the session was reused, `false` otherwise
     */
    isSessionReused(): boolean;

    /**
     * Sets the maximum TLS fragment size.
     * Returns `true` if setting the limit succeeded; `false` otherwise.
     *
     * Smaller fragment sizes decrease the buffering latency on the client: larger
     * fragments are buffered by the TLS layer until the entire fragment is received
     * and its integrity is verified; large fragments can span multiple roundtrips
     * and their processing can be delayed due to packet loss or reordering. However,
     * smaller fragments add extra TLS framing bytes and CPU overhead, which may
     * decrease overall server throughput.
     * @param [size=16384] The maximum TLS fragment size. The maximum value is `16384`.
     */
    setMaxSendFragment(size: number): boolean;

    /**
     * Enable/disable the use of Nagle's algorithm.
     * Only available for already connected sockets; returns `false` otherwise
     * @param noDelay Default: `true`
     * @returns `true` if it succeeds, `false` if it fails
     */
    setNoDelay(noDelay?: boolean): boolean;

    /**
     * Enable/disable keep-alive functionality, and optionally set the initial delay before the first keepalive probe is sent on an idle socket.
     * Set `initialDelay` (in milliseconds) to set the delay between the last data packet received and the first keepalive probe.
     * Setting `0` for `initialDelay` (the default) will leave the value unchanged from the default (or previous) setting.
     * Only available for already connected sockets; returns `false` otherwise.
     *
     * Enabling the keep-alive functionality sets the following socket options:
     * SO_KEEPALIVE=1
     * TCP_KEEPIDLE=initialDelay/1000
     * TCP_KEEPCNT=10
     * TCP_KEEPINTVL=1
     * @param enable Default: `false`
     * @param initialDelay Default: `0`
     * @returns `true` if it succeeds, `false` if it fails
     */
    setKeepAlive(enable?: boolean, initialDelay?: number): boolean;

    /**
     * The total number of bytes successfully written to the socket since it was established.
     * This includes data currently buffered by the OS but not yet acknowledged by the remote peer.
     */
    readonly bytesWritten: number;

    /**
     * Alias for `socket.end()`. Allows the socket to be used with `using` declarations
     * for automatic resource management.
     * @example
     * ```ts
     * async function processSocket() {
     *   using socket = await Bun.connect({ ... });
     *   socket.write("Data");
     *   // socket.end() is called automatically when exiting the scope
     * }
     * ```
     */
    [Symbol.dispose](): void;

    resume(): void;

    pause(): void;

    /**
     * If this is a TLS Socket
     */
    renegotiate(): void;

    /**
     * Sets the verify mode of the socket.
     *
     * @param requestCert Whether to request a certificate.
     * @param rejectUnauthorized Whether to reject unauthorized certificates.
     */
    setVerifyMode(requestCert: boolean, rejectUnauthorized: boolean): void;

    getSession(): void;

    /**
     * Sets the TLS session to offer for resumption.
     *
     * Only has an effect before the handshake starts: in `open`, before any
     * `write()`, on a client socket that also has a `handshake` handler. A later
     * call is ignored.
     *
     * @param session The session to set.
     */
    setSession(session: string | Buffer | BufferSource): void;

    /**
     * Exports the keying material of the socket.
     *
     * @param length The length of the keying material to export.
     * @param label The label of the keying material to export.
     * @param context The context of the keying material to export.
     */
    exportKeyingMaterial(length: number, label: string, context?: string | BufferSource): void;

    /**
     * Upgrades the socket to a TLS socket.
     *
     * @param options The options for the upgrade.
     * @returns A tuple containing the raw socket and the TLS socket.
     * @see {@link TLSUpgradeOptions}
     */
    upgradeTLS<Data>(options: TLSUpgradeOptions<Data>): [raw: Socket<Data>, tls: Socket<Data>];

    /**
     * Closes the socket.
     *
     * This is a wrapper around `end()` and `shutdown()`.
     * It resets the connection if data queued by `end(data)` isn't sent yet.
     *
     * @see {@link end}
     * @see {@link shutdown}
     */
    close(): void;

    /**
     * Returns the servername of the socket.
     *
     * @see {@link setServername}
     */
    getServername(): string;

    /**
     * Sets the servername of the socket.
     *
     * @see {@link getServername}
     */
    setServername(name: string): void;
  }

  interface TLSUpgradeOptions<Data> {
    data?: Data;
    /**
     * TLS configuration for the upgraded socket.
     *
     * On a client socket, an object that sets no option, such as `{}`, is the same as `true`.
     */
    tls: TLSOptions | boolean;
    socket: SocketHandler<Data>;
  }

  interface SocketListener<Data = undefined> extends Disposable {
    stop(closeActiveConnections?: boolean): void;
    ref(): void;
    unref(): void;
    reload(options: Pick<SocketOptions<Data>, "socket">): void;
    data: Data;
  }
  interface TCPSocketListener<Data = unknown> extends SocketListener<Data> {
    readonly port: number;
    readonly hostname: string;
  }
  interface UnixSocketListener<Data> extends SocketListener<Data> {
    readonly unix: string;
  }

  interface TCPSocket extends Socket {}
  interface TLSSocket extends Socket {}

  interface BinaryTypeList {
    arraybuffer: ArrayBuffer;
    buffer: Buffer;
    uint8array: Uint8Array<ArrayBuffer>;
    // TODO: DataView
    // dataview: DataView;
  }
  type BinaryType = keyof BinaryTypeList;

  interface SocketHandler<Data = unknown, DataBinaryType extends BinaryType = "buffer"> {
    /**
     * Called when the socket connects. For TLS sockets with no `handshake`
     * handler, this is called only after the handshake completes.
     */
    open?(socket: Socket<Data>): void | Promise<void>;
    /**
     * Called once the socket has closed. `error` is set when the connection
     * failed: a read reported a reset (`syscall: "read"`), or the socket closed
     * before the data queued by `end(data)` was sent (`syscall: "write"`).
     */
    close?(socket: Socket<Data>, error?: Error): void | Promise<void>;
    /**
     * Called when a handler throws, and when an established TLS session fails
     * (a record that does not decrypt, a fatal alert from the peer). After a TLS
     * failure the socket closes, with or without this handler.
     */
    error?(socket: Socket<Data>, error: Error): void | Promise<void>;
    data?(socket: Socket<Data>, data: BinaryTypeList[DataBinaryType]): void | Promise<void>;
    drain?(socket: Socket<Data>): void | Promise<void>;

    /**
     * Called when the TLS handshake completes.
     * @param success Whether the server authorized the connection despite `authorizationError`
     * @param authorizationError The certificate authorization error, or `null` if there was none
     */
    handshake?(socket: Socket<Data>, success: boolean, authorizationError: Error | null): void;

    /**
     * Called when the other end shuts down its side of the socket by sending
     * a TCP FIN packet.
     */
    end?(socket: Socket<Data>): void | Promise<void>;

    /**
     * Called when the socket fails to be created.
     *
     * The promise returned by `Bun.connect` rejects **after** this function is
     * called.
     *
     * When `connectError` is specified, the rejected promise is not added to
     * the promise rejection queue (so it isn't reported as an unhandled
     * promise rejection, since `connectError` handles it).
     *
     * When `connectError` is not specified, the rejected promise is added to
     * the promise rejection queue.
     */
    connectError?(socket: Socket<Data>, error: Error): void | Promise<void>;

    /**
     * Called when the timeout set by {@link Socket.timeout `socket.timeout()`} expires. A socket accepted by
     * `Bun.listen` starts with a 120 second timeout. The socket stays open.
     */
    timeout?(socket: Socket<Data>): void | Promise<void>;
    /**
     * Choose what `ArrayBufferView` is passed to the {@link SocketHandler.data} callback.
     *
     * @default "buffer"
     *
     * @remarks
     * A small performance optimization: picking the type you need avoids
     * creating extra `ArrayBufferView` objects when possible.
     */
    binaryType?: BinaryType;
  }

  interface SocketOptions<Data = unknown> {
    /**
     * Handlers for socket events
     */
    socket: SocketHandler<Data>;
    /**
     * The per-instance data context
     */
    data?: Data;
    /**
     * Whether to allow half-open connections.
     *
     * A half-open connection occurs when one end of the connection has called `close()`
     * or sent a FIN packet, while the other end remains open. When set to `true`:
     *
     * - The socket won't automatically send FIN when the remote side closes its end
     * - The local side can continue sending data even after the remote side has closed
     * - The application must explicitly call `end()` to fully close the connection
     *
     * When `false`, the socket automatically closes both ends of the connection when
     * either side closes.
     *
     * @default false
     */
    allowHalfOpen?: boolean;
  }

  interface TCPSocketListenOptions<Data = undefined> extends SocketOptions<Data> {
    /**
     * The hostname to listen on
     */
    hostname: string;
    /**
     * The port to listen on
     */
    port: number;
    /**
     * The TLS configuration object with which to create the server
     */
    tls?: TLSOptions | boolean;
    /**
     * Whether to use exclusive mode.
     *
     * When set to `true`, the socket binds exclusively to the specified address:port
     * combination, preventing other processes from binding to the same port.
     *
     * When `false` (default), other sockets may be able to bind to the same port
     * depending on the operating system's socket sharing capabilities and settings.
     *
     * @default false
     */
    exclusive?: boolean;
    /**
     * Set `SO_REUSEPORT` so multiple processes can bind to the same port, which is useful for load balancing.
     *
     * Ignored when {@link exclusive} is `true`.
     *
     * @default false
     */
    reusePort?: boolean | undefined;
    /**
     * Set `IPV6_V6ONLY` so a socket bound to an IPv6 address doesn't also accept IPv4 connections.
     *
     * @default false
     */
    ipv6Only?: boolean | undefined;
    /**
     * Whether to allow half-open connections.
     *
     * A half-open connection occurs when one end of the connection has called `close()`
     * or sent a FIN packet, while the other end remains open. When set to `true`:
     *
     * - The socket won't automatically send FIN when the remote side closes its end
     * - The local side can continue sending data even after the remote side has closed
     * - The application must explicitly call `end()` to fully close the connection
     *
     * When `false` (default), the socket automatically closes both ends of the connection
     * when either side closes.
     *
     * @default false
     */
    allowHalfOpen?: boolean;
  }

  interface TCPSocketConnectOptions<Data = undefined> extends SocketOptions<Data> {
    /**
     * The hostname to connect to
     */
    hostname: string;
    /**
     * The port to connect to
     */
    port: number;
    /**
     * TLS configuration with which to create the socket.
     *
     * `true` or any options object connects with TLS. An object that sets no
     * option, such as `{}`, is the same as `true`. Omit `tls` or pass `false`
     * to connect without TLS.
     */
    tls?: TLSOptions | boolean;
    /**
     * @deprecated Has no effect on a client socket. This is a {@link Bun.listen} option (see {@link TCPSocketListenOptions}).
     */
    exclusive?: boolean;
    /**
     * @deprecated Has no effect on a client socket. This is a {@link Bun.listen} option (see {@link TCPSocketListenOptions}).
     */
    reusePort?: boolean | undefined;
    /**
     * @deprecated Has no effect on a client socket. This is a {@link Bun.listen} option (see {@link TCPSocketListenOptions}).
     */
    ipv6Only?: boolean | undefined;
  }

  interface UnixSocketOptions<Data = undefined> extends SocketOptions<Data> {
    /**
     * The unix socket to listen on or connect to
     */
    unix: string;

    /**
     * TLS configuration with which to create the socket.
     *
     * For {@link Bun.connect}, `true` or any options object connects with TLS.
     * An object that sets no option, such as `{}`, is the same as `true`.
     */
    tls?: TLSOptions | boolean;
  }

  interface FdSocketOptions<Data = undefined> extends SocketOptions<Data> {
    /**
     * TLS configuration with which to create the socket.
     *
     * `true` or any options object connects with TLS. An object that sets no
     * option, such as `{}`, is the same as `true`.
     */
    tls?: TLSOptions | boolean;
    /**
     * The file descriptor to connect to
     */
    fd: number;
  }

  /**
   * Create a TCP client that connects to a server
   *
   * @category HTTP & Networking
   */
  function connect<Data = undefined>(options: TCPSocketConnectOptions<Data>): Promise<Socket<Data>>;
  /**
   * Create a client from an already-connected socket file descriptor
   *
   * @category HTTP & Networking
   */
  function connect<Data = undefined>(options: FdSocketOptions<Data>): Promise<Socket<Data>>;
  /**
   * Create a client that connects to a server over a Unix socket
   *
   * @category HTTP & Networking
   */
  function connect<Data = undefined>(options: UnixSocketOptions<Data>): Promise<Socket<Data>>;

  /**
   * Create a TCP server that listens on a port
   *
   * @category HTTP & Networking
   */
  function listen<Data = undefined>(options: TCPSocketListenOptions<Data>): TCPSocketListener<Data>;
  /**
   * Create a server that listens on a Unix socket
   *
   * @category HTTP & Networking
   */
  function listen<Data = undefined>(options: UnixSocketOptions<Data>): UnixSocketListener<Data>;

  /**
   * @category HTTP & Networking
   */
  namespace udp {
    type Data = string | ArrayBufferView | ArrayBufferLike;

    /**
     * Extra metadata passed to the `data` callback for each received datagram.
     */
    export interface ReceiveFlags {
      /**
       * `true` if the datagram was larger than the receive buffer and was
       * truncated by the kernel (MSG_TRUNC). The `data` passed to the
       * callback contains only the portion that fit in the buffer.
       */
      truncated: boolean;
      /**
       * `true` if the datagram's source address was IPv6, `false` for IPv4.
       * Reflects the packet's own `sockaddr` — a socket adopting an existing
       * fd may receive packets of the other family than it was created with.
       */
      ipv6: boolean;
    }

    /**
     * Failure passed to a UDP socket's `error` handler.
     *
     * A receive failure is a {@link SystemError} (`code`, `errno`, `syscall`).
     * On Linux, an ICMP report drained from `MSG_ERRQUEUE` also sets `errqueue`.
     * An exception that `data` or `drain` throws synchronously is forwarded here as well.
     */
    export interface SocketError extends SystemError {
      /**
       * `true` when this errno was drained from Linux's `MSG_ERRQUEUE`
       * (an ICMP report about an earlier send) rather than a failed receive.
       * Absent on other platforms and for other failures.
       */
      errqueue?: boolean | undefined;
    }

    export interface SocketHandler<DataBinaryType extends BinaryType> {
      data?(
        socket: Socket<DataBinaryType>,
        data: BinaryTypeList[DataBinaryType],
        port: number,
        address: string,
        flags: ReceiveFlags,
      ): void | Promise<void>;
      drain?(socket: Socket<DataBinaryType>): void | Promise<void>;
      /**
       * Called when a receive fails, or when `data` or `drain` throws synchronously.
       *
       * The socket is `this`. The failure is the only argument.
       */
      error?(this: Socket<DataBinaryType>, error: SocketError): void | Promise<void>;
    }

    export interface ConnectedSocketHandler<DataBinaryType extends BinaryType> {
      data?(
        socket: ConnectedSocket<DataBinaryType>,
        data: BinaryTypeList[DataBinaryType],
        port: number,
        address: string,
        flags: ReceiveFlags,
      ): void | Promise<void>;
      drain?(socket: ConnectedSocket<DataBinaryType>): void | Promise<void>;
      /**
       * Called when a receive fails, or when `data` or `drain` throws synchronously.
       *
       * The socket is `this`. The failure is the only argument.
       */
      error?(this: ConnectedSocket<DataBinaryType>, error: SocketError): void | Promise<void>;
    }

    export interface SocketOptions<DataBinaryType extends BinaryType> {
      hostname?: string;
      port?: number;
      binaryType?: DataBinaryType;
      socket?: SocketHandler<DataBinaryType>;
    }

    export interface ConnectSocketOptions<DataBinaryType extends BinaryType> {
      hostname?: string;
      port?: number;
      binaryType?: DataBinaryType;
      socket?: ConnectedSocketHandler<DataBinaryType>;
      connect: {
        hostname: string;
        port: number;
      };
    }

    export interface BaseUDPSocket {
      readonly hostname: string;
      readonly port: number;
      readonly address: SocketAddress;
      readonly binaryType: BinaryType;
      readonly closed: boolean;
      ref(): void;
      unref(): void;
      close(): void;
      /**
       * Enable or disable the SO_BROADCAST socket option.
       * @param enabled Whether to enable broadcast
       * @returns The enabled value
       */
      setBroadcast(enabled: boolean): boolean;
      /**
       * Set the IP_TTL socket option.
       * @param ttl Time to live value
       * @returns The TTL value
       */
      setTTL(ttl: number): number;
      /**
       * Set the IP_MULTICAST_TTL socket option.
       * @param ttl Time to live value for multicast packets
       * @returns The TTL value
       */
      setMulticastTTL(ttl: number): number;
      /**
       * Enable or disable the IP_MULTICAST_LOOP socket option.
       * @param enabled Whether to enable multicast loopback
       * @returns The enabled value
       */
      setMulticastLoopback(enabled: boolean): boolean;
      /**
       * Set the IP_MULTICAST_IF socket option to specify the outgoing interface
       * for multicast packets.
       * @param interfaceAddress The address of the interface to use
       * @returns true on success
       */
      setMulticastInterface(interfaceAddress: string): boolean;
      /**
       * Join a multicast group.
       * @param multicastAddress The multicast group address
       * @param interfaceAddress Optional interface address to use
       * @returns true on success
       */
      addMembership(multicastAddress: string, interfaceAddress?: string): boolean;
      /**
       * Leave a multicast group.
       * @param multicastAddress The multicast group address
       * @param interfaceAddress Optional interface address to use
       * @returns true on success
       */
      dropMembership(multicastAddress: string, interfaceAddress?: string): boolean;
      /**
       * Join a source-specific multicast group.
       * @param sourceAddress The source address
       * @param groupAddress The multicast group address
       * @param interfaceAddress Optional interface address to use
       * @returns true on success
       */
      addSourceSpecificMembership(sourceAddress: string, groupAddress: string, interfaceAddress?: string): boolean;
      /**
       * Leave a source-specific multicast group.
       * @param sourceAddress The source address
       * @param groupAddress The multicast group address
       * @param interfaceAddress Optional interface address to use
       * @returns true on success
       */
      dropSourceSpecificMembership(sourceAddress: string, groupAddress: string, interfaceAddress?: string): boolean;
    }

    export interface ConnectedSocket<DataBinaryType extends BinaryType> extends BaseUDPSocket {
      readonly remoteAddress: SocketAddress;
      sendMany(packets: readonly Data[]): number;
      send(data: Data): boolean;
      reload(handler: ConnectedSocketHandler<DataBinaryType>): void;
    }

    export interface Socket<DataBinaryType extends BinaryType> extends BaseUDPSocket {
      sendMany(packets: readonly (Data | string | number)[]): number;
      send(data: Data, port: number, address: string): boolean;
      reload(handler: SocketHandler<DataBinaryType>): void;
    }
  }

  /**
   * Create a UDP socket
   *
   * @param options The options to use when creating the socket
   * @param options.socket The socket handler to use
   * @param options.hostname The hostname to listen on
   * @param options.port The port to listen on
   * @param options.binaryType The binary type to use for the socket
   * @param options.connect The hostname and port to connect to
   *
   * @category HTTP & Networking
   */
  export function udpSocket<DataBinaryType extends BinaryType = "buffer">(
    options: udp.SocketOptions<DataBinaryType>,
  ): Promise<udp.Socket<DataBinaryType>>;
  export function udpSocket<DataBinaryType extends BinaryType = "buffer">(
    options: udp.ConnectSocketOptions<DataBinaryType>,
  ): Promise<udp.ConnectedSocket<DataBinaryType>>;

  /**
   * @deprecated use {@link Bun.Spawn} instead
   */
  export import SpawnOptions = Spawn;

  namespace Spawn {
    /**
     * Option for stdout/stderr
     */
    type Readable =
      | "pipe"
      | "inherit"
      | "ignore"
      | null // equivalent to "ignore"
      | undefined // to use default
      | BunFile
      | ArrayBufferView
      | number;

    /**
     * Option for stdin
     */
    type Writable =
      | "pipe"
      | "inherit"
      | "ignore"
      | null // equivalent to "ignore"
      | undefined // to use default
      | BunFile
      | ArrayBufferView
      | number
      | ReadableStream
      | Blob
      | Response
      | Request;

    /**
     * @deprecated use BaseOptions or the specific options for the specific {@link spawn} or {@link spawnSync} usage
     */
    type OptionsObject<In extends Writable, Out extends Readable, Err extends Readable> = BaseOptions<In, Out, Err>;

    interface BaseOptions<In extends Writable, Out extends Readable, Err extends Readable> {
      /**
       * The current working directory of the process
       *
       * Defaults to `process.cwd()`
       */
      cwd?: string;

      /**
       * Run the child in a separate process group, detached from the parent.
       *
       * - POSIX: calls `setsid()` so the child starts a new session and becomes
       *   the process group leader. It can outlive the parent and receive
       *   signals independently of the parent’s terminal/process group.
       * - Windows: sets `DETACHED_PROCESS`, allowing the child to outlive
       *   the parent and receive signals independently.
       *
       * Note: stdio may keep the parent process alive. Pass `stdio: ["ignore",
       * "ignore", "ignore"]` to the spawn constructor to prevent this.
       *
       * @default false
       */
      detached?: boolean;

      /**
       * Sets the user identity of the child process (see setuid(2)).
       *
       * POSIX only. On Windows the spawn fails with `ENOTSUP`.
       */
      uid?: number;

      /**
       * Sets the group identity of the child process (see setgid(2)).
       *
       * POSIX only. On Windows the spawn fails with `ENOTSUP`.
       */
      gid?: number;

      /**
       * Start the child process inside this control group.
       *
       * Pass the path of an existing cgroup directory (e.g.
       * `"/sys/fs/cgroup/my-jobs"`), or an open file descriptor for one. The
       * child joins it before it begins executing, so resource limits
       * configured on the cgroup (`memory.max`, `pids.max`, …) apply from its
       * first instruction and to everything it spawns in turn. Works with both
       * cgroup v1 and v2 hierarchies.
       *
       * Bun does not create or configure the cgroup; do that with `node:fs`
       * beforehand.
       *
       * Linux only; ignored on other platforms. On Linux, the spawn fails if
       * the cgroup cannot be joined (e.g. the directory does not exist).
       *
       * @example
       * ```ts
       * import { mkdirSync, writeFileSync } from "node:fs";
       * const dir = "/sys/fs/cgroup/build-jobs";
       * mkdirSync(dir, { recursive: true });
       * writeFileSync(dir + "/memory.max", String(2 * 1024 ** 3));
       * Bun.spawn({ cmd: ["make"], cgroup: dir });
       * ```
       */
      cgroup?: string | number;

      /**
       * The environment variables of the process
       *
       * Defaults to `process.env` as it was when the current Bun process launched.
       *
       * Changes to `process.env` at runtime won't automatically be reflected in the default value. For that, you can pass `process.env` explicitly.
       */
      env?: Record<string, string | undefined>;

      /**
       * The standard file descriptors of the process, in the form [stdin, stdout, stderr].
       * This overrides the `stdin`, `stdout`, and `stderr` properties.
       *
       * For stdin you may pass:
       *
       * - `"ignore"`, `null`, `undefined`: The process has no standard input (default)
       * - `"pipe"`: The process has a new {@link FileSink} for standard input
       * - `"inherit"`: The process inherits the standard input of the current process
       * - `ArrayBufferView`, `Blob`, `Bun.file()`, `Response`, `Request`: The process reads from buffer/stream.
       * - `number`: The process reads from the file descriptor
       *
       * For stdout and stderr you may pass:
       *
       * - `"pipe"`, `undefined`: The process has a {@link ReadableStream} for standard output/error
       * - `"ignore"`, `null`: The process has no standard output/error
       * - `"inherit"`: The process inherits the standard output/error of the current process
       * - `ArrayBufferView`: The process writes to the preallocated buffer. Not implemented.
       * - `number`: The process writes to the file descriptor
       *
       * At indices >= 3, `"socket-fd"` (POSIX only) is also accepted:
       * creates a socketpair like `"pipe"`, but the parent-end fd exposed
       * via {@link Subprocess.stdio} is owned by the caller and is never
       * closed by the subprocess. Use this when you wrap the fd in
       * something that will close it itself (e.g. `net.connect({fd})`).
       * On Windows it behaves the same as `"pipe"`.
       *
       * @default ["ignore", "pipe", "inherit"] for `spawn`
       * ["ignore", "pipe", "pipe"] for `spawnSync`
       */
      stdio?: [In, Out, Err, ...(Readable | "socket-fd")[]];

      /**
       * The file descriptor for the standard input. It may be:
       *
       * - `"ignore"`, `null`, `undefined`: The process has no standard input
       * - `"pipe"`: The process has a new {@link FileSink} for standard input
       * - `"inherit"`: The process inherits the standard input of the current process
       * - `ArrayBufferView`, `Blob`: The process reads from the buffer
       * - `number`: The process reads from the file descriptor
       *
       * @default "ignore"
       */
      stdin?: In;
      /**
       * The file descriptor for the standard output. It may be:
       *
       * - `"pipe"`, `undefined`: The process has a {@link ReadableStream} for standard output/error
       * - `"ignore"`, `null`: The process has no standard output/error
       * - `"inherit"`: The process inherits the standard output/error of the current process
       * - `ArrayBufferView`: The process writes to the preallocated buffer. Not implemented.
       * - `number`: The process writes to the file descriptor
       *
       * @default "pipe"
       */
      stdout?: Out;
      /**
       * The file descriptor for the standard error. It may be:
       *
       * - `"pipe"`, `undefined`: The process has a {@link ReadableStream} for standard output/error
       * - `"ignore"`, `null`: The process has no standard output/error
       * - `"inherit"`: The process inherits the standard output/error of the current process
       * - `ArrayBufferView`: The process writes to the preallocated buffer. Not implemented.
       * - `number`: The process writes to the file descriptor
       *
       * @default "inherit" for `spawn`
       * "pipe" for `spawnSync`
       */
      stderr?: Err;

      /**
       * Callback that runs when the {@link Subprocess} exits
       *
       * This is called even if the process exits with a non-zero exit code.
       *
       * Warning: this may run before the `Bun.spawn` function returns.
       *
       * An alternative is `await subprocess.exited`.
       *
       * @example
       *
       * ```ts
       * const subprocess = spawn({
       *  cmd: ["echo", "hello"],
       *  onExit: (subprocess, code) => {
       *    console.log(`Process exited with code ${code}`);
       *   },
       * });
       * ```
       */
      onExit?(
        subprocess: Subprocess<In, Out, Err>,
        exitCode: number | null,
        signalCode: NodeJS.Signals | number | null,
        /**
         * If an error occurred in the call to waitpid2, this is the error.
         */
        error?: ErrorLike,
      ): void | Promise<void>;

      /**
       * Called exactly once when the IPC channel between the parent and this
       * subprocess is closed. After this runs, no further IPC messages will be
       * delivered.
       *
       * When it fires:
       * - The child called `process.disconnect()` or the parent called
       *   `subprocess.disconnect()`.
       * - The child exited for any reason (normal exit or due to a signal like
       *   `SIGILL`, `SIGKILL`, etc.).
       * - The child replaced itself with a program that does not support Bun
       *   IPC.
       *
       * Notes:
       * - This callback indicates that the pipe is closed; it is not an error
       *   by itself. Use {@link onExit} or {@link Subprocess.exited} to
       *   determine why the process ended.
       * - It may occur before or after {@link onExit} depending on timing; do
       *   not rely on ordering. Typically, if you or the child call
       *   `disconnect()` first, this fires before {@link onExit}; if the
       *   process exits without an explicit disconnect, either may happen
       *   first.
       * - Only runs when {@link ipc} is enabled and runs at most once per
       *   subprocess.
       * - If the child becomes a zombie (exited but not yet reaped), the IPC is
       *   already closed, and this callback will fire (or may already have
       *   fired).
       *
       * @example
       *
       * ```ts
       * const subprocess = spawn({
       *  cmd: ["echo", "hello"],
       *  ipc: (message) => console.log(message),
       *  onDisconnect: () => {
       *    console.log("IPC channel disconnected");
       *  },
       * });
       * ```
       */
      onDisconnect?(): void | Promise<void>;

      /**
       * When specified, Bun opens an IPC channel to the subprocess. The passed callback is called for
       * incoming messages, and `subprocess.send` can send messages to the subprocess. Messages are serialized
       * using the JSC serialize API, which allows the same types that `postMessage`/`structuredClone` supports.
       *
       * The subprocess can send and receive messages with `process.send` and `process.on("message")`,
       * respectively. This is the same API that Node.js exposes when `child_process.fork()` is used.
       *
       * This is only compatible with processes that are other `bun` instances.
       */
      ipc?(
        message: any,
        /**
         * The {@link Subprocess} that received the message
         */
        subprocess: Subprocess<In, Out, Err>,
        handle?: unknown,
      ): void;

      /**
       * The serialization format to use for IPC messages. Defaults to `"advanced"`.
       *
       * To communicate with Node.js processes, use `"json"`.
       *
       * When `ipc` is not specified, this is ignored.
       */
      serialization?: "json" | "advanced";

      /**
       * If true, the subprocess has a hidden window.
       */
      windowsHide?: boolean;

      /**
       * If true, no quoting or escaping of arguments is done on Windows.
       */
      windowsVerbatimArguments?: boolean;

      /**
       * Path to the executable to run in the subprocess.
       *
       * Use this to wrap another application or to simulate a symlink.
       *
       * @default cmds[0]
       */
      argv0?: string;

      /**
       * An {@link AbortSignal} that kills the subprocess when aborted.
       *
       * Use this to abort the subprocess when another part of the program is
       * aborted, such as a `fetch`.
       *
       * If the signal is already aborted when `spawn` is called, no process is
       * created and an `AbortError` (with `cause` set to `signal.reason`) is
       * thrown synchronously.
       *
       * If the signal is aborted after the process starts, the process is
       * killed with the signal specified by `killSignal` (defaults to SIGTERM).
       *
       * @example
       * ```ts
       * const controller = new AbortController();
       * const { signal } = controller;
       * const start = performance.now();
       * const subprocess = Bun.spawn({
       *  cmd: ["sleep", "100"],
       *  signal,
       * });
       * await Bun.sleep(1);
       * controller.abort();
       * await subprocess.exited;
       * const end = performance.now();
       * console.log(end - start); // 1ms instead of 101ms
       * ```
       */
      signal?: AbortSignal;

      /**
       * The maximum amount of time the process is allowed to run in milliseconds.
       *
       * If the timeout is reached, the process is killed with the signal
       * specified by `killSignal` (defaults to SIGTERM).
       *
       * @example
       * ```ts
       * // Kill the process after 5 seconds
       * const subprocess = Bun.spawn({
       *   cmd: ["sleep", "10"],
       *   timeout: 5000,
       * });
       * await subprocess.exited; // Will resolve after 5 seconds
       * ```
       */
      timeout?: number;

      /**
       * The signal to use when killing the process after a timeout, when the AbortSignal is aborted,
       * or when the process goes over the `maxBuffer` limit.
       *
       * @default "SIGTERM" (signal 15)
       *
       * @example
       * ```ts
       * // Kill the process with SIGKILL after 5 seconds
       * const subprocess = Bun.spawn({
       *   cmd: ["sleep", "10"],
       *   timeout: 5000,
       *   killSignal: "SIGKILL",
       * });
       * ```
       */
      killSignal?: string | number;

      /**
       * The maximum number of bytes the process may output. If the process goes over this limit,
       * it is killed with signal `killSignal` (defaults to SIGTERM).
       *
       * @default undefined (no limit)
       */
      maxBuffer?: number;
    }

    interface SpawnSyncOptions<In extends Writable, Out extends Readable, Err extends Readable> extends BaseOptions<
      In,
      Out,
      Err
    > {}

    interface SpawnOptions<In extends Writable, Out extends Readable, Err extends Readable> extends BaseOptions<
      In,
      Out,
      Err
    > {
      /**
       * If true, the stdout and stderr pipes don't automatically start reading
       * data. Reading begins only when you access the `stdout` or `stderr`
       * properties.
       *
       * This can improve performance when you don't need to read output
       * immediately.
       *
       * @default false
       *
       * @example
       * ```ts
       * const subprocess = Bun.spawn({
       *   cmd: ["echo", "hello"],
       *   lazy: true, // Don't start reading stdout until accessed
       * });
       * // stdout reading hasn't started yet
       * await subprocess.stdout.text(); // Now reading starts
       * ```
       */
      lazy?: boolean;

      /**
       * Spawn the subprocess with a pseudo-terminal (PTY) attached.
       *
       * When this option is provided:
       * - `stdin`, `stdout`, and `stderr` are all connected to the terminal
       * - The subprocess sees itself running in a real terminal (`isTTY = true`)
       * - Access the terminal via `subprocess.terminal`
       * - `subprocess.stdin`, `subprocess.stdout`, `subprocess.stderr` return `null`
       *
       * Only available on POSIX systems (Linux, macOS).
       *
       * @example
       * ```ts
       * const proc = Bun.spawn(["bash"], {
       *   terminal: {
       *     cols: 80,
       *     rows: 24,
       *     data: (term, data) => console.log(data.toString()),
       *   },
       * });
       *
       * proc.terminal.write("echo hello\n");
       * await proc.exited;
       * proc.terminal.close();
       * ```
       *
       * You can also pass an existing `Terminal` object for reuse across multiple spawns:
       * ```ts
       * const terminal = new Bun.Terminal({ ... });
       * const proc1 = Bun.spawn(["echo", "first"], { terminal });
       * await proc1.exited;
       * const proc2 = Bun.spawn(["echo", "second"], { terminal });
       * await proc2.exited;
       * terminal.close();
       * ```
       */
      terminal?: TerminalOptions | Terminal;
    }

    type ReadableToIO<X extends Readable> = X extends "pipe" | undefined
      ? ReadableStream<Uint8Array<ArrayBuffer>>
      : X extends BunFile | ArrayBufferView | number
        ? number
        : undefined;

    type ReadableToSyncIO<X extends Readable> = X extends "pipe" | undefined ? Buffer : undefined;

    type WritableIO = FileSink | number | undefined;

    type WritableToIO<X extends Writable> = X extends "pipe"
      ? FileSink
      : X extends BunFile | ArrayBufferView | Blob | Request | Response | number
        ? number
        : undefined;
  }

  interface ResourceUsage {
    /**
     * The number of voluntary and involuntary context switches that the process made.
     */
    contextSwitches: {
      /**
       * Voluntary context switches (context switches that the process initiated).
       */
      voluntary: number;
      /**
       * Involuntary context switches (context switches initiated by the system scheduler).
       */
      involuntary: number;
    };

    /**
     * The amount of CPU time used by the process, in microseconds.
     */
    cpuTime: {
      /**
       * User CPU time used by the process, in microseconds.
       */
      user: bigint;
      /**
       * System CPU time used by the process, in microseconds.
       */
      system: bigint;
      /**
       * Total CPU time used by the process, in microseconds.
       */
      total: bigint;
    };
    /**
     * The maximum resident set size (in bytes) used by the process during its lifetime.
     */
    maxRSS: number;

    /**
     * IPC messages sent and received by the process.
     */
    messages: {
      /**
       * The number of IPC messages sent.
       */
      sent: number;
      /**
       * The number of IPC messages received.
       */
      received: number;
    };
    /**
     * The number of IO operations done by the process.
     */
    ops: {
      /**
       * The number of input operations via the file system.
       */
      in: number;
      /**
       * The number of output operations via the file system.
       */
      out: number;
    };
    /**
     * The amount of shared memory that the process used.
     */
    shmSize: number;
    /**
     * The number of signals delivered to the process.
     */
    signalCount: number;
    /**
     * The number of times the process was swapped out of main memory.
     */
    swapCount: number;
  }

  /**
   * A process created by {@link Bun.spawn}.
   *
   * The 3 optional type parameters correspond to the `stdio` array from the options object. Instead of specifying them, use one of these utility types:
   * - {@link ReadableSubprocess} (any, pipe, pipe)
   * - {@link WritableSubprocess} (pipe, any, any)
   * - {@link PipedSubprocess} (pipe, pipe, pipe)
   * - {@link NullSubprocess} (ignore, ignore, ignore)
   */
  interface Subprocess<
    In extends SpawnOptions.Writable = SpawnOptions.Writable,
    Out extends SpawnOptions.Readable = SpawnOptions.Readable,
    Err extends SpawnOptions.Readable = SpawnOptions.Readable,
  > extends AsyncDisposable {
    readonly stdin: SpawnOptions.WritableToIO<In>;
    readonly stdout: SpawnOptions.ReadableToIO<Out>;
    readonly stderr: SpawnOptions.ReadableToIO<Err>;

    /**
     * The terminal attached to this subprocess, if spawned with the `terminal` option.
     * `undefined` if no terminal was attached.
     *
     * When a terminal is attached, `stdin`, `stdout`, and `stderr` return `null`.
     * Use `terminal.write()` and the `data` callback instead.
     *
     * @example
     * ```ts
     * const proc = Bun.spawn(["bash"], {
     *   terminal: { data: (term, data) => console.log(data.toString()) },
     * });
     *
     * proc.terminal?.write("echo hello\n");
     * ```
     */
    readonly terminal: Terminal | undefined;

    /**
     * Extra file descriptors passed to the `stdio` option.
     *
     * Entries beyond index 2 are `number` for `"pipe"` and `"socket-fd"` slots and,
     * on POSIX, for slots where a raw file descriptor was supplied (the same fd is
     * returned). On POSIX, reading this property transfers ownership of any
     * `"pipe"` fds to the caller, who is then responsible for closing them; the
     * subprocess will not close them. `"socket-fd"` and raw-fd slots are likewise
     * caller-owned. Other slots — including raw fds on Windows — are `null`.
     */
    readonly stdio: [null, null, null, ...(number | null)[]];

    /**
     * The same value as {@link Subprocess.stdout}
     *
     * Exists for compatibility with {@link ReadableStream.pipeThrough}
     */
    readonly readable: SpawnOptions.ReadableToIO<Out>;

    /**
     * The process ID of the child process
     * @example
     * ```ts
     * const { pid } = Bun.spawn({ cmd: ["echo", "hello"] });
     * console.log(pid); // 1234
     * ```
     */
    readonly pid: number;

    /**
     * The exit code of the process
     *
     * The promise resolves when the process exits
     */
    readonly exited: Promise<number>;

    /**
     * Synchronously get the exit code of the process
     *
     * `null` if the process hasn't exited yet, or if a signal ended it
     */
    readonly exitCode: number | null;

    /**
     * Synchronously get the signal code of the process
     *
     * `null` if the process never sent a signal code
     *
     * To receive signal code changes, use the `onExit` callback.
     *
     * If the signal has no name (for example a Linux real-time signal), this
     * is its number.
     */
    readonly signalCode: NodeJS.Signals | number | null;

    /**
     * Whether the process has exited
     */
    readonly killed: boolean;

    /**
     * Kill the process
     * @param exitCode Exit code or signal to send to the process
     */
    kill(exitCode?: number | NodeJS.Signals): void;

    /**
     * Tell Bun to wait for this process to exit after you already
     * called `unref()`.
     *
     * By default, Bun waits for all subprocesses to exit before shutting down
     */
    ref(): void;

    /**
     * Tell Bun not to wait for this process to exit before shutting down.
     *
     * By default, Bun waits for all subprocesses to exit before shutting down.
     */
    unref(): void;

    /**
     * Send a message to the subprocess. This is only supported if the subprocess
     * was created with the `ipc` option, and is another instance of `bun`.
     *
     * Messages are serialized using the JSC serialize API, which allows for the same types that `postMessage`/`structuredClone` supports.
     */
    send(message: any): void;

    /**
     * Disconnect the IPC channel to the subprocess. This is only supported if the subprocess
     * was created with the `ipc` option.
     */
    disconnect(): void;

    /**
     * Get the resource usage of the process, such as max RSS and CPU time
     *
     * Returns `undefined` until the process has exited
     */
    resourceUsage(): ResourceUsage | undefined;
  }

  /**
   * A process created by {@link Bun.spawnSync}.
   *
   * The 2 optional type parameters correspond to the `stdout` and `stderr` options. Instead of specifying them, use one of these utility types:
   * - {@link ReadableSyncSubprocess} (pipe, pipe)
   * - {@link NullSyncSubprocess} (ignore, ignore)
   */
  interface SyncSubprocess<
    Out extends SpawnOptions.Readable = SpawnOptions.Readable,
    Err extends SpawnOptions.Readable = SpawnOptions.Readable,
  > {
    stdout: SpawnOptions.ReadableToSyncIO<Out>;
    stderr: SpawnOptions.ReadableToSyncIO<Err>;
    /**
     * The exit code of the process
     *
     * `null` if a signal ended the process. {@link SyncSubprocess.signalCode} is
     * then the signal. The `timeout` and `maxBuffer` options send a signal
     * (`killSignal`) to stop the process.
     */
    exitCode: number | null;
    success: boolean;
    /**
     * Resource usage of the process, such as max RSS and CPU time
     */
    resourceUsage: ResourceUsage;

    signalCode?: NodeJS.Signals | number;
    exitedDueToTimeout?: boolean;
    exitedDueToMaxBuffer?: boolean;
    pid: number;
  }

  /**
   * Spawn a new process
   *
   * @category Process Management
   *
   * ```js
   * const proc = Bun.spawn({
   *  cmd: ["echo", "hello"],
   *  stdout: "pipe",
   * });
   * const text = await proc.stdout.text();
   * console.log(text); // "hello\n"
   * ```
   *
   * Internally, this uses [posix_spawn(2)](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/posix_spawn.2.html)
   */
  function spawn<
    const In extends SpawnOptions.Writable = "ignore",
    const Out extends SpawnOptions.Readable = "pipe",
    const Err extends SpawnOptions.Readable = "inherit",
  >(
    options: SpawnOptions.SpawnOptions<In, Out, Err> & {
      /**
       * The command to run
       *
       * The first argument is resolved to an absolute executable path. It must be a file, not a directory.
       *
       * If you explicitly set `PATH` in `env`, that `PATH` is used to resolve the executable instead of the default `PATH`.
       *
       * To check if the command exists before running it, use `Bun.which(bin)`.
       *
       * @example
       * ```ts
       * const subprocess = Bun.spawn(["echo", "hello"]);
       * ```
       */
      cmd: string[]; // to support dynamically constructed commands
    },
  ): Subprocess<In, Out, Err>;

  /**
   * Spawn a new process
   *
   * ```js
   * const proc = Bun.spawn(["echo", "hello"]);
   * const text = await proc.stdout.text();
   * console.log(text); // "hello\n"
   * ```
   *
   * Internally, this uses [posix_spawn(2)](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/posix_spawn.2.html)
   */
  function spawn<
    const In extends SpawnOptions.Writable = "ignore",
    const Out extends SpawnOptions.Readable = "pipe",
    const Err extends SpawnOptions.Readable = "inherit",
  >(
    /**
     * The command to run
     *
     * The first argument is resolved to an absolute executable path. It must be a file, not a directory.
     *
     * If you explicitly set `PATH` in `env`, that `PATH` is used to resolve the executable instead of the default `PATH`.
     *
     * To check if the command exists before running it, use `Bun.which(bin)`.
     *
     * @example
     * ```ts
     * const subprocess = Bun.spawn(["echo", "hello"]);
     * ```
     */
    cmds: string[],
    options?: SpawnOptions.SpawnOptions<In, Out, Err>,
  ): Subprocess<In, Out, Err>;

  /**
   * Synchronously spawn a new process
   *
   * @category Process Management
   *
   * ```js
   * const {stdout} = Bun.spawnSync({
   *  cmd: ["echo", "hello"],
   * });
   * console.log(stdout.toString()); // "hello\n"
   * ```
   *
   * Internally, this uses [posix_spawn(2)](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/posix_spawn.2.html)
   */
  function spawnSync<
    const In extends SpawnOptions.Writable = "ignore",
    const Out extends SpawnOptions.Readable = "pipe",
    const Err extends SpawnOptions.Readable = "pipe",
  >(
    options: SpawnOptions.SpawnSyncOptions<In, Out, Err> & {
      /**
       * The command to run
       *
       * The first argument is resolved to an absolute executable path. It must be a file, not a directory.
       *
       * If you explicitly set `PATH` in `env`, that `PATH` is used to resolve the executable instead of the default `PATH`.
       *
       * To check if the command exists before running it, use `Bun.which(bin)`.
       *
       * @example
       * ```ts
       * const subprocess = Bun.spawnSync({ cmd: ["echo", "hello"] });
       * ```
       */
      cmd: string[];

      onExit?: never;
    },
  ): SyncSubprocess<Out, Err>;

  /**
   * Synchronously spawn a new process
   *
   * ```js
   * const {stdout} = Bun.spawnSync(["echo", "hello"]);
   * console.log(stdout.toString()); // "hello\n"
   * ```
   *
   * Internally, this uses [posix_spawn(2)](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/posix_spawn.2.html)
   */
  function spawnSync<
    const In extends SpawnOptions.Writable = "ignore",
    const Out extends SpawnOptions.Readable = "pipe",
    const Err extends SpawnOptions.Readable = "pipe",
  >(
    /**
     * The command to run
     *
     * The first argument is resolved to an absolute executable path. It must be a file, not a directory.
     *
     * If you explicitly set `PATH` in `env`, that `PATH` is used to resolve the executable instead of the default `PATH`.
     *
     * To check if the command exists before running it, use `Bun.which(bin)`.
     *
     * @example
     * ```ts
     * const subprocess = Bun.spawnSync(["echo", "hello"]);
     * ```
     */
    cmds: string[],
    options?: SpawnOptions.SpawnSyncOptions<In, Out, Err>,
  ): SyncSubprocess<Out, Err>;

  /**
   * Controller object passed to the `scheduled()` handler when a cron job fires.
   *
   * Compatible with [Cloudflare Workers' ScheduledController](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/).
   */
  interface CronController {
    /** The type of event that triggered the handler. Always `"scheduled"`. */
    readonly type: "scheduled";
    /** The cron expression that triggered this invocation. */
    readonly cron: string;
    /** Timestamp (ms since epoch) when the job was scheduled to run. */
    readonly scheduledTime: number;
  }

  /**
   * A cron schedule: a 5-field expression (`minute hour day month weekday`) or a nickname.
   *
   * Nicknames: `@yearly`, `@annually`, `@monthly`, `@weekly`, `@daily`, `@midnight`, `@hourly`.
   *
   * Fields support `*`, numbers, ranges (`1-5`), steps (`1-30/2`),
   * comma lists (`1,5,10`), and month/weekday names (`JAN`-`DEC`, `SUN`-`SAT`).
   *
   * Validated at runtime by the cron parser.
   */
  type CronWithAutocomplete =
    | "@yearly"
    | "@annually"
    | "@monthly"
    | "@weekly"
    | "@daily"
    | "@midnight"
    | "@hourly"
    | "* * * * *"
    | "0 * * * *"
    | "0 0 * * *"
    | "0 0 * * 0"
    | "0 0 1 * *"
    | "0 0 1 1 *"
    | `${string} ${string} ${string} ${string} ${string}`
    | (string & {});

  /**
   * A handle to an in-process cron job returned by {@link Bun.cron} when called with a callback.
   *
   * @example
   * ```ts
   * const job = Bun.cron("0 * * * *", async () => {
   *   await cleanupTempFiles();
   * });
   * // Later:
   * job.stop();
   * ```
   */
  interface CronJob extends Disposable {
    /** The schedule expression this job was created with. */
    readonly cron: string;
    /** Cancel this cron job. The callback will not fire again. */
    stop(): CronJob;
    /** Keep the process alive while this job is scheduled (default). */
    ref(): CronJob;
    /** Allow the process to exit even while this job is scheduled. */
    unref(): CronJob;
  }

  /**
   * Options for the in-process {@link Bun.cron} callback overload and {@link Bun.cron.parse}.
   */
  interface CronOptions {
    /**
     * IANA time-zone name to interpret the schedule in (e.g. `"UTC"`,
     * `"America/New_York"`). Defaults to the system's local time zone.
     */
    tz?: string;
  }

  /**
   * Schedule cron jobs.
   *
   * Call with a callback to run an in-process job, or with a module path and
   * title to register an OS-level job. {@link Bun.cron.parse} previews the next
   * fire time; {@link Bun.cron.remove} unregisters an OS-level job.
   */
  const cron: {
    /**
     * Schedule an **in-process** cron job that calls a function on a schedule.
     *
     * Unlike the module-path overload, this runs the callback on the current event loop —
     * the job dies with the process and does not survive reboots. State is shared between
     * invocations (closures, module-level variables, database connections all persist).
     *
     * | | In-process (this overload) | OS-level (path + title) |
     * |---|---|---|
     * | Survives process exit | No | Yes |
     * | Shared state between runs | Yes | No (fresh process each time) |
     * | Windows expression limits | None | 48-trigger cap |
     * | Return type | {@link CronJob} (sync) | `Promise<void>` |
     *
     * ### No-overlap guarantee
     *
     * The next fire time is computed only after the callback settles (including any returned
     * Promise). If your callback takes 3 minutes and runs every minute, it fires at T+0 → runs
     * until T+3 → next fire is the first minute boundary after T+3. Invocations never stack.
     *
     * ### Error semantics
     *
     * Matches `setTimeout`: a synchronous throw emits `uncaughtException`, a rejected Promise
     * emits `unhandledRejection`. Without a listener, the process exits with code 1. The job
     * reschedules itself after an error — it does not stop on first failure.
     *
     * ```ts
     * process.on("unhandledRejection", (err) => log.error(err)); // keep going
     * Bun.cron("* * * * *", async () => { await mightThrow(); });
     * ```
     *
     * ### Cron expression syntax
     *
     * Five fields: `minute hour day-of-month month day-of-week`.
     *
     * | Field | Values | Special chars |
     * |-------|--------|---------------|
     * | Minute | `0-59` | `*` `,` `-` `/` |
     * | Hour | `0-23` | `*` `,` `-` `/` |
     * | Day of month | `1-31` | `*` `,` `-` `/` |
     * | Month | `1-12` or `JAN`-`DEC` | `*` `,` `-` `/` |
     * | Day of week | `0-7` or `SUN`-`SAT` | `*` `,` `-` `/` |
     *
     * - `0` and `7` both mean Sunday.
     * - Month and weekday names are case-insensitive (`MON`, `Monday`, `jan`, `January` all work).
     * - Nicknames: `@yearly`, `@annually`, `@monthly`, `@weekly`, `@daily`, `@midnight`, `@hourly`.
     * - When both day-of-month and day-of-week are restricted (neither is `*`), the job
     *   fires when **either** matches — [POSIX cron](https://pubs.opengroup.org/onlinepubs/9699919799/utilities/crontab.html) OR semantics.
     * - All expressions work on all platforms — there is no Windows trigger limit here.
     *
     * ### Lifecycle & `--hot`
     *
     * Under `bun --hot`, all in-process cron jobs are stopped immediately before the module
     * graph is re-evaluated. Each `Bun.cron()` call still in your source then re-registers,
     * so editing the schedule, editing the callback, or **deleting the line entirely** all
     * take effect on save without leaking timers.
     *
     * By default the job keeps the process alive (like `setInterval`); call `.unref()` to let
     * the process exit naturally when nothing else is pending.
     *
     * @param schedule Cron expression or nickname (e.g. `"*\/5 * * * *"`, `"@hourly"`).
     * @param handler Function to call on each fire. May return a Promise — the next fire
     *   is not scheduled until it settles.
     * @returns A {@link CronJob} handle. Chainable: `.stop()`, `.ref()`, `.unref()` all
     *   return the job itself.
     * @throws Synchronously if `schedule` is invalid, or the expression has no future
     *   occurrences (e.g. `"0 0 30 2 *"` — February 30th).
     *
     * @example
     * ```ts
     * // Hourly cleanup, keeps process alive
     * Bun.cron("0 * * * *", async () => {
     *   await cleanupTempFiles();
     * });
     *
     * // Background healthcheck that doesn't block process exit
     * Bun.cron("*\/30 * * * *", () => fetch("https://example.com/health")).unref();
     *
     * // Stop conditionally
     * const job = Bun.cron("* * * * *", async () => {
     *   if (await isDone()) job.stop();
     * });
     * ```
     *
     * @see {@link CronJob} for the returned handle.
     * @see {@link Bun.cron.parse} to preview the next fire time.
     */
    (schedule: CronWithAutocomplete, handler: (this: CronJob) => unknown, options?: CronOptions): CronJob;
    /**
     * Register an **OS-level** cron job that runs a JavaScript/TypeScript module on a schedule.
     *
     * Unlike the callback overload, this registers the job with the operating system's
     * scheduler — the job survives process exit and persists across reboots. Bun spawns
     * a fresh process for each invocation, so there is no shared state between runs.
     *
     * | Platform | Scheduler | Inspect with |
     * |----------|-----------|--------------|
     * | Linux    | [crontab](https://man7.org/linux/man-pages/man5/crontab.5.html) | `crontab -l` |
     * | macOS    | [launchd](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) | `launchctl list` |
     * | Windows  | [Task Scheduler](https://learn.microsoft.com/en-us/windows/win32/taskschd/task-scheduler-start-page) | `schtasks /query` |
     *
     * ### Module shape
     *
     * The target module must have a `default` export with a `scheduled(controller)` method,
     * matching the [Cloudflare Workers Cron Triggers](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/)
     * API. The controller exposes `cron` (the expression) and `scheduledTime` (ms since epoch).
     *
     * ```ts
     * // worker.ts
     * export default {
     *   async scheduled(controller: Bun.CronController) {
     *     console.log(`Fired: ${controller.cron} at ${new Date(controller.scheduledTime)}`);
     *     await doWork();
     *   },
     * };
     * ```
     *
     * ### Cron expression syntax
     *
     * Five fields: `minute hour day-of-month month day-of-week`.
     *
     * | Field | Values | Special chars |
     * |-------|--------|---------------|
     * | Minute | `0-59` | `*` `,` `-` `/` |
     * | Hour | `0-23` | `*` `,` `-` `/` |
     * | Day of month | `1-31` | `*` `,` `-` `/` |
     * | Month | `1-12` or `JAN`-`DEC` | `*` `,` `-` `/` |
     * | Day of week | `0-7` or `SUN`-`SAT` | `*` `,` `-` `/` |
     *
     * - `0` and `7` both mean Sunday.
     * - Month and weekday names are case-insensitive (`MON`, `Monday`, `jan`, `January` all work).
     * - Nicknames: `@yearly`, `@annually`, `@monthly`, `@weekly`, `@daily`, `@midnight`, `@hourly`.
     * - When both day-of-month and day-of-week are restricted (neither is `*`), the job
     *   fires when **either** matches — [POSIX cron](https://pubs.opengroup.org/onlinepubs/9699919799/utilities/crontab.html) OR semantics.
     *
     * ### Platform caveats
     *
     * - **Windows:** minute steps that don't evenly divide 60 (e.g. `*\/7`, `*\/11`) with
     *   all hours active exceed Task Scheduler's 48-trigger limit and throw. Divisors
     *   of 60 (`*\/5`, `*\/10`, `*\/15`, `*\/20`, `*\/30`) and all common patterns work.
     * - **Windows headless/CI:** registration fails if the current user's SID can't be
     *   resolved (typical under service accounts). Run as a regular user or create the
     *   task manually with `schtasks /create /ru SYSTEM`.
     * - **macOS:** stdout/stderr are written to `$(getconf DARWIN_USER_TEMP_DIR)bun.cron.<title>.{stdout,stderr}.log`.
     *
     * ### Idempotency & removal
     *
     * Registering with a title that already exists replaces the previous entry. Use
     * {@link Bun.cron.remove} to unregister. The title is namespaced per user, so
     * different users can register jobs with the same title independently.
     *
     * @param path Path to the module to run, resolved relative to the calling file. It can also be a
     *   `file://` URL, as a string (what `import.meta.resolve()` returns) or a `URL`.
     * @param schedule Cron expression or nickname (e.g. `"30 2 * * MON"`, `"@daily"`).
     * @param title Unique identifier for this job. Alphanumeric, hyphens, and underscores only —
     *   used directly in crontab markers, launchd service labels, and schtasks task names.
     * @returns Promise that resolves once the OS scheduler has accepted the job.
     * @throws If the cron expression is invalid, `title` contains illegal characters,
     *   the expression exceeds Windows' trigger limit, or the underlying scheduler command fails
     *   (the error message includes the scheduler's stderr output).
     *
     * @example
     * ```ts
     * // Register once (e.g. in a postinstall script or setup command)
     * await Bun.cron("./jobs/weekly-report.ts", "30 2 * * MON", "weekly-report");
     * await Bun.cron("./jobs/cleanup.ts", "@daily", "daily-cleanup");
     *
     * // Later, to unregister:
     * await Bun.cron.remove("weekly-report");
     * ```
     *
     * @see {@link Bun.cron.remove} to unregister.
     * @see {@link Bun.cron.parse} to preview the next fire time.
     */
    (path: string | URL, schedule: CronWithAutocomplete, title: string): Promise<void>;
    /**
     * Remove a previously registered cron job by its title.
     *
     * @param title - The title of the cron job to remove
     * @returns Promise that resolves when the cron job is removed
     *
     * @example
     * ```ts
     * await Bun.cron.remove("weekly-report");
     * ```
     */
    remove(title: string): Promise<void>;
    /**
     * Parse a cron expression and return the next matching `Date` in the
     * system's local time zone — the same way crontab, launchd, and Windows
     * Task Scheduler interpret schedules. Pass `{ tz: "UTC" }` (or any IANA
     * time-zone name) to override.
     *
     * Supports the same syntax as {@link Bun.cron} — 5-field expressions, named
     * days/months, and predefined nicknames like `@daily`.
     *
     * When both day-of-month and day-of-week are specified (neither is `*`),
     * matching uses OR logic per [POSIX cron](https://pubs.opengroup.org/onlinepubs/9699919799/utilities/crontab.html):
     * a date matches if **either** field matches.
     *
     * DST: spring-forward times shift forward by the gap; in the fall-back
     * duplicated hour, fixed-time schedules fire once (first occurrence) while
     * schedules with `*` minute or hour fire through both occurrences.
     *
     * @param expression - A cron expression or nickname (e.g. `"0,15,30,45 * * * *"`, `"0 9 * * MON-FRI"`, `"@hourly"`)
     * @param relativeDate - Starting point for the search (defaults to `Date.now()`). Accepts a `Date` or milliseconds since epoch.
     * @param options - `{ tz?: string }` — IANA time-zone name to interpret the schedule in (defaults to the system's local zone).
     * @returns The next `Date` matching the expression, or `null` if no match exists within 8 years (e.g. `"0 0 30 2 *"` — Feb 30 never occurs)
     * @throws If the expression is invalid, `relativeDate` is `NaN`/`Infinity`, or `options.tz` is not a valid IANA name
     *
     * @example
     * ```ts
     * // Next weekday at 09:30 local time
     * const next = Bun.cron.parse("30 9 * * MON-FRI");
     *
     * // 09:00 in New York, regardless of the server's TZ
     * const ny = Bun.cron.parse("0 9 * * *", Date.now(), { tz: "America/New_York" });
     *
     * // Chain calls to get a sequence
     * const from = new Date();
     * const first = Bun.cron.parse("@hourly", from);
     * const second = first ? Bun.cron.parse("@hourly", first) : null;
     * ```
     */
    parse(expression: CronWithAutocomplete, relativeDate?: Date | number, options?: CronOptions): Date | null;
  };

  /** Utility type for any process from {@link Bun.spawn()} with both stdout and stderr set to `"pipe"` */
  type ReadableSubprocess = Subprocess<any, "pipe", "pipe">;
  /** Utility type for any process from {@link Bun.spawn()} with stdin set to `"pipe"` */
  type WritableSubprocess = Subprocess<"pipe", any, any>;
  /** Utility type for any process from {@link Bun.spawn()} with stdin, stdout, stderr all set to `"pipe"`. A combination of {@link ReadableSubprocess} and {@link WritableSubprocess} */
  type PipedSubprocess = Subprocess<"pipe", "pipe", "pipe">;
  /** Utility type for any process from {@link Bun.spawn()} with stdin, stdout, stderr all set to `null` or similar. */
  type NullSubprocess = Subprocess<
    "ignore" | "inherit" | null | undefined,
    "ignore" | "inherit" | null | undefined,
    "ignore" | "inherit" | null | undefined
  >;
  /** Utility type for any process from {@link Bun.spawnSync()} with both stdout and stderr set to `"pipe"` */
  type ReadableSyncSubprocess = SyncSubprocess<"pipe", "pipe">;
  /** Utility type for any process from {@link Bun.spawnSync()} with both stdout and stderr set to `null` or similar */
  type NullSyncSubprocess = SyncSubprocess<
    "ignore" | "inherit" | null | undefined,
    "ignore" | "inherit" | null | undefined
  >;

  /**
   * Options for creating a pseudo-terminal (PTY).
   */
  interface TerminalOptions {
    /**
     * Number of columns for the terminal.
     * @default 80
     */
    cols?: number;
    /**
     * Number of rows for the terminal.
     * @default 24
     */
    rows?: number;
    /**
     * Terminal name (e.g., "xterm-256color").
     * @default "xterm-256color"
     */
    name?: string;
    /**
     * Callback invoked when data is received from the terminal.
     * @param terminal The terminal instance
     * @param data The data received as a Uint8Array
     */
    data?: (terminal: Terminal, data: Uint8Array<ArrayBuffer>) => void;
    /**
     * Callback invoked when the PTY stream closes (EOF or read error).
     * `exitCode` is a PTY lifecycle status (0 = clean EOF, 1 = error), NOT the subprocess exit code.
     * Use {@link Subprocess.exited} or the `onExit` callback for the process exit information.
     * @param terminal The terminal instance
     * @param exitCode PTY lifecycle status (0 for EOF, 1 for error)
     * @param signal Always `null`; reserved for future signal reporting
     */
    exit?: (terminal: Terminal, exitCode: number, signal: string | null) => void;
    /**
     * Callback invoked when the terminal is ready to receive more data.
     * @param terminal The terminal instance
     */
    drain?: (terminal: Terminal) => void;
  }

  /**
   * A pseudo-terminal (PTY) for spawning interactive terminal programs.
   *
   * @example
   * ```ts
   * await using terminal = new Bun.Terminal({
   *   cols: 80,
   *   rows: 24,
   *   data(term, data) {
   *     console.log("Received:", new TextDecoder().decode(data));
   *   },
   * });
   *
   * // Spawn a shell connected to the PTY
   * const proc = Bun.spawn(["bash"], { terminal });
   *
   * // Write to the terminal
   * terminal.write("echo hello\n");
   *
   * // Wait for process to exit
   * await proc.exited;
   *
   * // Terminal is closed automatically by `await using`
   * ```
   */
  class Terminal implements AsyncDisposable {
    constructor(options: TerminalOptions);

    /**
     * Whether the terminal is closed.
     */
    readonly closed: boolean;

    /**
     * Write data to the terminal.
     *
     * All bytes are accepted; any portion that cannot be flushed to the PTY
     * immediately is buffered and delivered later. The `drain` callback fires
     * once buffered data has been flushed. Do not re-send any part of `data`
     * based on the return value.
     *
     * @param data The data to write (string or BufferSource)
     * @returns The number of bytes accepted (the byte length of `data`)
     */
    write(data: string | BufferSource): number;

    /**
     * Resize the terminal.
     * @param cols New number of columns
     * @param rows New number of rows
     */
    resize(cols: number, rows: number): void;

    /**
     * Set raw mode on the terminal.
     * In raw mode, input is passed directly without processing.
     * @param enabled Whether to enable raw mode
     */
    setRawMode(enabled: boolean): void;

    /**
     * Reference the terminal to keep the event loop alive.
     */
    ref(): void;

    /**
     * Unreference the terminal to allow the event loop to exit.
     */
    unref(): void;

    /**
     * Close the terminal.
     */
    close(): void;

    /**
     * Async dispose for use with `await using`.
     */
    [Symbol.asyncDispose](): Promise<void>;

    /**
     * Terminal input flags (c_iflag from termios).
     * Controls input processing behavior like ICRNL, IXON, etc.
     * Returns 0 if the terminal is closed.
     * Setting returns true on success, false on failure.
     */
    inputFlags: number;

    /**
     * Terminal output flags (c_oflag from termios).
     * Controls output processing behavior like OPOST, ONLCR, etc.
     * Returns 0 if the terminal is closed.
     * Setting returns true on success, false on failure.
     */
    outputFlags: number;

    /**
     * Terminal local flags (c_lflag from termios).
     * Controls local processing like ICANON, ECHO, ISIG, etc.
     * Returns 0 if the terminal is closed.
     * Setting returns true on success, false on failure.
     */
    localFlags: number;

    /**
     * Terminal control flags (c_cflag from termios).
     * Controls hardware characteristics like CSIZE, PARENB, etc.
     * Returns 0 if the terminal is closed.
     * Setting returns true on success, false on failure.
     */
    controlFlags: number;
  }

  // Blocked on https://github.com/oven-sh/bun/issues/8329
  // /**
  //  *
  //  * Count the visible width of a string, as it would be displayed in a terminal.
  //  *
  //  * By default, strips ANSI escape codes before measuring the string. This is
  //  * because ANSI escape codes are not visible characters. If passed a non-string,
  //  * it will return 0.
  //  *
  //  * @param str The string to measure
  //  * @param options
  //  */
  // function stringWidth(
  //   str: string,
  //   options?: {
  //     /**
  //      * Whether to include ANSI escape codes in the width calculation
  //      *
  //      * Slightly faster if set to `false`, but less accurate if the string contains ANSI escape codes.
  //      * @default false
  //      */
  //     countAnsiEscapeCodes?: boolean;
  //   },
  // ): number;

  /**
   * The proxy a `fetch()` uses.
   *
   * - A URL string, a `URL`, or `{ url, headers, respectNoProxy }` selects that proxy.
   * - `false` connects directly, even when `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` are set.
   * - `undefined` uses the proxy environment variables.
   */
  type FetchProxyOption =
    | string
    | URL
    | false
    | {
        /**
         * The proxy URL, as a string or a `URL`.
         */
        url: string | URL;
        /**
         * Custom headers to send to the proxy server.
         * These headers are sent in the CONNECT request (for HTTPS targets)
         * or in the proxy request (for HTTP targets).
         */
        headers?: HeadersInit | undefined;
        /**
         * Whether hosts listed in `NO_PROXY` / `no_proxy` bypass this proxy.
         * Set to `false` to send every request through the proxy.
         *
         * @default true
         */
        respectNoProxy?: boolean | undefined;
      };

  interface FetchSessionInit {
    /**
     * TLS options for the connections of this session. A request that passes
     * its own `tls` uses that instead, as a whole.
     *
     * A `checkServerIdentity` given here runs once per connection, and the
     * connection is then shared by the requests of this session.
     */
    tls?: BunFetchRequestInitTLS | undefined;
    /**
     * The proxy for the requests of this session.
     *
     * The constructor throws for a value that names no proxy, such as a number
     * or an object without a `url`. Only `undefined`, `null` and `""` mean no
     * option. On a request, `fetch()` ignores such a value.
     */
    proxy?: FetchProxyOption | undefined;
    /**
     * Connection reuse. `false` closes every connection after its response.
     * The limits do not apply to HTTP/3 connections.
     *
     * @default true
     */
    keepAlive?:
      | boolean
      | {
          /**
           * Seconds an idle connection can be reused for, rounded up to a
           * whole second. A server's `Keep-Alive: timeout=N` header can only
           * shorten that. Bun checks socket timers every 4 seconds, so the
           * connection itself can stay open up to 4 seconds longer.
           *
           * @default 300
           */
          idleTimeout?: number | undefined;
          /**
           * Most idle connections this session keeps per kind of connection
           * (plain, TLS, each distinct `tls` configuration, Unix socket). When
           * one more is released, the longest-idle one is closed.
           *
           * Without it the session has no limit of its own. The idle
           * connections of all sessions and of plain `fetch()` share one bounded
           * pool per kind, and when it is full Bun closes the longest-idle
           * connection in it. A value above the size of that pool has no effect.
           */
          maxIdleSockets?: number | undefined;
        }
      | undefined;
    /**
     * Send the requests of this session over a Unix socket.
     */
    unix?: string | undefined;
  }

  /**
   * Connection settings shared by the `fetch()` calls that name it, and the
   * keep-alive connection pool they share. Connections are never shared between
   * two sessions, or between a session and plain `fetch()`.
   *
   * @example
   * ```ts
   * const session = new Bun.FetchSession({
   *   proxy: { url: "http://proxy.internal:8080", respectNoProxy: false },
   *   tls: { ca: await Bun.file("corp-ca.pem").text() },
   * });
   *
   * const response = await session.fetch("https://example.com");
   * // the same request, as an option of the global fetch():
   * await fetch("https://example.com", { session });
   * ```
   */
  class FetchSession {
    constructor(init?: FetchSessionInit);
    /**
     * `fetch()` with this session. The function is bound: hand it to anything
     * that takes a `fetch`. A `session` in `init` does not replace this one.
     *
     * It has no `preconnect`, so where an option is typed `typeof fetch`
     * (which in Bun includes `fetch.preconnect`), pass
     * `session.fetch as typeof fetch`.
     *
     * @example
     * ```ts
     * const client = new SomeClient({ fetch: session.fetch });
     * ```
     */
    readonly fetch: (input: string | URL | Request, init?: BunFetchRequestInit) => Promise<Response>;
    /**
     * Close the idle connections in this session's pool. Requests in flight
     * finish, and the session stays usable.
     */
    close(): void;
    [Symbol.dispose](): void;
  }

  /** Options for the {@link FileSystemRouter} constructor. */
  interface FileSystemRouterOptions {
    /**
     * The root directory containing the files to route
     */
    dir: string;
    style: "nextjs";

    /** The base path to use when routing */
    assetPrefix?: string;
    origin?: string;
    /** Limit the pages to those with particular file extensions. */
    fileExtensions?: string[];
  }

  /**
   * Resolve routes against a directory of files using Next.js-style (`pages`
   * directory) conventions.
   */
  class FileSystemRouter {
    /**
     * Create a new {@link FileSystemRouter}.
     *
     * @example
     * ```ts
     * const router = new FileSystemRouter({
     *   dir: process.cwd() + "/pages",
     *   style: "nextjs",
     * });
     *
     * const {params} = router.match("/blog/2020/01/01/hello-world");
     * console.log(params); // {year: "2020", month: "01", day: "01", slug: "hello-world"}
     * ```
     * @param options The options to use when creating the router
     * @param options.dir The root directory containing the files to route
     * @param options.style The style of router to use (only "nextjs" is supported)
     */
    constructor(options: FileSystemRouterOptions);

    // todo: URL
    match(input: string | Request | Response): MatchedRoute | null;

    /** The `assetPrefix` option, or `null` if it was absent or empty */
    readonly assetPrefix: string | null;
    /** The `origin` option, or `null` if it was absent or empty */
    readonly origin: string | null;
    readonly style: "nextjs";
    readonly routes: Record<string, string>;

    reload(): this;
  }

  interface MatchedRoute {
    /**
     * A map of the parameters from the route
     *
     * @example
     * ```ts
     * const router = new FileSystemRouter({
     *   dir: "/path/to/files",
     *   style: "nextjs",
     * });
     * const {params} = router.match("/blog/2020/01/01/hello-world");
     * console.log(params.year); // "2020"
     * console.log(params.month); // "01"
     * console.log(params.day); // "01"
     * console.log(params.slug); // "hello-world"
     * ```
     */
    readonly params: Record<string, string>;
    readonly filePath: string;
    readonly pathname: string;
    readonly query: Record<string, string>;
    readonly name: string;
    readonly kind: "exact" | "catch-all" | "optional-catch-all" | "dynamic";
    readonly src: string;
    /** @deprecated Use {@link src} */
    readonly scriptSrc: string;
  }

  /**
   * The current version of Bun
   * @example
   * "1.2.0"
   */
  const version: string;

  /**
   * The current version of Bun with the shortened commit sha of the build
   * @example "v1.2.0 (a1b2c3d4)"
   */
  const version_with_sha: string;

  /**
   * The git sha at the time the currently-running version of Bun was compiled
   * @example
   * "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2"
   */
  const revision: string;

  /**
   * Find the index of a newline character in potentially ill-formed UTF-8 text.
   *
   * Like `readline()`, but without the IO.
   */
  function indexOfLine(buffer: ArrayBufferView | ArrayBufferLike, offset?: number | bigint): number;

  interface GlobScanOptions {
    /**
     * The root directory to start matching from. Defaults to `process.cwd()`
     */
    cwd?: string;

    /**
     * Allow patterns to match entries that begin with a period (`.`).
     *
     * @default false
     */
    dot?: boolean;

    /**
     * Return the absolute path for entries.
     *
     * @default false
     */
    absolute?: boolean;

    /**
     * Whether to traverse descendants of symbolic link directories.
     *
     * @default false
     */
    followSymlinks?: boolean;

    /**
     * Throw an error when a symbolic link is broken
     *
     * @default false
     */
    throwErrorOnBrokenSymlink?: boolean;

    /**
     * Return only files.
     *
     * @default true
     */
    onlyFiles?: boolean;
  }

  /**
   * Match files using [glob patterns](https://en.wikipedia.org/wiki/Glob_(programming)).
   *
   * The supported pattern syntax is:
   *
   * - `?`
   *     Matches any single character.
   * - `*`
   *     Matches zero or more characters, except for path separators ('/' or '\').
   * - `**`
   *     Matches zero or more characters, including path separators.
   *     Must match a complete path segment (followed by a path separator or
   *     at the end of the pattern).
   * - `[ab]`
   *     Matches one of the characters contained in the brackets.
   *     Character ranges like "[a-z]" are also supported.
   *     Use "[!ab]" or "[^ab]" to match any character *except* those contained
   *     in the brackets.
   * - `{a,b}`
   *     Match one of the patterns contained in the braces.
   *     The sub-patterns can use any of the other wildcards, and braces can nest.
   * - `{1..3}`, `{a..e}`, `{01..10}`, `{1..9..2}`
   *     Matches any number or letter in the range. A third value is the step.
   * - `?(a|b)`, `*(a|b)`, `+(a|b)`, `@(a|b)`, `!(a|b)`
   *     Matches zero or one, zero or more, one or more, exactly one, or none
   *     of the patterns. Parentheses without one of these prefixes are literal.
   * - `!`
   *     Negates the result when at the start of the pattern, unless a "(" follows.
   *     Multiple "!" characters negate the pattern multiple times.
   * - `\`
   *     Escapes any of the special characters listed here.
   *
   * @example
   * ```js
   * const glob = new Glob("*.{ts,tsx}");
   * const scannedFiles = await Array.fromAsync(glob.scan({ cwd: './src' }))
   * ```
   */
  export class Glob {
    constructor(pattern: string);

    /**
     * Scan a root directory recursively for files that match this glob pattern. Returns an async iterator.
     *
     * @throws {ENOTDIR} Given root cwd path must be a directory
     *
     * @example
     * ```js
     * const glob = new Glob("*.{ts,tsx}");
     * const scannedFiles = await Array.fromAsync(glob.scan({ cwd: './src' }))
     * ```
     *
     * @example
     * ```js
     * const glob = new Glob("*.{ts,tsx}");
     * for await (const path of glob.scan()) {
     *   // do something
     * }
     * ```
     */
    scan(optionsOrCwd?: string | GlobScanOptions): AsyncIterableIterator<string>;

    /**
     * Synchronously scan a root directory recursively for files that match this glob pattern. Returns an iterator.
     *
     * @throws {ENOTDIR} Given root cwd path must be a directory
     *
     * @example
     * ```js
     * const glob = new Glob("*.{ts,tsx}");
     * const scannedFiles = Array.from(glob.scan({ cwd: './src' }))
     * ```
     *
     * @example
     * ```js
     * const glob = new Glob("*.{ts,tsx}");
     * for (const path of glob.scan()) {
     *   // do something
     * }
     * ```
     */
    scanSync(optionsOrCwd?: string | GlobScanOptions): IterableIterator<string>;

    /**
     * Match the glob against a string
     *
     * @example
     * ```js
     * const glob = new Glob("*.{ts,tsx}");
     * expect(glob.match('foo.ts')).toBeTrue();
     * ```
     */
    match(str: string): boolean;
  }

  namespace Image {
    /**
     * Stable `error.code` values set on rejections from `Bun.Image` terminals.
     * Branch on these instead of parsing the message.
     *
     * - `ERR_IMAGE_FORMAT_UNSUPPORTED` — the requested format isn't available
     *   on this *machine* (HEIC/AVIF without the OS codec, TIFF on Linux).
     *   Catch this to fall back to a portable format.
     * - `ERR_IMAGE_TOO_MANY_PIXELS` — header dimensions or resize output
     *   exceed `maxPixels`, a row of a PNG takes 4 GiB or more, or a path or
     *   `Bun.file()` input is over the 256 MiB cap.
     * - `ERR_IMAGE_DECODE_FAILED` / `ERR_IMAGE_ENCODE_FAILED` — codec error.
     *   A JPEG with stray bytes, a missing end marker or truncated scan data
     *   usually does not reject. If it is Huffman-coded, blocks with no data
     *   come back flat grey, but for some color at their edges. A JPEG with
     *   more than 100 scans rejects. A PNG with a wrong CRC or Adler-32 does
     *   not reject: Bun verifies neither. A PNG that ends before its last row,
     *   or inside the data of the `IDAT` chunk that holds it, rejects.
     * - `ERR_IMAGE_UNKNOWN_FORMAT` — input bytes didn't match any sniffer.
     * - `ERR_OUT_OF_MEMORY` — there is no memory for the image, or for a buffer
     *   that its decode or encode needs.
     * - `ERR_INVALID_STATE` — the input ArrayBuffer was transferred between
     *   construction and the terminal call.
     * - File-backed inputs surface the underlying syscall code (`ENOENT`,
     *   `EACCES`, …) directly.
     */
    type ErrorCode =
      | "ERR_IMAGE_FORMAT_UNSUPPORTED"
      | "ERR_IMAGE_TOO_MANY_PIXELS"
      | "ERR_IMAGE_DECODE_FAILED"
      | "ERR_IMAGE_ENCODE_FAILED"
      | "ERR_IMAGE_UNKNOWN_FORMAT"
      | "ERR_OUT_OF_MEMORY"
      | "ERR_INVALID_STATE";

    /**
     * `bmp`/`tiff`/`gif` are decode-only — `metadata().format` may report them
     * but there are no `.bmp()`/`.tiff()`/`.gif()` encoder methods. `tiff`
     * decode rejects with `error.code === "ERR_IMAGE_FORMAT_UNSUPPORTED"` on Linux; `gif` decodes the first
     * frame everywhere.
     */
    type Format = "jpeg" | "png" | "webp" | "heic" | "avif" | "bmp" | "tiff" | "gif";
    type Filter =
      | "nearest"
      | "box"
      | "bilinear"
      | "linear" // alias for bilinear (Sharp)
      | "cubic"
      | "mitchell"
      | "lanczos2"
      | "lanczos3"
      | "mks2013"
      | "mks2021";

    interface ConstructorOptions {
      /**
       * Reject inputs whose `width × height` exceeds this many pixels. The
       * check runs after the header is read but before any pixel buffer is
       * allocated, so a tiny file claiming a huge canvas is refused cheaply.
       * A decoded image takes 4 bytes per pixel, which is 1 GiB at the default.
       * A PNG of 32 KiB can decode to that size. Decoding a PNG that is one very
       * wide row needs up to 20 bytes of memory per pixel, 5 GiB at the default.
       * For untrusted input, set this to the largest image you accept.
       * @default 268402689 // 0x3FFF * 0x3FFF, same as Sharp
       */
      maxPixels?: number;
      /**
       * Apply EXIF Orientation (JPEG) before any other operation.
       * @default true
       */
      autoOrient?: boolean;
    }

    interface ResizeOptions {
      /** Resampling kernel. @default "lanczos3" */
      filter?: Filter;
      /**
       * `"fill"` stretches to exactly width×height. `"inside"` preserves
       * aspect ratio so the result fits *within* width×height.
       * @default "fill"
       */
      fit?: "fill" | "inside";
      /** Never upscale — if the source is already smaller, leave it. */
      withoutEnlargement?: boolean;
    }

    interface ModulateOptions {
      /** Multiplier; `1` leaves brightness unchanged. */
      brightness?: number;
      /** `0` = greyscale, `1` = unchanged, `>1` = more saturated. */
      saturation?: number;
    }

    interface Metadata {
      width: number;
      height: number;
      format: Format;
    }
  }

  /**
   * Decode, transform and re-encode images. Ships its own JPEG, PNG and
   * WebP codecs; resize and rotate are SIMD kernels — no native module
   * install, no `sharp`.
   *
   * The constructor and every chainable method only *record* settings; the
   * decode → transform → encode pipeline runs on a worker thread when a
   * terminal (`bytes`, `buffer`, `blob`, `toBase64`, `metadata`) is awaited.
   *
   * Chainables overwrite (calling `.resize()` twice keeps the second). Order
   * of execution is fixed regardless of call order:
   * `autoOrient → rotate → flip/flop → resize → modulate`.
   *
   * The source ICC colour profile (Display P3, Adobe RGB, Jpegli XYB, etc.)
   * is preserved through re-encode to JPEG, PNG, and WebP so non-sRGB
   * images don't shift colour. Bun leaves out a profile that is not for RGB,
   * such as that of a greyscale image, and the profile of a PNG if it is
   * damaged or inflates to more than a JPEG has room for (16,707,345 bytes).
   *
   * @example
   * ```ts
   * const thumb = await new Bun.Image("photo.jpg")
   *   .resize(400, 400, { fit: "inside", withoutEnlargement: true })
   *   .webp({ quality: 80 })
   *   .bytes();
   * ```
   */
  export class Image {
    /**
     * Process-global pipeline backend.
     *
     * - `"system"` (default on macOS/Windows) — static codecs for
     *   JPEG/PNG/WebP (same bytes as Linux), Accelerate/vImage for `lanczos3`
     *   resize · rotate · flip on macOS, and ImageIO/WIC for HEIC/AVIF.
     * - `"bun"` — static codecs + Highway geometry only. Byte-identical to a
     *   Linux build; HEIC/AVIF reject with `ERR_IMAGE_FORMAT_UNSUPPORTED`.
     *
     * Set before awaiting a pipeline; in-flight tasks read the value as of
     * when they were scheduled.
     */
    static backend: "system" | "bun";

    /**
     * Read an image from the system clipboard.
     *
     * Returns a `Bun.Image` wrapping whatever container the clipboard holds
     * (PNG, TIFF, HEIC, JPEG, BMP, …); call {@link metadata}, {@link resize},
     * etc. as usual. `null` if no image is present.
     *
     * - **macOS**: NSPasteboard
     * - **Windows**: registered `"PNG"` / `CF_DIBV5` / `CF_DIB`
     * - **Linux**: always `null` (use `wl-paste`/`xclip` and pass the bytes
     *   to `new Bun.Image(...)`)
     */
    static fromClipboard(): Image | null;
    /** Cheap probe — true if {@link fromClipboard} would return non-null. */
    static hasClipboardImage(): boolean;
    /**
     * Monotone counter that increments on every system-wide clipboard write.
     * Poll this and only call {@link hasClipboardImage} when it moves. `-1`
     * on Linux.
     */
    static clipboardChangeCount(): number;

    constructor(input: string | ArrayBuffer | NodeJS.TypedArray | Blob, options?: Image.ConstructorOptions);

    /** Set target dimensions. Omit `height` to keep the source aspect ratio. */
    resize(width: number, height?: number, options?: Image.ResizeOptions): this;
    /** Rotate by a multiple of 90°. */
    rotate(degrees: number): this;
    /** Mirror about the x-axis (vertical). */
    flip(): this;
    /** Mirror about the y-axis (horizontal). */
    flop(): this;
    /** Adjust brightness/saturation. */
    modulate(options: Image.ModulateOptions): this;

    /** Set output format to JPEG. */
    jpeg(options?: {
      /**
       * 1–100, default 80.
       *
       * With `maxBytes`, this is the highest quality to use: a lower one is
       * used if the image would be over the limit.
       */
      quality?: number;
      /** Emit a progressive (multi-scan) JPEG. Default `false`. */
      progressive?: boolean;
      /**
       * The size to fit the encoded image into, in bytes (before any base64),
       * by lowering `quality`. If `quality` itself does not fit, up to five
       * lower qualities are tried, without decoding the source again.
       *
       * This is not a hard limit: if none of those fits, the result is the
       * smallest of them, **which is over `maxBytes`**.
       *
       * As the body of a `Response` or `Request`, the image is encoded on the
       * calling thread, every try included. Await `bytes()` or `blob()` first
       * to keep that off the thread.
       */
      maxBytes?: number;
    }): this;
    /** Set output format to PNG. */
    png(options?: {
      /** zlib level 0–9. */
      compressionLevel?: number;
      /** Quantize to a palette and emit indexed (colour-type 3) PNG. */
      palette?: boolean;
      /** Max palette size when `palette: true`. 2–256. @default 256 */
      colors?: number;
      /** Floyd–Steinberg error-diffusion dither (only with `palette: true`). */
      dither?: boolean;
    }): this;
    /** Set output format to WebP. */
    webp(options?: { quality?: number; lossless?: boolean }): this;
    /**
     * Set output format to HEIC. macOS / Windows-with-HEIF-Extension only —
     * the terminal rejects with `error.code === "ERR_IMAGE_FORMAT_UNSUPPORTED"`
     * elsewhere.
     */
    heic(options?: { quality?: number }): this;
    /**
     * Set output format to AVIF. Requires an OS AV1 encoder (macOS on Apple
     * Silicon M3+, or Windows with the AV1 Video Extension) — the terminal
     * rejects with `error.code === "ERR_IMAGE_FORMAT_UNSUPPORTED"` elsewhere.
     */
    avif(options?: { quality?: number }): this;

    /**
     * Run the pipeline and return the encoded bytes. If no format setter was
     * called, re-encodes in the source format.
     */
    bytes(): Promise<Uint8Array>;
    /** Like {@link bytes} but as a Node `Buffer`. */
    buffer(): Promise<Buffer>;
    /** Sharp-compatible alias for {@link buffer}. */
    toBuffer(): Promise<Buffer>;
    /**
     * Run the pipeline and write the encoded result via {@link Bun.write} —
     * `dest` may be a path string, {@link BunFile}, {@link S3File}, or fd.
     * Resolves to the number of bytes written.
     *
     * If no format method was chained and `dest` is a path string, the format
     * is inferred from its extension when it's one Bun can encode
     * (`.jpg`/`.png`/`.webp`/`.heic`/`.avif`); otherwise the source format is
     * reused.
     */
    write(dest: BunFile | S3File | Bun.PathLike | number): Promise<number>;
    /**
     * Like {@link toBase64} with a `data:image/{format};base64,` prefix.
     * Drops straight into `<img src>`.
     */
    dataurl(): Promise<string>;
    /**
     * A [ThumbHash](https://github.com/evanw/thumbhash)-rendered low-quality
     * placeholder of the *source* image as a `data:image/png;base64,…` URL —
     * a ≤32px blur with the right average colour, aspect ratio and rough
     * structure, ~400–700 bytes. Ready for `<img src>` or Next's
     * `blurDataURL`; no client-side decoder needed.
     *
     * ```ts
     * const lqip = await Bun.file("hero.jpg").image().placeholder();
     * // "data:image/png;base64,iVBORw0KGgoAAAANSUhE…"
     * ```
     */
    placeholder(as?: "dataurl"): Promise<string>;
    /** Run the pipeline and return a `Blob` with the matching `type`. */
    blob(): Promise<Blob>;
    /** Run the pipeline and return base64-encoded output. */
    toBase64(): Promise<string>;
    /** Decode just enough to read width/height/format. */
    metadata(): Promise<Image.Metadata>;

    /** Populated after the first awaited terminal; `-1` before. */
    readonly width: number;
    /** Populated after the first awaited terminal; `-1` before. */
    readonly height: number;
  }

  namespace WebView {
    type Modifier = "Shift" | "Control" | "Alt" | "Meta";

    type VirtualKey =
      | "Enter"
      | "Tab"
      | "Space"
      | "Backspace"
      | "Delete"
      | "Escape"
      | "ArrowLeft"
      | "ArrowRight"
      | "ArrowUp"
      | "ArrowDown"
      | "Home"
      | "End"
      | "PageUp"
      | "PageDown";

    interface ClickOptions {
      /** @default "left" */
      button?: "left" | "right" | "middle";
      /** Modifier keys to hold during the click. */
      modifiers?: Modifier[];
      /** Number of clicks (1 = single, 2 = double, 3 = triple). @default 1 */
      clickCount?: 1 | 2 | 3;
    }

    interface ClickSelectorOptions extends ClickOptions {
      /**
       * Maximum time in milliseconds to wait for the element to become
       * actionable (attached, visible, stable for 2 frames, not obscured).
       * @default 30000
       */
      timeout?: number;
    }

    interface ScrollToOptions {
      /**
       * Maximum time in milliseconds to wait for the element to exist.
       * @default 30000
       */
      timeout?: number;
      /**
       * Vertical alignment. `"nearest"` scrolls minimally (no-op if already
       * in view); `"center"` snaps the element's center to the viewport
       * center.
       * @default "center"
       */
      block?: "start" | "center" | "end" | "nearest";
    }

    interface PressOptions {
      /** Modifier keys to hold during the keypress. */
      modifiers?: Modifier[];
    }

    /**
     * Browser backend selection.
     *
     * - `"webkit"` (default): WKWebView. macOS only. Zero external
     *   dependencies — uses the system WebKit.framework.
     * - `"chrome"`: Chrome/Chromium via DevTools Protocol over
     *   `--remote-debugging-pipe`. Works anywhere Chrome is installed.
     *   Auto-detects the binary in standard locations; override with
     *   `backend.path` or the `BUN_CHROME_PATH` environment variable.
     *
     * The object form accepts extra launch flags. Chrome switches are
     * last-wins for duplicates, so `argv` can override the defaults.
     *
     * **Chrome is spawned once per process** — the first `new Bun.WebView()`
     * call's `path`/`argv`/`dataStore.directory` win; subsequent views reuse
     * the same Chrome instance via `Target.createTarget`.
     *
     * Default flags: `--remote-debugging-pipe --headless --no-first-run
     * --no-default-browser-check --disable-gpu --user-data-dir=<temp>`.
     */
    type Backend =
      | "webkit"
      | "chrome"
      | {
          type: "chrome";
          /**
           * Connect to an existing Chrome's DevTools WebSocket directly.
           * Get the URL from Chrome's `DevToolsActivePort` file
           * (`<port>\n<path>`, in the profile directory) — the full URL
           * is `ws://127.0.0.1:<port><path>`.
           *
           * Enable remote debugging in Chrome at
           * `chrome://inspect/#remote-debugging`, or launch with
           * `--remote-debugging-port=9222`. Both write
           * `DevToolsActivePort`.
           *
           * **Note**: The `chrome://inspect` toggle shows an "Allow
           * remote debugging?" dialog on **every** new connection.
           *
           * Mutually exclusive with `path`/`argv` — you're connecting
           * to a Chrome that's already running, not spawning one.
           */
          url: string;
        }
      | {
          type: "chrome";
          /**
           * Controls the connect-vs-spawn choice:
           *
           * - `false` — skip auto-detect, always spawn a fresh Chrome.
           *   Executable path still auto-found unless `path` is set.
           * - `undefined` (default) — **auto-detect**: if a
           *   `DevToolsActivePort` file exists (Chrome with remote
           *   debugging is running), connect to it; else spawn.
           *
           * Auto-detect falls back to spawn if the connect fails (stale
           * file from a dead Chrome). The WebSocket auto-closes when
           * the last `WebView` is closed. For unattended automation,
           * pass `url: false`.
           */
          url?: false;
          /**
           * Path to the Chrome/Chromium executable. Overrides
           * auto-detection and forces Bun to spawn a fresh Chrome
           * subprocess (skipping the existing-Chrome auto-connect).
           *
           * **Auto-connect**: when neither `path` nor `url` is set, Bun
           * checks Chrome's `DevToolsActivePort` file — if a Chrome with
           * remote debugging is already running, Bun connects to it over
           * WebSocket instead of spawning. Pass `path` (or `argv`) to
           * force spawn-mode.
           */
          path?: string;
          /**
           * Extra command-line arguments appended after the default flags.
           * Chrome's CommandLine does last-wins for duplicate switches, so
           * `["--headless=new"]` would override the default `--headless`.
           */
          argv?: string[];
          /**
           * Route the subprocess's stdout to Bun's. Chrome is mostly quiet
           * here. @default "ignore"
           */
          stdout?: "inherit" | "ignore";
          /**
           * Route the subprocess's stderr to Bun's. Chrome is chatty (GCM
           * registration, updater noise, font-config warnings) even with a
           * minimal flag set. Set to `"inherit"` when Chrome crashes silently
           * — the crash report lands here. @default "ignore"
           */
          stderr?: "inherit" | "ignore";
        }
      | {
          type: "webkit";
          /**
           * Route the host process's stdout to Bun's. The host runs no JS
           * — only panic/NSLog output. @default "ignore"
           */
          stdout?: "inherit" | "ignore";
          /**
           * Route the host process's stderr to Bun's. @default "ignore"
           */
          stderr?: "inherit" | "ignore";
        };

    /**
     * Console capture. Called for each `console.*` invocation in the page.
     *
     * - `globalThis.console`: forward directly to the parent's console.
     *   `console.log("hi")` in the page prints `hi` to stdout with Bun's
     *   formatter; `console.error` goes to stderr. Zero JS overhead per call
     *   — dispatches through `ConsoleClient` directly.
     * - `(type, ...args) => void`: custom callback. `type` is the method
     *   name (`"log"` | `"warn"` | `"error"` | `"info"` | `"debug"` | ...).
     *   Primitive args unwrap to their raw values; object args arrive as a
     *   structured descriptor — for Chrome, the CDP `RemoteObject` with
     *   `.type`/`.className`/`.description`/`.preview.properties`; for
     *   WebKit, the JSON round-trip of the object (lossy for functions/
     *   circular refs, which stringify to their `String(...)` coercion).
     */
    type ConsoleCapture = typeof console | ((type: string, ...args: unknown[]) => void);

    interface ConstructorOptions {
      /** Viewport width in pixels. Range: [1, 16384]. @default 800 */
      width?: number;
      /** Viewport height in pixels. Range: [1, 16384]. @default 600 */
      height?: number;
      /** Only `true` (headless) is implemented. @default true */
      headless?: boolean;
      /**
       * Browser backend. Defaults to `"webkit"` on macOS, throws on other
       * platforms unless `"chrome"` is specified.
       * @default "webkit"
       */
      backend?: Backend;
      /**
       * Initial URL to navigate to. The navigation starts before the
       * constructor returns; `await view.navigate(otherUrl)` or any other
       * operation waits for it to complete first.
       *
       * Starts the same navigation `view.navigate(url)` would, but its
       * promise stays internal: a failure never surfaces as a rejection.
       * Set {@link WebView.onNavigationFailed} to observe it.
       */
      url?: string;
      /** Capture page-side `console.*` calls. See {@link ConsoleCapture}. */
      console?: ConsoleCapture;
      /**
       * Storage backing for cookies, localStorage, IndexedDB, etc.
       *
       * - `"ephemeral"` (default): in-memory only, nothing written to disk.
       * - `{ directory }`: persistent storage rooted at the given path.
       *   Multiple views with the same directory share state.
       *
       * **Chrome backend**: `directory` is per-Chrome-process
       * (`--user-data-dir`), not per-view. The first view's directory
       * applies to all views spawned in the same Bun process.
       */
      dataStore?: "ephemeral" | { directory: string };
    }
  }

  /**
   * A headless browser view for automation. WKWebView on macOS (zero
   * dependencies), Chrome DevTools Protocol elsewhere (or with
   * `backend: "chrome"`).
   *
   * Each view runs its page in a separate renderer process. All input
   * methods dispatch **native** events — the resulting DOM events have
   * `isTrusted: true`.
   *
   * @example
   * ```ts
   * await using view = new Bun.WebView({ width: 800, height: 600 });
   * await view.navigate("https://example.com");
   * await view.click("button[type=submit]");  // waits for actionability
   * const title = await view.evaluate("document.title");
   * const png = await view.screenshot();
   * ```
   *
   * @example
   * ```ts
   * // Forward page console.log to parent stdout
   * const view = new Bun.WebView({
   *   backend: "chrome",
   *   console: globalThis.console,
   * });
   * ```
   *
   * @experimental
   */
  class WebView extends EventTarget {
    /**
     * @throws on non-macOS platforms when `backend` is `"webkit"` (the
     * default). Pass `backend: "chrome"` for cross-platform support.
     */
    constructor(options?: WebView.ConstructorOptions);

    /**
     * Force-kill all browser subprocesses (Chrome and the WKWebView host).
     * Pending promises on all views reject on the next event loop tick.
     *
     * Called automatically at process exit. Call manually to reclaim browser
     * resources early — subsequent `new Bun.WebView()` calls respawn them.
     * Idempotent: calling when no subprocesses are alive is a no-op.
     */
    static closeAll(): void;

    /** The last-navigated URL. Updated when a navigation completes. */
    readonly url: string;
    /** The page's `<title>`. Updated when a navigation completes. */
    readonly title: string;
    /** True while a navigation is in flight. */
    readonly loading: boolean;

    /**
     * Fired when a navigation completes successfully. The callback runs
     * before the corresponding `navigate()` promise resolves.
     */
    onNavigated: ((url: string, title: string) => void) | null;
    /**
     * Fired when a navigation fails. The callback runs before the
     * corresponding `navigate()` promise rejects.
     */
    onNavigationFailed: ((error: Error) => void) | null;

    /**
     * Navigate to a URL. Resolves when the main frame's load completes
     * (WKNavigationDelegate `didFinishNavigation`).
     *
     * @example
     * ```ts
     * await view.navigate("https://example.com");
     * await view.navigate("data:text/html,<h1>hello</h1>");
     * ```
     */
    navigate(url: string): Promise<void>;

    /**
     * Run a JavaScript expression in the page's main frame and return the
     * result as a native JS value.
     *
     * The expression is wrapped as `await (${script})` — if it evaluates
     * to a Promise, the promise is awaited. The resolved value is
     * serialized page-side via `JSON.stringify` and deserialized here, so
     * arrays and objects come back as real structures:
     *
     * ```ts
     * await view.evaluate("document.title");        // string
     * await view.evaluate("[1, 2, 3]");              // number[]
     * await view.evaluate("({ a: 1, b: true })");    // { a: number, b: boolean }
     * await view.evaluate("fetch('/api').then(r => r.json())");  // awaited
     * ```
     *
     * **`script` must be an expression.** For statement sequences, wrap in
     * an IIFE: `evaluate("(() => { let x = f(); return x + 1 })()")`.
     *
     * Values that `JSON.stringify` collapses to `undefined` (functions,
     * symbols, `undefined` itself) resolve to `undefined`. Circular
     * references reject.
     *
     * Only one `evaluate()` may be in flight at a time per view; a second
     * concurrent call throws `ERR_INVALID_STATE`.
     */
    evaluate<T = unknown>(script: string): Promise<T>;

    /**
     * Capture a screenshot of the current viewport.
     *
     * **`encoding` controls the return type:**
     * - `"blob"` (default) — `Blob` with the right MIME type. WebKit:
     *   zero-copy mmap-backed store. Composes with `Bun.write()`,
     *   `new Response()`, `blob.bytes()`.
     * - `"buffer"` — Node `Buffer`. WebKit: zero-copy (the same mmap'd
     *   pages wrapped as an `ArrayBuffer` that munmap's on GC).
     * - `"base64"` — base64-encoded `string`. Chrome: zero decode (CDP
     *   returns base64 natively). Direct Kitty `t=d` transmission.
     * - `"shmem"` — `{ name, size }`. The POSIX shm name is left linked;
     *   caller owns `shm_unlink`. Kitty `t=s` transmission: pass `name`
     *   as the payload, Kitty unlinks after reading. Not on Windows.
     *
     * @param options.format Image format. `"webp"` requires Chrome.
     *   @default `"png"`
     * @param options.quality Compression quality for JPEG/WebP, 0-100.
     *   Ignored for PNG. @default `80`
     * @param options.encoding Return-type encoding. @default `"blob"`
     *
     * @example Kitty graphics protocol, shared-memory transmission
     * ```ts
     * const { name, size } = await view.screenshot({ encoding: "shmem" });
     * process.stdout.write(
     *   `\x1b_Gf=100,t=s,a=T,S=${size};${btoa(name)}\x1b\\`
     * );
     * // Kitty shm_open's the name, reads ${size} PNG bytes, unlinks.
     * ```
     */
    screenshot(options?: { encoding?: "blob"; format?: "png" | "jpeg" | "webp"; quality?: number }): Promise<Blob>;
    screenshot(options: { encoding: "buffer"; format?: "png" | "jpeg" | "webp"; quality?: number }): Promise<Buffer>;
    screenshot(options: { encoding: "base64"; format?: "png" | "jpeg" | "webp"; quality?: number }): Promise<string>;
    screenshot(options: { encoding: "shmem"; format?: "png" | "jpeg" | "webp"; quality?: number }): Promise<{
      /** POSIX shm name (pass to `shm_open(2)` or Kitty `t=s`). */
      name: string;
      /** Encoded image size in bytes. */
      size: number;
    }>;

    /**
     * Send a raw Chrome DevTools Protocol command. **Chrome backend only.**
     *
     * The command is scoped to this view's session (targets the current
     * tab). Returns the decoded `result` object from the CDP response, or
     * rejects with the `error.message` if Chrome reports a protocol error.
     *
     * Call `await view.navigate(...)` at least once before using `cdp()` —
     * the first navigate sets up the CDP session.
     *
     * @param method Domain-qualified method name, e.g.
     *   `"Runtime.evaluate"`, `"DOM.querySelector"`,
     *   `"Emulation.setUserAgentOverride"`.
     * @param params Command parameters. Must be JSON-serializable.
     *
     * @example
     * ```ts
     * const view = new Bun.WebView({ backend: "chrome" });
     * await view.navigate("https://example.com");
     *
     * const { root } = await view.cdp("DOM.getDocument");
     * const { nodeId } = await view.cdp("DOM.querySelector", {
     *   nodeId: root.nodeId,
     *   selector: "input#search",
     * });
     * await view.cdp("DOM.focus", { nodeId });
     * ```
     *
     * @see https://chromedevtools.github.io/devtools-protocol/
     */
    cdp<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;

    /**
     * Subscribe to CDP events. **Chrome backend only.**
     *
     * Event types are CDP method names directly —
     * `"Network.responseReceived"`, `"Page.frameStartedLoading"`,
     * `"DOM.documentUpdated"`, etc. The listener receives a
     * `MessageEvent` with the CDP params as `event.data`.
     *
     * Enable the domain first with `cdp("Domain.enable")`, or Chrome
     * won't send those events. Events without a registered listener
     * are dropped before JSON parsing (no overhead for domains you
     * enabled but don't fully listen to).
     *
     * @example
     * ```ts
     * await view.navigate("about:blank");
     * await view.cdp("Network.enable");
     * view.addEventListener("Network.responseReceived", e => {
     *   console.log(e.data.response.status, e.data.response.url);
     * });
     * await view.navigate("https://example.com");
     * ```
     */
    addEventListener<T = unknown>(
      type: `${string}.${string}`,
      listener: (event: MessageEvent<T>) => void,
      options?: boolean | AddEventListenerOptions,
    ): void;
    addEventListener(
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ): void;

    /**
     * Click at the given viewport coordinates.
     *
     * Fires native `pointerdown`/`mousedown`/`pointerup`/`mouseup`/`click`
     * events with `isTrusted: true`. The promise resolves after WebContent
     * has processed the full event sequence (including all JS handlers) —
     * no polling, WebKit's own mouse-queue-drain barrier.
     */
    click(x: number, y: number, options?: WebView.ClickOptions): Promise<void>;
    /**
     * Wait for an element to become actionable, then click its center.
     *
     * Actionability is checked page-side at rAF rate: the element must be
     * attached, have non-zero size, be in the viewport, be stable (bounding
     * box unchanged for 2 consecutive frames), and be the topmost element
     * at its center point (not obscured). Once actionable, a native click
     * fires at the center coordinates.
     *
     * @example
     * ```ts
     * // Waits for the button to appear and stop animating, then clicks.
     * await view.click("#submit");
     * ```
     */
    click(selector: string, options?: WebView.ClickSelectorOptions): Promise<void>;

    /**
     * Insert text into the focused element.
     *
     * Uses WebKit's `InsertText` editing command (not keystroke simulation),
     * so no `keydown` events fire — this is the same path as paste. No IME,
     * no smart-quote substitution; the text lands exactly as given. Fires
     * `beforeinput`/`input` with `isTrusted: true`.
     */
    type(text: string): Promise<void>;

    /**
     * Press a key.
     *
     * Named keys (`"Enter"`, `"Backspace"`, `"ArrowLeft"`, etc.) map to
     * editing commands where available and resolve when WebContent has
     * processed them. `"Escape"` and keys with modifiers fall back to raw
     * keyDown/keyUp (no WebKit barrier exists for keyboard events — a
     * following `evaluate()` serializes).
     *
     * A single character (e.g. `"a"`) combined with `modifiers` sends a
     * chord like Cmd+A.
     */
    press(key: WebView.VirtualKey | (string & {}), options?: WebView.PressOptions): Promise<void>;

    /**
     * Scroll the viewport by the given pixel delta.
     *
     * Fires a native `wheel` event with `isTrusted: true` at the viewport
     * center. Positive `dy` scrolls down (content up), matching
     * `window.scrollBy` semantics.
     */
    scroll(dx: number, dy: number): Promise<void>;

    /**
     * Wait for an element to exist, then scroll it into view.
     *
     * Uses `Element.scrollIntoView({ block, behavior: 'instant' })` —
     * scrolls every scrollable ancestor in the chain, not just the
     * document. `scrollY` is updated synchronously before the promise
     * resolves. No `wheel` event fires (this is a programmatic scroll).
     *
     * @example
     * ```ts
     * await view.scrollTo("#footer");               // center (default)
     * await view.scrollTo("#hero", { block: "start" });
     * await view.scrollTo(".item", { block: "nearest" }); // minimal scroll
     * ```
     */
    scrollTo(selector: string, options?: WebView.ScrollToOptions): Promise<void>;

    /**
     * Resize the viewport.
     */
    resize(width: number, height: number): Promise<void>;

    /** Navigate back in session history. */
    goBack(): Promise<void>;
    /** Navigate forward in session history. */
    goForward(): Promise<void>;
    /** Reload the current page. */
    reload(): Promise<void>;

    /**
     * Close the view and release its WebContent process. After close,
     * all methods throw. Idempotent.
     *
     * Pending operations reject with `Error("WebView closed")`. The
     * rejections are marked as handled: a promise you hold still rejects
     * catchably, but a pending operation nothing holds never triggers
     * `unhandledRejection`.
     */
    close(): void;

    /** Alias for {@link close}. Enables `using view = new Bun.WebView(...)`. */
    [Symbol.dispose](): void;
    /** Alias for {@link close}. Enables `await using view = new Bun.WebView(...)`. */
    [Symbol.asyncDispose](): void;
  }

  /**
   * The contents of an archive entry, with its permissions.
   *
   * @example
   * ```ts
   * new Bun.Archive({
   *   "bin/run.sh": { data: "#!/bin/sh\necho hi\n", mode: 0o755 },
   * });
   * ```
   */
  interface ArchiveEntryInit {
    /**
     * The contents of the file. Empty for a directory, whose path ends with `/`.
     */
    data: BlobPart;
    /**
     * Unix permissions, such as `0o755`. The `mode` of `fs.stat()` works too: Bun ignores all but its lowest nine bits.
     *
     * Defaults to the permissions on disk for a {@link Bun.file}, to `0o755` for a directory in a zip archive,
     * and to `0o644` otherwise.
     */
    mode?: number;
  }

  /**
   * Input data for creating an archive. Can be:
   * - An object mapping paths to file contents (string, Blob, {@link Bun.file}, TypedArray, ArrayBuffer, or {@link ArchiveEntryInit})
   * - A Blob or {@link Bun.file} containing existing archive data
   * - A TypedArray or ArrayBuffer containing existing archive data
   */
  type ArchiveInput = Record<string, BlobPart | ArchiveEntryInit> | Blob | ArrayBufferView | ArrayBufferLike;

  /**
   * Compression format for a tar archive.
   * Only `"gzip"` is supported.
   */
  type ArchiveCompression = "gzip";

  /**
   * Options for creating an Archive instance. For a zip archive, see {@link ZipArchiveOptions}.
   *
   * By default, archives are not compressed. Use `{ compress: "gzip" }` to enable compression.
   *
   * @example
   * ```ts
   * // No compression (default)
   * new Bun.Archive(data);
   *
   * // Enable gzip with default level (6)
   * new Bun.Archive(data, { compress: "gzip" });
   *
   * // Specify compression level
   * new Bun.Archive(data, { compress: "gzip", level: 9 });
   * ```
   */
  interface ArchiveOptions {
    /**
     * The format of the archive to create from an object. Defaults to `"tar"`,
     * unless the path of {@link Archive.write} ends with `.zip`.
     *
     * Bun detects the format of existing archive data. If you set this option anyway, every method
     * rejects when the data is not in that format. Bun does not convert between formats.
     */
    format?: "tar";
    /**
     * Compression algorithm to apply to the archive as a whole.
     * If not specified, no compression is applied.
     */
    compress?: ArchiveCompression;
    /**
     * Compression level (1-12). For a tarball, it only applies when `compress` is set.
     * - 1: Fastest compression, lowest ratio
     * - 6: Default balance of speed and ratio
     * - 12: Best compression ratio, slowest
     *
     * @default 6
     */
    level?: number;
  }

  /**
   * Options for a zip archive.
   *
   * @example
   * ```ts
   * // Each file is deflated
   * new Bun.Archive(data, { format: "zip" });
   *
   * // No compression
   * new Bun.Archive(data, { format: "zip", compress: "store" });
   * ```
   */
  interface ZipArchiveOptions {
    /**
     * The format of the archive to create from an object.
     *
     * Bun detects the format of existing archive data. If you set this option anyway, every method
     * rejects when the data is not in that format. Bun does not convert between formats.
     */
    format: "zip";
    /**
     * Compression algorithm to apply to each file. `"store"` means no compression.
     * A file of up to 1 MiB that would not get smaller is always stored.
     *
     * Every zip tool reads `"deflate"` and `"store"`. Many do not read `"zstd"`.
     *
     * The constructor throws if you set this option for existing archive data.
     *
     * @default "deflate"
     */
    compress?: "deflate" | "store" | "zstd";
    /**
     * Compression level. The lowest is fastest, and the highest gives the best ratio.
     * - `"deflate"`: 1-12, and 6 by default
     * - `"zstd"`: 1-22, and 3 by default
     * - `"store"`: no effect
     */
    level?: number;
  }

  /**
   * Options for reading an existing zip archive with {@link Archive.files} and {@link Archive.extract}.
   *
   * Both methods reject with `"ERR_INVALID_ARG_VALUE"` if you set `password` or `encoding` and the data
   * is a tarball.
   *
   * @example
   * ```ts
   * const archive = new Bun.Archive(Bun.file("report.zip"), {
   *   password: process.env.ZIP_PASSWORD,
   *   encoding: "shift_jis",
   * });
   * ```
   */
  interface ZipArchiveReadOptions {
    /**
     * Bun detects the format. If you set this option anyway, every method rejects when the data is not a zip archive.
     */
    format?: "zip" | undefined;
    /**
     * The password of encrypted entries. Bun decrypts ZipCrypto and the AES encryption of WinZip (AE-1 and AE-2,
     * with keys of 128, 192 and 256 bits). Entries that are not encrypted are read as usual.
     *
     * A string is encoded as UTF-8. For a password in another encoding, pass its bytes.
     *
     * The `code` of the error is `"ERR_ZIP_MISSING_PASSWORD"` without this option, and `"ERR_ZIP_INVALID_PASSWORD"`
     * for the wrong password. ZipCrypto lets up to 1 in 128 wrong passwords pass its check. The `code` is
     * `"ERR_ZIP_ENTRY_CORRUPT"` then.
     *
     * This option does not encrypt anything: `bytes()`, `blob()` and `Bun.write()` give the archive as it is.
     */
    password?: StringOrBuffer | ArrayBufferView | undefined;
    /**
     * The encoding of paths that the archive does not mark as UTF-8 and does not also have in Unicode.
     * Windows writes them in the code page of the system, such as `"shift_jis"`, `"gbk"`, `"cp866"` or `"cp850"`.
     *
     * The `code` of the error is `"ERR_ENCODING_INVALID_ENCODED_DATA"` if a path is not valid in this encoding.
     *
     * By default, Bun takes each name in a path for UTF-8 if it is valid UTF-8, and for CP437 otherwise.
     */
    encoding?: ZipArchiveEncoding | undefined;
  }

  /**
   * A label of `TextDecoder` other than those of UTF-16 and ISO-2022-JP, or a code page that Windows uses for zip archives.
   */
  type ZipArchiveEncoding =
    | Exclude<
        Encoding,
        | "csiso2022jp"
        | "iso-2022-jp"
        | "unicodefffe"
        | "utf-16be"
        | "csunicode"
        | "iso-10646-ucs-2"
        | "ucs-2"
        | "unicode"
        | "unicodefeff"
        | "utf-16"
        | "utf-16le"
      >
    | `${"cp" | "ibm"}${437 | 720 | 737 | 775 | 850 | 852 | 855 | 857 | 862}`
    | `cp${874 | 932 | 936 | 949 | 950}`;

  /**
   * Options for extracting archive contents.
   */
  interface ArchiveExtractOptions {
    /**
     * Glob pattern(s) to filter which entries are extracted.
     * Uses the same syntax as {@link Bun.Glob}, including support for wildcards (`*`, `**`),
     * character classes (`[abc]`), alternation (`{a,b}`), and negation (`!pattern`).
     *
     * Patterns are matched against archive entry paths normalized to use forward slashes (`/`),
     * regardless of the host operating system. Always write patterns using `/` as the separator.
     *
     * - Positive patterns: Only entries matching at least one pattern are extracted.
     * - Negative patterns (prefixed with `!`): Entries matching these patterns are excluded.
     *   Negative patterns are applied after positive patterns.
     *
     * If not specified, all entries are extracted.
     *
     * @example
     * ```ts
     * // Extract only TypeScript files
     * await archive.extract("./out", { glob: "**" + "/*.ts" });
     *
     * // Extract files from multiple directories
     * await archive.extract("./out", { glob: ["src/**", "lib/**"] });
     *
     * // Exclude node_modules using negative pattern
     * await archive.extract("./out", { glob: ["**", "!node_modules/**"] });
     *
     * // Extract source files but exclude tests
     * await archive.extract("./out", { glob: ["src/**", "!**" + "/*.test.ts"] });
     * ```
     */
    glob?: string | readonly string[];

    /**
     * Whether files, directories and symlinks get the modification times in the archive.
     * With `false`, they get the current time. A time that cannot be set is not an error.
     *
     * @default true
     */
    mtime?: boolean;
  }

  /**
   * Create and extract tar, tar.gz and zip archives.
   *
   * `Bun.Archive` builds an archive from in-memory data or files on disk, or wraps an existing
   * archive so you can extract it to disk or memory.
   *
   * @example
   * **Create an archive from an object:**
   * ```ts
   * const archive = new Bun.Archive({
   *   "hello.txt": "Hello, World!",
   *   "data.json": JSON.stringify({ foo: "bar" }),
   *   "binary.bin": new Uint8Array([1, 2, 3, 4]),
   * });
   * ```
   *
   * @example
   * **Create a gzipped archive:**
   * ```ts
   * const archive = new Bun.Archive({
   *   "hello.txt": "Hello, World!",
   * }, { compress: "gzip" });
   *
   * // Or with a specific compression level (1-12)
   * const archive = new Bun.Archive(data, { compress: "gzip", level: 9 });
   * ```
   *
   * @example
   * **Create a zip archive from files on disk:**
   * ```ts
   * const archive = new Bun.Archive({
   *   "photo.jpg": Bun.file("./photos/1.jpg"),
   *   "notes.txt": "Hello, World!",
   * }, { format: "zip" });
   * await Bun.write("bundle.zip", archive);
   * ```
   *
   * @example
   * **Extract an archive to disk:**
   * ```ts
   * const archive = new Bun.Archive(tarballBytes);
   * const entryCount = await archive.extract("./output");
   * console.log(`Extracted ${entryCount} entries`);
   * ```
   *
   * @example
   * **Get archive contents as a Map of File objects:**
   * ```ts
   * const archive = new Bun.Archive(tarballBytes);
   * const entries = await archive.files();
   * for (const [path, file] of entries) {
   *   console.log(path, await file.text());
   * }
   * ```
   *
   * @example
   * **Write a gzipped archive directly to disk:**
   * ```ts
   * await Bun.Archive.write("bundle.tar.gz", {
   *   "src/index.ts": sourceCode,
   *   "package.json": packageJson,
   * }, { compress: "gzip" });
   * ```
   */
  export class Archive {
    /**
     * Wrap an existing zip archive, with what it takes to read it.
     *
     * @param data - The zip archive
     * @param options - The password and the encoding of paths
     *
     * @example
     * ```ts
     * const archive = new Bun.Archive(Bun.file("secret.zip"), { password: process.env.ZIP_PASSWORD });
     * await archive.extract("./output");
     * ```
     */
    constructor(data: Blob | ArrayBufferView | ArrayBufferLike, options: ZipArchiveReadOptions | undefined);
    /**
     * Create an `Archive` instance from input data.
     *
     * By default, the archive is an uncompressed tarball. Use `{ compress: "gzip" }` to compress it,
     * or `{ format: "zip" }` for a zip archive.
     *
     * @param data - The input data for the archive:
     *   - **Object**: Creates a new archive with the object's keys as file paths and values as file contents.
     *     Strings and buffers are copied right away. A {@link Bun.file} is read each time a method is called.
     *   - **Blob/TypedArray/ArrayBuffer**: Wraps existing archive data (tar, tar.gz or zip). `files()` and `extract()`
     *     reject when the entries they select from a zip archive, or the inner layers of a tarball that was gzipped
     *     more than once, decompress to more than 1,032 times its size. Up to 64 MiB are always read.
     * @param options - Archive options, including format and compression settings
     *
     * @example
     * **From an object (creates uncompressed tarball):**
     * ```ts
     * const archive = new Bun.Archive({
     *   "hello.txt": "Hello, World!",
     *   "nested/file.txt": "Nested content",
     * });
     * ```
     *
     * @example
     * **With gzip compression:**
     * ```ts
     * const archive = new Bun.Archive(data, { compress: "gzip" });
     * ```
     *
     * @example
     * **With explicit gzip compression level:**
     * ```ts
     * const archive = new Bun.Archive(data, { compress: "gzip", level: 12 });
     * ```
     *
     * @example
     * **From existing archive data:**
     * ```ts
     * const response = await fetch("https://example.com/package.tar.gz");
     * const archive = new Bun.Archive(await response.blob());
     * ```
     *
     * @example
     * **From a zip file, which is not loaded into memory:**
     * ```ts
     * const archive = new Bun.Archive(Bun.file("large.zip"));
     * ```
     */
    constructor(data: ArchiveInput, options?: ArchiveOptions | ZipArchiveOptions);

    /**
     * Create an archive and write it to disk in one operation.
     *
     * If `data` is an object of files and `path` ends with `.zip`, in upper or lower case, `format` defaults to `"zip"`,
     * unless `compress` is `"gzip"`. An `Archive` and existing archive data keep their format.
     *
     * A new zip archive, or a new tarball with {@link Bun.file} entries, streams to a temporary file next to `path`
     * without being held in memory. Bun does not touch `path` until the archive is complete.
     *
     * @param path - The file path to write the archive to
     * @param data - The input data for the archive (same as `new Archive()`)
     * @param options - Optional archive options. `compress` overrides the compression of an `Archive` passed as `data`
     *
     * @returns A promise that resolves when the write is complete
     *
     * @example
     * **Write uncompressed tarball:**
     * ```ts
     * await Bun.Archive.write("output.tar", {
     *   "file1.txt": "content1",
     *   "file2.txt": "content2",
     * });
     * ```
     *
     * @example
     * **Write gzipped tarball:**
     * ```ts
     * await Bun.Archive.write("output.tar.gz", files, { compress: "gzip" });
     * ```
     *
     * @example
     * **Write zip archive:**
     * ```ts
     * await Bun.Archive.write("output.zip", files);
     * await Bun.Archive.write("output.jar", files, { format: "zip" });
     * ```
     */
    static write(
      path: string,
      data: ArchiveInput | Archive,
      options?: ArchiveOptions | Partial<ZipArchiveOptions>,
    ): Promise<void>;

    /**
     * Extract the archive contents to a directory on disk.
     *
     * Creates the target directory and any necessary parent directories if they don't exist.
     * Existing files are replaced. Permissions and modification times are those in the archive.
     *
     * The promise rejects when a file or directory cannot be created or written. The error has the `code` of the
     * system call, and its `path` is the path of the entry relative to the target directory.
     *
     * On Linux and macOS, nothing is written through a symlink in the target directory that is absolute or leads out of it.
     * The `code` of the error is `"EXDEV"`.
     *
     * The files of a zip archive are extracted on several threads, and each is checked against its CRC-32.
     * The `code` of an error about the zip archive itself is `"ERR_ZIP_INVALID_ARCHIVE"`, `"ERR_ZIP_UNSUPPORTED_FEATURE"`,
     * `"ERR_ZIP_ENTRY_CORRUPT"`, `"ERR_ZIP_ARCHIVE_TOO_LARGE"`, `"ERR_ZIP_MISSING_PASSWORD"` or
     * `"ERR_ZIP_INVALID_PASSWORD"`.
     *
     * @param path - The directory path to extract to
     * @param options - Optional extraction options
     * @param options.glob - Glob pattern(s) to filter entries (positive patterns include, negative patterns starting with `!` exclude)
     * @param options.mtime - Whether to restore modification times (default `true`)
     * @returns A promise that resolves with the number of entries extracted (files, directories, and symlinks)
     *
     * @example
     * **Extract all entries:**
     * ```ts
     * const archive = new Bun.Archive(tarballBytes);
     * const count = await archive.extract("./extracted");
     * console.log(`Extracted ${count} entries`);
     * ```
     *
     * @example
     * **Extract only TypeScript files:**
     * ```ts
     * const count = await archive.extract("./src", { glob: "**" + "/*.ts" });
     * ```
     *
     * @example
     * **Extract everything except tests:**
     * ```ts
     * const count = await archive.extract("./dist", { glob: ["**", "!**" + "/*.test.*"] });
     * ```
     *
     * @example
     * **Extract source files but exclude tests:**
     * ```ts
     * const count = await archive.extract("./output", {
     *   glob: ["src/**", "lib/**", "!**" + "/*.test.ts", "!**" + "/__tests__/**"]
     * });
     * ```
     */
    extract(path: string, options?: ArchiveExtractOptions): Promise<number>;

    /**
     * Get the archive contents as a `Blob`.
     *
     * Uses the compression settings specified when the Archive was created.
     *
     * @returns A promise that resolves with the archive data as a Blob
     *
     * @example
     * **Get tarball as Blob:**
     * ```ts
     * const archive = new Bun.Archive(data);
     * const blob = await archive.blob();
     * ```
     *
     * @example
     * **Get gzipped tarball as Blob:**
     * ```ts
     * const archive = new Bun.Archive(data, { compress: "gzip" });
     * const gzippedBlob = await archive.blob();
     * ```
     */
    blob(): Promise<Blob>;

    /**
     * Get the archive contents as a `Uint8Array`.
     *
     * Uses the compression settings specified when the Archive was created.
     *
     * @returns A promise that resolves with the archive data as a Uint8Array
     *
     * @example
     * **Get tarball bytes:**
     * ```ts
     * const archive = new Bun.Archive(data);
     * const bytes = await archive.bytes();
     * ```
     *
     * @example
     * **Get gzipped tarball bytes:**
     * ```ts
     * const archive = new Bun.Archive(data, { compress: "gzip" });
     * const gzippedBytes = await archive.bytes();
     * ```
     */
    bytes(): Promise<Uint8Array<ArrayBuffer>>;

    /**
     * Get the archive contents as a `Map` of `File` objects.
     *
     * Each file in the archive is returned as a `File` object with:
     * - `name`: The file path within the archive
     * - `lastModified`: The file's modification time from the archive
     * - Standard Blob methods (`text()`, `arrayBuffer()`, `stream()`, etc.)
     *
     * Only regular files are included; directories and symlinks are not returned.
     * File contents are loaded into memory, so for large archives consider using `extract()` instead.
     * The promise rejects once the holes read from the archive's sparse files add up to more than 1,024 times
     * the size of the archive. Up to 64 MiB are always read, and never more than 1 GiB.
     *
     * @param glob - Optional glob pattern(s) to filter files. Supports the same syntax as {@link Bun.Glob},
     *   including negation patterns (prefixed with `!`). Patterns are matched against paths normalized
     *   to use forward slashes (`/`).
     * @returns A promise that resolves with a Map where keys are file paths (always using forward slashes `/` as separators) and values are File objects
     *
     * @example
     * **Get all files:**
     * ```ts
     * const entries = await archive.files();
     * for (const [path, file] of entries) {
     *   console.log(`${path}: ${file.size} bytes`);
     * }
     * ```
     *
     * @example
     * **Filter by glob pattern:**
     * ```ts
     * const tsFiles = await archive.files("**" + "/*.ts");
     * const srcFiles = await archive.files(["src/**", "lib/**"]);
     * ```
     *
     * @example
     * **Exclude files with negative patterns:**
     * ```ts
     * // Get all source files except tests
     * const srcFiles = await archive.files(["src/**", "!**" + "/*.test.ts"]);
     * ```
     *
     * @example
     * **Read file contents:**
     * ```ts
     * const entries = await archive.files();
     * const readme = entries.get("README.md");
     * if (readme) {
     *   console.log(await readme.text());
     * }
     * ```
     */
    files(glob?: string | readonly string[]): Promise<Map<string, File>>;
  }

  /**
   * Generate a UUIDv7, a sequential ID based on the current timestamp with a random component.
   *
   * When the same timestamp is used multiple times, a monotonically increasing
   * counter is appended to allow sorting. The final 8 bytes are
   * cryptographically random. When the timestamp changes, the counter resets to
   * a pseudo-random integer.
   *
   * @param encoding Output encoding for the UUID
   * @param timestamp Unix timestamp in milliseconds, defaults to `Date.now()`
   *
   * @example
   * ```js
   * import { randomUUIDv7 } from "bun";
   * const array = [
   *   randomUUIDv7(),
   *   randomUUIDv7(),
   *   randomUUIDv7(),
   * ];
   * // [
   * //   "0192ce07-8c4f-7d66-afec-2482b5c9b03c",
   * //   "0192ce07-8c4f-7d67-805f-0f71581b5622",
   * //   "0192ce07-8c4f-7d68-8170-6816e4451a58"
   * // ]
   * ```
   */
  function randomUUIDv7(
    /**
     * @default "hex"
     */
    encoding?: "hex" | "base64" | "base64url",
    /**
     * @default Date.now()
     */
    timestamp?: number | Date,
  ): string;

  /**
   * Generate a UUIDv7 as a `Buffer`.
   *
   * @param encoding Pass `"buffer"` to get the UUID as bytes instead of a string
   * @param timestamp Unix timestamp in milliseconds, defaults to `Date.now()`
   */
  function randomUUIDv7(
    encoding: "buffer",
    /**
     * @default Date.now()
     */
    timestamp?: number | Date,
  ): Buffer;

  /**
   * Generate a UUIDv5, a name-based UUID derived from the SHA-1 hash of a namespace UUID and a name.
   *
   * @param name The name to hash
   * @param namespace A namespace UUID, or one of the predefined namespaces `"dns"`, `"url"`, `"oid"`, or `"x500"`
   * @param encoding Output encoding for the UUID
   *
   * @example
   * ```js
   * import { randomUUIDv5 } from "bun";
   * const uuid = randomUUIDv5("www.example.com", "dns");
   * console.log(uuid); // "2ed6657d-e927-568b-95e1-2665a8aea6a2"
   * ```
   *
   * ```js
   * import { randomUUIDv5 } from "bun";
   * const uuid = randomUUIDv5("www.example.com", "url");
   * console.log(uuid); // "b63cdfa4-3df9-568e-97ae-006c5b8fd652"
   * ```
   */
  function randomUUIDv5(
    name: string | BufferSource,
    namespace: string | BufferSource | "dns" | "url" | "oid" | "x500",
    /**
     * @default "hex"
     */
    encoding?: "hex" | "base64" | "base64url",
  ): string;

  /**
   * Generate a UUIDv5 as a `Buffer`.
   *
   * @param name The name to hash
   * @param namespace A namespace UUID, or one of the predefined namespaces `"dns"`, `"url"`, `"oid"`, or `"x500"`
   * @param encoding Pass `"buffer"` to get the UUID as bytes instead of a string
   *
   * @example
   * ```js
   * import { randomUUIDv5 } from "bun";
   * const uuid = randomUUIDv5("www.example.com", "url", "buffer");
   * console.log(uuid); // <Buffer b6 3c df a4 3d f9 56 8e 97 ae 00 6c 5b 8f d6 52>
   * ```
   */
  function randomUUIDv5(
    name: string | BufferSource,
    namespace: string | BufferSource | "dns" | "url" | "oid" | "x500",
    encoding: "buffer",
  ): Buffer;

  /**
   * The structure of Bun's lockfile, `bun.lock`
   */
  type BunLockFile = {
    /**
     * The version of the `bun.lock` format.
     *
     * - `0`: the first version of the text lockfile.
     * - `1`: the entry of a workspace package in `packages` no longer lists its dependencies.
     * - `2`: the same content as `1`, with stricter checks of integrity hashes and git tags when Bun
     *   reads the lockfile.
     * - `3`: `overrides` has a nested or version-scoped rule. Bun writes `3` only for such a lockfile.
     *
     * Bun v1.4.0 and later can read versions `2` and `3`.
     *
     * @see https://bun.com/docs/pm/lockfile
     */
    lockfileVersion: 0 | 1 | 2 | 3;
    workspaces: {
      [workspace: string]: BunLockFileWorkspacePackage;
    };
    /**
     * A string value is the version to use for that package.
     *
     * An object value holds the rules for one selector (`name` or `name@range`). The `"."` key
     * overrides the selected package itself. Each other key (`name` or `name@range`) overrides that
     * dependency of the selected package.
     *
     * @see https://bun.com/docs/install/overrides
     */
    overrides?: Record<string, string | Record<string, string>>;
    /** @see https://bun.com/docs/install/patch */
    patchedDependencies?: Record<string, string>;
    /** @see https://bun.com/docs/install/lifecycle#trusteddependencies */
    trustedDependencies?: string[];
    /** @see https://bun.com/docs/install/catalogs */
    catalog?: Record<string, string>;
    /** @see https://bun.com/docs/install/catalogs */
    catalogs?: Record<string, Record<string, string>>;
    /**
     * What `packageExtensions` in the root `package.json` changed in each package. A key is
     * `name@version`.
     *
     * - `dependencies`: the names of the added `dependencies` and `optionalDependencies`.
     * - `peerDependencies`: the names of the added `peerDependencies`.
     * - `optionalPeers`: the names of the peer dependencies that the package declares itself and
     *   that the extension made optional.
     *
     * @see https://bun.com/docs/pm/package-extensions
     */
    packageExtensions?: Record<
      string,
      {
        dependencies?: string[];
        peerDependencies?: string[];
        optionalPeers?: string[];
      }
    >;

    /**
     * `0` / `undefined` for projects created before v1.3.2, `1` for projects created after.
     *
     * ---
     * This only affects the default [install linker strategy](https://bun.com/docs/pm/cli/install#isolated-installs):
     * - With `0`, the linker is hoisted.
     * - With `1`, the linker is isolated for workspaces and hoisted for single-package projects.
     */
    configVersion?: 0 | 1;

    /**
     * ```
     * INFO = { prod/dev/optional/peer dependencies, os, cpu, libc, bin, binDir }
     *
     * // first index is resolution for each type of package
     * npm         -> [ "name@version", registry (TODO: remove if default), INFO, integrity]
     * symlink     -> [ "name@link:path", INFO ]
     * folder      -> [ "name@file:path", INFO ]
     * workspace   -> [ "name@workspace:path" ] // workspace is only path
     * tarball     -> [ "name@tarball", INFO, integrity (when Bun has one) ]
     * root        -> [ "name@root:", { bin, binDir } ]
     * git         -> [ "name@git+repo", INFO, .bun-tag string, integrity (when Bun has one) ]
     * github      -> [ "name@github:user/repo", INFO, .bun-tag string, integrity (when Bun has one) ]
     * ```
     */
    packages: {
      [pkg: string]: BunLockFilePackageArray;
    };
  };

  type BunLockFileBasePackageInfo = {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    optionalPeers?: string[];
    /** Names in `optionalDependencies` that did not resolve, listed when another package in the lockfile has the name */
    unresolved?: string[];
    bin?: string | Record<string, string>;
    binDir?: string;
  };

  type BunLockFileWorkspacePackage = BunLockFileBasePackageInfo & {
    name?: string;
    version?: string;
  };

  type BunLockFilePackageInfo = BunLockFileBasePackageInfo & {
    os?: string | string[];
    cpu?: string | string[];
    /** Present when the package supports only one libc */
    libc?: "glibc" | "musl";
    hasInstallScript?: true;
    bundled?: true;
  };

  /** @see {@link BunLockFile.packages} */
  type BunLockFilePackageArray =
    /** npm */
    | [pkg: string, registry: string, info: BunLockFilePackageInfo, integrity: string]
    /** symlink, folder, tarball */
    | [pkg: string, info: BunLockFilePackageInfo]
    /** tarball with an integrity hash */
    | [pkg: string, info: BunLockFilePackageInfo, integrity: string]
    /** workspace */
    | [pkg: string]
    /** git, github */
    | [pkg: string, info: BunLockFilePackageInfo, bunTag: string]
    /** git, github with an integrity hash */
    | [pkg: string, info: BunLockFilePackageInfo, bunTag: string, integrity: string]
    /** root */
    | [pkg: string, info: Pick<BunLockFileBasePackageInfo, "bin" | "binDir">];

  interface CookieInit {
    name?: string;
    value?: string;
    /** `null` means no `Domain` attribute, the same as `undefined`. */
    domain?: string | null;
    /** Defaults to '/'. To allow the browser to set the path, use an empty string. */
    path?: string;
    expires?: number | Date | string;
    secure?: boolean;
    /** Defaults to `lax`. */
    sameSite?: CookieSameSite;
    httpOnly?: boolean;
    partitioned?: boolean;
    maxAge?: number;
  }

  interface CookieStoreDeleteOptions {
    name: string;
    domain?: string | null;
    path?: string;
  }

  interface CookieStoreGetOptions {
    name?: string;
    url?: string;
  }

  type CookieSameSite = "strict" | "lax" | "none";

  /**
   * A single HTTP cookie: its name, value, and attributes.
   *
   * @example
   * ```js
   * const cookie = new Bun.Cookie("name", "value");
   * console.log(cookie.toString()); // "name=value; Path=/; SameSite=Lax"
   * ```
   */
  class Cookie {
    /**
     * Creates a cookie from a name, value, and optional attributes
     * @param name - The name of the cookie
     * @param value - The value of the cookie
     * @param options - Optional cookie attributes
     */
    constructor(name: string, value: string, options?: CookieInit);

    /**
     * Creates a cookie by parsing a serialized cookie string
     * @param cookieString - A serialized cookie string, like `"name=value; Path=/"`
     */
    constructor(cookieString: string);

    /**
     * Creates a cookie from an attributes object
     *
     * The object needs a `name`. The constructor throws a `TypeError` if the object has no
     * `name` property or an empty `name`. An object with no `value` property makes a cookie
     * with an empty value.
     * @param cookieObject - The cookie's name, value, and attributes
     */
    constructor(cookieObject: CookieInit);

    /**
     * The name of the cookie
     */
    readonly name: string;

    /**
     * The value of the cookie.
     *
     * A value that you assign is text, and {@link Cookie.serialize}
     * percent-encodes it.
     */
    value: string;

    /**
     * The cookie's `Domain` attribute, or `null` if not set.
     *
     * Assign `null` or `undefined` to remove the attribute.
     */
    get domain(): string | null;
    set domain(value: string | null | undefined);

    /**
     * The cookie's `Path` attribute. Defaults to `/`.
     */
    path: string;

    /**
     * The cookie's expiration date, or `undefined` if not set
     */
    expires?: Date;

    /**
     * Whether the cookie has the `Secure` attribute
     */
    secure: boolean;

    /**
     * The cookie's `SameSite` attribute. Defaults to `lax`.
     */
    sameSite: CookieSameSite;

    /**
     * Whether the cookie has the `Partitioned` attribute
     */
    partitioned: boolean;

    /**
     * The cookie's maximum age in seconds, or `undefined` if not set
     */
    maxAge?: number;

    /**
     * Whether the cookie has the `HttpOnly` attribute
     */
    httpOnly: boolean;

    /**
     * Returns `true` if the cookie has expired
     */
    isExpired(): boolean;

    /**
     * Serializes the cookie to a string.
     *
     * The value is percent-encoded the way `encodeURIComponent` does, with
     * one exception. A cookie that was made from a cookie string
     * ({@link Cookie.parse} or `new Bun.Cookie(cookieString)`), and whose
     * `value` was not assigned since, keeps the value text of that string.
     * This applies when the text is a `cookie-value` of RFC 6265 section 4.1.1. A `cookie-value` is printable
     * ASCII other than space, `"`, `,`, `;` and `\`, optionally inside one
     * pair of double quotes.
     *
     * @example
     * ```ts
     * const cookie = Bun.Cookie.from("session", "abc123", {
     *   domain: "example.com",
     *   path: "/",
     *   secure: true,
     *   httpOnly: true
     * }).serialize(); // "session=abc123; Domain=example.com; Path=/; Secure; HttpOnly; SameSite=Lax"
     * ```
     */
    serialize(): string;

    /**
     * Serializes the cookie to a string. Alias of {@link Cookie.serialize}.
     */
    toString(): string;

    /**
     * Returns the cookie's name, value, and attributes as a plain object.
     * The object has no `domain` key when the cookie has no `Domain` attribute.
     */
    toJSON(): CookieInit & { domain?: string };

    /**
     * Parses a serialized cookie string into a `Cookie`.
     *
     * {@link Cookie.serialize} writes the value of a parsed cookie back as it
     * is in the string (see there for the rule). A cookie string is read as it
     * is. A value that is passed as a value is text and is percent-encoded:
     * `new Bun.Cookie(name, value)`, {@link Cookie.from}, a {@link CookieInit}
     * object, `CookieMap.set(name, value)` and an assignment to `value`.
     *
     * To send a parsed cookie again, use
     * `headers.append("Set-Cookie", cookie.toString())` or
     * `cookies.set(cookie)`. A `CookieMap` keeps one cookie for each name.
     *
     * A parsed cookie always has a `path` (`/` by default) and a `sameSite`
     * (`lax` by default), and attributes that Bun does not know are dropped.
     *
     * @example
     * ```ts
     * const cookie = Bun.Cookie.parse("session=s%3Aabc; Path=/");
     * cookie.toString(); // "session=s%3Aabc; Path=/; SameSite=Lax"
     * ```
     * @param cookieString - A serialized cookie string, like `"name=value; Path=/"`
     */
    static parse(cookieString: string): Cookie;

    /**
     * Creates a cookie from a name, value, and optional attributes
     */
    static from(name: string, value: string, options?: CookieInit): Cookie;
  }

  /**
   * A Map-like collection of cookies.
   *
   * Iterable, so it works with `for...of` loops.
   */
  class CookieMap implements Iterable<[string, string]> {
    /**
     * Creates a new CookieMap instance.
     *
     * @param init - Optional initial data for the cookie map:
     *   - string: A cookie header string (e.g., "name=value; foo=bar")
     *   - string[][]: An array of name/value pairs (e.g., [["name", "value"], ["foo", "bar"]])
     *   - Record<string, string>: An object with cookie names as keys (e.g., { name: "value", foo: "bar" })
     */
    constructor(init?: string[][] | Record<string, string> | string);

    /**
     * Gets the value of a cookie with the specified name.
     *
     * @param name - The name of the cookie to retrieve
     * @returns The cookie value as a string, or null if the cookie doesn't exist
     */
    get(name: string): string | null;

    /**
     * Returns the `Set-Cookie` header values that apply the changes made to this map.
     *
     * @returns An array of `Set-Cookie` header values
     */
    toSetCookieHeaders(): string[];

    /**
     * Checks if a cookie with the given name exists.
     *
     * @param name - The name of the cookie to check
     * @returns true if the cookie exists, false otherwise
     */
    has(name: string): boolean;

    /**
     * Adds or updates a cookie in the map.
     *
     * @param name - The name of the cookie
     * @param value - The value of the cookie
     * @param options - Optional cookie attributes
     */
    set(name: string, value: string, options?: CookieInit): void;

    /**
     * Adds or updates a cookie in the map using a cookie options object.
     *
     * The object needs a `name`. This method throws a `TypeError` if the object has no
     * `name` property or an empty `name`.
     *
     * An object with no `value` property, or with an empty `value`, adds a `Set-Cookie`
     * header with an empty value. The map then treats that name as absent: `get()` returns
     * `null` and `has()` returns `false`.
     *
     * @param options - The cookie's name, value, and attributes
     */
    set(options: CookieInit): void;

    /**
     * Removes a cookie from the map.
     *
     * @param name - The name of the cookie to delete
     */
    delete(name: string): void;

    /**
     * Removes a cookie from the map.
     *
     * @param options - The options for the cookie to delete
     */
    delete(options: CookieStoreDeleteOptions): void;

    /**
     * Removes a cookie from the map.
     *
     * @param name - The name of the cookie to delete
     * @param options - The options for the cookie to delete
     */
    delete(name: string, options: Omit<CookieStoreDeleteOptions, "name">): void;

    /**
     * Converts the cookie map to a serializable format.
     *
     * @returns An object mapping cookie names to values
     */
    toJSON(): Record<string, string>;

    /**
     * The number of cookies in the map.
     */
    readonly size: number;

    /**
     * Returns an iterator of [name, value] pairs for every cookie in the map.
     *
     * @returns An iterator for the entries in the map
     */
    entries(): IterableIterator<[string, string]>;

    /**
     * Returns an iterator of all cookie names in the map.
     *
     * @returns An iterator for the cookie names
     */
    keys(): IterableIterator<string>;

    /**
     * Returns an iterator of all cookie values in the map.
     *
     * @returns An iterator for the cookie values
     */
    values(): IterableIterator<string>;

    /**
     * Executes a provided function once for each cookie in the map.
     *
     * @param callback - Function to execute for each entry
     */
    forEach(callback: (value: string, key: string, map: CookieMap) => void): void;

    /**
     * Returns the default iterator for the CookieMap.
     * Used by for...of loops to iterate over all entries.
     *
     * @returns An iterator for the entries in the map
     */
    [Symbol.iterator](): IterableIterator<[string, string]>;
  }
}
