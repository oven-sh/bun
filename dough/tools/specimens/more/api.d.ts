// Type definitions for harbourmaster 4.2
// Project: https://example.com/harbourmaster
// Definitions by: the maintainers <https://example.com/harbourmaster/team>
// Minimum TypeScript Version: 5.0

/// <reference lib="es2022" />

import model = require("./model");

export = harbour;
export as namespace Harbour;

/**
 * Creates an application.
 *
 * @example
 * ```ts
 * const app = harbour({ name: "ferries" });
 * app.get("/ports/:id", (ctx) => ctx.json({ id: ctx.params.id }));
 * ```
 * @param options see {@link harbour.Options}
 * @since 1.0.0
 */
declare function harbour<State extends object = {}>(options?: harbour.Options<State>): harbour.App<State>;
/** @deprecated Pass an object instead. */
declare function harbour(name: string, port?: number): harbour.App;

declare const kHidden: unique symbol;
declare const Emitter_base: new <E extends Record<keyof E, any[]>>() => harbour.Emitter<E>;
type LiteralUnion<T extends string> = T | (string & {});
type Trim<S extends string> = S extends ` ${infer R}` | `${infer R} ` ? Trim<R> : S;

declare namespace harbour {
    const version = "4.2.0", maxHeaders = 128, unlimited = -1, firstId = 1n;
    const METHODS: readonly ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
    const context: unique symbol;
    let debug: boolean;
    var defaults: Required<Pick<Options, "name" | "strict">>;

    type Method = (typeof METHODS)[number];
    type MaybePromise<T> = T | PromiseLike<T>;
    type Falsy = false | 0 | -0 | 0n | "" | null | undefined;
    type Primitive = string | number | bigint | boolean | symbol | null | undefined;
    type Encoding =
        | "ascii"
        | "utf8" | "utf-8"
        // kept for old clients
        | "latin1"
        | /* alias */ "binary";
    type Body = string | ArrayBufferView | ArrayBuffer | AsyncIterable<Uint8Array> | object | null;
    type Ctor<T = any, A extends any[] = any[]> = new (...args: A) => T;
    type AnyClass = abstract new (...args: any) => any;
    type Next = (err?: unknown) => void;
    type Handler<S = {}, P extends string = string> = (this: App<any>, ctx: Context<S, P>, next: Next) => MaybePromise<Body | void>;
    type Handlers<S, P extends string> = Array<Handler<S, P> | ReadonlyArray<Handler<S, P>>>;
    type Cleanup = (() => void) | { close(): unknown } | (new () => object)[];

    /** `"/a/:id/b/:rest?"` becomes `{ id: string; rest?: string }`. */
    type Params<P extends string> = string extends P ? Record<string, string>
        : P extends `${string}:${infer Name}/${infer Rest}` ? Param<Name> & Params<`/${Rest}`>
        : P extends `${string}:${infer Name}` ? Param<Name>
        : {};
    type Param<N extends string> = N extends `${infer M}?` ? { [K in M]?: string } : { [K in N]: string };
    type Digits<S> = S extends `${infer N extends number}` ? N : never;
    type Last<T extends readonly unknown[]> = T extends readonly [...any[], infer L] ? L : never;
    type DeepReadonly<T> = T extends Primitive | Function ? T : { readonly [K in keyof T]: DeepReadonly<T[K]> };
    type OptionalKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? K : never }[keyof T];
    type Events<T> = { [K in keyof T as K extends `on${infer E}` ? Uncapitalize<E> : never]+?: T[K] };
    type CacheControl = Trim<" public "> | "private" | `max-age=${number}` | `x-${Lowercase<Method>}`;
    type Merge<A, B> = & Omit<A, keyof B> & B;

    enum Status {
        Ok = 200,
        Created,
        NoContent = 204,
        NotFound = 404,
        Teapot = 418,
    }
    const enum Level { Silent = "silent", Error = "error", Info = "info", "very-loud" = "trace" }
    enum Signal { Open, Closing, Closed }

    interface Options<State extends object = {}> {
        /** Shown in logs. @default "harbour" */
        name?: string | undefined;
        /**
         * Treat `/a` and `/a/` as different routes.
         * @default false
         */
        strict?: boolean | undefined;
        state?: State | (() => State);
        logger?: Logger | false;
        trustProxy?: boolean | number | string | string[] | ((address: string, hop: number) => boolean);
        limits?: {
            body?: number | `${number}${"kb" | "mb"}`;
            fields?: { count: number, size: number }
            files?: number
        };
        onError?(this: void, error: HttpError, ctx: Context<State>): MaybePromise<void>;
        onListen?: (address: { host: string; port: number; family: "IPv4" | "IPv6" }) => void;
        /** @internal */
        [kHidden]?: never;
    }

    interface Logger {
        (level: Level, message: string, ...rest: unknown[]): void;
        new (sink: { write(line: string): unknown }): Logger;
        level: `${Level}`;
        child?<F extends Record<string, unknown>>(fields: F): Logger & { fields: F };
    }

    interface Headers {
        accept?: string;
        "cache-control"?: LiteralUnion<CacheControl>;
        "content-length"?: string;
        'content-type'?: LiteralUnion<"text/html" | "application/json">;
        "set-cookie"?: string[];
        [name: string]: string | string[] | undefined;
    }

    interface Version { 0: number; 1: number; readonly length: 2; [Symbol.iterator](): IterableIterator<number> }

    interface Emitter<in out E extends Record<keyof E, any[]>> {
        on<K extends keyof E>(event: K, listener: (...args: E[K]) => void): this;
        once<K extends keyof E>(event: K, listener: (...args: E[K]) => void): this;
        off<K extends keyof E>(event: K, listener?: (...args: E[K]) => void): this;
        emit<K extends keyof E>(event: K, ...args: E[K]): boolean;
    }
    interface Producer<out T> { next(): T }
    interface Consumer<in T> { accept: (value: T) => void }

    interface Socket extends AsyncIterable<Uint8Array> {
        readonly remoteAddress?: string;
        get timeout(): number;
        set timeout(value: number | `${number}s`);
        on(event: "close", listener: (hadError: boolean) => void): this;
        on(event: "data", listener: (chunk: Uint8Array) => void): this;
        on(event: "drain" | "end", listener: () => void): this;
        on(event: "error", listener: (err: Error) => void): this;
        on(event: string | symbol, listener: (...args: any[]) => void): this;
        write(data: Uint8Array | string, callback?: (err?: Error | null) => void): boolean;
        write(data: string, encoding?: Encoding, callback?: (err?: Error | null) => void): boolean;
        end(): this;
        end(data: Uint8Array | string): this;
    }
    const Socket: {
        prototype: Socket;
        new (fd?: number): Socket;
        new (options: { fd?: number; allowHalfOpen?: boolean }): Socket;
        readonly OPEN: 1;
        readonly CLOSED: 3;
    };

    interface Context<S = {}, P extends string = string> extends HarbourPlugins.Context {
        readonly method: Method;
        readonly params: Params<P>;
        readonly query: Readonly<Record<string, string | string[] | undefined>>;
        readonly version: Version;
        readonly [context]: true;
        state: S;
        status: Status | number;
        get<K extends keyof Headers & string>(name: K): Headers[K];
        set<K extends keyof Headers & string>(name: K, value: NonNullable<Headers[K]>): this;
        set(headers: Partial<Headers>): this;
        json<T>(value: T, status?: number): T;
        read(as: "text"): Promise<string>;
        read(as: "bytes"): Promise<Uint8Array>;
        read<T = unknown>(as?: "json", guard?: (value: unknown) => value is T): Promise<T>;
        assert(value: unknown, status: Status, message?: string): asserts value;
        is<T extends Method>(method: T): this is this & { method: T };
        throw(status: Status | number, message?: string): never;
        delete?: undefined;
        [flag: `has${Capitalize<string>}`]: boolean;
        [extra: symbol]: unknown;
    }

    /** @remarks Thrown by {@linkcode Context.throw}. */
    class HttpError<D = undefined> extends Error {
        static isHttpError(value: unknown): value is HttpError<unknown>;
        static readonly [Symbol.species]: typeof HttpError;
        constructor(status: number);
        constructor(status: number, message: string, details?: D);
        readonly status: number;
        expose: boolean;
        details: D;
        toJSON(): { status: number; message: string; details?: D };
    }
    namespace HttpError {
        class NotFound extends HttpError {}
        class Invalid extends HttpError<Array<{ path: (string | number)[]; message: string }>> {}
        function wrap<E extends Error>(error: E): HttpError<E>;
    }

    abstract class Router<S = {}> extends Emitter_base<{ route: [method: Method, path: string]; error: [Error, ...unknown[]] }> {
        #private;
        private stack;
        private static compile;
        protected readonly prefix: string;
        protected constructor(prefix?: string);
        abstract get routes(): ReadonlyMap<string, Handler<S>[]>;
        protected abstract resolve(method: Method, path: string): Handler<S> | undefined;
        get<P extends string>(path: P, ...handlers: Handlers<S, P>): this;
        post<P extends string>(path: P, ...handlers: Handlers<S, P>): this;
        delete<P extends string>(path: P, ...handlers: Handlers<S, P>): this;
        all<const M extends readonly Method[], P extends string>(methods: M, path: P, handler: Handler<S & { via: M[number] }, P>): this;
        use<T extends object>(plugin: Plugin<T>): this & Router<S & T>;
        use(...handlers: Handler<S>[]): this;
        use(path: string | RegExp, router: Router<any>): this;
    }

    interface App<S = {}> extends Disposer {}
    class App<S = {}> extends Router<S> implements Producer<Context<S>>, Iterable<[string, Handler<S>[]]> {
        static create: typeof harbour;
        static get current(): App<unknown> | undefined;
        private constructor();
        get routes(): ReadonlyMap<string, Handler<S>[]>;
        get name(): string;
        set name(value: string);
        protected resolve(method: Method, path: string): Handler<S> | undefined;
        next(): Context<S>;
        listen(port?: number, host?: string, ready?: () => void): Promise<this>;
        listen({ port, host }: { port?: number; host?: string }, ready?: () => void): Promise<this>;
        inject([method, path]: [Method, string], body?: Body): Promise<{ status: number; headers: Headers }>;
        [Symbol.iterator](): IterableIterator<[string, Handler<S>[]]>;
    }
    interface Disposer { close(force?: boolean): Promise<void>; }

    interface Plugin<T extends object = {}> {
        <S>(app: App<S>, done: Next): MaybePromise<T>;
        displayName?: string;
    }

    function compose<A, B>(f: (a: A) => B): (a: A) => B;
    function compose<A, B, C>(f: (a: A) => B, g: (b: B) => C): (a: A) => C;
    function compose<A, B, C, D>(f: (a: A) => B, g: (b: B) => C, h: (c: C) => D): (a: A) => D;
    function compose(...fns: Array<(value: any) => any>): (value: any) => any;
    function promisify<A extends any[], R>(fn: (...args: [...A, (err: Error | null, result: R) => void]) => void): (...args: A) => Promise<R>;
    function assertMethod(value: unknown): asserts value is Method;
    function mixin<T extends Ctor>(base: T): T & Ctor<Disposer> & { mixed: true };
    function timetable(port: model.PortId): AsyncGenerator<import("./model").Sailing, void, undefined>;
    function load(): Promise<typeof import("./model")>;

    namespace schema {
        interface Type<O, I = O> { parse(input: I): O; optional(): Type<O | undefined, I | undefined>; _o: O }
        type Infer<T extends Type<any, any>> = T["_o"];
        type Shape = { [key: string]: Type<any, any> };
        function string(): Type<string>;
        function number(): Type<number, number | `${number}`>;
        function literal<const V extends Primitive>(value: V): Type<V>;
        function array<T extends Type<any, any>>(item: T): Type<Infer<T>[]>;
        function object<S extends Shape>(shape: S): Type<{ [K in keyof S]: Infer<S[K]> }>;
        function union<T extends [Type<any>, Type<any>, ...Type<any>[]]>(...types: T): Type<Infer<T[number]>>;
    }

    namespace util.cookies {
        function parse(header: string): { [name: string]: string };
        function _delete(name: string): string;
        function _default(header: string): ReturnType<typeof parse>;
        export { parse, _delete as delete, _default as default };
    }
    namespace empty {}
    export import s = schema;
    export import parseCookies = util.cookies.parse;
}

declare global {
    namespace HarbourPlugins {
        // eslint-disable-next-line @typescript-eslint/no-empty-interface
        interface Context {}
    }
    interface SymbolConstructor { readonly harbourTrace: unique symbol }
    var __HARBOUR_DEVTOOLS__: { attach(app: harbour.App<any>): void } | undefined;
    function harbourReady(callback: () => void): void;
}

declare module "./model" {
    interface Registry { served: harbour.Status[] }
}

declare module "harbourmaster/testing" {
    import base = harbour.util.cookies;
    function fake(seed?: number): typeof base;
    namespace fake { const seeds: number[]; }
    export = fake;
}

declare module "harbourmaster/client" {
    export interface Options { base: string; retries?: number }
    export class Client { constructor(options: Options); fetch<T>(path: string): Promise<T> }
    export function connect(base: string): Client;
    export type { Options as ClientOptions };
    export default Client;
}

declare module "*.tide" {
    const table: ReadonlyArray<readonly [time: string, metres: number]>;
    export default table;
}

declare module 'harbourmaster/legacy';
