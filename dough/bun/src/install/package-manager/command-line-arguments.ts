"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, only, pinned, vecCopied } from "../../../rust/vec.ts";
import { addressOfElement, catchUp, ch, letters, subarray } from "dough";
import { trim } from "../../bun-alloc/index.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { ThrownParseIntError, parseInt, parseSeconds, quote, redactedNpmUrl } from "../../bun-core/fmt.ts";
import { crash, setCaStoreFromFlags } from "../../bun-core/global.ts";
import { Destination, errGeneric, isVerbose, pretty, printTintedTo, setIsVerbose, strIntoPrettyBuf } from "../../bun-core/output.ts";
import { WHITESPACE_CHARS, containsChar, hasPrefix, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { MS_PER_S as UTIL_MS_PER_S, getcwd } from "../../bun-core/util.ts";
import { ClapErrorError, ThrownClapErrorError } from "../../clap/error.ts";
import {
  type Args,
  Diagnostic,
  Help,
  IgnoredLongFlags,
  Names,
  ParamHelp,
  ParseOptions,
  ThrownArgsHelp,
  Values,
  paramSlicesConcat,
  parse,
  simpleHelp,
} from "../../clap/index.ts";
import {
  u16TryFromTryFrom,
  u16TryFromWide,
  u32TryFromTryFrom,
  u32TryFromWide,
  usizeTryFromTryFrom,
  usizeTryFromWide,
} from "../../common/answers.ts";
import { OfU162, OfU163 } from "../../common/manuals.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { breaksHeaderLine } from "../../http/async-http.ts";
import { npmConfigBool } from "../../ini/index.ts";
import { type NodeLinker, nodeLinkerFromStr } from "../../install-types/node-linker.ts";
import {
  type Architecture,
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
  DependencyGroup,
  type Libc,
  Negatable,
  NegatableResolverHooksLibc,
  type OperatingSystem,
  libcLookupName,
  negatableApply,
} from "../../install-types/resolver-hooks.ts";
import { Linker } from "../bin.ts";
import { ThrownInstallErrorError, errorFromErrorError, errorFromSysErrorError } from "../error.ts";
import { type Method, methodIsSupported, methodmapGet } from "../package-install.ts";
import {
  FromFrom,
  Subcommand,
  packageManagerCommandPrintHelp,
  subcommandSupportsJsonOutput,
  subcommandSupportsWorkspaceFiltering,
} from "../package-manager.ts";
import { type Access, type AuthType, LogLevel, PublishConfig, accessFromStr, authTypeFromStr } from "./package-manager-options.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { BunInstall } from "../../options-types/schema.ts";
import { FileSystem, isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fromPortable } from "../../paths/portable.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { TAG_chdir, chdir, getcwdZ, typedSpelling } from "../../sys/index.ts";

const NAME_OR_PATTERN: Bytes = letters('...                             "name" or pattern ("@scope/*", "!name") of packages to update');

const PACKAGE_PATTERNS_TO: Bytes = letters("...                              Package patterns to filter by");

const PACKAGE_NAME_TO: Bytes = letters("...                              Package name to explain why it's installed");

const CHECK_INSTALLED_PACKAGES: Bytes = letters("...                              Check installed packages for vulnerabilities");

const PACKAGE_NAME_OR: Bytes = letters("...                              Package name or path to package.json");

const DIR_CONTAINING_CHANGES: Bytes = letters('...                         "dir" containing changes to a package');

const NAME_OR_NAME: Bytes = letters('...                         "name" or "name@version" of package(s) to install');

const NAME_OF_PACKAGE: Bytes = letters('...                         "name" of package(s) to remove from package.json');

const NAME_INSTALL_PACKAGE: Bytes = letters('...                         "name" install package as a link');

const NAME_UNINSTALL_PACKAGE: Bytes = letters('...                         "name" uninstall package as a link');

const ADD_DEPENDENCY_TO: Bytes = letters('Add dependency to "dependencies", also when another group lists it');

const ADD_THE_PACKAGE: Bytes = letters("Add the package(s) to the matching workspaces instead of the current package");

const ADD_THE_RESOLVED: Bytes = letters(
  'Add the resolved version to the root package.json catalog and depend on it as "catalog:" (use --catalog=NAME for a named catalog)',
);

const ADD_TO_TRUSTEDDEPENDENCIES: Bytes = letters("Add to trustedDependencies in the project's package.json and install the package(s)");

const ALSO_APPLY_FIXES: Bytes = letters("Also apply fixes your declared ranges exclude, rewriting package.json");

const ALSO_NORMALISE_SYNTAX: Bytes = letters(
  "Also normalise syntax (!0 vs true, quotes, parens\xe2\x80\xa6) so equivalent spellings collapse (bun pm diff)",
);

const BYTES_ALSO_REMOVE_PACKAGES_THAT_ARE_20: Bytes = letters(
  "Also remove packages that are only needed by devDependencies (alias: --prod)",
);

const BYTES_ALSO_REMOVE_PACKAGES_THAT_ARE_2: Bytes = letters("Also remove packages that are only needed by the given dependency types");

const ALWAYS_REQUEST_THE: Bytes = letters("Always request the latest versions from the registry & reinstall all dependencies");

const ANALYZE_INSTALL_ALL: Bytes = letters(
  "Analyze & install all dependencies of files passed as arguments recursively (using Bun's bundler)",
);

const A_PACKAGE_SPEC: Bytes = letters("A package spec or path to compare (bun pm diff; may be given twice)");

const COMPARE_FILE_BYTES: Bytes = letters("Compare file bytes as-is; skip the JS/CSS/JSON re-print (bun pm diff)");

const DON_T_EXIT: Bytes = letters("Don't exit with code 1 when republishing over an existing version number");

const EXCLUDE_DEV_OPTIONAL: Bytes = letters("Exclude 'dev', 'optional', or 'peer' dependencies from install");

const EXIT_WITH_CODE_IF_NODE: Bytes = letters(
  "Exit with code 1 if node_modules has packages that can be removed, without deleting anything",
);

const EXIT_WITH_CODE_IF_THE: Bytes = letters(
  "Exit with code 1 if the lockfile has duplicate versions that can be removed, without changing anything",
);

const FAIL_INSTEAD_OF: Bytes = letters("Fail instead of rewriting bun.lock when duplicate versions can be removed");

const IDENTIFIER_TO_BE: Bytes = letters("Identifier to be used to prefix premajor, preminor, prepatch or prerelease version increments");

const INSTALL_WITH_THE: Bytes = letters('Install with the given linker (one of "isolated" or "hoisted")');

const LINKER_TO_ASSUME: Bytes = letters(
  'Linker to assume when node_modules mixes isolated and hoisted installs (one of "isolated" or "hoisted")',
);

const LIST_ONLY_THE_MATCHING_WORKSPACES: Bytes = letters("List only the matching workspaces' dependencies (bun pm licenses)");

const LIST_ONLY_THE_PACKAGES_PULLED: Bytes = letters("List only the packages pulled in by devDependencies (bun pm licenses)");

const MAXIMUM_NUMBER_OF: Bytes = letters("Maximum number of concurrent jobs for lifecycle scripts (default: 2x CPU cores)");

const NEVER_TOUCH_THE: Bytes = letters("Never touch the network: resolve and install only from the local cache");

const ONLY_IS_ACCEPTED: Bytes = letters(
  "Only 0 is accepted: update direct dependencies and keep transitive dependencies at their locked versions",
);

const ONLY_ADD_DEPENDENCIES: Bytes = letters("Only add dependencies to package.json if they are not already present");

const ONLY_INSTALL_PACKAGES: Bytes = letters("Only install packages published at least N seconds ago (security feature)");

const BYTES_ONLY_PRINT_ADVISORIES_WITH_SEV: Bytes = letters(
  "Only print advisories with severity greater than or equal to \\<level\\> (low, moderate, high, critical)",
);

const BYTES_ONLY_PRINT_ADVISORIES_WITH_SEV_2: Bytes = letters(
  "Only print advisories with severity greater than or equal to <level> (low, moderate, high, critical)",
);

const ONLY_PRUNE_THE: Bytes = letters("Only prune the node_modules folders of the matching workspaces");

const ONLY_UPDATE_DEPENDENCIES: Bytes = letters("Only update dependencies and optionalDependencies (alias: --prod)");

const OVERRIDE_CPU_ARCHITECTURE: Bytes = letters("Override CPU architecture for optional dependencies (e.g., x64, arm64, * for all)");

const OVERRIDE_LIBC_FOR: Bytes = letters("Override libc for optional dependencies (e.g., glibc, musl, * for all)");

const OVERRIDE_OPERATING_SYSTEM: Bytes = letters("Override operating system for optional dependencies (e.g., linux, darwin, * for all)");

const PACKAGES_EXEMPT_FROM: Bytes = letters(
  "Packages exempt from --minimum-release-age (comma-separated or repeated; replaces the bunfig.toml list)",
);

const PLATFORM_SPECIFIC_OPTIMIZATIONS: Bytes = letters(
  'Platform-specific optimizations for installing dependencies. Possible values: "hardlink" (default), "symlink", "copyfile"',
);

const PRINT_THE_DUPLICATE: Bytes = letters("Print the duplicate versions that would be removed without changing anything");

const PUBLISH_EVERY_WORKSPACE: Bytes = letters("Publish every workspace package whose version is not on the registry");

const RECURSIVELY_ANALYZE_INSTALL: Bytes = letters(
  "Recursively analyze & install dependencies of files passed as arguments (using Bun's bundler)",
);

const REMOVE_CACHE_ENTRIES: Bytes = letters("Remove cache entries older than this many days (bun pm cache prune, default 30)");

const REMOVE_THE_PACKAGE: Bytes = letters("Remove the package(s) from the matching workspaces instead of the current package");

const RENAME_SHORT_LOCALS: Bytes = letters(
  "Rename short locals in lockstep in every JS file, not only ones that look minified (bun pm diff)",
);

const SHOW_AN_INTERACTIVE: Bytes = letters("Show an interactive list of outdated packages to select for update");

const SHOW_FILES_THAT: Bytes = letters("Show files that differ only in spacing and blank lines as 'whitespace only' (bun pm diff)");

const SHOW_WHAT_BUN: Bytes = letters("Show what bun audit fix would change without changing anything");

const SKIP_LIFECYCLE_SCRIPTS: Bytes = letters(
  "Skip lifecycle scripts for all packages, including the project's package.json and trusted dependencies",
);

const SKIP_PACKAGES_THAT_ARE_ONLY_NEEDED_BY_DEVDEPENDENCIES: Bytes = letters(
  "Skip packages that are only needed by devDependencies (alias: --prod)",
);

const SKIP_PACKAGES_THAT_ARE_ONLY_NEEDED_BY_THE: Bytes = letters(
  "Skip packages that are only needed by the given dependency types: dev, optional, or peer (repeatable)",
);

const SPECIFY_THE_TYPE: Bytes = letters("Specify the type of one-time password authentication (default is 'web')");

const THE_DIRECTORY_TO: Bytes = letters("The directory to put the patch file in (only if --commit is used)");

const UPDATE_PACKAGES_TO: Bytes = letters("Update packages to their latest versions, ignoring the ranges in package.json");

const USE_A_SPECIFIC: Bytes = letters("Use a specific registry by default, overriding .npmrc, bunfig.toml and environment variables");

const USE_CACHED_PACKAGE: Bytes = letters("Use cached package metadata regardless of age; only fetch what is missing");

const IGNORED_FOREIGN_FLAGS_TABLE: Lasting<Bytes[]> = [
  letters("aggregate-output"),
  letters("all"),
  letters("allow-same-version"),
  letters("audit"),
  letters("auto-dedupe"),
  letters("auto-install-peers"),
  letters("bin-links"),
  letters("cached"),
  letters("caret"),
  letters("changeset"),
  letters("check-cache"),
  letters("check-files"),
  letters("check-resolutions"),
  letters("ci"),
  letters("color"),
  letters("dangerously-allow-all-builds"),
  letters("dangerously-allow-all-scripts"),
  letters("dedupe-peer-dependents"),
  letters("default-rc"),
  letters("disable-pnp"),
  letters("emoji"),
  letters("enable-pnp"),
  letters("engine-strict"),
  letters("fail-if-no-match"),
  letters("fix-lockfile"),
  letters("fixed"),
  letters("flat"),
  letters("focus"),
  letters("foreground-scripts"),
  letters("format-package-lock"),
  letters("frozen-store"),
  letters("fund"),
  letters("global-style"),
  letters("har"),
  letters("hoist"),
  letters("ignore-manifest-check"),
  letters("ignore-platform"),
  letters("ignore-pnpmfile"),
  letters("ignore-workspace"),
  letters("ignore-workspace-root-check"),
  letters("immutable-cache"),
  letters("include-github-actions"),
  letters("include-workspace-root"),
  letters("inline-builds"),
  letters("install-links"),
  letters("iwr"),
  letters("json"),
  letters("legacy-bundling"),
  letters("link-duplicates"),
  letters("link-workspace-packages"),
  letters("lockfile"),
  letters("long"),
  letters("merge-git-branch-lockfiles"),
  letters("no-frozen-lockfile"),
  letters("no-immutable"),
  letters("no-prefer-frozen-lockfile"),
  letters("no-production"),
  letters("no-proxy"),
  letters("node-version-check"),
  letters("omit-lockfile-registry-resolved"),
  letters("package-lock"),
  letters("parseable"),
  letters("patches"),
  letters("pnp"),
  letters("prefer-dedupe"),
  letters("prefer-online"),
  letters("prefer-workspace-packages"),
  letters("progress"),
  letters("pure-lockfile"),
  letters("rebuild-bundle"),
  letters("recursive"),
  letters("refresh-lockfile"),
  letters("resolution-only"),
  letters("resolve-peers-from-workspace-root"),
  letters("reverse"),
  letters("runtime"),
  letters("save-build"),
  letters("save-bundle"),
  letters("save-types"),
  letters("scripts-prepend-node-path"),
  letters("shared-workspace-lockfile"),
  letters("shrinkwrap"),
  letters("side-effects-cache"),
  letters("skip-integrity-check"),
  letters("sort"),
  letters("stream"),
  letters("strict-allow-scripts"),
  letters("strict-peer-dependencies"),
  letters("strict-peer-deps"),
  letters("strict-semver"),
  letters("strict-ssl"),
  letters("symlink"),
  letters("tilde"),
  letters("timing"),
  letters("trust-lockfile"),
  letters("unicode"),
  letters("update-checksums"),
  letters("update-notifier"),
  letters("use-running-store-server"),
  letters("use-stderr"),
  letters("use-store-server"),
  letters("verify-store-integrity"),
  letters("workspace-root"),
  letters("workspaces-update"),
  letters("ws"),
  letters("yes"),
  letters("ignore-engines"),
  letters("ignore-optional"),
  letters("immutable"),
  letters("legacy-peer-deps"),
  letters("non-interactive"),
  letters("package-lock-only"),
  letters("prefer-frozen-lockfile"),
  letters("save-catalog"),
  letters("save-dev"),
  letters("save-exact"),
  letters("save-optional"),
  letters("save-peer"),
  letters("save-prod"),
  letters("shamefully-hoist"),
  letters("unsafe-perm"),
];

const IGNORED_FOREIGN_FLAGS_ALLOW_BUILD_ETC: Lasting<Bytes[]> = [
  letters("allow-build"),
  letters("allow-directory"),
  letters("allow-file"),
  letters("allow-git"),
  letters("allow-remote"),
  letters("allow-scripts"),
  letters("also"),
  letters("before"),
  letters("cache"),
  letters("cache-folder"),
  letters("cache-max"),
  letters("cache-min"),
  letters("cert"),
  letters("changed-files-ignore-pattern"),
  letters("child-concurrency"),
  letters("dir"),
  letters("enjoy-by"),
  letters("fetch-min-speed-ki-bps"),
  letters("fetch-retries"),
  letters("fetch-retry-factor"),
  letters("fetch-retry-maxtimeout"),
  letters("fetch-retry-mintimeout"),
  letters("fetch-timeout"),
  letters("fetch-warn-timeout-ms"),
  letters("filter-prod"),
  letters("global-folder"),
  letters("global-pnpmfile"),
  letters("globalconfig"),
  letters("hoist-pattern"),
  letters("http-proxy"),
  letters("https-proxy"),
  letters("include"),
  letters("install-strategy"),
  letters("key"),
  letters("link-folder"),
  letters("local-address"),
  letters("location"),
  letters("lockfile-dir"),
  letters("lockfile-version"),
  letters("loglevel"),
  letters("logs-dir"),
  letters("logs-max"),
  letters("maxsockets"),
  letters("merge-git-branch-lockfiles-branch-pattern"),
  letters("min-release-age"),
  letters("mode"),
  letters("mutex"),
  letters("network-timeout"),
  letters("node-gyp"),
  letters("node-linker"),
  letters("node-options"),
  letters("noproxy"),
  letters("npmrc-auth-file"),
  letters("only"),
  letters("otp"),
  letters("package-import-method"),
  letters("pnpmfile"),
  letters("pnpr-server"),
  letters("preferred-cache-folder"),
  letters("prefix"),
  letters("proxy"),
  letters("public-hoist-pattern"),
  letters("replace-registry-host"),
  letters("reporter"),
  letters("save-catalog-name"),
  letters("save-prefix"),
  letters("scope"),
  letters("script-shell"),
  letters("state-dir"),
  letters("store-dir"),
  letters("tag"),
  letters("test-pattern"),
  letters("umask"),
  letters("use-yarnrc"),
  letters("user-agent"),
  letters("userconfig"),
  letters("virtual-store-dir"),
  letters("workspace"),
  letters("workspace-concurrency"),
  letters("workspace-packages"),
];

const IGNORED_NPX_FLAGS_TABLE: Lasting<Bytes[]> = [
  letters("always-spawn"),
  letters("call"),
  letters("ignore-existing"),
  letters("local"),
  letters("shell-auto-fallback"),
  letters("shell-mode"),
  letters("dry-run"),
  letters("force"),
  letters("global"),
  letters("if-present"),
  letters("ignore-scripts"),
  letters("prefer-offline"),
  letters("production"),
  letters("save"),
  letters("workspaces"),
];

const IGNORED_NPX_FLAGS_NODE_ARG_ETC: Lasting<Bytes[]> = [
  letters("node-arg"),
  letters("npm"),
  letters("shell"),
  letters("cpu"),
  letters("libc"),
  letters("omit"),
  letters("os"),
];

const PM_SUBCOMMAND_FLAGS_TABLE: Lasting<Bytes[]> = [
  letters("--diff"),
  letters("--json"),
  letters("--raw"),
  letters("--unformatted"),
  letters("--unminify"),
  letters("--minify"),
  letters("--ignore-space"),
  letters("--name-only"),
  letters("--stat"),
  letters("--unified"),
];

const PM_SUBCOMMAND_FLAGS_JSON_ETC: Lasting<Bytes[]> = [letters("--json"), letters("--filter"), letters("--dev"), letters("--long")];

const PM_SUBCOMMAND_FLAGS_ALL_ETC: Lasting<Bytes[]> = [letters("--all"), letters("--trusted"), letters("--depth")];

const PM_SUBCOMMAND_FLAGS_DESTINATION_ETC: Lasting<Bytes[]> = [letters("--destination"), letters("--filename"), letters("--gzip-level")];

const PM_SUBCOMMAND_FLAGS_GIT_TAG_VERSION_ETC: Lasting<Bytes[]> = [
  letters("--git-tag-version"),
  letters("--no-git-tag-version"),
  letters("--allow-same-version"),
  letters("--message"),
  letters("--preid"),
];

const PM_SUBCOMMAND_FLAGS_TOP_ETC: Lasting<Bytes[]> = [letters("--top"), letters("--depth")];

const RUNTIME_FLAGS_PARAM_TABLE: Lasting<Bytes[]> = [
  letters("no-orphans"),
  letters("workspaces"),
  letters("parallel"),
  letters("sequential"),
  letters("no-exit-on-error"),
  letters("version"),
  letters("revision"),
  letters("watch"),
  letters("hot"),
  letters("no-clear-screen"),
  letters("smol"),
  letters("cpu-prof"),
  letters("cpu-prof-md"),
  letters("heap-prof"),
  letters("heap-prof-md"),
  letters("if-present"),
  letters("no-install"),
  letters("prefer-latest"),
  letters("experimental-http2-fetch"),
  letters("experimental-http3-fetch"),
  letters("insecure-http-parser"),
  letters("experimental-stream-iter"),
  letters("expose-gc"),
  letters("no-deprecation"),
  letters("throw-deprecation"),
  letters("no-warnings"),
  letters("trace-warnings"),
  letters("trace-deprecation"),
  letters("pending-deprecation"),
  letters("zero-fill-buffers"),
  letters("tls-min-v1.0"),
  letters("tls-min-v1.1"),
  letters("tls-min-v1.2"),
  letters("tls-min-v1.3"),
  letters("tls-max-v1.2"),
  letters("tls-max-v1.3"),
  letters("redis-preconnect"),
  letters("sql-preconnect"),
  letters("no-addons"),
  letters("no-ffi-cc"),
  letters("trace-events-enabled"),
  letters("trace-env"),
  letters("trace-env-js-stack"),
  letters("trace-env-native-stack"),
  letters("trace-exit"),
  letters("expose-internals"),
  letters("preserve-symlinks"),
  letters("preserve-symlinks-main"),
  letters("no-macros"),
  letters("jsx-side-effects"),
  letters("ignore-dce-annotations"),
  letters("aot"),
  letters("aot-allow-code-from-disk"),
  letters("debug-aot"),
  letters("aot-huge-heap"),
];

const UPDATE_FILTERS_TABLE: Lasting<Bytes[]> = [letters("--dev"), letters("--production")];

const SHARED_HEAD_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(letters("Specify path to config file (bunfig.toml)"), letters("Specify path to config file (bunfig.toml)"), letters("STR")),
      new Names(99, letters("config"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Write a yarn.lock file (yarn v1)"), letters("Write a yarn.lock file (yarn v1)"), NOTHING),
      new Names(121, letters("yarn"), []),
      Values.None,
    ),
  ),
];

const PRODUCTION_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(letters("Don't install devDependencies"), letters("Don't install devDependencies"), NOTHING),
      new Names(112, letters("production"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(80, letters("prod"), []), Values.None)),
];

const BACKEND_PARAM: Pinned<ParamHelp> = new ParamHelp(
  new Help(PLATFORM_SPECIFIC_OPTIMIZATIONS, PLATFORM_SPECIFIC_OPTIMIZATIONS, letters("STR")),
  new Names(null, letters("backend"), []),
  Values.One,
);

const RUNTIME_FLAGS_PARAM: Pinned<ParamHelp> = new ParamHelp(
  new Help(NOTHING, NOTHING, NOTHING),
  new Names(98, letters("bun"), RUNTIME_FLAGS_PARAM_TABLE),
  Values.None,
);

const SHARED_TAIL_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(letters("Don't update package.json or save a lockfile"), letters("Don't update package.json or save a lockfile"), NOTHING),
      new Names(null, letters("no-save"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Save to package.json (true by default)"), letters("Save to package.json (true by default)"), NOTHING),
      new Names(null, letters("save"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Provide a Certificate Authority signing certificate"),
        letters("Provide a Certificate Authority signing certificate"),
        letters("STR"),
      ),
      new Names(null, letters("ca"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("The same as `--ca`, but is a file path to the certificate"),
        letters("The same as `--ca`, but is a file path to the certificate"),
        letters("STR"),
      ),
      new Names(null, letters("cafile"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Perform a dry run without making changes"), letters("Perform a dry run without making changes"), NOTHING),
      new Names(null, letters("dry-run"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Disallow changes to lockfile"), letters("Disallow changes to lockfile"), NOTHING),
      new Names(null, letters("frozen-lockfile"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(ALWAYS_REQUEST_THE, ALWAYS_REQUEST_THE, NOTHING), new Names(102, letters("force"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(
        letters("Store & load cached data from a specific directory path"),
        letters("Store & load cached data from a specific directory path"),
        letters("PATH"),
      ),
      new Names(null, letters("cache-dir"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Ignore manifest cache entirely"), letters("Ignore manifest cache entirely"), NOTHING),
      new Names(null, letters("no-cache"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Don't log anything"), letters("Don't log anything"), NOTHING),
      new Names(null, letters("silent"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Only show tarball name when packing"), letters("Only show tarball name when packing"), NOTHING),
      new Names(null, letters("quiet"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Excessively verbose logging"), letters("Excessively verbose logging"), NOTHING),
      new Names(null, letters("verbose"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Disable the progress bar"), letters("Disable the progress bar"), NOTHING),
      new Names(null, letters("no-progress"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Don't print a summary"), letters("Don't print a summary"), NOTHING),
      new Names(null, letters("no-summary"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Skip verifying integrity of newly downloaded packages"),
        letters("Skip verifying integrity of newly downloaded packages"),
        NOTHING,
      ),
      new Names(null, letters("no-verify"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(NEVER_TOUCH_THE, NEVER_TOUCH_THE, NOTHING), new Names(null, letters("offline"), []), Values.None)),
  pinned(
    new ParamHelp(new Help(USE_CACHED_PACKAGE, USE_CACHED_PACKAGE, NOTHING), new Names(null, letters("prefer-offline"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(SKIP_LIFECYCLE_SCRIPTS, SKIP_LIFECYCLE_SCRIPTS, NOTHING),
      new Names(null, letters("ignore-scripts"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(ADD_TO_TRUSTEDDEPENDENCIES, ADD_TO_TRUSTEDDEPENDENCIES, NOTHING),
      new Names(null, letters("trust"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Install globally"), letters("Install globally"), NOTHING),
      new Names(103, letters("global"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set a specific cwd"), letters("Set a specific cwd"), letters("STR")),
      new Names(null, letters("cwd"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Load environment variables from the specified file(s)"),
        letters("Load environment variables from the specified file(s)"),
        letters("STR"),
      ),
      new Names(null, letters("env-file"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Disable automatic loading of .env files"), letters("Disable automatic loading of .env files"), NOTHING),
      new Names(null, letters("no-env-file"), []),
      Values.None,
    ),
  ),
  BACKEND_PARAM,
  pinned(new ParamHelp(new Help(USE_A_SPECIFIC, USE_A_SPECIFIC, letters("STR")), new Names(null, letters("registry"), []), Values.One)),
  pinned(
    new ParamHelp(
      new Help(MAXIMUM_NUMBER_OF, MAXIMUM_NUMBER_OF, letters("NUM")),
      new Names(null, letters("concurrent-scripts"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Maximum number of concurrent network requests (default 64)"),
        letters("Maximum number of concurrent network requests (default 64)"),
        letters("NUM"),
      ),
      new Names(null, letters("network-concurrency"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Save a text-based lockfile"), letters("Save a text-based lockfile"), NOTHING),
      new Names(null, letters("save-text-lockfile"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(EXCLUDE_DEV_OPTIONAL, EXCLUDE_DEV_OPTIONAL, letters("dev|optional|peer")),
      new Names(null, letters("omit"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Generate a lockfile without installing dependencies"),
        letters("Generate a lockfile without installing dependencies"),
        NOTHING,
      ),
      new Names(null, letters("lockfile-only"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters('Linker strategy (one of "isolated" or "hoisted")'),
        letters('Linker strategy (one of "isolated" or "hoisted")'),
        letters("STR"),
      ),
      new Names(null, letters("linker"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(ONLY_INSTALL_PACKAGES, ONLY_INSTALL_PACKAGES, letters("NUM")),
      new Names(null, letters("minimum-release-age"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(PACKAGES_EXEMPT_FROM, PACKAGES_EXEMPT_FROM, letters("STR")),
      new Names(null, letters("minimum-release-age-excludes"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(OVERRIDE_CPU_ARCHITECTURE, OVERRIDE_CPU_ARCHITECTURE, letters("STR")),
      new Names(null, letters("cpu"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(OVERRIDE_OPERATING_SYSTEM, OVERRIDE_OPERATING_SYSTEM, letters("STR")),
      new Names(null, letters("os"), []),
      Values.Many,
    ),
  ),
  pinned(new ParamHelp(new Help(OVERRIDE_LIBC_FOR, OVERRIDE_LIBC_FOR, letters("STR")), new Names(null, letters("libc"), []), Values.Many)),
  pinned(
    new ParamHelp(
      new Help(
        letters("Use the system's trusted certificate authorities"),
        letters("Use the system's trusted certificate authorities"),
        NOTHING,
      ),
      new Names(null, letters("use-system-ca"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Use OpenSSL's default CA store instead of the bundled one"),
        letters("Use OpenSSL's default CA store instead of the bundled one"),
        NOTHING,
      ),
      new Names(null, letters("use-openssl-ca"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Use bundled CA store"), letters("Use bundled CA store"), NOTHING),
      new Names(null, letters("use-bundled-ca"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Print this help menu"), letters("Print this help menu"), NOTHING),
      new Names(104, letters("help"), []),
      Values.None,
    ),
  ),
  RUNTIME_FLAGS_PARAM,
];

/**
 * `Output.pretty(text, .{})` — single-pass `<tag>` → ANSI rewrite of a help
 * template to stdout. Don't wrap in `format_args!`: a second rewrite pass
 * would delete the already-unescaped `\<name\>` placeholders as unknown tags.
 */
function prettyHelp(text: string): void {
  pretty(text, strIntoPrettyBuf);
}

/** `--cpu` / `--os` / `--libc`. Unlike in a package.json array, an unknown name is fatal. */
function parsePlatformFlag<OfT extends { lookupName(key: Bytes): u16 | null; ALL_VALUE(): U; ALL(): U }, U extends number>(
  values: Lasting<Bytes[]>,
  what: string,
  validNames: string,
  ofT: OfT,
): u16 | null {
  if (values.length === 0) return null;
  const negatable = pinned(Negatable.default());
  for (const value of values) {
    if (value.length === 1 && value[0] === ch("*")) {
      negatable.hadWildcard = true;
    } else if (isText(value, "any") || isText(value, "none")) {
      negatable.withApply(value, ofT.lookupName);
    } else {
      const name = stripPrefix(value, "!") ?? value;
      if (ofT.lookupName(name) === null) {
        errGeneric("invalid {}: '{}'. valid values: *, any, {}. use !name to negate", [what, asUtf8(value), validNames]);
        crash();
      }
      negatable.withApply(value, ofT.lookupName);
    }
  }
  return negatable.combine<U>(ofT.ALL_VALUE, ofT.ALL);
}

/** `--cpu` / `--os` / `--libc`. Unlike in a package.json array, an unknown name is fatal. */
function parsePlatformFlag_ResolverHooksLibc(values: Lasting<Bytes[]>, what: string, validNames: string): Libc | null {
  if (values.length === 0) return null;
  let negatable = NegatableResolverHooksLibc.default();
  for (const value of values) {
    if (value.length === 1 && value[0] === ch("*")) {
      negatable = negatable.withHadWildcard(true);
    } else if (isText(value, "any") || isText(value, "none")) {
      const ref = new Ref<NegatableResolverHooksLibc>(negatable);
      negatableApply(ref, value);
      negatable = ref.value;
    } else {
      const name = stripPrefix(value, "!") ?? value;
      if (libcLookupName(name) === null) {
        errGeneric("invalid {}: '{}'. valid values: *, any, {}. use !name to negate", [what, asUtf8(value), validNames]);
        crash();
      }
      const ref = new Ref<NegatableResolverHooksLibc>(negatable);
      negatableApply(ref, value);
      negatable = ref.value;
    }
  }
  return negatable.combine();
}

const LINK_SHARED_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_HEAD_PARAMS,
  PRODUCTION_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(
          letters("Don't update package.json or save a lockfile (the default)"),
          letters("Don't update package.json or save a lockfile (the default)"),
          NOTHING,
        ),
        new Names(null, letters("no-save"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Update package.json and save a lockfile (false by default)"),
          letters("Update package.json and save a lockfile (false by default)"),
          NOTHING,
        ),
        new Names(null, letters("save"), []),
        Values.None,
      ),
    ),
  ],
  subarray(SHARED_TAIL_PARAMS, 2),
];

const SHARED_PARAMS_PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [SHARED_HEAD_PARAMS, PRODUCTION_PARAMS, SHARED_TAIL_PARAMS];

export const enum AuditLevel {
  Low,
  Moderate,
  High,
  Critical,
}

const VALUES_AUDIT_LEVEL_MAP: [AuditLevel, AuditLevel, AuditLevel, AuditLevel] = [
  AuditLevel.Low,
  AuditLevel.Moderate,
  AuditLevel.High,
  AuditLevel.Critical,
];

function auditlevelmapGet(key: Bytes): AuditLevel | null {
  const all: Lasting<AuditLevel[]> = [
    VALUES_AUDIT_LEVEL_MAP[0],
    VALUES_AUDIT_LEVEL_MAP[1],
    VALUES_AUDIT_LEVEL_MAP[2],
    VALUES_AUDIT_LEVEL_MAP[3],
  ];
  const at = auditlevelmapKeyIndex(key);
  return at < 4 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function auditlevelmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 3:
      if (isText(key, "low")) return 0;
      return 0xffffffff;
    case 4:
      if (isText(key, "high")) return 2;
      return 0xffffffff;
    case 8:
      if (isText(key, "critical")) return 3;
      if (isText(key, "moderate")) return 1;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

const SHARED_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat(SHARED_PARAMS_PARTS);

const LINK_SHARED_PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat(LINK_SHARED_PARAMS_PARTS);

const INSTALL_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(letters('Add dependency to "devDependencies"'), letters('Add dependency to "devDependencies"'), NOTHING),
        new Names(100, letters("dev"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(68, letters("development"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters('Add dependency to "optionalDependencies"'), letters('Add dependency to "optionalDependencies"'), NOTHING),
        new Names(null, letters("optional"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters('Add dependency to "peerDependencies"'), letters('Add dependency to "peerDependencies"'), NOTHING),
        new Names(null, letters("peer"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(ADD_DEPENDENCY_TO, ADD_DEPENDENCY_TO, NOTHING), new Names(null, letters("save-prod"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Add the exact version instead of the ^range"), letters("Add the exact version instead of the ^range"), NOTHING),
        new Names(69, letters("exact"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Install packages for the matching workspaces"),
          letters("Install packages for the matching workspaces"),
          letters("STR"),
        ),
        new Names(70, letters("filter"), []),
        Values.Many,
      ),
    ),
    pinned(new ParamHelp(new Help(ANALYZE_INSTALL_ALL, ANALYZE_INSTALL_ALL, NOTHING), new Names(97, letters("analyze"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(ONLY_ADD_DEPENDENCIES, ONLY_ADD_DEPENDENCIES, NOTHING),
        new Names(null, letters("only-missing"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(ADD_THE_RESOLVED, ADD_THE_RESOLVED, letters("STR")),
        new Names(null, letters("catalog"), []),
        Values.OneOptional,
      ),
    ),
    pinned(new ParamHelp(new Help(letters("..."), letters("..."), letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const UPDATE_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_HEAD_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(ONLY_UPDATE_DEPENDENCIES, ONLY_UPDATE_DEPENDENCIES, NOTHING),
        new Names(112, letters("production"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(80, letters("prod"), []), Values.None)),
  ],
  SHARED_TAIL_PARAMS,
  [
    pinned(new ParamHelp(new Help(UPDATE_PACKAGES_TO, UPDATE_PACKAGES_TO, NOTHING), new Names(76, letters("latest"), []), Values.None)),
    pinned(
      new ParamHelp(new Help(SHOW_AN_INTERACTIVE, SHOW_AN_INTERACTIVE, NOTHING), new Names(105, letters("interactive"), []), Values.None),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Update packages for the matching workspaces"),
          letters("Update packages for the matching workspaces"),
          letters("STR"),
        ),
        new Names(70, letters("filter"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Update packages in all workspaces"), letters("Update packages in all workspaces"), NOTHING),
        new Names(114, letters("recursive"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Only update devDependencies"), letters("Only update devDependencies"), NOTHING),
        new Names(100, letters("dev"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(68, letters("development"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Don't update optionalDependencies"), letters("Don't update optionalDependencies"), NOTHING),
        new Names(null, letters("no-optional"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(ONLY_IS_ACCEPTED, ONLY_IS_ACCEPTED, letters("NUM")), new Names(null, letters("depth"), []), Values.One)),
    pinned(
      new ParamHelp(
        new Help(
          letters("Write exact versions to package.json instead of ^ or ~ ranges"),
          letters("Write exact versions to package.json instead of ^ or ~ ranges"),
          NOTHING,
        ),
        new Names(69, letters("exact"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(NAME_OR_PATTERN, NAME_OR_PATTERN, letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const PM_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(97, letters("all"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("trusted"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("hash"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Output in JSON format"), letters("Output in JSON format"), NOTHING),
        new Names(null, letters("json"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(A_PACKAGE_SPEC, A_PACKAGE_SPEC, letters("STR")), new Names(null, letters("diff"), []), Values.Many)),
    pinned(new ParamHelp(new Help(COMPARE_FILE_BYTES, COMPARE_FILE_BYTES, NOTHING), new Names(null, letters("raw"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Alias of --raw (bun pm diff)"), letters("Alias of --raw (bun pm diff)"), NOTHING),
        new Names(null, letters("unformatted"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(new Help(RENAME_SHORT_LOCALS, RENAME_SHORT_LOCALS, NOTHING), new Names(null, letters("unminify"), []), Values.None),
    ),
    pinned(
      new ParamHelp(new Help(ALSO_NORMALISE_SYNTAX, ALSO_NORMALISE_SYNTAX, NOTHING), new Names(null, letters("minify"), []), Values.None),
    ),
    pinned(new ParamHelp(new Help(SHOW_FILES_THAT, SHOW_FILES_THAT, NOTHING), new Names(119, letters("ignore-space"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(
          letters("Only list the files that differ (bun pm diff)"),
          letters("Only list the files that differ (bun pm diff)"),
          NOTHING,
        ),
        new Names(null, letters("name-only"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Show a per-file change summary instead of hunks (bun pm diff)"),
          letters("Show a per-file change summary instead of hunks (bun pm diff)"),
          NOTHING,
        ),
        new Names(null, letters("stat"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Lines of context around each change (bun pm diff, default 3)"),
          letters("Lines of context around each change (bun pm diff, default 3)"),
          letters("STR"),
        ),
        new Names(85, letters("unified"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(LIST_ONLY_THE_MATCHING_WORKSPACES, LIST_ONLY_THE_MATCHING_WORKSPACES, letters("STR")),
        new Names(70, letters("filter"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(LIST_ONLY_THE_PACKAGES_PULLED, LIST_ONLY_THE_PACKAGES_PULLED, NOTHING),
        new Names(68, letters("dev"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Also print author, description and homepage (bun pm licenses)"),
          letters("Also print author, description and homepage (bun pm licenses)"),
          NOTHING,
        ),
        new Names(null, letters("long"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("The directory the tarball will be saved in"),
          letters("The directory the tarball will be saved in"),
          letters("STR"),
        ),
        new Names(null, letters("destination"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("The filename of the tarball"), letters("The filename of the tarball"), letters("STR")),
        new Names(null, letters("filename"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Specify a custom compression level for gzip. Default is 9."),
          letters("Specify a custom compression level for gzip. Default is 9."),
          letters("STR"),
        ),
        new Names(null, letters("gzip-level"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Create a git commit and tag"), letters("Create a git commit and tag"), letters("BOOL")),
        new Names(null, letters("git-tag-version"), []),
        Values.One,
      ),
    ),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("no-git-tag-version"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Allow bumping to the same version"), letters("Allow bumping to the same version"), NOTHING),
        new Names(null, letters("allow-same-version"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Use the given message for the commit"), letters("Use the given message for the commit"), letters("STR")),
        new Names(109, letters("message"), []),
        Values.One,
      ),
    ),
    pinned(new ParamHelp(new Help(IDENTIFIER_TO_BE, IDENTIFIER_TO_BE, letters("STR")), new Names(null, letters("preid"), []), Values.One)),
    pinned(
      new ParamHelp(
        new Help(letters("Show only the first level of dependencies"), letters("Show only the first level of dependencies"), NOTHING),
        new Names(null, letters("top"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Maximum depth of the dependency tree to display"),
          letters("Maximum depth of the dependency tree to display"),
          letters("NUM"),
        ),
        new Names(null, letters("depth"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(REMOVE_CACHE_ENTRIES, REMOVE_CACHE_ENTRIES, letters("NUM")),
        new Names(null, letters("max-age"), []),
        Values.One,
      ),
    ),
    pinned(new ParamHelp(new Help(letters("..."), letters("..."), letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

/**
 * Flags in `PM_PARAMS` that only some `bun pm` subcommands accept. `parse` rejects them for every
 * other subcommand.
 */
const PM_SUBCOMMAND_FLAGS: Lasting<[Bytes, Lasting<Bytes[]>][]> = [
  [letters("cache"), [letters("--max-age")]],
  [letters("diff"), PM_SUBCOMMAND_FLAGS_TABLE],
  [letters("licenses"), PM_SUBCOMMAND_FLAGS_JSON_ETC],
  [letters("ls"), PM_SUBCOMMAND_FLAGS_ALL_ETC],
  [letters("pack"), PM_SUBCOMMAND_FLAGS_DESTINATION_ETC],
  [letters("pkg"), [letters("--json")]],
  [letters("trust"), [letters("--all")]],
  [letters("version"), PM_SUBCOMMAND_FLAGS_GIT_TAG_VERSION_ETC],
  [letters("view"), [letters("--json")]],
  [letters("why"), PM_SUBCOMMAND_FLAGS_TOP_ETC],
];

/** How `bun install`, `add`, `remove` and `update` treat a flag that belongs to npm, yarn or pnpm. */
const enum ForeignFlagKind {
  /** Means the same as this Bun flag, so it is rewritten to it. */
  AliasOf,
  /** Asks for something Bun always does, whatever its configuration, so the flag is ignored. */
  Satisfied,
}
type ForeignFlag = { readonly kind: ForeignFlagKind.AliasOf; readonly value: Bytes } | { readonly kind: ForeignFlagKind.Satisfied };

/**
 * An entry written as `--name=value` also matches `--name value`. A flag that isn't listed here
 * or in `IGNORED_FOREIGN_FLAGS`, and isn't one of Bun's own, is an error.
 */
const FOREIGN_FLAGS: Lasting<[Bytes, ForeignFlag][]> = [
  [letters("--save-dev"), { kind: ForeignFlagKind.AliasOf, value: letters("--dev") }],
  [letters("--save-exact"), { kind: ForeignFlagKind.AliasOf, value: letters("--exact") }],
  [letters("--save-optional"), { kind: ForeignFlagKind.AliasOf, value: letters("--optional") }],
  [letters("--save-peer"), { kind: ForeignFlagKind.AliasOf, value: letters("--peer") }],
  [letters("--save-catalog"), { kind: ForeignFlagKind.AliasOf, value: letters("--catalog") }],
  [letters("--location=global"), { kind: ForeignFlagKind.AliasOf, value: letters("--global") }],
  [letters("--no-optional"), { kind: ForeignFlagKind.AliasOf, value: letters("--omit=optional") }],
  [letters("--ignore-optional"), { kind: ForeignFlagKind.AliasOf, value: letters("--omit=optional") }],
  [letters("--only=prod"), { kind: ForeignFlagKind.AliasOf, value: letters("--omit=dev") }],
  [letters("--only=production"), { kind: ForeignFlagKind.AliasOf, value: letters("--omit=dev") }],
  [letters("--production=true"), { kind: ForeignFlagKind.AliasOf, value: letters("--production") }],
  [letters("--package-lock-only"), { kind: ForeignFlagKind.AliasOf, value: letters("--lockfile-only") }],
  [letters("--immutable"), { kind: ForeignFlagKind.AliasOf, value: letters("--frozen-lockfile") }],
  [letters("--shamefully-hoist"), { kind: ForeignFlagKind.AliasOf, value: letters("--linker=hoisted") }],
  [letters("--progress=false"), { kind: ForeignFlagKind.AliasOf, value: letters("--no-progress") }],
  [letters("--loglevel=silent"), { kind: ForeignFlagKind.AliasOf, value: letters("--silent") }],
  [letters("--loglevel=error"), { kind: ForeignFlagKind.AliasOf, value: letters("--quiet") }],
  [letters("--loglevel=warn"), { kind: ForeignFlagKind.AliasOf, value: letters("--quiet") }],
  [letters("--loglevel=notice"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--loglevel=http"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--loglevel=info"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--loglevel=verbose"), { kind: ForeignFlagKind.AliasOf, value: letters("--verbose") }],
  [letters("--loglevel=silly"), { kind: ForeignFlagKind.AliasOf, value: letters("--verbose") }],
  [letters("--no-audit"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--audit=false"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--no-fund"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--fund=false"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--no-update-notifier"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--update-notifier=false"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--legacy-peer-deps"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--ignore-engines"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--unsafe-perm"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--non-interactive"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--prefer-frozen-lockfile"), { kind: ForeignFlagKind.Satisfied }],
  [letters("--install-strategy=hoisted"), { kind: ForeignFlagKind.AliasOf, value: letters("--linker=hoisted") }],
  [letters("--install-strategy=linked"), { kind: ForeignFlagKind.AliasOf, value: letters("--linker=isolated") }],
  [letters("--node-linker=hoisted"), { kind: ForeignFlagKind.AliasOf, value: letters("--linker=hoisted") }],
  [letters("--node-linker=node-modules"), { kind: ForeignFlagKind.AliasOf, value: letters("--linker=hoisted") }],
  [letters("--node-linker=isolated"), { kind: ForeignFlagKind.AliasOf, value: letters("--linker=isolated") }],
  [letters("--node-linker=pnpm"), { kind: ForeignFlagKind.AliasOf, value: letters("--linker=isolated") }],
];

/**
 * Flags of npm, yarn and pnpm that Bun has no equivalent for. `bun install`, `add`, `remove`,
 * `update` and `bunx` skip them, like Bun 1.4 and earlier did, so scripts written for those tools
 * keep working.
 */
const IGNORED_FOREIGN_FLAGS: IgnoredLongFlags = new IgnoredLongFlags(IGNORED_FOREIGN_FLAGS_TABLE, IGNORED_FOREIGN_FLAGS_ALLOW_BUILD_ETC, [
  letters("config."),
]);

/**
 * Only `bunx` skips these. They are the flags of `npx` and `pnpm dlx`, and the flags of npm that
 * `bun add` has too.
 */
const IGNORED_NPX_FLAGS: IgnoredLongFlags = new IgnoredLongFlags(IGNORED_NPX_FLAGS_TABLE, IGNORED_NPX_FLAGS_NODE_ARG_ETC, []);

/** npm's one-letter flags that `bunx` doesn't have. */
const FOREIGN_SHORT_FLAGS: Bytes = bytesOf("acdfglqsyBDEHOPS?");

/** The ones that take a value. pnpm's `-w` takes none, so `bunx` only skips them as `-w=value`. */
const FOREIGN_SHORT_OPTIONS: Bytes = bytesOf("mwCL");

/**
 * `bun update` accepts these flags too, but there they select which dependencies to update, so no
 * entry in `FOREIGN_FLAGS` is rewritten to them for `bun update`.
 */
const UPDATE_FILTERS: Lasting<Bytes[]> = UPDATE_FILTERS_TABLE;

const ADD_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(letters('Add dependency to "devDependencies"'), letters('Add dependency to "devDependencies"'), NOTHING),
        new Names(100, letters("dev"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(68, letters("development"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters('Add dependency to "optionalDependencies"'), letters('Add dependency to "optionalDependencies"'), NOTHING),
        new Names(null, letters("optional"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters('Add dependency to "peerDependencies"'), letters('Add dependency to "peerDependencies"'), NOTHING),
        new Names(null, letters("peer"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(ADD_DEPENDENCY_TO, ADD_DEPENDENCY_TO, NOTHING), new Names(null, letters("save-prod"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Add the exact version instead of the ^range"), letters("Add the exact version instead of the ^range"), NOTHING),
        new Names(69, letters("exact"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(ADD_THE_PACKAGE, ADD_THE_PACKAGE, letters("STR")), new Names(70, letters("filter"), []), Values.Many)),
    pinned(
      new ParamHelp(
        new Help(RECURSIVELY_ANALYZE_INSTALL, RECURSIVELY_ANALYZE_INSTALL, NOTHING),
        new Names(97, letters("analyze"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(ONLY_ADD_DEPENDENCIES, ONLY_ADD_DEPENDENCIES, NOTHING),
        new Names(null, letters("only-missing"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(ADD_THE_RESOLVED, ADD_THE_RESOLVED, letters("STR")),
        new Names(null, letters("catalog"), []),
        Values.OneOptional,
      ),
    ),
    pinned(new ParamHelp(new Help(NAME_OR_NAME, NAME_OR_NAME, letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const REMOVE_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(new Help(REMOVE_THE_PACKAGE, REMOVE_THE_PACKAGE, letters("STR")), new Names(70, letters("filter"), []), Values.Many),
    ),
    pinned(new ParamHelp(new Help(NAME_OF_PACKAGE, NAME_OF_PACKAGE, letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const LINK_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  LINK_SHARED_PARAMS,
  [pinned(new ParamHelp(new Help(NAME_INSTALL_PACKAGE, NAME_INSTALL_PACKAGE, letters("POS")), new Names(null, null, []), Values.One))],
];

const UNLINK_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  LINK_SHARED_PARAMS,
  [pinned(new ParamHelp(new Help(NAME_UNINSTALL_PACKAGE, NAME_UNINSTALL_PACKAGE, letters("POS")), new Names(null, null, []), Values.One))],
];

const PATCH_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(
          letters('...                         "name" of the package to patch'),
          letters('...                         "name" of the package to patch'),
          letters("POS"),
        ),
        new Names(null, null, []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Install a package containing modifications in `dir`"),
          letters("Install a package containing modifications in `dir`"),
          NOTHING,
        ),
        new Names(null, letters("commit"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(new Help(THE_DIRECTORY_TO, THE_DIRECTORY_TO, letters("dir")), new Names(null, letters("patches-dir"), []), Values.One),
    ),
  ],
];

const PATCH_COMMIT_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(new ParamHelp(new Help(DIR_CONTAINING_CHANGES, DIR_CONTAINING_CHANGES, letters("POS")), new Names(null, null, []), Values.One)),
    pinned(
      new ParamHelp(
        new Help(letters("The directory to put the patch file"), letters("The directory to put the patch file"), letters("dir")),
        new Names(null, letters("patches-dir"), []),
        Values.One,
      ),
    ),
  ],
];

const OUTDATED_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(
          letters("Display outdated dependencies for each matching workspace"),
          letters("Display outdated dependencies for each matching workspace"),
          letters("STR"),
        ),
        new Names(70, letters("filter"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Check outdated packages in all workspaces"), letters("Check outdated packages in all workspaces"), NOTHING),
        new Names(114, letters("recursive"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(PACKAGE_PATTERNS_TO, PACKAGE_PATTERNS_TO, letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const AUDIT_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(new Help(CHECK_INSTALLED_PACKAGES, CHECK_INSTALLED_PACKAGES, letters("POS")), new Names(null, null, []), Values.One),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Output in JSON format"), letters("Output in JSON format"), NOTHING),
        new Names(null, letters("json"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(BYTES_ONLY_PRINT_ADVISORIES_WITH_SEV, BYTES_ONLY_PRINT_ADVISORIES_WITH_SEV_2, letters("STR")),
        new Names(null, letters("audit-level"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Ignore advisories by GHSA or numeric advisory ID (repeatable)"),
          letters("Ignore advisories by GHSA or numeric advisory ID (repeatable)"),
          letters("STR"),
        ),
        new Names(null, letters("ignore"), []),
        Values.Many,
      ),
    ),
    pinned(new ParamHelp(new Help(ALSO_APPLY_FIXES, ALSO_APPLY_FIXES, NOTHING), new Names(76, letters("latest"), []), Values.None)),
  ],
];

const AUDIT_HELP_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(BYTES_ONLY_PRINT_ADVISORIES_WITH_SEV, BYTES_ONLY_PRINT_ADVISORIES_WITH_SEV_2, letters("STR")),
      new Names(null, letters("audit-level"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SKIP_PACKAGES_THAT_ARE_ONLY_NEEDED_BY_DEVDEPENDENCIES, SKIP_PACKAGES_THAT_ARE_ONLY_NEEDED_BY_DEVDEPENDENCIES, NOTHING),
      new Names(112, letters("production"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(SKIP_PACKAGES_THAT_ARE_ONLY_NEEDED_BY_THE, SKIP_PACKAGES_THAT_ARE_ONLY_NEEDED_BY_THE, letters("dev|optional|peer")),
      new Names(null, letters("omit"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Ignore advisories by GHSA or numeric advisory ID (repeatable)"),
        letters("Ignore advisories by GHSA or numeric advisory ID (repeatable)"),
        letters("STR"),
      ),
      new Names(null, letters("ignore"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Output in JSON format"), letters("Output in JSON format"), NOTHING),
      new Names(null, letters("json"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(SHOW_WHAT_BUN, SHOW_WHAT_BUN, NOTHING), new Names(null, letters("dry-run"), []), Values.None)),
  pinned(new ParamHelp(new Help(ALSO_APPLY_FIXES, ALSO_APPLY_FIXES, NOTHING), new Names(76, letters("latest"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(letters("Set a specific cwd"), letters("Set a specific cwd"), letters("STR")),
      new Names(null, letters("cwd"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Print this help menu"), letters("Print this help menu"), NOTHING),
      new Names(104, letters("help"), []),
      Values.None,
    ),
  ),
];

const INFO_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(new ParamHelp(new Help(PACKAGE_NAME_OR, PACKAGE_NAME_OR, letters("POS")), new Names(null, null, []), Values.One)),
    pinned(
      new ParamHelp(
        new Help(letters("Output in JSON format"), letters("Output in JSON format"), NOTHING),
        new Names(null, letters("json"), []),
        Values.None,
      ),
    ),
  ],
];

const PACK_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(
          letters("The directory the tarball will be saved in"),
          letters("The directory the tarball will be saved in"),
          letters("STR"),
        ),
        new Names(null, letters("destination"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("The filename of the tarball"), letters("The filename of the tarball"), letters("STR")),
        new Names(null, letters("filename"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Specify a custom compression level for gzip. Default is 9."),
          letters("Specify a custom compression level for gzip. Default is 9."),
          letters("STR"),
        ),
        new Names(null, letters("gzip-level"), []),
        Values.One,
      ),
    ),
    pinned(new ParamHelp(new Help(letters("..."), letters("..."), letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const PUBLISH_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(
        new Help(
          letters("...                              Package tarball to publish"),
          letters("...                              Package tarball to publish"),
          letters("POS"),
        ),
        new Names(null, null, []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters("Set access level for scoped packages"), letters("Set access level for scoped packages"), letters("STR")),
        new Names(null, letters("access"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(letters('Tag the release. Default is "latest"'), letters('Tag the release. Default is "latest"'), letters("STR")),
        new Names(null, letters("tag"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Provide a one-time password for authentication"),
          letters("Provide a one-time password for authentication"),
          letters("STR"),
        ),
        new Names(null, letters("otp"), []),
        Values.One,
      ),
    ),
    pinned(
      new ParamHelp(new Help(SPECIFY_THE_TYPE, SPECIFY_THE_TYPE, letters("STR")), new Names(null, letters("auth-type"), []), Values.One),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Specify a custom compression level for gzip. Default is 9."),
          letters("Specify a custom compression level for gzip. Default is 9."),
          letters("STR"),
        ),
        new Names(null, letters("gzip-level"), []),
        Values.One,
      ),
    ),
    pinned(new ParamHelp(new Help(DON_T_EXIT, DON_T_EXIT, NOTHING), new Names(null, letters("tolerate-republish"), []), Values.None)),
    pinned(
      new ParamHelp(
        new Help(letters("Publish each matching workspace package"), letters("Publish each matching workspace package"), letters("STR")),
        new Names(70, letters("filter"), []),
        Values.Many,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(PUBLISH_EVERY_WORKSPACE, PUBLISH_EVERY_WORKSPACE, NOTHING),
        new Names(114, letters("recursive"), []),
        Values.None,
      ),
    ),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("provenance"), []), Values.OneOptional)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, letters("no-provenance"), []), Values.None)),
    pinned(new ParamHelp(new Help(NOTHING, NOTHING, letters("STR")), new Names(null, letters("provenance-file"), []), Values.One)),
  ],
];

const WHY_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(new ParamHelp(new Help(PACKAGE_NAME_TO, PACKAGE_NAME_TO, letters("POS")), new Names(null, null, []), Values.One)),
    pinned(
      new ParamHelp(
        new Help(
          letters("Show only the top dependency tree instead of nested ones"),
          letters("Show only the top dependency tree instead of nested ones"),
          NOTHING,
        ),
        new Names(null, letters("top"), []),
        Values.None,
      ),
    ),
    pinned(
      new ParamHelp(
        new Help(
          letters("Maximum depth of the dependency tree to display"),
          letters("Maximum depth of the dependency tree to display"),
          letters("NUM"),
        ),
        new Names(null, letters("depth"), []),
        Values.One,
      ),
    ),
  ],
];

const DEDUPE_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(new Help(EXIT_WITH_CODE_IF_THE, EXIT_WITH_CODE_IF_THE, NOTHING), new Names(null, letters("check"), []), Values.None),
    ),
    pinned(new ParamHelp(new Help(letters("..."), letters("..."), letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const DEDUPE_HELP_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(new Help(EXIT_WITH_CODE_IF_THE, EXIT_WITH_CODE_IF_THE, NOTHING), new Names(null, letters("check"), []), Values.None),
  ),
  pinned(new ParamHelp(new Help(PRINT_THE_DUPLICATE, PRINT_THE_DUPLICATE, NOTHING), new Names(null, letters("dry-run"), []), Values.None)),
  pinned(
    new ParamHelp(
      new Help(letters("Rewrite bun.lock without installing"), letters("Rewrite bun.lock without installing"), NOTHING),
      new Names(null, letters("lockfile-only"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new Help(FAIL_INSTEAD_OF, FAIL_INSTEAD_OF, NOTHING), new Names(null, letters("frozen-lockfile"), []), Values.None)),
  pinned(new ParamHelp(new Help(INSTALL_WITH_THE, INSTALL_WITH_THE, letters("STR")), new Names(null, letters("linker"), []), Values.One)),
  pinned(
    new ParamHelp(
      new Help(letters("Don't log anything"), letters("Don't log anything"), NOTHING),
      new Names(null, letters("silent"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set a specific cwd"), letters("Set a specific cwd"), letters("STR")),
      new Names(null, letters("cwd"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Print this help menu"), letters("Print this help menu"), NOTHING),
      new Names(104, letters("help"), []),
      Values.None,
    ),
  ),
];

const PRUNE_PARAMS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  SHARED_PARAMS,
  [
    pinned(
      new ParamHelp(new Help(EXIT_WITH_CODE_IF_NODE, EXIT_WITH_CODE_IF_NODE, NOTHING), new Names(null, letters("check"), []), Values.None),
    ),
    pinned(new ParamHelp(new Help(ONLY_PRUNE_THE, ONLY_PRUNE_THE, letters("STR")), new Names(70, letters("filter"), []), Values.Many)),
    pinned(new ParamHelp(new Help(letters("..."), letters("..."), letters("POS")), new Names(null, null, []), Values.One)),
  ],
];

const PRUNE_HELP_PARAMS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new Help(BYTES_ALSO_REMOVE_PACKAGES_THAT_ARE_20, BYTES_ALSO_REMOVE_PACKAGES_THAT_ARE_20, NOTHING),
      new Names(112, letters("production"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(BYTES_ALSO_REMOVE_PACKAGES_THAT_ARE_2, BYTES_ALSO_REMOVE_PACKAGES_THAT_ARE_2, letters("dev|optional|peer")),
      new Names(null, letters("omit"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(new Help(EXIT_WITH_CODE_IF_NODE, EXIT_WITH_CODE_IF_NODE, NOTHING), new Names(null, letters("check"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Print what would be removed without deleting anything"),
        letters("Print what would be removed without deleting anything"),
        NOTHING,
      ),
      new Names(null, letters("dry-run"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Prune for a different operating system than the current one"),
        letters("Prune for a different operating system than the current one"),
        letters("STR"),
      ),
      new Names(null, letters("os"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Prune for a different CPU architecture than the current one"),
        letters("Prune for a different CPU architecture than the current one"),
        letters("STR"),
      ),
      new Names(null, letters("cpu"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(
        letters("Prune for a different libc than the current one"),
        letters("Prune for a different libc than the current one"),
        letters("STR"),
      ),
      new Names(null, letters("libc"), []),
      Values.Many,
    ),
  ),
  pinned(new ParamHelp(new Help(LINKER_TO_ASSUME, LINKER_TO_ASSUME, letters("STR")), new Names(null, letters("linker"), []), Values.One)),
  pinned(new ParamHelp(new Help(ONLY_PRUNE_THE, ONLY_PRUNE_THE, letters("STR")), new Names(70, letters("filter"), []), Values.Many)),
  pinned(
    new ParamHelp(
      new Help(letters("Don't log anything"), letters("Don't log anything"), NOTHING),
      new Names(null, letters("silent"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Set a specific cwd"), letters("Set a specific cwd"), letters("STR")),
      new Names(null, letters("cwd"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new Help(letters("Print this help menu"), letters("Print this help menu"), NOTHING),
      new Names(104, letters("help"), []),
      Values.None,
    ),
  ),
];

export class CommandLineArguments implements Value {
  constructor(
    public cacheDir: Bytes | null,
    public global: boolean,
    public config: Bytes | null,
    public networkConcurrency: u16 | null,
    public backend: Method | null,
    public analyze: boolean,
    public onlyMissing: boolean,
    public addCatalog: Bytes | null,
    public positionals: Lasting<Bytes[]>,
    public yarn: boolean,
    public production: boolean,
    public frozenLockfile: boolean,
    public noSave: boolean,
    public dryRun: boolean,
    public check_: boolean,
    public force: boolean,
    public noCache: boolean,
    public logLevel: LogLevel,
    public noProgress: boolean,
    public noVerify: boolean,
    public offline: boolean,
    public preferOffline: boolean,
    public ignoreScripts: boolean,
    public trusted: boolean,
    public noSummary: boolean,
    public latest: boolean,
    public interactive: boolean,
    public jsonOutput: boolean,
    public recursive: boolean,
    public filters: Lasting<Bytes[]>,
    public updateGroups: UpdateGroups,
    public packDestination: Bytes,
    public packFilename: Bytes,
    public packGzipLevel: Bytes | null,
    public dependencyGroup: DependencyGroup,
    /**
     * True if `--dev`, `--optional`, `--peer` or `--save-prod` was passed. An entry that's in
     * another group then moves.
     */
    public namesGroup: boolean,
    public omit: Omit | null,
    public exact: boolean,
    public concurrentScripts: usize | null,
    public patch: PatchOpts,
    public registry: Bytes,
    readonly publishConfig: Inline<Pinned<PublishConfig>>,
    public tolerateRepublish: boolean,
    public ca: Lasting<Bytes[]>,
    public caFileName: Bytes,
    public saveTextLockfile: boolean | null,
    public lockfileOnly: boolean,
    public nodeLinker: NodeLinker | null,
    public minimumReleaseAgeMs: number | null,
    /** As typed. Each value is a comma-separated list. */
    public minimumReleaseAgeExcludes: Lasting<Bytes[]>,
    public noGitTagVersion: boolean,
    public allowSameVersion: boolean,
    public preid: Bytes,
    public message: Bytes | null,
    public topOnly: boolean,
    /** Also `bun update --depth 0`. */
    public depth: usize | null,
    public all: boolean,
    public trustedOnly: boolean,
    public devOnly: boolean,
    public long: boolean,
    readonly diffArgs: Inline<Pinned<Vec<Bytes>>>,
    public diffNameOnly: boolean,
    public diffRaw: boolean,
    /** The subcommand only needs registry configuration; a missing package.json is not an error. */
    public noProjectOk: boolean,
    public diffUnminify: boolean,
    public diffMinify: boolean,
    public diffIgnoreSpace: boolean,
    public diffStat: boolean,
    public diffContext: usize | null,
    public cacheMaxAgeDays: u32 | null,
    public auditLevel: AuditLevel | null,
    public auditIgnoreList: Lasting<Bytes[]>,
    public cpu: Architecture | null,
    public os: OperatingSystem | null,
    public libc: Libc | null,
    public envFiles: Lasting<Bytes[]>,
    public noEnvFile: boolean,
  ) {}

  static default(): CommandLineArguments {
    "use inline";
    return new CommandLineArguments(
      /* cacheDir */ null,
      /* global */ false,
      /* config */ null,
      /* networkConcurrency */ null,
      /* backend */ null,
      /* analyze */ false,
      /* onlyMissing */ false,
      /* addCatalog */ null,
      /* positionals */ [],
      /* yarn */ false,
      /* production */ false,
      /* frozenLockfile */ false,
      /* noSave */ false,
      /* dryRun */ false,
      /* check_ */ false,
      /* force */ false,
      /* noCache */ false,
      LogLevel.Default,
      /* noProgress */ false,
      /* noVerify */ false,
      /* offline */ false,
      /* preferOffline */ false,
      /* ignoreScripts */ false,
      /* trusted */ false,
      /* noSummary */ false,
      /* latest */ false,
      /* interactive */ false,
      /* jsonOutput */ false,
      /* recursive */ false,
      /* filters */ [],
      UpdateGroups.default(),
      /* packDestination */ NOTHING,
      /* packFilename */ NOTHING,
      /* packGzipLevel */ null,
      DependencyGroup.default(),
      /* namesGroup */ false,
      /* omit */ null,
      /* exact */ false,
      /* concurrentScripts */ null,
      patchOptsDefault(),
      /* registry */ NOTHING,
      PublishConfig.default(),
      /* tolerateRepublish */ false,
      /* ca */ [],
      /* caFileName */ NOTHING,
      /* saveTextLockfile */ null,
      /* lockfileOnly */ false,
      /* nodeLinker */ null,
      /* minimumReleaseAgeMs */ null,
      /* minimumReleaseAgeExcludes */ [],
      /* noGitTagVersion */ false,
      /* allowSameVersion */ false,
      /* preid */ NOTHING,
      /* message */ null,
      /* topOnly */ false,
      /* depth */ null,
      /* all */ false,
      /* trustedOnly */ false,
      /* devOnly */ false,
      /* long */ false,
      /* diffArgs */ new Vec<Bytes>(),
      /* diffNameOnly */ false,
      /* diffRaw */ false,
      /* noProjectOk */ false,
      /* diffUnminify */ false,
      /* diffMinify */ false,
      /* diffIgnoreSpace */ false,
      /* diffStat */ false,
      /* diffContext */ null,
      /* cacheMaxAgeDays */ null,
      /* auditLevel */ null,
      /* auditIgnoreList */ [],
      /* cpu */ null,
      /* os */ null,
      /* libc */ null,
      /* envFiles */ [],
      /* noEnvFile */ false,
    );
  }

  static printHelp(subcommand: Subcommand): void {
    // the output of --help uses the following syntax highlighting
    // template: <b>Usage<r>: <b><green>bun <command><r> <cyan>[flags]<r> <blue>[arguments]<r>
    // use [foo] for multiple arguments or flags for foo.
    // use <bar> to emphasize 'bar'
    let introText: string;
    let params: Lasting<Lasting<Pinned<ParamHelp>[]>[]>;
    let outroText: string;
    switch (subcommand) {
      case Subcommand.Install:
        //bun.com/docs/cli/install<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun install<r> <cyan>[flags]<r> <blue>\\<name\\><r><d>@\\<version\\><r>\n<b>Alias<r>: <b><green>bun i<r>\n\n  Install the dependencies listed in package.json.\n\n<b>Flags:<r>";
        params = INSTALL_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Install the dependencies for the current project<r>\n  <b><green>bun install<r>\n\n  <d>Skip devDependencies<r>\n  <b><green>bun install<r> <cyan>--production<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/install<r>.\n";
        break;
      case Subcommand.Update:
        //bun.com/docs/cli/update<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun update<r> <cyan>[flags]<r> <blue>\\<name\\><r><d>@\\<version\\><r>\n<b>Alias<r>: <b><green>bun up<r>\n\n  Update dependencies to their most recent versions within the version range in package.json.\n\n<b>Flags:<r>";
        params = UPDATE_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Update all dependencies:<r>\n  <b><green>bun update<r>\n\n  <d>Update all dependencies to latest:<r>\n  <b><green>bun update<r> <cyan>--latest<r>\n\n  <d>Interactive update (select packages to update):<r>\n  <b><green>bun update<r> <cyan>-i<r>\n\n  <d>Update specific packages:<r>\n  <b><green>bun update<r> <blue>zod jquery@3<r>\n\n  <d>Update every @types package, or everything except webpack:<r>\n  <b><green>bun update<r> <blue>'@types/*'<r>\n  <b><green>bun update<r> <blue>'!webpack'<r>\n\n  <d>Only update devDependencies:<r>\n  <b><green>bun update<r> <cyan>--dev<r>\n\n  <d>Only update dependencies and optionalDependencies:<r>\n  <b><green>bun update<r> <cyan>--prod<r>\n\n  <d>Only update direct dependencies, keep transitive dependencies locked:<r>\n  <b><green>bun update<r> <cyan>--depth 0<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/update<r>.\n";
        break;
      case Subcommand.Patch:
        //bun.com/docs/install/patch<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun patch<r> <cyan>[flags or options]<r> <blue>\\<package\\><r><d>@\\<version\\><r>\n\n  Prepare a package for patching, or generate and save a patch.\n\n<b>Flags:<r>";
        params = PATCH_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Prepare jquery for patching<r>\n  <b><green>bun patch jquery<r>\n\n  <d>Generate a patch file for changes made to jquery<r>\n  <b><green>bun patch --commit 'node_modules/jquery'<r>\n\n  <d>Generate a patch file in a custom directory for changes made to jquery<r>\n  <b><green>bun patch --patches-dir 'my-patches' 'node_modules/jquery'<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/install/patch<r>.\n";
        break;
      case Subcommand.PatchCommit:
        //bun.com/docs/install/patch<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun patch-commit<r> <cyan>[flags or options]<r> <blue>\\<directory\\><r>\n\n  Generate a patch out of a directory and save it. This is equivalent to <b><green>bun patch --commit<r>.\n\n<b>Flags:<r>";
        params = PATCH_COMMIT_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Generate a patch in the default \"./patches\" directory for changes in \"./node_modules/jquery\"<r>\n  <b><green>bun patch-commit 'node_modules/jquery'<r>\n\n  <d>Generate a patch in a custom directory (\"./my-patches\")<r>\n  <b><green>bun patch-commit --patches-dir 'my-patches' 'node_modules/jquery'<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/install/patch<r>.\n";
        break;
      case Subcommand.Pm:
        packageManagerCommandPrintHelp();
        return;
      case Subcommand.Add:
        //bun.com/docs/cli/add<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun add<r> <cyan>[flags]<r> <blue>\\<package\\><r><d>\\<@version\\><r>\n<b>Alias<r>: <b><green>bun a<r>\n\n  Add a new dependency to package.json and install it.\n\n<b>Flags:<r>";
        params = ADD_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Add a dependency from the npm registry<r>\n  <b><green>bun add<r> <blue>zod<r>\n  <b><green>bun add<r> <blue>zod@next<r>\n  <b><green>bun add<r> <blue>zod@3.0.0<r>\n\n  <d>Add a dev, optional, or peer dependency <r>\n  <b><green>bun add<r> <cyan>-d<r> <blue>typescript<r>\n  <b><green>bun add<r> <cyan>--optional<r> <blue>lodash<r>\n  <b><green>bun add<r> <cyan>--peer<r> <blue>esbuild<r>\n\n  <d>Add a dependency to a specific workspace in a monorepo<r>\n  <b><green>bun add<r> <blue>zod<r> <cyan>--filter<r> <blue>api<r>\n\n  <d>Add to the workspace catalog instead of pinning a version<r>\n  <b><green>bun add<r> <cyan>--catalog<r> <blue>react<r>\n  <b><green>bun add<r> <cyan>--catalog=testing<r> <blue>vitest<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/add<r>.\n";
        break;
      case Subcommand.Remove:
        //bun.com/docs/cli/remove<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun remove<r> <cyan>[flags]<r> <blue>[\\<packages\\>]<r>\n<b>Alias<r>: <b><green>bun r<r>\n\n  Remove a package from package.json and uninstall from node_modules.\n\n<b>Flags:<r>";
        params = REMOVE_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Remove a dependency<r>\n  <b><green>bun remove<r> <blue>ts-node<r>\n\n  <d>Remove a dependency from a specific workspace in a monorepo<r>\n  <b><green>bun remove<r> <blue>zod<r> <cyan>--filter<r> <blue>api<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/remove<r>.\n";
        break;
      case Subcommand.Link:
        //bun.com/docs/cli/link<r>.
        introText =
          '\n<b>Usage<r>: <b><green>bun link<r> <cyan>[flags]<r> <blue>[\\<packages\\>]<r>\n\n  Register a local directory as a "linkable" package, or link a "linkable" package to the current project.\n\n<b>Flags:<r>';
        params = LINK_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Register the current directory as a linkable package.<r>\n  <d>Directory should contain a package.json.<r>\n  <b><green>bun link<r>\n\n  <d>Link a previously-registered linkable package into the current project's node_modules.<r>\n  <b><green>bun link<r> <blue>\\<package\\><r>\n\n  <d>Also add it to the current project's package.json as a link: dependency.<r>\n  <b><green>bun link<r> <cyan>--save<r> <blue>\\<package\\><r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/link<r>.\n";
        break;
      case Subcommand.Unlink:
        //bun.com/docs/cli/unlink<r>.
        introText =
          '\n<b>Usage<r>: <b><green>bun unlink<r> <cyan>[flags]<r>\n\n  Unregister the current directory as a "linkable" package.\n\n<b>Flags:<r>';
        params = UNLINK_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Unregister the current directory as a linkable package.<r>\n  <b><green>bun unlink<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/unlink<r>.\n";
        break;
      case Subcommand.Outdated:
        //bun.com/docs/cli/outdated<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun outdated<r> <cyan>[flags]<r> <blue>[filter]<r>\n\n  Display outdated dependencies for each matching workspace.\n\n<b>Flags:<r>";
        params = OUTDATED_PARAMS;
        outroText =
          '\n\n<b>Examples:<r>\n  <d>Display outdated dependencies in the current workspace.<r>\n  <b><green>bun outdated<r>\n\n  <d>Use --filter to include more than one workspace.<r>\n  <b><green>bun outdated<r> <cyan>--filter="*"<r>\n  <b><green>bun outdated<r> <cyan>--filter="./app/*"<r>\n  <b><green>bun outdated<r> <cyan>--filter="!frontend"<r>\n\n  <d>Filter dependencies with name patterns.<r>\n  <b><green>bun outdated<r> <blue>jquery<r>\n  <b><green>bun outdated<r> <blue>"is-*"<r>\n  <b><green>bun outdated<r> <blue>"!is-even"<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/outdated<r>.\n';
        break;
      case Subcommand.Pack:
        //bun.com/docs/cli/pm#pack<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun pm pack<r> <cyan>[flags]<r>\n\n  Create a tarball for the current project.\n\n<b>Flags:<r>";
        params = PACK_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <b><green>bun pm pack<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/pm#pack<r>.\n";
        break;
      case Subcommand.Publish:
        //bun.com/docs/cli/publish<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun publish<r> <cyan>[flags]<r> <blue>[dist]<r>\n\n  Publish a package to the npm registry.\n\n<b>Flags:<r>";
        params = PUBLISH_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Display files that would be published, without publishing to the registry.<r>\n  <b><green>bun publish<r> <cyan>--dry-run<r>\n\n  <d>Publish the current package with public access.<r>\n  <b><green>bun publish<r> <cyan>--access public<r>\n\n  <d>Publish a pre-existing package tarball with tag 'next'.<r>\n  <b><green>bun publish<r> <cyan>--tag next<r> <blue>./path/to/tarball.tgz<r>\n\n  <d>Publish without failing when republishing over an existing version.<r>\n  <b><green>bun publish<r> <cyan>--tolerate-republish<r>\n\n  <d>Publish every workspace package that is not on the registry yet, dependencies first.<r>\n  <b><green>bun publish<r> <cyan>--recursive<r>\n\n  <d>Publish only the matching workspace packages.<r>\n  <b><green>bun publish<r> <cyan>--filter '@scope/*'<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/publish<r>.\n";
        break;
      case Subcommand.Audit:
        //bun.com/docs/install/audit<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun audit<r> <cyan>[flags]<r>\n\n  Check installed packages for vulnerabilities.\n  <b><green>bun audit fix<r> upgrades vulnerable packages to the lowest safe version that still satisfies every dependent's range.\n\n<b>Flags:<r>";
        params = [AUDIT_HELP_PARAMS];
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Check the current project's packages for vulnerabilities.<r>\n  <b><green>bun audit<r>\n\n  <d>Output package vulnerabilities in JSON format.<r>\n  <b><green>bun audit --json<r>\n\n  <d>Upgrade vulnerable packages in bun.lock and node_modules; package.json is only changed when an exact pin has to be bumped.<r>\n  <b><green>bun audit fix<r>\n\n  <d>Show what bun audit fix would change without changing anything.<r>\n  <b><green>bun audit fix --dry-run<r>\n\n  <d>Also apply fixes that your package.json ranges exclude, rewriting those ranges.<r>\n  <b><green>bun audit fix --latest<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/install/audit<r>.\n";
        break;
      case Subcommand.Info:
        //bun.com/docs/cli/info<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun info<r> <cyan>[flags]<r> <blue>\\<package\\><r><d>[@\\<version\\>]<r> <d>[\\<property\\>...]<r>\n\n  View package metadata from the registry.\n\n<b>Flags:<r>";
        params = INFO_PARAMS;
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Display metadata for the 'react' package<r>\n  <b><green>bun info<r> <blue>react<r>\n\n  <d>Display a specific version of a package<r>\n  <b><green>bun info<r> <blue>react@18.0.0<r>\n\n  <d>Display properties (npm view path syntax)<r>\n  <b><green>bun info<r> <blue>react<r> version license\n  <b><green>bun info<r> <blue>react<r> maintainers.name dist-tags.latest\n\n  <d>Display a specific property in JSON format<r>\n  <b><green>bun info<r> <blue>react<r> version <cyan>--json<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/info<r>.\n";
        break;
      case Subcommand.Why:
        //bun.com/docs/cli/why<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun why<r> <cyan>[flags]<r> <blue>\\<package\\><r>\n\n  Explain why a package is installed.\n\n<b>Flags:<r>";
        params = WHY_PARAMS;
        outroText =
          '\n\n<b>Examples:<r>\n  <d>$<r> <b><green>bun why<r> <blue>react<r>\n  <d>$<r> <b><green>bun why<r> <blue>"@types/*"<r> <cyan>--depth<r> <blue>2<r>\n  <d>$<r> <b><green>bun why<r> <blue>"*-lodash"<r> <cyan>--top<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/cli/why<r>.\n';
        break;
      case Subcommand.Dedupe:
        //bun.com/docs/pm/cli/dedupe<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun dedupe<r> <cyan>[flags]<r>\n\n  Remove duplicate versions from bun.lock by re-resolving dependency ranges onto versions that are already in the lockfile, then install.\n\n<b>Flags:<r>";
        params = [DEDUPE_HELP_PARAMS];
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Remove duplicate versions and install<r>\n  <b><green>bun dedupe<r>\n\n  <d>Only report removable duplicates; exit code 1 if there are any (for CI)<r>\n  <b><green>bun dedupe<r> <cyan>--check<r>\n\n  <d>Show what would be removed without changing anything<r>\n  <b><green>bun dedupe<r> <cyan>--dry-run<r>\n\n  <d>Rewrite bun.lock without installing<r>\n  <b><green>bun dedupe<r> <cyan>--lockfile-only<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/pm/cli/dedupe<r>.\n";
        break;
      default:
        //bun.com/docs/pm/cli/prune<r>.
        introText =
          "\n<b>Usage<r>: <b><green>bun prune<r> <cyan>[flags]<r>\n\n  Remove packages from node_modules that are not in bun.lock. With <cyan>--production<r>, also remove packages that are only needed by devDependencies.\n\n<b>Flags:<r>";
        params = [PRUNE_HELP_PARAMS];
        outroText =
          "\n\n<b>Examples:<r>\n  <d>Remove packages that are not in bun.lock from node_modules<r>\n  <b><green>bun prune<r>\n\n  <d>Also remove devDependencies, e.g. after the build step in a Dockerfile<r>\n  <b><green>bun prune<r> <cyan>--production<r>\n\n  <d>Show what would be removed without deleting anything<r>\n  <b><green>bun prune<r> <cyan>--dry-run<r>\n\n  <d>Only report what would be removed; exit code 1 if there is anything (for CI)<r>\n  <b><green>bun prune<r> <cyan>--check<r>\n\n  <d>Only prune what the app workspace no longer needs<r>\n  <b><green>bun prune<r> <cyan>--production --filter app<r>\n\nFull documentation is available at <magenta>https://bun.com/docs/pm/cli/prune<r>.\n";
        break;
    }
    prettyHelp(introText);
    const all = pinned(new Vec<Pinned<ParamHelp>>());
    for (const param of params) {
      for (const item of param) all.push(item.clone());
    }
    simpleHelp(all.all());
    prettyHelp(outroText);
    flush();
  }

  /**
   * `bun run` runs `bun x` where a script says `npx`, so `bunx` skips the flags of the other
   * package managers, and Bun's own flags without a value. Returns `null` if `arg` is neither.
   * Otherwise returns whether `next`, the argument after `arg`, is its value.
   */
  static bunxSkipsFlag(arg: Bytes, next: Bytes): boolean | null {
    const nameEnd = indexOfCharUsize(arg, ch("=")) ?? arg.length;
    const hasValue = nameEnd < arg.length;
    const name = stripPrefix(cut(arg, 0, nameEnd), "--");
    let valueIsNextArg: boolean;
    if (name !== null) {
      // These choose a registry, its certificates or its credentials.
      const setting = stripPrefix(name, "config.") ?? name;
      if (
        isText(setting, "userconfig") ||
        isText(setting, "globalconfig") ||
        isText(setting, "npmrc-auth-file") ||
        isText(setting, "use-yarnrc") ||
        isText(setting, "replace-registry-host") ||
        isText(setting, "pnpr-server") ||
        isText(setting, "ca") ||
        isText(setting, "cafile") ||
        startsWithText(setting, "//") ||
        endsWithText(setting, ":registry")
      )
        return null;
      const isOwnFlag = (name: Bytes): boolean => {
        let found: boolean = false;
        outer: for (const part of ADD_PARAMS) {
          for (const item of part) {
            if (item.takesValue === Values.None && item.names.matchesLong(name)) {
              found = true;
              break outer;
            }
          }
        }
        return found;
      };
      const valueIsNextArg2 = IGNORED_NPX_FLAGS.valueIsNextArg(name, next, isOwnFlag);
      const x = valueIsNextArg2 ?? IGNORED_FOREIGN_FLAGS.valueIsNextArg(name, next, isOwnFlag) ?? (!(isOwnFlag(name) && !hasValue) && null);
      if (x === null) return null;
      valueIsNextArg = x;
    } else {
      const letters = stripPrefix(cut(arg, 0, nameEnd), "-");
      if (letters === null) return null;
      done2: {
        if (letters.length === 1) {
          const letter = letters[0];
          if (hasValue && containsChar(FOREIGN_SHORT_OPTIONS, letter)) {
            // `-dd`, `-yq`
            valueIsNextArg = false;
            break done2;
          }
        }
        if (letters.length !== 0 && letters.every(x => containsChar(FOREIGN_SHORT_FLAGS, x))) valueIsNextArg = false;
        else return null;
      }
    }
    // Its value is a flag for node.
    return (valueIsNextArg || isText(arg, "--node-arg")) && !hasValue;
  }

  static parse(subcommand: Subcommand): Pinned<CommandLineArguments> | ThrownInstallErrorError {
    setIsVerbose(isVerbose());
    Linker.ensureUmask();
    let table: Lasting<Lasting<Pinned<ParamHelp>[]>[]>;
    switch (subcommand) {
      case Subcommand.Install:
        table = INSTALL_PARAMS;
        break;
      case Subcommand.Update:
        table = UPDATE_PARAMS;
        break;
      case Subcommand.Pm:
        table = PM_PARAMS;
        break;
      case Subcommand.Add:
        table = ADD_PARAMS;
        break;
      case Subcommand.Remove:
        table = REMOVE_PARAMS;
        break;
      case Subcommand.Link:
        table = LINK_PARAMS;
        break;
      case Subcommand.Unlink:
        table = UNLINK_PARAMS;
        break;
      case Subcommand.Patch:
        table = PATCH_PARAMS;
        break;
      case Subcommand.PatchCommit:
        table = PATCH_COMMIT_PARAMS;
        break;
      case Subcommand.Outdated:
        table = OUTDATED_PARAMS;
        break;
      case Subcommand.Pack:
        table = PACK_PARAMS;
        break;
      case Subcommand.Publish:
        table = PUBLISH_PARAMS;
        break;
      case Subcommand.Why:
        table = WHY_PARAMS;
        break;
      case Subcommand.Dedupe:
        table = DEDUPE_PARAMS;
        break;
      case Subcommand.Prune:
        table = PRUNE_PARAMS;
        break;
      case Subcommand.Audit:
        table = AUDIT_PARAMS;
        break;
      default:
        table = INFO_PARAMS;
        break;
    }
    // `clap::parse` caches what it builds from a table, keyed by the table's address.
    const all = pinned(new Vec<Pinned<ParamHelp>>());
    for (const item of table) {
      for (const item2 of item) all.push(item2.clone());
    }
    const params = all.all();
    const foreignFlags: Lasting<[Bytes, ForeignFlag][]> =
      subcommand === Subcommand.Install ||
      subcommand === Subcommand.Add ||
      subcommand === Subcommand.Remove ||
      subcommand === Subcommand.Update
        ? FOREIGN_FLAGS
        : [];
    // A foreign flag is skipped if the command has its own flag of that name, and an alias only
    // applies if the command accepts the Bun flag it maps to.
    const rewrites = pinned(new Vec<[Bytes, Bytes]>());
    for (const foreignFlag of foreignFlags) {
      const flag = foreignFlag[0];
      const name = cut(flag, 2);
      if (!!params.some(x => x.names.matchesLong(name))) continue;
      const [foreignFlagFlag, kind] = foreignFlag;
      let bytes: [Bytes, Bytes] | null;
      if (kind.kind === ForeignFlagKind.AliasOf) {
        const own = kind.value;
        const nameEnd = indexOfCharUsize(own, ch("=")) ?? own.length;
        const isFilter = subcommand === Subcommand.Update && UPDATE_FILTERS.some(other => isSame(other, own));
        const name = cut(own, 2, nameEnd);
        if (params.some(x => x.names.matchesLong(name)) && !isFilter) {
          bytes = [foreignFlagFlag, own];
        } else {
          // `--save-*` only picks the group a new dependency is saved to, so a
          // command that adds no dependency ignores it.
          bytes = startsWithText(foreignFlagFlag, "--save-") ? [foreignFlagFlag, NOTHING] : null;
        }
      } else {
        bytes = [foreignFlagFlag, NOTHING];
      }
      if (bytes === null) continue;
      rewrites.push(bytes);
    }
    const diag = Diagnostic.default();
    let firstParse: boolean;
    // `args` must stay alive for the program duration —
    // `cli` stores slices into it. Park the parsed `Args` in a process-global
    // `OnceLock` so outer slice borrows (`positionals()`, `options()`) are
    // `'static`; inner `&[u8]` are argv-backed and already `'static`. CLI args
    // are parsed twice by `update`, `link` and `unlink`: the first `Args` stays.
    let result: Args | ThrownClapErrorError;
    try {
      makeOnce(REWRITES, 0, () => rewrites);
      result = parse(
        params,
        new ParseOptions(
          diag,
          /* stopAfterPositionalAt */ 0,
          /* shortAliases */ REWRITES[0]!.all(),
          /* unknownLongFlagsArePositional */ false,
          /* unknownLongFlagsAreErrors */ true,
          foreignFlags.length === 0 ? IgnoredLongFlags.default() : IGNORED_FOREIGN_FLAGS,
          /* unknownLongFlags */ null,
        ),
      );
    } catch (e) {
      if (!(e instanceof ThrownClapErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownClapErrorError) {
      const err = result.error;
      const flag = diag.getLong();
      if (err === ClapErrorError.InvalidArgument && flag !== null) {
        const command = FromFrom(subcommand);
        errGeneric("bun {} has no <b>--{}<r> flag.", [command, asUtf8(flag)]);
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Run 'bun ${command} --help' for more information\n`);
        exit(1);
      }
      CommandLineArguments.printHelp(subcommand);
      failureOf(() => diag.report(errorWriter(), err), ThrownClapErrorError);
      exit(1);
    }
    const a = result;
    let isSet = false;
    const turn = beginOnce(addressOfElement(PARSED_ARGS, 0));
    try {
      if (PARSED_ARGS[0] === null) {
        PARSED_ARGS[0] = a;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    firstParse = !((isSet || new ThrownArgsHelp(a)) instanceof ThrownArgsHelp);
    const isSet2 = PARSED_ARGS[0] !== null;
    catchUp();
    if (!isSet2) unreachable();
    const args = PARSED_ARGS[0]!;
    if (args.flag(letters("--help"))) {
      CommandLineArguments.printHelp(subcommand);
      exit(0);
    }
    const cli = pinned(CommandLineArguments.default());
    cli.positionals = args.positionals();
    cli.yarn = args.flag(letters("--yarn"));
    cli.production = args.flag(letters("--production")) || args.flag(letters("--prod"));
    cli.frozenLockfile = args.flag(letters("--frozen-lockfile")) || (cli.positionals.length !== 0 && isText(cli.positionals[0], "ci"));
    cli.noProgress = args.flag(letters("--no-progress"));
    cli.dryRun = args.flag(letters("--dry-run"));
    cli.global = args.flag(letters("--global"));
    cli.force = args.flag(letters("--force"));
    cli.noVerify = args.flag(letters("--no-verify"));
    cli.offline = args.flag(letters("--offline"));
    cli.preferOffline = args.flag(letters("--prefer-offline"));
    cli.noCache = args.flag(letters("--no-cache"));
    // --silent checked first so `isSilent()` matches `--silent` exactly:
    // callers read it to suppress summaries/errors independently of verbose.
    cli.logLevel = args.flag(letters("--silent"))
      ? LogLevel.Silent
      : args.flag(letters("--verbose")) || isVerbose()
        ? LogLevel.Verbose
        : args.flag(letters("--quiet"))
          ? LogLevel.Quiet
          : LogLevel.Default;
    cli.ignoreScripts = args.flag(letters("--ignore-scripts"));
    cli.trusted = args.flag(letters("--trust"));
    cli.noSummary = args.flag(letters("--no-summary"));
    cli.ca = args.options(letters("--ca"));
    cli.lockfileOnly = args.flag(letters("--lockfile-only"));
    cli.envFiles = args.options(letters("--env-file"));
    cli.noEnvFile = args.flag(letters("--no-env-file"));
    const linker = args.option(letters("--linker"));
    if (linker !== null) {
      const l = nodeLinkerFromStr(linker);
      if (l === null) {
        errGeneric("Invalid value for --linker: {}. Must be 'isolated' or 'hoisted'.", [displayed(quote(linker))]);
        exit(1);
      }
      cli.nodeLinker = l as NodeLinker | null;
    }
    cli.cacheDir = args.option(letters("--cache-dir"));
    cli.caFileName = args.option(letters("--cafile")) ?? NOTHING;
    setCaStoreFromFlags(flag => args.flag(flag));
    const networkConcurrency = args.option(letters("--network-concurrency"));
    if (networkConcurrency !== null) {
      const result = caught((): u16 => parseInt(networkConcurrency, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
      if (result instanceof ThrownParseIntError) {
        errGeneric("Expected --network-concurrency to be a number between 0 and 65535: {}", [asUtf8(networkConcurrency)]);
        crash();
      }
      const n = result as u16;
      cli.networkConcurrency = n as u16 | null;
    }
    cli.saveTextLockfile = args.flag(letters("--save-text-lockfile")) || null;
    const minAgeSecs = args.option(letters("--minimum-release-age"));
    if (minAgeSecs !== null) {
      const secs = parseSeconds(minAgeSecs);
      if (secs === null) {
        errGeneric("Expected --minimum-release-age to be a positive number: {}", [asUtf8(minAgeSecs)]);
        crash();
      }
      cli.minimumReleaseAgeMs = secs * MS_PER_S;
    }
    cli.minimumReleaseAgeExcludes = args.options(letters("--minimum-release-age-excludes"));
    const omitValues = args.options(letters("--omit"));
    if (omitValues.length !== 0) {
      let omit = Omit.default();
      for (const omitValue of omitValues) {
        if (isText(omitValue, "dev")) {
          omit = omit.withDev(true);
        } else if (isText(omitValue, "optional")) {
          omit = omit.withOptional(true);
        } else if (isText(omitValue, "peer")) {
          omit = omit.withPeer(true);
        } else {
          errGeneric("invalid `omit` value: '{}'", [asUtf8(omitValue)]);
          crash();
        }
      }
      cli.omit = omit;
    }
    // commands that support --filter
    if (subcommandSupportsWorkspaceFiltering(subcommand)) cli.filters = args.options(letters("--filter"));
    if (subcommandSupportsJsonOutput(subcommand)) cli.jsonOutput = args.flag(letters("--json"));
    // cli.json_output = args.flag(b"--json");
    if ((subcommand as Subcommand) === Subcommand.Outdated) {
      // fake --dry-run, we don't actually resolve+clean the lockfile
      cli.dryRun = true;
      cli.recursive = args.flag(letters("--recursive"));
    }
    if ((subcommand === Subcommand.Dedupe || subcommand === Subcommand.Prune) && args.flag(letters("--check"))) {
      cli.check_ = true;
      cli.dryRun = true;
    }
    if (subcommand === Subcommand.Pack || subcommand === Subcommand.Pm || subcommand === Subcommand.Publish) {
      if ((subcommand as Subcommand) !== Subcommand.Publish) {
        cli.packDestination = args.option(letters("--destination")) ?? NOTHING;
        cli.packFilename = args.option(letters("--filename")) ?? NOTHING;
      }
      cli.packGzipLevel = args.option(letters("--gzip-level"));
    }
    if (subcommand === Subcommand.Publish) {
      cli.publishConfig.tag = args.option(letters("--tag")) ?? NOTHING;
      const access = args.option(letters("--access"));
      if (access !== null) {
        const a = accessFromStr(access);
        if (a === null) {
          errGeneric("invalid `access` value: '{}'", [asUtf8(access)]);
          crash();
        }
        cli.publishConfig.access = a as Access | null;
      }
      const otp = args.option(letters("--otp"));
      if (otp !== null) {
        if (breaksHeaderLine(otp)) {
          errGeneric("invalid `otp` value: must not contain a newline or NUL byte");
          exit(1);
        }
        cli.publishConfig.otp = otp;
      }
      const authType = args.option(letters("--auth-type"));
      if (authType !== null) {
        const a = authTypeFromStr(authType);
        if (a === null) {
          errGeneric("invalid `auth-type` value: '{}'", [asUtf8(authType)]);
          crash();
        }
        cli.publishConfig.authType = a as AuthType | null;
      }
      const value = args.option(letters("--provenance"));
      cli.publishConfig.provenanceFlag =
        args.option(letters("--provenance-file")) !== null ||
        (value !== null ? npmConfigBool(value) : !args.flag(letters("--no-provenance")) && null);
      cli.tolerateRepublish = args.flag(letters("--tolerate-republish"));
      cli.recursive = args.flag(letters("--recursive"));
    }
    // link and unlink default to not saving, all others default to
    // saving.
    if (subcommand === Subcommand.Link || subcommand === Subcommand.Unlink) cli.noSave = !args.flag(letters("--save"));
    else cli.noSave = args.flag(letters("--no-save"));
    if (subcommand === Subcommand.PatchCommit || (subcommand === Subcommand.Patch && args.flag(letters("--commit")))) {
      cli.patch = { kind: PatchOptsKind.Commit, patchesDir: args.option(letters("--patches-dir")) ?? letters("patches") } as PatchOpts;
    } else if (subcommand === Subcommand.Patch) {
      cli.patch = { kind: PatchOptsKind.Patch } as PatchOpts;
    }
    if (subcommand === Subcommand.Audit) {
      const level = args.option(letters("--audit-level"));
      if (level !== null) {
        const l = auditLevelFromString(level);
        if (l === null) {
          errGeneric("invalid `--audit-level` value: '{}'. valid values: low, moderate, high, critical", [asUtf8(level)]);
          crash();
        }
        cli.auditLevel = l as AuditLevel | null;
      }
      cli.auditIgnoreList = args.options(letters("--ignore"));
      cli.latest = args.flag(letters("--latest"));
      if (cli.latest && !(cli.positionals.length > 1 && isText(cli.positionals[1], "fix"))) {
        errGeneric("--latest only applies to bun audit fix");
        crash();
      }
    }
    cli.config = args.option(letters("--config"));
    cli.cpu = parsePlatformFlag<typeof OfU162, 4094>(
      args.options(letters("--cpu")),
      "CPU architecture",
      "arm, arm64, ia32, mips, mipsel, ppc, ppc64, s390, s390x, x32, x64",
      OfU162,
    );
    cli.os = parsePlatformFlag<typeof OfU163, 510>(
      args.options(letters("--os")),
      "operating system",
      "aix, darwin, freebsd, linux, openbsd, sunos, win32, android",
      OfU163,
    );
    cli.libc = parsePlatformFlag_ResolverHooksLibc(args.options(letters("--libc")), "libc", "glibc, musl");
    if (subcommand === Subcommand.Add || subcommand === Subcommand.Install) {
      cli.dependencyGroup =
        args.flag(letters("--development")) || args.flag(letters("--dev"))
          ? DEPENDENCY_GROUP_DEV
          : args.flag(letters("--optional"))
            ? DEPENDENCY_GROUP_OPTIONAL
            : args.flag(letters("--peer"))
              ? DEPENDENCY_GROUP_PEER
              : DEPENDENCY_GROUP_DEPENDENCIES;
      cli.namesGroup = args.flag(letters("--save-prod")) || !isSame(cli.dependencyGroup.prop, DEPENDENCY_GROUP_DEPENDENCIES.prop);
      cli.exact = args.flag(letters("--exact"));
      cli.analyze = args.flag(letters("--analyze"));
      cli.onlyMissing = args.flag(letters("--only-missing"));
      const option = args.option(letters("--catalog"));
      cli.addCatalog = option !== null ? trim(option, WHITESPACE_CHARS) : null;
    }
    const concurrency: Bytes | null = args.option(letters("--concurrent-scripts"));
    if (concurrency !== null) {
      // 0 means the default, like in bunfig.toml. With a real limit of 0, no script would
      // ever start.
      const orNull2: usize | null = orNull(
        () => parseInt<usize>(concurrency, 10, usizeTryFromTryFrom, usizeTryFromWide),
        ThrownParseIntError,
      );
      cli.concurrentScripts = orNull2 !== null && orNull2 !== 0 ? orNull2 : null;
    }
    // A second `chdir` would resolve a relative path from inside the first one's target.
    const cwd_ = args.option(letters("--cwd"));
    if (cwd_ !== null && firstParse) {
      let finalPath2: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
      try {
        let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>>;
        if (startsWithText(cwd_, ".")) {
          using buf = pinned(pathBufferPoolGet());
          let base: Bytes;
          try {
            base = getcwdZ(buf.buf);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
          }
          const spelling = typedSpelling(base, cwd_, fromPortable);
          const path = pinned(GenericPath.resolve([base, cowDeref_U8s(spelling)]));
          path.copyTrailingSepFrom(cwd_);
          genericPath = path;
        } else {
          genericPath = GenericPath.fromU8(cwd_);
        }
        finalPath2 = genericPath.checkLen();
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        finalPath2 = e;
      }
      const result = finalPath2 instanceof ThrownNameTooLong ? finalPath2 : finalPath2.asSlice();
      const finalPath = !(result instanceof ThrownNameTooLong) ? result : null;
      const tooLong = SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_chdir);
      let result2: true | ThrownSysErrorError;
      try {
        if (finalPath !== null) chdir(finalPath);
        else throw new ThrownSysErrorError(tooLong);
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result2 = e;
      }
      if (result2 instanceof ThrownSysErrorError) {
        const err = result2.error;
        errGeneric('failed to change directory to "{}": {}\n', [asUtf8(finalPath ?? cwd_), asUtf8(err.getName())]);
        crash();
      }
    }
    // `FileSystem.init` only takes effect once, so `initialTopLevelDir()` stays the
    // directory the command was run in, even after `PackageManager.init` changes directory.
    using cwdBuf = pinned(pathBufferPoolGet());
    let cwd: Bytes;
    try {
      cwd = getcwd(cwdBuf.buf);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const startDir = FileSystem.init(cwd).initialTopLevelDir();
    // Every `parse` call reads the same `PARSED_ARGS`, so these paths are resolved only once.
    makeOnce(TYPED_PATHS, 0, () => {
      const path = cli.config ?? NOTHING;
      const x = isAbsolute(path) || startsWithText(path, "~/");
      const cow: Cow<Bytes, Pinned<Buf>> = x ? { kind: CowKind.Borrowed, value: path } : typedSpelling(startDir, path, fromPortable);
      const portable = fromPortable(cli.cacheDir ?? NOTHING);
      const cliPath = cli.caFileName;
      const x2 = isAbsolute(cliPath) || startsWithText(cliPath, "~/");
      const path2 = BunInstall.resolvePath(startDir, cowDeref_U8s(cow));
      const path3 = BunInstall.resolvePath(startDir, cowDeref_U8s(portable));
      const path4: Cow<Bytes, Pinned<Buf>> = x2
        ? { kind: CowKind.Borrowed, value: cliPath }
        : typedSpelling(startDir, cliPath, fromPortable);
      return [path2, path3, BunInstall.resolvePath(startDir, cowDeref_U8s(path4))];
    });
    catchUp();
    const [config, cacheDir, caFileName] = TYPED_PATHS[0]!;
    cli.config = cli.config !== null ? config : null;
    cli.cacheDir = cli.cacheDir !== null ? cacheDir : null;
    cli.caFileName = caFileName;
    if (subcommand === Subcommand.Update) {
      cli.latest = args.flag(letters("--latest"));
      cli.interactive = args.flag(letters("--interactive"));
      cli.recursive = args.flag(letters("--recursive"));
      cli.exact = args.flag(letters("--exact"));
      cli.updateGroups = new UpdateGroups(
        args.flag(letters("--dev")) || args.flag(letters("--development")),
        cli.production,
        args.flag(letters("--no-optional")),
      );
      cli.production = false;
      const depth = args.option(letters("--depth"));
      if (depth !== null) {
        if (!isText(depth, "0")) {
          errGeneric("bun update --depth only accepts 0 (update direct dependencies, keep transitive dependencies locked), got '{}'", [
            asUtf8(depth),
          ]);
          exit(1);
        }
        cli.depth = 0;
      }
    }
    const key = args.option(letters("--backend"));
    const packageInstallMethod = key !== null ? methodmapGet(true, key) : null;
    cli.backend = packageInstallMethod !== null && methodIsSupported(packageInstallMethod) ? packageInstallMethod : null;
    const registry = args.option(letters("--registry"));
    if (registry !== null) {
      if (!hasPrefix(registry, letters("https://")) && !hasPrefix(registry, letters("http://"))) {
        errGeneric("Registry URL must start with 'https://' or 'http://': {}\n", [
          displayed(quote(bytesNear(displayed(redactedNpmUrl(registry))))),
        ]);
        crash();
      }
      cli.registry = registry;
    }
    if (subcommand === Subcommand.Patch && cli.positionals.length < 2) {
      if (cli.patch.kind === PatchOptsKind.Commit) {
        errGeneric(
          "Missing path to the package directory containing your changes.\n  <d>Usage:<r> bun patch --commit <cyan>node_modules/\\<package\\><r>",
        );
      } else {
        errGeneric("Missing package name to patch.\n  <d>Usage:<r> bun patch <cyan>\\<package\\><r><d>[@\\<version\\>]<r>");
      }
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Run 'bun patch --help' for more information\n`);
      crash();
    }
    if (subcommand === Subcommand.PatchCommit && cli.positionals.length < 2) {
      errGeneric(
        "Missing path to the package directory containing your changes.\n  <d>Usage:<r> bun patch-commit <cyan>node_modules/\\<package\\><r>",
      );
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Run 'bun patch-commit --help' for more information\n`);
      crash();
    }
    if (cli.production && cli.trusted) {
      errGeneric(
        "The '--production' and '--trust' flags together are not supported because the --trust flag potentially modifies the lockfile after installing packages\n",
      );
      crash();
    }
    if (cli.frozenLockfile && cli.trusted) {
      errGeneric(
        "The '--frozen-lockfile' and '--trust' flags together are not supported because the --trust flag potentially modifies the lockfile after installing packages\n",
      );
      crash();
    }
    if (cli.analyze && cli.positionals.length === 0) {
      errGeneric(
        "Missing script(s) to analyze. Pass paths to scripts to analyze their dependencies and add any missing ones to the lockfile.\n",
      );
      crash();
    }
    if (cli.addCatalog !== null && cli.global) {
      errGeneric("--catalog cannot be used with --global\n");
      crash();
    }
    if (
      cli.global &&
      (subcommand === Subcommand.Install ||
        subcommand === Subcommand.Add ||
        subcommand === Subcommand.Remove ||
        subcommand === Subcommand.Update)
    ) {
      if (cli.filters.length !== 0) {
        errGeneric("--filter cannot be used with --global\n");
        crash();
      }
      // The global dir has no workspaces, so --recursive selects nothing
      // extra. Pre-1.4 accepted the combination, so treat it as a no-op
      // instead of an error.
      cli.recursive = false;
    }
    // With `-g` they would run in the global folder, on its own package.json.
    if (subcommand === Subcommand.Link || subcommand === Subcommand.Unlink) cli.global = false;
    if (cli.global && subcommand === Subcommand.Prune) {
      errGeneric("--global cannot be used with bun prune\n");
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.blue}note${c.r}${c.d}:${c.r} the global folder is also the 'bun link' registry, and bun.lock does not list linked packages\n`,
      );
      crash();
    }
    if (cli.addCatalog !== null && subcommand === Subcommand.Install && cli.positionals.length < 2) {
      errGeneric("no package specified to add\n");
      crash();
    }
    if (subcommand === Subcommand.Pm) {
      // `bun pm version` command options
      const gitTagVersion = args.option(letters("--git-tag-version"));
      cli.noGitTagVersion = gitTagVersion !== null ? isText(gitTagVersion, "false") : args.flag(letters("--no-git-tag-version"));
      cli.allowSameVersion = args.flag(letters("--allow-same-version"));
      cli.preid = args.option(letters("--preid")) ?? NOTHING;
      cli.message = args.option(letters("--message"));
      cli.all = args.flag(letters("--all"));
      cli.trustedOnly = args.flag(letters("--trusted"));
      cli.devOnly = args.flag(letters("--dev"));
      cli.long = args.flag(letters("--long"));
      cli.diffArgs.become(vecCopied(args.options(letters("--diff"))));
      cli.diffNameOnly = args.flag(letters("--name-only"));
      cli.diffRaw = args.flag(letters("--raw")) || args.flag(letters("--unformatted"));
      let pmCommand: Bytes;
      done2: {
        if (cli.positionals.length >= 1) {
          const first = cli.positionals[0];
          const rest = subarray(cli.positionals, 1);
          if (isText(first, "pm")) {
            pmCommand = rest.length > 0 ? rest[0] : NOTHING;
            break done2;
          }
        }
        if (cli.positionals.length >= 1) {
          const first = cli.positionals[0];
          pmCommand = first;
        } else {
          pmCommand = NOTHING;
        }
      }
      const flagsOf2 = isText(pmCommand, "list") ? letters("ls") : pmCommand;
      for (const [, flags] of PM_SUBCOMMAND_FLAGS) {
        for (const flag of flags) {
          if (args.has(flag)) {
            let found: boolean = false;
            for (const item of PM_SUBCOMMAND_FLAGS) {
              const flags = item[1];
              if (!flags.some(other => isSame(other, flag))) continue;
              const name = item[0];
              if (isSame(name, flagsOf2)) {
                found = true;
                break;
              }
            }
            if (!found) {
              const commands = pinned(new Vec<string>());
              for (const item of PM_SUBCOMMAND_FLAGS) {
                const flags = item[1];
                if (!flags.some(other => isSame(other, flag))) continue;
                const name = item[0];
                commands.push(`\`bun pm ${asUtf8(name)}\``);
              }
              errGeneric("{} is only supported by {}", [asUtf8(flag), commands.all().join(", ")]);
              exit(1);
            }
          }
        }
      }
      cli.noProjectOk =
        pmCommand.length === 0 ||
        isText(pmCommand, "diff") ||
        isText(pmCommand, "view") ||
        isText(pmCommand, "cache") ||
        isText(pmCommand, "whoami") ||
        isText(pmCommand, "default-trusted") ||
        ((isText(pmCommand, "bin") || isText(pmCommand, "ls") || isText(pmCommand, "list")) && cli.global);
      cli.diffUnminify = args.flag(letters("--unminify"));
      cli.diffMinify = args.flag(letters("--minify"));
      cli.diffIgnoreSpace = args.flag(letters("--ignore-space"));
      cli.diffStat = args.flag(letters("--stat"));
      const n = args.option(letters("--unified"));
      if (n !== null) {
        const result = caught((): usize => parseInt(n, 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError);
        if (!(result instanceof ThrownParseIntError)) {
          cli.diffContext = result;
        } else {
          errGeneric("invalid --unified value: {}, expected a non-negative integer", [asUtf8(n)]);
          exit(1);
        }
      }
      const n2 = args.option(letters("--max-age"));
      if (n2 !== null) {
        const result = caught((): u32 => parseInt(n2, 10, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
        if (!(result instanceof ThrownParseIntError)) {
          cli.cacheMaxAgeDays = result;
        } else {
          errGeneric("invalid --max-age value: {}, expected a number of days", [asUtf8(n2)]);
          exit(1);
        }
      }
    } else if (subcommand === Subcommand.Info) {
      cli.noProjectOk = true;
    }
    // `bun pm why` and `bun why` options
    if (subcommand === Subcommand.Pm || subcommand === Subcommand.Why) {
      cli.topOnly = args.flag(letters("--top"));
      const depth = args.option(letters("--depth"));
      if (depth !== null) {
        const d = caught((): usize => parseInt(depth, 10, usizeTryFromTryFrom, usizeTryFromWide), ThrownParseIntError);
        if (d instanceof ThrownParseIntError) {
          errGeneric("invalid depth value: '{}', must be a positive integer", [asUtf8(depth)]);
          exit(1);
        }
        cli.depth = d as usize | null;
      }
    }
    return cli;
  }
}

function auditLevelFromString(str: Bytes): AuditLevel | null {
  return auditlevelmapGet(str);
}

export function auditLevelShouldIncludeSeverity(self: AuditLevel, severity: Bytes): boolean {
  "use inline";
  const severityLevel = auditLevelFromString(severity) ?? AuditLevel.Moderate;
  return severityLevel >= self;
}

function patchOptsDefault(): PatchOpts {
  return { kind: PatchOptsKind.Nothing };
}

export const enum PatchOptsKind {
  Nothing,
  Patch,
  Commit,
}
export type PatchOpts =
  | { readonly kind: PatchOptsKind.Nothing }
  | { readonly kind: PatchOptsKind.Patch }
  | { readonly kind: PatchOptsKind.Commit; readonly patchesDir: Bytes };

class Omit implements Value {
  constructor(
    readonly dev: boolean,
    readonly optional: boolean,
    readonly peer: boolean,
  ) {}

  withDev(value: boolean): Omit {
    "use inline";
    return new Omit(value, this.optional, this.peer);
  }

  withOptional(value: boolean): Omit {
    "use inline";
    return new Omit(this.dev, value, this.peer);
  }

  withPeer(value: boolean): Omit {
    "use inline";
    return new Omit(this.dev, this.optional, value);
  }

  static default(): Omit {
    return new Omit(false, false, false);
  }
}

export class UpdateGroups implements Value {
  constructor(
    readonly dev: boolean,
    readonly prod: boolean,
    readonly noOptional: boolean,
  ) {}

  equals(updateGroups: UpdateGroups): boolean {
    return this.dev === updateGroups.dev && this.prod === updateGroups.prod && this.noOptional === updateGroups.noOptional;
  }

  static default(): UpdateGroups {
    return new UpdateGroups(false, false, false);
  }

  isDefault(): boolean {
    return this.equals(UpdateGroups.default());
  }
}

const PARSED_ARGS: Lasting<(Args | null)[]> = only<Args | null>(null);

const REWRITES: Lasting<(Pinned<Vec<[Bytes, Bytes]>> | null)[]> = only<Pinned<Vec<[Bytes, Bytes]>> | null>(null);

const MS_PER_S: number = Number(UTIL_MS_PER_S);

const TYPED_PATHS: Lasting<([Bytes, Bytes, Bytes] | null)[]> = only<[Bytes, Bytes, Bytes] | null>(null);
