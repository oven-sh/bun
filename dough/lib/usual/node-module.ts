export const builtinModules: $Shared<string[]> = (
  "_http_agent _http_client _http_common _http_incoming _http_outgoing _http_server _stream_duplex _stream_passthrough _stream_readable _stream_transform _stream_wrap " +
  "_stream_writable _tls_common _tls_wrap assert assert/strict async_hooks buffer bun:ffi bun:jsc bun:sqlite bun:test bun child_process cluster console constants crypto " +
  "dgram diagnostics_channel dns dns/promises domain events fs fs/promises http http2 https inspector inspector/promises module net node:sqlite os path path/posix path/win32 " +
  "perf_hooks process punycode querystring readline readline/promises repl stream stream/consumers stream/promises stream/web string_decoder sys timers timers/promises tls " +
  "trace_events tty undici url util util/types v8 vm wasi worker_threads ws zlib"
).split(" ");

export function isBuiltin<T>(given: T): boolean {
  return $asMade(given, (name): boolean => typeof name === "string" && (builtinModules.includes(name) || (name.startsWith("node:") && (name === "node:bun" || (!name.includes("bun") && builtinModules.includes(name.slice(5)))))));
}
