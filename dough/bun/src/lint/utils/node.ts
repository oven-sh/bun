"use on demand";
"use among threads";
import { listed, orderOfBytes, repeated } from "../../../rust/buf.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import { letters } from "dough";
import {
  V_1_0_0,
  V_10_0_0,
  V_15_0_0,
  V_0_5_0,
  V_14_17_0,
  V_15_1_0,
  V_6_0_0,
  V_14_0_0,
  V_8_0_0,
  V_19_0_0,
  V_7_6_0,
  V_12_0_0,
  V_14_18_0,
  V_16_0_0,
  V_17_0_0,
  V_20_12_0,
  V_21_0_0,
  V_21_7_0,
  V_22_13_0,
  V_23_0_0,
  V_23_4_0,
  V_16_7_0,
  V_16_5_0,
  V_16_17_0,
  V_18_0_0,
  V_22_3_0,
  V_22_7_0,
  V_18_17_0,
  V_19_9_0,
  V_20_0_0,
  V_15_3_0,
  V_8_5_0,
  V_0_11_5,
  V_3_0_0,
  V_0_4_0,
  V_0_7_0,
  V_0_8_0,
  V_0_9_4,
  V_20_2_0,
  V_13_4_0,
  V_11_7_0,
  V_0_11_13,
  V_0_11_3,
} from "../tables.ts";

const V_0_9_7: Bytes = listed([0, 9, 7]);
const V_0_7_12: Bytes = listed([0, 7, 12]);
const V_10_1_0: Bytes = listed([10, 1, 0]);
const V_8_8_0: Bytes = listed([8, 8, 0]);
const V_26_9_0: Bytes = listed([26, 9, 0]);
const V_0_0_0: Bytes = listed([0, 0, 0]);
const V_0_11_1: Bytes = listed([0, 11, 1]);
const V_4_4_0: Bytes = listed([4, 4, 0]);
const V_5_0_0: Bytes = listed([5, 0, 0]);
const V_5_2_0: Bytes = listed([5, 2, 0]);
const V_13_5_0: Bytes = listed([13, 5, 0]);
const V_26_0_0: Bytes = listed([26, 0, 0]);
const V_1_4_1: Bytes = listed([1, 4, 1]);
const NEVER: Bytes = repeated(255, 3);

/** The default version. */
const CURRENT: [u32, u32, u32] = [24, 0, 0];

/**
 * `core.json` of is-core-module 2.17.0. For each name, the ranges of Node.js versions that have it: from the first
 * version up to, but not including, the second. Sorted.
 */
const MODULES: Lasting<[Bytes, Lasting<[Bytes, Bytes][]>][]> = [
  [letters("_debug_agent"), [[V_1_0_0, V_8_0_0]]],
  [letters("_debugger"), [[V_0_0_0, V_8_0_0]]],
  [letters("_http_agent"), [[V_0_11_1, kept(NEVER)]]],
  [letters("_http_client"), [[V_0_11_1, kept(NEVER)]]],
  [letters("_http_common"), [[V_0_11_1, kept(NEVER)]]],
  [letters("_http_incoming"), [[V_0_11_1, kept(NEVER)]]],
  [letters("_http_outgoing"), [[V_0_11_1, kept(NEVER)]]],
  [letters("_http_server"), [[V_0_11_1, kept(NEVER)]]],
  [letters("_linklist"), [[V_0_0_0, V_8_0_0]]],
  [letters("_stream_duplex"), [[V_0_9_4, V_26_0_0]]],
  [letters("_stream_passthrough"), [[V_0_9_4, V_26_0_0]]],
  [letters("_stream_readable"), [[V_0_9_4, V_26_0_0]]],
  [letters("_stream_transform"), [[V_0_9_4, V_26_0_0]]],
  [letters("_stream_wrap"), [[V_1_4_1, V_26_0_0]]],
  [letters("_stream_writable"), [[V_0_9_4, V_26_0_0]]],
  [letters("_tls_common"), [[V_0_11_13, kept(NEVER)]]],
  [letters("_tls_legacy"), [[V_0_11_3, V_10_0_0]]],
  [letters("_tls_wrap"), [[V_0_11_3, kept(NEVER)]]],
  [letters("assert"), [[V_0_0_0, kept(NEVER)]]],
  [letters("assert/strict"), [[V_15_0_0, kept(NEVER)]]],
  [letters("async_hooks"), [[V_8_0_0, kept(NEVER)]]],
  [letters("buffer"), [[V_0_0_0, kept(NEVER)]]],
  [letters("buffer_ieee754"), [[V_0_5_0, V_0_9_7]]],
  [letters("child_process"), [[V_0_0_0, kept(NEVER)]]],
  [letters("cluster"), [[V_0_5_0, kept(NEVER)]]],
  [letters("console"), [[V_0_0_0, kept(NEVER)]]],
  [letters("constants"), [[V_0_0_0, kept(NEVER)]]],
  [letters("crypto"), [[V_0_0_0, kept(NEVER)]]],
  [letters("dgram"), [[V_0_0_0, kept(NEVER)]]],
  [
    letters("diagnostics_channel"),
    [
      [V_14_17_0, V_15_0_0],
      [V_15_1_0, kept(NEVER)],
    ],
  ],
  [letters("dns"), [[V_0_0_0, kept(NEVER)]]],
  [letters("dns/promises"), [[V_15_0_0, kept(NEVER)]]],
  [letters("domain"), [[V_0_7_12, kept(NEVER)]]],
  [letters("events"), [[V_0_0_0, kept(NEVER)]]],
  [letters("freelist"), [[V_0_0_0, V_6_0_0]]],
  [letters("fs"), [[V_0_0_0, kept(NEVER)]]],
  [
    letters("fs/promises"),
    [
      [V_10_0_0, V_10_1_0],
      [V_14_0_0, kept(NEVER)],
    ],
  ],
  [letters("http"), [[V_0_0_0, kept(NEVER)]]],
  [letters("http2"), [[V_8_8_0, kept(NEVER)]]],
  [letters("https"), [[V_0_0_0, kept(NEVER)]]],
  [letters("inspector"), [[V_8_0_0, kept(NEVER)]]],
  [letters("inspector/promises"), [[V_19_0_0, kept(NEVER)]]],
  [letters("module"), [[V_0_0_0, kept(NEVER)]]],
  [letters("net"), [[V_0_0_0, kept(NEVER)]]],
  [letters("node-inspect/lib/_inspect"), [[V_7_6_0, V_12_0_0]]],
  [letters("node-inspect/lib/internal/inspect_client"), [[V_7_6_0, V_12_0_0]]],
  [letters("node-inspect/lib/internal/inspect_repl"), [[V_7_6_0, V_12_0_0]]],
  [
    letters("node:_http_agent"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:_http_client"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:_http_common"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:_http_incoming"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:_http_outgoing"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:_http_server"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:_stream_duplex"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, V_26_0_0],
    ],
  ],
  [
    letters("node:_stream_passthrough"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, V_26_0_0],
    ],
  ],
  [
    letters("node:_stream_readable"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, V_26_0_0],
    ],
  ],
  [
    letters("node:_stream_transform"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, V_26_0_0],
    ],
  ],
  [
    letters("node:_stream_wrap"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, V_26_0_0],
    ],
  ],
  [
    letters("node:_stream_writable"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, V_26_0_0],
    ],
  ],
  [
    letters("node:_tls_common"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:_tls_wrap"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:assert"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:assert/strict"), [[V_16_0_0, kept(NEVER)]]],
  [
    letters("node:async_hooks"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:buffer"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:child_process"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:cluster"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:console"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:constants"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:crypto"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:dgram"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:diagnostics_channel"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:dns"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:dns/promises"), [[V_16_0_0, kept(NEVER)]]],
  [
    letters("node:domain"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:events"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:ffi"), [[V_26_9_0, kept(NEVER)]]],
  [
    letters("node:fs"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:fs/promises"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:http"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:http2"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:https"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:inspector"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:inspector/promises"), [[V_19_0_0, kept(NEVER)]]],
  [
    letters("node:module"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:net"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:os"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:path"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:path/posix"), [[V_16_0_0, kept(NEVER)]]],
  [letters("node:path/win32"), [[V_16_0_0, kept(NEVER)]]],
  [
    letters("node:perf_hooks"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:process"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:punycode"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:querystring"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:readline"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:readline/promises"), [[V_17_0_0, kept(NEVER)]]],
  [
    letters("node:repl"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:sea"),
    [
      [V_20_12_0, V_21_0_0],
      [V_21_7_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:sqlite"),
    [
      [V_22_13_0, V_23_0_0],
      [V_23_4_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:stream"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:stream/consumers"), [[V_16_7_0, kept(NEVER)]]],
  [letters("node:stream/promises"), [[V_16_0_0, kept(NEVER)]]],
  [letters("node:stream/web"), [[V_16_5_0, kept(NEVER)]]],
  [
    letters("node:string_decoder"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:sys"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:test"),
    [
      [V_16_17_0, V_17_0_0],
      [V_18_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:test/mock_loader"), [[V_22_3_0, V_22_7_0]]],
  [
    letters("node:test/reporters"),
    [
      [V_18_17_0, V_19_0_0],
      [V_19_9_0, kept(NEVER)],
      [V_20_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:timers"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:timers/promises"), [[V_16_0_0, kept(NEVER)]]],
  [
    letters("node:tls"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:trace_events"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:tty"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:url"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:util"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("node:util/types"), [[V_16_0_0, kept(NEVER)]]],
  [
    letters("node:v8"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:vm"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:wasi"),
    [
      [V_18_17_0, V_19_0_0],
      [V_20_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:worker_threads"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [
    letters("node:zlib"),
    [
      [V_14_18_0, V_15_0_0],
      [V_16_0_0, kept(NEVER)],
    ],
  ],
  [letters("os"), [[V_0_0_0, kept(NEVER)]]],
  [letters("path"), [[V_0_0_0, kept(NEVER)]]],
  [letters("path/posix"), [[V_15_3_0, kept(NEVER)]]],
  [letters("path/win32"), [[V_15_3_0, kept(NEVER)]]],
  [letters("perf_hooks"), [[V_8_5_0, kept(NEVER)]]],
  [letters("process"), [[V_1_0_0, kept(NEVER)]]],
  [letters("punycode"), [[V_0_5_0, kept(NEVER)]]],
  [letters("querystring"), [[V_0_0_0, kept(NEVER)]]],
  [letters("readline"), [[V_0_0_0, kept(NEVER)]]],
  [letters("readline/promises"), [[V_17_0_0, kept(NEVER)]]],
  [letters("repl"), [[V_0_0_0, kept(NEVER)]]],
  [letters("smalloc"), [[V_0_11_5, V_3_0_0]]],
  [letters("stream"), [[V_0_0_0, kept(NEVER)]]],
  [letters("stream/consumers"), [[V_16_7_0, kept(NEVER)]]],
  [letters("stream/promises"), [[V_15_0_0, kept(NEVER)]]],
  [letters("stream/web"), [[V_16_5_0, kept(NEVER)]]],
  [letters("string_decoder"), [[V_0_0_0, kept(NEVER)]]],
  [
    letters("sys"),
    [
      [V_0_4_0, V_0_7_0],
      [V_0_8_0, kept(NEVER)],
    ],
  ],
  [letters("test/mock_loader"), [[V_22_3_0, V_22_7_0]]],
  [letters("test/reporters"), [[V_19_9_0, V_20_2_0]]],
  [letters("timers"), [[V_0_0_0, kept(NEVER)]]],
  [letters("timers/promises"), [[V_15_0_0, kept(NEVER)]]],
  [letters("tls"), [[V_0_0_0, kept(NEVER)]]],
  [letters("trace_events"), [[V_10_0_0, kept(NEVER)]]],
  [letters("tty"), [[V_0_0_0, kept(NEVER)]]],
  [letters("url"), [[V_0_0_0, kept(NEVER)]]],
  [letters("util"), [[V_0_0_0, kept(NEVER)]]],
  [letters("util/types"), [[V_15_3_0, kept(NEVER)]]],
  [letters("v8"), [[V_1_0_0, kept(NEVER)]]],
  [letters("v8/tools/arguments"), [[V_10_0_0, V_12_0_0]]],
  [
    letters("v8/tools/codemap"),
    [
      [V_4_4_0, V_5_0_0],
      [V_5_2_0, V_12_0_0],
    ],
  ],
  [
    letters("v8/tools/consarray"),
    [
      [V_4_4_0, V_5_0_0],
      [V_5_2_0, V_12_0_0],
    ],
  ],
  [
    letters("v8/tools/csvparser"),
    [
      [V_4_4_0, V_5_0_0],
      [V_5_2_0, V_12_0_0],
    ],
  ],
  [
    letters("v8/tools/logreader"),
    [
      [V_4_4_0, V_5_0_0],
      [V_5_2_0, V_12_0_0],
    ],
  ],
  [
    letters("v8/tools/profile_view"),
    [
      [V_4_4_0, V_5_0_0],
      [V_5_2_0, V_12_0_0],
    ],
  ],
  [
    letters("v8/tools/splaytree"),
    [
      [V_4_4_0, V_5_0_0],
      [V_5_2_0, V_12_0_0],
    ],
  ],
  [letters("vm"), [[V_0_0_0, kept(NEVER)]]],
  [
    letters("wasi"),
    [
      [V_13_4_0, V_13_5_0],
      [V_18_17_0, V_19_0_0],
      [V_20_0_0, kept(NEVER)],
    ],
  ],
  [letters("worker_threads"), [[V_11_7_0, kept(NEVER)]]],
  [letters("zlib"), [[V_0_5_0, kept(NEVER)]]],
];

/** True if `specifier` is a Node.js module, with or without `node:`. */
export function isBuiltinModule(specifier: Bytes): boolean {
  return isBuiltinModuleIn(specifier, CURRENT);
}

/** `isCoreModule(specifier, version)` */
export function isBuiltinModuleIn(specifier: Bytes, version: [u32, u32, u32]): boolean {
  const result = searchBy(MODULES, x => orderOfBytes(x[0], specifier));
  const found = !(result instanceof ThrownUsize) ? result : null;
  const bytess = found !== null ? (found < 161 ? MODULES[found] : null) : null;
  if (bytess === null) return false;
  const ranges = bytess[1];
  let holds: boolean = false;
  for (const [first, end] of ranges) {
    const all = kept(first);
    const x = all[0];
    const versionX = version[0];
    const allX = all[1];
    const x2 = version[1];
    const x3 = all[2];
    const x4 = version[2];
    if ((orderOf(x, versionX) || orderOf(allX, x2) || orderOf(x3, x4)) <= 0) {
      const bytes = kept(end);
      const x5 = version[0];
      const bytesX = bytes[0];
      const x6 = version[1];
      const x7 = bytes[1];
      const x8 = version[2];
      const x9 = bytes[2];
      if ((orderOf(x5, bytesX) || orderOf(x6, x7) || orderOf(x8, x9)) < 0) {
        holds = true;
        break;
      }
    }
  }
  return holds;
}
