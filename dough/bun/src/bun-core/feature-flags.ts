"use on demand";
import { IS_BROWSER, IS_NATIVE, IS_POSIX } from "./env.ts";

/**
 * Store and reuse file descriptors during module resolution
 * This was a ~5% performance improvement
 */
export const STORE_FILE_DESCRIPTORS: boolean = !IS_BROWSER;

export const TRACING: boolean = true;
export const WATCH_DIRECTORIES: boolean = true;
export const DISABLE_COMPRESSION_IN_HTTP_CLIENT: boolean = false;
export const ENABLE_KEEPALIVE: boolean = true;
export const ATOMIC_FILE_WATCHER: boolean = true;

/**
 * React will issue warnings in development if there are multiple children
 * without keys and "jsxs" is not used.
 * https://github.com/oven-sh/bun/issues/10733
 */
export const SUPPORT_JSXS_IN_JSX_TRANSFORM: boolean = true;

export const USE_SIMDUTF: boolean = IS_NATIVE;
export const INLINE_PROPERTIES_IN_TRANSPILER: boolean = true;
export const SAME_TARGET_BECOMES_DESTRUCTURING: boolean = true;
export const HELP_CATCH_MEMORY_ISSUES: boolean = false;

/**
 * This performs similar transforms as https://github.com/rollup/plugins/tree/master/packages/commonjs
 *
 * Though, not exactly the same.
 *
 * There are two scenarios where this kicks in:
 *
 * 1) You import a CommonJS module using ESM.
 *
 * Semantically, CommonJS expects us to wrap everything in a closure. That
 * bloats the code. We want to make the generated code as small as we can.
 *
 * To avoid that, we attempt to unwrap the CommonJS module into ESM.
 *
 * But, we can't always do that. When you have cyclical require() or directly
 * mutate exported bindings, we can't unwrap it.
 *
 * However, in the simple case, where you do something like
 *
 * ```js
 * exports.foo = 123;
 * exports.bar = 456;
 * ```
 *
 * We can unwrap it into
 *
 * ```js
 * export const foo = 123;
 * export const bar = 456;
 * ```
 *
 * 2) You import a CommonJS module using CommonJS.
 *
 * This is a bit more complicated. We want to avoid the closure wrapper, but
 * it's really difficult to track down all the places where you mutate the
 * exports object. `require.cache` makes it even more complicated.
 * So, we just wrap the entire module in a closure.
 *
 * But what if we previously unwrapped it?
 *
 * In that case, we wrap it again in the printer.
 */
export const UNWRAP_COMMONJS_TO_ESM: boolean = true;

/**
 * https://sentry.engineering/blog/the-case-for-debug-ids
 * https://github.com/mitsuhiko/source-map-rfc/blob/proposals/debug-id/proposals/debug-id.md
 * https://github.com/source-map/source-map-rfc/pull/20
 */
export const SOURCE_MAP_DEBUG_ID: boolean = true;

export const DISABLE_AUTO_JS_TO_TS_IN_NODE_MODULES: boolean = true;
export const RUNTIME_TRANSPILER_CACHE: boolean = true;
export const IS_FETCH_PRECONNECT_SUPPORTED: boolean = IS_POSIX;

/**
 * Additional debugging features for bake.DevServer, such as the incremental visualizer.
 * To use them, extra flags are passed in addition to this one.
 */
export const BAKE_DEBUGGING_FEATURES: boolean = true;
