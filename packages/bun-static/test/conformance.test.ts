// A few of Node's and Bun's own tests, by conformance/run.ts. CI has no bwrap, so each has to be fit for --no-sandbox.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe, tempDir } from "../../../test/harness";
import { hasTier, run } from "./comparing";

/** These must not start the engine, or they would test that. */
const OF_NODE = `
  buffer-tostring-range crypto-dh-stateless crypto-eddsa-variants dgram-bind dgram-implicit-bind
  dgram-send-callback-buffer-length dgram-send-default-host event-emitter-add-listeners
  event-emitter-check-listener-leaks event-emitter-once event-emitter-remove-listeners fs-promises-file-handle-read
  http-1.0 http-early-hints http-generic-streams http-incoming-matchKnownFields http-multiple-headers
  http-mutable-headers http-response-setheaders http-upgrade-server http2-createsecureserver-options
  http2-getpackedsettings http2-misbehaving-flow-control http2-update-settings http2-window-update-overflow
  https-agent-session-reuse https-client-reject https-client-resume https-max-header-size-per-stream
  https-session-reuse-different-servername https-simple https-strict net-bytes-stats net-connect-buffer
  net-server-max-connections net-server-pause-on-connect path-join path-relative readline-async-iterators-destroy
  readline-emit-keypress-events readline-set-raw-mode stream-compose stream-construct stream-duplex-from
  stream-readable-unshift stream-writable-destroy timers-clearImmediate-als timers-immediate tls-min-max-version
  tls-multi-key tls-options-boolean-check tls-ticket url-parse-query url-pathtofileurl util-deprecate
  util-inspect-getters-accessing-this util-primordial-monkeypatching whatwg-encoding-custom-textdecoder-fatal
  whatwg-readablebytestream-bad-buffers-and-views zlib-brotli-dictionary zlib-convenience-methods zlib-dictionary
  zlib-truncated
`
  .match(/\S+/g)!
  .map(name => `js/node/test/parallel/test-${name}.js`);
const OF_BUN = [
  "js/bun/http/bun-serve-cookies.test.ts",
  "js/bun/util/bun-file-read.test.ts",
  "js/web/fetch/fetch_headers.test.js",
  "js/web/fetch/utf8-bom.test.ts",
];

test.skipIf(!hasTier)("tests of the APIs pass in parts", async () => {
  using directory = tempDir("bun-static-conformance", {});
  const files = [...OF_NODE, ...OF_BUN];
  const args = [".", "--no-sandbox", "--no-children", ...files.map(file => `^${file}$`)];
  const ran = await run([bunExe(), join(import.meta.dir, "conformance/run.ts"), ...args], `${directory}`);
  expect(ran).toMatchObject({ stdout: expect.stringMatching(/, 0 fail\n$/), exitCode: 0 });

  const faults: string[] = [];
  for (const file of files) {
    const results = Bun.file(`${directory}/own/${file}.json`);
    if (!(await results.exists())) faults.push(`${file} is gone, or fails under plain Bun`);
    else if (OF_NODE.includes(file) && (await results.json())[""].engine) faults.push(`${file} starts the engine`);
  }
  expect(faults).toEqual([]);
});
