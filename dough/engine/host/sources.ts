"use dough";
import { throwType } from "../index.ts";
import blobFiles from "./js/blob-files.js" with { type: "text" };
import pages from "./js/pages.js" with { type: "text" };
import buffer from "./js/buffer.js" with { type: "text" };
import bun from "./js/bun.js" with { type: "text" };
import constants from "./js/constants.js" with { type: "text" };
import cookies from "./js/cookies.js" with { type: "text" };
import cryptoAgreement from "./js/crypto-agreement.js" with { type: "text" };
import cryptoBasics from "./js/crypto-basics.js" with { type: "text" };
import cryptoKeys from "./js/crypto-keys.js" with { type: "text" };
import cryptoSignatures from "./js/crypto-signatures.js" with { type: "text" };
import cryptoGlobal from "./js/crypto-global.js" with { type: "text" };
import webcrypto from "./js/webcrypto.js" with { type: "text" };
import encoding from "./js/encoding.js" with { type: "text" };
import errors from "./js/errors.js" with { type: "text" };
import fakeTimers from "./js/fake-timers.js" with { type: "text" };
import ffi from "./js/ffi.js" with { type: "text" };
import glob from "./js/glob.js" with { type: "text" };
import ipc from "./js/ipc.js" with { type: "text" };
import appBuild from "./js/app-build.js" with { type: "text" };
import htmlRoutes from "./js/html-routes.js" with { type: "text" };
import broadcasts from "./js/broadcasts.js" with { type: "text" };
import messages from "./js/messages.js" with { type: "text" };
import objectUrls from "./js/object-urls.js" with { type: "text" };
import records from "./js/records.js" with { type: "text" };
import workers from "./js/workers.js" with { type: "text" };
import mime from "./js/mime.js" with { type: "text" };
import modules from "./js/module.js" with { type: "text" };
import os from "./js/os.js" with { type: "text" };
import path from "./js/path.js" with { type: "text" };
import paths from "./js/paths.js" with { type: "text" };
import performances from "./js/performance.js" with { type: "text" };
import plugins from "./js/plugins.js" with { type: "text" };
import processes from "./js/process.js" with { type: "text" };
import sink from "./js/sink.js" with { type: "text" };
import spawn from "./js/spawn.js" with { type: "text" };
import stdio from "./js/stdio.js" with { type: "text" };
import streamWeb from "./js/stream-web.js" with { type: "text" };
import stringDecoder from "./js/string_decoder.js" with { type: "text" };
import table from "./js/table.js" with { type: "text" };
import forTesting from "./js/for-testing.js" with { type: "text" };
import jsc from "./js/jsc.js" with { type: "text" };
import wrap from "./js/wrap.js" with { type: "text" };
import test from "./js/test.js" with { type: "text" };
import types from "./js/types.js" with { type: "text" };
import processSystem from "./js/process-system.js" with { type: "text" };
import ttyWrap from "./js/tty-wrap.js" with { type: "text" };
import heapProfile from "./js/heap-profile.js" with { type: "text" };
import profiles from "./js/profiles.js" with { type: "text" };
import flags from "./js/flags.js" with { type: "text" };
import vmNatives from "./js/vm-natives.js" with { type: "text" };
import estree from "./js/estree.js" with { type: "text" };
import estreeWalk from "./js/estree-walk.js" with { type: "text" };
import wasmStreaming from "./js/wasm-streaming.js" with { type: "text" };
import web from "./js/web.js" with { type: "text" };
import websocket from "./js/websocket.js" with { type: "text" };
import { addBunSources } from "./bun-sources.ts";
import quicBinding from "./js/quic-binding.js" with { type: "text" };
import inspector from "./js/inspector.js" with { type: "text" };
import inspectorDebugger from "./js/inspector-debugger.js" with { type: "text" };
import inspectorObjects from "./js/inspector-objects.js" with { type: "text" };
import inspectorThread from "./js/inspector-thread.js" with { type: "text" };
import macroThread from "./js/macro-thread.js" with { type: "text" };
import addresses from "./js/addresses.js" with { type: "text" };
import certificates from "./js/certificates.js" with { type: "text" };
import pkcs12 from "./js/pkcs12.js" with { type: "text" };
import hashers from "./js/hashers.js" with { type: "text" };
import password from "./js/password.js" with { type: "text" };
import declared from "./js/declared.js" with { type: "text" };
import crontab from "./js/crontab.js" with { type: "text" };
import editors from "./js/editors.js" with { type: "text" };
import snapshots from "./js/snapshots.js" with { type: "text" };
import loading from "./js/loading.js" with { type: "text" };
import chrome from "./js/chrome.js" with { type: "text" };
import devtools from "./js/devtools.js" with { type: "text" };
import webview from "./js/webview.js" with { type: "text" };
import secrets from "./js/secrets.js" with { type: "text" };
import tokens from "./js/tokens.js" with { type: "text" };
import unsafe from "./js/unsafe.js" with { type: "text" };
import dgramNatives from "./js/dgram-natives.js" with { type: "text" };
import dnsNatives from "./js/dns-natives.js" with { type: "text" };
import netNatives from "./js/net-natives.js" with { type: "text" };
import netTesting from "./js/net-testing.js" with { type: "text" };
import bindings from "./js/bindings.js" with { type: "text" };
import native from "./js/native.js" with { type: "text" };
import nativeTest from "./js/native-test.js" with { type: "text" };
import nodeNatives from "./js/node-natives.js" with { type: "text" };
import whatwgUrl from "./js/whatwg-url.js" with { type: "text" };
import zlibConstants from "./js/zlib-constants.js" with { type: "text" };

const sources = new Map<string, string>([
  ["buffer", buffer],
  ["bun", bun],
  ["bun:internal-for-testing", forTesting],
  ["bun:jsc", jsc],
  ["bun:wrap", wrap],
  ["constants", constants],
  ["module", modules],
  ["path", path],
  ["process", processes],
  ["stream/web", streamWeb],
  ["string_decoder", stringDecoder],
  ["internal/paths", paths],
  ["internal/types", types],
  ["internal/zlib-constants", zlibConstants],
  ["internal/blob-files", blobFiles],
  ["internal/pages", pages],
  ["internal/cookies", cookies],
  ["internal/encoding", encoding],
  ["internal/errors", errors],
  ["internal/fake-timers", fakeTimers],
  ["internal/glob", glob],
  ["internal/ipc", ipc],
  ["internal/app-build", appBuild],
  ["internal/html-routes", htmlRoutes],
  ["internal/loading", loading],
  ["internal/broadcasts", broadcasts],
  ["internal/messages", messages],
  ["internal/object-urls", objectUrls],
  ["internal/records", records],
  ["internal/workers", workers],
  ["internal/mime", mime],
  ["internal/os", os],
  ["internal/password", password],
  ["internal/performance", performances],
  ["internal/plugins", plugins],
  ["internal/sink", sink],
  ["internal/spawn", spawn],
  ["internal/stdio", stdio],
  ["internal/table", table],
  ["internal/test", test],
  ["internal/declared", declared],
  ["internal/crontab", crontab],
  ["internal/editors", editors],
  ["internal/snapshots", snapshots],
  ["internal/chrome", chrome],
  ["internal/devtools", devtools],
  ["internal/webview", webview],
  ["internal/secrets", secrets],
  ["internal/tokens", tokens],
  ["internal/unsafe", unsafe],
  ["internal/wasm-streaming", wasmStreaming],
  ["internal/web", web],
  ["internal/addresses", addresses],
  ["internal/inspector", inspector],
  ["internal/inspector/debugger", inspectorDebugger],
  ["internal/inspector/objects", inspectorObjects],
  ["internal/inspector/thread", inspectorThread],
  ["internal/macro-thread", macroThread],
  ["internal/quic/binding", quicBinding],
  ["internal/certificates", certificates],
  ["internal/pkcs12", pkcs12],
  ["internal/crypto-agreement", cryptoAgreement],
  ["internal/crypto-basics", cryptoBasics],
  ["internal/crypto-keys", cryptoKeys],
  ["internal/crypto-signatures", cryptoSignatures],
  ["internal/crypto-global", cryptoGlobal],
  ["internal/webcrypto", webcrypto],
  ["internal/ffi", ffi],
  ["internal/hashers", hashers],
  ["internal/dgram-natives", dgramNatives],
  ["internal/dns-natives", dnsNatives],
  ["internal/net-natives", netNatives],
  ["internal/net-testing", netTesting],
  ["internal/bindings", bindings],
  ["internal/native", native],
  ["internal/native-test", nativeTest],
  ["internal/node-natives", nodeNatives],
  ["internal/process-system", processSystem],
  ["internal/tty-wrap", ttyWrap],
  ["internal/flags", flags],
  ["internal/heap-profile", heapProfile],
  ["internal/profiles", profiles],
  ["internal/vm-natives", vmNatives],
  ["internal/estree", estree],
  ["internal/estree-walk", estreeWalk],
  ["internal/websocket", websocket],
  ["internal/whatwg-url", whatwgUrl],
]);

const ALIASES = [
  "_stream_duplex stream.Duplex _stream_passthrough stream.PassThrough _stream_readable stream.Readable _stream_transform stream.Transform",
  "_stream_writable stream.Writable assert/strict assert.strict path/posix path.posix path/win32 path.win32",
  "bun:ffi internal/ffi.module bun:test internal/test.module bun:test/vitest internal/test.vitest",
];

const pairs = ALIASES.join(" ").split(" ");
for (let i = 0; i < pairs.length; i += 2) sources.set(pairs[i], 'module.exports = require("' + pairs[i + 1].replace(".", '").'));
sources.set("node:sqlite", "module.exports = binding.nodeSqlite()");
sources.set("console", "module.exports = binding.consoleForPorts ? binding.newConsole() : console");
sources.set("internal/console", 'module.exports = require("internal/bun/ConsoleObject").createConsoleConstructor(binding.consoleForPorts ? require("console") : console)');
sources.set(
  "abort-controller",
  `for (const [name, value] of Object.entries({ AbortSignal, AbortController, default: AbortController }))
    Object.defineProperty(AbortController, name, { value, writable: true, enumerable: true });
  module.exports = AbortController;`,
);
sources.set("utf-8-validate", 'module.exports = { utf8Validate(bytes) { return require("buffer").isUtf8(bytes); } }.utf8Validate');
/** They are JavaScript in Bun too. */
const ported = new Set<string>(["async_hooks", "diagnostics_channel", "fs", "fs/promises", "internal/fs-streams", "internal/console"]);
addBunSources((name, text) => {
  sources.set(name, text);
  ported.add(name);
});
sources.set("util/types", 'module.exports = { ...require("internal/types") }');
sources.set("sys", 'module.exports = require("util")');

export function publicNames(): string[] {
  return [...sources.keys()].filter(name => !name.startsWith("internal/"));
}

export const standsForNative = (name: string): boolean => !ported.has(name);

/** From src/js/builtins */
const BUILTINS = "bundler-plugin ConsoleObject histogram Ipc process-internals shell".split(" ");
export const showsText = (name: string): boolean => ported.has(name) && !BUILTINS.includes(name.slice("internal/bun/".length));

/** Under the name that Bun has for it */
function aliasOf(name: string): string | undefined {
  const ported = name.replace("internal/", "internal/bun/");
  return sources.has(ported) ? 'module.exports = require("' + ported + '")' : undefined;
}

export function namesOfSources(): string[] {
  return [...sources.keys()];
}

const readers = new Map<string, () => string>();

/** Not every command runs a program. */
export const beforeInstalling: (() => void)[] = [];

export function readSourceWith(name: string, read: () => string): void {
  sources.set(name, "");
  readers.set(name, read);
}

export function sourceOf(name: string): string {
  return readers.get(name)?.() ?? sources.get(name) ?? aliasOf(name) ?? throwType("No such built-in module: " + name);
}
