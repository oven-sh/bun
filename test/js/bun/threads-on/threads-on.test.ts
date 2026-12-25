// With threads on, the interpreter, the built-ins, the native classes and the modules of src/js all take other paths, also on the main
// thread. So this runs tests of those again. They do not race, and so lie outside of ../threads, where nothing is retried.
import { expect, test } from "bun:test";
import { bunExe } from "harness";
import { join } from "node:path";
import { run } from "../threads/schedules";

// There is no JIT with threads. A file that is in test/no-validate-*.txt would be validated here.
const files = [
  "bun/bun-object/deep-equals.test.ts",
  "bun/console/console-table.test.ts",
  "bun/cookie/cookie-map.test.ts",
  "bun/http/bun-serve-cookies.test.ts",
  "bun/http/bun-serve-headers.test.ts",
  "bun/jsc/webkit-upgrade-0c44a1d1ab.test.ts",
  "bun/jsc/webkit-upgrade-8156ba68ef.test.ts",
  "bun/net/tcp-server.test.ts",
  "bun/resolve/builtin-esm-lazy-exports.test.ts",
  "bun/resolve/import-defer.test.ts",
  "bun/shell/brace.test.ts",
  "bun/spawn/spawn-kill-signal.test.ts",
  "bun/sqlite/column-types.test.js",
  "bun/test/mock-fn.test.js",
  "bun/util/inspect-error.test.js",
  "bun/yaml/yaml-test-suite.test.ts",
  "deno/abort/abort-controller.test.ts",
  "deno/event/event-target.test.ts",
  "deno/fetch/blob.test.ts",
  "deno/url/url.test.ts",
  "node/assert/deep-equal.test.ts",
  "node/async_hooks/AsyncLocalStorage.test.ts",
  "node/async_hooks/async_hooks.node.test.ts",
  "node/buffer-copy-fill-detach.test.ts",
  "node/crypto/crypto-oneshot.test.ts",
  "node/crypto/crypto-rsa.test.js",
  "node/events/event-emitter.test.ts",
  "node/fs/promises.test.js",
  "node/http/node-fetch.test.js",
  "node/http/node-http-req-complete.test.ts",
  "node/module/require-extensions.test.ts",
  "node/process/process-nexttick.test.js",
  "node/readline/readline.node.test.ts",
  "node/stream/node-stream.test.js",
  "node/string_decoder/string-decoder.test.js",
  "node/timers/node-timers.test.ts",
  "node/tls/node-tls-socket-allow-half-open-option.test.ts",
  "node/util/node-inspect-tests/parallel/util-format.test.js",
  "node/util/test-util-types.test.js",
  "web/encoding/text-decoder-stream.test.ts",
  "web/fetch/body-clone.test.ts",
  "web/fetch/body-mixin-errors.test.ts",
  "web/fetch/headers.undici.test.ts",
  "web/fetch/response.test.ts",
  "web/fetch/utf8-bom.test.ts",
  "web/html/URLSearchParams.test.ts",
  "web/intl/intl.test.ts",
  "web/request/request.test.ts",
  "web/streams/streams.test.js",
  "web/urlpattern/urlpattern.test.ts",
  "web/web-globals.test.js",
  "web/websocket/websocket-close-code.test.ts",
  "web/workers/message-channel.test.ts",
];

const root = join(import.meta.dir, "../../../..");

test.concurrent.each(files)(
  "%s",
  async file => {
    const flags = [`--cwd=${root}`, `--preload=${join(import.meta.dir, "preload.js")}`, "--timeout=90000", "--dots"];
    // Unlike the flag, the variable also reaches the processes that the test starts.
    const env = { BUN_JSC_useJSThreads: "1" };
    const { stderr, exitCode } = await run([bunExe(), "test", ...flags, join(root, "test/js", file)], { env });
    expect(stderr).toMatch(/^ *[1-9]\d* pass$/m);
    expect(exitCode, stderr).toBe(0);
  },
  180_000,
);
