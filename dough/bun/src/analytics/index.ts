"use on demand";
import { repeated } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { loadWord, makeOnce } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { catchUp, int, letters, u64 } from "dough";
import {
  ABORT_SIGNAL,
  BINLINKS,
  BUNFIG,
  BUN_STDERR,
  BUN_STDIN,
  BUN_STDOUT,
  DEBUGGER,
  DEFINE,
  DEV_SERVER,
  DOTENV,
  EXITED,
  EXTERNAL,
  EXTRACTED_PACKAGES,
  FETCH,
  GIT_DEPENDENCIES,
  HOISTED_BUN_INSTALL,
  HTML_REWRITER,
  HTTPS_SERVER,
  HTTP_CLIENT_PROXY,
  HTTP_SERVER,
  ISOLATED_BUN_INSTALL,
  JSC,
  LIFECYCLE_SCRIPTS,
  LOADERS,
  LOCKFILE_MIGRATION_FROM_PACKAGE_LOCK,
  MACROS,
  NO_AVX,
  NO_AVX2,
  PNPM_MIGRATION,
  SHELL,
  SPAWN,
  STANDALONE_EXECUTABLE,
  STANDALONE_SHELL,
  TCP_SERVER,
  TEXT_LOCKFILE,
  TLS_SERVER,
  TODO_PANIC,
  TRANSPILER_CACHE,
  TSCONFIG,
  TSCONFIG_PATHS,
  VALKEY,
  VIRTUAL_MODULES,
  WEBSOCKET,
  WORKERS_SPAWNED,
  WORKERS_TERMINATED,
  XML_PARSE,
  YAML_PARSE,
  YARN_MIGRATION,
  linuxKernelVersion,
} from "../bun-core/global.ts";
import { cFieldBytes, cachedUname } from "../bun-core/index.ts";
import { indexOf } from "../bun-core/string/immutable.ts";
import { mutexLock, newMutex } from "../bun-core/util.ts";
import { mapAfter } from "../model/alloc/collections/btree/map.ts";
import { BTreeSet } from "../model/alloc/collections/btree/set.ts";
import { Tag, VersionType } from "../semver/version.ts";

type PackedFeatures = u64;

/**
 * Enables analytics. This is used by:
 * - crash_handler's `report` function to anonymously report crashes
 *
 * Since this field can be `Unknown`, it makes more sense to call `isEnabled`
 * instead of processing this field directly.
 */
export const enum TriState {
  Yes,
  No,
  Unknown,
}

const ENABLED: Bytes = repeated(2 + 0, 1);

export function setEnabled(v: TriState): void {
  ENABLED[0] = v;
}

const BUILTIN_MODULES: Pinned<BTreeSet<string>> = newMutex<Pinned<BTreeSet<string>>>(
  pinned(new BTreeSet<string>(new Vec<Pinned<Vec<string>>>(), 0)),
);

/** A program whose functions were compiled to machine code ahead of time (`--aot`). */
const aot: Lasting<usize[]> = only<usize>(0);

const cpu_profile: Lasting<usize[]> = only<usize>(0);

/** A standalone executable whose embedded bytecode was produced on a different os/arch/libc than the one running it. */
export const cross_compiled_bytecode: Lasting<usize[]> = only<usize>(0);

const csrf_generate: Lasting<usize[]> = only<usize>(0);
const csrf_verify: Lasting<usize[]> = only<usize>(0);
const heap_snapshot: Lasting<usize[]> = only<usize>(0);
const napi_module_register: Lasting<usize[]> = only<usize>(0);
export const postgres_connections: Lasting<usize[]> = only<usize>(0);
const process_dlopen: Lasting<usize[]> = only<usize>(0);
const s3: Lasting<usize[]> = only<usize>(0);
export const unsupported_uv_function: Lasting<usize[]> = only<usize>(0);
const webview_chrome: Lasting<usize[]> = only<usize>(0);
const webview_webkit: Lasting<usize[]> = only<usize>(0);

export const PACKED_FEATURES_LIST: Lasting<string[]> = [
  "Bun.stderr",
  "Bun.stdin",
  "Bun.stdout",
  "WebSocket",
  "abort_signal",
  "binlinks",
  "bunfig",
  "define",
  "dotenv",
  "debugger",
  "external",
  "extracted_packages",
  "fetch",
  "git_dependencies",
  "html_rewriter",
  "tcp_server",
  "tls_server",
  "http_server",
  "https_server",
  "http_client_proxy",
  "jsc",
  "dev_server",
  "lifecycle_scripts",
  "loaders",
  "lockfile_migration_from_package_lock",
  "text_lockfile",
  "isolated_bun_install",
  "hoisted_bun_install",
  "macros",
  "no_avx2",
  "no_avx",
  "shell",
  "spawn",
  "standalone_executable",
  "standalone_shell",
  "todo_panic",
  "transpiler_cache",
  "tsconfig",
  "tsconfig_paths",
  "virtual_modules",
  "workers_spawned",
  "workers_terminated",
  "napi_module_register",
  "process_dlopen",
  "postgres_connections",
  "s3",
  "valkey",
  "csrf_verify",
  "csrf_generate",
  "unsupported_uv_function",
  "exited",
  "yarn_migration",
  "pnpm_migration",
  "yaml_parse",
  "cpu_profile",
  "heap_snapshot",
  "webview_chrome",
  "webview_webkit",
  "xml_parse",
  "cross_compiled_bytecode",
  "aot",
  "c_code",
];

/**
 * Snapshot of all feature counters as a `PackedFeatures` bitset
 * (bit set iff the feature was used at least once).
 */
export function packedFeatures(): PackedFeatures {
  let bits = packedFeaturesEmpty();
  if (BUN_STDERR[0] > 0) bits |= PACKED_FEATURES_bun_stderr;
  if (BUN_STDIN[0] > 0) bits |= PACKED_FEATURES_bun_stdin;
  if (BUN_STDOUT[0] > 0) bits |= PACKED_FEATURES_bun_stdout;
  if (WEBSOCKET[0] > 0) bits |= PACKED_FEATURES_web_socket;
  if (ABORT_SIGNAL[0] > 0) bits |= PACKED_FEATURES_abort_signal;
  if (int(loadWord(BINLINKS) & 281474976710655n) > 0) bits |= PACKED_FEATURES_binlinks;
  if (BUNFIG[0] > 0) bits |= PACKED_FEATURES_bunfig;
  if (DEFINE[0] > 0) bits |= PACKED_FEATURES_define;
  if (DOTENV[0] > 0) bits |= PACKED_FEATURES_dotenv;
  if (DEBUGGER[0] > 0) bits |= PACKED_FEATURES_debugger;
  if (EXTERNAL[0] > 0) bits |= PACKED_FEATURES_external;
  if (EXTRACTED_PACKAGES[0] > 0) bits |= PACKED_FEATURES_extracted_packages;
  if (FETCH[0] > 0) bits |= PACKED_FEATURES_fetch;
  if (GIT_DEPENDENCIES[0] > 0) bits |= PACKED_FEATURES_git_dependencies;
  if (HTML_REWRITER[0] > 0) bits |= PACKED_FEATURES_html_rewriter;
  if (TCP_SERVER[0] > 0) bits |= PACKED_FEATURES_tcp_server;
  if (TLS_SERVER[0] > 0) bits |= PACKED_FEATURES_tls_server;
  if (HTTP_SERVER[0] > 0) bits |= PACKED_FEATURES_http_server;
  if (HTTPS_SERVER[0] > 0) bits |= PACKED_FEATURES_https_server;
  if (HTTP_CLIENT_PROXY[0] > 0) bits |= PACKED_FEATURES_http_client_proxy;
  if (JSC[0] > 0) bits |= PACKED_FEATURES_jsc;
  if (DEV_SERVER[0] > 0) bits |= PACKED_FEATURES_dev_server;
  if (LIFECYCLE_SCRIPTS[0] > 0) bits |= PACKED_FEATURES_lifecycle_scripts;
  if (LOADERS[0] > 0) bits |= PACKED_FEATURES_loaders;
  if (LOCKFILE_MIGRATION_FROM_PACKAGE_LOCK[0] > 0) bits |= PACKED_FEATURES_lockfile_migration_from_package_lock;
  if (TEXT_LOCKFILE[0] > 0) bits |= PACKED_FEATURES_text_lockfile;
  if (ISOLATED_BUN_INSTALL[0] > 0) bits |= PACKED_FEATURES_isolated_bun_install;
  if (HOISTED_BUN_INSTALL[0] > 0) bits |= PACKED_FEATURES_hoisted_bun_install;
  if (MACROS[0] > 0) bits |= PACKED_FEATURES_macros;
  if (NO_AVX2[0] > 0) bits |= PACKED_FEATURES_no_avx2;
  if (NO_AVX[0] > 0) bits |= PACKED_FEATURES_no_avx;
  if (SHELL[0] > 0) bits |= PACKED_FEATURES_shell;
  if (SPAWN[0] > 0) bits |= PACKED_FEATURES_spawn;
  if (STANDALONE_EXECUTABLE[0] > 0) bits |= PACKED_FEATURES_standalone_executable;
  if (STANDALONE_SHELL[0] > 0) bits |= PACKED_FEATURES_standalone_shell;
  if (TODO_PANIC[0] > 0) bits |= PACKED_FEATURES_todo_panic;
  if (TRANSPILER_CACHE[0] > 0) bits |= PACKED_FEATURES_transpiler_cache;
  if (TSCONFIG[0] > 0) bits |= PACKED_FEATURES_tsconfig;
  if (TSCONFIG_PATHS[0] > 0) bits |= PACKED_FEATURES_tsconfig_paths;
  if (VIRTUAL_MODULES[0] > 0) bits |= PACKED_FEATURES_virtual_modules;
  if (WORKERS_SPAWNED[0] > 0) bits |= PACKED_FEATURES_workers_spawned;
  if (WORKERS_TERMINATED[0] > 0) bits |= PACKED_FEATURES_workers_terminated;
  if (napi_module_register[0] > 0) bits |= PACKED_FEATURES_napi_module_register;
  if (process_dlopen[0] > 0) bits |= PACKED_FEATURES_process_dlopen;
  if (postgres_connections[0] > 0) bits |= PACKED_FEATURES_postgres_connections;
  if (s3[0] > 0) bits |= PACKED_FEATURES_s3;
  if (VALKEY[0] > 0) bits |= PACKED_FEATURES_valkey;
  if (csrf_verify[0] > 0) bits |= PACKED_FEATURES_csrf_verify;
  if (csrf_generate[0] > 0) bits |= PACKED_FEATURES_csrf_generate;
  if (unsupported_uv_function[0] > 0) bits |= PACKED_FEATURES_unsupported_uv_function;
  if (EXITED[0] > 0) bits |= PACKED_FEATURES_exited;
  if (YARN_MIGRATION[0] > 0) bits |= PACKED_FEATURES_yarn_migration;
  if (PNPM_MIGRATION[0] > 0) bits |= PACKED_FEATURES_pnpm_migration;
  if (YAML_PARSE[0] > 0) bits |= PACKED_FEATURES_yaml_parse;
  if (cpu_profile[0] > 0) bits |= PACKED_FEATURES_cpu_profile;
  if (heap_snapshot[0] > 0) bits |= PACKED_FEATURES_heap_snapshot;
  if (webview_chrome[0] > 0) bits |= PACKED_FEATURES_webview_chrome;
  if (webview_webkit[0] > 0) bits |= PACKED_FEATURES_webview_webkit;
  if (XML_PARSE[0] > 0) bits |= PACKED_FEATURES_xml_parse;
  if (cross_compiled_bytecode[0] > 0) bits |= PACKED_FEATURES_cross_compiled_bytecode;
  if (aot[0] > 0) bits |= PACKED_FEATURES_aot;
  return bits;
}

export function formatterFmt(writer: Formatter): true | null {
  let isFirstFeature: boolean = true;
  const count = BUN_STDERR[0];
  if (count > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("Bun.stderr");
    if (count > 1) {
      writer.add(`(${count}) `);
    } else {
      writer.add(" ");
    }
  }
  const count2 = BUN_STDIN[0];
  if (count2 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("Bun.stdin");
    if (count2 > 1) {
      writer.add(`(${count2}) `);
    } else {
      writer.add(" ");
    }
  }
  const count3 = BUN_STDOUT[0];
  if (count3 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("Bun.stdout");
    if (count3 > 1) {
      writer.add(`(${count3}) `);
    } else {
      writer.add(" ");
    }
  }
  const count4 = WEBSOCKET[0];
  if (count4 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("WebSocket");
    if (count4 > 1) {
      writer.add(`(${count4}) `);
    } else {
      writer.add(" ");
    }
  }
  const count5 = ABORT_SIGNAL[0];
  if (count5 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("abort_signal");
    if (count5 > 1) {
      writer.add(`(${count5}) `);
    } else {
      writer.add(" ");
    }
  }
  const count6 = int(loadWord(BINLINKS) & 281474976710655n);
  if (count6 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("binlinks");
    if (count6 > 1) {
      writer.add(`(${count6}) `);
    } else {
      writer.add(" ");
    }
  }
  const count7 = BUNFIG[0];
  if (count7 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("bunfig");
    if (count7 > 1) {
      writer.add(`(${count7}) `);
    } else {
      writer.add(" ");
    }
  }
  const count8 = DEFINE[0];
  if (count8 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("define");
    if (count8 > 1) {
      writer.add(`(${count8}) `);
    } else {
      writer.add(" ");
    }
  }
  const count9 = DOTENV[0];
  if (count9 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("dotenv");
    if (count9 > 1) {
      writer.add(`(${count9}) `);
    } else {
      writer.add(" ");
    }
  }
  const count61 = DEBUGGER[0];
  if (count61 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("debugger");
    if (count61 > 1) {
      writer.add(`(${count61}) `);
    } else {
      writer.add(" ");
    }
  }
  const count10 = EXTERNAL[0];
  if (count10 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("external");
    if (count10 > 1) {
      writer.add(`(${count10}) `);
    } else {
      writer.add(" ");
    }
  }
  const count11 = EXTRACTED_PACKAGES[0];
  if (count11 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("extracted_packages");
    if (count11 > 1) {
      writer.add(`(${count11}) `);
    } else {
      writer.add(" ");
    }
  }
  const count12 = FETCH[0];
  if (count12 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("fetch");
    if (count12 > 1) {
      writer.add(`(${count12}) `);
    } else {
      writer.add(" ");
    }
  }
  const count13 = GIT_DEPENDENCIES[0];
  if (count13 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("git_dependencies");
    if (count13 > 1) {
      writer.add(`(${count13}) `);
    } else {
      writer.add(" ");
    }
  }
  const count14 = HTML_REWRITER[0];
  if (count14 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("html_rewriter");
    if (count14 > 1) {
      writer.add(`(${count14}) `);
    } else {
      writer.add(" ");
    }
  }
  const count15 = TCP_SERVER[0];
  if (count15 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("tcp_server");
    if (count15 > 1) {
      writer.add(`(${count15}) `);
    } else {
      writer.add(" ");
    }
  }
  const count16 = TLS_SERVER[0];
  if (count16 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("tls_server");
    if (count16 > 1) {
      writer.add(`(${count16}) `);
    } else {
      writer.add(" ");
    }
  }
  const count17 = HTTP_SERVER[0];
  if (count17 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("http_server");
    if (count17 > 1) {
      writer.add(`(${count17}) `);
    } else {
      writer.add(" ");
    }
  }
  const count18 = HTTPS_SERVER[0];
  if (count18 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("https_server");
    if (count18 > 1) {
      writer.add(`(${count18}) `);
    } else {
      writer.add(" ");
    }
  }
  const count19 = HTTP_CLIENT_PROXY[0];
  if (count19 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("http_client_proxy");
    if (count19 > 1) {
      writer.add(`(${count19}) `);
    } else {
      writer.add(" ");
    }
  }
  const count20 = JSC[0];
  if (count20 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("jsc");
    if (count20 > 1) {
      writer.add(`(${count20}) `);
    } else {
      writer.add(" ");
    }
  }
  const count21 = DEV_SERVER[0];
  if (count21 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("dev_server");
    if (count21 > 1) {
      writer.add(`(${count21}) `);
    } else {
      writer.add(" ");
    }
  }
  const count22 = LIFECYCLE_SCRIPTS[0];
  if (count22 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("lifecycle_scripts");
    if (count22 > 1) {
      writer.add(`(${count22}) `);
    } else {
      writer.add(" ");
    }
  }
  const count23 = LOADERS[0];
  if (count23 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("loaders");
    if (count23 > 1) {
      writer.add(`(${count23}) `);
    } else {
      writer.add(" ");
    }
  }
  const count24 = LOCKFILE_MIGRATION_FROM_PACKAGE_LOCK[0];
  if (count24 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("lockfile_migration_from_package_lock");
    if (count24 > 1) {
      writer.add(`(${count24}) `);
    } else {
      writer.add(" ");
    }
  }
  const count25 = TEXT_LOCKFILE[0];
  if (count25 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("text_lockfile");
    if (count25 > 1) {
      writer.add(`(${count25}) `);
    } else {
      writer.add(" ");
    }
  }
  const count26 = ISOLATED_BUN_INSTALL[0];
  if (count26 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("isolated_bun_install");
    if (count26 > 1) {
      writer.add(`(${count26}) `);
    } else {
      writer.add(" ");
    }
  }
  const count27 = HOISTED_BUN_INSTALL[0];
  if (count27 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("hoisted_bun_install");
    if (count27 > 1) {
      writer.add(`(${count27}) `);
    } else {
      writer.add(" ");
    }
  }
  const count28 = MACROS[0];
  if (count28 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("macros");
    if (count28 > 1) {
      writer.add(`(${count28}) `);
    } else {
      writer.add(" ");
    }
  }
  const count29 = NO_AVX2[0];
  if (count29 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("no_avx2");
    if (count29 > 1) {
      writer.add(`(${count29}) `);
    } else {
      writer.add(" ");
    }
  }
  const count30 = NO_AVX[0];
  if (count30 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("no_avx");
    if (count30 > 1) {
      writer.add(`(${count30}) `);
    } else {
      writer.add(" ");
    }
  }
  const count31 = SHELL[0];
  if (count31 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("shell");
    if (count31 > 1) {
      writer.add(`(${count31}) `);
    } else {
      writer.add(" ");
    }
  }
  const count32 = SPAWN[0];
  if (count32 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("spawn");
    if (count32 > 1) {
      writer.add(`(${count32}) `);
    } else {
      writer.add(" ");
    }
  }
  const count33 = STANDALONE_EXECUTABLE[0];
  if (count33 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("standalone_executable");
    if (count33 > 1) {
      writer.add(`(${count33}) `);
    } else {
      writer.add(" ");
    }
  }
  const count34 = STANDALONE_SHELL[0];
  if (count34 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("standalone_shell");
    if (count34 > 1) {
      writer.add(`(${count34}) `);
    } else {
      writer.add(" ");
    }
  }
  const count35 = TODO_PANIC[0];
  if (count35 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("todo_panic");
    if (count35 > 1) {
      writer.add(`(${count35}) `);
    } else {
      writer.add(" ");
    }
  }
  const count36 = TRANSPILER_CACHE[0];
  if (count36 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("transpiler_cache");
    if (count36 > 1) {
      writer.add(`(${count36}) `);
    } else {
      writer.add(" ");
    }
  }
  const count37 = TSCONFIG[0];
  if (count37 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("tsconfig");
    if (count37 > 1) {
      writer.add(`(${count37}) `);
    } else {
      writer.add(" ");
    }
  }
  const count38 = TSCONFIG_PATHS[0];
  if (count38 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("tsconfig_paths");
    if (count38 > 1) {
      writer.add(`(${count38}) `);
    } else {
      writer.add(" ");
    }
  }
  const count39 = VIRTUAL_MODULES[0];
  if (count39 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("virtual_modules");
    if (count39 > 1) {
      writer.add(`(${count39}) `);
    } else {
      writer.add(" ");
    }
  }
  const count40 = WORKERS_SPAWNED[0];
  if (count40 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("workers_spawned");
    if (count40 > 1) {
      writer.add(`(${count40}) `);
    } else {
      writer.add(" ");
    }
  }
  const count41 = WORKERS_TERMINATED[0];
  if (count41 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("workers_terminated");
    if (count41 > 1) {
      writer.add(`(${count41}) `);
    } else {
      writer.add(" ");
    }
  }
  const count42 = napi_module_register[0];
  if (count42 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("napi_module_register");
    if (count42 > 1) {
      writer.add(`(${count42}) `);
    } else {
      writer.add(" ");
    }
  }
  const count43 = process_dlopen[0];
  if (count43 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("process_dlopen");
    if (count43 > 1) {
      writer.add(`(${count43}) `);
    } else {
      writer.add(" ");
    }
  }
  const count44 = postgres_connections[0];
  if (count44 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("postgres_connections");
    if (count44 > 1) {
      writer.add(`(${count44}) `);
    } else {
      writer.add(" ");
    }
  }
  const count45 = s3[0];
  if (count45 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("s3");
    if (count45 > 1) {
      writer.add(`(${count45}) `);
    } else {
      writer.add(" ");
    }
  }
  const count46 = VALKEY[0];
  if (count46 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("valkey");
    if (count46 > 1) {
      writer.add(`(${count46}) `);
    } else {
      writer.add(" ");
    }
  }
  const count47 = csrf_verify[0];
  if (count47 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("csrf_verify");
    if (count47 > 1) {
      writer.add(`(${count47}) `);
    } else {
      writer.add(" ");
    }
  }
  const count48 = csrf_generate[0];
  if (count48 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("csrf_generate");
    if (count48 > 1) {
      writer.add(`(${count48}) `);
    } else {
      writer.add(" ");
    }
  }
  const count49 = unsupported_uv_function[0];
  if (count49 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("unsupported_uv_function");
    if (count49 > 1) {
      writer.add(`(${count49}) `);
    } else {
      writer.add(" ");
    }
  }
  const count50 = EXITED[0];
  if (count50 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("exited");
    if (count50 > 1) {
      writer.add(`(${count50}) `);
    } else {
      writer.add(" ");
    }
  }
  const count51 = YARN_MIGRATION[0];
  if (count51 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("yarn_migration");
    if (count51 > 1) {
      writer.add(`(${count51}) `);
    } else {
      writer.add(" ");
    }
  }
  const count52 = PNPM_MIGRATION[0];
  if (count52 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("pnpm_migration");
    if (count52 > 1) {
      writer.add(`(${count52}) `);
    } else {
      writer.add(" ");
    }
  }
  const count53 = YAML_PARSE[0];
  if (count53 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("yaml_parse");
    if (count53 > 1) {
      writer.add(`(${count53}) `);
    } else {
      writer.add(" ");
    }
  }
  const count54 = cpu_profile[0];
  if (count54 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("cpu_profile");
    if (count54 > 1) {
      writer.add(`(${count54}) `);
    } else {
      writer.add(" ");
    }
  }
  const count55 = heap_snapshot[0];
  if (count55 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("heap_snapshot");
    if (count55 > 1) {
      writer.add(`(${count55}) `);
    } else {
      writer.add(" ");
    }
  }
  const count56 = webview_chrome[0];
  if (count56 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("webview_chrome");
    if (count56 > 1) {
      writer.add(`(${count56}) `);
    } else {
      writer.add(" ");
    }
  }
  const count57 = webview_webkit[0];
  if (count57 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("webview_webkit");
    if (count57 > 1) {
      writer.add(`(${count57}) `);
    } else {
      writer.add(" ");
    }
  }
  const count58 = XML_PARSE[0];
  if (count58 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("xml_parse");
    if (count58 > 1) {
      writer.add(`(${count58}) `);
    } else {
      writer.add(" ");
    }
  }
  const count59 = cross_compiled_bytecode[0];
  if (count59 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("cross_compiled_bytecode");
    if (count59 > 1) {
      writer.add(`(${count59}) `);
    } else {
      writer.add(" ");
    }
  }
  const count60 = aot[0];
  if (count60 > 0) {
    if (isFirstFeature) {
      writer.add("Features: ");
      isFirstFeature = false;
    }
    writer.add("aot");
    if (count60 > 1) {
      writer.add(`(${count60}) `);
    } else {
      writer.add(" ");
    }
  }
  if (!isFirstFeature) writer.add("\n");
  // See BUILTIN_MODULES above — stores `&'static str` names
  // directly (cyclebreak), so no `@tagName` conversion needed.
  const builtins = mutexLock(BUILTIN_MODULES);
  const iter = pinned(builtins.iter());
  const x = iter.value.from[0];
  const iterX = iter.value.to[0];
  const x2 = iter.value.from[1];
  const x3 = iter.value.to[1];
  if ((orderOf(x, iterX) || orderOf(x2, x3)) < 0) {
    const [part, at] = iter.value.from;
    iter.value.from = mapAfter(iter.value.all, iter.value.from);
    const first: string | null = iter.value.all[part].room[at];
    if (first !== null) {
      writer.add('Builtins: "');
      writer.add(first);
      writer.add('" ');
      for (;;) {
        const x = iter.value.from[0];
        const iteratorX = iter.value.to[0];
        const x2 = iter.value.from[1];
        const x3 = iter.value.to[1];
        if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
        const [part, at] = iter.value.from;
        iter.value.from = mapAfter(iter.value.all, iter.value.from);
        const key: string | null = iter.value.all[part].room[at];
        if (key === null) break;
        writer.add('"');
        writer.add(key);
        writer.add('" ');
      }
      writer.add("\n");
    }
  }
  return true;
}

/**
 * Finer-grained than `Environment.OperatingSystem`: distinguishes
 * WSL and Android from Linux for crash reports and `/bun:info`.
 */
export const enum OperatingSystem {
  Linux,
  Macos,
  Windows,
  Wsl,
  Android,
  Freebsd,
}

class Platform implements Value {
  constructor(readonly os: OperatingSystem) {}
}

const PLATFORM: Lasting<(Platform | null)[]> = only<Platform | null>(null);

export function forOs(): Platform {
  makeOnce(PLATFORM, 0, () => {
    return (() => forLinux())();
  });
  catchUp();
  return PLATFORM[0]!;
}

export function kernelVersion(): VersionType<u64> {
  // Route through the T1 canonical probe so the whole binary issues
  // a single `uname(2)` for kernel-version detection. The full
  // semver `tag` (pre/build) is irrelevant here — `.min()` on the
  // old parse path already zeroed it — so a {major,minor,patch}
  // lift is behavior-identical for all callers (crash_handler
  // formatting, epoll_pwait2 >=5.11 gate, `bun.linuxKernelVersion`).
  const v = linuxKernelVersion();
  return new VersionType<u64>(u64(v.major), u64(v.minor), u64(v.patch), Tag.default());
}

const PACKED_FEATURES_abort_signal: PackedFeatures = 16n; // 1n << 4

const PACKED_FEATURES_aot: PackedFeatures = 0x1000000000000000n; // 1n << 60

const PACKED_FEATURES_binlinks: PackedFeatures = 32n; // 1n << 5

const PACKED_FEATURES_bun_stderr: PackedFeatures = 1n; // 1n << 0

const PACKED_FEATURES_bun_stdin: PackedFeatures = 2n; // 1n << 1

const PACKED_FEATURES_bun_stdout: PackedFeatures = 4n; // 1n << 2

const PACKED_FEATURES_bunfig: PackedFeatures = 64n; // 1n << 6

const PACKED_FEATURES_cpu_profile: PackedFeatures = 0x40000000000000n; // 1n << 54

const PACKED_FEATURES_cross_compiled_bytecode: PackedFeatures = 0x800000000000000n; // 1n << 59

const PACKED_FEATURES_csrf_generate: PackedFeatures = 0x1000000000000n; // 1n << 48

const PACKED_FEATURES_csrf_verify: PackedFeatures = 0x800000000000n; // 1n << 47

const PACKED_FEATURES_debugger: PackedFeatures = 0x200n; // 1n << 9

const PACKED_FEATURES_define: PackedFeatures = 128n; // 1n << 7

const PACKED_FEATURES_dev_server: PackedFeatures = 0x200000n; // 1n << 21

const PACKED_FEATURES_dotenv: PackedFeatures = 0x100n; // 1n << 8

const PACKED_FEATURES_exited: PackedFeatures = 0x4000000000000n; // 1n << 50

const PACKED_FEATURES_external: PackedFeatures = 0x400n; // 1n << 10

const PACKED_FEATURES_extracted_packages: PackedFeatures = 0x800n; // 1n << 11

const PACKED_FEATURES_fetch: PackedFeatures = 0x1000n; // 1n << 12

const PACKED_FEATURES_git_dependencies: PackedFeatures = 0x2000n; // 1n << 13

const PACKED_FEATURES_heap_snapshot: PackedFeatures = 0x80000000000000n; // 1n << 55

const PACKED_FEATURES_hoisted_bun_install: PackedFeatures = 0x8000000n; // 1n << 27

const PACKED_FEATURES_html_rewriter: PackedFeatures = 0x4000n; // 1n << 14

const PACKED_FEATURES_http_client_proxy: PackedFeatures = 0x80000n; // 1n << 19

const PACKED_FEATURES_http_server: PackedFeatures = 0x20000n; // 1n << 17

const PACKED_FEATURES_https_server: PackedFeatures = 0x40000n; // 1n << 18

const PACKED_FEATURES_isolated_bun_install: PackedFeatures = 0x4000000n; // 1n << 26

const PACKED_FEATURES_jsc: PackedFeatures = 0x100000n; // 1n << 20

const PACKED_FEATURES_lifecycle_scripts: PackedFeatures = 0x400000n; // 1n << 22

const PACKED_FEATURES_loaders: PackedFeatures = 0x800000n; // 1n << 23

const PACKED_FEATURES_lockfile_migration_from_package_lock: PackedFeatures = 0x1000000n; // 1n << 24

const PACKED_FEATURES_macros: PackedFeatures = 0x10000000n; // 1n << 28

const PACKED_FEATURES_napi_module_register: PackedFeatures = 0x40000000000n; // 1n << 42

const PACKED_FEATURES_no_avx: PackedFeatures = 0x40000000n; // 1n << 30

const PACKED_FEATURES_no_avx2: PackedFeatures = 0x20000000n; // 1n << 29

const PACKED_FEATURES_pnpm_migration: PackedFeatures = 0x10000000000000n; // 1n << 52

const PACKED_FEATURES_postgres_connections: PackedFeatures = 0x100000000000n; // 1n << 44

const PACKED_FEATURES_process_dlopen: PackedFeatures = 0x80000000000n; // 1n << 43

const PACKED_FEATURES_s3: PackedFeatures = 0x200000000000n; // 1n << 45

const PACKED_FEATURES_shell: PackedFeatures = 0x80000000n; // 1n << 31

const PACKED_FEATURES_spawn: PackedFeatures = 0x100000000n; // 1n << 32

const PACKED_FEATURES_standalone_executable: PackedFeatures = 0x200000000n; // 1n << 33

const PACKED_FEATURES_standalone_shell: PackedFeatures = 0x400000000n; // 1n << 34

const PACKED_FEATURES_tcp_server: PackedFeatures = 0x8000n; // 1n << 15

const PACKED_FEATURES_text_lockfile: PackedFeatures = 0x2000000n; // 1n << 25

const PACKED_FEATURES_tls_server: PackedFeatures = 0x10000n; // 1n << 16

const PACKED_FEATURES_todo_panic: PackedFeatures = 0x800000000n; // 1n << 35

const PACKED_FEATURES_transpiler_cache: PackedFeatures = 0x1000000000n; // 1n << 36

const PACKED_FEATURES_tsconfig: PackedFeatures = 0x2000000000n; // 1n << 37

const PACKED_FEATURES_tsconfig_paths: PackedFeatures = 0x4000000000n; // 1n << 38

const PACKED_FEATURES_unsupported_uv_function: PackedFeatures = 0x2000000000000n; // 1n << 49

const PACKED_FEATURES_valkey: PackedFeatures = 0x400000000000n; // 1n << 46

const PACKED_FEATURES_virtual_modules: PackedFeatures = 0x8000000000n; // 1n << 39

const PACKED_FEATURES_web_socket: PackedFeatures = 8n; // 1n << 3

const PACKED_FEATURES_webview_chrome: PackedFeatures = 0x100000000000000n; // 1n << 56

const PACKED_FEATURES_webview_webkit: PackedFeatures = 0x200000000000000n; // 1n << 57

const PACKED_FEATURES_workers_spawned: PackedFeatures = 0x10000000000n; // 1n << 40

const PACKED_FEATURES_workers_terminated: PackedFeatures = 0x20000000000n; // 1n << 41

const PACKED_FEATURES_xml_parse: PackedFeatures = 0x400000000000000n; // 1n << 58

const PACKED_FEATURES_yaml_parse: PackedFeatures = 0x20000000000000n; // 1n << 53

const PACKED_FEATURES_yarn_migration: PackedFeatures = 0x8000000000000n; // 1n << 51

function forLinux(): Platform {
  // Confusingly, the "release" tends to contain the kernel version much more frequently than the "version" field.
  const release = cFieldBytes(cachedUname().release);
  // Linux DESKTOP-P4LCIEM 5.10.16.3-microsoft-standard-WSL2 #1 SMP Fri Apr 2 22:23:49 UTC 2021 x86_64 x86_64 x86_64 GNU/Linux
  if (indexOf(release, letters("microsoft")) !== null) return new Platform(OperatingSystem.Wsl);
  return new Platform(OperatingSystem.Linux);
}

/** Get a flags value with all bits unset. */
function internalBitFlagsEmpty(): u64 {
  return 0n;
}

/** Get a flags value with all bits unset. */
function packedFeaturesEmpty(): PackedFeatures {
  return internalBitFlagsEmpty();
}

/**
 * Get the underlying bits value.
 *
 * The returned value is exactly the bits set in this flags value.
 */
export function packedFeaturesBits(self: PackedFeatures): u64 {
  return self;
}
