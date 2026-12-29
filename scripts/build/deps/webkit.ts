/**
 * WebKit commit — determines the download URL of `--webkit=prebuilt`.
 * Override via `--webkit-version=<hash>` to test a branch.
 * From https://github.com/oven-sh/WebKit releases.
 *
 * `bun run jsc:import` changes it, together with vendor/jsc.
 * After changing it, run `bun run pin-webkit`: webkit.sha256 pins the sha256
 * of this version's tarballs, and a build refuses one that is not in there.
 */
export const WEBKIT_VERSION = "autobuild-868f90a05182b474054ccd2e50bf3ecd817992ac";

/**
 * The commit that the tarballs of a preview are built from. Its tag, `autobuild-preview-pr-<N>-<sha8>`, only has the
 * first 8 characters. Undefined for every other version.
 */
export const WEBKIT_PREVIEW_COMMIT: string | undefined = undefined;

/**
 * WebKit (JavaScriptCore) — the JS engine, with WTF and bmalloc.
 *
 * Two modes via `cfg.webkit`:
 *
 * **prebuilt** (`--webkit=prebuilt`): Download tarball
 *   from oven-sh/WebKit releases. Tarball name encodes {os, arch, musl,
 *   debug|lto, asan, assertions} — each is a separate ABI — and coverage and hardened. ASAN MUST match bun's setting:
 *   WTF::Vector layout changes with ASAN (see WTF/Vector.h:682), so mixing →
 *   silent memory corruption.
 *
 * **local**: Source at `vendor/jsc/`, or with `--webkit=local` at
 *   `$BUN_WEBKIT_PATH` if set. Every profile takes this mode. It is
 *   compiled in our own graph like every other dep, no cmake ("Local
 *   mode: direct build" below). Generated headers land in the BUILD dir.
 */

import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { findAotSourceListProblems, handwrittenAotFiles } from "../aot-source-lists.ts";
import type { EngineSources } from "../aot.ts";
import { evaluateCMake, evaluateGeneratorExpressions, type CMakeEvaluation } from "../cmake.ts";
import type { Config } from "../config.ts";
import { assert, BuildError } from "../error.ts";
import {
  branchProtectionFlag,
  computeCpuTargetFlags,
  computeHardeningFlags,
  fuzzilliCoverageFlags,
  linuxIcuRoot,
  usesBranchProtection,
} from "../flags.ts";
import { withWtfTests } from "../jsc-tests.ts";
import { quote } from "../shell.ts";
import {
  depBuildDir,
  depSourceDir,
  groupCompileFlags,
  type Dependency,
  type DirectBuild,
  type DirectStep,
  type GenStep,
  type Source,
  type SourceGroup,
} from "../source.ts";
import { buildsIcu, builtIcu, icuSteps, zstdDecoder } from "./icu.ts";

// ───────────────────────────────────────────────────────────────────────────
// Prebuilt URL computation
// ───────────────────────────────────────────────────────────────────────────

/**
 * Tarball suffix encoding ABI-affecting flags. MUST match the WebKit
 * release workflow naming in oven-sh/WebKit's CI. There is no -baseline
 * variant: every x64 WebKit is built at the nehalem floor.
 */
function prebuiltSuffix(cfg: Config): string {
  let s = "";
  if (cfg.linux && cfg.abi === "musl") s += "-musl";
  if (cfg.linux && cfg.abi === "android") s += "-android";
  if (cfg.debug) s += "-debug";
  else if (cfg.lto) s += "-lto";
  if (cfg.asan) s += "-asan";
  // Built for fuzzing, for this target only (`FUZZING` in oven-sh/WebKit's
  // .github/scripts/lanes.mjs). Every other combination gets a JSC without
  // assertions (unless debug or asan) and without coverage.
  if (cfg.linux && cfg.x64 && cfg.abi === "gnu" && cfg.release && !cfg.lto && !cfg.asan) {
    if (cfg.assertions) s += "-assertions";
    if (cfg.fuzzilli) s += "-coverage";
  }
  if (cfg.hardened) s += "-hardened";
  // config.ts refuses every other combination.
  if (!cfg.webAssembly) s += "-no-webassembly";
  if (cfg.hardenedMalloc) s += "-hardened-malloc";
  return s;
}

export function webkitReleaseTag(version: string): string {
  return version.startsWith("autobuild-") ? version : `autobuild-${version}`;
}

/** Returns `commit` if it is the one of the preview `version`. Every other version has none. */
export function previewCommit(version: string, commit: string | undefined): string | undefined {
  const isPreview = version.startsWith("autobuild-preview-");
  const isRight = isPreview
    ? commit !== undefined && /^[0-9a-f]{40}$/.test(commit) && version.endsWith(`-${commit.slice(0, 8)}`)
    : commit === undefined;
  if (isRight) return commit;
  throw new BuildError(`WEBKIT_PREVIEW_COMMIT doesn't belong to ${version}: ${commit}`, {
    file: "scripts/build/deps/webkit.ts",
    hint: isPreview ? "Set it to the whole sha of the commit that the tag ends with." : "Set it to undefined.",
  });
}

/**
 * Returns the `process.versions.webkit` string of `--webkit=prebuilt`. A tag
 * becomes the bare sha, and so does the pinned version if it is a preview. Any
 * other preview becomes `preview-pr-<N>-<sha8>`.
 */
export function webkitVersionName(webkitVersion: string): string {
  if (webkitVersion === WEBKIT_VERSION) {
    const commit = previewCommit(WEBKIT_VERSION, WEBKIT_PREVIEW_COMMIT);
    if (commit !== undefined) return commit;
  }
  return webkitVersion.startsWith("autobuild-") ? webkitVersion.slice("autobuild-".length) : webkitVersion;
}

/** The sha256 of every tarball of `WEBKIT_VERSION`'s release. Written by scripts/pin-webkit.ts. */
export const webkitSha256Sums: string = resolve(import.meta.dirname, "webkit.sha256");

function prebuiltUrl(cfg: Config): string {
  const os = cfg.windows ? "windows" : cfg.darwin ? "macos" : cfg.freebsd ? "freebsd" : "linux";
  const arch = cfg.arm64 ? "arm64" : "amd64";
  const name = `bun-webkit-${os}-${arch}${prebuiltSuffix(cfg)}`;
  return `https://github.com/oven-sh/WebKit/releases/download/${webkitReleaseTag(cfg.webkitVersion)}/${name}.tar.gz`;
}

/** Name prefix shared by every prebuilt extraction dir of one WebKit version, across targets and variants. */
export function prebuiltDirPrefix(version: string): string {
  // For 40-hex shas, 16 chars is plenty. For autobuild-preview-* tags, the
  // meaningful sha is at the end, so use the whole thing.
  return `webkit-${version.startsWith("autobuild-") ? version.slice("autobuild-".length) : version.slice(0, 16)}`;
}

/**
 * Prebuilt extraction dir. Suffix in the key so switching debug ↔ release
 * doesn't reuse a wrong-ABI extraction.
 */
function prebuiltDestDir(cfg: Config): string {
  // Cross-compiled targets share a host (and cache dir) with native builds,
  // so include os+arch in the key — otherwise a FreeBSD/arm64, macOS/x64, or
  // Windows-cross extraction collides with a Linux/x64 one at the same WebKit
  // version. Windows is keyed only when cross-compiling so native Windows
  // dev machines keep their existing cache dirs.
  const osKey =
    cfg.windows && cfg.host.os !== "windows"
      ? "-windows"
      : cfg.freebsd
        ? "-freebsd"
        : cfg.darwin
          ? "-macos"
          : cfg.abi === "android"
            ? "-android"
            : "";
  const archKey = cfg.arm64 ? "-arm64" : "";
  return resolve(cfg.cacheDir, `${prebuiltDirPrefix(cfg.webkitVersion)}${osKey}${archKey}${prebuiltSuffix(cfg)}`);
}

// ───────────────────────────────────────────────────────────────────────────
// Prebuilt lib paths — relative to destDir
// ───────────────────────────────────────────────────────────────────────────

/** JSC's testFFI executable: the prebuilt tarball ships one in bin/; local mode builds it next to bun on request (`--target=testFFI`, bun.ts). */
export function webkitTestFFIPath(cfg: Config): string {
  return cfg.webkit === "prebuilt"
    ? resolve(prebuiltDestDir(cfg), "bin", `testFFI${cfg.exeSuffix}`)
    : resolve(cfg.buildDir, `testFFI${cfg.exeSuffix}`);
}

/** Whether the unpacked tarball has the objects of `jsc` and `testaot` (`programs` in oven-sh/WebKit's lanes.mjs). False until it is fetched. */
export function prebuiltHasProgramObjects(cfg: Config): boolean {
  if (cfg.webkit !== "prebuilt") return false;
  return ["jsc", "testaot"].every(name => existsSync(resolve(prebuiltDestDir(cfg), programObjects(cfg, name))));
}

export function webkitJSCPath(cfg: Config): string {
  return cfg.webkit === "prebuilt" && !prebuiltHasProgramObjects(cfg)
    ? resolve(prebuiltDestDir(cfg), "bin", `jsc${cfg.exeSuffix}`)
    : resolve(cfg.buildDir, `jsc${cfg.exeSuffix}`);
}

export function webkitTestAotPath(cfg: Config): string {
  return cfg.webkit === "prebuilt" && !prebuiltHasProgramObjects(cfg)
    ? resolve(prebuiltDestDir(cfg), "bin", `testaot${cfg.exeSuffix}`)
    : resolve(cfg.buildDir, `testaot${cfg.exeSuffix}`);
}

export type WebKitAotFile = "directory" | "AOTSchema.def" | "schema-generator" | "builtins-generated" | "tests";

/** A file or folder under JavaScriptCore's aot/ that Bun's build or tests read. The prebuilt tarball has it at the checkout's path. Absolute. It need not exist yet. */
export function webkitAotFile(cfg: Config, name: WebKitAotFile): string {
  const aot =
    cfg.webkit === "prebuilt"
      ? join(prebuiltDestDir(cfg), "Source", "JavaScriptCore", "aot")
      : join(webkitLayout(cfg).JSC, "aot");
  switch (name) {
    case "directory":
      return aot;
    case "AOTSchema.def":
      return join(aot, "ir", "AOTSchema.def");
    case "schema-generator":
      return join(aot, "ir", "generator", "index.ts");
    // What the engine is compiled with. A prebuilt WebKit brings what it was compiled with, for the generator to compare.
    case "builtins-generated":
      return cfg.webkit === "prebuilt" ? join(aot, "builtins", "generated") : aotGeneratedDirectory(webkitLayout(cfg));
    case "tests":
      return join(aot, "tests");
  }
}

const engineDeclarations = "AOTBuiltinEngineDeclarations.json";

/** A checkout need not be git's, so it is told from another as the build tells a changed file: by name, size and mtime. */
function versionOfCheckout(wk: WebKitBuild): string {
  const filesUnder = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      if (entry.name.startsWith(".") || entry.name === "__pycache__") return [];
      const path = dir + sep + entry.name;
      if (!entry.isFile()) return entry.isDirectory() ? filesUnder(path) : [];
      const { size, mtimeMs } = statSync(path);
      return `${path}\0${size}\0${mtimeMs}\n`;
    });
  return `local-${hash("sha256", [wk.JSC, wk.WTF, wk.BM].flatMap(filesUnder).sort().join("")).slice(0, 16)}`;
}

/** What Bun's code generators read and write in the engine (../aot.ts). With the prebuilt, one file stands for each folder: the fetch edge extracts all of the tarball. */
export function webkitEngineSources(cfg: Config): EngineSources {
  const schema = webkitAotFile(cfg, "AOTSchema.def");
  const schemaGenerator = webkitAotFile(cfg, "schema-generator");
  const builtinsGeneratedDirectory = webkitAotFile(cfg, "builtins-generated");
  const builtinsGenerator = join(webkitAotFile(cfg, "directory"), "builtins", "generator");
  const common = { directory: webkitAotFile(cfg, "directory"), schema, schemaGenerator, builtinsGeneratedDirectory };
  if (cfg.webkit === "prebuilt") {
    return {
      ...common,
      version: webkitVersionName(cfg.webkitVersion),
      javaScriptCore: undefined,
      schemaInputs: [schema, schemaGenerator],
      schemaGeneratedDirectory: undefined,
      schemaOutputs: [],
      builtinTableInputs: [join(builtinsGeneratedDirectory, engineDeclarations), join(builtinsGenerator, "engine.ts")],
      builtinTableOutputs: [],
      builtinsLeftOut: [],
    };
  }
  const wk = webkitLayout(cfg);
  const lists = checkoutLists(wk).jsc;
  return {
    ...common,
    version: cfg.jscHash ?? versionOfCheckout(wk),
    javaScriptCore: wk.JSC,
    schemaInputs: [
      ...lists.paths("JavaScriptCore_AOT_SCHEMA_INPUTS"),
      join(dirname(schema), "AOTSchemaFiles.cmake"),
      ...readdirSync(dirname(schemaGenerator))
        .filter(name => name.endsWith(".ts"))
        .sort()
        .map(name => join(dirname(schemaGenerator), name)),
    ],
    schemaGeneratedDirectory: aotGeneratedDirectory(wk),
    schemaOutputs: aotGeneratedFiles(lists, "SCHEMA"),
    builtinTableInputs: [
      ...lists.paths("JavaScriptCore_AOT_BUILTIN_TABLE_DECLARATIONS"),
      ...lists.paths("JavaScriptCore_AOT_BUILTIN_TABLE_HANDWRITTEN_FUNCTIONS"),
      ...lists.paths("JavaScriptCore_AOT_BUILTIN_TABLE_MODEL_FUNCTIONS"),
      ...lists.paths("JavaScriptCore_BUILTINS_SOURCES"),
      ...lists.paths("JavaScriptCore_OBJECT_LUT_SOURCES"),
      join(wk.JSC, "aot", "builtins", "AOTBuiltinTable.cmake"),
      join(wk.JSC, "CMakeLists.txt"),
      ...readdirSync(builtinsGenerator)
        .filter(name => name.endsWith(".ts"))
        .sort()
        .map(name => join(builtinsGenerator, name)),
    ],
    builtinTableOutputs: [
      ...aotGeneratedFiles(lists, "BUILTIN_TABLE"),
      join(builtinsGeneratedDirectory, engineDeclarations),
    ],
    builtinsLeftOut: cfg.shadowRealm ? [] : ["ShadowRealm"],
  };
}

/** Build a lib path under the WebKit install's lib/ dir. */
function wkLib(cfg: Config, name: string): string {
  return `lib/${cfg.libPrefix}${name}${cfg.libSuffix}`;
}

/**
 * Core libs (WTF, JSC) — always present.
 */
function coreLibs(cfg: Config): string[] {
  return [wkLib(cfg, "WTF"), wkLib(cfg, "JavaScriptCore")];
}

function bmallocLib(cfg: Config): string {
  return wkLib(cfg, "bmalloc");
}

function programObjects(cfg: Config, program: string): string {
  return wkLib(cfg, `${program}-objects`);
}

/** `data` joins every link. `code` is for WebKit's own programs: bun has src/icu. */
interface IcuLibs {
  data: string[];
  code: string[];
}

/** ICU libs the prebuilt tarball bundles on linux/windows (macOS uses system ICU). */
function prebuiltIcuLibs(cfg: Config): IcuLibs {
  if (cfg.windows) {
    const d = cfg.debug ? "d" : "";
    return { data: [`lib/sicudt${d}.lib`], code: [`lib/sicuin${d}.lib`, `lib/sicuuc${d}.lib`] };
  }
  if (cfg.linux || cfg.freebsd) {
    return { data: ["lib/libicudata.a"], code: ["lib/libicui18n.a", "lib/libicuuc.a"] };
  }
  return { data: [], code: [] }; // darwin: system ICU
}

// ───────────────────────────────────────────────────────────────────────────
// Local mode: cmakeconfig.h
//
// `cmakeconfig.h` for the direct WebKit build — the ENABLE_/USE_/HAVE_ matrix
// WebKit's cmake (WebKitFeatures.cmake + Options{Common,JSCOnly}.cmake + the
// header/function probes) writes for the JSCOnly port with bun's options.
// Platform.h reads it first thing, so every WebKit TU and every bun TU that
// includes JSC headers sees the same values. The same values decide the
// `if (ENABLE_X)` branches of WebKit's file lists (webkitLists).
//
// The table is the output of WebKit's cmake configure; the prebuilt tarball
// for a target has one in include/cmakeconfig.h to diff against. Entries whose
// value depends on the target are functions (`probe` rows are the
// header/function checks, which cmake does not run for Apple targets). An
// option WebKit adds is missing here until someone adds the row: it then reads
// as off, unless wtf/PlatformEnable.h defaults it on.
// ───────────────────────────────────────────────────────────────────────────

const on = (b: boolean): number => (b ? 1 : 0);
/** JSC allocates through bun's mimalloc, not libpas, like the prebuilt (ASAN wants the system allocator it intercepts). */
const usesMimalloc = (c: Config): boolean => !c.asan;
/**
 * A header/function probe row (WEBKIT_CHECK_HAVE_*). OptionsCommon.cmake
 * skips those on APPLE, so the row is absent there; under clang-cl against
 * the Windows SDK every one of these POSIX probes comes out 0.
 */
const probe =
  (v: number | ((c: Config) => number)) =>
  (c: Config): number | undefined =>
    c.darwin ? undefined : c.windows ? 0 : typeof v === "function" ? v(c) : v;
/** The two compile probes (int128, std::filesystem) are not run for Windows either. */
const compileProbe =
  (v: number) =>
  (c: Config): number | undefined =>
    c.darwin || c.windows ? undefined : v;

type Row = [name: string, value: number | undefined | ((c: Config) => number | undefined)];

const rows: Row[] = [
  ["ALLOW_LINE_AND_COLUMN_NUMBER_IN_BUILTINS", 1],
  ["BUN_SKIP_FAILING_ASSERTIONS", 1],
  ["BUSE_TZONE", 0],
  ["ENABLE_ACCESSIBILITY_ISOLATED_TREE", 0],
  ["ENABLE_AOT", c => (c.jit ? undefined : 1)], // PlatformEnable.h turns it on by itself only where the FTL is on
  ["ENABLE_API_TESTS", c => on(!c.windows)],
  ["ENABLE_APPLE_PAY", 0],
  ["ENABLE_APPLE_PAY_AUTOMATIC_RELOAD_LINE_ITEM", 0],
  ["ENABLE_APPLE_PAY_AUTOMATIC_RELOAD_PAYMENTS", 0],
  ["ENABLE_APPLE_PAY_COUPON_CODE", 0],
  ["ENABLE_APPLE_PAY_DEFERRED_LINE_ITEM", 0],
  ["ENABLE_APPLE_PAY_DEFERRED_PAYMENTS", 0],
  ["ENABLE_APPLE_PAY_DELEGATED_REQUEST", 0],
  ["ENABLE_APPLE_PAY_DELEGATED_WEB_CHECKOUT", 0],
  ["ENABLE_APPLE_PAY_DISBURSEMENTS", 0],
  ["ENABLE_APPLE_PAY_INSTALLMENTS", 0],
  ["ENABLE_APPLE_PAY_LATER", 0],
  ["ENABLE_APPLE_PAY_LATER_AVAILABILITY", 0],
  ["ENABLE_APPLE_PAY_MERCHANT_CATEGORY_CODE", 0],
  ["ENABLE_APPLE_PAY_MULTI_MERCHANT_PAYMENTS", 0],
  ["ENABLE_APPLE_PAY_PAYMENT_ORDER_DETAILS", 0],
  ["ENABLE_APPLE_PAY_RECURRING_LINE_ITEM", 0],
  ["ENABLE_APPLE_PAY_RECURRING_PAYMENTS", 0],
  ["ENABLE_APPLE_PAY_SELECTED_SHIPPING_METHOD", 0],
  ["ENABLE_APPLE_PAY_SHIPPING_CONTACT_EDITING_MODE", 0],
  ["ENABLE_APPLE_PAY_SHIPPING_METHOD_DATE_COMPONENTS_RANGE", 0],
  ["ENABLE_APPLICATION_MANIFEST", 0],
  ["ENABLE_ASYNC_SCROLLING", 0],
  ["ENABLE_ATTACHMENT_ELEMENT", 0],
  ["ENABLE_AUTOCAPITALIZE", 0],
  ["ENABLE_AV1", 0],
  ["ENABLE_AVF_CAPTIONS", 0],
  ["ENABLE_BACK_FORWARD_LIST_SWIFT", 0],
  ["ENABLE_BREAKPAD", 0],
  ["ENABLE_BUBBLEWRAP_SANDBOX", 0],
  ["ENABLE_BUN_SKIP_FAILING_ASSERTIONS", 1],
  ["ENABLE_CACHE_PARTITIONING", 0],
  ["ENABLE_CONTENT_EXTENSIONS", 0],
  ["ENABLE_CONTENT_FILTERING", 0],
  ["ENABLE_CONTEXT_MENUS", 1],
  ["ENABLE_CSS_TAP_HIGHLIGHT_COLOR", 0],
  ["ENABLE_CURSOR_VISIBILITY", 0],
  ["ENABLE_C_LOOP", 0],
  ["ENABLE_DARK_MODE_CSS", 0],
  ["ENABLE_DATACUE_VALUE", 0],
  ["ENABLE_DEVICE_ORIENTATION", 0],
  ["ENABLE_DFG_JIT", c => on(c.jit)],
  ["ENABLE_DRAG_SUPPORT", 0],
  ["ENABLE_ENCRYPTED_MEDIA", 0],
  ["ENABLE_EXPERIMENTAL_FEATURES", 0],
  // PlatformEnable.h turns it on where nothing defines it, as in a prebuilt WebKit.
  ["ENABLE_FFI", c => (c.ffi ? undefined : 0)],
  ["ENABLE_FTL_JIT", c => on(c.jit)],
  ["ENABLE_FULLSCREEN_API", 1],
  ["ENABLE_FUZZILLI", c => (c.windows ? undefined : c.fuzzilli ? 1 : 0)],
  ["ENABLE_GAMEPAD", 0],
  ["ENABLE_GEOLOCATION", 1],
  ["ENABLE_GPU_PROCESS", 0],
  ["ENABLE_IMAGE_DIFF", 1],
  ["ENABLE_INSPECTOR_ALTERNATE_DISPATCHERS", 1],
  ["ENABLE_INSPECTOR_EXTENSIONS", 0],
  ["ENABLE_INSPECTOR_TELEMETRY", 0],
  ["ENABLE_IOS_GESTURE_EVENTS", 0],
  ["ENABLE_IOS_TOUCH_EVENTS", 0],
  ["ENABLE_IPC_TESTING_SWIFT", 0],
  ["ENABLE_JAVASCRIPT_SHELL", 1],
  ["ENABLE_JIT", c => on(c.jit)],
  ["ENABLE_JSC_GLIB_API", 0],
  ["ENABLE_LAYOUT_TESTS", 0],
  ["ENABLE_LEGACY_CUSTOM_PROTOCOL_MANAGER", 0],
  ["ENABLE_LEGACY_ENCRYPTED_MEDIA", 0],
  // WebKitFeatures.cmake exposes it where it is off, which is everywhere but Apple. PlatformEnable.h turns it on for macOS.
  ["ENABLE_LIB_JSC_TOOLS", c => (c.darwin ? undefined : 0)],
  ["ENABLE_LLVM_PROFILE_GENERATION", 0],
  ["ENABLE_MAC_GESTURE_EVENTS", 0],
  ["ENABLE_MALLOC_HEAP_BREAKDOWN", 0],
  ["ENABLE_MATHML", 1],
  ["ENABLE_MEDIA_CAPTURE", 0],
  ["ENABLE_MEDIA_CONTROLS_CONTEXT_MENUS", 0],
  ["ENABLE_MEDIA_RECORDER", 0],
  ["ENABLE_MEDIA_SESSION", 0],
  ["ENABLE_MEDIA_SESSION_COORDINATOR", 0],
  ["ENABLE_MEDIA_SESSION_PLAYLIST", 0],
  ["ENABLE_MEDIA_SOURCE", 0],
  ["ENABLE_MEDIA_SOURCE_IN_WORKERS", 0],
  ["ENABLE_MEDIA_STATISTICS", 0],
  ["ENABLE_MEDIA_STREAM", 0],
  ["ENABLE_MEMORY_SAMPLER", 0],
  ["ENABLE_MHTML", 0],
  ["ENABLE_MINIBROWSER", 0],
  ["ENABLE_MODEL_ELEMENT", 0],
  ["ENABLE_MOUSE_CURSOR_SCALE", 0],
  ["ENABLE_NAVIGATOR_STANDALONE", 0],
  ["ENABLE_NOTIFICATIONS", 1],
  ["ENABLE_OFFSCREEN_CANVAS", 0],
  ["ENABLE_OFFSCREEN_CANVAS_IN_WORKERS", 0],
  ["ENABLE_ORIENTATION_EVENTS", 0],
  ["ENABLE_PAYMENT_REQUEST", 0],
  ["ENABLE_PDFJS", 0],
  ["ENABLE_PDFKIT_PLUGIN", 0],
  ["ENABLE_PDF_HUD", 0],
  ["ENABLE_PDF_PLUGIN", 0],
  ["ENABLE_PERIODIC_MEMORY_MONITOR", 0],
  ["ENABLE_PICTURE_IN_PICTURE_API", 0],
  ["ENABLE_POINTER_LOCK", 0],
  ["ENABLE_PREDEFINED_COLOR_SPACE_DISPLAY_P3", 0],
  ["ENABLE_PREDEFINED_COLOR_SPACE_REC2100", 0],
  ["ENABLE_REFTRACKER", 0],
  ["ENABLE_RELEASE_LOG", 0],
  ["ENABLE_REMOTE_INSPECTOR", 1],
  ["ENABLE_RESOURCE_USAGE", 1],
  ["ENABLE_SAMPLING_PROFILER", 1],
  ["ENABLE_SANDBOX_EXTENSIONS", 0],
  ["ENABLE_SERVICE_CONTROLS", 0],
  // PlatformEnable.h turns it on where nothing defines it, as in a prebuilt WebKit.
  ["ENABLE_SHADOW_REALM", c => (c.shadowRealm ? undefined : 0)],
  ["ENABLE_SHAREABLE_RESOURCE", 0],
  ["ENABLE_SMOOTH_SCROLLING", 1],
  ["ENABLE_SPATIAL_PORTAL", 0],
  ["ENABLE_SPEECH_SYNTHESIS", 0],
  ["ENABLE_SPELLCHECK", 0],
  ["ENABLE_STATIC_JSC", 1],
  ["ENABLE_STREAMING_IPC_IN_LOG_FORWARDING", 0],
  ["ENABLE_TELEPHONE_NUMBER_DETECTION", 0],
  ["ENABLE_THUNDER", 0],
  ["ENABLE_TOUCH_EVENTS", 0],
  ["ENABLE_UIPROCESS_PERIODIC_MEMORY_MONITOR", 0],
  ["ENABLE_UNIFIED_BUILDS", 1],
  ["ENABLE_UNIFIED_PDF", 0],
  ["ENABLE_USER_MESSAGE_HANDLERS", 1],
  ["ENABLE_VARIATION_FONTS", 0],
  ["ENABLE_VIDEO", 1],
  ["ENABLE_VIDEO_PRESENTATION_MODE", 0],
  ["ENABLE_VIDEO_USES_ELEMENT_FULLSCREEN", 1],
  ["ENABLE_WEBASSEMBLY", c => on(c.webAssembly)],
  ["ENABLE_WEBASSEMBLY_BBQJIT", c => on(c.webAssembly && c.jit)],
  ["ENABLE_WEBASSEMBLY_OMGJIT", c => on(c.webAssembly)],
  ["ENABLE_WEBDRIVER", 0],
  ["ENABLE_WEBDRIVER_BIDI", 0],
  ["ENABLE_WEBDRIVER_KEYBOARD_GRAPHEME_CLUSTERS", 0],
  ["ENABLE_WEBDRIVER_KEYBOARD_INTERACTIONS", 0],
  ["ENABLE_WEBDRIVER_MOUSE_INTERACTIONS", 0],
  ["ENABLE_WEBDRIVER_TOUCH_INTERACTIONS", 0],
  ["ENABLE_WEBDRIVER_WHEEL_INTERACTIONS", 0],
  ["ENABLE_WEBGL", 0],
  ["ENABLE_WEBGL_WEBGPU", 0],
  ["ENABLE_WEBGPU", 0],
  ["ENABLE_WEBKIT_OVERFLOW_SCROLLING_CSS_PROPERTY", 0],
  ["ENABLE_WEBKIT_TOUCH_CALLOUT_CSS_PROPERTY", 0],
  ["ENABLE_WEBXR", 0],
  ["ENABLE_WEBXR_ANCHORS", 0],
  ["ENABLE_WEBXR_HIT_TEST", 0],
  ["ENABLE_WEBXR_LAYERS", 0],
  ["ENABLE_WEBXR_PLANE_DETECTION", 0],
  ["ENABLE_WEB_API_STATISTICS", 0],
  ["ENABLE_WEB_AUDIO", 1],
  ["ENABLE_WEB_AUTHN", 0],
  ["ENABLE_WEB_CODECS", 0],
  ["ENABLE_WEB_RTC", 0],
  ["ENABLE_WIRELESS_PLAYBACK_TARGET", 0],
  ["ENABLE_WK_WEB_EXTENSIONS", 0],
  ["ENABLE_WRITING_TOOLS", 0],
  ["ENABLE_XSLT", 1],
  ["HAVE_ALIGNED_MALLOC", probe(0)],
  ["HAVE_ERRNO_H", probe(1)],
  ["HAVE_FEATURES_H", probe(c => on(c.linux))],
  ["HAVE_INT128_T", compileProbe(1)],
  ["HAVE_LANGINFO_H", probe(1)],
  ["HAVE_LINUX_MEMFD_H", probe(c => on(c.linux))],
  ["HAVE_LOCALTIME_R", probe(1)],
  ["HAVE_MALLOC_TRIM", probe(c => on(c.linux && c.abi === "gnu"))],
  ["HAVE_MAP_ALIGNED", probe(c => on(c.freebsd))],
  ["HAVE_MKOSTEMPS", probe(1)],
  ["HAVE_MMAP", probe(1)],
  ["HAVE_PTHREAD_MAIN_NP", probe(c => on(c.freebsd))],
  ["HAVE_PTHREAD_NP_H", probe(c => on(c.freebsd))],
  ["HAVE_REGEX_H", probe(1)],
  ["HAVE_SHM_ANON", probe(c => on(c.freebsd))],
  ["HAVE_SIGNAL_H", probe(1)],
  ["HAVE_STATX", probe(c => on(c.linux && c.abi !== "android"))],
  ["HAVE_STAT_BIRTHTIME", probe(c => on(c.freebsd))],
  ["HAVE_STD_FILESYSTEM", compileProbe(1)],
  ["HAVE_SYS_PARAM_H", probe(1)],
  ["HAVE_SYS_TIMEB_H", probe(c => on(c.abi !== "android"))],
  ["HAVE_SYS_TIME_H", probe(1)],
  ["HAVE_TIMEGM", probe(1)],
  ["HAVE_TIMERFD", probe(1)],
  ["HAVE_TIMINGSAFE_BCMP", probe(c => on(c.freebsd))],
  ["HAVE_TM_GMTOFF", probe(1)],
  ["HAVE_TM_ZONE", probe(1)],
  ["HAVE_VASPRINTF", probe(1)],
  ["USE_64KB_PAGE_BLOCK", 0],
  ["USE_ALLOW_LINE_AND_COLUMN_NUMBER_IN_BUILTINS", 1],
  ["USE_AVIF", 1],
  ["USE_BUN_EVENT_LOOP", 1],
  ["USE_BUN_JSC_ADDITIONS", 1],
  ["USE_EXTERNAL_MIMALLOC", c => on(usesMimalloc(c))],
  ["USE_INSPECTOR_SOCKET_SERVER", 1],
  ["USE_ISO_MALLOC", c => on(!c.darwin)],
  ["USE_JPEGXL", 1],
  ["USE_LCMS", 1],
  ["USE_LIBBACKTRACE", 0],
  ["USE_MIMALLOC", c => on(usesMimalloc(c))],
  ["USE_PGO_PROFILE", 0],
  ["USE_SKIA", 0],
  ["USE_SKIA_ENCODERS", 0],
  ["USE_SYSTEM_MALLOC", 0],
  ["USE_SYSTEM_UNIFDEF", 0],
  ["USE_TZONE_MALLOC", 0],
  ["USE_UNIX_DOMAIN_SOCKETS", 1],
  ["USE_WOFF2", 1],
  ["WTF_DEFAULT_EVENT_LOOP", 0],
  // OptionsJSCOnly.cmake (WIN32 + ENABLE_STATIC_JSC): no dllexport/dllimport on the JS_EXPORT macros.
  ["JS_NO_EXPORT", c => (c.windows ? 1 : undefined)],
];

/** The table for one target: the rows it has, in order. */
function buildOptions(cfg: Config): Array<[name: string, value: number]> {
  return rows.flatMap(([name, value]) => {
    const v = typeof value === "function" ? value(cfg) : value;
    return v === undefined ? [] : [[name, v] as [string, number]];
  });
}

/**
 * BUN_WEBKIT_VERSION keys the bytecode cache of JSC's own programs (bun sets its own key). Only in CI: every source
 * includes this header, so each edit would recompile all.
 */
function cmakeConfigHeader(cfg: Config): string {
  const defines = buildOptions(cfg).map(([name, value]) => `#define ${name} ${value}\n`);
  if (cfg.ci && cfg.vendoredJsc) defines.push(`#define BUN_WEBKIT_VERSION "${cfg.jscHash}"\n`);
  return `#ifndef CMAKECONFIG_H\n#define CMAKECONFIG_H\n\n${defines.join("")}\n#endif /* CMAKECONFIG_H */\n`;
}

/**
 * cmake's FEATURE_DEFINES_WITH_SPACE_SEPARATOR: the WEBKIT_OPTION names that
 * are ON, which the inspector generator uses to drop protocol domains/commands
 * whose `condition` is off. Derived from the table so the two never disagree
 * (HAVE_* probes and non-option SET_AND_EXPOSE_TO_BUILD values are not options).
 */
function inspectorFeatureDefines(cfg: Config): string {
  const notOptions = new Set([
    "BUN_SKIP_FAILING_ASSERTIONS",
    "ENABLE_INSPECTOR_ALTERNATE_DISPATCHERS",
    "USE_BUN_EVENT_LOOP",
    "USE_INSPECTOR_SOCKET_SERVER",
    "USE_UNIX_DOMAIN_SOCKETS",
    "USE_ALLOW_LINE_AND_COLUMN_NUMBER_IN_BUILTINS",
    "ENABLE_API_TESTS",
    "ENABLE_RESOURCE_USAGE",
    "JS_NO_EXPORT",
  ]);
  // cmake snapshots this list before OptionsJSCOnly.cmake turns ENABLE_WEBGL
  // off, so the JSCOnly protocol has always carried the WebGL-conditioned
  // Canvas commands; keep it that way.
  const names: string[] = ["ENABLE_WEBGL"];
  for (const [name, value] of buildOptions(cfg)) {
    if (!name.startsWith("HAVE_") && !notOptions.has(name) && value !== 0) names.push(name);
  }
  // cmake builds the string as `"${list} ${name}"` starting from empty, so it
  // carries a leading space; CombinedDomains.json records it verbatim.
  return names
    .sort()
    .map(n => ` ${n}`)
    .join("");
}

// ───────────────────────────────────────────────────────────────────────────
// Local mode: direct build
//
// WebKit (bmalloc + WTF + JavaScriptCore, JSCOnly port) built directly in our
// graph — no cmake.
//
// What WebKit's cmake does, and where it lives here:
//
//   file lists              read from the checkout at configure (webkitLists):
//                           sources, include dirs, framework headers, codegen
//                           and generator-script inputs out of its CMake files,
//                           JSC's TUs out of Sources.txt. A file added to
//                           WebKit needs no change here.
//   cmakeconfig.h           cmakeConfigHeader table, a `headers` entry
//   framework headers       forwarding stubs as `headers` entries:
//                           <bmalloc/X.h>, <JavaScriptCore/X.h> flattened dirs
//   unified bundles         WebKit's generate-unified-source-bundles.py, run at
//                           configure like cmake does (it only writes #include
//                           lists, and only the ones that changed)
//   DerivedSources codegen  ~17 bun/python/perl steps + one per .lut.h; each
//                           gen() restates an add_custom_command
//   LLInt                   settings extractor exe → offsets extractor exe →
//                           LLIntAssembly.h, each parsed by offlineasm
//   compile                 source groups with dep flags, so target/cpu/lto/
//                           asan come from flags.ts like every dep; the objects
//                           go straight onto bun's link line. webkitFlags()
//                           restates WebKitCompilerFlags / Options*.cmake.
// ───────────────────────────────────────────────────────────────────────────

/**
 * Paths and settings every part of the spec is written against. Everything
 * generated lives under `<buildDir>/deps/WebKit/` with cmake's layout, so
 * `<JavaScriptCore/X.h>` and DerivedSources paths read as in a WebKit build.
 */
interface WebKitBuild {
  cfg: Config;
  q: (p: string) => string;
  /** The WebKit checkout and its Source/{JavaScriptCore,WTF,bmalloc}. */
  W: string;
  JSC: string;
  WTF: string;
  BM: string;
  /** <buildDir>/deps/WebKit — cmakeconfig.h, framework header dirs, DerivedSources, bin/. */
  B: string;
  DS: string;
  WTF_DS: string;
  binDir: string;
  jscHeaders: string;
  jscPrivateHeaders: string;
  bmallocHeaders: string;
  python: string;
  /** The spec's generator and executable steps, accumulated by the functions below. */
  steps: DirectStep[];
}

/** WebKit-wide compile flags, derived once (WebKitCompilerFlags / Options*.cmake equivalents), on top of the dep globals the emitter puts underneath every group. */
interface WebKitFlags {
  /** WebKit's additions for C and C++ TUs alike. */
  common: string[];
  /** C++-only additions (-std, the <iostream> ban). */
  cxx: string[];
  /** -D set every WebKit TU carries. */
  commonDefines: string[];
  icuFlags: string[];
  /** <bmalloc/X.h> and the bare "X.h" siblings bmalloc's own headers include. */
  bmallocConsumerIncludes: string[];
}

const perl = "perl";

/** One generator step; cwd defaults to DerivedSources (several generators write there implicitly). */
function gen(wk: WebKitBuild, opts: Omit<GenStep, "cwd"> & { cwd?: string }): void {
  wk.steps.push({ cwd: wk.DS, ...opts });
}
/** A generator that prints its output. */
const genStdout = (wk: WebKitBuild, out: string, cmd: string[], inputs: string[], desc: string): void =>
  gen(wk, { outputs: [out], cmd, inputs, desc, stdout: true });

function webkitLayout(cfg: Config): WebKitBuild {
  const hostWin = cfg.host.os === "windows";
  const W = depSourceDir(cfg, "WebKit");
  const B = depBuildDir(cfg, "WebKit");
  const SRC = join(W, "Source");
  return {
    cfg,
    q: p => quote(p, hostWin),
    W,
    JSC: join(SRC, "JavaScriptCore"),
    WTF: join(SRC, "WTF"),
    BM: join(SRC, "bmalloc"),
    B,
    DS: join(B, "JavaScriptCore", "DerivedSources"),
    WTF_DS: join(B, "WTF", "DerivedSources"),
    binDir: join(B, "bin"),
    jscHeaders: join(B, "JavaScriptCore", "Headers"),
    jscPrivateHeaders: join(B, "JavaScriptCore", "PrivateHeaders"),
    bmallocHeaders: join(B, "bmalloc", "Headers"),
    python: hostWin ? "python" : "python3",
    steps: [],
  };
}

/**
 * The files directly in `dir` with one of the extensions: a generator's own
 * modules and data, inputs of its step. (cmake names them in a flattened copy
 * of the scripts it makes; the steps here run them in place.)
 */
function filesIn(dir: string, ...exts: string[]): string[] {
  return readdirSync(dir)
    .filter(f => exts.length === 0 || exts.some(e => f.endsWith(e)))
    .sort()
    .map(f => join(dir, f));
}

// ─── File lists ───

/** One library's CMake variables, its relative entries resolved against the directory of its CMakeLists.txt. */
interface LibraryLists {
  paths(variable: string): string[];
  /** The list as written, nothing resolved. */
  values(variable: string): string[];
}

interface WebKitLists {
  bmalloc: LibraryLists;
  wtf: LibraryLists;
  jsc: LibraryLists;
}

/**
 * The lists WebKit's own CMake files hold, for this target: each library's
 * CMakeLists.txt and the PlatformJSCOnly.cmake it includes, evaluated
 * (../cmake.ts) with the variables the rest of WebKit's cmake would have set.
 * Those are the platform switches, the build options (the cmakeconfig.h table)
 * and the directories, which point into the layout above.
 */
function webkitLists(wk: WebKitBuild): WebKitLists {
  const { cfg } = wk;
  const flag = (name: string, set: boolean): Record<string, string> => (set ? { [name]: "ON" } : {});
  const variables: Record<string, string> = {
    PORT: "JSCOnly",
    CMAKE_SYSTEM_NAME: cfg.windows ? "Windows" : cfg.darwin ? "Darwin" : cfg.freebsd ? "FreeBSD" : "Linux",
    CMAKE_BUILD_TYPE: cfg.buildType,
    ...flag("WIN32", cfg.windows),
    ...flag("MSVC", cfg.windows),
    ...flag("UNIX", cfg.unix),
    ...flag("APPLE", cfg.darwin),
    ...flag("ANDROID", cfg.abi === "android"),
    // WebKitFeatures.cmake: on for Apple targets. It is not in cmakeconfig.h. The lists take the corpse headers by it.
    ...flag("ENABLE_JAVASCRIPTCORE_TOOLS", cfg.darwin),
    ...flag("WTF_CPU_X86_64", cfg.x64),
    ...flag("WTF_CPU_ARM64", cfg.arm64),
    COMPILER_IS_GCC_OR_CLANG: "ON",
    LOWERCASE_EVENT_LOOP_TYPE: "bun",
    ...Object.fromEntries(buildOptions(cfg).map(([name, value]) => [name, String(value)])),
    CMAKE_BINARY_DIR: wk.B,
    BMALLOC_DIR: wk.BM,
    WTF_DIR: wk.WTF,
    WTF_DERIVED_SOURCES_DIR: wk.WTF_DS,
    JAVASCRIPTCORE_DIR: wk.JSC,
    JavaScriptCore_LIBRARY_TYPE: "STATIC",
    JavaScriptCore_DERIVED_SOURCES_DIR: wk.DS,
    JavaScriptCore_FRAMEWORK_HEADERS_DIR: wk.jscHeaders,
    JavaScriptCore_PRIVATE_FRAMEWORK_HEADERS_DIR: wk.jscPrivateHeaders,
  };
  const library = (dir: string): LibraryLists => {
    const evaluated: CMakeEvaluation = evaluateCMake(join(dir, "CMakeLists.txt"), {
      variables: { ...variables, CMAKE_CURRENT_SOURCE_DIR: dir },
      includeMacros: { webkit_include_config_files_if_exists: "PlatformJSCOnly.cmake" },
    });
    // What a C or C++ compile gets of the list: WebKit's lists have generator expressions where Swift gets another value.
    const list = (variable: string): string[] =>
      evaluated
        .list(variable)
        .map(item => evaluateGeneratorExpressions(item, ["C", "CXX"]))
        .filter(item => item !== "");
    // A set: cmake takes a file a list names twice (bmalloc's TZoneLog.cpp on macOS) once.
    return {
      paths: variable => [...new Set(list(variable).map(p => resolve(dir, p)))],
      values: variable => list(variable),
    };
  };
  return { bmalloc: library(wk.BM), wtf: library(join(wk.WTF, "wtf")), jsc: library(wk.JSC) };
}

/** `webkitLists` of a checkout that exists and has the AoT compiler and the generators that bun runs. */
function checkoutLists(wk: WebKitBuild): WebKitLists {
  assert(existsSync(join(wk.JSC, "Sources.txt")), `local WebKit checkout not found at ${wk.W}`, {
    hint: process.env.BUN_WEBKIT_PATH
      ? `$BUN_WEBKIT_PATH is set to '${process.env.BUN_WEBKIT_PATH}' but that path does not contain a WebKit checkout`
      : "Check out vendor/jsc, or set $BUN_WEBKIT_PATH to a clone of oven-sh/WebKit",
  });
  const lists = webkitLists(wk);
  assert(lists.jsc.values("JavaScriptCore_AOT_SCHEMA_INPUTS").length > 0, "this WebKit checkout has no aot/AOT.cmake", {
    hint: "Bun needs a checkout whose JavaScriptCore has the AoT compiler: update $BUN_WEBKIT_PATH or vendor/jsc",
  });
  assert(existsSync(join(wk.JSC, "offlineasm", "asm.ts")), "this WebKit checkout has no offlineasm/asm.ts", {
    hint: "Bun needs a checkout whose JavaScriptCore has its generators in TypeScript: update $BUN_WEBKIT_PATH or vendor/jsc",
  });
  return lists;
}

// ─── The spec ───

function webkitBuildSpec(cfg: Config): DirectBuild {
  const wk = webkitLayout(cfg);
  const lists = checkoutLists(wk);
  checkAotSourceLists(wk);
  const flags = webkitFlags(wk);
  const icuOutputs = icuBuild(wk);
  const codegen = jscCodegenSteps(wk, lists.jsc);
  // Written in this graph: the first two by steps of this spec, the others by the steps of ../aot.ts.
  const aotGenerated = [
    ...aotRuntimeFactsStep(wk, lists.jsc),
    ...aotReadsThatAssumeStep(wk),
    ...aotLateStoresStep(wk),
    ...aotForcedJumpsStep(wk),
    ...aotGeneratedFiles(lists.jsc, "SCHEMA"),
    ...aotGeneratedFiles(lists.jsc, "BUILTIN_TABLE"),
  ];
  // All codegen must exist before any JSC TU compiles; after that the
  // depfiles know exactly which TU reads which header.
  const wtf = wtfGroup(wk, flags, lists.wtf, icuOutputs);
  const codegenReady = [
    ...codegen.headers,
    ...codegen.sources,
    ...aotGenerated,
    ...icuOutputs,
    ...wtf.generatedHeaders,
  ];
  const jsc = jscCompileFlags(wk, flags, lists.jsc);
  const llint = llintSteps(wk, jsc, lists.jsc, codegenReady);
  const jscSources = jscSourceList(wk, lists.jsc);
  const forwarding = frameworkHeaders(wk, lists);

  return {
    kind: "direct",
    sources: [],
    headers: {
      "cmakeconfig.h": cmakeConfigHeader(cfg),
      ...forwarding,
      ...jscSources.files,
      ...wtf.headers,
      ...fortifyHeaders(cfg),
    },
    stale: [...staleFrameworkHeaders(wk, forwarding), ...generatedFilesThatHideSources(wk)],
    groups: [
      bmallocGroup(wk, flags, lists.bmalloc),
      wtf.group,
      ...llint.groups,
      jscGroup(wk, jsc, jscSources, codegenReady, llint.assembly),
    ],
    steps: wk.steps,
    libs: icuLibs(wk).data,
    // What a consumer's compile waits for: JSC's generated headers (bun
    // includes them through the PrivateHeaders stubs), WTF's MIG stubs and
    // static atoms, and ICU's headers where a step produces them.
    consumerOutputs: [
      ...codegen.headers,
      ...aotGenerated.filter(file => !file.endsWith(".cpp")),
      ...wtf.generatedHeaders,
      ...icuOutputs,
    ],
  };
}

/** Include dirs bun compiles against — the same set the prebuilt's include/ flattens together. */
function webkitLocalIncludes(cfg: Config): string[] {
  const wk = webkitLayout(cfg);
  return [
    wk.B,
    wk.jscHeaders,
    join(wk.jscHeaders, "JavaScriptCore"),
    wk.jscPrivateHeaders,
    join(wk.jscPrivateHeaders, "JavaScriptCore"),
    wk.bmallocHeaders,
    join(wk.bmallocHeaders, "bmalloc"),
    wk.WTF,
    wk.WTF_DS,
    ...icuIncludes(wk),
  ];
}

// ─── ICU ───
//
// bun takes the headers and the data of an ICU4C, and has src/icu for its
// code, whose names carry the version of the prebuilt's ICU4C.
//
// icu.ts builds it for --webkit=vendored. With --webkit=local:
//
// Not built here. Linux uses all of the system's (headers on the default search
// path, -licu* in bun.ts), or the static one $BUN_ICU_ROOT names, such as the
// include/ and lib/ of a prebuilt WebKit. macOS links the SDK's libicucore, whose
// headers Apple does not ship: WebKit carries a matching set in Source/WTF/icu,
// used with symbol renaming off (OptionsJSCOnly.cmake / FindICU.cmake). Android
// has none: $BUN_ANDROID_ICU_ROOT names a static cross-built one (the NDK
// sysroot's unicode/ headers are __INTRODUCED_IN(31)-gated and unusable at API
// 28). Windows has none either: WebKit's build-icu.ps1 downloads ICU's source
// and runs msbuild, into the per-profile build dir.

const androidIcuRoot = (): string => process.env.BUN_ANDROID_ICU_ROOT ?? "/tmp/icu-android";
const builtIcuDir = (wk: WebKitBuild): string => join(wk.B, "icu");
const staticIcuLibs = (codeRoot: string, dataRoot: string): IcuLibs => ({
  data: [join(dataRoot, "lib", "libicudata.a")],
  code: ["libicui18n.a", "libicuuc.a"].map(lib => join(codeRoot, "lib", lib)),
});

function icuIncludes(wk: WebKitBuild): string[] {
  const { cfg } = wk;
  if (cfg.darwin) return [join(wk.WTF, "icu")];
  if (cfg.windows || cfg.vendoredJsc) return [join(builtIcuDir(wk), "include")];
  if (cfg.abi === "android") return [join(androidIcuRoot(), "include")];
  const root = linuxIcuRoot(cfg);
  return root === undefined ? [] : [join(root, "include")];
}

function icuLibs(wk: WebKitBuild): IcuLibs {
  const { cfg } = wk;
  if (buildsIcu(cfg)) return { data: [builtIcu(cfg).data], code: [builtIcu(cfg).code] };
  if (cfg.abi === "android") return staticIcuLibs(androidIcuRoot(), androidIcuRoot());
  if (cfg.windows) {
    const lib = (name: string) => join(builtIcuDir(wk), "lib", name);
    return { data: [lib("sicudt.lib")], code: [lib("icuin.lib"), lib("icuuc.lib")] };
  }
  const root = linuxIcuRoot(cfg);
  if (root !== undefined) return staticIcuLibs(cfg.hardened ? builtIcuDir(wk) : root, root);
  if (cfg.hardened) {
    throw new BuildError("hardened needs ICU's headers and data", {
      hint: "Name the include/ and lib/ of a prebuilt WebKit in BUN_ICU_ROOT",
    });
  }
  return { data: [], code: [] };
}

/** Adds the step that produces some of `icuLibs`, if there is one. Returns the outputs that come with ICU's headers. */
function icuBuild(wk: WebKitBuild): string[] {
  const { cfg } = wk;
  const { data, code } = icuLibs(wk);
  const dir = builtIcuDir(wk);
  if (buildsIcu(cfg)) {
    wk.steps.push(...icuSteps(cfg));
    return [builtIcu(cfg).header];
  }
  if (cfg.hardened) {
    const script = join(cfg.cwd, "scripts", "build", "hardened-icu.sh");
    gen(wk, {
      outputs: code,
      inputs: [script, join(wk.W, "icu", "source.json"), join(wk.W, "icu", "udata-decompress-hook.patch")],
      cwd: wk.W,
      cmd: [
        "bash",
        script,
        join(wk.W, "icu"),
        dir,
        cfg.cc,
        cfg.cxx,
        cfg.ar,
        ...(cfg.crossTarget !== undefined ? [`--target=${cfg.crossTarget}`] : []),
        ...(cfg.sysroot !== undefined ? [`--sysroot=${cfg.sysroot}`] : []),
        ...computeCpuTargetFlags(cfg),
        ...computeHardeningFlags(cfg),
        ...(usesBranchProtection(cfg) ? [branchProtectionFlag] : []),
      ],
      desc: "ICU (hardened-icu.sh)",
    });
    return [];
  }
  if (!cfg.windows) return [];
  const script = join(wk.W, "build-icu.ps1");
  const libs = [...data, ...code];
  gen(wk, {
    outputs: libs,
    inputs: [script],
    cwd: wk.W,
    cmd: [
      // pwsh, which build.ts already runs under on Windows: Windows PowerShell
      // started from it inherits its PSModulePath and cannot load its own modules.
      "pwsh",
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-Platform",
      cfg.x64 ? "x64" : "ARM64",
      "-BuildType",
      cfg.debug ? "Debug" : "Release",
      "-OutputDir",
      dir,
    ],
    desc: "ICU (build-icu.ps1)",
  });
  return libs;
}

// ─── Flags ───

/**
 * WebKitCompilerFlags.cmake's warning set for clang (COMPILER_IS_GCC_OR_CLANG,
 * clang-cl included): what it enables, what it turns off, and the two it
 * makes errors. -Wno-character-conversion is upstream's answer to clang 21's
 * new diagnostic pending https://bugs.webkit.org/show_bug.cgi?id=299689.
 */
const webkitWarningFlags: readonly string[] = [
  "-Wcast-align",
  "-Wvla",
  "-Walloca",
  "-Wformat-security",
  "-Wmissing-format-attribute",
  "-Wpointer-arith",
  "-Wundef",
  "-Qunused-arguments",
  "-Wno-parentheses-equality",
  "-Wno-misleading-indentation",
  "-Wno-psabi",
  "-Wno-nullability-completeness",
  "-Wno-tautological-compare",
  "-Werror=undefined-inline",
  "-Werror=undefined-internal",
  "-Wno-character-conversion",
];

/** musl has no _FORTIFY_SOURCE of its own. On Alpine, clang brings these headers; a sysroot does not have them. */
const takesFortifyHeaders = (cfg: Config): boolean => cfg.abi === "musl" && cfg.release && cfg.sysroot !== undefined;

/** Alpine's package fortify-headers 1.1-r5, as `headers` entries so that the engine's key has them. */
function fortifyHeaders(cfg: Config): Record<string, string> {
  if (!takesFortifyHeaders(cfg)) return {};
  const dir = join(import.meta.dirname, "fortify-headers");
  const files = [dir, join(dir, "sys")].flatMap(d => filesIn(d, ".h"));
  return Object.fromEntries(files.map(file => [join("fortify", relative(dir, file)), readFileSync(file, "utf8")]));
}

function webkitFlags(wk: WebKitBuild): WebKitFlags {
  const { cfg, q, WTF } = wk;
  // WebKit's own additions on top of the dep-global flags
  // (WebKitCompilerFlags.cmake). The global -fno-[asynchronous-]unwind-tables
  // stand: the prebuilt is compiled that way too (its CMAKE_CXX_FLAGS come
  // last and carry them). The DWARF flags are WebKit's debug-info size
  // reductions; JSC's templates make them matter.
  const common = cfg.windows
    ? // clang-cl (OptionsMSVC.cmake): AT&T inline asm for the LLInt, no
      // buffer-security cookie opt-out, all EH off, no FP exceptions, no RTTI,
      // big object tables (unified sources), UTF-8 source, COMDAT folding
      // helpers (/Gw /Gy /GF come with the dep flags), inline dllexport off.
      [
        "-fno-strict-aliasing",
        "/clang:-fwrapv",
        "/clang:-fno-finite-loops",
        "/clang:-fno-strict-float-cast-overflow",
        "/clang:-fno-strict-bool=truncate",
        "/clang:-masm=att",
        "/Zc:dllexportInlines-",
        "/GS",
        "/EHa-",
        "/EHc-",
        "/EHs-",
        "/fp:except-",
        "/GR-",
        "/analyze-",
        "/bigobj",
        "/Brepro", // No time stamp in an object.
        ...(cfg.lto ? ["/clang:-g1"] : []), // Every link would carry the types through LTO.
        "/utf-8",
        "/validate-charset",
        ...(cfg.release ? ["/Ob2"] : ["/Ob0", "/FS"]),
        // OptionsMSVC.cmake: /W4, before any -Wno-*. (Its /Wmicrosoft-include
        // fails cmake's flag probe under clang-cl and is dropped there, so it
        // is not part of the build.)
        "/W4",
        ...webkitWarningFlags,
        // config.h's `#include "JSExportMacros.h"` (and a few like it) name a
        // header in another JSC directory that the -I list resolves. clang-cl
        // tries MSVC's rule first — the directories of every file on the
        // include stack — and when the including .cpp happens to live in that
        // directory it finds the same file there and warns, once per TU.
        // JSC header names are unique (they flatten into one framework
        // directory), so the MSVC rule can never pick a different file here.
        "-Wno-microsoft-include",
      ]
    : [
        "-fno-strict-aliasing",
        // With -fwrapv, the behavior that WebKitCompilerFlags.cmake defines where C and C++ leave it undefined.
        "-fwrapv",
        "-fno-finite-loops",
        "-fno-strict-float-cast-overflow",
        "-fno-strict-bool=truncate",
        // WebKitCompilerFlags.cmake's diagnostics for gcc/clang (-Wall -Wextra
        // first: enables precede the -Wno-* that trim them).
        "-Wall",
        "-Wextra",
        ...webkitWarningFlags,
        "-gsimple-template-names",
        "-mllvm",
        "-dwarf-linkage-names=Abstract",
        ...(cfg.darwin ? [] : ["-fdebug-types-section"]),
        // ASAN: keep tail-call frames (WebKitCompilerFlags.cmake does the same),
        // so LeakSanitizer's allocation stacks — and test/leaksan.supp, which
        // matches JSC frames by name — see every caller.
        ...(cfg.asan ? ["-fno-optimize-sibling-calls"] : []),
        // musl: optimized for size (-Os wins over the dep-global -O level), as
        // the Alpine builds have always shipped JSC.
        ...(cfg.abi === "musl" && cfg.release ? ["-Os"] : []),
        // The defaults of Alpine's clang, which those builds had.
        ...(cfg.abi === "musl" ? ["-fstack-protector-strong", "-fstack-clash-protection"] : []),
        ...(takesFortifyHeaders(cfg) ? ["-D_FORTIFY_SOURCE=2", "-isystem", q(join(wk.B, "fortify"))] : []),
      ];
  // Release: WebKit's <iostream> ban (an #error stub found before the real
  // header — OptionsJSCOnly.cmake), so no TU drags std::ios_base::Init in.
  const bannedIncludes = cfg.debug ? [] : [`-I${q(join(WTF, "wtf", "bun", "BannedIncludes"))}`];
  // -Wno-noexcept-type: WebKitCompilerFlags.cmake, C++ only.
  const cxx = [...bannedIncludes, cfg.windows ? "/clang:-std=c++23" : "-std=c++23", "-Wno-noexcept-type"];
  const icuFlags = [
    ...(cfg.darwin ? ["-DU_DISABLE_RENAMING=1"] : cfg.windows ? ["-DU_STATIC_IMPLEMENTATION=1"] : []),
    ...icuIncludes(wk).map(i => `-I${q(i)}`),
  ];
  const commonDefines = [
    "-DBUILDING_JSCONLY__",
    "-DBUILDING_WEBKIT",
    "-DBUILDING_WITH_CMAKE",
    "-DHAVE_CONFIG_H",
    "-DPAS_BMALLOC=1",
    // bmalloc's BEXPORT is __declspec(dllexport) on Windows even in a static
    // build (BPlatform.h lacks the !USE(BUN_JSC_ADDITIONS) carve-out WTF's
    // ExportMacros.h has), which leaked bmalloc::api::* and libpas' g_config
    // out of bun.exe's export table. BExport.h honours a predefined BEXPORT.
    ...(cfg.windows ? ["-DBEXPORT="] : []),
    // WebKit's USE_CXX_STDLIB_ASSERTIONS default: the standard library's own
    // hardening (libstdc++ on gnu/musl, libc++ on the other unixes).
    ...(cfg.windows
      ? []
      : cfg.linux && cfg.abi !== "android"
        ? ["-D_GLIBCXX_ASSERTIONS=1"]
        : ["-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_EXTENSIVE"]),
    // Windows (OptionsMSVC.cmake / OptionsJSCOnly.cmake): Win10 API level,
    // wide-char APIs, lean windows.h (no wincrypt, no min/max, no winsock1),
    // MSVC STL without exceptions, CRT deprecation noise off.
    ...(cfg.windows
      ? [
          "-DUNICODE",
          "-D_UNICODE",
          "-D_WINDOWS",
          "-DNOMINMAX",
          "-DNOCRYPT",
          "-D_WINSOCKAPI_=",
          "-D_WIN32_WINNT=0x0A00",
          "-DNTDDI_VERSION=0x0A000006",
          "-D_HAS_EXCEPTIONS=0",
          "-D_ENABLE_EXTENDED_ALIGNED_STORAGE",
          "-D_CRT_SECURE_NO_WARNINGS",
          "-D_CRT_NONSTDC_NO_DEPRECATE",
          "-D_SILENCE_CXX23_DENORM_DEPRECATION_WARNING",
        ]
      : []),
    ...(cfg.assertions ? ["-DASSERT_ENABLED=1"] : []),
  ];
  // Consumers see both <bmalloc/X.h> and the bare "X.h" siblings bmalloc's
  // own headers include (libpas headers, mimalloc.h) — cmake gets the latter
  // from physically flattening copies into one dir.
  const bmallocConsumerIncludes = [wk.bmallocHeaders, join(wk.bmallocHeaders, "bmalloc")];
  return { common, cxx, commonDefines, icuFlags, bmallocConsumerIncludes };
}

// ─── Framework headers ───

/**
 * The flattened <bmalloc/X.h> / <JavaScriptCore/X.h> directories cmake fills
 * by copying or symlinking each framework header, so `<JavaScriptCore/X.h>`
 * works from any subdirectory; here one-line `#include` forwarding stubs into
 * the source tree (and, for the generated headers cmake lists in
 * JavaScriptCore_PRIVATE_FRAMEWORK_HEADERS, into DerivedSources), so
 * <JavaScriptCore/X.h> resolves the same set of names as against the
 * prebuilt's include/JavaScriptCore. Returned as `headers` entries (paths
 * relative to the dep build dir); the compiler's depfile then names the real
 * header too.
 */
function frameworkHeaders(wk: WebKitBuild, lists: WebKitLists): Record<string, string> {
  const entries: Record<string, string> = {};
  const forward = (dir: string, headers: string[]): void => {
    for (const h of headers) {
      entries[relative(wk.B, join(dir, basename(h)))] = `#include "${h.replaceAll("\\", "/")}"\n`;
    }
  };
  forward(join(wk.bmallocHeaders, "bmalloc"), [
    ...lists.bmalloc.paths("bmalloc_PUBLIC_HEADERS"),
    ...lists.bmalloc.paths("bmalloc_PRIVATE_HEADERS"),
  ]);
  forward(join(wk.jscHeaders, "JavaScriptCore"), lists.jsc.paths("JavaScriptCore_PUBLIC_FRAMEWORK_HEADERS"));
  forward(join(wk.jscPrivateHeaders, "JavaScriptCore"), lists.jsc.paths("JavaScriptCore_PRIVATE_FRAMEWORK_HEADERS"));
  return entries;
}

/** The stub of a header that is exported no longer would still be found by its name, and may include a file that is gone. */
function staleFrameworkHeaders(wk: WebKitBuild, entries: Record<string, string>): string[] {
  return [...new Set(Object.keys(entries).map(entry => dirname(join(wk.B, entry))))]
    .flatMap(dir => (existsSync(dir) ? readdirSync(dir).map(name => join(dir, name)) : []))
    .filter(path => !(relative(wk.B, path) in entries));
}

// ─── bmalloc ───

function bmallocGroup(wk: WebKitBuild, flags: WebKitFlags, lists: LibraryLists): SourceGroup {
  const { cfg, B } = wk;
  return {
    name: "bmalloc",
    // bmalloc_SOURCES lists a few libpas .c files that cmake compiles as C++;
    // the rest of libpas is C.
    sources: [
      ...lists.paths("bmalloc_SOURCES").map(path => (path.endsWith(".c") ? { path, lang: "cxx" as const } : path)),
      ...lists.paths("bmalloc_C_SOURCES"),
    ],
    includes: [B, ...lists.paths("bmalloc_PRIVATE_INCLUDE_DIRECTORIES")],
    cflags: [
      ...flags.common,
      ...flags.commonDefines,
      "-DBUILDING_bmalloc",
      "-D_GNU_SOURCE",
      // bmalloc's own TUs never see cmakeconfig.h (BPlatform.h reads -D's).
      ...(usesMimalloc(cfg) ? ["-DUSE_MIMALLOC=1", "-DUSE_EXTERNAL_MIMALLOC=1"] : []),
      "-Wno-cast-align",
      "-Wno-missing-field-initializers",
      // libpas' 16-byte CAS on x64 (bmalloc/CMakeLists.txt, MSVC branch; the
      // unix -march levels already imply it).
      ...(cfg.windows && cfg.x64 ? ["-mcx16"] : []),
    ],
    cxxflags: flags.cxx,
  };
}

// ─── WTF ───

const isForWebCore = (source: string): boolean =>
  /^(URLHelpers|CollatorICU|UnicodeExtras)\.cpp$/.test(basename(source));
const wtfSourcesForWebCore = (wk: WebKitBuild): string[] =>
  webkitLists(wk).wtf.paths("WTF_SOURCES").filter(isForWebCore);

function wtfGroup(
  wk: WebKitBuild,
  flags: WebKitFlags,
  lists: LibraryLists,
  icuOutputs: string[],
): { group: SourceGroup; generatedHeaders: string[]; headers: Record<string, string> } {
  const { cfg, WTF, WTF_DS } = wk;
  // The static atoms (wtf/CMakeLists.txt). <wtf/text/AtomStrings.h> is read from WTF_DS, where cmake copies it to
  // WTF/Headers; the data is for text/AtomStrings.cpp alone.
  const atomStrings = join(WTF, "Scripts", "GenerateAtomStrings.ts");
  const atomStringsInput = join(WTF, "wtf", "text", "AtomStrings.yaml");
  const atomStringsHeader = join(WTF_DS, "wtf", "text", "AtomStrings.h");
  const atomStringsData = join(WTF_DS, "AtomStringsData.h");
  gen(wk, {
    outputs: [atomStringsHeader, atomStringsData],
    inputs: [atomStrings, atomStringsInput],
    cwd: WTF_DS,
    cmd: [cfg.bun, atomStrings, "--input", atomStringsInput, "--header", atomStringsHeader, "--data", atomStringsData],
    desc: "AtomStrings.h",
  });
  // macOS: WTF's signal handling (wasm fault trapping, VM traps) speaks Mach
  // exceptions through MIG-generated RPC stubs (PlatformJSCOnly.cmake's APPLE
  // branch, which also puts the two .c files in WTF_SOURCES).
  const migOutputs: string[] = [];
  const headers: Record<string, string> = {};
  const withoutMig = cfg.darwin && cfg.vendoredJsc;
  if (withoutMig) {
    for (const name of ["MachExceptionsServer.h", "mach_excServer.c"]) {
      headers[relative(wk.B, join(WTF_DS, name))] = readFileSync(join(import.meta.dirname, "mach-exc", name), "utf8");
    }
  } else if (cfg.darwin) {
    assert(cfg.osxSysroot !== undefined, "darwin target without a macOS SDK path");
    const defs = join(WTF, "wtf", "mac", "MachExceptions.defs");
    migOutputs.push(
      join(WTF_DS, "MachExceptionsServer.h"),
      join(WTF_DS, "mach_exc.h"),
      join(WTF_DS, "mach_excServer.c"),
      join(WTF_DS, "mach_excUser.c"),
    );
    gen(wk, {
      outputs: migOutputs,
      inputs: [defs],
      cwd: WTF_DS,
      cmd: [
        "xcrun",
        "mig",
        "-header",
        "mach_exc.h",
        "-user",
        "mach_excUser.c",
        "-sheader",
        "MachExceptionsServer.h",
        "-server",
        "mach_excServer.c",
        "-DMACH_EXC_SERVER_TASKIDTOKEN_STATE",
        "-isysroot",
        cfg.osxSysroot,
        defs,
      ],
      desc: "mig MachExceptions.defs",
    });
  }
  return {
    group: {
      name: "WTF",
      // Without the Objective-C++ (darwin/OSLogPrintStream.mm): only code under
      // PLATFORM(COCOA) refers to it, never the JSCOnly port. In libWTF.a it is a
      // member nothing pulls in; a native macOS link takes every object, and this
      // one is ARC, so it would need the Objective-C runtime for nothing.
      // Likewise without three files for WebCore, which call parts of ICU that src/icu does not have.
      sources: lists
        .paths("WTF_SOURCES")
        .filter(s => !(withoutMig && basename(s) === "mach_excUser.c"))
        .filter(s => !s.endsWith(".mm") && !isForWebCore(s)),
      includes: [...lists.paths("WTF_PRIVATE_INCLUDE_DIRECTORIES"), ...flags.bmallocConsumerIncludes],
      cflags: [
        ...flags.common,
        ...flags.commonDefines,
        "-DBUILDING_WTF",
        "-DSTATICALLY_LINKED_WITH_bmalloc",
        ...flags.icuFlags,
      ],
      cxxflags: flags.cxx,
      orderOnly: [...migOutputs, ...icuOutputs, atomStringsHeader, atomStringsData],
    },
    generatedHeaders: [...migOutputs.filter(f => f.endsWith(".h")), atomStringsHeader],
    headers,
  };
}

// ─── JavaScriptCore: codegen ───

/**
 * Every DerivedSources generator except the LLInt chain (which needs the
 * compiled extractors). `headers` and `sources` are what any JSC TU may
 * include — generated .cpp files are #included from unified bundles too —
 * so both gate the JSC compiles.
 */
function jscCodegenSteps(wk: WebKitBuild, lists: LibraryLists): { headers: string[]; sources: string[] } {
  const { cfg, JSC, WTF, DS, python } = wk;
  const headers: string[] = [];
  const sources: string[] = [];

  // LUT tables (create_hash_table, perl).
  const hashLut = join(JSC, "create_hash_table");
  for (const src of lists.paths("JavaScriptCore_OBJECT_LUT_SOURCES")) {
    const out = join(DS, `${basename(src).replace(/\.[^.]+$/, "")}.lut.h`);
    genStdout(wk, out, [perl, hashLut, src], [hashLut, src], `lut ${basename(out)}`);
    headers.push(out);
  }
  {
    const out = join(DS, "Lexer.lut.h");
    const table = join(JSC, "parser", "Keywords.table");
    genStdout(wk, out, [perl, hashLut, table], [hashLut, table], "lut Lexer.lut.h");
    headers.push(out);
  }

  // Bytecodes.
  gen(wk, {
    outputs: [
      "Bytecodes.h",
      "InitBytecodes.asm",
      "BytecodeStructs.h",
      "BytecodeIndices.h",
      "BytecodeDumperGenerated.cpp",
    ].map(f => join(DS, f)),
    cmd: [
      cfg.bun,
      join(JSC, "generator", "main.ts"),
      "--bytecodes_h",
      join(DS, "Bytecodes.h"),
      "--init_bytecodes_asm",
      join(DS, "InitBytecodes.asm"),
      "--bytecode_structs_h",
      join(DS, "BytecodeStructs.h"),
      "--bytecode_indices_h",
      join(DS, "BytecodeIndices.h"),
      join(JSC, "bytecode", "BytecodeList.rb"),
      "--wasm_json",
      join(JSC, "wasm", "wasm.json"),
      "--bytecode_dumper",
      join(DS, "BytecodeDumperGenerated.cpp"),
    ],
    inputs: [
      join(JSC, "bytecode", "BytecodeList.rb"),
      join(JSC, "wasm", "wasm.json"),
      join(JSC, "generator", "main.ts"),
    ],
    desc: "Bytecodes",
  });
  headers.push(join(DS, "Bytecodes.h"), join(DS, "BytecodeStructs.h"), join(DS, "BytecodeIndices.h"));
  sources.push(join(DS, "BytecodeDumperGenerated.cpp"));

  // Air opcodes (writes into cwd).
  gen(wk, {
    outputs: [join(DS, "AirOpcode.h"), join(DS, "AirOpcodeGenerated.h")],
    implicitOutputs: [join(DS, "AirOpcodeUtils.h")],
    cmd: [cfg.bun, join(JSC, "b3", "air", "opcode_generator.ts"), join(JSC, "b3", "air", "AirOpcode.opcodes")],
    inputs: [join(JSC, "b3", "air", "opcode_generator.ts"), join(JSC, "b3", "air", "AirOpcode.opcodes")],
    desc: "AirOpcode",
  });
  headers.push(join(DS, "AirOpcode.h"), join(DS, "AirOpcodeGenerated.h"), join(DS, "AirOpcodeUtils.h"));

  // Keyword lookup, lexer/yarr unicode tables, regex tables.
  genStdout(
    wk,
    join(DS, "KeywordLookup.h"),
    [python, join(JSC, "KeywordLookupGenerator.py"), join(JSC, "parser", "Keywords.table")],
    [join(JSC, "KeywordLookupGenerator.py"), join(JSC, "parser", "Keywords.table")],
    "KeywordLookup.h",
  );
  headers.push(join(DS, "KeywordLookup.h"));
  {
    const script = join(JSC, "parser", "generateLexerUnicodePropertyTables.py");
    const out = join(DS, "LexerUnicodePropertyTables.h");
    gen(wk, {
      outputs: [out],
      cmd: [python, script, join(JSC, "ucd", "UnicodeData.txt"), out],
      inputs: [script, join(JSC, "ucd", "UnicodeData.txt")],
      desc: "LexerUnicodePropertyTables.h",
    });
    headers.push(out);
  }
  {
    const script = join(JSC, "yarr", "create_regex_tables");
    const out = join(DS, "yarr", "RegExpJitTables.h");
    gen(wk, { outputs: [out], cmd: [python, script, out], inputs: [script], desc: "RegExpJitTables.h" });
    headers.push(out);
  }
  {
    const script = join(JSC, "yarr", "generateYarrUnicodePropertyTables.py");
    const out = join(DS, "yarr", "UnicodePatternTables.h");
    const ucd = join(JSC, "ucd");
    gen(wk, {
      outputs: [out],
      cmd: [python, script, ucd, out],
      inputs: [script, join(JSC, "yarr", "hasher.py"), ...filesIn(ucd)],
      desc: "UnicodePatternTables.h",
    });
    headers.push(out);
  }
  {
    const script = join(JSC, "yarr", "generateYarrCanonicalizeUnicode");
    const out = join(DS, "yarr", "YarrCanonicalizeUnicode.cpp");
    gen(wk, {
      outputs: [out],
      cmd: [python, script, join(JSC, "ucd", "CaseFolding.txt"), out],
      inputs: [script, join(JSC, "ucd", "CaseFolding.txt")],
      desc: "YarrCanonicalizeUnicode.cpp",
    });
    sources.push(out);
  }

  // Wasm generators.
  for (const [scriptName, outName] of [
    ["generateWasmOpsHeader.py", "WasmOps.h"],
    ["generateWasmOMGIRGeneratorInlinesHeader.py", "WasmOMGIRGeneratorInlines.h"],
  ] as const) {
    const script = join(JSC, "wasm", scriptName);
    const out = join(DS, outName);
    gen(wk, {
      outputs: [out],
      cmd: [python, script, join(JSC, "wasm", "wasm.json"), out],
      inputs: [script, join(JSC, "wasm", "generateWasm.py"), join(JSC, "wasm", "wasm.json")],
      desc: outName,
    });
    headers.push(out);
  }

  // JS builtins.
  {
    const scriptsDir = join(JSC, "Scripts");
    const builtins = lists.paths("JavaScriptCore_BUILTINS_SOURCES");
    gen(wk, {
      outputs: [join(DS, "JSCBuiltins.cpp"), join(DS, "JSCBuiltins.h")],
      cmd: [
        python,
        join(scriptsDir, "generate-js-builtins.py"),
        "--framework",
        "JavaScriptCore",
        "--output-directory",
        DS,
        "--combined",
        ...builtins,
      ],
      inputs: [...builtins, ...filesIn(scriptsDir, ".py"), ...filesIn(join(scriptsDir, "wkbuiltins"), ".py")],
      desc: "JSCBuiltins",
    });
    headers.push(join(DS, "JSCBuiltins.h"));
    // JSCBuiltins.cpp is compiled via JavaScriptCore_SOURCES (cmake appends it there).
    sources.push(join(DS, "JSCBuiltins.cpp"));
  }

  // Inspector protocol.
  {
    const scriptsDir = join(JSC, "Scripts");
    const combined = join(DS, "CombinedDomains.json");
    const domains = lists.paths("JavaScriptCore_INSPECTOR_DOMAINS");
    gen(wk, {
      outputs: [combined],
      cmd: [
        python,
        join(scriptsDir, "generate-combined-inspector-json.py"),
        ...domains,
        inspectorFeatureDefines(cfg),
        combined,
      ],
      inputs: [join(scriptsDir, "generate-combined-inspector-json.py"), ...domains],
      desc: "CombinedDomains.json",
    });
    const inspectorScripts = join(JSC, "inspector", "scripts");
    const outDir = join(DS, "inspector");
    const outputs = [
      "InspectorAlternateBackendDispatchers.h",
      "InspectorBackendDispatchers.cpp",
      "InspectorBackendDispatchers.h",
      "InspectorFrontendDispatchers.cpp",
      "InspectorFrontendDispatchers.h",
      "InspectorProtocolObjects.cpp",
      "InspectorProtocolObjects.h",
      "InspectorBackendCommands.js",
    ].map(f => join(outDir, f));
    gen(wk, {
      outputs,
      cmd: [
        python,
        join(inspectorScripts, "generate-inspector-protocol-bindings.py"),
        "--outputDir",
        outDir,
        "--framework",
        "JavaScriptCore",
        combined,
      ],
      inputs: [
        combined,
        ...filesIn(inspectorScripts, ".py"),
        ...filesIn(join(inspectorScripts, "codegen"), ".py", ".pl"),
      ],
      desc: "InspectorProtocolBindings",
    });
    headers.push(...outputs.filter(f => f.endsWith(".h")));
    sources.push(...outputs.filter(f => f.endsWith(".cpp")));
  }

  // JSCWebPreferenceOptions.h (from WTF's unified preferences yaml).
  {
    const script = join(JSC, "Scripts", "generate-web-preference-options.ts");
    const yaml = join(WTF, "Scripts", "Preferences", "UnifiedWebPreferences.yaml");
    const out = join(DS, "JSCWebPreferenceOptions.h");
    gen(wk, {
      outputs: [out],
      cmd: [cfg.bun, script, "--outputDir", DS, yaml],
      inputs: [script, yaml],
      desc: "JSCWebPreferenceOptions.h",
    });
    headers.push(out);
  }

  return { headers, sources };
}

// ─── JavaScriptCore: AoT ───
//
// aot/AOT.cmake is data first: what JSC's cmake build and this one both need
// to know about aot/ is written there as plain lists, outside any function.

/** `JavaScriptCore_AOT_GENERATED_DIR` of aot/AOT.cmake. */
function aotGeneratedDirectory(wk: WebKitBuild): string {
  return join(wk.DS, "aot");
}

function aotGeneratedFiles(lists: LibraryLists, generator: "SCHEMA" | "BUILTIN_TABLE"): string[] {
  return [
    ...lists.paths(`JavaScriptCore_AOT_${generator}_GENERATED_HEADERS`),
    ...lists.paths(`JavaScriptCore_AOT_${generator}_GENERATED_SOURCES`),
    ...lists.paths(`JavaScriptCore_AOT_${generator}_GENERATED_TEST_SOURCES`),
  ];
}

/** AOT_GENERATE_RUNTIME_FACTS of aot/AOT.cmake. */
function aotRuntimeFactsStep(wk: WebKitBuild, lists: LibraryLists): string[] {
  const script = join(wk.JSC, "aot", "image", "generator", "runtime-facts.ts");
  const outputs = lists.paths("JavaScriptCore_AOT_RUNTIME_FACTS_GENERATED_HEADERS");
  gen(wk, {
    outputs,
    cmd: [wk.cfg.bun, script, "--javascriptcore", wk.JSC, "--out", aotGeneratedDirectory(wk)],
    inputs: [script, join(wk.JSC, "aot", "image", "AOTRuntimeFactsLeftOut.txt"), ...handwrittenAotFiles(wk.JSC)],
    desc: "AOTRuntimeFactsOfLayouts.def",
  });
  return outputs;
}

/** AOT_CHECK_READS_THAT_ASSUME of aot/AOT.cmake. What it writes says only that the sources have passed. */
function aotReadsThatAssumeStep(wk: WebKitBuild): string[] {
  const script = join(wk.JSC, "aot", "codegen", "generator", "reads-that-assume.ts");
  const outputs = [join(aotGeneratedDirectory(wk), "AOTReadsThatAssumeChecked.h")];
  gen(wk, {
    outputs,
    cmd: [wk.cfg.bun, script, "--javascriptcore", wk.JSC, "--out", aotGeneratedDirectory(wk)],
    inputs: [script, join(wk.JSC, "aot", "codegen", "AOTReadsThatAssume.txt"), ...handwrittenAotFiles(wk.JSC)],
    desc: "AOTReadsThatAssumeChecked.h",
  });
  return outputs;
}

/** AOT_CHECK_LATE_STORES of aot/AOT.cmake, with Bun's own files of the compiler beside the engine's. */
function aotLateStoresStep(wk: WebKitBuild): string[] {
  const script = join(wk.JSC, "aot", "runtime", "generator", "late-stores.ts");
  const bindings = join(wk.cfg.cwd, "src", "jsc", "bindings");
  const outputs = [join(aotGeneratedDirectory(wk), "AOTLateStoresChecked.h")];
  gen(wk, {
    outputs,
    cmd: [wk.cfg.bun, script, "--javascriptcore", wk.JSC, "--bindings", bindings, "--out", aotGeneratedDirectory(wk)],
    inputs: [
      script,
      join(wk.JSC, "aot", "runtime", "AOTLateStores.txt"),
      ...handwrittenAotFiles(wk.JSC),
      ...readdirSync(bindings)
        .filter(name => /^Bun(?:AOT|Compiled)\w*\.(?:cpp|h)$/.test(name))
        .sort()
        .map(name => join(bindings, name)),
    ],
    desc: "AOTLateStoresChecked.h",
  });
  return outputs;
}

/** AOT_CHECK_FORCED_JUMPS of aot/AOT.cmake. What it writes says only that the sources have passed. */
function aotForcedJumpsStep(wk: WebKitBuild): string[] {
  const script = join(wk.JSC, "aot", "runtime", "generator", "forced-jumps.py");
  const fixtures = join(wk.JSC, "aot", "runtime", "generator", "forced-jumps-fixtures");
  const outputs = [join(aotGeneratedDirectory(wk), "AOTForcedJumpsChecked.h")];
  gen(wk, {
    outputs,
    cmd: [wk.python, script, "--javascriptcore", wk.JSC, "--out", aotGeneratedDirectory(wk)],
    inputs: [
      script,
      join(wk.JSC, "aot", "runtime", "AOTForcedJumps.txt"),
      ...readdirSync(fixtures)
        .sort()
        .map(name => join(fixtures, name)),
      ...handwrittenAotFiles(wk.JSC),
    ],
    desc: "AOTForcedJumpsChecked.h",
  });
  return outputs;
}

/** AOT_CHECK_SOURCE_LISTS and AOT_CHECK_EXPORTED_HEADERS of aot/AOT.cmake. */
function checkAotSourceLists(wk: WebKitBuild): void {
  const problems = findAotSourceListProblems(wk.JSC);
  if (problems.length > 0) {
    throw new BuildError(problems.sort().join("\n"), {
      hint: `bun scripts/build/aot-source-lists.ts${wk.cfg.vendoredJsc ? " --webkit=vendor/jsc" : ""} writes the lists of aot/ for the tree as it is`,
    });
  }
}

/** The folder of generated files stands in front of aot/'s own on the include path: a file left there under the name of a file of the checkout would be found first. */
function generatedFilesThatHideSources(wk: WebKitBuild): string[] {
  const directory = aotGeneratedDirectory(wk);
  if (!existsSync(directory)) return [];
  const handwritten = new Set(handwrittenAotFiles(wk.JSC).map(file => basename(file)));
  return readdirSync(directory)
    .filter(name => handwritten.has(name))
    .map(name => join(directory, name));
}

// ─── JavaScriptCore: compile flags ───

interface JSCCompileFlags {
  includes: string[];
  /** C-and-C++ flags for JSC TUs, without the BUILDING_ define — the extractors and testFFI name their own target. */
  targetFlags: string[];
  cxx: string[];
}

function jscCompileFlags(wk: WebKitBuild, flags: WebKitFlags, lists: LibraryLists): JSCCompileFlags {
  const { cfg, WTF, WTF_DS } = wk;
  // clang-cl only maps a subset of GNU -f options; the rest go through /clang:.
  const clangOpt = (f: string) => (cfg.windows ? `/clang:${f}` : f);
  return {
    includes: [
      ...lists.paths("JavaScriptCore_INCLUDE_DIRECTORIES"),
      ...lists.paths("JavaScriptCore_PRIVATE_INCLUDE_DIRECTORIES"),
      WTF, // <wtf/X.h> straight from the source tree (cmake copies to WTF/Headers)
      WTF_DS, // <wtf/text/AtomStrings.h>
      ...flags.bmallocConsumerIncludes,
    ],
    // What JSC's CMakeLists adds for every TU of the JavaScriptCore target,
    // C and C++ alike: no FP contraction (a*b+c must round twice, as the JIT
    // and every other platform do, never fuse into an FMA), no SLP vectorizer
    // (clang workaround WebKit carries), the static-link export-macro
    // switches. Spelled through /clang: for clang-cl, which otherwise ignores
    // both with a warning (cmake's flag probe dropped them there, so the
    // Windows prebuilt never had them; on arm64 that meant FMA contraction).
    targetFlags: [
      ...flags.common,
      clangOpt("-ffp-contract=off"),
      clangOpt("-fno-slp-vectorize"),
      ...flags.commonDefines,
      "-DSTATICALLY_LINKED_WITH_WTF",
      "-DSTATICALLY_LINKED_WITH_bmalloc",
      ...flags.icuFlags,
    ],
    cxx: flags.cxx,
  };
}

/** ld flags for WebKit's own executables that reference bun-provided hooks. */
function standaloneExeLinkFlags(cfg: Config): string[] {
  // Hooks bun's runtime provides to WTF/JSC. WebKit's own executables leave them undefined: ld64 needs
  // that spelled out per symbol (WebKitCompilerFlags.cmake, USE_BUN_EVENT_LOOP).
  const bunHooks = [
    "WTFTimer__create",
    "WTFTimer__update",
    "WTFTimer__deinit",
    "WTFTimer__isActive",
    "WTFTimer__secondsUntilTimer",
    "WTFTimer__cancel",
    "Bun__thisThreadHasVM",
    "Bun__reportUnhandledError",
  ];
  // Windows: /lld-allow-duplicate-weak for the hooks' COFF weak externals, same
  // as bun's own link (flags.ts has the explanation); with no definition at
  // all they resolve to the absolute-0 default, the hook-absent value a
  // standalone test binary wants.
  return cfg.darwin ? bunHooks.map(sym => `-Wl,-U,_${sym}`) : cfg.windows ? ["/lld-allow-duplicate-weak"] : [];
}

// ─── JavaScriptCore: LLInt ───

/**
 * settings extractor exe → LLIntDesiredOffsets.h → offsets extractor exe →
 * LLIntAssembly.h, each step parsed by offlineasm: three generator
 * steps, two single-file source groups and two target executables. Returns
 * the groups and LLIntAssembly.h, the implicit input of LowLevelInterpreter.cpp.
 */
function llintSteps(
  wk: WebKitBuild,
  jsc: JSCCompileFlags,
  lists: LibraryLists,
  codegenReady: string[],
): { groups: SourceGroup[]; assembly: string } {
  const { cfg, JSC, DS, binDir } = wk;
  const offlineasm = join(JSC, "offlineasm");
  const llintAsmFiles = lists.paths("LLINT_ASM");
  // All of them: each generator writes a hash of the directory's scripts (self_hash.ts).
  const offlineAsmScripts = filesIn(offlineasm, ".ts");
  const lowLevelInterpreterAsm = join(JSC, "llint", "LowLevelInterpreter.asm");
  const backend = cfg.x64 ? "X86_64" : "ARM64";
  // asm.ts only (OFFLINE_ASM_FORMAT_ARGS); the two extractor generators take
  // just the backend. --binary-format=ELF makes asm.ts emit .type/.size for
  // each opcode label; those pair with the plain (non-.L) debug labels
  // LowLevelInterpreter.cpp only defines under OS(LINUX), so it is Linux/
  // Android only — as in JSC's CMakeLists (CMAKE_SYSTEM_NAME MATCHES Linux).
  const offlineAsmFormatArgs = cfg.linux ? ["--binary-format=ELF"] : cfg.windows ? ["--platform=Windows"] : [];
  const buildVariants = "normal";
  const extractorGroup = (name: string, src: string, header: string): SourceGroup => ({
    name: `${name}-obj`,
    sources: [{ path: src, implicitInputs: [header] }],
    includes: jsc.includes,
    cflags: [...jsc.targetFlags, `-DBUILDING_${name}`],
    cxxflags: jsc.cxx,
    orderOnly: codegenReady,
    link: false,
  });

  const llintDesiredSettings = join(DS, "LLIntDesiredSettings.h");
  gen(wk, {
    outputs: [llintDesiredSettings],
    cmd: [
      cfg.bun,
      join(offlineasm, "generate_settings_extractor.ts"),
      `-I${DS}/`,
      lowLevelInterpreterAsm,
      llintDesiredSettings,
      backend,
    ],
    inputs: [...llintAsmFiles, ...offlineAsmScripts, join(DS, "InitBytecodes.asm")],
    desc: "LLIntDesiredSettings.h",
  });
  // LLIntSettingsExtractor: target executable, parsed (not run) by offlineasm.
  const settingsExe = join(binDir, `LLIntSettingsExtractor${cfg.exeSuffix}`);
  wk.steps.push({
    kind: "exe",
    output: join(binDir, "LLIntSettingsExtractor"),
    objectsFrom: ["LLIntSettingsExtractor-obj"],
  });

  const llintDesiredOffsets = join(DS, "LLIntDesiredOffsets.h");
  gen(wk, {
    outputs: [llintDesiredOffsets],
    cmd: [
      cfg.bun,
      join(offlineasm, "generate_offset_extractor.ts"),
      `-I${DS}/`,
      lowLevelInterpreterAsm,
      settingsExe,
      llintDesiredOffsets,
      backend,
      buildVariants,
    ],
    inputs: [
      settingsExe,
      ...llintAsmFiles,
      ...offlineAsmScripts,
      join(DS, "InitBytecodes.asm"),
      join(DS, "AirOpcode.h"),
      join(DS, "WasmOps.h"),
    ],
    desc: "LLIntDesiredOffsets.h",
  });
  const offsetsExe = join(binDir, `LLIntOffsetsExtractor${cfg.exeSuffix}`);
  wk.steps.push({
    kind: "exe",
    output: join(binDir, "LLIntOffsetsExtractor"),
    objectsFrom: ["LLIntOffsetsExtractor-obj"],
  });

  const llintAssembly = join(DS, "LLIntAssembly.h");
  gen(wk, {
    outputs: [llintAssembly],
    cmd: [
      cfg.bun,
      join(offlineasm, "asm.ts"),
      `-I${DS}/`,
      lowLevelInterpreterAsm,
      offsetsExe,
      llintAssembly,
      buildVariants,
      ...offlineAsmFormatArgs,
    ],
    inputs: [offsetsExe, ...llintAsmFiles, ...offlineAsmScripts, join(DS, "InitBytecodes.asm")],
    env: { CMAKE_CXX_COMPILER_ID: "Clang", GCC_OFFLINEASM_SOURCE_MAP: "OFF" },
    desc: "LLIntAssembly.h",
  });
  return {
    groups: [
      extractorGroup("LLIntSettingsExtractor", join(JSC, "llint", "LLIntSettingsExtractor.cpp"), llintDesiredSettings),
      extractorGroup("LLIntOffsetsExtractor", join(JSC, "llint", "LLIntOffsetsExtractor.cpp"), llintDesiredOffsets),
    ],
    assembly: llintAssembly,
  };
}

// ─── JavaScriptCore: sources ───

const unifiedSourceBundler = (wk: WebKitBuild): string => join(wk.WTF, "Scripts", "generate-unified-source-bundles.py");

/** What WebKit's unified-source bundler makes of lists of sources (WEBKIT_COMPUTE_SOURCES). */
interface BundlerRun {
  /** The files in DerivedSources (absolute), and the others as the lists spell them. */
  printed: string[];
  /** The text of each bundle, by its path from the dep's build directory. */
  bundles: Record<string, string>;
}

/** It writes the bundles, so it gets a directory of its own for DerivedSources. */
function runBundler(wk: WebKitBuild, args: string[]): BundlerRun {
  const { DS, python } = wk;
  const bundler = unifiedSourceBundler(wk);
  const scratch = mkdtempSync(join(tmpdir(), "bun-unified-sources-"));
  try {
    const bundled = spawnSync(python, [bundler, "--derived-sources-path", scratch, ...args], {
      encoding: "utf8",
      maxBuffer: 1 << 26,
    });
    if (bundled.error) {
      throw new BuildError(`Could not run ${python} for WebKit's unified source bundling`, { cause: bundled.error });
    }
    if (bundled.status !== 0) {
      throw new BuildError(`generate-unified-source-bundles.py failed:\n${bundled.stderr}`, { file: bundler });
    }
    const written = join(scratch, "unified-sources");
    const bundle = (name: string) => [
      relative(wk.B, join(DS, "unified-sources", name)),
      readFileSync(join(written, name), "utf8"),
    ];
    return {
      printed: bundled.stdout.split(";").map(s => (isAbsolute(s) ? join(DS, relative(scratch, s)) : s)),
      bundles: Object.fromEntries(readdirSync(written).map(bundle)),
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** By a hash of all that a run follows from. */
type BundlerRuns = Record<string, BundlerRun>;
const bundlerRunsFile = "unified-sources.json";

function lastBundlerRuns(wk: WebKitBuild): BundlerRuns {
  try {
    return JSON.parse(readFileSync(join(wk.B, bundlerRunsFile), "utf8")) as BundlerRuns;
  } catch {
    return {};
  }
}

/**
 * CI takes 16, as CMake does. Other builds are for work on the engine, where one source is touched far more
 * often than all are compiled. All of aot/ at 16 jobs, each source alone | 8 | 16 in a bundle: 190 | 124 | 107 s of wall,
 * 2,740 | 1,530 | 1,350 s of CPU. One touched source: 2.5 | 8.4 | 13.1 s.
 */
const aotBundleSize = 8;

/** The lists of aot/ that are compiled for size, and the attribute that every function of their bundles takes. */
const aotListsCompiledForSize = [
  { framework: "JavaScriptCoreAOTCompiledForSize", attribute: "optsize" },
  { framework: "JavaScriptCoreAOTCompiledForMinimumSize", attribute: "minsize" },
] as const;

interface JSCSources {
  sources: string[];
  /** Those of `sources` that are compiled for size, each with the attribute that its functions take. */
  compiledForSize: Map<string, string>;
  /** A bundle of aot/ and the sources that it includes. */
  bundledAotSources: Map<string, string[]>;
  /** The bundles, and the record of the runs that made them, as `DirectBuild.headers`. */
  files: Record<string, string>;
}

/**
 * JSC's translation units: the bundles of the Sources.txt lists, plus
 * JavaScriptCore_SOURCES. aot/ has three lists of its own (AOT_COMPUTE_SOURCES in
 * aot/AOT.cmake), because a bundle is compiled with one set of flags.
 * `--unified-sources=off` compiles each source of aot/ by itself.
 */
function jscSourceList(wk: WebKitBuild, lists: LibraryLists): JSCSources {
  const last = lastBundlerRuns(wk);
  const runs: BundlerRuns = {};
  const bundles: Record<string, string> = {};
  const unifiedSources = (framework: string, options: string[]): string[] => {
    const listFiles = lists.paths(`${framework}_UNIFIED_SOURCE_LIST_FILES`);
    const read = [unifiedSourceBundler(wk), ...listFiles].map(file => readFileSync(file, "utf8"));
    const args = ["--source-tree-path", wk.JSC, "--ignore-header-groups", ...options, ...listFiles];
    const key = hash("sha1", JSON.stringify([wk.DS, args, read]));
    const run = last[key] ?? runBundler(wk, args);
    // That one also looks at which sources exist.
    if (!options.includes("--print-all-sources")) runs[key] = run;
    Object.assign(bundles, run.bundles);
    // The @no-unify members are relative to the source tree, or bare names of generated sources. Sources.txt carries a
    // few headers too.
    return run.printed
      .filter(s => /\.(cpp|c)$/.test(s))
      .map(s => resolve(!/[\\/]/.test(s) && !existsSync(join(wk.JSC, s)) ? wk.DS : wk.JSC, s));
  };
  const aotOptions = wk.cfg.unifiedSources
    ? ["--max-bundle-size", `${wk.cfg.ci ? 16 : aotBundleSize}`]
    : ["--print-all-sources"];
  const aot = unifiedSources("JavaScriptCoreAOT", aotOptions);
  const compiledForSize = new Map<string, string>();
  for (const { framework, attribute } of aotListsCompiledForSize) {
    const options = ["--bundle-filename-prefix", ...lists.values(`${framework}_UNIFIED_SOURCE_BUNDLE_PREFIX`)];
    for (const path of unifiedSources(framework, [...aotOptions, ...options])) {
      compiledForSize.set(path, attribute);
    }
  }
  const aotCompiledForSize = [...compiledForSize.keys()];
  for (const path of lists.paths("JavaScriptCore_AOT_GENERATED_SOURCES_COMPILED_FOR_SIZE")) {
    compiledForSize.set(path, "optsize");
  }
  const jsc = unifiedSources("JavaScriptCore", []);
  return {
    files: { ...bundles, [bundlerRunsFile]: JSON.stringify(runs) + "\n" },
    sources: [...jsc, ...aot, ...aotCompiledForSize, ...lists.paths("JavaScriptCore_SOURCES")],
    compiledForSize,
    bundledAotSources: new Map(
      [...aot, ...aotCompiledForSize].flatMap(path => {
        const text = bundles[relative(wk.B, path)];
        if (text === undefined) return [];
        return [[path, [...text.matchAll(/^#include "(.*)"$/gm)].map(match => join(wk.JSC, match[1]!))]];
      }),
    ),
  };
}

interface AotPrefix {
  /** Precompiled by itself, so that what it includes first stands in front of the standard library's headers. */
  header: string;
  directories: string[];
}

const aotPrefixes: AotPrefix[] = [
  {
    header: "aot/support/AOTPrefix.h",
    directories: [
      "builtins",
      "codegen",
      "driver",
      "facts",
      "image",
      "ir",
      "machine",
      "object",
      "plan",
      "runtime",
      "stubs",
      "support",
      "walk",
    ],
  },
];

function jscGroup(
  wk: WebKitBuild,
  jsc: JSCCompileFlags,
  { sources, compiledForSize, bundledAotSources }: JSCSources,
  codegenReady: string[],
  llintAssembly: string,
): SourceGroup {
  const { cfg, JSC } = wk;
  const forSize = cfg.release ? compiledForSize : new Map<string, string>();
  const generated = aotGeneratedDirectory(wk) + sep;
  // A bundle takes the header of its first source: whatever the others need beyond it they include themselves.
  const aotPrefixOf = (source: string): AotPrefix | undefined => {
    const path = bundledAotSources.get(source)?.[0] ?? source;
    const file = path.startsWith(generated)
      ? `ir/${basename(path)}`
      : relative(join(JSC, "aot"), path).replaceAll(sep, "/");
    const prefix = aotPrefixes.find(({ directories }) =>
      directories.some(directory => file.startsWith(`${directory}/`)),
    );
    assert(prefix !== undefined || file.startsWith("../") || isAbsolute(file), `aot/${file} has no prefix`, {
      hint: "It would be compiled without -Werror=switch and -Werror=dangling: name its folder in aotPrefixes (scripts/build/deps/webkit.ts)",
    });
    return prefix;
  };
  // Windows ARM64: the alignment directives in these files' inline asm break
  // LLVM's SEH unwind-info emission (llvm.org/pr47432), so JSC's CMakeLists
  // builds them without unwind tables. (ThunkGenerators.cpp is listed there
  // too but is always inside a unified bundle, where the property never
  // applied.)
  const noUnwindTables = (src: string): string[] =>
    cfg.windows && cfg.arm64 && ["MacroAssemblerARM64.cpp", "LowLevelInterpreter.cpp"].includes(basename(src))
      ? ["/clang:-fno-unwind-tables"]
      : [];
  return {
    name: "JavaScriptCore",
    sources: [
      // Last, so that a function several sources instantiate is linked from one that is compiled for speed.
      ...[...sources.filter(path => !forSize.has(path)), ...sources.filter(path => forSize.has(path))].map(path => {
        const attribute = forSize.get(path);
        const extra = [
          ...noUnwindTables(path),
          ...(attribute !== undefined ? [`-mllvm=-force-attribute=${attribute}`] : []),
        ];
        const prefix = aotPrefixOf(path);
        const bundled = bundledAotSources.get(path);
        if (prefix !== undefined) {
          // Unrolling loops whose trip count is not known adds 2% to this code and no speed. Under ThinLTO loops are
          // unrolled in the link, so this counts where the objects are machine code.
          if (cfg.release && attribute === undefined) extra.push("-mllvm=-unroll-runtime=false");
          // CMake builds what ships, and does not define it: `--aot-testing=MisstateFact` is known to local builds alone.
          if (
            !(cfg.ci && cfg.vendoredJsc) &&
            (bundled ?? [path]).some(source => basename(source) === "AOTFactFaults.cpp")
          )
            extra.push("-DENABLE_AOT_FAULT_INJECTION=1");
          // A switch of aot/ that has no default names every enumerator, and nothing points into a temporary beyond its statement.
          // The tables that are computed at compile time need more steps than clang allows by default where the standard library
          // checks each subscript (aot/AOT.cmake has the same flags).
          return {
            path,
            cflags: [
              ...extra,
              "-Werror=switch",
              "-Werror=dangling",
              cfg.windows ? "/clang:-fconstexpr-steps=4000000" : "-fconstexpr-steps=4000000",
            ],
            pch: join(JSC, prefix.header),
            ...(bundled !== undefined && { bundled }),
          };
        }
        return extra.length > 0 ? { path, cflags: extra } : path;
      }),
      // LowLevelInterpreter.cpp: the inline-asm interpreter (includes
      // LLIntAssembly.h). Its own settings, like cmake's LowLevelInterpreterLib:
      // no PCH, and an implicit dep on the generated assembly. Debug: -O1
      // (after the global -O0) keeps the IPInt instruction handlers within
      // their aligned slots, as JSC's CMakeLists does for this file under
      // COMPILER_IS_GCC_OR_CLANG (so not for clang-cl).
      {
        path: join(JSC, "llint", "LowLevelInterpreter.cpp"),
        cflags: [...(cfg.debug && !cfg.windows ? ["-O1"] : []), ...noUnwindTables("LowLevelInterpreter.cpp")],
        implicitInputs: [llintAssembly],
        noPch: true,
      },
    ],
    includes: jsc.includes,
    // The coverage flags: JSC's CMakeLists, ENABLE_FUZZILLI.
    cflags: [...jsc.targetFlags, "-DBUILDING_JavaScriptCore", ...fuzzilliCoverageFlags(cfg)],
    cxxflags: jsc.cxx,
    pch: join(JSC, "JavaScriptCorePrefix.h"),
    chainedPch: aotPrefixes.map(({ header }) => ({ header: join(JSC, header) })),
    orderOnly: codegenReady,
  };
}

// ─── Standalone programs ───

export interface JSCProgram {
  /** The executable's name, and its target. */
  name: string;
  sources: string[];
  /** The text of those of `sources` that configure makes up. */
  files: Record<string, string>;
  cxxflags: string[];
  /** What one source is compiled with on top of `cxxflags`. */
  flagsOf?: (source: string) => string[];
  ldflags: string[];
  libs?: string[];
  /** Crates of bun that it links. */
  rustCrates?: string[];
  /**
   * Headers to precompile for the program's sources, with its flags, each on top of the one before. A source takes
   * the last one whose `files` matches its path, or that has none.
   */
  pch?: Array<{ header: string; files?: RegExp }>;
}

type MadeUpSource = [path: string, text: string];

function sourcesOf(sources: Array<string | MadeUpSource>): Pick<JSCProgram, "sources" | "files"> {
  return {
    sources: sources.map(source => (typeof source === "string" ? source : source[0])),
    files: Object.fromEntries(sources.filter(source => typeof source !== "string")),
  };
}

/**
 * `source` (relative to JavaScriptCore) as a TU of `program` alone: a
 * forwarding stub, like a framework header's. For a source of several programs:
 * an object's path follows from its source's (compile.ts objectPath), and cmake
 * too compiles such a source once per target, with that target's flags.
 */
function forwardingSource(wk: WebKitBuild, program: string, source: string): MadeUpSource {
  return [
    join(wk.B, "programs", program, basename(source)),
    `#include "${join(wk.JSC, source).replaceAll("\\", "/")}"\n`,
  ];
}

/**
 * `operator new` reports out of memory through a function bun's runtime defines
 * (src/global_allocator). These programs link the same allocator without that runtime.
 * Where WebKit sorts what it allocates into domains, it refers to the parts of bun that
 * do so as well (bmalloc/MimallocDomains.cpp): of bun's C++ there is none here.
 */
function outOfMemoryHook(cfg: Config, program: string): MadeUpSource {
  const sortsBindings = cfg.hardenedMalloc
    ? `extern "C" const unsigned char Bun__bindingsSortIntoDomains;\nconst unsigned char Bun__bindingsSortIntoDomains = 1;\n`
    : "";
  return [
    join(depBuildDir(cfg, "WebKit"), "programs", program, "OutOfMemory.cpp"),
    `#include <cstdlib>\nextern "C" [[noreturn]] void Bun__outOfMemory();\nvoid Bun__outOfMemory() { std::abort(); }\n${sortsBindings}`,
  ];
}

/**
 * The data of the ICU of a prebuilt WebKit is a zstd frame an item (icu/compress-data.ts), and that ICU calls a weak hook
 * on each item that it loads (icu/udata-decompress-hook.patch). Without one ICU knows no locale, and the compiler, which
 * asks Intl at build time how a locale writes a number or a date, is told nothing. Bun defines the hook
 * (src/jsc/bindings/bun_icu_decompress.cpp). Returns `program` with such a hook on Bun's decoder: the hooks in WebKit's
 * sources need the C library.
 */
function readingPrebuiltIcuData(cfg: Config, program: JSCProgram): JSCProgram {
  const source = join(depBuildDir(cfg, "WebKit"), "programs", program.name, "ICUData.cpp");
  const text = `#include <cstdint>
#include <cstdlib>
#include <mutex>
#include <unordered_map>
#include "${join(cfg.cwd, "src", "icu_data", "icu_data.h").replaceAll("\\", "/")}"

extern "C" const void* bun_icu_maybe_decompress(const void* item, int32_t* length)
{
    if (!item || !Bun::isCompressedICUItem(item))
        return item;

    static std::mutex lock;
    [[clang::no_destroy]] static std::unordered_map<const void*, void*> decompressed;
    static Bun::ICUDictionary* dictionary;

    std::lock_guard<std::mutex> locker(lock);
    int32_t size = Bun__ICUItem__size(item, *length);
    if (size < 0)
        return item;

    void*& kept = decompressed[item];
    if (!kept) {
        void* buffer = std::malloc(static_cast<size_t>(size));
        if (!buffer || !Bun::decompressICUItem(dictionary, item, *length, buffer, size)) {
            std::free(buffer);
            return item;
        }
        kept = buffer;
    }
    *length = size;
    return kept;
}
`;
  return {
    ...program,
    sources: [...program.sources, source],
    files: { ...program.files, [source]: text },
    rustCrates: ["bun_icu_data"],
  };
}

/**
 * WebKit's own executables worth having beside a local build
 * (shell/CMakeLists.txt): the `jsc` shell; `testFFI`, JSC's bun:ffi C++/ABI
 * test program, which test/js/bun/jsc-stress/testFFI.test.ts runs; `testb3`,
 * `testair`, `testmasm` and `testRegExp`, the tests of the B3 and Air
 * compilers, the macro assembler and Yarr; and `testaot`, the tests of the AoT
 * compiler. bun.ts links them, from the same dep objects bun gets, so this only
 * says how: the sources, the flags a JSC-family TU compiles with, and what a
 * standalone JSC executable needs at link. None is a default target:
 * `bun run build:local --target=jsc`.
 */
export function jscPrograms(cfg: Config): JSCProgram[] {
  if (prebuiltHasProgramObjects(cfg)) {
    // The objects hold the hook that reads the compressed data of ICU, whose weak reference would leave it in the archive.
    const hasCompressedData = cfg.windows || (cfg.linux && cfg.abi !== "android");
    const icuHook = `${cfg.windows ? "/include:" : "-Wl,--undefined="}bun_icu_maybe_decompress`;
    return ["jsc", "testaot"].map(name => ({
      name,
      ...sourcesOf([outOfMemoryHook(cfg, name)]),
      cxxflags: groupCompileFlags(cfg, cfg.buildDir, {}).cxx,
      ldflags: [
        ...standaloneExeLinkFlags(cfg),
        ...(cfg.darwin ? (name === "jsc" ? ["-ledit"] : []) : cfg.windows ? [] : ["-Wl,--strip-debug"]),
        ...(hasCompressedData ? [icuHook] : []),
      ],
      libs: [programObjects(cfg, name), ...prebuiltIcuLibs(cfg).code].map(lib => resolve(prebuiltDestDir(cfg), lib)),
    }));
  }
  if (cfg.webkit !== "local") return [];
  const wk = webkitLayout(cfg);
  const lists = webkitLists(wk).jsc;
  const jsc = jscCompileFlags(wk, webkitFlags(wk), lists);
  // What a program that embeds JSC defines for the AoT run time; testaot's own sources define it.
  const embedder = lists.values("JavaScriptCore_AOT_PROGRAM_SOURCES");
  const shell = lists.values("JavaScriptCore_AOT_SHELL_SOURCES");
  const shared = new Set([...embedder, ...shell]);
  const program = (name: string, sources: string[], ldflags: string[]): JSCProgram => ({
    name,
    ...sourcesOf([
      ...sources.map(s => (shared.has(s) ? forwardingSource(wk, name, s) : resolve(wk.JSC, s))),
      outOfMemoryHook(cfg, name),
    ]),
    cxxflags: groupCompileFlags(cfg, wk.W, {
      includes: jsc.includes,
      cflags: [...jsc.targetFlags, `-DBUILDING_${name}`, "-DSTATICALLY_LINKED_WITH_JavaScriptCore"],
      cxxflags: jsc.cxx,
    }).cxx,
    ldflags: [
      ...standaloneExeLinkFlags(cfg),
      ...ldflags,
      ...(cfg.ci && !cfg.darwin && !cfg.windows ? ["-Wl,--strip-debug"] : []),
    ],
    libs: icuLibs(wk).code,
  });
  const testb3 = readdirSync(join(wk.JSC, "b3"))
    .filter(f => f.startsWith("testb3_") && f.endsWith(".cpp"))
    .sort()
    .map(f => `b3/${f}`);
  const jscShell = program(
    "jsc",
    [
      "jsc.cpp",
      "tools/JSDollarVMShell.cpp",
      // The shell's Worker (WebKit/WebKit@b7b5ddaafe): `jsc_SOURCES` in shell/CMakeLists.txt.
      "shell/StructuredClone.cpp",
      "shell/Worker.cpp",
      "shell/WorkerChannel.cpp",
      ...shell,
      ...embedder,
    ],
    cfg.darwin ? ["-ledit"] : [],
  );
  const testaot = program(
    "testaot",
    [
      ...lists.values("JavaScriptCore_AOT_TEST_SOURCES"),
      ...lists.values("JavaScriptCore_AOT_SCHEMA_GENERATED_TEST_SOURCES"),
    ],
    [],
  );
  const readingIcuData = (program: JSCProgram): JSCProgram => {
    const decoder = zstdDecoder(cfg);
    if (decoder !== undefined) {
      const cxxflags = [...program.cxxflags, "-DBUN_ICU_ZSTD=1", `-I${wk.q(decoder.include)}`];
      return { ...program, cxxflags, libs: [...icuLibs(wk).code, decoder.lib] };
    }
    return buildsIcu(cfg) || linuxIcuRoot(cfg) !== undefined ? readingPrebuiltIcuData(cfg, program) : program;
  };
  return [
    readingIcuData(jscShell),
    program("testFFI", ["ffi/tests/testFFI.cpp", ...embedder], []),
    program("testb3", [...testb3, ...embedder], []),
    program("testair", ["b3/air/testair.cpp", ...embedder], []),
    program("testmasm", ["assembler/testmasm.cpp", ...embedder], []),
    program("testRegExp", ["testRegExp.cpp", ...embedder], []),
    { ...readingIcuData(testaot), pch: [{ header: join(wk.JSC, "aot", "tests", "AOTTestPrefix.h") }] },
    ...(cfg.jscTests ? [withWtfTests(cfg, readingIcuData(program("TestWTF", wtfSourcesForWebCore(wk), [])))] : []),
  ];
}

// ───────────────────────────────────────────────────────────────────────────
// The Dependency
// ───────────────────────────────────────────────────────────────────────────

function prebuiltSource(cfg: Config): Extract<Source, { kind: "prebuilt" }> {
  return {
    kind: "prebuilt",
    url: prebuiltUrl(cfg),
    // Identity = version + suffix. Suffix ensures profile switches
    // (debug ↔ release, asan toggle) trigger re-download. Without it,
    // same version stamp would skip, leaving the wrong ABI on disk.
    identity: `${cfg.webkitVersion}${prebuiltSuffix(cfg)}`,
    destDir: prebuiltDestDir(cfg),
    // Nothing pins what `--webkit-version` asks for.
    ...(webkitReleaseTag(cfg.webkitVersion) === webkitReleaseTag(WEBKIT_VERSION) && { sha256sums: webkitSha256Sums }),
    // macOS: bundled ICU headers conflict with system ICU.
    ...(cfg.darwin && { rmAfterExtract: ["include/unicode"] }),
  };
}

export const webkit: Dependency = {
  name: "WebKit",

  source: cfg => {
    if (cfg.webkit === "prebuilt") return { ...prebuiltSource(cfg), contentsDecideGraph: true };

    // Never fetched: config.ts gives local mode a `localDeps` entry, which
    // redirects this to the checkout like any `--local-deps` dep.
    return { kind: "github-archive", repo: "oven-sh/WebKit", commit: cfg.webkitVersion, sha256: "" };
  },

  build: cfg => (cfg.webkit === "prebuilt" ? { kind: "none" } : webkitBuildSpec(cfg)),

  provides: cfg => {
    if (cfg.webkit === "prebuilt") {
      // Paths relative to prebuilt destDir — emitPrebuilt resolves them.
      //
      // bmalloc: some historical prebuilts rolled it into JSC. Current
      // versions ship it separately on all platforms. Listed here so
      // emitPrebuilt declares it as an output — the graph knows fetch creates
      // it. If a future version drops libbmalloc.a, you'll get a clear
      // "file not found" at link time (not silent omission + cryptic
      // undefined symbols).
      const libs = [...coreLibs(cfg), ...prebuiltIcuLibs(cfg).data, bmallocLib(cfg)];

      const includes = ["include"];
      // Linux/windows: ICU headers under wtf/unicode. macOS: deleted by
      // postExtract.
      if (!cfg.darwin) includes.push("include/wtf/unicode");

      const { schemaInputs, builtinTableInputs } = webkitEngineSources(cfg);
      const files = [...schemaInputs, ...builtinTableInputs].map(file => relative(prebuiltDestDir(cfg), file));
      if (prebuiltHasProgramObjects(cfg)) {
        files.push(programObjects(cfg, "jsc"), programObjects(cfg, "testaot"), ...prebuiltIcuLibs(cfg).code);
      }
      // `HARDENING` in lanes.mjs has grown, and the name of a tarball does not say which list it was compiled with.
      const symbols = [
        ...(cfg.guardedPages ? ["JSC__AOT__mapsGuardedPages"] : []),
        ...(!cfg.executeOnlyStart ? ["JSC__AOT__startsOnlyWhereItsFileCanBeRead"] : []),
        ...(usesBranchProtection(cfg) ? ["JSC__AOT__usesBranchTargetIdentification"] : []),
      ];
      const requireDefined = symbols.length > 0 ? { lib: wkLib(cfg, "JavaScriptCore"), symbols } : undefined;
      return { libs, includes, files, ...(requireDefined && { requireDefined }) };
    }

    // The objects go straight on the link line; consumers see the framework
    // header dirs and generated headers under the dep build dir.
    return { libs: [], includes: webkitLocalIncludes(cfg) };
  },
};
