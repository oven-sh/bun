declare module "bun" {
  export interface RedisOptions {
    /**
     * Connection timeout in milliseconds
     * @default 10000
     */
    connectionTimeout?: number;

    /**
     * Idle timeout in milliseconds. Bun counts it from the last data the
     * server sent. Sending does not reset it. When it fires, Bun closes the
     * connection and runs `onclose`. Bun does not reconnect on its own, even
     * with `autoReconnect: true`. Call `connect()` to reconnect.
     * @default 0 (no timeout)
     */
    idleTimeout?: number;

    /**
     * Whether to automatically reconnect
     * @default true
     */
    autoReconnect?: boolean;

    /**
     * Maximum number of reconnection attempts before the client gives up and
     * runs `onclose`.
     * @default 20
     */
    maxRetries?: number;

    /**
     * Whether to queue commands when disconnected
     * @default true
     */
    enableOfflineQueue?: boolean;

    /**
     * TLS options. `serverName` sets the SNI and the name the certificate is
     * verified against, which default to the URL host.
     */
    tls?:
      | boolean
      | (Bun.TLSOptions & {
          /**
           * Replaces the built-in check of the host name, as in `node:tls`. Bun
           * calls it once for each connection, after the certificate chain
           * verified and before it sends the user name or the password. Bun
           * does not call it with `rejectUnauthorized: false`. The certificate
           * has no `issuerCertificate`, and `this` is `undefined`.
           *
           * @param hostname `serverName`, or else the URL host. `"localhost"`
           * for a unix socket.
           * @returns `undefined` to accept the certificate. A returned or thrown
           * `Error`, or any other truthy value such as a promise, fails the
           * connection.
           */
          checkServerIdentity?: NonNullable<import("node:tls").ConnectionOptions["checkServerIdentity"]> | undefined;
        });

    /**
     * Whether to enable auto-pipelining
     * @default true
     */
    enableAutoPipelining?: boolean;
  }

  export namespace RedisClient {
    type KeyLike = string | ArrayBufferView | Blob;

    /** The last argument of a command whose reply can have stored data. */
    interface ReplyOptions<AsBuffer extends boolean | undefined = boolean | undefined> {
      /**
       * Get the bulk and verbatim strings of the reply, at any depth, as Buffers instead of UTF-8 text. Redis sends
       * stored values and stream IDs as bulk strings. Status replies such as `"OK"`, integers, doubles, `null` and the
       * cursor of a scan method do not change. The keys of an object are strings. If one is not UTF-8 text, the
       * command rejects with `ERR_ENCODING_INVALID_ENCODED_DATA`, and `error.reply` has `[key, value]` pairs. In a
       * transaction, that error is the result in the reply to `EXEC`.
       *
       * @example
       * ```ts
       * await redis.hset("images", "logo", new Uint8Array([0xff, 0xd8]));
       * await redis.hget("images", "logo", { buffer: true }); // <Buffer ff d8>
       * ```
       */
      buffer: AsBuffer;
    }

    /** A bulk string of a reply, as {@link ReplyOptions} asks for it. */
    type Data<AsBuffer extends boolean | undefined> = AsBuffer extends true ? Buffer<ArrayBuffer> : string;

    type StringPubSubListener = (message: string, channel: string) => void;

    /**
     * A listener of {@link RedisClient.psubscribe `.psubscribe()`}. `pattern` is
     * the pattern that `channel` matched.
     */
    type StringPatternPubSubListener = (message: string, channel: string, pattern: string) => void;

    // Buffer subscriptions are not yet implemented
    // type BufferPubSubListener = (message: Uint8Array<ArrayBuffer>, channel: string) => void;
  }

  // A method repeats its last signature after those with options: `ReturnType`, `Parameters` and `call` read the last one.
  export class RedisClient {
    /**
     * Creates a new Redis client
     *
     * @param url URL to connect to, defaults to `process.env.REDIS_URL`,
     * `process.env.VALKEY_URL`, or `"valkey://localhost:6379"`
     * @param options Additional options
     *
     * @example
     * ```ts
     * const redis = new RedisClient();
     * await redis.set("hello", "world");
     * console.log(await redis.get("hello"));
     * ```
     */
    constructor(url?: string | URL, options?: RedisOptions);

    /**
     * Whether the client is connected to the Redis server
     */
    readonly connected: boolean;

    /**
     * Amount of data buffered in bytes
     */
    readonly bufferedAmount: number;

    /**
     * Callback fired when the client connects to the Redis server
     */
    onconnect: ((this: RedisClient) => void) | null;

    /**
     * Callback fired when the client disconnects from the Redis server
     *
     * @param error The error that caused the disconnection. A pending
     * `connect()` and the queued commands reject with the same object.
     */
    onclose: ((this: RedisClient, error: Error) => void) | null;

    /**
     * Connect to the Redis server, and to the database of this client's last
     * successful `SELECT` or else of the URL
     *
     * @returns A promise that resolves when connected and on the database, or
     * rejects with the reason the connection failed
     */
    connect(): Promise<void>;

    /**
     * Disconnect from the Redis server
     */
    close(): void;

    /**
     * Send a raw command to the Redis server
     * @param command The command to send
     * @param args The arguments to the command. Bun sends each element as one argument and does not change the array.
     * - A string is sent as UTF-8.
     * - A number is sent as the string that `String(value)` returns.
     * - A typed array, a `DataView`, an `ArrayBuffer` or a `SharedArrayBuffer` is sent as its bytes.
     * - A `Blob` whose bytes are in memory is sent as its bytes. `Bun.file()` and an `S3File` throw: pass
     *   `await file.bytes()`.
     * @param options `buffer: true` on a command in a transaction holds for its result in the reply to `EXEC`, and on
     * `EXEC` for the other results. It makes cursors Buffers too. Subscription commands ignore it.
     * @returns A promise that resolves with the command result
     *
     * The reply is converted as follows. See the type conversion section in
     * docs/runtime/redis.mdx.
     * - A simple, bulk or verbatim string becomes a string. See {@link RedisClient.ReplyOptions} for bytes.
     * - An integer becomes a number.
     * - A double becomes a number.
     * - A big number becomes a bigint. When its payload is not an integer literal it becomes a string.
     * - A boolean becomes a boolean.
     * - A null, a null bulk string and a null array become null.
     * - An array becomes an array.
     * - A set becomes an array.
     * - A map becomes a plain object with a null prototype.
     * - An error reply (`-` or `!`) rejects the promise with code ERR_REDIS_SERVER_ERROR.
     */
    send(
      command: string,
      args: readonly (string | number | NodeJS.TypedArray | DataView<ArrayBufferLike> | ArrayBufferLike | Blob)[],
      options?: RedisClient.ReplyOptions,
    ): Promise<any>;

    /**
     * Get the value of a key
     * @param key The key to get
     * @returns Promise that resolves with the key's value as a string, or null if the key doesn't exist
     */
    get(key: RedisClient.KeyLike): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    get<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    get(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Get the value of a key as a Uint8Array
     *
     * @deprecated Use {@link get} with `{ buffer: true }` instead. Before Bun 1.5, `get()` ignores that option.
     *
     * @param key The key to get
     * @returns Promise that resolves with the key's value as a Uint8Array, or null if the key doesn't exist
     */
    getBuffer(key: RedisClient.KeyLike): Promise<Uint8Array<ArrayBuffer> | null>;

    /**
     * Set key to hold the string value
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @returns Promise that resolves with "OK" on success
     */
    set(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<"OK">;

    /**
     * Set key to hold the string value with expiration
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param ex Set the specified expire time, in seconds
     * @returns Promise that resolves with "OK" on success
     */
    set(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number, ex: "EX", seconds: number): Promise<"OK">;

    /**
     * Set key to hold the string value with expiration
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param px Set the specified expire time, in milliseconds
     * @returns Promise that resolves with "OK" on success
     */
    set(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number, px: "PX", milliseconds: number): Promise<"OK">;

    /**
     * Set key to hold the string value with expiration at a specific Unix
     * timestamp
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param exat Set the specified Unix time at which the key will expire, in
     * seconds
     * @returns Promise that resolves with "OK" on success
     */
    set(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      exat: "EXAT",
      timestampSeconds: number,
    ): Promise<"OK">;

    /**
     * Set key to hold the string value with expiration at a specific Unix timestamp
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param pxat Set the specified Unix time at which the key will expire, in milliseconds
     * @returns Promise that resolves with "OK" on success
     */
    set(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      pxat: "PXAT",
      timestampMilliseconds: number,
    ): Promise<"OK">;

    /**
     * Set key to hold the string value only if key does not exist
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param nx Only set the key if it does not already exist
     * @returns Promise that resolves with "OK" on success, or null if the key
     * already exists
     */
    set(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number, nx: "NX"): Promise<"OK" | null>;

    /**
     * Set key to hold the string value only if key already exists
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param xx Only set the key if it already exists
     * @returns Promise that resolves with "OK" on success, or null if the key
     * does not exist
     */
    set(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number, xx: "XX"): Promise<"OK" | null>;

    /**
     * Set key to hold the string value and return the old value
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param get Return the old string stored at key, or null if key did not
     * exist
     * @returns Promise that resolves with the old value, or null if key did not
     * exist
     */
    set(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number, get: "GET"): Promise<string | null>;

    /**
     * Set key to hold the string value and retain the time to live
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param keepttl Retain the time to live associated with the key
     * @returns Promise that resolves with "OK" on success
     */
    set(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number, keepttl: "KEEPTTL"): Promise<"OK">;

    /**
     * Set key to hold the string value with several options
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param option The first option (EX, PX, EXAT, PXAT, NX, XX, KEEPTTL, GET)
     * @param options The options that follow, and their values
     * @returns Promise that resolves with "OK" on success, null if NX/XX condition not met, or the old value if GET is specified
     *
     * @example
     * ```ts
     * await redis.set("lock", "token", "NX", "PX", 30_000);
     * ```
     */
    set(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      option: string,
      ...options: (string | number)[]
    ): Promise<"OK" | string | null>;

    /**
     * Set key to hold the string value with various options
     * @param key The key to set
     * @param value The value to set. A number is sent as the string that `String(value)` returns.
     * @param options Array of options (EX, PX, EXAT, PXAT, NX, XX, KEEPTTL, GET)
     * @returns Promise that resolves with "OK" on success, null if NX/XX condition not met, or the old value if GET is specified
     */
    set(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      ...options: string[]
    ): Promise<"OK" | string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    set<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      get: "GET",
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    set<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<"OK" | RedisClient.Data<B> | null>;
    set(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      ...options: string[]
    ): Promise<"OK" | string | null>;

    /**
     * Delete one or more keys
     * @param keys The keys to delete
     * @returns Promise that resolves with the number of keys removed
     */
    del(...keys: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Increment the integer value of a key by one
     * @param key The key to increment
     * @returns Promise that resolves with the new value
     */
    incr(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Increment the integer value of a key by the given amount
     * @param key The key to increment
     * @param increment The amount to increment by
     * @returns Promise that resolves with the new value after incrementing
     */
    incrby(key: RedisClient.KeyLike, increment: number): Promise<number>;

    /**
     * Increment the float value of a key by the given amount
     * @param key The key to increment
     * @param increment The amount to increment by (can be a float)
     * @returns Promise that resolves with the new value as a string after incrementing
     */
    incrbyfloat(key: RedisClient.KeyLike, increment: number | string): Promise<string>;

    /**
     * Increment the number at a key, with optional bounds and expiration. Requires Redis 8.8 or Valkey 9.2.
     * @param key The key to increment
     * @param options Options of INCREX (BYINT, BYFLOAT, SATURATE, LBOUND, UBOUND, EX, PX, EXAT, PXAT, PERSIST, ENX;
     * on Valkey also NX and XX)
     * @returns Promise that resolves with the new value and the increment that was applied
     *
     * @example
     * ```ts
     * await redis.increx("hits", "EX", 60, "ENX"); // [1, 1]
     * await redis.increx("hits", "BYINT", 5); // [6, 5]
     * ```
     */
    increx(key: RedisClient.KeyLike, ...options: (string | number)[]): Promise<[value: number, increment: number]>;

    /**
     * Decrement the integer value of a key by one
     * @param key The key to decrement
     * @returns Promise that resolves with the new value
     */
    decr(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Decrement the integer value of a key by the given amount
     * @param key The key to decrement
     * @param decrement The amount to decrement by
     * @returns Promise that resolves with the new value after decrementing
     */
    decrby(key: RedisClient.KeyLike, decrement: number): Promise<number>;

    /**
     * Determine if a key exists
     * @param key The key to check
     * @returns Promise that resolves with true if the key exists, false
     * otherwise
     */
    exists(key: RedisClient.KeyLike): Promise<boolean>;

    /**
     * Set a key's time to live in seconds
     * @param key The key to set the expiration for
     * @param seconds The number of seconds until expiration
     * @returns Promise that resolves with 1 if the timeout was set, 0 if not
     */
    expire(key: RedisClient.KeyLike, seconds: number): Promise<number>;

    /**
     * Set the expiration for a key as a Unix timestamp (in seconds)
     * @param key The key to set expiration on
     * @param timestamp Unix timestamp in seconds when the key should expire
     * @returns Promise that resolves with 1 if timeout was set, 0 if key does not exist
     */
    expireat(key: RedisClient.KeyLike, timestamp: number): Promise<number>;

    /**
     * Set a key's time to live in milliseconds
     * @param key The key to set the expiration for
     * @param milliseconds The number of milliseconds until expiration
     * @returns Promise that resolves with 1 if the timeout was set, 0 if the key does not exist
     */
    pexpire(key: RedisClient.KeyLike, milliseconds: number): Promise<number>;

    /**
     * Get the time to live for a key in seconds
     * @param key The key to get the TTL for
     * @returns Promise that resolves with the TTL, -1 if no expiry, or -2 if
     * key doesn't exist
     */
    ttl(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Set the value of a hash field or multiple fields
     * @param key The hash key
     * @param fields Object/Record with field-value pairs
     * @returns Promise that resolves with the number of fields that were added
     */
    hset(key: RedisClient.KeyLike, fields: Record<string | number, RedisClient.KeyLike | number>): Promise<number>;

    /**
     * Set the value of a hash field or multiple fields (variadic)
     * @param key The hash key
     * @param field The field name
     * @param value The value to set
     * @param rest Additional field-value pairs
     * @returns Promise that resolves with the number of fields that were added
     */
    hset(
      key: RedisClient.KeyLike,
      field: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      ...rest: (RedisClient.KeyLike | number)[]
    ): Promise<number>;

    /**
     * Set the value of a hash field, only if the field does not exist
     * @param key The hash key
     * @param field The field to set
     * @param value The value to set
     * @returns Promise that resolves with true if field was set, false if field already exists
     */
    hsetnx(key: RedisClient.KeyLike, field: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<boolean>;

    /**
     * Get and delete one or more hash fields (Redis 8.0.0+)
     * Syntax: HGETDEL key FIELDS numfields field [field ...]
     * @param key The hash key
     * @param fieldsKeyword Must be the literal string "FIELDS"
     * @param numfields Number of fields to follow
     * @param fields The field names to get and delete
     * @returns Promise that resolves with array of field values (null for non-existent fields)
     * @example redis.hgetdel("mykey", "FIELDS", 2, "field1", "field2")
     */
    hgetdel(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<Array<string | null>>;
    /** With {@link RedisClient.ReplyOptions}. */
    hgetdel<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...args: [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions<B>]
    ): Promise<Array<RedisClient.Data<B> | null>>;
    hgetdel(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<Array<string | null>>;

    /**
     * Get hash field values with expiration options (Redis 8.0.0+)
     * Syntax: HGETEX key [EX seconds | PX milliseconds | EXAT unix-time-seconds | PXAT unix-time-milliseconds | PERSIST] FIELDS numfields field [field ...]
     * @example redis.hgetex("mykey", "FIELDS", 1, "field1")
     * @example redis.hgetex("mykey", "EX", 10, "FIELDS", 1, "field1")
     * @example redis.hgetex("mykey", "PX", 5000, "FIELDS", 2, "field1", "field2")
     * @example redis.hgetex("mykey", "PERSIST", "FIELDS", 1, "field1")
     */
    //prettier-ignore
    hgetex(key: RedisClient.KeyLike, fieldsKeyword: "FIELDS", numfields: number, ...fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;
    //prettier-ignore
    hgetex(key: RedisClient.KeyLike, ex: "EX", seconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;
    //prettier-ignore
    hgetex(key: RedisClient.KeyLike, px: "PX", milliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;
    //prettier-ignore
    hgetex(key: RedisClient.KeyLike, exat: "EXAT", unixTimeSeconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;
    //prettier-ignore
    hgetex(key: RedisClient.KeyLike, pxat: "PXAT", unixTimeMilliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;
    //prettier-ignore
    hgetex(key: RedisClient.KeyLike, persist: "PERSIST", fieldsKeyword: "FIELDS", numfields: number, ...fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;
    /** With {@link RedisClient.ReplyOptions}. */
    hgetex<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<Array<RedisClient.Data<B> | null>>;
    hgetex(
      key: RedisClient.KeyLike,
      persist: "PERSIST",
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<Array<string | null>>;

    /**
     * Set hash fields with expiration options (Redis 8.0.0+)
     * Syntax: HSETEX key [FNX | FXX] [EX seconds | PX milliseconds | EXAT unix-time-seconds | PXAT unix-time-milliseconds | KEEPTTL] FIELDS numfields field value [field value ...]
     * @example redis.hsetex("mykey", "FIELDS", 1, "field1", "value1")
     * @example redis.hsetex("mykey", "EX", 10, "FIELDS", 1, "field1", "value1")
     * @example redis.hsetex("mykey", "FNX", "EX", 10, "FIELDS", 1, "field1", "value1")
     */
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fnx: "FNX", fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fxx: "FXX", fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, ex: "EX", seconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, px: "PX", milliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, exat: "EXAT", unixTimeSeconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, pxat: "PXAT", unixTimeMilliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, keepttl: "KEEPTTL", fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fnx: "FNX", ex: "EX", seconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fnx: "FNX", px: "PX", milliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fnx: "FNX", exat: "EXAT", unixTimeSeconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fnx: "FNX", pxat: "PXAT", unixTimeMilliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fnx: "FNX", keepttl: "KEEPTTL", fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fxx: "FXX", ex: "EX", seconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fxx: "FXX", px: "PX", milliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fxx: "FXX", exat: "EXAT", unixTimeSeconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fxx: "FXX", pxat: "PXAT", unixTimeMilliseconds: number, fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;
    //prettier-ignore
    hsetex(key: RedisClient.KeyLike, fxx: "FXX", keepttl: "KEEPTTL", fieldsKeyword: "FIELDS", numfields: number, ...fieldValues: (RedisClient.KeyLike | number)[]): Promise<number>;

    /**
     * Set expiration for hash fields (Redis 7.4+)
     * Syntax: HEXPIRE key seconds [NX | XX | GT | LT] FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), 0 (condition not met), 1 (expiration set), 2 (field deleted)
     * @example redis.hexpire("mykey", 10, "FIELDS", 1, "field1")
     * @example redis.hexpire("mykey", 10, "NX", "FIELDS", 2, "field1", "field2")
     */
    hexpire(
      key: RedisClient.KeyLike,
      seconds: number,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;
    hexpire(
      key: RedisClient.KeyLike,
      seconds: number,
      condition: "NX" | "XX" | "GT" | "LT",
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Set expiration for hash fields using Unix timestamp in seconds (Redis 7.4+)
     * Syntax: HEXPIREAT key unix-time-seconds [NX | XX | GT | LT] FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), 0 (condition not met), 1 (expiration set), 2 (field deleted)
     * @example redis.hexpireat("mykey", 1735689600, "FIELDS", 1, "field1")
     */
    hexpireat(
      key: RedisClient.KeyLike,
      unixTimeSeconds: number,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;
    hexpireat(
      key: RedisClient.KeyLike,
      unixTimeSeconds: number,
      condition: "NX" | "XX" | "GT" | "LT",
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Get expiration time of hash fields as Unix timestamp in seconds (Redis 7.4+)
     * Syntax: HEXPIRETIME key FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), -1 (no expiration), Unix timestamp in seconds
     * @example redis.hexpiretime("mykey", "FIELDS", 2, "field1", "field2")
     */
    hexpiretime(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Remove expiration from hash fields (Redis 7.4+)
     * Syntax: HPERSIST key FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), -1 (no expiration), 1 (expiration removed)
     * @example redis.hpersist("mykey", "FIELDS", 1, "field1")
     */
    hpersist(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Set expiration for hash fields in milliseconds (Redis 7.4+)
     * Syntax: HPEXPIRE key milliseconds [NX | XX | GT | LT] FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), 0 (condition not met), 1 (expiration set), 2 (field deleted)
     * @example redis.hpexpire("mykey", 10000, "FIELDS", 1, "field1")
     */
    hpexpire(
      key: RedisClient.KeyLike,
      milliseconds: number,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;
    hpexpire(
      key: RedisClient.KeyLike,
      milliseconds: number,
      condition: "NX" | "XX" | "GT" | "LT",
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Set expiration for hash fields using Unix timestamp in milliseconds (Redis 7.4+)
     * Syntax: HPEXPIREAT key unix-time-milliseconds [NX | XX | GT | LT] FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), 0 (condition not met), 1 (expiration set), 2 (field deleted)
     * @example redis.hpexpireat("mykey", 1735689600000, "FIELDS", 1, "field1")
     */
    hpexpireat(
      key: RedisClient.KeyLike,
      unixTimeMilliseconds: number,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;
    hpexpireat(
      key: RedisClient.KeyLike,
      unixTimeMilliseconds: number,
      condition: "NX" | "XX" | "GT" | "LT",
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Get expiration time of hash fields as Unix timestamp in milliseconds (Redis 7.4+)
     * Syntax: HPEXPIRETIME key FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), -1 (no expiration), Unix timestamp in milliseconds
     * @example redis.hpexpiretime("mykey", "FIELDS", 2, "field1", "field2")
     */
    hpexpiretime(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Get TTL of hash fields in milliseconds (Redis 7.4+)
     * Syntax: HPTTL key FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), -1 (no expiration), TTL in milliseconds
     * @example redis.hpttl("mykey", "FIELDS", 2, "field1", "field2")
     */
    hpttl(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Get TTL of hash fields in seconds (Redis 7.4+)
     * Syntax: HTTL key FIELDS numfields field [field ...]
     * @returns Array where each element is: -2 (field doesn't exist), -1 (no expiration), TTL in seconds
     * @example redis.httl("mykey", "FIELDS", 2, "field1", "field2")
     */
    httl(
      key: RedisClient.KeyLike,
      fieldsKeyword: "FIELDS",
      numfields: number,
      ...fields: RedisClient.KeyLike[]
    ): Promise<number[]>;

    /**
     * Set multiple hash fields to multiple values
     *
     * @deprecated Use {@link hset} instead. Since Redis 4.0.0, `HSET` supports multiple field-value pairs.
     *
     * @param key The hash key
     * @param fields Object/Record with field-value pairs
     * @returns Promise that resolves with "OK"
     */
    hmset(key: RedisClient.KeyLike, fields: Record<string | number, RedisClient.KeyLike | number>): Promise<"OK">;

    /**
     * Set multiple hash fields to multiple values (variadic)
     *
     * @deprecated Use {@link hset} instead. Since Redis 4.0.0, `HSET` supports multiple field-value pairs.
     *
     * @param key The hash key
     * @param field The field name
     * @param value The value to set
     * @param rest Additional field-value pairs
     * @returns Promise that resolves with "OK"
     */
    hmset(
      key: RedisClient.KeyLike,
      field: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      ...rest: (RedisClient.KeyLike | number)[]
    ): Promise<"OK">;

    /**
     * Set multiple hash fields to multiple values (array syntax, backward compat)
     *
     * @deprecated Use {@link hset} instead. Since Redis 4.0.0, `HSET` supports multiple field-value pairs.
     *
     * @param key The hash key
     * @param fieldValues An array of alternating field names and values
     * @returns Promise that resolves with "OK"
     */
    hmset(key: RedisClient.KeyLike, fieldValues: (RedisClient.KeyLike | number)[]): Promise<"OK">;

    /**
     * Get the value of a hash field
     * @param key The hash key
     * @param field The field to get
     * @returns Promise that resolves with the field value or null if the field doesn't exist
     */
    hget(key: RedisClient.KeyLike, field: RedisClient.KeyLike): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    hget<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      field: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    hget(key: RedisClient.KeyLike, field: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Get the values of all the given hash fields
     * @param key The hash key
     * @param fields The fields to get
     * @returns Promise that resolves with an array of values
     */
    hmget(key: RedisClient.KeyLike, ...fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;

    /**
     * Get the values of all the given hash fields
     * @param key The hash key
     * @param fields The fields to get
     * @returns Promise that resolves with an array of values
     */
    hmget(key: RedisClient.KeyLike, fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;
    /** With {@link RedisClient.ReplyOptions}. */
    hmget<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      fields: RedisClient.KeyLike[],
      options: RedisClient.ReplyOptions<B>,
    ): Promise<Array<RedisClient.Data<B> | null>>;
    /** With {@link RedisClient.ReplyOptions}. */
    hmget<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      ...args: [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions<B>]
    ): Promise<Array<RedisClient.Data<B> | null>>;
    hmget(key: RedisClient.KeyLike, fields: RedisClient.KeyLike[]): Promise<Array<string | null>>;

    /**
     * Delete one or more hash fields
     * @param key The hash key
     * @param field The field to delete
     * @param rest Additional fields to delete
     * @returns Promise that resolves with the number of fields that were removed
     */
    hdel(key: RedisClient.KeyLike, field: RedisClient.KeyLike, ...rest: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Determine if a hash field exists
     * @param key The hash key
     * @param field The field to check
     * @returns Promise that resolves with true if the field exists, false otherwise
     */
    hexists(key: RedisClient.KeyLike, field: RedisClient.KeyLike): Promise<boolean>;

    /**
     * Get a random field from a hash
     * @param key The hash key
     * @returns Promise that resolves with a random field name, or null if the hash doesn't exist
     */
    hrandfield(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Get count random fields from a hash
     * @param key The hash key
     * @param count The number of fields to return (positive for unique fields, negative for potentially duplicate fields)
     * @returns Promise that resolves with an array of random field names
     */
    hrandfield(key: RedisClient.KeyLike, count: number): Promise<string[]>;

    /**
     * Get count random fields with their values from a hash
     * @param key The hash key
     * @param count The number of fields to return
     * @param withValues Literal "WITHVALUES" to include values
     * @returns Promise that resolves with an array of [field, value] pairs
     */
    hrandfield(key: RedisClient.KeyLike, count: number, withValues: "WITHVALUES"): Promise<[string, string][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    hrandfield<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    hrandfield<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    hrandfield<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      withValues: "WITHVALUES",
      options: RedisClient.ReplyOptions<B>,
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>][]>;
    hrandfield(key: RedisClient.KeyLike, count: number, withValues: "WITHVALUES"): Promise<[string, string][]>;

    /**
     * Incrementally iterate hash fields and values
     * @param key The hash key
     * @param cursor The cursor value (0 to start iteration)
     * @returns Promise that resolves with [next_cursor, [field1, value1, field2, value2, ...]]
     */
    hscan(key: RedisClient.KeyLike, cursor: number | string): Promise<[string, string[]]>;

    /**
     * Incrementally iterate hash fields and values with pattern matching
     * @param key The hash key
     * @param cursor The cursor value (0 to start iteration)
     * @param match Literal "MATCH"
     * @param pattern Pattern to match field names against
     * @returns Promise that resolves with [next_cursor, [field1, value1, field2, value2, ...]]
     */
    hscan(
      key: RedisClient.KeyLike,
      cursor: number | string,
      match: "MATCH",
      pattern: string,
    ): Promise<[string, string[]]>;

    /**
     * Incrementally iterate hash fields and values with count limit
     * @param key The hash key
     * @param cursor The cursor value (0 to start iteration)
     * @param count Literal "COUNT"
     * @param limit Maximum number of fields to return per call
     * @returns Promise that resolves with [next_cursor, [field1, value1, field2, value2, ...]]
     */
    hscan(
      key: RedisClient.KeyLike,
      cursor: number | string,
      count: "COUNT",
      limit: number,
    ): Promise<[string, string[]]>;

    /**
     * Incrementally iterate hash fields and values with pattern and count
     * @param key The hash key
     * @param cursor The cursor value (0 to start iteration)
     * @param match Literal "MATCH"
     * @param pattern Pattern to match field names against
     * @param count Literal "COUNT"
     * @param limit Maximum number of fields to return per call
     * @returns Promise that resolves with [next_cursor, [field1, value1, field2, value2, ...]]
     */
    hscan(
      key: RedisClient.KeyLike,
      cursor: number | string,
      match: "MATCH",
      pattern: string,
      count: "COUNT",
      limit: number,
    ): Promise<[string, string[]]>;
    /** With {@link RedisClient.ReplyOptions}. */
    hscan<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      cursor: string | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[string, RedisClient.Data<B>[]]>;
    hscan(
      key: RedisClient.KeyLike,
      cursor: number | string,
      match: "MATCH",
      pattern: string,
      count: "COUNT",
      limit: number,
    ): Promise<[string, string[]]>;

    /**
     * Check if a value is a member of a set
     * @param key The set key
     * @param member The member to check
     * @returns Promise that resolves with true if the member exists, false
     * otherwise
     */
    sismember(key: RedisClient.KeyLike, member: RedisClient.KeyLike | number): Promise<boolean>;

    /**
     * Add one or more members to a set
     * @param key The set key
     * @param members The members to add
     * @returns Promise that resolves with the number of members added
     */
    sadd(key: RedisClient.KeyLike, ...members: (RedisClient.KeyLike | number)[]): Promise<number>;

    /**
     * Remove one or more members from a set
     * @param key The set key
     * @param members The members to remove
     * @returns Promise that resolves with the number of members removed
     */
    srem(key: RedisClient.KeyLike, ...members: (RedisClient.KeyLike | number)[]): Promise<number>;

    /**
     * Move a member from one set to another
     * @param source The source set key
     * @param destination The destination set key
     * @param member The member to move
     * @returns Promise that resolves with true if the element was moved, false if it wasn't a member of source
     */
    smove(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      member: RedisClient.KeyLike | number,
    ): Promise<boolean>;

    /**
     * Get all the members in a set
     * @param key The set key
     * @returns Promise that resolves with an array of all members
     */
    smembers(key: RedisClient.KeyLike): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    smembers<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[]>;
    smembers(key: RedisClient.KeyLike): Promise<string[]>;

    /**
     * Get a random member from a set
     * @param key The set key
     * @returns Promise that resolves with a random member, or null if the set
     * is empty
     */
    srandmember(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Get count random members from a set
     * @param key The set key
     * @returns Promise that resolves with an array of up to count random members, or null if the set
     * doesn't exist
     */
    srandmember(key: RedisClient.KeyLike, count: number): Promise<string[] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    srandmember<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    srandmember<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[] | null>;
    srandmember(key: RedisClient.KeyLike, count: number): Promise<string[] | null>;

    /**
     * Remove and return a random member from a set
     * @param key The set key
     * @returns Promise that resolves with the removed member, or null if the
     * set is empty
     */
    spop(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Remove and return count members from the set
     * @param key The set key
     * @returns Promise that resolves with the removed members, or null if the
     * set is empty
     */
    spop(key: RedisClient.KeyLike, count: number): Promise<string[] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    spop<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    spop<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[] | null>;
    spop(key: RedisClient.KeyLike, count: number): Promise<string[] | null>;

    /**
     * Post a message to a shard channel
     * @param channel The shard channel name
     * @param message The message to publish
     * @returns Promise that resolves with the number of clients that received the message
     */
    spublish(channel: RedisClient.KeyLike, message: RedisClient.KeyLike | ArrayBufferLike | number): Promise<number>;

    /**
     * Store the difference of multiple sets in a key
     * @param destination The destination key to store the result
     * @param key The first set key
     * @param keys Additional set keys to subtract from the first set
     * @returns Promise that resolves with the number of elements in the resulting set
     */
    sdiffstore(
      destination: RedisClient.KeyLike,
      key: RedisClient.KeyLike,
      ...keys: RedisClient.KeyLike[]
    ): Promise<number>;

    /**
     * Check if multiple members are members of a set
     * @param key The set key
     * @param member The first member to check
     * @param members Additional members to check
     * @returns Promise that resolves with an array of 1s and 0s indicating membership
     */
    smismember(
      key: RedisClient.KeyLike,
      member: RedisClient.KeyLike | number,
      ...members: (RedisClient.KeyLike | number)[]
    ): Promise<number[]>;

    /**
     * Incrementally iterate over a set
     * @param key The set key
     * @param cursor The cursor value
     * @param args Additional SSCAN options (MATCH pattern, COUNT hint)
     * @returns Promise that resolves with a tuple [cursor, members[]]
     */
    sscan(key: RedisClient.KeyLike, cursor: number | string, ...args: (string | number)[]): Promise<[string, string[]]>;
    /** With {@link RedisClient.ReplyOptions}. */
    sscan<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      cursor: string | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[string, RedisClient.Data<B>[]]>;
    sscan(key: RedisClient.KeyLike, cursor: number | string, ...args: (string | number)[]): Promise<[string, string[]]>;

    /**
     * Increment the integer value of a hash field by the given number
     * @param key The hash key
     * @param field The field to increment
     * @param increment The amount to increment by
     * @returns Promise that resolves with the new value
     */
    hincrby(key: RedisClient.KeyLike, field: RedisClient.KeyLike, increment: string | number): Promise<number>;

    /**
     * Increment the float value of a hash field by the given amount
     * @param key The hash key
     * @param field The field to increment
     * @param increment The amount to increment by
     * @returns Promise that resolves with the new value as a string
     */
    hincrbyfloat(key: RedisClient.KeyLike, field: RedisClient.KeyLike, increment: string | number): Promise<string>;

    /**
     * Get all the fields and values in a hash
     * @param key The hash key
     * @returns Promise that resolves with an object containing all fields and values, or empty object if key does not exist
     */
    hgetall(key: RedisClient.KeyLike): Promise<Record<string, string>>;
    /** With {@link RedisClient.ReplyOptions}. */
    hgetall<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<Record<string, RedisClient.Data<B>>>;
    hgetall(key: RedisClient.KeyLike): Promise<Record<string, string>>;

    /**
     * Get all field names in a hash
     * @param key The hash key
     * @returns Promise that resolves with an array of field names
     */
    hkeys(key: RedisClient.KeyLike): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    hkeys<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[]>;
    hkeys(key: RedisClient.KeyLike): Promise<string[]>;

    /**
     * Get the number of fields in a hash
     * @param key The hash key
     * @returns Promise that resolves with the number of fields
     */
    hlen(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Get the string length of the value stored in a hash field
     * @param key The hash key
     * @param field The field name
     * @returns Promise that resolves with the length of the string value, or 0 if the field doesn't exist
     */
    hstrlen(key: RedisClient.KeyLike, field: RedisClient.KeyLike): Promise<number>;

    /**
     * Get all values in a hash
     * @param key The hash key
     * @returns Promise that resolves with an array of values
     */
    hvals(key: RedisClient.KeyLike): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    hvals<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[]>;
    hvals(key: RedisClient.KeyLike): Promise<string[]>;

    /**
     * Find all keys matching the given pattern
     * @param pattern The pattern to match
     * @returns Promise that resolves with an array of matching keys
     */
    keys(pattern: RedisClient.KeyLike): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    keys<B extends boolean | undefined>(
      pattern: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[]>;
    keys(pattern: RedisClient.KeyLike): Promise<string[]>;

    /**
     * Blocking pop from head of one or more lists
     *
     * Blocks until an element is available in one of the lists or the timeout expires.
     * Checks keys in order and pops from the first non-empty list.
     *
     * @param args Keys followed by timeout in seconds (can be fractional, 0 = block indefinitely)
     * @returns Promise that resolves with [key, element] or null on timeout
     *
     * @example
     * ```ts
     * // Block for up to 1 second
     * const result = await redis.blpop("mylist", 1.0);
     * if (result) {
     *   const [key, element] = result;
     *   console.log(`Popped ${element} from ${key}`);
     * }
     *
     * // Block indefinitely (timeout = 0)
     * const result2 = await redis.blpop("list1", "list2", 0);
     * ```
     */
    blpop(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    blpop<B extends boolean | undefined>(
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>] | null>;
    blpop(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string] | null>;

    /**
     * Blocking pop from tail of one or more lists
     *
     * Blocks until an element is available in one of the lists or the timeout expires.
     * Checks keys in order and pops from the first non-empty list.
     *
     * @param args Keys followed by timeout in seconds (can be fractional, 0 = block indefinitely)
     * @returns Promise that resolves with [key, element] or null on timeout
     *
     * @example
     * ```ts
     * // Block for up to 1 second
     * const result = await redis.brpop("mylist", 1.0);
     * if (result) {
     *   const [key, element] = result;
     *   console.log(`Popped ${element} from ${key}`);
     * }
     *
     * // Block indefinitely (timeout = 0)
     * const result2 = await redis.brpop("list1", "list2", 0);
     * ```
     */
    brpop(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    brpop<B extends boolean | undefined>(
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>] | null>;
    brpop(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string] | null>;

    /**
     * Blocking move from one list to another
     *
     * Atomically moves an element from source to destination list, blocking until an element is available
     * or the timeout expires.
     *
     * @param source Source list key
     * @param destination Destination list key
     * @param from Direction to pop from source: "LEFT" or "RIGHT"
     * @param to Direction to push to destination: "LEFT" or "RIGHT"
     * @param timeout Timeout in seconds (can be fractional, 0 = block indefinitely)
     * @returns Promise that resolves with the moved element or null on timeout
     *
     * @example
     * ```ts
     * // Move from right of source to left of destination (like BRPOPLPUSH)
     * const element = await redis.blmove("mylist", "otherlist", "RIGHT", "LEFT", 1.0);
     * if (element) {
     *   console.log(`Moved element: ${element}`);
     * }
     *
     * // Move from left to left
     * await redis.blmove("list1", "list2", "LEFT", "LEFT", 0.5);
     * ```
     */
    blmove(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      from: "LEFT" | "RIGHT",
      to: "LEFT" | "RIGHT",
      timeout: number,
    ): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    blmove<B extends boolean | undefined>(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      from: "LEFT" | "RIGHT",
      to: "LEFT" | "RIGHT",
      timeout: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    blmove(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      from: "LEFT" | "RIGHT",
      to: "LEFT" | "RIGHT",
      timeout: number,
    ): Promise<string | null>;

    /**
     * Blocking pop multiple elements from lists
     *
     * Blocks until an element is available from one of the specified lists or the timeout expires.
     * Can pop from the LEFT or RIGHT end and optionally pop multiple elements at once using COUNT.
     *
     * @param timeout Timeout in seconds (can be fractional, 0 = block indefinitely)
     * @param numkeys Number of keys that follow
     * @param args Keys, direction ("LEFT" or "RIGHT"), and optional COUNT modifier
     * @returns Promise that resolves with [key, [elements]] or null on timeout
     *
     * @example
     * ```ts
     * // Pop from left end of first available list, wait 1 second
     * const result = await redis.blmpop(1.0, 2, "list1", "list2", "LEFT");
     * if (result) {
     *   const [key, elements] = result;
     *   console.log(`Popped from ${key}: ${elements.join(", ")}`);
     * }
     *
     * // Pop 3 elements from right end
     * const result2 = await redis.blmpop(0.5, 1, "mylist", "RIGHT", "COUNT", 3);
     * // Returns: ["mylist", ["elem1", "elem2", "elem3"]] or null if timeout
     * ```
     */
    blmpop(timeout: number, numkeys: number, ...args: (string | number)[]): Promise<[string, string[]] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    blmpop<B extends boolean | undefined>(
      timeout: number,
      numkeys: number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>[]] | null>;
    blmpop(timeout: number, numkeys: number, ...args: (string | number)[]): Promise<[string, string[]] | null>;

    /**
     * Blocking right pop from source and left push to destination
     *
     * Atomically pops an element from the tail of source list and pushes it to the head of destination list,
     * blocking until an element is available or the timeout expires. This is the blocking version of RPOPLPUSH.
     *
     * @param source Source list key
     * @param destination Destination list key
     * @param timeout Timeout in seconds (can be fractional, 0 = block indefinitely)
     * @returns Promise that resolves with the moved element or null on timeout
     *
     * @example
     * ```ts
     * // Block for up to 1 second
     * const element = await redis.brpoplpush("tasks", "processing", 1.0);
     * if (element) {
     *   console.log(`Processing task: ${element}`);
     * } else {
     *   console.log("No tasks available");
     * }
     *
     * // Block indefinitely (timeout = 0)
     * const task = await redis.brpoplpush("queue", "active", 0);
     * ```
     */
    brpoplpush(source: RedisClient.KeyLike, destination: RedisClient.KeyLike, timeout: number): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    brpoplpush<B extends boolean | undefined>(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      timeout: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    brpoplpush(source: RedisClient.KeyLike, destination: RedisClient.KeyLike, timeout: number): Promise<string | null>;

    /**
     * Get element at index from a list
     * @param key The list key
     * @param index Zero-based index (negative indexes count from the end, -1 is last element)
     * @returns Promise that resolves with the element at index, or null if index is out of range
     *
     * @example
     * ```ts
     * await redis.lpush("mylist", "three", "two", "one");
     * console.log(await redis.lindex("mylist", 0)); // "one"
     * console.log(await redis.lindex("mylist", -1)); // "three"
     * console.log(await redis.lindex("mylist", 5)); // null
     * ```
     */
    lindex(key: RedisClient.KeyLike, index: number): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    lindex<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      index: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    lindex(key: RedisClient.KeyLike, index: number): Promise<string | null>;

    /**
     * Get the length of a list
     * @param key The list key
     * @returns Promise that resolves with the length of the list
     */
    llen(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Atomically pop an element from a source list and push it to a destination list
     *
     * Pops an element from the source list (from LEFT or RIGHT) and pushes it
     * to the destination list (to LEFT or RIGHT).
     *
     * @param source The source list key
     * @param destination The destination list key
     * @param from Direction to pop from source: "LEFT" (head) or "RIGHT" (tail)
     * @param to Direction to push to destination: "LEFT" (head) or "RIGHT" (tail)
     * @returns Promise that resolves with the element moved, or null if the source list is empty
     *
     * @example
     * ```ts
     * await redis.lpush("source", "a", "b", "c");
     * const result1 = await redis.lmove("source", "dest", "LEFT", "RIGHT");
     * // result1: "c" (popped from head of source, pushed to tail of dest)
     *
     * const result2 = await redis.lmove("source", "dest", "RIGHT", "LEFT");
     * // result2: "a" (popped from tail of source, pushed to head of dest)
     * ```
     */
    lmove(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      from: "LEFT" | "RIGHT",
      to: "LEFT" | "RIGHT",
    ): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    lmove<B extends boolean | undefined>(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      from: "LEFT" | "RIGHT",
      to: "LEFT" | "RIGHT",
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    lmove(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      from: "LEFT" | "RIGHT",
      to: "LEFT" | "RIGHT",
    ): Promise<string | null>;

    /**
     * Remove and get the first element in a list
     * @param key The list key
     * @returns Promise that resolves with the first element, or null if the list is empty
     */
    lpop(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Remove and get the first count elements in a list
     * @param key The list key
     * @returns Promise that resolves with a list of elements, or null if the list doesn't exist
     */
    lpop(key: RedisClient.KeyLike, count: number): Promise<string[] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    lpop<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    lpop<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[] | null>;
    lpop(key: RedisClient.KeyLike, count: number): Promise<string[] | null>;

    /**
     * Find the position(s) of an element in a list
     *
     * Returns the index of matching elements inside a Redis list.
     * By default, returns the index of the first match. Use RANK to find the nth occurrence,
     * COUNT to get multiple positions, and MAXLEN to limit the search.
     *
     * @param key The list key
     * @param element The element to search for
     * @param options Optional arguments: "RANK", rank, "COUNT", num, "MAXLEN", len
     * @returns Promise that resolves with the index (number), an array of indices (number[]),
     *          or null if element is not found. Returns array when COUNT option is used.
     *
     * @example
     * ```ts
     * await redis.lpush("mylist", "a", "b", "c", "b", "d");
     * const pos1 = await redis.lpos("mylist", "b");
     * // pos1: 1 (first occurrence of "b")
     *
     * const pos2 = await redis.lpos("mylist", "b", "RANK", 2);
     * // pos2: 3 (second occurrence of "b")
     *
     * const positions = await redis.lpos("mylist", "b", "COUNT", 0);
     * // positions: [1, 3] (all occurrences of "b")
     *
     * const pos3 = await redis.lpos("mylist", "x");
     * // pos3: null (element not found)
     * ```
     */
    lpos(
      key: RedisClient.KeyLike,
      element: RedisClient.KeyLike | number,
      ...options: (string | number)[]
    ): Promise<number | number[] | null>;

    /**
     * Pop one or more elements from one or more lists
     *
     * Pops elements from the first non-empty list in the specified order (LEFT = from head, RIGHT = from tail).
     * Optionally specify COUNT to pop multiple elements at once.
     *
     * @param numkeys The number of keys that follow
     * @param args Keys followed by LEFT or RIGHT, optionally followed by "COUNT" and count value
     * @returns Promise that resolves with [key, [elements]] or null if all lists are empty
     *
     * @example
     * ```ts
     * await redis.lpush("list1", "a", "b", "c");
     * const result1 = await redis.lmpop(1, "list1", "LEFT");
     * // result1: ["list1", ["c"]]
     *
     * const result2 = await redis.lmpop(1, "list1", "RIGHT", "COUNT", 2);
     * // result2: ["list1", ["a", "b"]]
     *
     * const result3 = await redis.lmpop(2, "emptylist", "list1", "LEFT");
     * // result3: null (if both lists are empty)
     * ```
     */
    lmpop(numkeys: number, ...args: (string | number)[]): Promise<[string, string[]] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    lmpop<B extends boolean | undefined>(
      numkeys: number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>[]] | null>;
    lmpop(numkeys: number, ...args: (string | number)[]): Promise<[string, string[]] | null>;

    /**
     * Get a range of elements from a list
     * @param key The list key
     * @param start Zero-based start index (negative indexes count from the end)
     * @param stop Zero-based stop index (negative indexes count from the end)
     * @returns Promise that resolves with array of elements in the specified range
     *
     * @example
     * ```ts
     * await redis.lpush("mylist", "three", "two", "one");
     * console.log(await redis.lrange("mylist", 0, -1)); // ["one", "two", "three"]
     * console.log(await redis.lrange("mylist", 0, 1)); // ["one", "two"]
     * console.log(await redis.lrange("mylist", -2, -1)); // ["two", "three"]
     * ```
     */
    lrange(key: RedisClient.KeyLike, start: number, stop: number): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    lrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: number,
      stop: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[]>;
    lrange(key: RedisClient.KeyLike, start: number, stop: number): Promise<string[]>;

    /**
     * Set element at index in a list
     * @param key The list key
     * @param index Zero-based index (negative indexes count from the end)
     * @param element The value to set
     * @returns Promise that resolves with "OK" on success
     *
     * @example
     * ```ts
     * await redis.lpush("mylist", "three", "two", "one");
     * await redis.lset("mylist", 0, "zero");
     * console.log(await redis.lrange("mylist", 0, -1)); // ["zero", "two", "three"]
     * await redis.lset("mylist", -1, "last");
     * console.log(await redis.lrange("mylist", 0, -1)); // ["zero", "two", "last"]
     * ```
     */
    lset(key: RedisClient.KeyLike, index: number, element: RedisClient.KeyLike | number): Promise<string>;

    /**
     * Remove the expiration from a key
     * @param key The key to persist
     * @returns Promise that resolves with 1 if the timeout was removed, 0 if
     * the key doesn't exist or has no timeout
     */
    persist(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Set the expiration for a key as a Unix timestamp in milliseconds
     * @param key The key to set expiration on
     * @param millisecondsTimestamp Unix timestamp in milliseconds when the key should expire
     * @returns Promise that resolves with 1 if timeout was set, 0 if key does not exist
     */
    pexpireat(key: RedisClient.KeyLike, millisecondsTimestamp: number): Promise<number>;

    /**
     * Get the expiration time of a key as a UNIX timestamp in milliseconds
     * @param key The key to check
     * @returns Promise that resolves with the timestamp, or -1 if the key has
     * no expiration, or -2 if the key doesn't exist
     */
    pexpiretime(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Get the time to live for a key in milliseconds
     * @param key The key to check
     * @returns Promise that resolves with the TTL in milliseconds, or -1 if the
     * key has no expiration, or -2 if the key doesn't exist
     */
    pttl(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Return a random key from the currently selected database
     *
     * @returns Promise that resolves with a random key name, or null if the
     * database is empty
     *
     * @example
     * ```ts
     * await redis.set("key1", "value1");
     * await redis.set("key2", "value2");
     * await redis.set("key3", "value3");
     * const randomKey = await redis.randomkey();
     * console.log(randomKey); // One of: "key1", "key2", or "key3"
     * ```
     */
    randomkey(): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    randomkey<B extends boolean | undefined>(options: RedisClient.ReplyOptions<B>): Promise<RedisClient.Data<B> | null>;
    randomkey(): Promise<string | null>;

    /**
     * Remove and get the last element in a list
     * @param key The list key
     * @returns Promise that resolves with the last element, or null if the list is empty
     */
    rpop(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Remove and get the last count elements in a list
     * @param key The list key
     * @param count The number of elements to pop
     * @returns Promise that resolves with the removed elements
     */
    rpop(key: RedisClient.KeyLike, count: number): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    rpop<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    rpop<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[] | null>;
    rpop(key: RedisClient.KeyLike, count: number): Promise<string[]>;

    /**
     * Atomically pop the last element from a source list and push it to the head of a destination list
     *
     * Equivalent to LMOVE with "RIGHT" "LEFT".
     *
     * @param source The source list key
     * @param destination The destination list key
     * @returns Promise that resolves with the element moved, or null if the source list is empty
     *
     * @example
     * ```ts
     * await redis.lpush("source", "a", "b", "c");
     * // source: ["c", "b", "a"]
     *
     * const result = await redis.rpoplpush("source", "dest");
     * // result: "a" (removed from tail of source, added to head of dest)
     * // source: ["c", "b"]
     * // dest: ["a"]
     * ```
     */
    rpoplpush(source: RedisClient.KeyLike, destination: RedisClient.KeyLike): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    rpoplpush<B extends boolean | undefined>(
      source: RedisClient.KeyLike,
      destination: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    rpoplpush(source: RedisClient.KeyLike, destination: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Incrementally iterate the keyspace
     *
     * SCAN iterates the set of keys in the currently selected Redis database.
     * It is a cursor-based iterator: each call returns an updated cursor to
     * pass as the cursor argument in the next call.
     *
     * An iteration starts when the cursor is set to "0", and terminates when
     * the cursor returned by the server is "0".
     *
     * @param cursor The cursor value (use "0" to start a new iteration)
     * @returns Promise that resolves with a tuple [cursor, keys[]] where cursor
     * is the next cursor to use (or "0" if iteration is complete) and keys is
     * an array of matching keys
     *
     * @example
     * ```ts
     * // Basic scan - iterate all keys
     * let cursor = "0";
     * const allKeys: string[] = [];
     * do {
     *   const [nextCursor, keys] = await redis.scan(cursor);
     *   allKeys.push(...keys);
     *   cursor = nextCursor;
     * } while (cursor !== "0");
     * ```
     *
     * @example
     * ```ts
     * // Scan with MATCH pattern
     * const [cursor, keys] = await redis.scan("0", "MATCH", "user:*");
     * ```
     *
     * @example
     * ```ts
     * // Scan with COUNT hint
     * const [cursor, keys] = await redis.scan("0", "COUNT", "100");
     * ```
     */
    scan(cursor: string | number): Promise<[string, string[]]>;

    /**
     * Incrementally iterate the keyspace with a pattern match
     *
     * @param cursor The cursor value (use "0" to start a new iteration)
     * @param match The "MATCH" keyword
     * @param pattern The pattern to match (supports glob-style patterns like "user:*")
     * @returns Promise that resolves with a tuple [cursor, keys[]]
     */
    scan(cursor: string | number, match: "MATCH", pattern: string): Promise<[string, string[]]>;

    /**
     * Incrementally iterate the keyspace with a count hint
     *
     * @param cursor The cursor value (use "0" to start a new iteration)
     * @param count The "COUNT" keyword
     * @param hint The number of elements to return per call (hint only, not exact)
     * @returns Promise that resolves with a tuple [cursor, keys[]]
     */
    scan(cursor: string | number, count: "COUNT", hint: number): Promise<[string, string[]]>;

    /**
     * Incrementally iterate the keyspace with pattern match and count hint
     *
     * @param cursor The cursor value (use "0" to start a new iteration)
     * @param match The "MATCH" keyword
     * @param pattern The pattern to match
     * @param count The "COUNT" keyword
     * @param hint The number of elements to return per call
     * @returns Promise that resolves with a tuple [cursor, keys[]]
     */
    scan(
      cursor: string | number,
      match: "MATCH",
      pattern: string,
      count: "COUNT",
      hint: number,
    ): Promise<[string, string[]]>;

    /**
     * Incrementally iterate the keyspace with options
     *
     * @param cursor The cursor value
     * @param options Additional SCAN options (MATCH pattern, COUNT hint, etc.)
     * @returns Promise that resolves with a tuple [cursor, keys[]]
     */
    scan(cursor: string | number, ...options: (string | number)[]): Promise<[string, string[]]>;
    /** With {@link RedisClient.ReplyOptions}. */
    scan<B extends boolean | undefined>(
      cursor: string | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[string, RedisClient.Data<B>[]]>;
    scan(cursor: string | number, ...options: (string | number)[]): Promise<[string, string[]]>;

    /**
     * Get the number of members in a set
     * @param key The set key
     * @returns Promise that resolves with the cardinality (number of elements)
     * of the set
     */
    scard(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Get the difference of multiple sets
     * @param key The first set key
     * @param keys Additional set keys to subtract from the first set
     * @returns Promise that resolves with an array of members in the difference
     */
    sdiff(key: RedisClient.KeyLike, ...keys: RedisClient.KeyLike[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    sdiff<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      ...args: [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    sdiff(key: RedisClient.KeyLike, ...keys: RedisClient.KeyLike[]): Promise<string[]>;

    /**
     * Get the intersection of multiple sets
     * @param key The first set key
     * @param keys Additional set keys to intersect
     * @returns Promise that resolves with an array of members in the intersection
     */
    sinter(key: RedisClient.KeyLike, ...keys: RedisClient.KeyLike[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    sinter<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      ...args: [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    sinter(key: RedisClient.KeyLike, ...keys: RedisClient.KeyLike[]): Promise<string[]>;

    /**
     * Store the intersection of multiple sets in a key
     * @param destination The destination key to store the result
     * @param key The first set key
     * @param keys Additional set keys to intersect
     * @returns Promise that resolves with the number of elements in the resulting set
     */
    sinterstore(
      destination: RedisClient.KeyLike,
      key: RedisClient.KeyLike,
      ...keys: RedisClient.KeyLike[]
    ): Promise<number>;

    /**
     * Get the cardinality of the intersection of multiple sets
     * @param numkeys The number of keys to intersect
     * @param key The first set key
     * @param args Additional set keys and optional LIMIT argument
     * @returns Promise that resolves with the number of elements in the intersection
     */
    sintercard(
      numkeys: number,
      key: RedisClient.KeyLike,
      ...args: (RedisClient.KeyLike | "LIMIT" | number)[]
    ): Promise<number>;

    /**
     * Get the length of the value stored in a key
     * @param key The key to check
     * @returns Promise that resolves with the length of the string value, or 0
     * if the key doesn't exist
     */
    strlen(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Get the union of multiple sets
     * @param key The first set key
     * @param keys Additional set keys to union
     * @returns Promise that resolves with an array of members in the union
     */
    sunion(key: RedisClient.KeyLike, ...keys: RedisClient.KeyLike[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    sunion<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      ...args: [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    sunion(key: RedisClient.KeyLike, ...keys: RedisClient.KeyLike[]): Promise<string[]>;

    /**
     * Store the union of multiple sets in a key
     * @param destination The destination key to store the result
     * @param key The first set key
     * @param keys Additional set keys to union
     * @returns Promise that resolves with the number of elements in the resulting set
     */
    sunionstore(
      destination: RedisClient.KeyLike,
      key: RedisClient.KeyLike,
      ...keys: RedisClient.KeyLike[]
    ): Promise<number>;

    /**
     * Determine the type of value stored at key
     *
     * @param key The key to check
     * @returns Promise that resolves with the type of value stored at key, or
     * "none" if the key doesn't exist
     *
     * @example
     * ```ts
     * await redis.set("mykey", "Hello");
     * console.log(await redis.type("mykey")); // "string"
     *
     * await redis.lpush("mylist", "value");
     * console.log(await redis.type("mylist")); // "list"
     *
     * await redis.sadd("myset", "value");
     * console.log(await redis.type("myset")); // "set"
     *
     * await redis.hset("myhash", "field", "value");
     * console.log(await redis.type("myhash")); // "hash"
     *
     * console.log(await redis.type("nonexistent")); // "none"
     * ```
     */
    type(key: RedisClient.KeyLike): Promise<"none" | "string" | "list" | "set" | "zset" | "hash" | "stream">;

    /**
     * Get the number of members in a sorted set
     * @param key The sorted set key
     * @returns Promise that resolves with the cardinality (number of elements)
     * of the sorted set
     */
    zcard(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Count the members in a sorted set with scores within the given range
     * @param key The sorted set key
     * @param min Minimum score (inclusive, use "-inf" for negative infinity)
     * @param max Maximum score (inclusive, use "+inf" for positive infinity)
     * @returns Promise that resolves with the count of elements in the specified score range
     */
    zcount(key: RedisClient.KeyLike, min: string | number, max: string | number): Promise<number>;

    /**
     * Count the members in a sorted set within a lexicographical range
     * @param key The sorted set key
     * @param min Minimum value (use "[" for inclusive, "(" for exclusive, e.g., "[aaa")
     * @param max Maximum value (use "[" for inclusive, "(" for exclusive, e.g., "[zzz")
     * @returns Promise that resolves with the count of elements in the specified range
     */
    zlexcount(key: RedisClient.KeyLike, min: string, max: string): Promise<number>;

    /**
     * Remove and return members with the highest scores in a sorted set
     * @param key The sorted set key
     * @returns Promise that resolves with either [member, score] or empty
     * array if the set is empty
     */
    zpopmax(key: RedisClient.KeyLike): Promise<[string, number] | []>;

    /**
     * Remove and return members with the highest scores in a sorted set
     * @param key The sorted set key
     * @param count Optional number of members to pop (default: 1)
     * @returns Promise that resolves with an array of [member, score] tuples
     */
    zpopmax(key: RedisClient.KeyLike, count: number): Promise<Array<[string, number]>>;
    /** With {@link RedisClient.ReplyOptions}. */
    zpopmax<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<[RedisClient.Data<B>, number] | []>;
    /** With {@link RedisClient.ReplyOptions}. */
    zpopmax<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<[RedisClient.Data<B>, number][]>;
    zpopmax(key: RedisClient.KeyLike, count: number): Promise<Array<[string, number]>>;

    /**
     * Remove and return members with the lowest scores in a sorted set
     * @param key The sorted set key
     * @returns Promise that resolves with array of [member, score] tuples, or
     * empty array if the set is empty
     */
    zpopmin(key: RedisClient.KeyLike): Promise<[string, number] | []>;

    /**
     * Remove and return members with the lowest scores in a sorted set
     * @param key The sorted set key
     * @param count Optional number of members to pop (default: 1)
     * @returns Promise that resolves with an array of [member, score] tuples
     */
    zpopmin(key: RedisClient.KeyLike, count: number): Promise<[string, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zpopmin<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<[RedisClient.Data<B>, number] | []>;
    /** With {@link RedisClient.ReplyOptions}. */
    zpopmin<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<[RedisClient.Data<B>, number][]>;
    zpopmin(key: RedisClient.KeyLike, count: number): Promise<[string, number][]>;

    /**
     * Remove and return the member with the lowest score from one or more sorted sets, or block until one is available
     * @param args Keys followed by timeout in seconds (e.g., "key1", "key2", 1.0)
     * @returns Promise that resolves with [key, member, score] or null if timeout
     * @example
     * ```ts
     * // Block for up to 1 second waiting for an element
     * const result = await redis.bzpopmin("myzset", 1.0);
     * if (result) {
     *   const [key, member, score] = result;
     *   console.log(`Popped ${member} with score ${score} from ${key}`);
     * }
     * ```
     */
    bzpopmin(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string, number] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    bzpopmin<B extends boolean | undefined>(
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>, number] | null>;
    bzpopmin(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string, number] | null>;

    /**
     * Remove and return the member with the highest score from one or more sorted sets, or block until one is available
     * @param args Keys followed by timeout in seconds (e.g., "key1", "key2", 1.0)
     * @returns Promise that resolves with [key, member, score] or null if timeout
     * @example
     * ```ts
     * // Block for up to 1 second waiting for an element
     * const result = await redis.bzpopmax("myzset", 1.0);
     * if (result) {
     *   const [key, member, score] = result;
     *   console.log(`Popped ${member} with score ${score} from ${key}`);
     * }
     * ```
     */
    bzpopmax(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string, number] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    bzpopmax<B extends boolean | undefined>(
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>, number] | null>;
    bzpopmax(...args: (RedisClient.KeyLike | number)[]): Promise<[string, string, number] | null>;

    /**
     * Get a random member from a sorted set
     * @param key The sorted set key
     * @returns Promise that resolves with a random member, or null if the set
     * is empty
     */
    zrandmember(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Get count random members from a sorted set
     * @param key The sorted set key
     * @returns Promise that resolves with an array of random members, or null
     * if the set is empty
     */
    zrandmember(key: RedisClient.KeyLike, count: number): Promise<string[] | null>;

    /**
     * Get count random members from a sorted set, with their scores
     * @param key The sorted set key
     * @returns Promise that resolves with the members and their scores, or
     * null if the set is empty
     */
    zrandmember(key: RedisClient.KeyLike, count: number, withscores: "WITHSCORES"): Promise<[string, number][] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrandmember<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrandmember<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>[] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrandmember<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      count: number,
      withscores: "WITHSCORES",
      options: RedisClient.ReplyOptions<B>,
    ): Promise<[RedisClient.Data<B>, number][] | null>;
    zrandmember(key: RedisClient.KeyLike, count: number, withscores: "WITHSCORES"): Promise<[string, number][] | null>;

    /**
     * Return a range of members in a sorted set with their scores
     *
     * @param key The sorted set key
     * @param start The starting index
     * @param stop The stopping index
     * @param withscores Return members with their scores
     * @returns Promise that resolves with an array of [member, score] pairs
     *
     * @example
     * ```ts
     * const results = await redis.zrange("myzset", 0, -1, "WITHSCORES");
     * // Returns [["member1", 1.5], ["member2", 2.5], ...]
     * ```
     */
    zrange(
      key: RedisClient.KeyLike,
      start: string | number,
      stop: string | number,
      withscores: "WITHSCORES",
    ): Promise<[string, number][]>;

    /**
     * Return a range of members in a sorted set by score
     *
     * @param key The sorted set key
     * @param start The minimum score (use "-inf" for negative infinity, "(" prefix for exclusive)
     * @param stop The maximum score (use "+inf" for positive infinity, "(" prefix for exclusive)
     * @param byscore Indicates score-based range
     * @returns Promise that resolves with an array of members with scores in the range
     *
     * @example
     * ```ts
     * // Get members with score between 1 and 3
     * const members = await redis.zrange("myzset", "1", "3", "BYSCORE");
     *
     * // Get members with score > 1 and <= 3 (exclusive start)
     * const members2 = await redis.zrange("myzset", "(1", "3", "BYSCORE");
     * ```
     */
    zrange(
      key: RedisClient.KeyLike,
      start: string | number,
      stop: string | number,
      byscore: "BYSCORE",
    ): Promise<string[]>;

    /**
     * Return a range of members in a sorted set lexicographically
     *
     * @param key The sorted set key
     * @param start The minimum lexicographical value (use "-" for start, "[" for inclusive, "(" for exclusive)
     * @param stop The maximum lexicographical value (use "+" for end, "[" for inclusive, "(" for exclusive)
     * @param bylex Indicates lexicographical range
     * @returns Promise that resolves with an array of members in the lexicographical range
     *
     * @example
     * ```ts
     * // Get members lexicographically from "a" to "c" (inclusive)
     * const members = await redis.zrange("myzset", "[a", "[c", "BYLEX");
     * ```
     */
    zrange(key: RedisClient.KeyLike, start: string, stop: string, bylex: "BYLEX"): Promise<string[]>;

    /**
     * Return a range of members in a sorted set with their scores, ordered from high to low
     *
     * @param key The sorted set key
     * @param start The starting index
     * @param stop The stopping index
     * @param rev The "REV" keyword
     * @param withscores The "WITHSCORES" keyword
     * @returns Promise that resolves with an array of [member, score] pairs
     */
    zrange(
      key: RedisClient.KeyLike,
      start: string | number,
      stop: string | number,
      rev: "REV",
      withscores: "WITHSCORES",
    ): Promise<[string, number][]>;

    /**
     * Return a range of members in a sorted set with various options
     *
     * @param key The sorted set key
     * @param start The starting value (index, score, or lex depending on options)
     * @param stop The stopping value
     * @param options Additional options (BYSCORE, BYLEX, REV, LIMIT offset count, WITHSCORES)
     * @returns Promise that resolves with an array of members (or with scores if WITHSCORES)
     *
     * @example
     * ```ts
     * // Get members by score with limit
     * const members = await redis.zrange("myzset", "1", "10", "BYSCORE", "LIMIT", "0", "5");
     *
     * // Get members in reverse order with scores
     * const reversed = await redis.zrange("myzset", "0", "-1", "REV", "WITHSCORES");
     * ```
     */
    zrange(
      key: RedisClient.KeyLike,
      start: string | number,
      stop: string | number,
      ...options: (string | number)[]
    ): Promise<string[]>;

    /**
     * Return a range of members in a sorted set
     *
     * Returns the specified range of elements in the sorted set stored at key.
     * The elements are considered to be ordered from the lowest to the highest score by default.
     *
     * @param key The sorted set key
     * @param start The starting index (0-based, can be negative to count from end)
     * @param stop The stopping index (0-based, can be negative to count from end)
     * @returns Promise that resolves with an array of members in the specified range
     *
     * @example
     * ```ts
     * // Get all members
     * const members = await redis.zrange("myzset", 0, -1);
     *
     * // Get first 3 members
     * const top3 = await redis.zrange("myzset", 0, 2);
     * ```
     */
    zrange(key: RedisClient.KeyLike, start: string | number, stop: string | number): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: RedisClient.KeyLike | number,
      stop: RedisClient.KeyLike | number,
      withscores: "WITHSCORES",
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: RedisClient.KeyLike | number,
      stop: RedisClient.KeyLike | number,
      ...args: [
        ...args: (RedisClient.KeyLike | number)[],
        withscores: "WITHSCORES",
        options: RedisClient.ReplyOptions<B>,
      ]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: RedisClient.KeyLike | number,
      stop: RedisClient.KeyLike | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zrange(key: RedisClient.KeyLike, start: string | number, stop: string | number): Promise<string[]>;

    /**
     * Return a range of members in a sorted set, by index, with scores ordered from high to low
     *
     * This is equivalent to ZRANGE with the REV option. Returns members in reverse order.
     *
     * @param key The sorted set key
     * @param start The starting index (0-based, can be negative to count from end)
     * @param stop The stopping index (0-based, can be negative to count from end)
     * @returns Promise that resolves with an array of members in reverse order
     *
     * @example
     * ```ts
     * // Get all members in reverse order (highest to lowest score)
     * const members = await redis.zrevrange("myzset", 0, -1);
     *
     * // Get top 3 members with highest scores
     * const top3 = await redis.zrevrange("myzset", 0, 2);
     * ```
     */
    zrevrange(key: RedisClient.KeyLike, start: number, stop: number): Promise<string[]>;

    /**
     * Return a range of members in a sorted set with their scores, ordered from high to low
     *
     * @param key The sorted set key
     * @param start The starting index
     * @param stop The stopping index
     * @param withscores Return members with their scores
     * @returns Promise that resolves with an array of [member, score] pairs in reverse order
     *
     * @example
     * ```ts
     * const results = await redis.zrevrange("myzset", 0, -1, "WITHSCORES");
     * // Returns [["member3", 3.5], ["member2", 2.5], ["member1", 1.5], ...]
     * ```
     */
    zrevrange(
      key: RedisClient.KeyLike,
      start: number,
      stop: number,
      withscores: "WITHSCORES",
    ): Promise<[string, number][]>;

    /**
     * Return a range of members in a sorted set with options, ordered from high to low
     *
     * @param key The sorted set key
     * @param start The starting index
     * @param stop The stopping index
     * @param options Additional options (WITHSCORES)
     * @returns Promise that resolves with an array of members (or with scores if WITHSCORES)
     */
    zrevrange(key: RedisClient.KeyLike, start: number, stop: number, ...options: string[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrevrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: number,
      stop: number,
      ...args: [...args: string[], withscores: "WITHSCORES", options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrevrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: number,
      stop: number,
      ...args: [...args: string[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zrevrange(key: RedisClient.KeyLike, start: number, stop: number, ...options: string[]): Promise<string[]>;

    /**
     * Append a value to a key
     * @param key The key to append to
     * @param value The value to append
     * @returns Promise that resolves with the length of the string after the
     * append operation
     */
    append(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Set the value of a key and return its old value
     * @param key The key to set
     * @param value The value to set
     * @returns Promise that resolves with the old value, or null if the key
     * didn't exist
     */
    getset(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    getset<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    getset(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<string | null>;

    /**
     * Insert an element before or after another element in a list
     * @param key The list key
     * @param position "BEFORE" or "AFTER" to specify where to insert
     * @param pivot The pivot element to insert before or after
     * @param element The element to insert
     * @returns Promise that resolves with the length of the list after insert, -1 if pivot not found, or 0 if key doesn't exist
     *
     * @example
     * ```ts
     * await redis.lpush("mylist", "World");
     * await redis.lpush("mylist", "Hello");
     * await redis.linsert("mylist", "BEFORE", "World", "There");
     * // List is now: ["Hello", "There", "World"]
     * ```
     */
    linsert(
      key: RedisClient.KeyLike,
      position: "BEFORE" | "AFTER",
      pivot: RedisClient.KeyLike | number,
      element: RedisClient.KeyLike | number,
    ): Promise<number>;

    /**
     * Prepend one or multiple values to a list
     * @param key The list key
     * @param value The value to prepend
     * @returns Promise that resolves with the length of the list after the push
     * operation
     */
    lpush(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      ...rest: (RedisClient.KeyLike | number)[]
    ): Promise<number>;

    /**
     * Prepend a value to a list, only if the list exists
     * @param key The list key
     * @param value The value to prepend
     * @returns Promise that resolves with the length of the list after the push
     * operation, or 0 if the list doesn't exist
     */
    lpushx(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Remove elements from a list
     * @param key The list key
     * @param count Number of elements to remove
     *   - count > 0: Remove count occurrences from head to tail
     *   - count < 0: Remove count occurrences from tail to head
     *   - count = 0: Remove all occurrences
     * @param element The element to remove
     * @returns Promise that resolves with the number of elements removed
     *
     * @example
     * ```ts
     * await redis.rpush("mylist", "hello", "hello", "world", "hello");
     * await redis.lrem("mylist", 2, "hello"); // Removes first 2 "hello"
     * // List is now: ["world", "hello"]
     * ```
     */
    lrem(key: RedisClient.KeyLike, count: number, element: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Trim a list to the specified range
     * @param key The list key
     * @param start The start index (0-based, can be negative)
     * @param stop The stop index (0-based, can be negative)
     * @returns Promise that resolves with "OK"
     *
     * @example
     * ```ts
     * await redis.rpush("mylist", "one", "two", "three", "four");
     * await redis.ltrim("mylist", 1, 2);
     * // List is now: ["two", "three"]
     * ```
     */
    ltrim(key: RedisClient.KeyLike, start: number, stop: number): Promise<string>;

    /**
     * Add an element to a HyperLogLog
     * @param key The HyperLogLog key
     * @param element The element to add
     * @returns Promise that resolves with 1 if the HyperLogLog was altered, 0
     * otherwise
     */
    pfadd(key: RedisClient.KeyLike, element: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Append one or multiple values to a list
     * @param key The list key
     * @param value The value to append
     * @returns Promise that resolves with the length of the list after the push
     * operation
     */
    rpush(
      key: RedisClient.KeyLike,
      value: RedisClient.KeyLike | number,
      ...rest: (RedisClient.KeyLike | number)[]
    ): Promise<number>;

    /**
     * Append a value to a list, only if the list exists
     * @param key The list key
     * @param value The value to append
     * @returns Promise that resolves with the length of the list after the push
     * operation, or 0 if the list doesn't exist
     */
    rpushx(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Set the value of a key, only if the key does not exist
     * @param key The key to set
     * @param value The value to set
     * @returns Promise that resolves with 1 if the key was set, 0 if the key
     * was not set
     */
    setnx(key: RedisClient.KeyLike, value: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Set key to hold the string value with expiration time in seconds
     * @param key The key to set
     * @param seconds The expiration time in seconds
     * @param value The value to set
     * @returns Promise that resolves with "OK" on success
     *
     * @example
     * ```ts
     * await redis.setex("mykey", 10, "Hello");
     * // Key will expire after 10 seconds
     * ```
     */
    setex(key: RedisClient.KeyLike, seconds: number, value: RedisClient.KeyLike | number): Promise<"OK">;

    /**
     * Set key to hold the string value with expiration time in milliseconds
     * @param key The key to set
     * @param milliseconds The expiration time in milliseconds
     * @param value The value to set
     * @returns Promise that resolves with "OK" on success
     *
     * @example
     * ```ts
     * await redis.psetex("mykey", 10000, "Hello");
     * // Key will expire after 10000 milliseconds (10 seconds)
     * ```
     */
    psetex(key: RedisClient.KeyLike, milliseconds: number, value: RedisClient.KeyLike | number): Promise<"OK">;

    /**
     * Get the score associated with the given member in a sorted set
     * @param key The sorted set key
     * @param member The member to get the score for
     * @returns Promise that resolves with the score of the member as a number,
     * or null if the member or key doesn't exist
     */
    zscore(key: RedisClient.KeyLike, member: RedisClient.KeyLike | number): Promise<number | null>;

    /**
     * Increment the score of a member in a sorted set
     * @param key The sorted set key
     * @param increment The increment value
     * @param member The member to increment
     * @returns Promise that resolves with the new score
     */
    zincrby(key: RedisClient.KeyLike, increment: number, member: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Returns the scores associated with the specified members in the sorted set
     * @param key The sorted set key
     * @param member The first member to get the score for
     * @param members Additional members to get scores for
     * @returns Promise that resolves with an array of scores (number for each score, or null if member doesn't exist)
     */
    zmscore(
      key: RedisClient.KeyLike,
      member: RedisClient.KeyLike | number,
      ...members: (RedisClient.KeyLike | number)[]
    ): Promise<(number | null)[]>;

    /**
     * Add one or more members to a sorted set, or update scores if they already exist
     *
     * ZADD adds all the specified members with the specified scores to the sorted set stored at key.
     * You can pass multiple score/member pairs. If a specified member is already a
     * member of the sorted set, the score is updated and the element reinserted at the right position
     * to ensure the correct ordering.
     *
     * If key does not exist, a new sorted set with the specified members as sole members is created.
     * If the key exists but does not hold a sorted set, an error is returned.
     *
     * The score values should be the string representation of a double precision floating point number.
     * +inf and -inf are also valid.
     *
     * Options:
     * - NX: Only add new elements. Don't update already existing elements.
     * - XX: Only update elements that already exist. Never add elements.
     * - GT: Only update existing elements if the new score is greater than the current score. This flag doesn't prevent adding new elements.
     * - LT: Only update existing elements if the new score is less than the current score. This flag doesn't prevent adding new elements.
     * - CH: Modify the return value from the number of new elements added, to the total number of elements changed (CH is an abbreviation of changed).
     * - INCR: When this option is specified ZADD acts like ZINCRBY. Only one score-member pair can be specified in this mode.
     *
     * The GT, LT and NX options are mutually exclusive.
     *
     * @param key The sorted set key
     * @param args Score-member pairs and optional flags (NX, XX, GT, LT, CH, INCR)
     * @returns Promise that resolves with the number of elements added (or changed if CH is used, or new score if INCR is used)
     *
     * @example
     * ```ts
     * // Add members with scores
     * await redis.zadd("myzset", "1", "one", "2", "two", "3", "three");
     *
     * // Add with NX option (only if member doesn't exist)
     * await redis.zadd("myzset", "NX", "4", "four");
     *
     * // Add with XX option (only if member exists)
     * await redis.zadd("myzset", "XX", "2.5", "two");
     *
     * // Add with CH option (return count of changed elements)
     * await redis.zadd("myzset", "CH", "5", "five", "2.1", "two");
     *
     * // Use INCR option (increment score)
     * await redis.zadd("myzset", "INCR", "1.5", "one");
     * ```
     */
    zadd(key: RedisClient.KeyLike, ...args: (RedisClient.KeyLike | number)[]): Promise<number>;

    /**
     * Incrementally iterate sorted set elements and their scores
     *
     * ZSCAN is a cursor-based iterator: each call returns an updated cursor to
     * pass as the cursor argument in the next call.
     *
     * An iteration starts when the cursor is set to 0, and terminates when the cursor returned by the server is 0.
     *
     * ZSCAN and the other SCAN family commands guarantee the following for a
     * full iteration:
     * - An element present in the collection from the start to the end of the
     *   iteration is returned at some point.
     * - An element absent from the collection from the start to the end of the
     *   iteration is never returned.
     *
     * Options:
     * - MATCH pattern: Only return elements matching the pattern (glob-style)
     * - COUNT count: Amount of work done at every call (hint, not exact)
     *
     * @param key The sorted set key
     * @param cursor The cursor value (use 0 to start a new iteration)
     * @param options Additional ZSCAN options (MATCH pattern, COUNT hint, etc.)
     * @returns Promise that resolves with a tuple [cursor, [member1, score1, member2, score2, ...]]
     *
     * @example
     * ```ts
     * // Basic scan - iterate all elements
     * let cursor = "0";
     * const allElements: string[] = [];
     * do {
     *   const [nextCursor, elements] = await redis.zscan("myzset", cursor);
     *   allElements.push(...elements);
     *   cursor = nextCursor;
     * } while (cursor !== "0");
     * ```
     *
     * @example
     * ```ts
     * // Scan with MATCH pattern
     * const [cursor, elements] = await redis.zscan("myzset", "0", "MATCH", "user:*");
     * ```
     *
     * @example
     * ```ts
     * // Scan with COUNT hint
     * const [cursor, elements] = await redis.zscan("myzset", "0", "COUNT", "100");
     * ```
     */
    zscan(
      key: RedisClient.KeyLike,
      cursor: string | number,
      ...options: (string | number)[]
    ): Promise<[string, string[]]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zscan<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      cursor: string | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[string, RedisClient.Data<B>[]]>;
    zscan(
      key: RedisClient.KeyLike,
      cursor: string | number,
      ...options: (string | number)[]
    ): Promise<[string, string[]]>;

    /**
     * Remove one or more members from a sorted set
     * @param key The sorted set key
     * @param member The first member to remove
     * @param members Additional members to remove
     * @returns Promise that resolves with the number of members removed (not including non-existing members)
     */
    zrem(
      key: RedisClient.KeyLike,
      member: RedisClient.KeyLike | number,
      ...members: (RedisClient.KeyLike | number)[]
    ): Promise<number>;

    /**
     * Remove all members in a sorted set within the given lexicographical range
     * @param key The sorted set key
     * @param min Minimum value (use "[" for inclusive, "(" for exclusive, e.g., "[aaa")
     * @param max Maximum value (use "[" for inclusive, "(" for exclusive, e.g., "[zzz")
     * @returns Promise that resolves with the number of elements removed
     */
    zremrangebylex(key: RedisClient.KeyLike, min: string, max: string): Promise<number>;

    /**
     * Remove all members in a sorted set within the given rank range
     * @param key The sorted set key
     * @param start Start rank (0-based, can be negative to indicate offset from end)
     * @param stop Stop rank (0-based, can be negative to indicate offset from end)
     * @returns Promise that resolves with the number of elements removed
     */
    zremrangebyrank(key: RedisClient.KeyLike, start: number, stop: number): Promise<number>;

    /**
     * Remove all members in a sorted set within the given score range
     * @param key The sorted set key
     * @param min Minimum score (inclusive, use "-inf" for negative infinity, "(" prefix for exclusive)
     * @param max Maximum score (inclusive, use "+inf" for positive infinity, "(" prefix for exclusive)
     * @returns Promise that resolves with the number of elements removed
     */
    zremrangebyscore(key: RedisClient.KeyLike, min: string | number, max: string | number): Promise<number>;

    /**
     * Return members in a sorted set within a lexicographical range
     *
     * When all the elements in a sorted set have the same score, this command
     * returns the elements between min and max in lexicographical order.
     *
     * Lex ranges:
     * - `[member` for inclusive lower bound
     * - `(member` for exclusive lower bound
     * - `-` for negative infinity
     * - `+` for positive infinity
     *
     * @param key The sorted set key (all members must have the same score)
     * @param min Minimum lexicographical value (use "-" for negative infinity, "[" or "(" for inclusive/exclusive)
     * @param max Maximum lexicographical value (use "+" for positive infinity, "[" or "(" for inclusive/exclusive)
     * @returns Promise that resolves with array of members
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["myzset", "0", "apple", "0", "banana", "0", "cherry"]);
     * const members = await redis.zrangebylex("myzset", "[banana", "[cherry");
     * // Returns: ["banana", "cherry"]
     * ```
     */
    zrangebylex(key: RedisClient.KeyLike, min: string, max: string): Promise<string[]>;

    /**
     * Return members in a sorted set within a lexicographical range, with pagination
     *
     * @param key The sorted set key
     * @param min Minimum lexicographical value
     * @param max Maximum lexicographical value
     * @param limit The "LIMIT" keyword
     * @param offset The number of elements to skip
     * @param count The maximum number of elements to return
     * @returns Promise that resolves with array of members
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["myzset", "0", "a", "0", "b", "0", "c", "0", "d"]);
     * const result = await redis.zrangebylex("myzset", "-", "+", "LIMIT", 1, 2);
     * // Returns: ["b", "c"]
     * ```
     */
    zrangebylex(
      key: RedisClient.KeyLike,
      min: string,
      max: string,
      limit: "LIMIT",
      offset: number,
      count: number,
    ): Promise<string[]>;

    /**
     * Return members in a sorted set within a lexicographical range, with options
     *
     * @param key The sorted set key
     * @param min Minimum lexicographical value
     * @param max Maximum lexicographical value
     * @param options Additional options (LIMIT offset count)
     * @returns Promise that resolves with array of members
     */
    zrangebylex(key: RedisClient.KeyLike, min: string, max: string, ...options: (string | number)[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrangebylex<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      min: RedisClient.KeyLike,
      max: RedisClient.KeyLike,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zrangebylex(key: RedisClient.KeyLike, min: string, max: string, ...options: (string | number)[]): Promise<string[]>;

    /**
     * Return members in a sorted set with scores within a given range
     *
     * Returns all the elements in the sorted set at key with a score between min
     * and max (inclusive by default). The elements are considered to be ordered
     * from low to high scores.
     *
     * Score ranges support:
     * - `-inf` and `+inf` for negative and positive infinity
     * - `(` prefix for exclusive bounds (e.g., `(5` means greater than 5, not including 5)
     *
     * @param key The sorted set key
     * @param min Minimum score (can be "-inf", a number, or prefixed with "(" for exclusive)
     * @param max Maximum score (can be "+inf", a number, or prefixed with "(" for exclusive)
     * @returns Promise that resolves with array of members
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["myzset", "1", "one", "2", "two", "3", "three"]);
     * const members = await redis.zrangebyscore("myzset", 1, 2);
     * // Returns: ["one", "two"]
     * ```
     */
    zrangebyscore(key: RedisClient.KeyLike, min: string | number, max: string | number): Promise<string[]>;

    /**
     * Return members in a sorted set with scores within a given range, with scores
     *
     * @param key The sorted set key
     * @param min Minimum score
     * @param max Maximum score
     * @param withscores The "WITHSCORES" keyword to return scores along with members
     * @returns Promise that resolves with array of [member, score] pairs
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["myzset", "1", "one", "2", "two", "3", "three"]);
     * const result = await redis.zrangebyscore("myzset", 1, 2, "WITHSCORES");
     * // Returns: [["one", 1], ["two", 2]]
     * ```
     */
    zrangebyscore(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      withscores: "WITHSCORES",
    ): Promise<[string, number][]>;

    /**
     * Return members in a sorted set with scores within a given range, with pagination
     *
     * @param key The sorted set key
     * @param min Minimum score
     * @param max Maximum score
     * @param limit The "LIMIT" keyword
     * @param offset The number of elements to skip
     * @param count The maximum number of elements to return
     * @returns Promise that resolves with array of members
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["myzset", "1", "one", "2", "two", "3", "three", "4", "four"]);
     * const result = await redis.zrangebyscore("myzset", "-inf", "+inf", "LIMIT", 1, 2);
     * // Returns: ["two", "three"]
     * ```
     */
    zrangebyscore(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      limit: "LIMIT",
      offset: number,
      count: number,
    ): Promise<string[]>;

    /**
     * Return members in a sorted set with scores within a given range, with pagination and scores
     *
     * @param key The sorted set key
     * @param min Minimum score
     * @param max Maximum score
     * @param limit The "LIMIT" keyword
     * @param offset The number of elements to skip
     * @param count The maximum number of elements to return
     * @param withscores The "WITHSCORES" keyword
     * @returns Promise that resolves with array of [member, score] pairs
     */
    zrangebyscore(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      limit: "LIMIT",
      offset: number,
      count: number,
      withscores: "WITHSCORES",
    ): Promise<[string, number][]>;

    /**
     * Return members in a sorted set with scores within a given range, with the score values
     *
     * @param key The sorted set key
     * @param min Minimum score
     * @param max Maximum score
     * @param options Additional options (WITHSCORES, LIMIT offset count)
     * @returns Promise that resolves with array of [member, score] pairs
     */
    zrangebyscore(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      withscores: "WITHSCORES",
      ...options: (string | number)[]
    ): Promise<[string, number][]>;

    /**
     * Return members in a sorted set with scores within a given range, with the score values
     *
     * @param key The sorted set key
     * @param min Minimum score
     * @param max Maximum score
     * @param options Additional options (WITHSCORES, LIMIT offset count)
     * @returns Promise that resolves with array of [member, score] pairs
     */
    zrangebyscore(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      withscores: "WITHSCORES",
      limit: "LIMIT",
      offset: number,
      count: number,
      ...options: (string | number)[]
    ): Promise<[string, number][]>;

    /**
     * Return members in a sorted set with scores within a given range, with various options
     *
     * @param key The sorted set key
     * @param min Minimum score
     * @param max Maximum score
     * @param options Additional options (WITHSCORES, LIMIT offset count)
     * @returns Promise that resolves with array of members (and scores if WITHSCORES is used)
     */
    zrangebyscore(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      ...options: (string | number)[]
    ): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrangebyscore<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      withscores: "WITHSCORES",
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrangebyscore<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      ...args: [
        ...args: (RedisClient.KeyLike | number)[],
        withscores: "WITHSCORES",
        options: RedisClient.ReplyOptions<B>,
      ]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrangebyscore<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zrangebyscore(
      key: RedisClient.KeyLike,
      min: string | number,
      max: string | number,
      ...options: (string | number)[]
    ): Promise<string[]>;

    /**
     * Return members in a sorted set with scores within a given range, ordered from high to low
     *
     * Returns all the elements in the sorted set at key with a score between max
     * and min (note: max comes before min). The elements are considered to be
     * ordered from high to low scores.
     *
     * Score ranges support:
     * - `-inf` and `+inf` for negative and positive infinity
     * - `(` prefix for exclusive bounds (e.g., `(5` means less than 5, not including 5)
     *
     * @param key The sorted set key
     * @param max Maximum score (can be "+inf", a number, or prefixed with "(" for exclusive)
     * @param min Minimum score (can be "-inf", a number, or prefixed with "(" for exclusive)
     * @returns Promise that resolves with array of members
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["myzset", "1", "one", "2", "two", "3", "three"]);
     * const members = await redis.zrevrangebyscore("myzset", 2, 1);
     * // Returns: ["two", "one"]
     * ```
     */
    zrevrangebyscore(key: RedisClient.KeyLike, max: string | number, min: string | number): Promise<string[]>;

    /**
     * Return members in a sorted set with scores within a given range, ordered from high to low, with scores
     *
     * @param key The sorted set key
     * @param max Maximum score
     * @param min Minimum score
     * @param withscores The "WITHSCORES" keyword to return scores along with members
     * @returns Promise that resolves with array of [member, score] pairs
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["myzset", "1", "one", "2", "two", "3", "three"]);
     * const result = await redis.zrevrangebyscore("myzset", 2, 1, "WITHSCORES");
     * // Returns: [["two", 2], ["one", 1]]
     * ```
     */
    zrevrangebyscore(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      withscores: "WITHSCORES",
    ): Promise<[string, number][]>;

    /**
     * Return members in a sorted set with scores within a given range, ordered from high to low, with pagination
     *
     * @param key The sorted set key
     * @param max Maximum score
     * @param min Minimum score
     * @param limit The "LIMIT" keyword
     * @param offset The number of elements to skip
     * @param count The maximum number of elements to return
     * @returns Promise that resolves with array of members
     */
    zrevrangebyscore(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      limit: "LIMIT",
      offset: number,
      count: number,
    ): Promise<string[]>;

    /**
     * Return members in a sorted set with scores within a given range, ordered from high to low, with pagination and scores
     *
     * @param key The sorted set key
     * @param max Maximum score
     * @param min Minimum score
     * @param limit The "LIMIT" keyword
     * @param offset The number of elements to skip
     * @param count The maximum number of elements to return
     * @param withscores The "WITHSCORES" keyword
     * @returns Promise that resolves with array of [member, score] pairs
     */
    zrevrangebyscore(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      limit: "LIMIT",
      offset: number,
      count: number,
      withscores: "WITHSCORES",
    ): Promise<[string, number][]>;

    /**
     * Return members in a sorted set with scores within a given range, ordered from high to low, with options
     *
     * @param key The sorted set key
     * @param max Maximum score
     * @param min Minimum score
     * @param options Additional options (WITHSCORES, LIMIT offset count)
     * @returns Promise that resolves with array of members (and scores if WITHSCORES is used)
     */
    zrevrangebyscore(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      ...options: (string | number)[]
    ): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrevrangebyscore<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      withscores: "WITHSCORES",
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrevrangebyscore<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      ...args: [
        ...args: (RedisClient.KeyLike | number)[],
        withscores: "WITHSCORES",
        options: RedisClient.ReplyOptions<B>,
      ]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrevrangebyscore<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zrevrangebyscore(
      key: RedisClient.KeyLike,
      max: string | number,
      min: string | number,
      ...options: (string | number)[]
    ): Promise<string[]>;

    /**
     * Return members in a sorted set within a lexicographical range, ordered from high to low
     *
     * All members in a sorted set must have the same score for this command to work correctly.
     * The max and min arguments have the same meaning as in ZRANGEBYLEX, but in reverse order.
     *
     * Use "[" for inclusive bounds and "(" for exclusive bounds. Use "-" for negative infinity and "+" for positive infinity.
     *
     * @param key The sorted set key
     * @param max The maximum lexicographical value (inclusive with "[", exclusive with "(")
     * @param min The minimum lexicographical value (inclusive with "[", exclusive with "(")
     * @param options Optional LIMIT clause: ["LIMIT", offset, count]
     * @returns Promise that resolves with an array of members in reverse lexicographical order
     *
     * @example
     * ```ts
     * // Add members with same score
     * await redis.send("ZADD", ["myzset", "0", "a", "0", "b", "0", "c", "0", "d"]);
     *
     * // Get range from highest to lowest
     * const members = await redis.zrevrangebylex("myzset", "[d", "[b");
     * console.log(members); // ["d", "c", "b"]
     *
     * // With LIMIT
     * const limited = await redis.zrevrangebylex("myzset", "+", "-", "LIMIT", "0", "2");
     * console.log(limited); // ["d", "c"] (first 2 members)
     * ```
     */
    zrevrangebylex(
      key: RedisClient.KeyLike,
      max: string,
      min: string,
      ...options: (string | number)[]
    ): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zrevrangebylex<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      max: RedisClient.KeyLike,
      min: RedisClient.KeyLike,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zrevrangebylex(
      key: RedisClient.KeyLike,
      max: string,
      min: string,
      ...options: (string | number)[]
    ): Promise<string[]>;

    /**
     * Store a range of members from a sorted set into a destination key
     *
     * This command is like ZRANGE but stores the result in a destination key instead of returning it.
     * Supports all the same options as ZRANGE including BYSCORE, BYLEX, REV, and LIMIT.
     *
     * @param destination The destination key to store results
     * @param source The source sorted set key
     * @param start The starting index or score
     * @param stop The ending index or score
     * @param options Optional flags: ["BYSCORE"], ["BYLEX"], ["REV"], ["LIMIT", offset, count]
     * @returns Promise that resolves with the number of elements in the resulting sorted set
     *
     * @example
     * ```ts
     * // Add members to source set
     * await redis.send("ZADD", ["source", "1", "one", "2", "two", "3", "three"]);
     *
     * // Store range by rank
     * const count1 = await redis.zrangestore("dest1", "source", 0, 1);
     * console.log(count1); // 2
     *
     * // Store range by score
     * const count2 = await redis.zrangestore("dest2", "source", "1", "2", "BYSCORE");
     * console.log(count2); // 2
     *
     * // Store in reverse order with limit
     * const count3 = await redis.zrangestore("dest3", "source", "3", "1", "BYSCORE", "REV", "LIMIT", "0", "2");
     * console.log(count3); // 2
     * ```
     */
    zrangestore(
      destination: RedisClient.KeyLike,
      source: RedisClient.KeyLike,
      start: string | number,
      stop: string | number,
      ...options: (string | number)[]
    ): Promise<number>;

    /**
     * Determine the index of a member in a sorted set
     * @param key The sorted set key
     * @param member The member to find
     * @returns Promise that resolves with the rank (index) of the member, or null if the member doesn't exist
     */
    zrank(key: RedisClient.KeyLike, member: RedisClient.KeyLike | number): Promise<number | null>;

    /**
     * Determine the index of a member in a sorted set with score
     * @param key The sorted set key
     * @param member The member to find
     * @param withscore "WITHSCORE" to include the score
     * @returns Promise that resolves with [rank, score] or null if the member doesn't exist
     */
    zrank(
      key: RedisClient.KeyLike,
      member: RedisClient.KeyLike | number,
      withscore: "WITHSCORE",
    ): Promise<[number, number] | null>;

    /**
     * Determine the index of a member in a sorted set, with scores ordered from high to low
     * @param key The sorted set key
     * @param member The member to find
     * @returns Promise that resolves with the rank (index) of the member, or null if the member doesn't exist
     */
    zrevrank(key: RedisClient.KeyLike, member: RedisClient.KeyLike | number): Promise<number | null>;

    /**
     * Determine the index of a member in a sorted set with score, with scores ordered from high to low
     * @param key The sorted set key
     * @param member The member to find
     * @param withscore "WITHSCORE" to include the score
     * @returns Promise that resolves with [rank, score] or null if the member doesn't exist
     */
    zrevrank(
      key: RedisClient.KeyLike,
      member: RedisClient.KeyLike | number,
      withscore: "WITHSCORE",
    ): Promise<[number, number] | null>;

    /**
     * Get the values of all specified keys
     * @param keys The keys to get
     * @returns Promise that resolves with an array of values, with null for
     * keys that don't exist
     */
    mget(...keys: RedisClient.KeyLike[]): Promise<(string | null)[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    mget<B extends boolean | undefined>(
      ...args: [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions<B>]
    ): Promise<(RedisClient.Data<B> | null)[]>;
    mget(...keys: RedisClient.KeyLike[]): Promise<(string | null)[]>;

    /**
     * Set multiple keys to multiple values atomically
     *
     * MSET replaces existing values, just as regular SET does. Use MSETNX if
     * you don't want to overwrite existing values.
     *
     * MSET is atomic: all given keys are set at once, so clients never see
     * some of the keys updated while others are unchanged.
     *
     * @param keyValuePairs Alternating keys and values (key1, value1, key2, value2, ...)
     * @returns Promise that resolves with "OK" on success
     *
     * @example
     * ```ts
     * await redis.mset("key1", "value1", "key2", "value2");
     * ```
     */
    mset(...keyValuePairs: (RedisClient.KeyLike | number)[]): Promise<"OK">;

    /**
     * Set multiple keys to multiple values, only if none of the keys exist
     *
     * MSETNX performs no operation at all if even a single key already exists.
     *
     * This lets you set several keys representing fields of a single logical
     * object and guarantee that either all of them or none are set.
     *
     * MSETNX is atomic: all given keys are set at once, so clients never see
     * some of the keys updated while others are unchanged.
     *
     * @param keyValuePairs Alternating keys and values (key1, value1, key2, value2, ...)
     * @returns Promise that resolves with 1 if all keys were set, 0 if no key was set
     *
     * @example
     * ```ts
     * // Returns 1 if keys don't exist
     * await redis.msetnx("key1", "value1", "key2", "value2");
     *
     * // Returns 0 if any key already exists
     * await redis.msetnx("key1", "newvalue", "key3", "value3");
     * ```
     */
    msetnx(...keyValuePairs: (RedisClient.KeyLike | number)[]): Promise<number>;

    /**
     * Count the number of set bits (population counting) in a string
     * @param key The key to count bits in
     * @returns Promise that resolves with the number of bits set to 1
     */
    bitcount(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Returns the bit value at offset in the string value stored at key
     * @param key The key containing the string value
     * @param offset The bit offset (zero-based)
     * @returns Promise that resolves with the bit value (0 or 1) at the specified offset
     */
    getbit(key: RedisClient.KeyLike, offset: number): Promise<number>;

    /**
     * Sets or clears the bit at offset in the string value stored at key
     * @param key The key to modify
     * @param offset The bit offset (zero-based)
     * @param value The bit value to set (0 or 1)
     * @returns Promise that resolves with the original bit value stored at offset
     */
    setbit(key: RedisClient.KeyLike, offset: number, value: 0 | 1): Promise<number>;

    /**
     * Get a substring of the string stored at a key
     * @param key The key to get the substring from
     * @param start The starting offset (can be negative to count from the end)
     * @param end The ending offset (can be negative to count from the end)
     * @returns Promise that resolves with the substring, or an empty string if the key doesn't exist
     */
    getrange(key: RedisClient.KeyLike, start: number, end: number): Promise<string>;
    /** With {@link RedisClient.ReplyOptions}. */
    getrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: number,
      end: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>>;
    getrange(key: RedisClient.KeyLike, start: number, end: number): Promise<string>;

    /**
     * Get a substring of the string stored at a key
     * @param key The key to retrieve from
     * @param start The starting offset
     * @param end The ending offset
     * @returns Promise that resolves with the substring value
     *
     * @deprecated Use {@link getrange} instead. SUBSTR is a deprecated Redis command.
     */
    substr(key: RedisClient.KeyLike, start: number, end: number): Promise<string>;
    /** With {@link RedisClient.ReplyOptions}. */
    substr<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: number,
      end: number,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>>;
    substr(key: RedisClient.KeyLike, start: number, end: number): Promise<string>;

    /**
     * Overwrite part of a string at key starting at the specified offset
     * @param key The key to modify
     * @param offset The offset at which to start overwriting (zero-based)
     * @param value The string value to write at the offset
     * @returns Promise that resolves with the length of the string after modification
     */
    setrange(key: RedisClient.KeyLike, offset: number, value: RedisClient.KeyLike | number): Promise<number>;

    /**
     * Return a serialized version of the value stored at the specified key
     * @param key The key to dump
     * @returns Promise that resolves with the serialized value, or null if the
     * key doesn't exist
     *
     * @example
     * ```ts
     * await redis.send("RESTORE", ["copy", 0, (await redis.dump("key"))!]);
     * ```
     */
    dump(key: RedisClient.KeyLike): Promise<Buffer<ArrayBuffer> | null>;

    /**
     * Get the expiration time of a key as a UNIX timestamp in seconds
     *
     * @param key The key to check
     * @returns Promise that resolves with the timestamp, or -1 if the key has
     * no expiration, or -2 if the key doesn't exist
     */
    expiretime(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Get the value of a key and delete the key
     *
     * @param key The key to get and delete
     * @returns Promise that resolves with the value of the key, or null if the
     * key doesn't exist
     */
    getdel(key: RedisClient.KeyLike): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    getdel<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B> | null>;
    getdel(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Get the value of a key and optionally set its expiration
     *
     * @param key The key to get
     * @returns Promise that resolves with the value of the key, or null if the
     * key doesn't exist
     */
    getex(key: RedisClient.KeyLike): Promise<string | null>;

    /**
     * Get the value of a key and set its expiration in seconds
     *
     * @param key The key to get
     * @param ex Set the specified expire time, in seconds
     * @param seconds The number of seconds until expiration
     * @returns Promise that resolves with the value of the key, or null if the
     * key doesn't exist
     */
    getex(key: RedisClient.KeyLike, ex: "EX", seconds: number): Promise<string | null>;

    /**
     * Get the value of a key and set its expiration in milliseconds
     * @param key The key to get
     * @param px Set the specified expire time, in milliseconds
     * @param milliseconds The number of milliseconds until expiration
     * @returns Promise that resolves with the value of the key, or null if the key doesn't exist
     */
    getex(key: RedisClient.KeyLike, px: "PX", milliseconds: number): Promise<string | null>;

    /**
     * Get the value of a key and set its expiration at a specific Unix timestamp in seconds
     *
     * @param key The key to get
     * @param exat Set the specified Unix time at which the key will expire, in seconds
     * @param timestampSeconds The Unix timestamp in seconds
     * @returns Promise that resolves with the value of the key, or null if the key doesn't exist
     */
    getex(key: RedisClient.KeyLike, exat: "EXAT", timestampSeconds: number): Promise<string | null>;

    /**
     * Get the value of a key and set its expiration at a specific Unix timestamp in milliseconds
     *
     * @param key The key to get
     * @param pxat Set the specified Unix time at which the key will expire, in milliseconds
     * @param timestampMilliseconds The Unix timestamp in milliseconds
     * @returns Promise that resolves with the value of the key, or null if the key doesn't exist
     */
    getex(key: RedisClient.KeyLike, pxat: "PXAT", timestampMilliseconds: number): Promise<string | null>;

    /**
     * Get the value of a key and remove its expiration
     *
     * @param key The key to get
     * @param persist Remove the expiration from the key
     * @returns Promise that resolves with the value of the key, or null if the key doesn't exist
     */
    getex(key: RedisClient.KeyLike, persist: "PERSIST"): Promise<string | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    getex<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B> | null>;
    getex(key: RedisClient.KeyLike, persist: "PERSIST"): Promise<string | null>;

    /**
     *  Ping the server
     *  @returns Promise that resolves with "PONG" if the server is reachable, or throws an error if the server is not reachable
     */
    ping(): Promise<"PONG">;

    /**
     *  Ping the server with a message
     *
     *  @param message The message to send to the server
     *  @returns Promise that resolves with the message if the server is reachable, or throws an error if the server is not reachable
     */
    ping(message: RedisClient.KeyLike): Promise<string>;
    /** With {@link RedisClient.ReplyOptions}. */
    ping<B extends boolean | undefined>(
      message: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>>;
    ping(message: RedisClient.KeyLike): Promise<string>;

    /**
     * Publish a message to a Redis channel.
     *
     * @param channel The channel to publish to.
     * @param message The message to publish.
     *
     * @returns The number of clients that received the message. In a cluster,
     * this is the total number of clients in the same node.
     */
    publish(channel: string, message: RedisClient.KeyLike | ArrayBufferLike | number): Promise<number>;

    /**
     * Inspect the state of the Pub/Sub system
     * @param subcommand CHANNELS, NUMPAT, NUMSUB, SHARDCHANNELS, SHARDNUMSUB
     * @param args Subcommand arguments
     * @returns Promise that resolves with the subcommand's result
     */
    pubsub(
      subcommand: string,
      ...args: RedisClient.KeyLike[] | [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Subscribe to a Redis channel.
     *
     * Subscribing moves the channel to a dedicated subscription state which
     * prevents most other commands from being executed until unsubscribed. Only
     * {@link ping `.ping()`}, {@link pubsub `.pubsub()`}, {@link client `.client()`},
     * {@link send `.send()`}, {@link subscribe `.subscribe()`},
     * {@link unsubscribe `.unsubscribe()`}, {@link psubscribe `.psubscribe()`}
     * and {@link punsubscribe `.punsubscribe()`} can be called while subscribed.
     * The client leaves the subscription state when the server acknowledges an
     * unsubscription and no channel and no pattern has a listener.
     *
     * @param channel The channel to subscribe to.
     * @param listener The listener to call when a message is received on the
     * channel. The listener receives the message as the first argument and
     * the channel as the second.
     *
     * @example
     * ```ts
     * await client.subscribe("my-channel", (message, channel) => {
     *   console.log(`Received message on ${channel}: ${message}`);
     * });
     * ```
     */
    subscribe(channel: string, listener: RedisClient.StringPubSubListener): Promise<number>;

    /**
     * Subscribe to multiple Redis channels.
     *
     * Subscribing moves the channels to a dedicated subscription state in which
     * only a limited set of commands can be executed.
     *
     * @param channels An array of channels to subscribe to.
     * @param listener The listener to call when a message is received on any of
     * the subscribed channels. The listener receives the message as the
     * first argument and the channel as the second.
     */
    subscribe(channels: string[], listener: RedisClient.StringPubSubListener): Promise<number>;

    /**
     * Unsubscribe from a single Redis channel.
     *
     * Once no channel and no pattern has a listener, the client leaves the
     * subscription state. For further details on the subscription state, see
     * {@link subscribe `.subscribe()`}.
     *
     * @param channel The channel to unsubscribe from.
     */
    unsubscribe(channel: string): Promise<void>;

    /**
     * Remove a listener from a given Redis channel.
     *
     * Once no channel and no pattern has a listener, the client leaves the
     * subscription state. For further details on the subscription state, see
     * {@link subscribe `.subscribe()`}.
     *
     * @param channel The channel to unsubscribe from.
     * @param listener The listener to remove. This is tested against
     * referential equality so you must pass the exact same listener instance as
     * when subscribing.
     */
    unsubscribe(channel: string, listener: RedisClient.StringPubSubListener): Promise<void>;

    /**
     * Unsubscribe from all registered Redis channels.
     *
     * Once no channel and no pattern has a listener, the client leaves the
     * subscription state. For further details on the subscription state, see
     * {@link subscribe `.subscribe()`}.
     */
    unsubscribe(): Promise<void>;

    /**
     * Unsubscribe from multiple Redis channels.
     *
     * Once no channel and no pattern has a listener, the client leaves the
     * subscription state. For further details on the subscription state, see
     * {@link subscribe `.subscribe()`}.
     *
     * @param channels An array of channels to unsubscribe from.
     */
    unsubscribe(channels: string[]): Promise<void>;

    /**
     * Subscribe to every channel whose name matches a glob-style pattern.
     *
     * In a pattern `?` matches one character, `*` matches any number of
     * characters and `[ab]` matches one of the characters listed. The server
     * matches: a message on a channel that matches two patterns reaches the
     * listeners of both, and a listener of {@link subscribe `.subscribe()`} for
     * that channel gets the message as well.
     *
     * The client enters the subscription state of
     * {@link subscribe `.subscribe()`}. After a reconnect the client does not
     * subscribe to the pattern again.
     *
     * @param pattern The pattern to subscribe to.
     * @param listener The listener to call for a message on a channel that
     * matches. It receives the message, the channel and the pattern.
     *
     * @example
     * ```ts
     * await client.psubscribe("news.*", (message, channel, pattern) => {
     *   console.log(`Received message on ${channel} (${pattern}): ${message}`);
     * });
     * ```
     */
    psubscribe(pattern: string, listener: RedisClient.StringPatternPubSubListener): Promise<void>;

    /**
     * Subscribe to several patterns with one listener.
     *
     * @param patterns The patterns to subscribe to.
     * @param listener The listener to call for a message on a channel that
     * matches one of the patterns. It receives the message, the channel and the
     * pattern.
     */
    psubscribe(patterns: string[], listener: RedisClient.StringPatternPubSubListener): Promise<void>;

    /**
     * Unsubscribe from a pattern and remove its listeners.
     *
     * Once no channel and no pattern has a listener, the client leaves the
     * subscription state. For further details on the subscription state, see
     * {@link subscribe `.subscribe()`}.
     *
     * @param pattern The pattern to unsubscribe from.
     */
    punsubscribe(pattern: string): Promise<void>;

    /**
     * Remove one listener of a pattern.
     *
     * The client unsubscribes from the pattern when this was its last listener.
     *
     * @param pattern The pattern that the listener was subscribed to.
     * @param listener The listener to remove. This is tested against
     * referential equality so you must pass the exact same listener instance as
     * when subscribing.
     */
    punsubscribe(pattern: string, listener: RedisClient.StringPatternPubSubListener): Promise<void>;

    /**
     * Unsubscribe from every pattern and remove the listeners of all of them.
     *
     * The channels of {@link subscribe `.subscribe()`} stay subscribed to.
     */
    punsubscribe(): Promise<void>;

    /**
     * Unsubscribe from several patterns and remove their listeners.
     *
     * @param patterns The patterns to unsubscribe from.
     */
    punsubscribe(patterns: string[]): Promise<void>;

    /**
     * Create a new RedisClient instance with the same configuration as the
     * current instance.
     *
     * Opens a new connection to the Redis server, on the database of the URL.
     */
    duplicate(): Promise<RedisClient>;

    /**
     * Copy the value stored at the source key to the destination key
     *
     * By default, the destination key is created in the logical database used
     * by the connection. The REPLACE option removes the destination key before
     * copying the value to it.
     *
     * @param source The source key to copy from
     * @param destination The destination key to copy to
     * @returns Promise that resolves with 1 if the key was copied, 0 if not
     *
     * @example
     * ```ts
     * await redis.set("mykey", "Hello");
     * await redis.copy("mykey", "myotherkey");
     * console.log(await redis.get("myotherkey")); // "Hello"
     * ```
     */
    copy(source: RedisClient.KeyLike, destination: RedisClient.KeyLike): Promise<number>;

    /**
     * Copy the value stored at the source key to the destination key, optionally replacing it
     *
     * The REPLACE option removes the destination key before copying the value to it.
     *
     * @param source The source key to copy from
     * @param destination The destination key to copy to
     * @param replace "REPLACE" - Remove the destination key before copying
     * @returns Promise that resolves with 1 if the key was copied, 0 if not
     *
     * @example
     * ```ts
     * await redis.set("mykey", "Hello");
     * await redis.set("myotherkey", "World");
     * await redis.copy("mykey", "myotherkey", "REPLACE");
     * console.log(await redis.get("myotherkey")); // "Hello"
     * ```
     */
    copy(source: RedisClient.KeyLike, destination: RedisClient.KeyLike, replace: "REPLACE"): Promise<number>;

    /**
     * Asynchronously delete one or more keys
     *
     * Like DEL, UNLINK removes the specified keys and ignores keys that don't
     * exist. Unlike DEL, it reclaims the memory in a different thread, so it
     * does not block. Use it when deleting large values or many keys.
     *
     * @param keys The keys to delete
     * @returns Promise that resolves with the number of keys that were unlinked
     *
     * @example
     * ```ts
     * await redis.set("key1", "Hello");
     * await redis.set("key2", "World");
     * const count = await redis.unlink("key1", "key2", "key3");
     * console.log(count); // 2
     * ```
     */
    unlink(...keys: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Alters the last access time of one or more keys
     *
     * A key is ignored if it does not exist.
     *
     * This command is useful in conjunction with maxmemory-policy
     * allkeys-lru / volatile-lru to change the last access time of keys for
     * eviction purposes.
     *
     * @param keys One or more keys to touch
     * @returns Promise that resolves with the number of keys that were touched
     *
     * @example
     * ```ts
     * await redis.set("key1", "Hello");
     * await redis.set("key2", "World");
     * const touched = await redis.touch("key1", "key2", "key3");
     * console.log(touched); // 2 (key3 doesn't exist)
     * ```
     */
    touch(...keys: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Rename a key to a new key
     *
     * If newkey already exists, it is overwritten. If key does not exist, an
     * error is returned.
     *
     * @param key The key to rename
     * @param newkey The new key name
     * @returns Promise that resolves with "OK" on success
     *
     * @example
     * ```ts
     * await redis.set("mykey", "Hello");
     * await redis.rename("mykey", "myotherkey");
     * const value = await redis.get("myotherkey"); // "Hello"
     * const oldValue = await redis.get("mykey"); // null
     * ```
     */
    rename(key: RedisClient.KeyLike, newkey: RedisClient.KeyLike): Promise<"OK">;

    /**
     * Rename a key to a new key only if the new key does not exist
     *
     * If key does not exist, an error is returned.
     *
     * @param key The key to rename
     * @param newkey The new key name
     * @returns Promise that resolves with 1 if the key was renamed, 0 if newkey already exists
     *
     * @example
     * ```ts
     * await redis.set("mykey", "Hello");
     * await redis.renamenx("mykey", "myotherkey"); // Returns 1
     * await redis.set("mykey2", "World");
     * await redis.renamenx("mykey2", "myotherkey"); // Returns 0 (myotherkey exists)
     * ```
     */
    renamenx(key: RedisClient.KeyLike, newkey: RedisClient.KeyLike): Promise<number>;

    /**
     * Compute the difference between sorted sets with scores
     *
     * @param numkeys The number of sorted set keys
     * @param keys The sorted set keys followed by "WITHSCORES"
     * @returns Promise that resolves with an array of [member, score] pairs
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["zset1", "1", "one", "2", "two", "3", "three"]);
     * await redis.send("ZADD", ["zset2", "1", "one", "2", "two"]);
     * const diff = await redis.zdiff(2, "zset1", "zset2", "WITHSCORES");
     * console.log(diff); // [["three", 3]]
     * ```
     */
    zdiff(
      numkeys: number,
      ...args: [...keys: RedisClient.KeyLike[], withscores: "WITHSCORES"]
    ): Promise<[string, number][]>;

    /**
     * Compute the difference between the first sorted set and all successive sorted sets
     *
     * Returns the members of the sorted set resulting from the difference between the first
     * sorted set and all the successive sorted sets. The first key is the only one used to
     * compute the members of the difference.
     *
     * @param numkeys The number of sorted set keys
     * @param keys The sorted set keys to compare
     * @returns Promise that resolves with an array of members
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["zset1", "1", "one", "2", "two", "3", "three"]);
     * await redis.send("ZADD", ["zset2", "1", "one", "2", "two"]);
     * const diff = await redis.zdiff(2, "zset1", "zset2");
     * console.log(diff); // ["three"]
     * ```
     */
    zdiff(numkeys: number, ...keys: RedisClient.KeyLike[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zdiff<B extends boolean | undefined>(
      numkeys: number,
      ...args: [...args: RedisClient.KeyLike[], withscores: "WITHSCORES", options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zdiff<B extends boolean | undefined>(
      numkeys: number,
      ...args: [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zdiff(numkeys: number, ...keys: RedisClient.KeyLike[]): Promise<string[]>;

    /**
     * Compute the difference between sorted sets and store the result
     *
     * Computes the difference between the first and all successive sorted sets given by the
     * specified keys and stores the result in destination. Keys that do not exist are
     * considered to be empty sets.
     *
     * @param destination The destination key to store the result
     * @param numkeys The number of input sorted set keys
     * @param keys The sorted set keys to compare
     * @returns Promise that resolves with the number of elements in the resulting sorted set
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["zset1", "1", "one", "2", "two", "3", "three"]);
     * await redis.send("ZADD", ["zset2", "1", "one"]);
     * const count = await redis.zdiffstore("out", 2, "zset1", "zset2");
     * console.log(count); // 2 (two, three)
     * ```
     */
    zdiffstore(destination: RedisClient.KeyLike, numkeys: number, ...keys: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Compute the intersection of multiple sorted sets
     *
     * Returns the members of the set resulting from the intersection of all the given sorted sets.
     * Keys that do not exist are considered to be empty sets.
     *
     * By default, the resulting score of each member is the sum of its scores in the sorted sets where it exists.
     *
     * Options:
     * - WEIGHTS: Multiply the score of each member in the corresponding sorted set by the given weight before aggregation
     * - AGGREGATE SUM|MIN|MAX: Specify how the scores are aggregated (default: SUM)
     * - WITHSCORES: Return the scores along with the members
     *
     * @param numkeys The number of input keys (sorted sets)
     * @param keys The sorted set keys to intersect
     * @returns Promise that resolves with an array of members (or [member, score] pairs if WITHSCORES)
     *
     * @example
     * ```ts
     * // Set up sorted sets
     * await redis.zadd("zset1", "1", "a", "2", "b", "3", "c");
     * await redis.zadd("zset2", "1", "b", "2", "c", "3", "d");
     *
     * // Basic intersection - returns members that exist in all sets
     * const result1 = await redis.zinter(2, "zset1", "zset2");
     * // Returns: ["b", "c"]
     *
     * // With scores (sum by default)
     * const result2 = await redis.zinter(2, "zset1", "zset2", "WITHSCORES");
     * // Returns: [["b", 3], ["c", 5]] (b: 2+1=3, c: 3+2=5)
     *
     * // With weights
     * const result3 = await redis.zinter(2, "zset1", "zset2", "WEIGHTS", "2", "3", "WITHSCORES");
     * // Returns: [["b", 7], ["c", 12]] (b: 2*2+1*3=7, c: 3*2+2*3=12)
     *
     * // With MIN aggregation
     * const result4 = await redis.zinter(2, "zset1", "zset2", "AGGREGATE", "MIN", "WITHSCORES");
     * // Returns: [["b", 1], ["c", 2]] (minimum scores)
     * ```
     */
    zinter(
      numkeys: number,
      ...args: [...args: (string | number)[], withscores: "WITHSCORES"]
    ): Promise<[string, number][]>;

    /**
     * Compute the intersection of multiple sorted sets
     *
     * Returns the members of the set resulting from the intersection of all the given sorted sets.
     * Keys that do not exist are considered to be empty sets.
     *
     * By default, the resulting score of each member is the sum of its scores in the sorted sets where it exists.
     *
     * Options:
     * - WEIGHTS: Multiply the score of each member in the corresponding sorted set by the given weight before aggregation
     * - AGGREGATE SUM|MIN|MAX: Specify how the scores are aggregated (default: SUM)
     * - WITHSCORES: Return the scores along with the members
     *
     * @param numkeys The number of input keys (sorted sets)
     * @param keys The sorted set keys to intersect
     * @returns Promise that resolves with an array of members (or [member, score] pairs if WITHSCORES)
     *
     * @example
     * ```ts
     * // Set up sorted sets
     * await redis.zadd("zset1", "1", "a", "2", "b", "3", "c");
     * await redis.zadd("zset2", "1", "b", "2", "c", "3", "d");
     *
     * // Basic intersection - returns members that exist in all sets
     * const result1 = await redis.zinter(2, "zset1", "zset2");
     * // Returns: ["b", "c"]
     *
     * // With scores (sum by default)
     * const result2 = await redis.zinter(2, "zset1", "zset2", "WITHSCORES");
     * // Returns: [["b", 3], ["c", 5]] (b: 2+1=3, c: 3+2=5)
     *
     * // With weights
     * const result3 = await redis.zinter(2, "zset1", "zset2", "WEIGHTS", "2", "3", "WITHSCORES");
     * // Returns: [["b", 7], ["c", 12]] (b: 2*2+1*3=7, c: 3*2+2*3=12)
     *
     * // With MIN aggregation
     * const result4 = await redis.zinter(2, "zset1", "zset2", "AGGREGATE", "MIN", "WITHSCORES");
     * // Returns: [["b", 1], ["c", 2]] (minimum scores)
     * ```
     */
    zinter(numkeys: number, ...args: (string | number)[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zinter<B extends boolean | undefined>(
      numkeys: number,
      ...args: [
        ...args: (RedisClient.KeyLike | number)[],
        withscores: "WITHSCORES",
        options: RedisClient.ReplyOptions<B>,
      ]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zinter<B extends boolean | undefined>(
      numkeys: number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zinter(numkeys: number, ...args: (string | number)[]): Promise<string[]>;

    /**
     * Count the number of members in the intersection of multiple sorted sets
     *
     * Computes the cardinality of the intersection of the sorted sets at the specified keys.
     * The intersection includes only elements that exist in all of the given sorted sets.
     *
     * When a LIMIT is provided, the command stops counting once the limit is reached, which
     * is useful for performance when you only need to know if the cardinality exceeds a
     * certain threshold.
     *
     * @param numkeys The number of sorted set keys
     * @param keys The sorted set keys to intersect
     * @returns Promise that resolves with the number of elements in the intersection
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["zset1", "1", "one", "2", "two", "3", "three"]);
     * await redis.send("ZADD", ["zset2", "1", "one", "2", "two", "4", "four"]);
     * const count = await redis.zintercard(2, "zset1", "zset2");
     * console.log(count); // 2 (one, two)
     * ```
     */
    zintercard(numkeys: number, ...keys: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Count the number of members in the intersection with a limit
     *
     * @param numkeys The number of sorted set keys
     * @param keys The sorted set keys followed by "LIMIT" and limit value
     * @returns Promise that resolves with the number of elements (up to limit)
     *
     * @example
     * ```ts
     * await redis.send("ZADD", ["zset1", "1", "a", "2", "b", "3", "c"]);
     * await redis.send("ZADD", ["zset2", "1", "a", "2", "b", "3", "c"]);
     * const count = await redis.zintercard(2, "zset1", "zset2", "LIMIT", 2);
     * console.log(count); // 2 (stopped at limit)
     * ```
     */
    zintercard(numkeys: number, ...args: (RedisClient.KeyLike | "LIMIT" | number)[]): Promise<number>;

    /**
     * Compute the intersection of multiple sorted sets and store in destination
     *
     * This command is similar to ZINTER, but instead of returning the result, it stores it in the destination key.
     * If the destination key already exists, it is overwritten.
     *
     * Options:
     * - WEIGHTS: Multiply the score of each member in the corresponding sorted set by the given weight before aggregation
     * - AGGREGATE SUM|MIN|MAX: Specify how the scores are aggregated (default: SUM)
     *
     * @param destination The destination key to store the result
     * @param numkeys The number of input keys (sorted sets)
     * @param keys The sorted set keys to intersect and optional WEIGHTS/AGGREGATE options
     * @returns Promise that resolves with the number of elements in the resulting sorted set
     *
     * @example
     * ```ts
     * // Set up sorted sets
     * await redis.zadd("zset1", "1", "a", "2", "b", "3", "c");
     * await redis.zadd("zset2", "1", "b", "2", "c", "3", "d");
     *
     * // Basic intersection store
     * const count1 = await redis.zinterstore("out", 2, "zset1", "zset2");
     * // Returns: 2 (stored "b" and "c" in "out")
     *
     * // With weights
     * const count2 = await redis.zinterstore("out2", 2, "zset1", "zset2", "WEIGHTS", "2", "3");
     * // Returns: 2
     *
     * // With MAX aggregation
     * const count3 = await redis.zinterstore("out3", 2, "zset1", "zset2", "AGGREGATE", "MAX");
     * // Returns: 2 (stores maximum scores)
     * ```
     */
    zinterstore(destination: RedisClient.KeyLike, numkeys: number, ...args: (string | number)[]): Promise<number>;

    /**
     * Compute the union of multiple sorted sets
     *
     * For every element that appears in at least one of the input sorted sets, the output contains that element.
     *
     * Options:
     * - WEIGHTS: Multiply the score of each member in the corresponding sorted set by the given weight before aggregation
     * - AGGREGATE SUM|MIN|MAX: Specify how the scores are aggregated (default: SUM)
     * - WITHSCORES: Include scores in the result
     *
     * @param numkeys The number of input keys (sorted sets)
     * @param keys The sorted set keys to union and optional WEIGHTS/AGGREGATE/WITHSCORES options
     * @returns Promise that resolves with an array of members (or members with scores if WITHSCORES is used)
     *
     * @example
     * ```ts
     * // Set up sorted sets
     * await redis.zadd("zset1", "1", "a", "2", "b", "3", "c");
     * await redis.zadd("zset2", "4", "b", "5", "c", "6", "d");
     *
     * // Basic union
     * const members1 = await redis.zunion(2, "zset1", "zset2");
     * // Returns: ["a", "b", "d", "c"]
     *
     * // With weights
     * const members2 = await redis.zunion(2, "zset1", "zset2", "WEIGHTS", "2", "3");
     * // Returns: ["a", "b", "d", "c"] with calculated scores
     *
     * // With MIN aggregation
     * const members3 = await redis.zunion(2, "zset1", "zset2", "AGGREGATE", "MIN");
     * // Returns: ["a", "b", "c", "d"] with minimum scores
     *
     * // With scores
     * const withScores = await redis.zunion(2, "zset1", "zset2", "WITHSCORES");
     * // Returns: [["a", 1], ["b", 6], ["d", 6], ["c", 8]]
     * ```
     */
    zunion(
      numkeys: number,
      ...args: [...args: (string | number)[], withscores: "WITHSCORES"]
    ): Promise<[string, number][]>;

    /**
     * Compute the union of multiple sorted sets
     *
     * For every element that appears in at least one of the input sorted sets, the output contains that element.
     *
     * Options:
     * - WEIGHTS: Multiply the score of each member in the corresponding sorted set by the given weight before aggregation
     * - AGGREGATE SUM|MIN|MAX: Specify how the scores are aggregated (default: SUM)
     * - WITHSCORES: Include scores in the result
     *
     * @param numkeys The number of input keys (sorted sets)
     * @param keys The sorted set keys to union and optional WEIGHTS/AGGREGATE/WITHSCORES options
     * @returns Promise that resolves with an array of members (or members with scores if WITHSCORES is used)
     *
     * @example
     * ```ts
     * // Set up sorted sets
     * await redis.zadd("zset1", "1", "a", "2", "b", "3", "c");
     * await redis.zadd("zset2", "4", "b", "5", "c", "6", "d");
     *
     * // Basic union
     * const members1 = await redis.zunion(2, "zset1", "zset2");
     * // Returns: ["a", "b", "d", "c"]
     *
     * // With weights
     * const members2 = await redis.zunion(2, "zset1", "zset2", "WEIGHTS", "2", "3");
     * // Returns: ["a", "b", "d", "c"] with calculated scores
     *
     * // With MIN aggregation
     * const members3 = await redis.zunion(2, "zset1", "zset2", "AGGREGATE", "MIN");
     * // Returns: ["a", "b", "c", "d"] with minimum scores
     *
     * // With scores
     * const withScores = await redis.zunion(2, "zset1", "zset2", "WITHSCORES");
     * // Returns: [["a", 1], ["b", 6], ["d", 6], ["c", 8]]
     * ```
     */
    zunion(numkeys: number, ...args: (string | number)[]): Promise<string[]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zunion<B extends boolean | undefined>(
      numkeys: number,
      ...args: [
        ...args: (RedisClient.KeyLike | number)[],
        withscores: "WITHSCORES",
        options: RedisClient.ReplyOptions<B>,
      ]
    ): Promise<[RedisClient.Data<B>, number][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    zunion<B extends boolean | undefined>(
      numkeys: number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<RedisClient.Data<B>[]>;
    zunion(numkeys: number, ...args: (string | number)[]): Promise<string[]>;

    /**
     * Compute the union of multiple sorted sets and store in destination
     *
     * This command is similar to ZUNION, but instead of returning the result, it stores it in the destination key.
     * If the destination key already exists, it is overwritten.
     *
     * Options:
     * - WEIGHTS: Multiply the score of each member in the corresponding sorted set by the given weight before aggregation
     * - AGGREGATE SUM|MIN|MAX: Specify how the scores are aggregated (default: SUM)
     *
     * @param destination The destination key to store the result
     * @param numkeys The number of input keys (sorted sets)
     * @param keys The sorted set keys to union and optional WEIGHTS/AGGREGATE options
     * @returns Promise that resolves with the number of elements in the resulting sorted set
     *
     * @example
     * ```ts
     * // Set up sorted sets
     * await redis.zadd("zset1", "1", "a", "2", "b", "3", "c");
     * await redis.zadd("zset2", "4", "b", "5", "c", "6", "d");
     *
     * // Basic union store
     * const count1 = await redis.zunionstore("out", 2, "zset1", "zset2");
     * // Returns: 4 (stored "a", "b", "c", "d" in "out")
     *
     * // With weights
     * const count2 = await redis.zunionstore("out2", 2, "zset1", "zset2", "WEIGHTS", "2", "3");
     * // Returns: 4
     *
     * // With MAX aggregation
     * const count3 = await redis.zunionstore("out3", 2, "zset1", "zset2", "AGGREGATE", "MAX");
     * // Returns: 4 (stores maximum scores)
     * ```
     */
    zunionstore(destination: RedisClient.KeyLike, numkeys: number, ...args: (string | number)[]): Promise<number>;

    /**
     * Remove and return members with scores from one or more sorted sets.
     * Pops from the first non-empty sorted set.
     *
     * @example
     * ```ts
     * // Pop lowest score from one set
     * const result1 = await redis.zmpop(1, "myzset", "MIN");
     * // Returns: ["myzset", [["member1", 1]]]
     *
     * // Pop highest score from multiple sets
     * const result2 = await redis.zmpop(2, "zset1", "zset2", "MAX");
     * // Returns: ["zset1", [["member5", 5]]] (pops from first non-empty)
     *
     * // Pop multiple members
     * const result3 = await redis.zmpop(1, "myzset", "MIN", "COUNT", 3);
     * // Returns: ["myzset", [["member1", 1], ["member2", 2], ["member3", 3]]]
     *
     * // Empty set returns null
     * const result4 = await redis.zmpop(1, "emptyset", "MIN");
     * // Returns: null
     * ```
     */
    zmpop(numkeys: number, ...args: (string | number)[]): Promise<[string, [string, number][]] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    zmpop<B extends boolean | undefined>(
      numkeys: number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, [RedisClient.Data<B>, number][]] | null>;
    zmpop(numkeys: number, ...args: (string | number)[]): Promise<[string, [string, number][]] | null>;

    /**
     * Blocking version of ZMPOP. Blocks until a member is available or timeout expires.
     *
     * @example
     * ```ts
     * // Block for 5 seconds waiting for a member
     * const result1 = await redis.bzmpop(5, 1, "myzset", "MIN");
     * // Returns: ["myzset", [["member1", 1]]] or null if timeout
     *
     * // Block indefinitely (timeout 0)
     * const result2 = await redis.bzmpop(0, 2, "zset1", "zset2", "MAX");
     * // Returns: ["zset1", [["member5", 5]]]
     *
     * // Block with COUNT option
     * const result3 = await redis.bzmpop(1, 1, "myzset", "MIN", "COUNT", 2);
     * // Returns: ["myzset", [["member1", 1], ["member2", 2]]] or null if timeout
     * ```
     */
    bzmpop(
      timeout: number,
      numkeys: number,
      ...args: (string | number)[]
    ): Promise<[string, [string, number][]] | null>;
    /** With {@link RedisClient.ReplyOptions}. */
    bzmpop<B extends boolean | undefined>(
      timeout: number,
      numkeys: number,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, [RedisClient.Data<B>, number][]] | null>;
    bzmpop(
      timeout: number,
      numkeys: number,
      ...args: (string | number)[]
    ): Promise<[string, [string, number][]] | null>;

    /**
     * Perform a bitwise NOT on a key and store the result in the destination key
     * @param operation The bitwise operation (NOT takes exactly one source key)
     * @param destkey The destination key to store the result
     * @param key The source key
     * @returns Promise that resolves with the size of the string stored in the destination key
     *
     * @example
     * ```ts
     * await redis.set("key1", "foobar");
     * await redis.bitop("NOT", "dest", "key1");
     * ```
     */
    bitop(operation: "NOT" | "not", destkey: RedisClient.KeyLike, key: RedisClient.KeyLike): Promise<number>;
    /**
     * Perform a bitwise operation between multiple keys and store the result in the destination key
     * @param operation The bitwise operation to perform: AND, OR, XOR, or (Redis 8.2+) DIFF, DIFF1, ANDOR, ONE
     * @param destkey The destination key to store the result
     * @param key The first source key
     * @param moreKeys Additional source keys
     * @returns Promise that resolves with the size of the string stored in the destination key
     *
     * @example
     * ```ts
     * await redis.set("key1", "foobar");
     * await redis.set("key2", "abcdef");
     * await redis.bitop("AND", "dest", "key1", "key2");
     * ```
     */
    bitop(
      operation:
        | "AND"
        | "OR"
        | "XOR"
        | "DIFF"
        | "DIFF1"
        | "ANDOR"
        | "ONE"
        | "and"
        | "or"
        | "xor"
        | "diff"
        | "diff1"
        | "andor"
        | "one",
      destkey: RedisClient.KeyLike,
      key: RedisClient.KeyLike,
      ...moreKeys: RedisClient.KeyLike[]
    ): Promise<number>;

    /**
     * Find the position of the first bit set to 1 or 0 in a string
     * @param key The key to search
     * @param bit The bit value to search for (0 or 1)
     * @param options Optional start, end, and index unit (BYTE or BIT)
     * @returns Promise that resolves with the position of the first bit, or -1 if not found
     *
     * @example
     * ```ts
     * await redis.set("mykey", Buffer.from([0xff, 0xf0, 0x00]));
     * await redis.bitpos("mykey", 0); // 12
     * await redis.bitpos("mykey", 1, 2); // -1
     * ```
     */
    bitpos(key: RedisClient.KeyLike, bit: 0 | 1, ...options: (string | number)[]): Promise<number>;

    /**
     * Perform arbitrary bitfield integer operations on strings
     * @param key The key to operate on
     * @param operations GET, SET, INCRBY, and OVERFLOW subcommands
     * @returns Promise that resolves with an array of results, one per subcommand
     *
     * @example
     * ```ts
     * await redis.bitfield("mykey", "SET", "u8", 0, 255, "GET", "u8", 0);
     * // [0, 255]
     * ```
     */
    bitfield(key: RedisClient.KeyLike, ...operations: (string | number)[]): Promise<(number | null)[]>;

    /**
     * Return the approximated cardinality of the set(s) observed by the HyperLogLog at key(s)
     * @param key The first HyperLogLog key
     * @param moreKeys Additional HyperLogLog keys (union cardinality)
     * @returns Promise that resolves with the approximated number of unique elements
     *
     * @example
     * ```ts
     * await redis.pfadd("hll", "a");
     * await redis.pfadd("hll", "b");
     * await redis.pfcount("hll"); // 2
     * ```
     */
    pfcount(key: RedisClient.KeyLike, ...moreKeys: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Merge multiple HyperLogLog values into a single one
     * @param destkey The destination key
     * @param sourcekeys The source HyperLogLog keys
     * @returns Promise that resolves with "OK"
     *
     * @example
     * ```ts
     * await redis.pfadd("hll1", "a");
     * await redis.pfadd("hll2", "b");
     * await redis.pfmerge("merged", "hll1", "hll2");
     * await redis.pfcount("merged"); // 2
     * ```
     */
    pfmerge(destkey: RedisClient.KeyLike, ...sourcekeys: RedisClient.KeyLike[]): Promise<"OK">;

    /**
     * Add one or more geospatial items to the specified key
     * @param key The key of the geo set
     * @param args Longitude, latitude, member triples (optionally preceded by NX/XX/CH)
     * @returns Promise that resolves with the number of elements added
     *
     * @example
     * ```ts
     * await redis.geoadd("Sicily", 13.361389, 38.115556, "Palermo");
     * await redis.geoadd("Sicily", 15.087269, 37.502669, "Catania");
     * ```
     */
    geoadd(key: RedisClient.KeyLike, ...args: (RedisClient.KeyLike | number)[]): Promise<number>;

    /**
     * Return the distance in meters between two members in the geospatial index
     * @param key The key of the geo set
     * @param member1 The first member
     * @param member2 The second member
     * @returns Promise that resolves with the distance as a string, or null if one or both members are missing
     *
     * @example
     * ```ts
     * await redis.geodist("Sicily", "Palermo", "Catania"); // "166274.1516"
     * ```
     */
    geodist(
      key: RedisClient.KeyLike,
      member1: RedisClient.KeyLike | number,
      member2: RedisClient.KeyLike | number,
    ): Promise<string | null>;
    /**
     * Return the distance between two members in the geospatial index
     * @param key The key of the geo set
     * @param member1 The first member
     * @param member2 The second member
     * @param unit The unit of the returned distance (m, km, mi, ft)
     * @returns Promise that resolves with the distance as a string, or null if one or both members are missing
     *
     * @example
     * ```ts
     * await redis.geodist("Sicily", "Palermo", "Catania", "km"); // "166.2742"
     * ```
     */
    geodist(
      key: RedisClient.KeyLike,
      member1: RedisClient.KeyLike | number,
      member2: RedisClient.KeyLike | number,
      unit: "m" | "km" | "mi" | "ft" | "M" | "KM" | "MI" | "FT",
    ): Promise<string | null>;

    /**
     * Return valid Geohash strings representing the position of members
     * @param key The key of the geo set
     * @param members The members to get hashes for
     * @returns Promise that resolves with an array of geohash strings
     *
     * @example
     * ```ts
     * await redis.geohash("Sicily", "Palermo", "Catania");
     * // ["sqc8b49rny0", "sqdtr74hyu0"]
     * ```
     */
    geohash(key: RedisClient.KeyLike, ...members: (RedisClient.KeyLike | number)[]): Promise<(string | null)[]>;

    /**
     * Return the longitude/latitude of members of a geospatial index
     * @param key The key of the geo set
     * @param members The members to get positions for
     * @returns Promise that resolves with an array of [longitude, latitude] pairs
     *
     * @example
     * ```ts
     * await redis.geopos("Sicily", "Palermo");
     * // [[13.36138933897018433, 38.11555639549629859]]
     * ```
     */
    geopos(
      key: RedisClient.KeyLike,
      ...members: (RedisClient.KeyLike | number)[]
    ): Promise<([number, number] | null)[]>;

    /**
     * Query a geospatial index for members inside an area of a box or circle
     * @param key The key of the geo set
     * @param args FROMMEMBER/FROMLONLAT, BYRADIUS/BYBOX, and optional modifiers
     * @returns Promise that resolves with matching members (and optional coordinates/distances/hashes)
     *
     * @example
     * ```ts
     * await redis.geosearch("Sicily", "FROMLONLAT", 15, 37, "BYRADIUS", 200, "km", "ASC");
     * // ["Catania", "Palermo"]
     * ```
     */
    geosearch(
      key: RedisClient.KeyLike,
      ...args:
        | (RedisClient.KeyLike | number)[]
        | [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<unknown[]>;

    /**
     * Query a geospatial index and store the result in a destination key
     * @param destination The destination key
     * @param source The source geo set key
     * @param args FROMMEMBER/FROMLONLAT, BYRADIUS/BYBOX, and optional modifiers
     * @returns Promise that resolves with the number of elements in the resulting set
     */
    geosearchstore(
      destination: RedisClient.KeyLike,
      source: RedisClient.KeyLike,
      ...args: (RedisClient.KeyLike | number)[]
    ): Promise<number>;

    /**
     * Execute a Lua script server side
     * @param script The Lua script source
     * @param numkeys The number of keys in the keys array
     * @param keysAndArgs The keys followed by additional arguments
     * @returns Promise that resolves with the script's return value
     *
     * @example
     * ```ts
     * await redis.eval("return ARGV[1]", 0, "hello"); // "hello"
     * await redis.eval("return redis.call('GET', KEYS[1])", 1, "mykey");
     * ```
     *
     * The reply is converted the same way as for `send`.
     */
    eval(
      script: string,
      numkeys: number,
      ...keysAndArgs:
        | (RedisClient.KeyLike | number)[]
        | [...keysAndArgs: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Execute a Lua script server side using the script's SHA1 digest
     * @param sha1 The SHA1 digest of the script (from SCRIPT LOAD)
     * @param numkeys The number of keys in the keys array
     * @param keysAndArgs The keys followed by additional arguments
     * @returns Promise that resolves with the script's return value
     *
     * @example
     * ```ts
     * const sha = await redis.script("LOAD", "return ARGV[1]");
     * await redis.evalsha(sha, 0, "hello"); // "hello"
     * ```
     *
     * The reply is converted the same way as for `send`.
     */
    evalsha(
      sha1: string,
      numkeys: number,
      ...keysAndArgs:
        | (RedisClient.KeyLike | number)[]
        | [...keysAndArgs: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Manage the Lua script cache
     * @param args Subcommand and its arguments (LOAD, EXISTS, FLUSH, KILL)
     * @returns Promise that resolves with the subcommand's result
     *
     * @example
     * ```ts
     * const sha = await redis.script("LOAD", "return ARGV[1]");
     * await redis.script("EXISTS", sha); // [1]
     * await redis.script("FLUSH");
     * ```
     */
    script(...args: string[] | [...args: string[], options: RedisClient.ReplyOptions]): Promise<any>;

    /**
     * Invoke a function from a loaded library
     * @param name The fully-qualified function name
     * @param numkeys The number of keys
     * @param keysAndArgs The keys followed by additional arguments
     * @returns Promise that resolves with the function's return value
     *
     * The reply is converted the same way as for `send`.
     */
    fcall(
      name: string,
      numkeys: number,
      ...keysAndArgs:
        | (RedisClient.KeyLike | number)[]
        | [...keysAndArgs: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Manage Redis functions (libraries of Lua functions)
     * @param args Subcommand and its arguments (LOAD, DELETE, LIST, DUMP, FLUSH, etc.)
     * @returns Promise that resolves with the subcommand's result
     *
     * @example
     * ```ts
     * await redis.function("LOAD", "#!lua name=mylib\nredis.register_function('myfunc', function() return 1 end)");
     * await redis.fcall("myfunc", 0); // 1
     * await redis.function("DELETE", "mylib");
     * ```
     */
    function(
      ...args: RedisClient.KeyLike[] | [...args: RedisClient.KeyLike[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Return the number of keys in the currently-selected database
     * @returns Promise that resolves with the number of keys
     */
    dbsize(): Promise<number>;

    /**
     * Remove all keys from the current database, using the server's configured flush mode
     * @returns Promise that resolves with "OK"
     */
    flushdb(): Promise<"OK">;
    /**
     * Remove all keys from the current database
     * @param mode Whether to flush asynchronously (ASYNC) or synchronously (SYNC)
     * @returns Promise that resolves with "OK"
     */
    flushdb(mode: "ASYNC" | "SYNC" | "async" | "sync"): Promise<"OK">;

    /**
     * Remove all keys from all databases, using the server's configured flush mode
     * @returns Promise that resolves with "OK"
     */
    flushall(): Promise<"OK">;
    /**
     * Remove all keys from all databases
     * @param mode Whether to flush asynchronously (ASYNC) or synchronously (SYNC)
     * @returns Promise that resolves with "OK"
     */
    flushall(mode: "ASYNC" | "SYNC" | "async" | "sync"): Promise<"OK">;

    /**
     * Get information and statistics about the server
     * @param sections Optional section name(s) to filter the output
     * @returns Promise that resolves with the info string
     *
     * @example
     * ```ts
     * const info = await redis.info("server");
     * ```
     */
    info(...sections: string[]): Promise<string>;

    /**
     * Return the server time
     * @returns Promise that resolves with [unixTimeSeconds, microseconds] as strings
     */
    time(): Promise<[string, string]>;

    /**
     * Echo the given string
     * @param message The message to echo
     * @returns Promise that resolves with the same message
     */
    echo(message: string): Promise<string>;
    /** With {@link RedisClient.ReplyOptions}. */
    echo<B extends boolean | undefined>(
      message: RedisClient.KeyLike,
      options: RedisClient.ReplyOptions<B>,
    ): Promise<RedisClient.Data<B>>;
    echo(message: string): Promise<string>;

    /**
     * Get the Unix timestamp of the last successful save to disk
     * @returns Promise that resolves with the timestamp
     */
    lastsave(): Promise<number>;

    /**
     * Manage client connections
     * @param args Subcommand and its arguments (ID, GETNAME, SETNAME, LIST, KILL, etc.)
     * @returns Promise that resolves with the subcommand's result
     *
     * @example
     * ```ts
     * await redis.client("SETNAME", "myconnection");
     * const name = await redis.client("GETNAME"); // "myconnection"
     * ```
     */
    client(
      ...args: (string | number)[] | [...args: (string | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Get or set server configuration parameters
     * @param args Subcommand and its arguments (GET, SET, REWRITE, RESETSTAT)
     * @returns Promise that resolves with the subcommand's result
     *
     * @example
     * ```ts
     * await redis.config("GET", "maxmemory");
     * ```
     */
    config(
      ...args: (string | number)[] | [...args: (string | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Run a debugging command. Most subcommands are intended for internal use.
     * @param args Subcommand and its arguments
     * @returns Promise that resolves with the subcommand's result
     */
    debug(...args: (string | number)[]): Promise<any>;

    /**
     * Get details about all Redis commands or specific commands
     * @param args Optional subcommand and arguments (COUNT, DOCS, INFO, LIST, GETKEYS, etc.)
     * @returns Promise that resolves with command information
     *
     * @example
     * ```ts
     * const count = await redis.command("COUNT");
     * ```
     */
    command(
      ...args: (string | number)[] | [...args: (string | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Inspect the internals of Redis objects
     * @param subcommand The subcommand (ENCODING, FREQ, IDLETIME, REFCOUNT, HELP)
     * @param args The key to inspect (and any subcommand-specific arguments)
     * @returns Promise that resolves with the subcommand's result
     *
     * @example
     * ```ts
     * await redis.set("mykey", "hello");
     * await redis.object("ENCODING", "mykey"); // "embstr"
     * ```
     */
    object(subcommand: string, ...args: RedisClient.KeyLike[]): Promise<any>;

    /**
     * Sort the elements in a list, set or sorted set
     * @param key The key to sort
     * @param args Optional BY, LIMIT, GET, ASC/DESC, ALPHA, STORE modifiers
     * @returns Promise that resolves with the sorted elements (`null` for a GET pattern whose key is missing), or the count if STORE is used
     *
     * @example
     * ```ts
     * await redis.rpush("mylist", "3", "1", "2");
     * await redis.sort("mylist"); // ["1", "2", "3"]
     * await redis.sort("mylist", "DESC"); // ["3", "2", "1"]
     * await redis.sort("mylist", "GET", "missing:*"); // [null, null, null]
     * ```
     */
    sort(key: RedisClient.KeyLike, ...args: (string | number)[]): Promise<(string | null)[] | number>;
    /** With {@link RedisClient.ReplyOptions}. */
    sort<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<(RedisClient.Data<B> | null)[] | number>;
    sort(key: RedisClient.KeyLike, ...args: (string | number)[]): Promise<(string | null)[] | number>;

    /**
     * Block until all write commands are acknowledged by at least the specified number of replicas
     * @param numreplicas The number of replicas to wait for
     * @param timeout The timeout in milliseconds (0 = wait forever)
     * @returns Promise that resolves with the number of replicas that acknowledged the writes
     */
    wait(numreplicas: number, timeout: number): Promise<number>;

    /**
     * Find the longest common subsequence between two string values
     * @param key1 The first key
     * @param key2 The second key
     * @param options Optional LEN, IDX, MINMATCHLEN, WITHMATCHLEN modifiers
     * @returns Promise that resolves with the LCS (string), its length (number), or match details
     *
     * @example
     * ```ts
     * await redis.set("key1", "ohmytext");
     * await redis.set("key2", "mynewtext");
     * await redis.lcs("key1", "key2"); // "mytext"
     * await redis.lcs("key1", "key2", "LEN"); // 6
     * ```
     */
    lcs(
      key1: RedisClient.KeyLike,
      key2: RedisClient.KeyLike,
      ...options: (string | number)[] | [...options: (string | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Append a new entry to a stream
     * @param key The stream key
     * @param args Optional NOMKSTREAM/MAXLEN/MINID, the entry ID (use "*" for auto-generate), and field-value pairs
     * @returns Promise that resolves with the ID of the added entry
     *
     * @example
     * ```ts
     * const id = await redis.xadd("mystream", "*", "field1", "value1", "field2", "value2");
     * ```
     */
    xadd(key: RedisClient.KeyLike, ...args: (RedisClient.KeyLike | number)[]): Promise<string | null>;

    /**
     * Get the number of entries in a stream
     * @param key The stream key
     * @returns Promise that resolves with the number of entries
     */
    xlen(key: RedisClient.KeyLike): Promise<number>;

    /**
     * Get a range of entries from a stream
     * @param key The stream key
     * @param start The start ID (use "-" for the minimum ID)
     * @param end The end ID (use "+" for the maximum ID)
     * @param options Optional COUNT modifier
     * @returns Promise that resolves with an array of [id, [field, value, ...]] entries
     *
     * @example
     * ```ts
     * await redis.xrange("mystream", "-", "+");
     * await redis.xrange("mystream", "-", "+", "COUNT", 10);
     * ```
     */
    xrange(
      key: RedisClient.KeyLike,
      start: string,
      end: string,
      ...options: (string | number)[]
    ): Promise<[string, string[]][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    xrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      start: RedisClient.KeyLike,
      end: RedisClient.KeyLike,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>[]][]>;
    xrange(
      key: RedisClient.KeyLike,
      start: string,
      end: string,
      ...options: (string | number)[]
    ): Promise<[string, string[]][]>;

    /**
     * Get a range of entries from a stream in reverse order
     * @param key The stream key
     * @param end The end ID (use "+" for the maximum ID)
     * @param start The start ID (use "-" for the minimum ID)
     * @param options Optional COUNT modifier
     * @returns Promise that resolves with an array of [id, [field, value, ...]] entries
     */
    xrevrange(
      key: RedisClient.KeyLike,
      end: string,
      start: string,
      ...options: (string | number)[]
    ): Promise<[string, string[]][]>;
    /** With {@link RedisClient.ReplyOptions}. */
    xrevrange<B extends boolean | undefined>(
      key: RedisClient.KeyLike,
      end: RedisClient.KeyLike,
      start: RedisClient.KeyLike,
      ...args: [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions<B>]
    ): Promise<[RedisClient.Data<B>, RedisClient.Data<B>[]][]>;
    xrevrange(
      key: RedisClient.KeyLike,
      end: string,
      start: string,
      ...options: (string | number)[]
    ): Promise<[string, string[]][]>;

    /**
     * Read entries from one or more streams
     * @param args COUNT/BLOCK options, STREAMS keyword, stream keys, and starting IDs
     * @returns Promise that resolves with stream entries, or null if BLOCK timed out
     *
     * @example
     * ```ts
     * await redis.xread("COUNT", 2, "STREAMS", "mystream", "0");
     * ```
     */
    xread(
      ...args:
        | (RedisClient.KeyLike | number)[]
        | [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Read entries from one or more streams using a consumer group
     * @param args GROUP groupname consumername, optional COUNT/BLOCK/NOACK, STREAMS keyword, keys, and IDs
     * @returns Promise that resolves with stream entries, or null if BLOCK timed out
     *
     * @example
     * ```ts
     * await redis.xreadgroup("GROUP", "mygroup", "consumer1", "COUNT", 10, "STREAMS", "mystream", ">");
     * ```
     */
    xreadgroup(
      ...args:
        | (RedisClient.KeyLike | number)[]
        | [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Delete one or more entries from a stream
     * @param key The stream key
     * @param id The first entry ID to delete
     * @param moreIds Additional entry IDs to delete
     * @returns Promise that resolves with the number of entries actually deleted
     */
    xdel(key: RedisClient.KeyLike, id: RedisClient.KeyLike, ...moreIds: RedisClient.KeyLike[]): Promise<number>;

    /**
     * Trim a stream to a given size or minimum ID
     * @param key The stream key
     * @param strategy MAXLEN (trim by length) or MINID (trim by minimum ID)
     * @param threshold The threshold value, or "~"/"=" followed by the threshold in `options`
     * @param options Optional ~/= operator (as the threshold), actual threshold, and LIMIT count
     * @returns Promise that resolves with the number of entries deleted
     *
     * @example
     * ```ts
     * await redis.xtrim("mystream", "MAXLEN", 1000);
     * await redis.xtrim("mystream", "MAXLEN", "~", 1000);
     * ```
     */
    xtrim(
      key: RedisClient.KeyLike,
      strategy: "MAXLEN" | "MINID" | "maxlen" | "minid",
      threshold: RedisClient.KeyLike | number,
      ...options: (RedisClient.KeyLike | number)[]
    ): Promise<number>;

    /**
     * Acknowledge one or more messages as processed for a consumer group
     * @param key The stream key
     * @param group The consumer group name
     * @param id The first message ID to acknowledge
     * @param moreIds Additional message IDs to acknowledge
     * @returns Promise that resolves with the number of messages successfully acknowledged
     */
    xack(
      key: RedisClient.KeyLike,
      group: string,
      id: RedisClient.KeyLike,
      ...moreIds: RedisClient.KeyLike[]
    ): Promise<number>;

    /**
     * Change the ownership of pending messages in a consumer group
     * @param key The stream key
     * @param group The consumer group name
     * @param consumer The consumer that will claim the messages
     * @param minIdleTime Claim only messages idle for at least this many milliseconds
     * @param id The first message ID to claim
     * @param rest Additional message IDs and optional IDLE/TIME/RETRYCOUNT/FORCE/JUSTID modifiers
     * @returns Promise that resolves with the claimed entries
     */
    xclaim(
      key: RedisClient.KeyLike,
      group: string,
      consumer: string,
      minIdleTime: number,
      id: RedisClient.KeyLike,
      ...rest:
        | (RedisClient.KeyLike | number)[]
        | [...rest: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Transfer ownership of pending messages idle longer than the threshold to a consumer
     * @param key The stream key
     * @param group The consumer group name
     * @param consumer The consumer that will claim the messages
     * @param minIdleTime Claim only messages idle for at least this many milliseconds
     * @param start The starting ID for the scan
     * @param options Optional COUNT and JUSTID modifiers
     * @returns Promise that resolves with [nextCursor, entries, deletedIds]
     */
    xautoclaim(
      key: RedisClient.KeyLike,
      group: string,
      consumer: string,
      minIdleTime: number,
      start: RedisClient.KeyLike,
      ...options:
        | (RedisClient.KeyLike | number)[]
        | [...options: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Inspect the list of pending messages for a consumer group
     * @param key The stream key
     * @param group The consumer group name
     * @param args Optional IDLE, start, end, count, consumer filters
     * @returns Promise that resolves with pending entries information
     *
     * @example
     * ```ts
     * // Summary form
     * await redis.xpending("mystream", "mygroup");
     * // Extended form
     * await redis.xpending("mystream", "mygroup", "-", "+", 10);
     * ```
     */
    xpending(
      key: RedisClient.KeyLike,
      group: string,
      ...args:
        | (RedisClient.KeyLike | number)[]
        | [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Get information about a stream or its consumer groups
     * @param subcommand STREAM, GROUPS, CONSUMERS, or HELP
     * @param args The stream key and any additional arguments
     * @returns Promise that resolves with the requested information
     *
     * @example
     * ```ts
     * await redis.xinfo("STREAM", "mystream");
     * await redis.xinfo("GROUPS", "mystream");
     * ```
     */
    xinfo(
      subcommand: string,
      ...args:
        | (RedisClient.KeyLike | number)[]
        | [...args: (RedisClient.KeyLike | number)[], options: RedisClient.ReplyOptions]
    ): Promise<any>;

    /**
     * Manage consumer groups for a stream
     * @param subcommand CREATE, CREATECONSUMER, DELCONSUMER, DESTROY, SETID
     * @param args The stream key and subcommand-specific arguments
     * @returns Promise that resolves with the subcommand's result
     *
     * @example
     * ```ts
     * await redis.xgroup("CREATE", "mystream", "mygroup", "$", "MKSTREAM");
     * await redis.xgroup("DESTROY", "mystream", "mygroup");
     * ```
     */
    xgroup(subcommand: string, ...args: (RedisClient.KeyLike | number)[]): Promise<any>;

    /**
     * Set the last entry ID of a stream
     * @param key The stream key
     * @param lastId The new last entry ID
     * @param options Optional ENTRIESADDED and MAXDELETEDID modifiers
     * @returns Promise that resolves with "OK"
     */
    xsetid(
      key: RedisClient.KeyLike,
      lastId: RedisClient.KeyLike,
      ...options: (RedisClient.KeyLike | number)[]
    ): Promise<"OK">;
  }

  /**
   * Default Redis client
   *
   * Connection information comes from the first of these that is set:
   * - `process.env.VALKEY_URL`
   * - `process.env.REDIS_URL`
   * - `"valkey://localhost:6379"`
   */
  export const redis: RedisClient;
}
