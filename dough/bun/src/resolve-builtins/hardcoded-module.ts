"use on demand";
import { stripPrefix } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isText, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { type Aim, ToPlace } from "../../rust/pointers.ts";
import { only, pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import { Tag } from "../ast/import-record.ts";
import { type Target, targetIsBun, targetIsNode } from "../ast/target.ts";
import { sortedKeyIndex } from "../bun-core/comptime-string-map.ts";
import { zStrFromSliceWithNul } from "../bun-core/util.ts";
import {
  type AutoHashContext,
  HashMap,
  MapEntryKind,
  OfAutoHashContext24,
  autoHashContextCtxEql_U8s,
  autoHashContextCtxEql_U8s_2,
  autoHashContextCtxHash_U8s_2,
} from "../collections/zig-hash-map.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";

/**
 * Contains the list of built-in modules from the perspective of the module
 * loader. This logic is duplicated for `isBuiltinModule` and the like.
 */
export class Alias implements Value {
  constructor(
    readonly path: Bytes,
    readonly tag: Tag,
    readonly nodeBuiltin: boolean,
    readonly nodeOnlyPrefix: boolean,
  ) {}

  static has(name: Bytes, target: Target, cfg: boolean): boolean {
    return Alias.get(name, target, cfg) !== null;
  }

  static get(name: Bytes, target: Target, cfg: boolean): Alias | null {
    // Without `--experimental-stream-iter` the aliases stay invisible so
    // the bare specifier falls through to filesystem resolution
    // ("Cannot find module") and the node:-prefixed one reports
    // "No such built-in module", matching node.
    if (streamIterAliasGated(name)) return null;
    if (targetIsBun(target)) {
      if (cfg) return lookup(BUN_TEST_ALIAS_MAP, name);
      return lookup(BUN_ALIAS_MAP, name);
    }
    if (targetIsNode(target)) return lookup(NODE_ALIAS_MAP, name);
    return null;
  }

  /** Programs import `bun:fs` (#16883), so `bun:` + a bare Node builtin name means that builtin. */
  static bunPrefixedBuiltin(specifier: Bytes): Bytes | null {
    "use inline";
    const rest = stripPrefix(specifier, "bun:");
    if (rest === null) return null;
    return Alias.bareNodeBuiltin(rest);
  }

  static bareNodeBuiltin(name: Bytes): Bytes | null {
    "use cold";
    return !startsWithText(name, "node:") && !isStreamIterAlias(name) && lookup(NODE_ALIAS_MAP, name) !== null ? name : null;
  }
}

const COMMON_ALIAS_KVS: Lasting<[Bytes, Alias][]> = [
  [letters("node:assert"), new Alias(zStrFromSliceWithNul(letters("node:assert\u0000")), Tag.Builtin, true, false)],
  [letters("node:assert/strict"), new Alias(zStrFromSliceWithNul(letters("node:assert/strict\u0000")), Tag.Builtin, true, false)],
  [letters("node:async_hooks"), new Alias(zStrFromSliceWithNul(letters("node:async_hooks\u0000")), Tag.Builtin, true, false)],
  [letters("node:buffer"), new Alias(zStrFromSliceWithNul(letters("node:buffer\u0000")), Tag.Builtin, true, false)],
  [letters("node:child_process"), new Alias(zStrFromSliceWithNul(letters("node:child_process\u0000")), Tag.Builtin, true, false)],
  [letters("node:cluster"), new Alias(zStrFromSliceWithNul(letters("node:cluster\u0000")), Tag.Builtin, true, false)],
  [letters("node:console"), new Alias(zStrFromSliceWithNul(letters("node:console\u0000")), Tag.Builtin, true, false)],
  [letters("node:constants"), new Alias(zStrFromSliceWithNul(letters("node:constants\u0000")), Tag.Builtin, true, false)],
  [letters("node:crypto"), new Alias(zStrFromSliceWithNul(letters("node:crypto\u0000")), Tag.Builtin, true, false)],
  [letters("node:dgram"), new Alias(zStrFromSliceWithNul(letters("node:dgram\u0000")), Tag.Builtin, true, false)],
  [
    letters("node:diagnostics_channel"),
    new Alias(zStrFromSliceWithNul(letters("node:diagnostics_channel\u0000")), Tag.Builtin, true, false),
  ],
  [letters("node:dns"), new Alias(zStrFromSliceWithNul(letters("node:dns\u0000")), Tag.Builtin, true, false)],
  [letters("node:dns/promises"), new Alias(zStrFromSliceWithNul(letters("node:dns/promises\u0000")), Tag.Builtin, true, false)],
  [letters("node:domain"), new Alias(zStrFromSliceWithNul(letters("node:domain\u0000")), Tag.Builtin, true, false)],
  [letters("node:events"), new Alias(zStrFromSliceWithNul(letters("node:events\u0000")), Tag.Builtin, true, false)],
  [letters("node:fs"), new Alias(zStrFromSliceWithNul(letters("node:fs\u0000")), Tag.Builtin, true, false)],
  [letters("node:fs/promises"), new Alias(zStrFromSliceWithNul(letters("node:fs/promises\u0000")), Tag.Builtin, true, false)],
  [letters("node:http"), new Alias(zStrFromSliceWithNul(letters("node:http\u0000")), Tag.Builtin, true, false)],
  [letters("node:http2"), new Alias(zStrFromSliceWithNul(letters("node:http2\u0000")), Tag.Builtin, true, false)],
  [letters("node:https"), new Alias(zStrFromSliceWithNul(letters("node:https\u0000")), Tag.Builtin, true, false)],
  [letters("node:inspector"), new Alias(zStrFromSliceWithNul(letters("node:inspector\u0000")), Tag.Builtin, true, false)],
  [letters("node:inspector/promises"), new Alias(zStrFromSliceWithNul(letters("node:inspector/promises\u0000")), Tag.Builtin, true, false)],
  [letters("node:module"), new Alias(zStrFromSliceWithNul(letters("node:module\u0000")), Tag.Builtin, true, false)],
  [letters("node:net"), new Alias(zStrFromSliceWithNul(letters("node:net\u0000")), Tag.Builtin, true, false)],
  [letters("node:os"), new Alias(zStrFromSliceWithNul(letters("node:os\u0000")), Tag.Builtin, true, false)],
  [letters("node:path"), new Alias(zStrFromSliceWithNul(letters("node:path\u0000")), Tag.Builtin, true, false)],
  [letters("node:path/posix"), new Alias(zStrFromSliceWithNul(letters("node:path/posix\u0000")), Tag.Builtin, true, false)],
  [letters("node:path/win32"), new Alias(zStrFromSliceWithNul(letters("node:path/win32\u0000")), Tag.Builtin, true, false)],
  [letters("node:perf_hooks"), new Alias(zStrFromSliceWithNul(letters("node:perf_hooks\u0000")), Tag.Builtin, true, false)],
  [letters("node:process"), new Alias(zStrFromSliceWithNul(letters("node:process\u0000")), Tag.Builtin, true, false)],
  [letters("node:punycode"), new Alias(zStrFromSliceWithNul(letters("node:punycode\u0000")), Tag.Builtin, true, false)],
  [letters("node:querystring"), new Alias(zStrFromSliceWithNul(letters("node:querystring\u0000")), Tag.Builtin, true, false)],
  [letters("node:readline"), new Alias(zStrFromSliceWithNul(letters("node:readline\u0000")), Tag.Builtin, true, false)],
  [letters("node:readline/promises"), new Alias(zStrFromSliceWithNul(letters("node:readline/promises\u0000")), Tag.Builtin, true, false)],
  [letters("node:repl"), new Alias(zStrFromSliceWithNul(letters("node:repl\u0000")), Tag.Builtin, true, false)],
  [letters("node:stream"), new Alias(zStrFromSliceWithNul(letters("node:stream\u0000")), Tag.Builtin, true, false)],
  [letters("node:stream/consumers"), new Alias(zStrFromSliceWithNul(letters("node:stream/consumers\u0000")), Tag.Builtin, true, false)],
  [letters("node:stream/iter"), new Alias(zStrFromSliceWithNul(letters("node:stream/iter\u0000")), Tag.Builtin, true, false)],
  [letters("node:zlib/iter"), new Alias(zStrFromSliceWithNul(letters("node:zlib/iter\u0000")), Tag.Builtin, true, false)],
  [letters("node:stream/promises"), new Alias(zStrFromSliceWithNul(letters("node:stream/promises\u0000")), Tag.Builtin, true, false)],
  [letters("node:stream/web"), new Alias(zStrFromSliceWithNul(letters("node:stream/web\u0000")), Tag.Builtin, true, false)],
  [letters("node:string_decoder"), new Alias(zStrFromSliceWithNul(letters("node:string_decoder\u0000")), Tag.Builtin, true, false)],
  [letters("node:timers"), new Alias(zStrFromSliceWithNul(letters("node:timers\u0000")), Tag.Builtin, true, false)],
  [letters("node:timers/promises"), new Alias(zStrFromSliceWithNul(letters("node:timers/promises\u0000")), Tag.Builtin, true, false)],
  [letters("node:tls"), new Alias(zStrFromSliceWithNul(letters("node:tls\u0000")), Tag.Builtin, true, false)],
  [letters("node:trace_events"), new Alias(zStrFromSliceWithNul(letters("node:trace_events\u0000")), Tag.Builtin, true, false)],
  [letters("node:tty"), new Alias(zStrFromSliceWithNul(letters("node:tty\u0000")), Tag.Builtin, true, false)],
  [letters("node:url"), new Alias(zStrFromSliceWithNul(letters("node:url\u0000")), Tag.Builtin, true, false)],
  [letters("node:util"), new Alias(zStrFromSliceWithNul(letters("node:util\u0000")), Tag.Builtin, true, false)],
  [letters("node:util/types"), new Alias(zStrFromSliceWithNul(letters("node:util/types\u0000")), Tag.Builtin, true, false)],
  [letters("node:v8"), new Alias(zStrFromSliceWithNul(letters("node:v8\u0000")), Tag.Builtin, true, false)],
  [letters("node:vm"), new Alias(zStrFromSliceWithNul(letters("node:vm\u0000")), Tag.Builtin, true, false)],
  [letters("node:wasi"), new Alias(zStrFromSliceWithNul(letters("node:wasi\u0000")), Tag.Builtin, true, false)],
  [letters("node:worker_threads"), new Alias(zStrFromSliceWithNul(letters("node:worker_threads\u0000")), Tag.Builtin, true, false)],
  [letters("node:zlib"), new Alias(zStrFromSliceWithNul(letters("node:zlib\u0000")), Tag.Builtin, true, false)],
  [letters("node:sqlite"), new Alias(zStrFromSliceWithNul(letters("node:sqlite\u0000")), Tag.Builtin, true, true)],
  [letters("node:test"), new Alias(zStrFromSliceWithNul(letters("node:test\u0000")), Tag.Builtin, true, true)],
  [letters("node:quic"), new Alias(zStrFromSliceWithNul(letters("node:quic\u0000")), Tag.Builtin, true, true)],
  [letters("assert"), new Alias(zStrFromSliceWithNul(letters("node:assert\u0000")), Tag.Builtin, true, false)],
  [letters("assert/strict"), new Alias(zStrFromSliceWithNul(letters("node:assert/strict\u0000")), Tag.Builtin, true, false)],
  [letters("async_hooks"), new Alias(zStrFromSliceWithNul(letters("node:async_hooks\u0000")), Tag.Builtin, true, false)],
  [letters("buffer"), new Alias(zStrFromSliceWithNul(letters("node:buffer\u0000")), Tag.Builtin, true, false)],
  [letters("child_process"), new Alias(zStrFromSliceWithNul(letters("node:child_process\u0000")), Tag.Builtin, true, false)],
  [letters("cluster"), new Alias(zStrFromSliceWithNul(letters("node:cluster\u0000")), Tag.Builtin, true, false)],
  [letters("console"), new Alias(zStrFromSliceWithNul(letters("node:console\u0000")), Tag.Builtin, true, false)],
  [letters("constants"), new Alias(zStrFromSliceWithNul(letters("node:constants\u0000")), Tag.Builtin, true, false)],
  [letters("crypto"), new Alias(zStrFromSliceWithNul(letters("node:crypto\u0000")), Tag.Builtin, true, false)],
  [letters("dgram"), new Alias(zStrFromSliceWithNul(letters("node:dgram\u0000")), Tag.Builtin, true, false)],
  [letters("diagnostics_channel"), new Alias(zStrFromSliceWithNul(letters("node:diagnostics_channel\u0000")), Tag.Builtin, true, false)],
  [letters("dns"), new Alias(zStrFromSliceWithNul(letters("node:dns\u0000")), Tag.Builtin, true, false)],
  [letters("dns/promises"), new Alias(zStrFromSliceWithNul(letters("node:dns/promises\u0000")), Tag.Builtin, true, false)],
  [letters("domain"), new Alias(zStrFromSliceWithNul(letters("node:domain\u0000")), Tag.Builtin, true, false)],
  [letters("events"), new Alias(zStrFromSliceWithNul(letters("node:events\u0000")), Tag.Builtin, true, false)],
  [letters("fs"), new Alias(zStrFromSliceWithNul(letters("node:fs\u0000")), Tag.Builtin, true, false)],
  [letters("fs/promises"), new Alias(zStrFromSliceWithNul(letters("node:fs/promises\u0000")), Tag.Builtin, true, false)],
  [letters("http"), new Alias(zStrFromSliceWithNul(letters("node:http\u0000")), Tag.Builtin, true, false)],
  [letters("http2"), new Alias(zStrFromSliceWithNul(letters("node:http2\u0000")), Tag.Builtin, true, false)],
  [letters("https"), new Alias(zStrFromSliceWithNul(letters("node:https\u0000")), Tag.Builtin, true, false)],
  [letters("inspector"), new Alias(zStrFromSliceWithNul(letters("node:inspector\u0000")), Tag.Builtin, true, false)],
  [letters("inspector/promises"), new Alias(zStrFromSliceWithNul(letters("node:inspector/promises\u0000")), Tag.Builtin, true, false)],
  [letters("module"), new Alias(zStrFromSliceWithNul(letters("node:module\u0000")), Tag.Builtin, true, false)],
  [letters("net"), new Alias(zStrFromSliceWithNul(letters("node:net\u0000")), Tag.Builtin, true, false)],
  [letters("os"), new Alias(zStrFromSliceWithNul(letters("node:os\u0000")), Tag.Builtin, true, false)],
  [letters("path"), new Alias(zStrFromSliceWithNul(letters("node:path\u0000")), Tag.Builtin, true, false)],
  [letters("path/posix"), new Alias(zStrFromSliceWithNul(letters("node:path/posix\u0000")), Tag.Builtin, true, false)],
  [letters("path/win32"), new Alias(zStrFromSliceWithNul(letters("node:path/win32\u0000")), Tag.Builtin, true, false)],
  [letters("perf_hooks"), new Alias(zStrFromSliceWithNul(letters("node:perf_hooks\u0000")), Tag.Builtin, true, false)],
  [letters("process"), new Alias(zStrFromSliceWithNul(letters("node:process\u0000")), Tag.Builtin, true, false)],
  [letters("punycode"), new Alias(zStrFromSliceWithNul(letters("node:punycode\u0000")), Tag.Builtin, true, false)],
  [letters("querystring"), new Alias(zStrFromSliceWithNul(letters("node:querystring\u0000")), Tag.Builtin, true, false)],
  [letters("readline"), new Alias(zStrFromSliceWithNul(letters("node:readline\u0000")), Tag.Builtin, true, false)],
  [letters("readline/promises"), new Alias(zStrFromSliceWithNul(letters("node:readline/promises\u0000")), Tag.Builtin, true, false)],
  [letters("repl"), new Alias(zStrFromSliceWithNul(letters("node:repl\u0000")), Tag.Builtin, true, false)],
  [letters("stream"), new Alias(zStrFromSliceWithNul(letters("node:stream\u0000")), Tag.Builtin, true, false)],
  [letters("stream/consumers"), new Alias(zStrFromSliceWithNul(letters("node:stream/consumers\u0000")), Tag.Builtin, true, false)],
  [letters("stream/iter"), new Alias(zStrFromSliceWithNul(letters("node:stream/iter\u0000")), Tag.Builtin, true, false)],
  [letters("zlib/iter"), new Alias(zStrFromSliceWithNul(letters("node:zlib/iter\u0000")), Tag.Builtin, true, false)],
  [letters("stream/promises"), new Alias(zStrFromSliceWithNul(letters("node:stream/promises\u0000")), Tag.Builtin, true, false)],
  [letters("stream/web"), new Alias(zStrFromSliceWithNul(letters("node:stream/web\u0000")), Tag.Builtin, true, false)],
  [letters("string_decoder"), new Alias(zStrFromSliceWithNul(letters("node:string_decoder\u0000")), Tag.Builtin, true, false)],
  [letters("timers"), new Alias(zStrFromSliceWithNul(letters("node:timers\u0000")), Tag.Builtin, true, false)],
  [letters("timers/promises"), new Alias(zStrFromSliceWithNul(letters("node:timers/promises\u0000")), Tag.Builtin, true, false)],
  [letters("tls"), new Alias(zStrFromSliceWithNul(letters("node:tls\u0000")), Tag.Builtin, true, false)],
  [letters("trace_events"), new Alias(zStrFromSliceWithNul(letters("node:trace_events\u0000")), Tag.Builtin, true, false)],
  [letters("tty"), new Alias(zStrFromSliceWithNul(letters("node:tty\u0000")), Tag.Builtin, true, false)],
  [letters("url"), new Alias(zStrFromSliceWithNul(letters("node:url\u0000")), Tag.Builtin, true, false)],
  [letters("util"), new Alias(zStrFromSliceWithNul(letters("node:util\u0000")), Tag.Builtin, true, false)],
  [letters("util/types"), new Alias(zStrFromSliceWithNul(letters("node:util/types\u0000")), Tag.Builtin, true, false)],
  [letters("v8"), new Alias(zStrFromSliceWithNul(letters("node:v8\u0000")), Tag.Builtin, true, false)],
  [letters("vm"), new Alias(zStrFromSliceWithNul(letters("node:vm\u0000")), Tag.Builtin, true, false)],
  [letters("wasi"), new Alias(zStrFromSliceWithNul(letters("node:wasi\u0000")), Tag.Builtin, true, false)],
  [letters("worker_threads"), new Alias(zStrFromSliceWithNul(letters("node:worker_threads\u0000")), Tag.Builtin, true, false)],
  [letters("zlib"), new Alias(zStrFromSliceWithNul(letters("node:zlib\u0000")), Tag.Builtin, true, false)],
  [letters("node:_http_agent"), new Alias(zStrFromSliceWithNul(letters("node:_http_agent\u0000")), Tag.Builtin, true, false)],
  [letters("node:_http_client"), new Alias(zStrFromSliceWithNul(letters("node:_http_client\u0000")), Tag.Builtin, true, false)],
  [letters("node:_http_common"), new Alias(zStrFromSliceWithNul(letters("node:_http_common\u0000")), Tag.Builtin, true, false)],
  [letters("node:_http_incoming"), new Alias(zStrFromSliceWithNul(letters("node:_http_incoming\u0000")), Tag.Builtin, true, false)],
  [letters("node:_http_outgoing"), new Alias(zStrFromSliceWithNul(letters("node:_http_outgoing\u0000")), Tag.Builtin, true, false)],
  [letters("node:_http_server"), new Alias(zStrFromSliceWithNul(letters("node:_http_server\u0000")), Tag.Builtin, true, false)],
  [letters("_http_agent"), new Alias(zStrFromSliceWithNul(letters("node:_http_agent\u0000")), Tag.Builtin, true, false)],
  [letters("_http_client"), new Alias(zStrFromSliceWithNul(letters("node:_http_client\u0000")), Tag.Builtin, true, false)],
  [letters("_http_common"), new Alias(zStrFromSliceWithNul(letters("node:_http_common\u0000")), Tag.Builtin, true, false)],
  [letters("_http_incoming"), new Alias(zStrFromSliceWithNul(letters("node:_http_incoming\u0000")), Tag.Builtin, true, false)],
  [letters("_http_outgoing"), new Alias(zStrFromSliceWithNul(letters("node:_http_outgoing\u0000")), Tag.Builtin, true, false)],
  [letters("_http_server"), new Alias(zStrFromSliceWithNul(letters("node:_http_server\u0000")), Tag.Builtin, true, false)],
  [letters("sys"), new Alias(zStrFromSliceWithNul(letters("node:util\u0000")), Tag.Builtin, true, false)],
  [letters("node:sys"), new Alias(zStrFromSliceWithNul(letters("node:util\u0000")), Tag.Builtin, true, false)],
  [letters("node:_stream_duplex"), new Alias(zStrFromSliceWithNul(letters("node:_stream_duplex\u0000")), Tag.Builtin, true, false)],
  [
    letters("node:_stream_passthrough"),
    new Alias(zStrFromSliceWithNul(letters("node:_stream_passthrough\u0000")), Tag.Builtin, true, false),
  ],
  [letters("node:_stream_readable"), new Alias(zStrFromSliceWithNul(letters("node:_stream_readable\u0000")), Tag.Builtin, true, false)],
  [letters("node:_stream_transform"), new Alias(zStrFromSliceWithNul(letters("node:_stream_transform\u0000")), Tag.Builtin, true, false)],
  [letters("node:_stream_wrap"), new Alias(zStrFromSliceWithNul(letters("node:_stream_wrap\u0000")), Tag.Builtin, true, false)],
  [letters("node:_stream_writable"), new Alias(zStrFromSliceWithNul(letters("node:_stream_writable\u0000")), Tag.Builtin, true, false)],
  [letters("node:_tls_wrap"), new Alias(zStrFromSliceWithNul(letters("node:_tls_wrap\u0000")), Tag.Builtin, true, false)],
  [letters("node:_tls_common"), new Alias(zStrFromSliceWithNul(letters("node:_tls_common\u0000")), Tag.Builtin, true, false)],
  [letters("_stream_duplex"), new Alias(zStrFromSliceWithNul(letters("node:_stream_duplex\u0000")), Tag.Builtin, true, false)],
  [letters("_stream_passthrough"), new Alias(zStrFromSliceWithNul(letters("node:_stream_passthrough\u0000")), Tag.Builtin, true, false)],
  [letters("_stream_readable"), new Alias(zStrFromSliceWithNul(letters("node:_stream_readable\u0000")), Tag.Builtin, true, false)],
  [letters("_stream_transform"), new Alias(zStrFromSliceWithNul(letters("node:_stream_transform\u0000")), Tag.Builtin, true, false)],
  [letters("_stream_wrap"), new Alias(zStrFromSliceWithNul(letters("node:_stream_wrap\u0000")), Tag.Builtin, true, false)],
  [letters("_stream_writable"), new Alias(zStrFromSliceWithNul(letters("node:_stream_writable\u0000")), Tag.Builtin, true, false)],
  [letters("_tls_wrap"), new Alias(zStrFromSliceWithNul(letters("node:_tls_wrap\u0000")), Tag.Builtin, true, false)],
  [letters("_tls_common"), new Alias(zStrFromSliceWithNul(letters("node:_tls_common\u0000")), Tag.Builtin, true, false)],
];

const BUN_EXTRA_ALIAS_KVS: Lasting<[Bytes, Alias][]> = [
  [
    letters("bun"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun\u0000")), Tag.Bun, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("bun:test"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:test\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("bun:test/vitest"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("bun:test/vitest\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("bun:bake"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:bake\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("bun:ffi"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:ffi\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("bun:jsc"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:jsc\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("bun:main"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:main\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("bun:sqlite"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("bun:sqlite\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("bun:wrap"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:wrap\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("bun:internal-for-testing"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("bun:internal-for-testing\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("internal/cluster/round_robin_handle"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("internal:cluster/RoundRobinHandle\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("internal/repl"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("internal/repl\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("internal/repl/await"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("internal/repl/await\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("internal/repl/history"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("internal/repl/history\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("internal/util/inspect"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("internal/util/inspect\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("internal/test/binding"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("internal/test/binding\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("ffi"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:ffi\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("@vercel/fetch"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("@vercel/fetch\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("isomorphic-fetch"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("isomorphic-fetch\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("node-fetch"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("node-fetch\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("undici"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("undici\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("utf-8-validate"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("utf-8-validate\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("ws"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("ws\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("ws/lib/websocket"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("ws\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("abort-controller"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("abort-controller\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("abort-controller/polyfill"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("abort-controller\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("next/dist/compiled/ws"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("ws\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("next/dist/compiled/node-fetch"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("node-fetch\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
  [
    letters("next/dist/compiled/undici"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("undici\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
];

const BUN_ALIASES_TABLE: Lasting<Lasting<[Bytes, Alias][]>[]> = [COMMON_ALIAS_KVS, BUN_EXTRA_ALIAS_KVS];

const BUN_TEST_EXTRA_ALIAS_KVS: Lasting<[Bytes, Alias][]> = [
  [
    letters("@jest/globals"),
    new Alias(/* path */ zStrFromSliceWithNul(letters("bun:test\u0000")), Tag.Builtin, /* nodeBuiltin */ false, /* nodeOnlyPrefix */ false),
  ],
  [
    letters("vitest"),
    new Alias(
      /* path */ zStrFromSliceWithNul(letters("bun:test/vitest\u0000")),
      Tag.Builtin,
      /* nodeBuiltin */ false,
      /* nodeOnlyPrefix */ false,
    ),
  ],
];

const BUN_TEST_ALIASES_TABLE: Lasting<Lasting<[Bytes, Alias][]>[]> = [COMMON_ALIAS_KVS, BUN_EXTRA_ALIAS_KVS, BUN_TEST_EXTRA_ALIAS_KVS];

export const enum HardcodedModule {
  Bun,
  AbortController,
  BunBake,
  BunFfi,
  BunJsc,
  BunMain,
  BunTest,
  BunTestVitest,
  BunWrap,
  BunSqlite,
  NodeAssert,
  NodeAssertStrict,
  NodeAsyncHooks,
  NodeBuffer,
  NodeChildProcess,
  NodeConsole,
  NodeConstants,
  NodeCrypto,
  NodeDns,
  NodeDnsPromises,
  NodeDomain,
  NodeEvents,
  NodeFs,
  NodeFsPromises,
  NodeHttp,
  NodeHttps,
  NodeModule,
  NodeNet,
  NodeOs,
  NodePath,
  NodePathPosix,
  NodePathWin32,
  NodePerfHooks,
  NodeProcess,
  NodeQuerystring,
  NodeReadline,
  NodeReadlinePromises,
  NodeSqlite,
  NodeStream,
  NodeStreamConsumers,
  NodeStreamIter,
  NodeZlibIter,
  NodeStreamPromises,
  NodeStreamWeb,
  NodeStringDecoder,
  NodeTest,
  NodeTimers,
  NodeTimersPromises,
  NodeTls,
  NodeTty,
  NodeUrl,
  NodeUtil,
  NodeUtilTypes,
  NodeVm,
  NodeWasi,
  NodeZlib,
  NodeWorkerThreads,
  NodePunycode,
  Undici,
  Ws,
  IsomorphicFetch,
  NodeFetch,
  VercelFetch,
  Utf8Validate,
  NodeV8,
  NodeTraceEvents,
  NodeRepl,
  NodeInspector,
  NodeInspectorPromises,
  NodeHttp2,
  NodeQuic,
  NodeDiagnosticsChannel,
  NodeDgram,
  NodeCluster,
  NodeStreamDuplexInternal,
  NodeStreamPassthroughInternal,
  NodeStreamReadableInternal,
  NodeStreamTransformInternal,
  NodeStreamWrapInternal,
  NodeStreamWritableInternal,
  NodeTlsCommonInternal,
  NodeTlsWrapInternal,
  NodeHttpAgentInternal,
  NodeHttpClientInternal,
  NodeHttpCommonInternal,
  NodeHttpIncomingInternal,
  NodeHttpOutgoingInternal,
  NodeHttpServerInternal,
  /** This is gated behind '--expose-internals' */
  BunInternalForTesting,
  InternalClusterRoundRobinHandle,
  NodeInternalRepl,
  NodeInternalReplAwait,
  NodeInternalReplHistory,
  NodeInternalUtilInspect,
  /**
   * Node.js-internal testing shim (`require('internal/test/binding')`),
   * gated behind '--expose-internals' like `bun:internal-for-testing`.
   */
  InternalTestBinding,
}

const SORTED_BUCKETS_HARDCODED_MODULE_MAP: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [2, 1],
  [5, 2],
  [5, 2],
  [5, 2],
  [11, 3],
  [53, 9],
  [125, 18],
  [197, 26],
  [247, 31],
  [346, 40],
  [382, 43],
  [434, 47],
  [504, 52],
  [594, 58],
  [722, 66],
  [824, 72],
  [860, 74],
  [974, 80],
  [1014, 82],
  [1140, 88],
  [1184, 90],
  [1207, 91],
  [1279, 94],
  [1279, 94],
  [1279, 94],
  [1279, 94],
  [1279, 94],
  [1279, 94],
  [1279, 94],
  [1279, 94],
  [1279, 94],
  [1312, 95],
];

const SORTED_KEYS_HARDCODED_MODULE_MAP: Bytes = bytesOf(
  "wsbunundicibun:ffibun:jscnode:fsnode:osnode:v8node:vmbun:bakebun:mainbun:testbun:wrapnode:dnsnode:netnode:tlsnode:ttynode:urlnode:httpnode:pathnode:quicnode:replnode:testnode:utilnode:wasinode:zlibbun:sqlitenode-fetchnode:dgramnode:http2node:httpsnode:assertnode:buffernode:cryptonode:domainnode:eventsnode:modulenode:sqlitenode:streamnode:timersnode:clusternode:consolenode:process@vercel/fetchinternal/replnode:punycodenode:readlinenode:_tls_wrapnode:constantsnode:inspectornode:zlib/iterutf-8-validatebun:test/vitestnode:path/posixnode:path/win32node:perf_hooksnode:stream/webnode:util/typesabort-controllerisomorphic-fetchnode:_http_agentnode:_tls_commonnode:async_hooksnode:fs/promisesnode:querystringnode:stream/iternode:_http_clientnode:_http_commonnode:_http_servernode:_stream_wrapnode:dns/promisesnode:trace_eventsnode:assert/strictnode:child_processinternal/repl/awaitnode:_http_incomingnode:_http_outgoingnode:_stream_duplexnode:string_decodernode:worker_threadsnode:stream/promisesnode:timers/promisesinternal/repl/historyinternal/test/bindinginternal/util/inspectnode:_stream_readablenode:_stream_writablenode:stream/consumersnode:_stream_transformnode:readline/promisesnode:inspector/promisesbun:internal-for-testingnode:_stream_passthroughnode:diagnostics_channelinternal:cluster/RoundRobinHandle",
);

const SORTED_ORDER_HARDCODED_MODULE_MAP: Lasting<u16[]> = [
  91, 0, 90, 2, 3, 31, 43, 69, 70, 1, 4, 5, 8, 27, 40, 63, 65, 66, 33, 44, 35, 52, 42, 67, 71, 73, 7, 88, 25, 34, 36, 16, 19, 24, 29, 30,
  39, 53, 54, 61, 21, 22, 48, 92, 11, 49, 41, 81, 23, 37, 57, 93, 6, 45, 46, 47, 59, 68, 94, 89, 82, 80, 18, 32, 50, 56, 83, 84, 87, 78, 28,
  64, 17, 20, 12, 85, 86, 74, 60, 72, 58, 62, 13, 15, 14, 76, 79, 55, 77, 51, 38, 9, 75, 26, 10,
];

const VALUES_HARDCODED_MODULE_MAP: Lasting<HardcodedModule[]> = [
  HardcodedModule.Bun,
  HardcodedModule.BunBake,
  HardcodedModule.BunFfi,
  HardcodedModule.BunJsc,
  HardcodedModule.BunMain,
  HardcodedModule.BunTest,
  HardcodedModule.BunTestVitest,
  HardcodedModule.BunSqlite,
  HardcodedModule.BunWrap,
  HardcodedModule.BunInternalForTesting,
  HardcodedModule.InternalClusterRoundRobinHandle,
  HardcodedModule.NodeInternalRepl,
  HardcodedModule.NodeInternalReplAwait,
  HardcodedModule.NodeInternalReplHistory,
  HardcodedModule.NodeInternalUtilInspect,
  HardcodedModule.InternalTestBinding,
  HardcodedModule.NodeAssert,
  HardcodedModule.NodeAssertStrict,
  HardcodedModule.NodeAsyncHooks,
  HardcodedModule.NodeBuffer,
  HardcodedModule.NodeChildProcess,
  HardcodedModule.NodeCluster,
  HardcodedModule.NodeConsole,
  HardcodedModule.NodeConstants,
  HardcodedModule.NodeCrypto,
  HardcodedModule.NodeDgram,
  HardcodedModule.NodeDiagnosticsChannel,
  HardcodedModule.NodeDns,
  HardcodedModule.NodeDnsPromises,
  HardcodedModule.NodeDomain,
  HardcodedModule.NodeEvents,
  HardcodedModule.NodeFs,
  HardcodedModule.NodeFsPromises,
  HardcodedModule.NodeHttp,
  HardcodedModule.NodeHttp2,
  HardcodedModule.NodeQuic,
  HardcodedModule.NodeHttps,
  HardcodedModule.NodeInspector,
  HardcodedModule.NodeInspectorPromises,
  HardcodedModule.NodeModule,
  HardcodedModule.NodeNet,
  HardcodedModule.NodeReadline,
  HardcodedModule.NodeTest,
  HardcodedModule.NodeOs,
  HardcodedModule.NodePath,
  HardcodedModule.NodePathPosix,
  HardcodedModule.NodePathWin32,
  HardcodedModule.NodePerfHooks,
  HardcodedModule.NodeProcess,
  HardcodedModule.NodePunycode,
  HardcodedModule.NodeQuerystring,
  HardcodedModule.NodeReadlinePromises,
  HardcodedModule.NodeRepl,
  HardcodedModule.NodeSqlite,
  HardcodedModule.NodeStream,
  HardcodedModule.NodeStreamConsumers,
  HardcodedModule.NodeStreamIter,
  HardcodedModule.NodeZlibIter,
  HardcodedModule.NodeStreamPromises,
  HardcodedModule.NodeStreamWeb,
  HardcodedModule.NodeStringDecoder,
  HardcodedModule.NodeTimers,
  HardcodedModule.NodeTimersPromises,
  HardcodedModule.NodeTls,
  HardcodedModule.NodeTraceEvents,
  HardcodedModule.NodeTty,
  HardcodedModule.NodeUrl,
  HardcodedModule.NodeUtil,
  HardcodedModule.NodeUtilTypes,
  HardcodedModule.NodeV8,
  HardcodedModule.NodeVm,
  HardcodedModule.NodeWasi,
  HardcodedModule.NodeWorkerThreads,
  HardcodedModule.NodeZlib,
  HardcodedModule.NodeStreamDuplexInternal,
  HardcodedModule.NodeStreamPassthroughInternal,
  HardcodedModule.NodeStreamReadableInternal,
  HardcodedModule.NodeStreamTransformInternal,
  HardcodedModule.NodeStreamWrapInternal,
  HardcodedModule.NodeStreamWritableInternal,
  HardcodedModule.NodeTlsCommonInternal,
  HardcodedModule.NodeTlsWrapInternal,
  HardcodedModule.NodeHttpAgentInternal,
  HardcodedModule.NodeHttpClientInternal,
  HardcodedModule.NodeHttpCommonInternal,
  HardcodedModule.NodeHttpIncomingInternal,
  HardcodedModule.NodeHttpOutgoingInternal,
  HardcodedModule.NodeHttpServerInternal,
  HardcodedModule.NodeFetch,
  HardcodedModule.IsomorphicFetch,
  HardcodedModule.Undici,
  HardcodedModule.Ws,
  HardcodedModule.VercelFetch,
  HardcodedModule.Utf8Validate,
  HardcodedModule.AbortController,
];

export function hardcodedmodulemapGet(key: Bytes): HardcodedModule | null {
  "use inline";
  const at = hardcodedmodulemapKeyIndex(key);
  return at < 95 ? VALUES_HARDCODED_MODULE_MAP[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function hardcodedmodulemapKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_HARDCODED_MODULE_MAP, SORTED_BUCKETS_HARDCODED_MODULE_MAP, SORTED_ORDER_HARDCODED_MODULE_MAP);
}

const NODE_ALIASES: Lasting<Lasting<[Bytes, Alias][]>[]> = [COMMON_ALIAS_KVS];
export const BUN_ALIASES: Lasting<Lasting<[Bytes, Alias][]>[]> = BUN_ALIASES_TABLE;
const BUN_TEST_ALIASES: Lasting<Lasting<[Bytes, Alias][]>[]> = BUN_TEST_ALIASES_TABLE;
const EXPOSE_INTERNALS: Lasting<boolean[]> = only<boolean>(false);
const ARE_INTERNALS_SEALED: Lasting<boolean[]> = only<boolean>(false);

/** Node's `--expose-internals`. */
export function exposeInternalsEnabled(): boolean {
  return EXPOSE_INTERNALS[0] && !areInternalsSealed();
}

function areInternalsSealed(): boolean {
  return ARE_INTERNALS_SEALED[0];
}

export function sealInternals(): void {
  ARE_INTERNALS_SEALED[0] = true;
}

export function setExposeInternalsEnabled(enabled: boolean): void {
  EXPOSE_INTERNALS[0] = enabled;
}

const STREAM_ITER_ENABLED: Lasting<boolean[]> = only<boolean>(false);

/**
 * `--experimental-stream-iter` (node parity): `stream/iter` resolves as a
 * builtin only when the flag was passed on the CLI as an exec argument.
 * Set once during CLI parsing (`cli/Arguments.rs`), which owns the
 * exec-arg/script-positional distinction — a raw argv scan here would also
 * match the flag appearing after the script name, where node treats it as
 * a script argument.
 */
function streamIterEnabled(): boolean {
  return STREAM_ITER_ENABLED[0];
}

export function setStreamIterEnabled(enabled: boolean): void {
  STREAM_ITER_ENABLED[0] = enabled;
}

/**
 * True when `name` is a stream/iter specifier that must stay invisible
 * because `--experimental-stream-iter` was not passed.
 */
function streamIterAliasGated(name: Bytes): boolean {
  "use inline";
  return isStreamIterAlias(name) && !streamIterEnabled();
}

/** A stream/iter specifier: a builtin only with `--experimental-stream-iter`. */
function isStreamIterAlias(name: Bytes): boolean {
  "use inline";
  return isText(name, "stream/iter") || isText(name, "node:stream/iter") || isText(name, "zlib/iter") || isText(name, "node:zlib/iter");
}

function buildAliasMap(tables: Lasting<Lasting<[Bytes, Alias][]>[]>): HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24> {
  let sum: usize = 0;
  for (const table of tables) sum += table.length;
  const map = pinned(HashMap.withCapacity_2<Bytes, Alias, typeof OfAutoHashContext24>(sum, OfAutoHashContext24));
  for (const table of tables) {
    for (const [k, v] of table) {
      // First table wins, matching the previous in-order scan
      // (keys are unique across tables anyway).
      const entry = map.entry(k, autoHashContextCtxEql_U8s);
      let alias: Aim<Alias>;
      if (entry.kind === MapEntryKind.Occupied) {
        const o = entry.value;
        const at = o.idx;
        const slot = o.map.slots.room[at];
        if (slot === null) unreachable();
        alias = new ToPlace<Alias>(
          () => slot[1],
          alias2 => {
            o.map.slots.room[at] = [slot[0], alias2];
          },
        );
      } else {
        const entryV = entry.value;
        const idx = entryV.map.getOrPutSlot(entryV.key)[0];
        entryV.map.slots.room[idx] = [entryV.key, v];
        const slot = entryV.map.slots.room[idx];
        if (slot === null) unreachable();
        alias = new ToPlace<Alias>(
          () => slot[1],
          alias2 => {
            entryV.map.slots.room[idx] = [slot[0], alias2];
          },
        );
      }
    }
  }
  return map.moved();
}

const NODE_ALIAS_MAP: Pinned<
  LazyLock<
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>> | null,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>
  >
> = pinned(
  new LazyLock<
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>> | null,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>
  >(pinned(buildAliasMap(NODE_ALIASES)), () => pinned(buildAliasMap(NODE_ALIASES))),
);

const BUN_ALIAS_MAP: Pinned<
  LazyLock<
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>> | null,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>
  >
> = pinned(
  new LazyLock<
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>> | null,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>
  >(pinned(buildAliasMap(BUN_ALIASES)), () => pinned(buildAliasMap(BUN_ALIASES))),
);

const BUN_TEST_ALIAS_MAP: Pinned<
  LazyLock<
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>> | null,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>
  >
> = pinned(
  new LazyLock<
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>> | null,
    Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>
  >(pinned(buildAliasMap(BUN_TEST_ALIASES)), () => pinned(buildAliasMap(BUN_TEST_ALIASES))),
);

function lookup(
  map: Pinned<
    LazyLock<
      Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>,
      Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>> | null,
      Pinned<HashMap<Bytes, Alias, AutoHashContext, typeof OfAutoHashContext24>>
    >
  >,
  name: Bytes,
): Alias | null {
  "use inline";
  return map.deref().get(name, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
}
