use bun_ast::Target;
use bun_ast::import_record;
use bun_core::ZStr;
use bun_core::zstr;

#[derive(Copy, Clone, Eq, PartialEq, Hash, Debug, strum::IntoStaticStr)]
pub enum HardcodedModule {
    #[strum(serialize = "bun")]
    Bun,
    #[strum(serialize = "abort-controller")]
    AbortController,
    #[strum(serialize = "bun:bake")]
    BunBake,
    #[strum(serialize = "bun:ffi")]
    BunFfi,
    #[strum(serialize = "bun:jsc")]
    BunJsc,
    #[strum(serialize = "bun:main")]
    BunMain,
    #[strum(serialize = "bun:test")]
    BunTest,
    #[strum(serialize = "bun:test/vitest")]
    BunTestVitest,
    #[strum(serialize = "bun:undici")]
    Undici,
    #[strum(serialize = "bun:wrap")]
    BunWrap,
    #[strum(serialize = "bun:sqlite")]
    BunSqlite,
    #[strum(serialize = "node:assert")]
    NodeAssert,
    #[strum(serialize = "node:assert/strict")]
    NodeAssertStrict,
    #[strum(serialize = "node:async_hooks")]
    NodeAsyncHooks,
    #[strum(serialize = "node:buffer")]
    NodeBuffer,
    #[strum(serialize = "node:child_process")]
    NodeChildProcess,
    #[strum(serialize = "node:console")]
    NodeConsole,
    #[strum(serialize = "node:constants")]
    NodeConstants,
    #[strum(serialize = "node:crypto")]
    NodeCrypto,
    #[strum(serialize = "node:dns")]
    NodeDns,
    #[strum(serialize = "node:dns/promises")]
    NodeDnsPromises,
    #[strum(serialize = "node:domain")]
    NodeDomain,
    #[strum(serialize = "node:events")]
    NodeEvents,
    #[strum(serialize = "node:fs")]
    NodeFs,
    #[strum(serialize = "node:fs/promises")]
    NodeFsPromises,
    #[strum(serialize = "node:http")]
    NodeHttp,
    #[strum(serialize = "node:https")]
    NodeHttps,
    #[strum(serialize = "node:module")]
    NodeModule,
    #[strum(serialize = "node:net")]
    NodeNet,
    #[strum(serialize = "node:os")]
    NodeOs,
    #[strum(serialize = "node:path")]
    NodePath,
    #[strum(serialize = "node:path/posix")]
    NodePathPosix,
    #[strum(serialize = "node:path/win32")]
    NodePathWin32,
    #[strum(serialize = "node:perf_hooks")]
    NodePerfHooks,
    #[strum(serialize = "node:process")]
    NodeProcess,
    #[strum(serialize = "node:querystring")]
    NodeQuerystring,
    #[strum(serialize = "node:readline")]
    NodeReadline,
    #[strum(serialize = "node:readline/promises")]
    NodeReadlinePromises,
    #[strum(serialize = "node:sqlite")]
    NodeSqlite,
    #[strum(serialize = "node:stream")]
    NodeStream,
    #[strum(serialize = "node:stream/consumers")]
    NodeStreamConsumers,
    #[strum(serialize = "node:stream/iter")]
    NodeStreamIter,
    #[strum(serialize = "node:zlib/iter")]
    NodeZlibIter,
    #[strum(serialize = "node:stream/promises")]
    NodeStreamPromises,
    #[strum(serialize = "node:stream/web")]
    NodeStreamWeb,
    #[strum(serialize = "node:string_decoder")]
    NodeStringDecoder,
    #[strum(serialize = "node:test")]
    NodeTest,
    #[strum(serialize = "node:timers")]
    NodeTimers,
    #[strum(serialize = "node:timers/promises")]
    NodeTimersPromises,
    #[strum(serialize = "node:tls")]
    NodeTls,
    #[strum(serialize = "node:tty")]
    NodeTty,
    #[strum(serialize = "node:url")]
    NodeUrl,
    #[strum(serialize = "node:util")]
    NodeUtil,
    #[strum(serialize = "node:util/types")]
    NodeUtilTypes,
    #[strum(serialize = "node:vm")]
    NodeVm,
    #[strum(serialize = "node:wasi")]
    NodeWasi,
    #[strum(serialize = "node:zlib")]
    NodeZlib,
    #[strum(serialize = "node:worker_threads")]
    NodeWorkerThreads,
    #[strum(serialize = "node:punycode")]
    NodePunycode,
    #[strum(serialize = "ws")]
    Ws,
    #[strum(serialize = "isomorphic-fetch")]
    IsomorphicFetch,
    #[strum(serialize = "node-fetch")]
    NodeFetch,
    #[strum(serialize = "@vercel/fetch")]
    VercelFetch,
    #[strum(serialize = "utf-8-validate")]
    Utf8Validate,
    #[strum(serialize = "node:v8")]
    NodeV8,
    #[strum(serialize = "node:trace_events")]
    NodeTraceEvents,
    #[strum(serialize = "node:repl")]
    NodeRepl,
    #[strum(serialize = "node:inspector")]
    NodeInspector,
    #[strum(serialize = "node:inspector/promises")]
    NodeInspectorPromises,
    #[strum(serialize = "node:http2")]
    NodeHttp2,
    #[strum(serialize = "node:quic")]
    NodeQuic,
    #[strum(serialize = "node:diagnostics_channel")]
    NodeDiagnosticsChannel,
    #[strum(serialize = "node:dgram")]
    NodeDgram,
    #[strum(serialize = "node:cluster")]
    NodeCluster,
    #[strum(serialize = "node:_stream_duplex")]
    NodeStreamDuplexInternal,
    #[strum(serialize = "node:_stream_passthrough")]
    NodeStreamPassthroughInternal,
    #[strum(serialize = "node:_stream_readable")]
    NodeStreamReadableInternal,
    #[strum(serialize = "node:_stream_transform")]
    NodeStreamTransformInternal,
    #[strum(serialize = "node:_stream_wrap")]
    NodeStreamWrapInternal,
    #[strum(serialize = "node:_stream_writable")]
    NodeStreamWritableInternal,
    #[strum(serialize = "node:_tls_common")]
    NodeTlsCommonInternal,
    #[strum(serialize = "node:_tls_wrap")]
    NodeTlsWrapInternal,
    #[strum(serialize = "node:_http_agent")]
    NodeHttpAgentInternal,
    #[strum(serialize = "node:_http_client")]
    NodeHttpClientInternal,
    #[strum(serialize = "node:_http_common")]
    NodeHttpCommonInternal,
    #[strum(serialize = "node:_http_incoming")]
    NodeHttpIncomingInternal,
    #[strum(serialize = "node:_http_outgoing")]
    NodeHttpOutgoingInternal,
    #[strum(serialize = "node:_http_server")]
    NodeHttpServerInternal,
    /// This is gated behind '--expose-internals'
    #[strum(serialize = "bun:internal-for-testing")]
    BunInternalForTesting,
    #[strum(serialize = "internal:cluster/RoundRobinHandle")]
    InternalClusterRoundRobinHandle,
    // Node internal modules exposed for the vendored Node.js test suite.
    // Gated like `bun:internal-for-testing` (debug builds / --expose-internals).
    #[strum(serialize = "internal:repl")]
    NodeInternalRepl,
    #[strum(serialize = "internal:repl/await")]
    NodeInternalReplAwait,
    #[strum(serialize = "internal:repl/history")]
    NodeInternalReplHistory,
    #[strum(serialize = "internal:util/inspect")]
    NodeInternalUtilInspect,
    /// Node.js-internal testing shim (`require('internal/test/binding')`),
    /// gated behind '--expose-internals' like `bun:internal-for-testing`.
    #[strum(serialize = "internal/test/binding")]
    InternalTestBinding,
}

bun_core::comptime_string_map! {
    /// The module loader first uses `Aliases` to get a single string during
    /// resolution, then maps that single string to the actual module.
    /// Do not include aliases here; Those go in `Aliases`.
    pub static HARDCODED_MODULE_MAP: HardcodedModule = {
        // Bun
        b"bun" => HardcodedModule::Bun,
        b"bun:bake" => HardcodedModule::BunBake,
        b"bun:ffi" => HardcodedModule::BunFfi,
        b"bun:jsc" => HardcodedModule::BunJsc,
        b"bun:main" => HardcodedModule::BunMain,
        b"bun:test" => HardcodedModule::BunTest,
        b"bun:test/vitest" => HardcodedModule::BunTestVitest,
        b"bun:undici" => HardcodedModule::Undici,
        b"bun:sqlite" => HardcodedModule::BunSqlite,
        b"bun:wrap" => HardcodedModule::BunWrap,
        b"bun:internal-for-testing" => HardcodedModule::BunInternalForTesting,
        b"internal:cluster/RoundRobinHandle" => HardcodedModule::InternalClusterRoundRobinHandle,
        b"internal/repl" => HardcodedModule::NodeInternalRepl,
        b"internal/repl/await" => HardcodedModule::NodeInternalReplAwait,
        b"internal/repl/history" => HardcodedModule::NodeInternalReplHistory,
        b"internal/util/inspect" => HardcodedModule::NodeInternalUtilInspect,
        b"internal/test/binding" => HardcodedModule::InternalTestBinding,
        // Node.js
        b"node:assert" => HardcodedModule::NodeAssert,
        b"node:assert/strict" => HardcodedModule::NodeAssertStrict,
        b"node:async_hooks" => HardcodedModule::NodeAsyncHooks,
        b"node:buffer" => HardcodedModule::NodeBuffer,
        b"node:child_process" => HardcodedModule::NodeChildProcess,
        b"node:cluster" => HardcodedModule::NodeCluster,
        b"node:console" => HardcodedModule::NodeConsole,
        b"node:constants" => HardcodedModule::NodeConstants,
        b"node:crypto" => HardcodedModule::NodeCrypto,
        b"node:dgram" => HardcodedModule::NodeDgram,
        b"node:diagnostics_channel" => HardcodedModule::NodeDiagnosticsChannel,
        b"node:dns" => HardcodedModule::NodeDns,
        b"node:dns/promises" => HardcodedModule::NodeDnsPromises,
        b"node:domain" => HardcodedModule::NodeDomain,
        b"node:events" => HardcodedModule::NodeEvents,
        b"node:fs" => HardcodedModule::NodeFs,
        b"node:fs/promises" => HardcodedModule::NodeFsPromises,
        b"node:http" => HardcodedModule::NodeHttp,
        b"node:http2" => HardcodedModule::NodeHttp2,
        b"node:quic" => HardcodedModule::NodeQuic,
        b"node:https" => HardcodedModule::NodeHttps,
        b"node:inspector" => HardcodedModule::NodeInspector,
        b"node:inspector/promises" => HardcodedModule::NodeInspectorPromises,
        b"node:module" => HardcodedModule::NodeModule,
        b"node:net" => HardcodedModule::NodeNet,
        b"node:readline" => HardcodedModule::NodeReadline,
        b"node:test" => HardcodedModule::NodeTest,
        b"node:os" => HardcodedModule::NodeOs,
        b"node:path" => HardcodedModule::NodePath,
        b"node:path/posix" => HardcodedModule::NodePathPosix,
        b"node:path/win32" => HardcodedModule::NodePathWin32,
        b"node:perf_hooks" => HardcodedModule::NodePerfHooks,
        b"node:process" => HardcodedModule::NodeProcess,
        b"node:punycode" => HardcodedModule::NodePunycode,
        b"node:querystring" => HardcodedModule::NodeQuerystring,
        b"node:readline/promises" => HardcodedModule::NodeReadlinePromises,
        b"node:repl" => HardcodedModule::NodeRepl,
        b"node:sqlite" => HardcodedModule::NodeSqlite,
        b"node:stream" => HardcodedModule::NodeStream,
        b"node:stream/consumers" => HardcodedModule::NodeStreamConsumers,
        b"node:stream/iter" => HardcodedModule::NodeStreamIter,
        b"node:zlib/iter" => HardcodedModule::NodeZlibIter,
        b"node:stream/promises" => HardcodedModule::NodeStreamPromises,
        b"node:stream/web" => HardcodedModule::NodeStreamWeb,
        b"node:string_decoder" => HardcodedModule::NodeStringDecoder,
        b"node:timers" => HardcodedModule::NodeTimers,
        b"node:timers/promises" => HardcodedModule::NodeTimersPromises,
        b"node:tls" => HardcodedModule::NodeTls,
        b"node:trace_events" => HardcodedModule::NodeTraceEvents,
        b"node:tty" => HardcodedModule::NodeTty,
        b"node:url" => HardcodedModule::NodeUrl,
        b"node:util" => HardcodedModule::NodeUtil,
        b"node:util/types" => HardcodedModule::NodeUtilTypes,
        b"node:v8" => HardcodedModule::NodeV8,
        b"node:vm" => HardcodedModule::NodeVm,
        b"node:wasi" => HardcodedModule::NodeWasi,
        b"node:worker_threads" => HardcodedModule::NodeWorkerThreads,
        b"node:zlib" => HardcodedModule::NodeZlib,
        b"node:_stream_duplex" => HardcodedModule::NodeStreamDuplexInternal,
        b"node:_stream_passthrough" => HardcodedModule::NodeStreamPassthroughInternal,
        b"node:_stream_readable" => HardcodedModule::NodeStreamReadableInternal,
        b"node:_stream_transform" => HardcodedModule::NodeStreamTransformInternal,
        b"node:_stream_wrap" => HardcodedModule::NodeStreamWrapInternal,
        b"node:_stream_writable" => HardcodedModule::NodeStreamWritableInternal,
        b"node:_tls_common" => HardcodedModule::NodeTlsCommonInternal,
        b"node:_tls_wrap" => HardcodedModule::NodeTlsWrapInternal,
        b"node:_http_agent" => HardcodedModule::NodeHttpAgentInternal,
        b"node:_http_client" => HardcodedModule::NodeHttpClientInternal,
        b"node:_http_common" => HardcodedModule::NodeHttpCommonInternal,
        b"node:_http_incoming" => HardcodedModule::NodeHttpIncomingInternal,
        b"node:_http_outgoing" => HardcodedModule::NodeHttpOutgoingInternal,
        b"node:_http_server" => HardcodedModule::NodeHttpServerInternal,

        b"node-fetch" => HardcodedModule::NodeFetch,
        b"isomorphic-fetch" => HardcodedModule::IsomorphicFetch,
        b"ws" => HardcodedModule::Ws,
        b"@vercel/fetch" => HardcodedModule::VercelFetch,
        b"utf-8-validate" => HardcodedModule::Utf8Validate,
        b"abort-controller" => HardcodedModule::AbortController,
    };
}

impl HardcodedModule {
    // Associated `static` is unstable (E0658), so the map lives at module
    // level; this zero-sized const keeps the `HardcodedModule::MAP` call
    // shape stable.
    pub const MAP: __ComptimeStringMap_HARDCODED_MODULE_MAP =
        __ComptimeStringMap_HARDCODED_MODULE_MAP(());
}

/// Contains the list of built-in modules from the perspective of the module
/// loader. This logic is duplicated for `isBuiltinModule` and the like.
// Note: `ZStr` is a bare DST without `PartialEq`/`Debug`, so `Alias` can't
// auto-derive them.
#[derive(Copy, Clone)]
pub struct Alias {
    // `&'static ZStr` per PORTING.md type map
    // (length-carrying NUL-terminated; module specifiers are bytes, not &str).
    pub path: &'static ZStr,
    pub tag: import_record::Tag,
    pub node_builtin: bool,
    pub node_only_prefix: bool,
}

/// Prepend `"node:"` to a literal at compile time iff it isn't already prefixed.
macro_rules! ensure_node_prefix {
    ($path:literal) => {{
        const HAS_PREFIX: bool = {
            let b = $path.as_bytes();
            b.len() > 5
                && b[0] == b'n'
                && b[1] == b'o'
                && b[2] == b'd'
                && b[3] == b'e'
                && b[4] == b':'
        };
        // `zstr!` takes `:literal`, so it can't accept `concat!(..)`. Inline the
        // NUL-append here instead — both arms are const-folded, dead one DCE'd.
        const __B: &[u8] = if HAS_PREFIX {
            ::core::concat!($path, "\0").as_bytes()
        } else {
            ::core::concat!("node:", $path, "\0").as_bytes()
        };
        ZStr::from_slice_with_nul(__B)
    }};
}

macro_rules! node_entry {
    ($path:literal) => {
        (
            $path.as_bytes(),
            Alias {
                path: ensure_node_prefix!($path),
                tag: import_record::Tag::Builtin,
                node_builtin: true,
                node_only_prefix: false,
            },
        )
    };
}

macro_rules! node_entry_only_prefix {
    ($path:literal) => {
        (
            $path.as_bytes(),
            Alias {
                path: ensure_node_prefix!($path),
                tag: import_record::Tag::Builtin,
                node_builtin: true,
                node_only_prefix: true,
            },
        )
    };
}

macro_rules! entry {
    ($path:literal) => {
        (
            $path.as_bytes(),
            Alias {
                path: zstr!($path),
                tag: import_record::Tag::Builtin,
                node_builtin: false,
                node_only_prefix: false,
            },
        )
    };
}

// `comptime_string_map!` only accepts inline literal entries, so it cannot
// consume const slices directly; instead the const tables stay the source of
// truth and `lookup` goes through lazily-built hash maps.

type AliasKv = (&'static [u8], Alias);

// Applied to both --target=bun and --target=node
const COMMON_ALIAS_KVS: &[AliasKv] = &[
    node_entry!("node:assert"),
    node_entry!("node:assert/strict"),
    node_entry!("node:async_hooks"),
    node_entry!("node:buffer"),
    node_entry!("node:child_process"),
    node_entry!("node:cluster"),
    node_entry!("node:console"),
    node_entry!("node:constants"),
    node_entry!("node:crypto"),
    node_entry!("node:dgram"),
    node_entry!("node:diagnostics_channel"),
    node_entry!("node:dns"),
    node_entry!("node:dns/promises"),
    node_entry!("node:domain"),
    node_entry!("node:events"),
    node_entry!("node:fs"),
    node_entry!("node:fs/promises"),
    node_entry!("node:http"),
    node_entry!("node:http2"),
    node_entry!("node:https"),
    node_entry!("node:inspector"),
    node_entry!("node:inspector/promises"),
    node_entry!("node:module"),
    node_entry!("node:net"),
    node_entry!("node:os"),
    node_entry!("node:path"),
    node_entry!("node:path/posix"),
    node_entry!("node:path/win32"),
    node_entry!("node:perf_hooks"),
    node_entry!("node:process"),
    node_entry!("node:punycode"),
    node_entry!("node:querystring"),
    node_entry!("node:readline"),
    node_entry!("node:readline/promises"),
    node_entry!("node:repl"),
    node_entry!("node:stream"),
    node_entry!("node:stream/consumers"),
    node_entry!("node:stream/iter"),
    node_entry!("node:zlib/iter"),
    node_entry!("node:stream/promises"),
    node_entry!("node:stream/web"),
    node_entry!("node:string_decoder"),
    node_entry!("node:timers"),
    node_entry!("node:timers/promises"),
    node_entry!("node:tls"),
    node_entry!("node:trace_events"),
    node_entry!("node:tty"),
    node_entry!("node:url"),
    node_entry!("node:util"),
    node_entry!("node:util/types"),
    node_entry!("node:v8"),
    node_entry!("node:vm"),
    node_entry!("node:wasi"),
    node_entry!("node:worker_threads"),
    node_entry!("node:zlib"),
    // New Node.js builtins only resolve from the prefixed one.
    node_entry_only_prefix!("node:sqlite"),
    node_entry_only_prefix!("node:test"),
    node_entry_only_prefix!("node:quic"),
    //
    node_entry!("assert"),
    node_entry!("assert/strict"),
    node_entry!("async_hooks"),
    node_entry!("buffer"),
    node_entry!("child_process"),
    node_entry!("cluster"),
    node_entry!("console"),
    node_entry!("constants"),
    node_entry!("crypto"),
    node_entry!("dgram"),
    node_entry!("diagnostics_channel"),
    node_entry!("dns"),
    node_entry!("dns/promises"),
    node_entry!("domain"),
    node_entry!("events"),
    node_entry!("fs"),
    node_entry!("fs/promises"),
    node_entry!("http"),
    node_entry!("http2"),
    node_entry!("https"),
    node_entry!("inspector"),
    node_entry!("inspector/promises"),
    node_entry!("module"),
    node_entry!("net"),
    node_entry!("os"),
    node_entry!("path"),
    node_entry!("path/posix"),
    node_entry!("path/win32"),
    node_entry!("perf_hooks"),
    node_entry!("process"),
    node_entry!("punycode"),
    node_entry!("querystring"),
    node_entry!("readline"),
    node_entry!("readline/promises"),
    node_entry!("repl"),
    node_entry!("stream"),
    node_entry!("stream/consumers"),
    node_entry!("stream/iter"),
    node_entry!("zlib/iter"),
    node_entry!("stream/promises"),
    node_entry!("stream/web"),
    node_entry!("string_decoder"),
    node_entry!("timers"),
    node_entry!("timers/promises"),
    node_entry!("tls"),
    node_entry!("trace_events"),
    node_entry!("tty"),
    node_entry!("url"),
    node_entry!("util"),
    node_entry!("util/types"),
    node_entry!("v8"),
    node_entry!("vm"),
    node_entry!("wasi"),
    node_entry!("worker_threads"),
    node_entry!("zlib"),
    //
    node_entry!("node:_http_agent"),
    node_entry!("node:_http_client"),
    node_entry!("node:_http_common"),
    node_entry!("node:_http_incoming"),
    node_entry!("node:_http_outgoing"),
    node_entry!("node:_http_server"),
    //
    node_entry!("_http_agent"),
    node_entry!("_http_client"),
    node_entry!("_http_common"),
    node_entry!("_http_incoming"),
    node_entry!("_http_outgoing"),
    node_entry!("_http_server"),
    //
    // sys is a deprecated alias for util
    (
        b"sys",
        Alias {
            path: zstr!("node:util"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:sys",
        Alias {
            path: zstr!("node:util"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    //
    // These are returned in builtinModules, but probably not many
    // packages use them so we will just alias them.
    (
        b"node:_stream_duplex",
        Alias {
            path: zstr!("node:_stream_duplex"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:_stream_passthrough",
        Alias {
            path: zstr!("node:_stream_passthrough"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:_stream_readable",
        Alias {
            path: zstr!("node:_stream_readable"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:_stream_transform",
        Alias {
            path: zstr!("node:_stream_transform"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:_stream_wrap",
        Alias {
            path: zstr!("node:_stream_wrap"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:_stream_writable",
        Alias {
            path: zstr!("node:_stream_writable"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:_tls_wrap",
        Alias {
            path: zstr!("node:_tls_wrap"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"node:_tls_common",
        Alias {
            path: zstr!("node:_tls_common"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_stream_duplex",
        Alias {
            path: zstr!("node:_stream_duplex"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_stream_passthrough",
        Alias {
            path: zstr!("node:_stream_passthrough"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_stream_readable",
        Alias {
            path: zstr!("node:_stream_readable"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_stream_transform",
        Alias {
            path: zstr!("node:_stream_transform"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_stream_wrap",
        Alias {
            path: zstr!("node:_stream_wrap"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_stream_writable",
        Alias {
            path: zstr!("node:_stream_writable"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_tls_wrap",
        Alias {
            path: zstr!("node:_tls_wrap"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
    (
        b"_tls_common",
        Alias {
            path: zstr!("node:_tls_common"),
            tag: import_record::Tag::Builtin,
            node_builtin: true,
            node_only_prefix: false,
        },
    ),
];

const BUN_EXTRA_ALIAS_KVS: &[AliasKv] = &[
    (
        b"bun",
        Alias {
            path: zstr!("bun"),
            tag: import_record::Tag::Bun,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    entry!("bun:test"),
    entry!("bun:test/vitest"),
    entry!("bun:bake"),
    entry!("bun:ffi"),
    entry!("bun:jsc"),
    entry!("bun:main"),
    entry!("bun:sqlite"),
    entry!("bun:undici"),
    entry!("bun:wrap"),
    entry!("bun:internal-for-testing"),
    (
        b"internal/cluster/round_robin_handle",
        Alias {
            path: zstr!("internal:cluster/RoundRobinHandle"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    // Node internal modules for the vendored Node.js test suite (gated in
    // jsc_hooks like bun:internal-for-testing: debug / --expose-internals).
    entry!("internal/repl"),
    entry!("internal/repl/await"),
    entry!("internal/repl/history"),
    entry!("internal/util/inspect"),
    entry!("internal/test/binding"),
    (
        b"ffi",
        Alias {
            path: zstr!("bun:ffi"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    //
    // Thirdparty packages we override
    entry!("@vercel/fetch"),
    entry!("isomorphic-fetch"),
    entry!("node-fetch"),
    entry!("utf-8-validate"),
    entry!("ws"),
    (
        b"ws/lib/websocket",
        Alias {
            path: zstr!("ws"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    //
    // Polyfills we force to native
    entry!("abort-controller"),
    (
        b"abort-controller/polyfill",
        Alias {
            path: zstr!("abort-controller"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    //
    // To force Next.js to not use bundled dependencies.
    (
        b"next/dist/compiled/ws",
        Alias {
            path: zstr!("ws"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    (
        b"next/dist/compiled/node-fetch",
        Alias {
            path: zstr!("node-fetch"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    (
        b"next/dist/compiled/undici",
        Alias {
            path: zstr!("bun:undici"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
];

const BUN_TEST_EXTRA_ALIAS_KVS: &[AliasKv] = &[
    (
        b"@jest/globals",
        Alias {
            path: zstr!("bun:test"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
    (
        b"vitest",
        Alias {
            path: zstr!("bun:test/vitest"),
            tag: import_record::Tag::Builtin,
            node_builtin: false,
            node_only_prefix: false,
        },
    ),
];

// `is_test_module` must cover these, or a file importing one would share its transpiler cache entry with `bun run`.
const _: () = {
    let mut i = 0;
    while i < BUN_TEST_EXTRA_ALIAS_KVS.len() {
        assert!(import_record::is_test_module(BUN_TEST_EXTRA_ALIAS_KVS[i].0));
        i += 1;
    }
};

/// npm package names that the resolver looks for in node_modules first. The built-in stands in
/// only when no such package is installed (`Alias::fallback`).
pub const BUN_FALLBACKS: &[AliasKv] = &[(
    b"undici",
    Alias {
        path: zstr!("bun:undici"),
        tag: import_record::Tag::Builtin,
        node_builtin: false,
        node_only_prefix: false,
    },
)];

// `Alias::get` answers before the resolver looks on disk, so a name in both tables would never reach node_modules.
const _: () = {
    let mut fallback = 0;
    while fallback < BUN_FALLBACKS.len() {
        let mut table = 0;
        while table < BUN_TEST_ALIASES.len() {
            let mut row = 0;
            while row < BUN_TEST_ALIASES[table].len() {
                assert!(!bun_core::const_bytes_eq(
                    BUN_FALLBACKS[fallback].0,
                    BUN_TEST_ALIASES[table][row].0
                ));
                row += 1;
            }
            table += 1;
        }
        fallback += 1;
    }
};

// A lazily-built `HashMap` per alias table (see `lookup`).
const NODE_ALIASES: &[&[AliasKv]] = &[COMMON_ALIAS_KVS];
pub const BUN_ALIASES: &[&[AliasKv]] = &[COMMON_ALIAS_KVS, BUN_EXTRA_ALIAS_KVS];
const BUN_TEST_ALIASES: &[&[AliasKv]] = &[
    COMMON_ALIAS_KVS,
    BUN_EXTRA_ALIAS_KVS,
    BUN_TEST_EXTRA_ALIAS_KVS,
];

static EXPOSE_INTERNALS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static ARE_INTERNALS_SEALED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Node's `--expose-internals`.
pub fn expose_internals_enabled() -> bool {
    EXPOSE_INTERNALS.load(std::sync::atomic::Ordering::Relaxed) && !are_internals_sealed()
}

pub fn are_internals_sealed() -> bool {
    ARE_INTERNALS_SEALED.load(std::sync::atomic::Ordering::Relaxed)
}

pub fn seal_internals() {
    ARE_INTERNALS_SEALED.store(true, std::sync::atomic::Ordering::Relaxed);
}

pub fn set_expose_internals_enabled(enabled: bool) {
    EXPOSE_INTERNALS.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

static STREAM_ITER_ENABLED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// `--experimental-stream-iter` (node parity): `stream/iter` resolves as a
/// builtin only when the flag was passed on the CLI as an exec argument.
/// Set once during CLI parsing (`cli/Arguments.rs`), which owns the
/// exec-arg/script-positional distinction — a raw argv scan here would also
/// match the flag appearing after the script name, where node treats it as
/// a script argument.
pub fn stream_iter_enabled() -> bool {
    STREAM_ITER_ENABLED.load(std::sync::atomic::Ordering::Relaxed)
}

pub fn set_stream_iter_enabled(enabled: bool) {
    STREAM_ITER_ENABLED.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

/// Read by C++ (`createStreamIterEnabledFlag`, NodeModuleModule.cpp) so JS
/// builtins can consult the write-once CLI bit instead of the user-mutable
/// `process.execArgv`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__streamIterEnabled() -> bool {
    stream_iter_enabled()
}

/// True when `name` is a stream/iter specifier that must stay invisible
/// because `--experimental-stream-iter` was not passed.
fn stream_iter_alias_gated(name: &[u8]) -> bool {
    is_stream_iter_alias(name) && !stream_iter_enabled()
}

/// A stream/iter specifier: a builtin only with `--experimental-stream-iter`.
fn is_stream_iter_alias(name: &[u8]) -> bool {
    name == b"stream/iter"
        || name == b"node:stream/iter"
        || name == b"zlib/iter"
        || name == b"node:zlib/iter"
}

fn build_alias_map(tables: &[&[AliasKv]]) -> bun_collections::HashMap<&'static [u8], Alias> {
    let mut map = bun_collections::HashMap::with_capacity(tables.iter().map(|t| t.len()).sum());
    for table in tables {
        for (k, v) in *table {
            // First table wins, matching the previous in-order scan
            // (keys are unique across tables anyway).
            map.entry(*k).or_insert_with(|| *v);
        }
    }
    map
}

static NODE_ALIAS_MAP: std::sync::LazyLock<bun_collections::HashMap<&'static [u8], Alias>> =
    std::sync::LazyLock::new(|| build_alias_map(NODE_ALIASES));
static BUN_ALIAS_MAP: std::sync::LazyLock<bun_collections::HashMap<&'static [u8], Alias>> =
    std::sync::LazyLock::new(|| build_alias_map(BUN_ALIASES));
static BUN_TEST_ALIAS_MAP: std::sync::LazyLock<bun_collections::HashMap<&'static [u8], Alias>> =
    std::sync::LazyLock::new(|| build_alias_map(BUN_TEST_ALIASES));

#[inline]
fn lookup(
    map: &std::sync::LazyLock<bun_collections::HashMap<&'static [u8], Alias>>,
    name: &[u8],
) -> Option<Alias> {
    map.get(name).copied()
}

#[derive(Copy, Clone, Default)]
pub struct Cfg {
    pub rewrite_jest_for_tests: bool,
}

impl Alias {
    pub fn has(name: &[u8], target: Target, cfg: Cfg) -> bool {
        Self::get(name, target, cfg).is_some()
    }

    pub fn get(name: &[u8], target: Target, cfg: Cfg) -> Option<Alias> {
        // Without `--experimental-stream-iter` the aliases stay invisible so
        // the bare specifier falls through to filesystem resolution
        // ("Cannot find module") and the node:-prefixed one reports
        // "No such built-in module", matching node.
        if stream_iter_alias_gated(name) {
            return None;
        }
        if target.is_bun() {
            if cfg.rewrite_jest_for_tests {
                return lookup(&BUN_TEST_ALIAS_MAP, name);
            } else {
                return lookup(&BUN_ALIAS_MAP, name);
            }
        } else if target.is_node() {
            return lookup(&NODE_ALIAS_MAP, name);
        }
        None
    }

    /// The built-in that stands in for the npm package `name` when the resolver finds no such
    /// package. The resolver asks this after the node_modules walk misses.
    pub fn fallback(name: &[u8], target: Target) -> Option<Alias> {
        if !target.is_bun() {
            return None;
        }
        BUN_FALLBACKS
            .iter()
            .find(|(fallback_name, _)| *fallback_name == name)
            .map(|(_, alias)| *alias)
    }

    /// For a `name` that is known to have resolved to a built-in, or that may: what `get` answers, or
    /// else the built-in that stands in for the package of that name.
    pub fn get_or_fallback(name: &[u8], target: Target, cfg: Cfg) -> Option<Alias> {
        Self::get(name, target, cfg).or_else(|| Self::fallback(name, target))
    }

    /// Programs import `bun:fs` (#16883), so `bun:` + a bare Node builtin name means that builtin.
    #[inline]
    pub fn bun_prefixed_builtin(specifier: &[u8]) -> Option<&[u8]> {
        Self::bare_node_builtin(specifier.strip_prefix(b"bun:")?)
    }

    // Reads no flag or mode: the answer goes into cached output. A name behind a flag is not kept.
    #[cold]
    #[inline(never)]
    fn bare_node_builtin(name: &[u8]) -> Option<&[u8]> {
        (!name.starts_with(b"node:")
            && !is_stream_iter_alias(name)
            && lookup(&NODE_ALIAS_MAP, name).is_some())
        .then_some(name)
    }
}
