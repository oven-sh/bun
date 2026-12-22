// What `import x`, `ns.default`, `import * as ns`, `import()` and `require()` give for each module in src/codegen/builtins/data/module-exports.txt. `bun:test` is left out: only the test runner provides it. Three more are in default-export-and-namespace-of-modules-that-fail.js.
// Env: NODE_NO_WARNINGS=1
import default0, * as namespace0 from "abort-controller";
import default1, * as namespace1 from "bun:ffi";
import default2, * as namespace2 from "bun:jsc";
import default3, * as namespace3 from "bun:sqlite";
import default4, * as namespace4 from "node:_http_agent";
import default5, * as namespace5 from "node:_http_client";
import default6, * as namespace6 from "node:_http_common";
import default7, * as namespace7 from "node:_http_incoming";
import default8, * as namespace8 from "node:_http_outgoing";
import default9, * as namespace9 from "node:_http_server";
import default10, * as namespace10 from "node:_stream_duplex";
import default11, * as namespace11 from "node:_stream_passthrough";
import default12, * as namespace12 from "node:_stream_readable";
import default13, * as namespace13 from "node:_stream_transform";
import default14, * as namespace14 from "node:_stream_wrap";
import default15, * as namespace15 from "node:_stream_writable";
import default16, * as namespace16 from "node:_tls_common";
import default17, * as namespace17 from "node:_tls_wrap";
import default18, * as namespace18 from "node:assert";
import default19, * as namespace19 from "node:assert/strict";
import default20, * as namespace20 from "node:async_hooks";
import default21, * as namespace21 from "node:buffer";
import default22, * as namespace22 from "node:child_process";
import default23, * as namespace23 from "node:cluster";
import default24, * as namespace24 from "node:console";
import default25, * as namespace25 from "node:constants";
import default26, * as namespace26 from "node:crypto";
import default27, * as namespace27 from "node:dgram";
import default28, * as namespace28 from "node:diagnostics_channel";
import default29, * as namespace29 from "node:dns";
import default30, * as namespace30 from "node:dns/promises";
import default31, * as namespace31 from "node:domain";
import default32, * as namespace32 from "node:fs";
import default33, * as namespace33 from "node:fs/promises";
import default34, * as namespace34 from "node:http";
import default35, * as namespace35 from "node:http2";
import default36, * as namespace36 from "node:https";
import default37, * as namespace37 from "node:inspector";
import default38, * as namespace38 from "node:inspector/promises";
import default39, * as namespace39 from "node:module";
import default40, * as namespace40 from "node:net";
import default41, * as namespace41 from "node:os";
import default42, * as namespace42 from "node:path";
import default43, * as namespace43 from "node:path/posix";
import default44, * as namespace44 from "node:path/win32";
import default45, * as namespace45 from "node:perf_hooks";
import default46, * as namespace46 from "node:process";
import default47, * as namespace47 from "node:punycode";
import default48, * as namespace48 from "node:querystring";
import default49, * as namespace49 from "node:readline";
import default50, * as namespace50 from "node:readline/promises";
import default51, * as namespace51 from "node:sqlite";
import default52, * as namespace52 from "node:stream";
import default53, * as namespace53 from "node:stream/consumers";
import default54, * as namespace54 from "node:stream/promises";
import default55, * as namespace55 from "node:stream/web";
import default56, * as namespace56 from "node:string_decoder";
import default57, * as namespace57 from "node:timers";
import default58, * as namespace58 from "node:timers/promises";
import default59, * as namespace59 from "node:tls";
import default60, * as namespace60 from "node:trace_events";
import default61, * as namespace61 from "node:url";
import default62, * as namespace62 from "node:util";
import default63, * as namespace63 from "node:util/types";
import default64, * as namespace64 from "node:v8";
import default65, * as namespace65 from "node:vm";
import default66, * as namespace66 from "node:wasi";
import default67, * as namespace67 from "node:worker_threads";
import default68, * as namespace68 from "node:zlib";
import default69, * as namespace69 from "undici";
import default70, * as namespace70 from "utf-8-validate";
import default71, * as namespace71 from "ws";

function describeValue(value, required) {
  const matches = [];
  if (value === required) matches.push("require()");
  if (value === required.default) matches.push("require().default");
  return `${typeof value}, ${matches.join(" and ") || "neither"}`;
}

function describe(specifier, defaultImport, namespace, defaultMember, required, imported) {
  const names = Object.keys(namespace).sort();
  console.log(specifier);
  console.log("  import x:", describeValue(defaultImport, required));
  console.log("  ns.default:", describeValue(defaultMember, required));
  console.log("  default of the namespace object:", describeValue(namespace.default, required));
  console.log("  import() gives the namespace object:", imported === namespace);
  console.log("  names:", names.join(" "));
  console.log(
    "  not what the property of require() holds:",
    names.filter(name => !Object.is(namespace[name], required[name])).join(" "),
  );
}

describe(
  "abort-controller",
  default0,
  namespace0,
  namespace0.default,
  require("abort-controller"),
  await import("abort-controller"),
);
describe("bun:ffi", default1, namespace1, namespace1.default, require("bun:ffi"), await import("bun:ffi"));
describe("bun:jsc", default2, namespace2, namespace2.default, require("bun:jsc"), await import("bun:jsc"));
describe("bun:sqlite", default3, namespace3, namespace3.default, require("bun:sqlite"), await import("bun:sqlite"));
describe(
  "node:_http_agent",
  default4,
  namespace4,
  namespace4.default,
  require("node:_http_agent"),
  await import("node:_http_agent"),
);
describe(
  "node:_http_client",
  default5,
  namespace5,
  namespace5.default,
  require("node:_http_client"),
  await import("node:_http_client"),
);
describe(
  "node:_http_common",
  default6,
  namespace6,
  namespace6.default,
  require("node:_http_common"),
  await import("node:_http_common"),
);
describe(
  "node:_http_incoming",
  default7,
  namespace7,
  namespace7.default,
  require("node:_http_incoming"),
  await import("node:_http_incoming"),
);
describe(
  "node:_http_outgoing",
  default8,
  namespace8,
  namespace8.default,
  require("node:_http_outgoing"),
  await import("node:_http_outgoing"),
);
describe(
  "node:_http_server",
  default9,
  namespace9,
  namespace9.default,
  require("node:_http_server"),
  await import("node:_http_server"),
);
describe(
  "node:_stream_duplex",
  default10,
  namespace10,
  namespace10.default,
  require("node:_stream_duplex"),
  await import("node:_stream_duplex"),
);
describe(
  "node:_stream_passthrough",
  default11,
  namespace11,
  namespace11.default,
  require("node:_stream_passthrough"),
  await import("node:_stream_passthrough"),
);
describe(
  "node:_stream_readable",
  default12,
  namespace12,
  namespace12.default,
  require("node:_stream_readable"),
  await import("node:_stream_readable"),
);
describe(
  "node:_stream_transform",
  default13,
  namespace13,
  namespace13.default,
  require("node:_stream_transform"),
  await import("node:_stream_transform"),
);
describe(
  "node:_stream_wrap",
  default14,
  namespace14,
  namespace14.default,
  require("node:_stream_wrap"),
  await import("node:_stream_wrap"),
);
describe(
  "node:_stream_writable",
  default15,
  namespace15,
  namespace15.default,
  require("node:_stream_writable"),
  await import("node:_stream_writable"),
);
describe(
  "node:_tls_common",
  default16,
  namespace16,
  namespace16.default,
  require("node:_tls_common"),
  await import("node:_tls_common"),
);
describe(
  "node:_tls_wrap",
  default17,
  namespace17,
  namespace17.default,
  require("node:_tls_wrap"),
  await import("node:_tls_wrap"),
);
describe(
  "node:assert",
  default18,
  namespace18,
  namespace18.default,
  require("node:assert"),
  await import("node:assert"),
);
describe(
  "node:assert/strict",
  default19,
  namespace19,
  namespace19.default,
  require("node:assert/strict"),
  await import("node:assert/strict"),
);
describe(
  "node:async_hooks",
  default20,
  namespace20,
  namespace20.default,
  require("node:async_hooks"),
  await import("node:async_hooks"),
);
describe(
  "node:buffer",
  default21,
  namespace21,
  namespace21.default,
  require("node:buffer"),
  await import("node:buffer"),
);
describe(
  "node:child_process",
  default22,
  namespace22,
  namespace22.default,
  require("node:child_process"),
  await import("node:child_process"),
);
describe(
  "node:cluster",
  default23,
  namespace23,
  namespace23.default,
  require("node:cluster"),
  await import("node:cluster"),
);
describe(
  "node:console",
  default24,
  namespace24,
  namespace24.default,
  require("node:console"),
  await import("node:console"),
);
describe(
  "node:constants",
  default25,
  namespace25,
  namespace25.default,
  require("node:constants"),
  await import("node:constants"),
);
describe(
  "node:crypto",
  default26,
  namespace26,
  namespace26.default,
  require("node:crypto"),
  await import("node:crypto"),
);
describe("node:dgram", default27, namespace27, namespace27.default, require("node:dgram"), await import("node:dgram"));
describe(
  "node:diagnostics_channel",
  default28,
  namespace28,
  namespace28.default,
  require("node:diagnostics_channel"),
  await import("node:diagnostics_channel"),
);
describe("node:dns", default29, namespace29, namespace29.default, require("node:dns"), await import("node:dns"));
describe(
  "node:dns/promises",
  default30,
  namespace30,
  namespace30.default,
  require("node:dns/promises"),
  await import("node:dns/promises"),
);
describe(
  "node:domain",
  default31,
  namespace31,
  namespace31.default,
  require("node:domain"),
  await import("node:domain"),
);
describe("node:fs", default32, namespace32, namespace32.default, require("node:fs"), await import("node:fs"));
describe(
  "node:fs/promises",
  default33,
  namespace33,
  namespace33.default,
  require("node:fs/promises"),
  await import("node:fs/promises"),
);
describe("node:http", default34, namespace34, namespace34.default, require("node:http"), await import("node:http"));
describe("node:http2", default35, namespace35, namespace35.default, require("node:http2"), await import("node:http2"));
describe("node:https", default36, namespace36, namespace36.default, require("node:https"), await import("node:https"));
describe(
  "node:inspector",
  default37,
  namespace37,
  namespace37.default,
  require("node:inspector"),
  await import("node:inspector"),
);
describe(
  "node:inspector/promises",
  default38,
  namespace38,
  namespace38.default,
  require("node:inspector/promises"),
  await import("node:inspector/promises"),
);
describe(
  "node:module",
  default39,
  namespace39,
  namespace39.default,
  require("node:module"),
  await import("node:module"),
);
describe("node:net", default40, namespace40, namespace40.default, require("node:net"), await import("node:net"));
describe("node:os", default41, namespace41, namespace41.default, require("node:os"), await import("node:os"));
describe("node:path", default42, namespace42, namespace42.default, require("node:path"), await import("node:path"));
describe(
  "node:path/posix",
  default43,
  namespace43,
  namespace43.default,
  require("node:path/posix"),
  await import("node:path/posix"),
);
describe(
  "node:path/win32",
  default44,
  namespace44,
  namespace44.default,
  require("node:path/win32"),
  await import("node:path/win32"),
);
describe(
  "node:perf_hooks",
  default45,
  namespace45,
  namespace45.default,
  require("node:perf_hooks"),
  await import("node:perf_hooks"),
);
describe(
  "node:process",
  default46,
  namespace46,
  namespace46.default,
  require("node:process"),
  await import("node:process"),
);
describe(
  "node:punycode",
  default47,
  namespace47,
  namespace47.default,
  require("node:punycode"),
  await import("node:punycode"),
);
describe(
  "node:querystring",
  default48,
  namespace48,
  namespace48.default,
  require("node:querystring"),
  await import("node:querystring"),
);
describe(
  "node:readline",
  default49,
  namespace49,
  namespace49.default,
  require("node:readline"),
  await import("node:readline"),
);
describe(
  "node:readline/promises",
  default50,
  namespace50,
  namespace50.default,
  require("node:readline/promises"),
  await import("node:readline/promises"),
);
describe(
  "node:sqlite",
  default51,
  namespace51,
  namespace51.default,
  require("node:sqlite"),
  await import("node:sqlite"),
);
describe(
  "node:stream",
  default52,
  namespace52,
  namespace52.default,
  require("node:stream"),
  await import("node:stream"),
);
describe(
  "node:stream/consumers",
  default53,
  namespace53,
  namespace53.default,
  require("node:stream/consumers"),
  await import("node:stream/consumers"),
);
describe(
  "node:stream/promises",
  default54,
  namespace54,
  namespace54.default,
  require("node:stream/promises"),
  await import("node:stream/promises"),
);
describe(
  "node:stream/web",
  default55,
  namespace55,
  namespace55.default,
  require("node:stream/web"),
  await import("node:stream/web"),
);
describe(
  "node:string_decoder",
  default56,
  namespace56,
  namespace56.default,
  require("node:string_decoder"),
  await import("node:string_decoder"),
);
describe(
  "node:timers",
  default57,
  namespace57,
  namespace57.default,
  require("node:timers"),
  await import("node:timers"),
);
describe(
  "node:timers/promises",
  default58,
  namespace58,
  namespace58.default,
  require("node:timers/promises"),
  await import("node:timers/promises"),
);
describe("node:tls", default59, namespace59, namespace59.default, require("node:tls"), await import("node:tls"));
describe(
  "node:trace_events",
  default60,
  namespace60,
  namespace60.default,
  require("node:trace_events"),
  await import("node:trace_events"),
);
describe("node:url", default61, namespace61, namespace61.default, require("node:url"), await import("node:url"));
describe("node:util", default62, namespace62, namespace62.default, require("node:util"), await import("node:util"));
describe(
  "node:util/types",
  default63,
  namespace63,
  namespace63.default,
  require("node:util/types"),
  await import("node:util/types"),
);
describe("node:v8", default64, namespace64, namespace64.default, require("node:v8"), await import("node:v8"));
describe("node:vm", default65, namespace65, namespace65.default, require("node:vm"), await import("node:vm"));
describe("node:wasi", default66, namespace66, namespace66.default, require("node:wasi"), await import("node:wasi"));
describe(
  "node:worker_threads",
  default67,
  namespace67,
  namespace67.default,
  require("node:worker_threads"),
  await import("node:worker_threads"),
);
describe("node:zlib", default68, namespace68, namespace68.default, require("node:zlib"), await import("node:zlib"));
describe("undici", default69, namespace69, namespace69.default, require("undici"), await import("undici"));
describe(
  "utf-8-validate",
  default70,
  namespace70,
  namespace70.default,
  require("utf-8-validate"),
  await import("utf-8-validate"),
);
describe("ws", default71, namespace71, namespace71.default, require("ws"), await import("ws"));
