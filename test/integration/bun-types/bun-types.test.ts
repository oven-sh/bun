import { $ as Shell, fileURLToPath } from "bun";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, makeTree } from "harness";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";

import ts from "typescript";

// beforeAll packs bun-types and installs it from the registry, and each case below copies
// a fixture and type-checks it for several seconds, so everything here outlives the 5s
// default that a plain `bun test <this file>` (CLAUDE.md, .github/workflows/bun-types.yml)
// runs with; only the CI runner passes a larger --timeout. This call has to precede the
// registrations: each hook/test captures the default when it is declared.
setDefaultTimeout(1000 * 60 * 2);

const BUN_REPO_ROOT = fileURLToPath(import.meta.resolve("../../../"));
const BUN_TYPES_PACKAGE_ROOT = join(BUN_REPO_ROOT, "packages", "bun-types");
const FIXTURE_SOURCE_DIR = fileURLToPath(import.meta.resolve("./fixture"));
const TSCONFIG_SOURCE_PATH = join(BUN_REPO_ROOT, "src/cli/init/tsconfig.default.json");
const BUN_VERSION = (process.env.BUN_VERSION ?? Bun.version ?? process.versions.bun).replace(/^.*v/, "");
const BUN_TYPES_TARBALL_NAME = `bun-types-${BUN_VERSION}.tgz`;

const { config: sourceTsconfig } = ts.readConfigFile(TSCONFIG_SOURCE_PATH, ts.sys.readFile);

const DEFAULT_COMPILER_OPTIONS = ts.parseJsonConfigFileContent(
  sourceTsconfig,
  ts.sys,
  dirname(TSCONFIG_SOURCE_PATH),
).options;

const $ = Shell.cwd(BUN_REPO_ROOT);

// What `bun run build` generates. beforeAll builds into a copy of the package under
// TEMP_DIR, so none of this may change in the checkout (it used to be built in place,
// with package.json restored afterwards, which left the tree dirty whenever beforeAll
// was interrupted).
function snapshotBunTypesCheckout() {
  return {
    "package.json": readFileSync(join(BUN_TYPES_PACKAGE_ROOT, "package.json"), "utf8"),
    "CLAUDE.md": existsSync(join(BUN_TYPES_PACKAGE_ROOT, "CLAUDE.md")),
    "docs": existsSync(join(BUN_TYPES_PACKAGE_ROOT, "docs")),
  };
}

const bunTypesCheckoutBeforeSetup = snapshotBunTypesCheckout();

let TEMP_DIR: string;
let BASE_FIXTURE_DIR: string;
let BUN_TYPES_BUILD_DIR: string;

beforeAll(async () => {
  TEMP_DIR = await mkdtemp(join(tmpdir(), "bun-types-test-"));
  BASE_FIXTURE_DIR = join(TEMP_DIR, "base-fixture");
  BUN_TYPES_BUILD_DIR = join(TEMP_DIR, "bun-types");
  const bunTypesBuildDir = BUN_TYPES_BUILD_DIR;

  try {
    await cp(FIXTURE_SOURCE_DIR, BASE_FIXTURE_DIR, { recursive: true });
    await cp(BUN_TYPES_PACKAGE_ROOT, bunTypesBuildDir, {
      recursive: true,
      filter: source => basename(source) !== "node_modules",
    });

    await $`cd ${BUN_TYPES_PACKAGE_ROOT} && BUN_VERSION=${BUN_VERSION} bun run build ${bunTypesBuildDir}`.quiet();
    await $`cd ${bunTypesBuildDir} && bun pm pack --destination ${BASE_FIXTURE_DIR}`.quiet();
    await $`cd ${BASE_FIXTURE_DIR} && bun add bun-types@${BUN_TYPES_TARBALL_NAME} && rm ${BUN_TYPES_TARBALL_NAME}`.quiet();

    const atTypesBunDir = join(BASE_FIXTURE_DIR, "node_modules", "@types", "bun");

    await mkdir(atTypesBunDir, { recursive: true });
    await makeTree(atTypesBunDir, {
      "index.d.ts": '/// <reference types="bun-types" />',
      "package.json": JSON.stringify({
        "private": true,
        "name": "@types/bun",
        "version": BUN_VERSION,
        "projects": ["https://bun.com"],
        "dependencies": {
          "bun-types": BUN_VERSION,
        },
      }),
    });
  } catch (e) {
    if (e instanceof Bun.$.ShellError) {
      console.log(e.stderr.toString());
    }

    throw e;
  }
});

type Diagnostic = { line: string | null; message: string; code: number };

interface TypeTestConfig {
  /** Extra tsconfig compiler options */
  options?: Partial<ts.CompilerOptions>;
  /** Specify extra files to include in the build */
  files?: Record<string, string>;
  /** Extra packages to install before type checking */
  packages?: string[];
  /** Expected empty interfaces */
  emptyInterfaces: Set<string>;
  /** Expected diagnostics - array for exact match, or function for custom assertions */
  diagnostics: Diagnostic[] | ((diagnostics: Diagnostic[]) => void);
}

let fixtureCounter = 0;

async function createIsolatedFixture(packages?: string[]): Promise<string> {
  const fixtureDir = join(TEMP_DIR, `fixture-${fixtureCounter++}`);
  await cp(BASE_FIXTURE_DIR, fixtureDir, { recursive: true });

  if (packages?.length) {
    await $`cd ${fixtureDir} && bun add ${packages}`.quiet();
  }

  return fixtureDir;
}

function typeTest(name: string, config: TypeTestConfig) {
  // This file only tests the bun-types .d.ts, not bun's own code. Driving the
  // TypeScript LanguageService in-process under a debug build is ~40x slower,
  // so run the type-checking cases on release builds only.
  test.skipIf(isDebug)(name, async () => {
    const fixtureDir = await createIsolatedFixture(config.packages);
    const { diagnostics, emptyInterfaces } = await diagnose(fixtureDir, {
      options: config.options,
      files: config.files,
    });

    expect(emptyInterfaces).toEqual(config.emptyInterfaces);

    if (typeof config.diagnostics === "function") {
      config.diagnostics(diagnostics);
    } else {
      expect(diagnostics).toEqual(config.diagnostics);
    }
  });
}

async function diagnose(
  fixtureDir: string,
  config: {
    /** Extra tsconfig compiler options */
    options?: Partial<ts.CompilerOptions>;
    /** Specify extra files to include in the build */
    files?: Record<string, string>;
  } = {},
) {
  const tsconfig = config.options ?? {};
  const extraFiles = config.files;

  const glob = new Bun.Glob("./*.{ts,tsx}").scan({
    cwd: fixtureDir,
    absolute: true,
  });

  const files = (await Array.fromAsync(glob)).filter(file => !file.includes("node_modules"));

  if (extraFiles) {
    for (const relativePath of Object.keys(extraFiles)) {
      const absolutePath = join(fixtureDir, relativePath);
      if (!files.includes(absolutePath)) {
        files.push(absolutePath);
      }
    }
  }

  const options: ts.CompilerOptions = {
    ...DEFAULT_COMPILER_OPTIONS,
    ...tsconfig,

    // always check lib files for this integration test
    // (prevent https://github.com/oven-sh/bun/issues/8761 ever happening again)
    skipLibCheck: false,
    skipDefaultLibCheck: false,
  };

  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => files,
    getScriptVersion: () => "0",
    getScriptSnapshot: absolutePath => {
      if (extraFiles) {
        const relativePath = relative(fixtureDir, absolutePath);
        if (relativePath in extraFiles) {
          return ts.ScriptSnapshot.fromString(extraFiles[relativePath]);
        }
      }

      return ts.ScriptSnapshot.fromString(readFileSync(absolutePath).toString());
    },
    getCurrentDirectory: () => fixtureDir,
    getCompilationSettings: () => options,
    // Resolve lib.*.d.ts from the same TypeScript install that provides this compiler API.
    // typescript@7 (native) no longer ships lib/lib.*.d.ts in its npm package, so the
    // fixture's `typescript` dep cannot be used as the lib source.
    getDefaultLibFileName: options => ts.getDefaultLibFilePath(options),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
  };

  const service = ts.createLanguageService(host, ts.createDocumentRegistry(true, fixtureDir));

  const program = service.getProgram();
  if (!program) throw new Error("Failed to create program");

  function getLine(diagnostic: ts.Diagnostic) {
    if (!diagnostic.file) return null;
    if (diagnostic.start === undefined) return null;

    const lineAndCharacter = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    return `${relative(fixtureDir, diagnostic.file.fileName)}:${lineAndCharacter.line + 1}:${lineAndCharacter.character + 1}`;
  }

  function getMessageChain(chain: string | ts.DiagnosticMessageChain): string[] {
    if (typeof chain === "string") {
      return [chain];
    }

    const messages = getMessageChain(chain.messageText);

    if (chain.next) {
      for (const next of chain.next) {
        messages.push(...getMessageChain(next));
      }
    }

    return messages;
  }

  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .concat(program.getOptionsDiagnostics())
    .concat(program.getSyntacticDiagnostics())
    .concat(program.getConfigFileParsingDiagnostics())
    .concat(program.getDeclarationDiagnostics())
    .concat(program.emit().diagnostics)
    .map(diagnostic => ({
      line: getLine(diagnostic),
      message: getMessageChain(diagnostic.messageText).join("\n"),
      code: diagnostic.code,
    }));

  return {
    diagnostics,
    emptyInterfaces: checkForEmptyInterfaces(program),
  };
}

function checkForEmptyInterfaces(program: ts.Program) {
  const empties = new Set<string>();

  const checker = program.getTypeChecker();

  const anySourceFile = program.getSourceFiles()[0];
  if (!anySourceFile) {
    return empties;
  }

  const globalSymbols = checker.getSymbolsInScope(anySourceFile, ts.SymbolFlags.Interface);

  for (const symbol of globalSymbols) {
    // find only globals
    const declarations = symbol.declarations ?? [];

    const isGlobal = declarations.some(decl => {
      const sourceFile = decl.getSourceFile();
      let parent = decl.parent;

      while (parent && parent !== sourceFile) {
        if (ts.isModuleDeclaration(parent) || ts.isModuleBlock(parent)) {
          return false;
        }
        parent = parent.parent;
      }

      return true;
    });

    if (!isGlobal) {
      continue;
    }

    const symbolType = checker.getDeclaredTypeOfSymbol(symbol);
    const properties = checker.getPropertiesOfType(symbolType);
    const callSignatures = checker.getSignaturesOfType(symbolType, ts.SignatureKind.Call);
    const constructSignatures = checker.getSignaturesOfType(symbolType, ts.SignatureKind.Construct);
    const indexInfos = checker.getIndexInfosOfType(symbolType);

    if (
      properties.length === 0 &&
      callSignatures.length === 0 &&
      constructSignatures.length === 0 &&
      indexInfos.length === 0
    ) {
      empties.add(symbol.name);
    }
  }

  return empties;
}

/**
 * What the published types call the exports of each schema of the bindgen (docs/project/bindgen.mdx).
 * `null`: nothing, since JavaScript wraps them, they are not for users, the file has only types, or `@types/node`
 * describes them as Node has them.
 * `Class<T>`: the constructor of a class of which only the instances, `T`, are published.
 */
const PUBLISHED_AS: Record<string, string | null> = {
  "Archive.bind.ts": "typeof Bun",
  "ArchiveInternals.bind.ts": null,
  "Blob.bind.ts": "typeof Bun & { Blob: Class<Bun.BunFile> }",
  "BlockList.bind.ts": null,
  "BunObject.bind.ts":
    "typeof Bun & { braces: typeof Bun.$.braces; shellEscape: typeof Bun.$.escape; table: typeof Bun.inspect.table }",
  "BunObjectInternals.bind.ts": null,
  "BunRequest.bind.ts": null,
  "BunTest.bind.ts": null,
  "ByteStream.bind.ts": null,
  "BytecodeOrderRecorder.bind.ts": null,
  "ChromeSocket.bind.ts": null,
  "Cookie.bind.ts": "typeof Bun",
  "Counters.bind.ts": null,
  "Crypto.bind.ts":
    'typeof Bun & { Crypto: Class<Omit<Crypto, "subtle">>; timingSafeEqual: typeof import("node:crypto").timingSafeEqual }',
  "CryptoHasher.bind.ts": "typeof Bun",
  "DOMException.bind.ts": "typeof globalThis",
  "DOMURL.bind.ts": "typeof globalThis & typeof Bun",
  "DevServer.bind.ts": null,
  "DiffObject.bind.ts": "typeof Bun.diff",
  "DomContext.bind.ts": null,
  "Event.bind.ts": "typeof globalThis",
  "EventTarget.bind.ts": "typeof globalThis",
  "FFIObject.bind.ts": null,
  "FakeTimers.bind.ts":
    'Jest & Pick<Vi, "getMockedSystemTime"> & OfFlavor<"jest", Jest> & OfFlavor<"vi", Vi> & { vitestUseFakeTimers: Vi["useFakeTimers"] }',
  "FetchHeaders.bind.ts": "typeof globalThis",
  "FetchSession.bind.ts": "typeof Bun",
  "FetchTasklet.bind.ts": null,
  "FileSink.bind.ts": null,
  "FormData.bind.ts": "typeof globalThis",
  "FrameworkRouter.bind.ts": null,
  "Glob.bind.ts": "typeof Bun",
  "GlobalScope.bind.ts": "typeof globalThis",
  "HTMLBundle.bind.ts": null,
  "HashObject.bind.ts": "typeof Bun.hash & { wyhash: typeof Bun.hash }",
  "Image.bind.ts": "typeof Bun",
  "InternalSourceMap.bind.ts": null,
  "JSBundler.bind.ts": null,
  "JSMySQLConnection.bind.ts": null,
  "JSMySQLQuery.bind.ts": null,
  "JSON5Object.bind.ts": "typeof Bun.JSON5",
  "JSONCObject.bind.ts": "typeof Bun.JSONC",
  "Listener.bind.ts": null,
  "MIMEType.bind.ts": null,
  "MarkdownObject.bind.ts": "typeof Bun.markdown",
  "MarkdownObjectInternals.bind.ts": null,
  "MessagePort.bind.ts": null,
  "NodeHTTPResponse.bind.ts": null,
  "NodeModuleModule.bind.ts": null,
  "ObjectURLRegistry.bind.ts": null,
  "ParsedShellScript.bind.ts": null,
  "PasswordObject.bind.ts": "typeof Bun.password",
  "Performance.bind.ts": null,
  "PostgresSQLConnection.bind.ts": null,
  "PostgresSQLQuery.bind.ts": null,
  "ReadableStream.bind.ts": null,
  "RequestContext.bind.ts": null,
  "ResourceUsage.bind.ts": null,
  "S3Client.bind.ts": "typeof Bun",
  "S3Stat.bind.ts": "{ S3Stat: Class<Bun.S3Stats> }",
  "S3UploadStream.bind.ts": null,
  "SSLConfig.bind.ts": null,
  "ScopeFunctions.bind.ts": null,
  "SecureContext.bind.ts": null,
  "SemverObject.bind.ts": "typeof Bun.semver",
  "SemverObjectInternals.bind.ts": null,
  "Sink.bind.ts":
    "typeof Bun & { FileSink: Class<Bun.FileSink>; NetworkSink: Class<Bun.NetworkSink>; ReadableSinkController: Class<ReadableStreamDirectController> }",
  "SocketAddress.bind.ts": null,
  "SocketConfig.bind.ts": null,
  "Stat.bind.ts": null,
  "StructuredClone.bind.ts": 'typeof globalThis & typeof import("bun:jsc")',
  "TOMLObject.bind.ts": "typeof Bun.TOML",
  "Terminal.bind.ts": "typeof Bun",
  "TextDecoder.bind.ts": "{ TextDecoder: typeof TextDecoder }",
  "TextEncoder.bind.ts": "typeof globalThis",
  "Timer.bind.ts": null,
  "Transpiler.bind.ts": "typeof Bun",
  "URLPattern.bind.ts": '{ URLPattern: typeof import("node:url").URLPattern }',
  "UnsafeObject.bind.ts": "typeof Bun.unsafe",
  "UpgradedDuplex.bind.ts": null,
  "WebSocket.bind.ts": "typeof globalThis",
  "Worker.bind.ts": "typeof globalThis",
  "XMLObject.bind.ts": "typeof Bun.XML",
  "YAMLObject.bind.ts": "typeof Bun.YAML",
  "answer_jsc.bind.ts": null,
  "bake_plugins.bind.ts": null,
  "bindgen_test.bind.ts": null,
  "bun_string_jsc.bind.ts": null,
  "bundler_plugin.bind.ts": null,
  "checker_queries_testing.bind.ts": null,
  "code_resolver_testing.bind.ts": null,
  "color_js.bind.ts": "typeof Bun",
  "crash_handler_jsc.bind.ts": null,
  "cron.bind.ts": null,
  "csrf_jsc.bind.ts": "typeof Bun.CSRF",
  "css_internals.bind.ts": null,
  "declared_results_testing.bind.ts": null,
  "dns.bind.ts": "typeof Bun.dns",
  "dns_internals.bind.ts": null,
  "environment.bind.ts": null,
  "error_jsc.bind.ts": null,
  "event_loop.bind.ts": null,
  "expect.bind.ts": null,
  "expect_deferred.bind.ts": null,
  "fetch.bind.ts":
    '{ fetch: typeof fetch; preconnect: typeof fetch.preconnect; sessionFetch: Bun.FetchSession["fetch"] }',
  "ffi.bind.ts": null,
  "filesystem_router.bind.ts":
    "typeof Bun & { FrameworkFileSystemRouter: Class<{ match(path: string): any; toJSON(): any }> }",
  "fmt_jsc.bind.ts": null,
  "h2_frame_parser.bind.ts": null,
  "headers_jsc.bind.ts": null,
  "histogram.bind.ts": null,
  "hosted_git_info_jsc.bind.ts": null,
  "html_rewriter.bind.ts": "{ HTMLRewriter: typeof HTMLRewriter }",
  "html_rewriter_internals.bind.ts": null,
  "hw_exports.bind.ts": null,
  "imported_class_test.bind.ts": null,
  "ini_jsc.bind.ts": null,
  "install_binding.bind.ts": null,
  "interpreter.bind.ts": null,
  "ipc.bind.ts": null,
  "ipc_host.bind.ts": null,
  "jest.bind.ts": null,
  "js_bun_spawn_bindings.bind.ts": "typeof Bun",
  "jsc_hooks.bind.ts": null,
  "linear_fifo_testing.bind.ts": null,
  "macros.bind.ts": null,
  "memory_pressure.bind.ts": null,
  "mysql.bind.ts": null,
  "napi_body.bind.ts": null,
  "node_assert_binding.bind.ts": null,
  "node_cluster_binding.bind.ts": null,
  "node_crypto_binding.bind.ts": null,
  "node_fs_binding.bind.ts": null,
  "node_fs_stat_watcher.bind.ts": null,
  "node_fs_watcher.bind.ts": null,
  "node_http_binding.bind.ts": null,
  "node_http_parser.bind.ts": null,
  "node_net_binding.bind.ts": null,
  "node_os.bind.ts": null,
  "node_path.bind.ts": null,
  "node_process.bind.ts": null,
  "node_quic_binding.bind.ts": null,
  "node_tls_binding.bind.ts": null,
  "node_url_binding.bind.ts": null,
  "node_util_binding.bind.ts": null,
  "node_validators.bind.ts": null,
  "node_zip_binding.bind.ts": null,
  "node_zlib_binding.bind.ts": null,
  "npm_jsc.bind.ts": null,
  "pack_command.bind.ts": null,
  "parse_args.bind.ts": null,
  "patch_testing.bind.ts": null,
  "postgres.bind.ts": null,
  "pretty_format.bind.ts": null,
  "prompt.bind.ts": "{ alert: typeof alert; confirm: typeof confirm; prompt: typeof prompt }",
  "proxy_testing.bind.ts": null,
  "quic.bind.ts": null,
  "rare_data.bind.ts": null,
  "resolve_message.bind.ts": "{ ResolveMessage: Class<ResolveMessage>; BuildMessage: Class<BuildMessage> }",
  "resolver_jsc.bind.ts": null,
  "response.bind.ts":
    '{ Request: Class<Omit<Request, "keepalive" | "duplex">>; Response: typeof Response & { prototype: Response } }',
  "server.bind.ts": "{ ServerWebSocket: Class<Required<Bun.ServerWebSocket>> }",
  "server_body.bind.ts": null,
  "shell_body.bind.ts": null,
  "socket_body.bind.ts": null,
  "sourcemap.bind.ts": null,
  "subprocess.bind.ts": null,
  "test_context.bind.ts": null,
  "trim_testing.bind.ts": null,
  "udp_socket.bind.ts": null,
  "upgrade_command.bind.ts": null,
  "valkey.bind.ts": "typeof Bun",
  "vi_utils.bind.ts": null,
  "vi_wait.bind.ts": null,
  "virtual_machine_exports.bind.ts": null,
};

/** `jest` and `vi` each have their own function for these: `jestUseFakeTimers` and `viUseFakeTimers`. */
const FAKE_TIMERS_TYPES = `
type Jest = typeof import("bun:test").jest;
type Vi = typeof import("bun:test").vi;
type Flavored = "useFakeTimers" | "advanceTimersByTimeAsync" | "advanceTimersToNextTimerAsync" | "runAllTimersAsync" | "runOnlyPendingTimersAsync";
type OfFlavor<Prefix extends string, T extends Record<Flavored, unknown>> = { [K in Flavored as \`\${Prefix}\${Capitalize<K>}\`]: T[K] };
`;

/**
 * Where the published types promise what the schema does not do: a call they allow has an argument
 * the schema refuses, a result they name is not one the schema gives, or an object has a member
 * that the schema's does not. They may be narrower than it, which says "a buffer" of a `Uint8Array`,
 * but not by leaving out `null` or `undefined`.
 */
function promisesTheSchemaBreaks(checker: ts.TypeChecker, published: ts.Type, schema: ts.Type) {
  const broken: string[] = [];
  const compared = new Map<ts.Type, Set<ts.Type>>();
  const show = (type: ts.Type) => checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);
  const generated = schema.symbol.declarations![0].getSourceFile();
  const isGenerated = (type: ts.Type) =>
    !!type.symbol?.declarations?.some(declaration => declaration.getSourceFile() === generated);
  const parts = (type: ts.Type) => (type.isUnion() ? type.types : [type]);
  /** `getPropertyOfType` does not find a member that a well-known symbol names. */
  const findMember = (type: ts.Type, member: ts.Symbol) =>
    checker.getPropertyOfType(type, member.name) ??
    checker.getPropertiesOfType(type).find(other => other.escapedName === member.escapedName);
  /** The compiler numbers a well-known symbol: `__@dispose@123`. */
  const nameOf = (member: ts.Symbol) => member.name.replace(/^__@(\w+)@\d+$/, "[Symbol.$1]");

  /** A dictionary or a class of the schema lists all it has, so nothing reads or gives any other member. */
  function membersTheSchemaLacks(published: ts.Type, schema: ts.Type) {
    const [listed, others] = [true, false].map(wanted =>
      parts(schema).filter(part => (isGenerated(part) && part.getCallSignatures().length === 0) === wanted),
    );
    if (listed.length === 0) return [];
    const names = parts(published)
      .filter(
        part => part.flags & ts.TypeFlags.Object && !others.some(other => checker.isTypeAssignableTo(part, other)),
      )
      .flatMap(part => part.getProperties())
      .filter(member => !listed.some(part => findMember(part, member)))
      .map(nameOf);
    return [...new Set(names)];
  }

  function refusal(allowed: ts.Signature, taken: ts.Signature) {
    for (const [i, parameter] of taken.parameters.entries()) {
      // `(...args: any[]) => any`, which is all that the schema says of a builtin.
      if ((parameter.valueDeclaration as ts.ParameterDeclaration).dotDotDotToken) break;
      const argument = allowed.parameters[i];
      const given = argument ? checker.getTypeOfSymbol(argument) : checker.getUndefinedType();
      const takes = checker.getTypeOfSymbol(parameter);
      if (!checker.isTypeAssignableTo(given, takes))
        return `${parameter.name} takes ${show(takes)}, not ${show(given)}`;
      const unread = membersTheSchemaLacks(given, takes);
      if (unread.length > 0) return `${parameter.name} has no ${unread.join(", ")}`;
    }
    return null;
  }

  function compareSignatures(path: string, allowed: readonly ts.Signature[], taken: readonly ts.Signature[]) {
    if (taken.length === 0) return;
    if (allowed.length === 0) broken.push(`${path} is not published as a function`);
    for (const signature of allowed) {
      const refusals = taken.map(candidate => refusal(signature, candidate));
      const match = taken[refusals.indexOf(null)];
      if (match) compare(`${path}()`, signature.getReturnType(), match.getReturnType());
      else broken.push(`${path}${checker.signatureToString(signature)}: ${refusals.join(", or ")}`);
    }
  }

  function compare(path: string, published: ts.Type, schema: ts.Type) {
    if (compared.get(published)?.has(schema)) return;
    compared.set(published, (compared.get(published) ?? new Set()).add(schema));
    // The exports of a file are a few of the members of `typeof Bun`.
    const never = path ? membersTheSchemaLacks(published, schema) : [];
    if (never.length > 0) broken.push(`${path} has no ${never.join(", ")}`);
    const calls = schema.getCallSignatures();
    const constructs = schema.getConstructSignatures();
    if (calls.length === 0 && constructs.length === 0 && !isGenerated(schema)) {
      const promisesNothing = published.flags & ts.TypeFlags.Void;
      const absent = parts(schema).filter(part => part.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined));
      if (
        !promisesNothing &&
        (!checker.isTypeAssignableTo(published, schema) ||
          absent.some(part => !checker.isTypeAssignableTo(part, published)))
      ) {
        broken.push(`${path} is ${show(schema)}, not ${show(published)}`);
      }
      return;
    }
    compareSignatures(path, published.getCallSignatures(), calls);
    compareSignatures(`new ${path}`, published.getConstructSignatures(), constructs);
    for (const member of schema.getProperties()) {
      const promised = findMember(published, member);
      const memberPath = path ? `${path}.${nameOf(member)}` : nameOf(member);
      if (promised) compare(memberPath, checker.getTypeOfSymbol(promised), checker.getTypeOfSymbol(member));
      else broken.push(`${memberPath} is not published`);
    }
  }

  compare("", published, schema);
  return broken;
}

afterAll(async () => {
  if (TEMP_DIR) {
    if (Bun.env.TYPES_INTEGRATION_TEST_KEEP_TEMP_DIR === "true") {
      console.log(`Keeping temp dir ${TEMP_DIR} for debugging`);
      // Write tsconfig with skipLibCheck disabled for proper type checking
      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.compilerOptions.skipLibCheck = false;
      await Bun.write(join(TEMP_DIR, "base-fixture", "tsconfig.json"), JSON.stringify(tsconfig, null, 2));
    } else {
      await rm(TEMP_DIR, { recursive: true, force: true });
    }
  }
});

describe("@types/bun integration test", () => {
  test("building and packing bun-types leaves packages/bun-types untouched", () => {
    expect(snapshotBunTypesCheckout()).toEqual(bunTypesCheckoutBeforeSetup);
  });

  test("packed bun-types includes CLAUDE.md", async () => {
    const claude = Bun.file(join(BASE_FIXTURE_DIR, "node_modules", "bun-types", "CLAUDE.md"));
    expect(await claude.exists()).toBe(true);
    expect((await claude.text()).length).toBeGreaterThan(0);
  });

  describe("basic type checks", () => {
    typeTest("checks without lib.dom.d.ts", {
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: [],
    });
  });

  test.skipIf(isDebug)("promises nothing that a schema of the bindgen breaks", async () => {
    const dir = join(TEMP_DIR, "bindgen");
    const schemas = await Array.fromAsync(
      new Bun.Glob("src/**/*.bind.ts").scan({ cwd: BUN_REPO_ROOT, absolute: true }),
    );
    await $`${bunExe()} src/codegen/bindgen.ts --sources=${schemas.map(file => `bun=${file}`).join(",")} --codegen-path=${dir} --types-path=${dir}`
      .env(bunEnv)
      .quiet();
    const pairs = join(dir, "published.ts");
    await Bun.write(
      pairs,
      `export type Published = {\n${Object.entries(PUBLISHED_AS)
        .map(([file, type]) => `  ${JSON.stringify(file)}: ${type};\n`)
        .join(
          "",
        )}};\nexport type Schemas = $Bindgen.Exports;\ntype Class<T> = { new (): T; prototype: T };\n${FAKE_TIMERS_TYPES}`,
    );
    const program = ts.createProgram({
      rootNames: [join(BASE_FIXTURE_DIR, "node_modules", "bun-types", "index.d.ts"), join(dir, "Bindgen.d.ts"), pairs],
      options: { ...DEFAULT_COMPILER_OPTIONS, types: [], skipLibCheck: false },
    });
    const source = program.getSourceFile(pairs)!;
    // A name that does not resolve is a type that everything is assignable to.
    for (const file of [source, program.getSourceFile(join(dir, "Bindgen.d.ts"))!]) {
      expect(ts.getPreEmitDiagnostics(program, file).map(diagnostic => diagnostic.messageText)).toEqual([]);
    }

    const notPublished = (prefix: string, names: string) =>
      names.split(" ").map(name => `${prefix}${name} is not published`);
    // A published method that returns `void` is no function that returns `undefined`.
    const takesEvent = ".dispatchEvent(event: Event): boolean: event takes Event, not Event";

    const checker = program.getTypeChecker();
    const [published, generated] = source.statements.map(statement => checker.getTypeAtLocation(statement));
    expect(schemas.map(file => basename(file)).sort()).toEqual(Object.keys(PUBLISHED_AS).sort());
    expect(
      Object.keys(PUBLISHED_AS)
        .filter(file => PUBLISHED_AS[file])
        .flatMap(file =>
          promisesTheSchemaBreaks(
            checker,
            checker.getTypeOfSymbol(published.getProperty(file)!),
            checker.getTypeOfSymbol(generated.getProperty(file)!),
          ).map(promise => `${file}: ${promise}`),
        ),
    ).toEqual([
      // `undefined` for a Blob without a store or with bytes. What is published is a BunFile.
      "Blob.bind.ts: file().stat() is Promise<unknown> | undefined, not Promise<Stats>",
      // Only bun:internal-for-testing hands it out.
      "Cookie.bind.ts: decodeURIComponentSIMD is not published",
      // What is published is a `CookieInit`, which promises less.
      "Cookie.bind.ts: new Cookie().toJSON().name is string, not string | undefined",
      "Cookie.bind.ts: new Cookie().toJSON().expires is Date | undefined, not string | number | Date | undefined",
      "Cookie.bind.ts: new Cookie().toJSON().secure is boolean, not boolean | undefined",
      'Cookie.bind.ts: new Cookie().toJSON().sameSite is "none" | "strict" | "lax", not CookieSameSite | undefined',
      // Of `interface Error`.
      "DOMException.bind.ts: new DOMException() has no stack, cause",
      // A published `URL` lacks `searchParams.length`.
      "DOMURL.bind.ts: fileURLToPath(url: string | URL): string: url takes string | URL, not string | URL",
      ...notPublished("DOMURL.bind.ts: ", "hasHash hasPort hasSearch pathToFileURL().searchParams.length urlContext"),
      "DOMURL.bind.ts: URL.parse() is URL | null, not URL | null",
      // As `takesEvent`, for the methods of a `Blob`.
      "DOMURL.bind.ts: URL.createObjectURL(object: Blob): `blob:${string}`: object takes Blob | BuildArtifact, not Blob",
      "DOMURL.bind.ts: new URLSearchParams().length is not published",
      // `undefined` only with `maxEditLength`, which has an overload of its own. `arrays` does not write to its arguments.
      "DiffObject.bind.ts: lines() is Change[] | undefined, not Change<string>[]",
      "DiffObject.bind.ts: arrays<T>(oldArray: readonly T[], newArray: readonly T[], options?: (Options & { maxEditLength?: undefined; }) | undefined): Change<T[]>[]: oldArray takes any[], not readonly T[]",
      "DiffObject.bind.ts: arrays<T>(oldArray: readonly T[], newArray: readonly T[], options?: Options | undefined): Change<T[]>[] | undefined: oldArray takes any[], not readonly T[]",
      "DiffObject.bind.ts: hunks() is Hunk[] | undefined, not Hunk[]",
      "DiffObject.bind.ts: createPatch() is string | undefined, not string",
      // globals.d.ts does not declare it.
      ...["new Event()", "new CloseEvent()", "new CustomEvent()", "CustomEvent.prototype", "new ErrorEvent()"].flatMap(
        event => notPublished(`Event.bind.ts: ${event}.`, "initEvent"),
      ),
      ...notPublished(
        "EventTarget.bind.ts: ",
        "countEventListeners getEventListeners reportRejection reportRejectionOnNextTick",
      ),
      `EventTarget.bind.ts: new AbortController().signal${takesEvent}`,
      // Only bun:internal-for-testing hands it out.
      "FakeTimers.bind.ts: fakeLibraryTimers is not published",
      "FetchHeaders.bind.ts: lowercaseHeaderNameSIMD is not published",
      // It is `FormData.from`.
      "FormData.bind.ts: from is not published",
      // A `File` is a `Blob` with more members, which C++ adds and no schema describes.
      "FormData.bind.ts: new FormData().get() is string | Blob | null, not FormDataEntryValue | null",
      // globals.d.ts does not declare these.
      ...["toJSON", "length"].map(it => `FormData.bind.ts: new FormData().${it} is not published`),
      "FormData.bind.ts: FormData.from is not published",
      // globals.d.ts does not declare it.
      "GlobalScope.bind.ts: dispatchEvent is not published",
      // An S3File is a Blob with more members, which C++ adds and no schema describes.
      "S3Client.bind.ts: new S3Client().file() has no bucket, presign",
      "S3Client.bind.ts: new S3Client().file().stat() is Promise<unknown> | undefined, not Promise<S3Stats>",
      "S3Client.bind.ts: new S3Client().file().lastModified is not published",
      // bun.d.ts and s3.d.ts do not declare these.
      "Sink.bind.ts: ArrayBufferSink is not published as a function",
      "Sink.bind.ts: new ArrayBufferSink().close is not published",
      "Sink.bind.ts: new ArrayBufferSink().ref is not published",
      "Sink.bind.ts: new ArrayBufferSink().unref is not published",
      "Sink.bind.ts: new ArrayBufferSink()._getFd is not published",
      "Sink.bind.ts: new ArrayBufferSink().sinkId is not published",
      "Sink.bind.ts: new FileSink().close is not published",
      // `undefined` once the sink is done, and what a write answers otherwise.
      "Sink.bind.ts: new FileSink().flush() is number | boolean | Promise<unknown> | undefined, not number | Promise<number>",
      // Published, and a `FileSink` does not read it.
      "Sink.bind.ts: new FileSink().start(options?: { highWaterMark?: number | undefined; } | undefined): void: options takes FileSinkStartOptions | null | undefined, not { highWaterMark?: number | undefined; } | undefined",
      "Sink.bind.ts: new FileSink()._getFd is not published",
      "Sink.bind.ts: new FileSink().sinkId is not published",
      "Sink.bind.ts: new NetworkSink().close is not published",
      "Sink.bind.ts: new NetworkSink()._getFd is not published",
      "Sink.bind.ts: new NetworkSink().sinkId is not published",
      "StructuredClone.bind.ts: structuredCloneAdvanced is not published",
      // Published, and nothing has ever read it.
      "Transpiler.bind.ts: new Transpiler(options?: TranspilerOptions | undefined): Transpiler: options has no jsxOptimizationInline",
      // For the `ws` module.
      ...notPublished(
        "WebSocket.bind.ts: ",
        "createWebSocket createWebSocketOverStream detach feed remoteAddress sendFrame setRef streamClosed",
      ),
      `WebSocket.bind.ts: new WebSocket()${takesEvent}`,
      // For node:worker_threads.
      ...notPublished(
        "Worker.bind.ts: ",
        "binding isMarkedAsUntransferable isMessagePortActive markAsUncloneable markAsUntransferable nodeWorkerConstructor postMessageToParent receiveMessageOnPort setEntryEvaluatedHook setParentPort setStdioPorts",
      ),
      ...notPublished(
        "Worker.bind.ts: new Worker().",
        "getHeapSnapshot getHeapStatistics startCpuProfileInternal stopCpuProfileInternal cpuUsageInternal",
      ),
      `Worker.bind.ts: new Worker()${takesEvent}`,
      // As `takesEvent`, for the `signal` of a Request.
      "filesystem_router.bind.ts: new FileSystemRouter().match(input: string | Request | Response): MatchedRoute | null: input takes string | Request | Response, not string | Request | Response",
      // globals.d.ts does not declare these.
      "resolve_message.bind.ts: new BuildMessage().toJSON is not published",
      "resolve_message.bind.ts: new BuildMessage().column is not published",
      "resolve_message.bind.ts: new BuildMessage().line is not published",
      "resolve_message.bind.ts: new BuildMessage().notes is not published",
      "resolve_message.bind.ts: new BuildMessage().[Symbol.toPrimitive] is not published",
      "resolve_message.bind.ts: new ResolveMessage().toJSON is not published",
      // `undefined` for a message whose metadata is not that of a resolution.
      "resolve_message.bind.ts: new ResolveMessage().code is string | undefined, not string",
      "resolve_message.bind.ts: new ResolveMessage().column is not published",
      "resolve_message.bind.ts: new ResolveMessage().line is not published",
      "resolve_message.bind.ts: new ResolveMessage().requireStack is not published",
      "resolve_message.bind.ts: new ResolveMessage().stack is not published",
      "resolve_message.bind.ts: new ResolveMessage().[Symbol.toPrimitive] is not published",
      // Declared on Request but not implemented.
      "response.bind.ts: new Request().clone() has no keepalive, duplex",
      `response.bind.ts: new Request().clone().signal${takesEvent}`,
      // `undefined` once the socket is closed.
      "server.bind.ts: new ServerWebSocket().remoteAddress is string | undefined, not string",
      // `pendingDeclarations` in test/internal/source-lints/redis-client-types.test.ts.
      "valkey.bind.ts: new RedisClient().psubscribe is not published",
      "valkey.bind.ts: new RedisClient().punsubscribe is not published",
      "valkey.bind.ts: new RedisClient().select is not published",
    ]);
  });

  // The fixture depends on typescript@latest, so this is the current stable release:
  // since 7.0 that is the native (Go-based) compiler, which does not expose a JS
  // compiler API, so unlike the tests above we write a real tsconfig and spawn the CLI.
  // https://devblogs.microsoft.com/typescript/announcing-typescript-7-0-beta/
  describe("TypeScript latest", () => {
    test.skipIf(isDebug)("checks without lib.dom.d.ts", async () => {
      const fixtureDir = await createIsolatedFixture();

      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.compilerOptions.skipLibCheck = false;
      tsconfig.include = ["*.ts", "*.tsx"];
      await Bun.write(join(fixtureDir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(fixtureDir, "node_modules", "typescript", "bin", "tsc"), "-p", "."],
        env: bunEnv,
        cwd: fixtureDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr.trim()).toBe("");
      expect(stdout.trim()).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  // TypeScript 7.1 resolves `import x from "./f" with { type: "text" }` against
  // `declare module "*" with { type: "text" }` (microsoft/TypeScript#63931).
  // bun-types ships those declarations in ts7.1/, reached through
  // package.json#typesVersions, so they are invisible to the compilers above.
  // This run checks the whole fixture through that entry point, plus the
  // fixture/ts7.1 files that only that compiler can type.
  // `>=7.1.0-0` takes the nightly until a 7.1 release exists, then the release.
  describe("TypeScript 7.1", () => {
    test.skipIf(isDebug)("checks the fixture and import attributes through ts7.1/index.d.ts", async () => {
      const fixtureDir = await createIsolatedFixture(["typescript@>=7.1.0-0"]);

      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.compilerOptions.skipLibCheck = false;
      tsconfig.include = ["*.ts", "*.tsx", "ts7.1/*.ts"];
      await Bun.write(join(fixtureDir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(fixtureDir, "node_modules", "typescript", "bin", "tsc"), "-p", "."],
        env: bunEnv,
        cwd: fixtureDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr.trim()).toBe("");
      expect(stdout.trim()).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  // Runs on debug builds too: spawning tsc over a single file is cheap,
  // unlike the in-process LanguageService runs above.
  describe("Bun.mmap", () => {
    test("MMapOptions accepts offset and size", async () => {
      const checkDir = join(TEMP_DIR, "mmap-options-check");
      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.include = ["mmap-options.ts"];
      tsconfig.compilerOptions.typeRoots = [join(BASE_FIXTURE_DIR, "node_modules", "@types")];
      await mkdir(checkDir, { recursive: true });
      await makeTree(checkDir, {
        "tsconfig.json": JSON.stringify(tsconfig, null, 2),
        "mmap-options.ts": `const view = Bun.mmap("./data.bin", { shared: true, sync: false, offset: 4096, size: 1024 });
           view satisfies Uint8Array<ArrayBuffer>;
           Bun.mmap("./data.bin", { offset: 4096 }) satisfies Uint8Array<ArrayBuffer>;
           Bun.mmap("./data.bin", { size: 1024 }) satisfies Uint8Array<ArrayBuffer>;`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(BASE_FIXTURE_DIR, "node_modules", "typescript", "bin", "tsc"), "-p", "."],
        env: bunEnv,
        cwd: checkDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr.trim()).toBe("");
      expect(stdout.trim()).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  // Runs on debug builds too, same as the Bun.mmap block above.
  describe("import.meta.glob", () => {
    // fixture/vite-client/client.d.ts also declares `ImportMeta.glob`, so it needs its own tsc program.
    // tsc loads the declarations in `files` order.
    test.each([
      ["bun-types", ["bun-types.d.ts", "client.d.ts", "main.ts"]],
      ["vite-client", ["client.d.ts", "bun-types.d.ts", "main.ts"]],
    ])("has the type that vite/client declares when %s is loaded first", async (first, files) => {
      const checkDir = join(TEMP_DIR, `import-meta-glob-check-${first}`);
      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.files = files.map(file => `vite-client/${file}`);
      tsconfig.compilerOptions.skipLibCheck = false;
      tsconfig.compilerOptions.typeRoots = [join(BASE_FIXTURE_DIR, "node_modules", "@types")];
      await cp(join(FIXTURE_SOURCE_DIR, "vite-client"), join(checkDir, "vite-client"), { recursive: true });
      await cp(join(FIXTURE_SOURCE_DIR, "utilities.ts"), join(checkDir, "utilities.ts"));
      await Bun.write(join(checkDir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(BASE_FIXTURE_DIR, "node_modules", "typescript", "bin", "tsc"), "-p", "."],
        env: bunEnv,
        cwd: checkDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr.trim()).toBe("");
      expect(stdout.trim()).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  // tsc cannot check what the JSDoc of these two methods in wasm.d.ts says about
  // the buffers. These checks tie those sentences to the running binary.
  describe("WebAssembly.Memory", () => {
    test("toFixedLengthBuffer() and toResizableBuffer() do what their JSDoc says", () => {
      const page = 65536;
      const memory = new WebAssembly.Memory({ initial: 1, maximum: 3 });
      const fixed = memory.buffer;

      // `buffer` is already fixed-length: the call returns it and detaches nothing.
      expect(memory.toFixedLengthBuffer()).toBe(fixed);
      expect(fixed.detached).toBe(false);

      // A resizable ArrayBuffer becomes `buffer`, and the call detaches the fixed-length buffer.
      const resizable = memory.toResizableBuffer();
      expect(resizable).toBeInstanceOf(ArrayBuffer);
      expect(resizable.resizable).toBe(true);
      expect(memory.buffer).toBe(resizable);
      expect(fixed.detached).toBe(true);

      // `buffer` is already resizable: the call returns it and detaches nothing.
      expect(memory.toResizableBuffer()).toBe(resizable);
      expect(resizable.detached).toBe(false);

      // grow() does not detach the resizable buffer, and its byteLength follows the memory.
      memory.grow(1);
      expect(resizable.detached).toBe(false);
      expect(resizable.byteLength).toBe(2 * page);

      // resize() to a larger multiple of 65536 grows the memory.
      resizable.resize(3 * page);
      expect(memory.grow(0)).toBe(3);
      expect(memory.buffer).toBe(resizable);

      // A fixed-length ArrayBuffer becomes `buffer`, and the call detaches the resizable buffer.
      const fixedAgain = memory.toFixedLengthBuffer();
      expect(fixedAgain).toBeInstanceOf(ArrayBuffer);
      expect(fixedAgain.resizable).toBe(false);
      expect(memory.buffer).toBe(fixedAgain);
      expect(resizable.detached).toBe(true);
    });

    // An ASAN build ignores `shared` unless ASAN_OPTIONS has allow_user_segv_handler=1.
    test.skipIf(isASAN)("a shared memory returns a SharedArrayBuffer from both methods, as their JSDoc says", () => {
      // The declared type is `ArrayBuffer`.
      const shared = new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true });
      const sharedFixed = shared.toFixedLengthBuffer() as unknown as SharedArrayBuffer;
      expect(sharedFixed).toBeInstanceOf(SharedArrayBuffer);
      expect(sharedFixed.growable).toBe(false);

      const sharedGrowable = shared.toResizableBuffer() as unknown as SharedArrayBuffer;
      expect(sharedGrowable).toBeInstanceOf(SharedArrayBuffer);
      expect(sharedGrowable.growable).toBe(true);
      expect(shared.buffer as unknown).toBe(sharedGrowable);

      // Neither call detaches a buffer: each earlier buffer still reads the memory.
      new Uint8Array(sharedGrowable)[0] = 7;
      expect(new Uint8Array(sharedFixed)[0]).toBe(7);
      shared.toFixedLengthBuffer();
      expect(new Uint8Array(sharedGrowable)[0]).toBe(7);
    });
  });

  // Runs on debug builds too, same as the Bun.mmap block above.
  describe("TextDecoder", () => {
    test("accepts the encoding labels the runtime supports", async () => {
      const checkDir = join(TEMP_DIR, "text-decoder-encoding-check");
      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.include = ["text-decoder-encodings.ts"];
      tsconfig.compilerOptions.typeRoots = [join(BASE_FIXTURE_DIR, "node_modules", "@types")];
      await mkdir(checkDir, { recursive: true });
      await makeTree(checkDir, {
        "tsconfig.json": JSON.stringify(tsconfig, null, 2),
        "text-decoder-encodings.ts": `new TextDecoder("windows-1251");
           new TextDecoder("shift_jis");
           new TextDecoder("utf8");
           new TextDecoder("latin1");
           new TextDecoder("gb18030", { fatal: true, ignoreBOM: true });
           // @ts-expect-error - the TextDecoder constructor rejects the replacement encoding
           "hz-gb-2312" satisfies Bun.Encoding;
           // @ts-expect-error - not a label the Encoding Standard defines
           "utf-99" satisfies Bun.Encoding;`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(BASE_FIXTURE_DIR, "node_modules", "typescript", "bin", "tsc"), "-p", "."],
        env: bunEnv,
        cwd: checkDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr.trim()).toBe("");
      expect(stdout.trim()).toBe("");
      expect(exitCode).toBe(0);
    });

    // tsc cannot read the runtime's label table in
    // src/runtime/webcore/EncodingLabel.rs, so the fixture carries a literal
    // copy. This check ties that copy to the running binary: every fixture
    // label must construct, and the replacement labels must throw.
    test("the fixture label table matches the runtime", () => {
      const fixture = readFileSync(join(FIXTURE_SOURCE_DIR, "text-encode-decoder.ts"), "utf8");
      const arrayStart = fixture.indexOf("const labels = [");
      const arrayEnd = fixture.indexOf("] as const;", arrayStart);
      expect(arrayStart).toBeGreaterThan(-1);
      expect(arrayEnd).toBeGreaterThan(arrayStart);

      const labels = [...fixture.slice(arrayStart, arrayEnd).matchAll(/"([^"]+)"/g)].map(m => m[1]);
      expect(labels).toHaveLength(222);
      expect(new Set(labels).size).toBe(labels.length);

      const rejected = labels.filter(label => {
        try {
          new TextDecoder(label as Bun.Encoding);
          return false;
        } catch {
          return true;
        }
      });
      expect(rejected).toEqual([]);

      for (const label of [
        "csiso2022kr",
        "hz-gb-2312",
        "iso-2022-cn",
        "iso-2022-cn-ext",
        "iso-2022-kr",
        "replacement",
      ]) {
        expect(() => new TextDecoder(label as Bun.Encoding)).toThrow(RangeError);
      }
    });
  });

  /**
   * Type-checks one source file against the packed bun-types with the given `lib`, under the
   * tsconfig that `bun init` writes.
   *   `typescript`: the directory of the compiler. Without it, the one of the fixture.
   *   `libCheck`: the declaration files are checked too (`skipLibCheck` is off).
   *   `options`: more compiler options.
   */
  async function typeCheckSource(
    name: string,
    lib: string[],
    source: string,
    {
      typescript = join(BASE_FIXTURE_DIR, "node_modules", "typescript"),
      libCheck = false,
      options = {},
    }: { typescript?: string; libCheck?: boolean; options?: Partial<ts.CompilerOptions> } = {},
  ) {
    const checkDir = join(TEMP_DIR, name);
    const tsconfig = structuredClone(sourceTsconfig);
    tsconfig.include = ["check.ts"];
    Object.assign(tsconfig.compilerOptions, options);
    tsconfig.compilerOptions.lib = lib;
    tsconfig.compilerOptions.typeRoots = [join(BASE_FIXTURE_DIR, "node_modules", "@types")];
    if (libCheck) {
      tsconfig.compilerOptions.skipLibCheck = false;
      tsconfig.compilerOptions.skipDefaultLibCheck = false;
    }
    await mkdir(checkDir, { recursive: true });
    await makeTree(checkDir, {
      "tsconfig.json": JSON.stringify(tsconfig, null, 2),
      "check.ts": source,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), join(typescript, "bin", "tsc"), "-p", "."],
      env: bunEnv,
      cwd: checkDir,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
  }

  /** Expects `typeCheckSource` to report no diagnostic. */
  async function checkSource(...args: Parameters<typeof typeCheckSource>) {
    const { stdout, stderr, exitCode } = await typeCheckSource(...args);

    expect(stderr).toBe("");
    expect(stdout).toBe("");
    expect(exitCode).toBe(0);
  }

  // Runs on debug builds too, same as the Bun.mmap block above. These forms run on Bun,
  // and lib.dom rejects them, so they cannot go into the fixture that both configurations check.
  describe("web globals without lib.dom", () => {
    test("follow the runtime", async () => {
      await checkSource(
        "web-globals-no-lib-dom-check",
        ["ESNext"],
        `const url = new URL("https://example.com");
         new Request({ url, method: "POST" });
         Response.redirect(url, { status: 302 });

         // lib.dom has an empty \`WebAssembly.Tag\`, and no tag among the values that a module imports.
         declare const compiled: WebAssembly.Module;
         declare const settings: { trace?: boolean };
         const tag = new WebAssembly.Tag({ parameters: ["i32"] });
         const exception = new WebAssembly.Exception(tag, [1], { traceStack: settings.trace });
         WebAssembly.instantiate(compiled, { env: { thrown: tag, thrownByJavaScript: WebAssembly.JSTag } });
         // @ts-expect-error - a string is not a value that a module imports
         WebAssembly.instantiate(compiled, { env: { thrown: "tag" } });
         // @ts-expect-error - a number is not a tag
         exception.is(42);
         // @ts-expect-error - an object is not a tag
         new WebAssembly.Exception({}, []);

         // @ts-expect-error - the runtime ignores \`endings\` (#11796), so the option is not declared
         new Blob(["a"], { endings: "native" });`,
        { options: { exactOptionalPropertyTypes: true } },
      );
    });
  });

  // Runs on debug builds too, same as the Bun.mmap block above.
  describe("Event and EventTarget", () => {
    test("lib.dom's composedPath() declaration wins when lib.dom is loaded", async () => {
      await checkSource(
        "event-lib-dom-check",
        ["ESNext", "DOM"],
        `// lib.dom declares composedPath(): EventTarget[]. The Node-style tuple
         // declaration must not merge into it (#40574).
         declare const fullPath: EventTarget[];
         export const composed: ReturnType<Event["composedPath"]> = fullPath;`,
      );
    });

    test("the Node-style composedPath() tuple applies without lib.dom", async () => {
      await checkSource(
        "event-no-lib-dom-check",
        ["ESNext"],
        `declare const e: Event;
         export const composed: [EventTarget?] = e.composedPath();`,
      );
    });

    // The runtime has no EventSource (#8474). bun-types still has to declare
    // the variable, because @types/node derives its own declaration from it,
    // so without lib.dom it is declared as `undefined`. With lib.dom the
    // browser declaration applies, like every other UseLibDomIfAvailable global.
    test("EventSource is undefined without lib.dom", async () => {
      await checkSource(
        "eventsource-no-lib-dom-check",
        ["ESNext"],
        `export const absent: undefined = EventSource;
         // @ts-expect-error
         new EventSource("http://localhost");`,
      );
    });

    test("EventSource is lib.dom's when lib.dom is loaded", async () => {
      await checkSource(
        "eventsource-lib-dom-check",
        ["ESNext", "DOM"],
        `export const es: EventSource = new EventSource("http://localhost");
         export const state: 0 | 1 | 2 = EventSource.CONNECTING;
         // @ts-expect-error - the type of the API that Bun does not implement is gone
         export type Gone = Bun.EventSource;
         // @ts-expect-error
         export type GoneMap = Bun.EventSourceEventMap;`,
      );
    });

    // Ties the two declarations above to the binary. When this fails, the
    // runtime gained the global: give it a real declaration in globals.d.ts.
    test("the runtime has no EventSource and no Loader global", () => {
      expect(typeof Reflect.get(globalThis, "EventSource")).toBe("undefined");
      expect(typeof Reflect.get(globalThis, "Loader")).toBe("undefined");
    });
  });

  // With lib.dom loaded, bun-types used to merge its own `values()` and `entries()` into the
  // `FormData` of lib.dom, and a call got the signature of bun-types (#27194).
  // Runs on debug builds too, same as the Bun.mmap block above, but for the cases of TypeScript 5.9.
  // Each case has a folder of its own, so the cases run at the same time.
  describe("FormData", () => {
    test.concurrent("has the types of lib.dom when lib.dom is loaded", async () => {
      await checkSource(
        "formdata-lib-dom-check",
        ["ESNext", "DOM"],
        `declare const form: FormData;
         for (const [name, value] of form.entries()) {
           const entry: [string, FormDataEntryValue] = [name, value];
           if (value instanceof File) value.lastModified;
         }
         for (const value of form.values()) if (value instanceof File) value.lastModified;
         for (const [name, value] of form) if (value instanceof File) name + value.name;
         // An iterator of lib.dom has the iterator helpers. A signature of bun-types beside the
         // one of lib.dom is tried first, and its iterator does not have them.
         export const values = form.values().map(value => value);`,
      );
    });

    test.concurrent("has the types of Bun without lib.dom", async () => {
      await checkSource(
        "formdata-no-lib-dom-check",
        ["ESNext"],
        `declare const form: FormData;
         for (const [name, value] of form.entries()) {
           const entry: [string, Bun.FormDataEntryValue] = [name, value];
           if (value instanceof File) value.lastModified;
         }
         for (const value of form.values()) if (typeof value !== "string") value.lastModified;
         for (const [name, value] of form) if (value instanceof File) name + value.name;
         export {};`,
      );
    });

    // The iteration members have a gate of their own. It is open only when lib.dom is loaded
    // too: a global that a project declares without lib.dom does not take them away.
    test.concurrent("is iterable without lib.dom when a project declares a global of lib.dom.iterable", async () => {
      await checkSource(
        "formdata-stray-global-check",
        ["ESNext"],
        `declare global {
           var NodeList: any;
           var MediaKeyStatusMap: any;
         }
         declare const form: FormData;
         for (const [name, value] of form) if (value instanceof File) name + value.name;
         for (const key of form.keys()) key.toUpperCase();
         declare const headers: Headers;
         for (const [name, value] of headers) name + value;
         for (const [name, value] of headers.entries()) name + value;
         for (const key of headers.keys()) key.toUpperCase();
         export {};`,
      );
    });

    // Before TypeScript 6.0 the iteration members of lib.dom are in lib.dom.iterable.d.ts. A
    // project that loads "DOM" without "DOM.Iterable" gets them from bun-types. This is the one
    // state in which lib.dom declares the interface and a base of bun-types is not empty, so
    // the declaration files are checked too. Release builds only: the compiler is JavaScript.
    describe.skipIf(isDebug)("with the lib.dom of TypeScript 5.9 and no DOM.Iterable", () => {
      let typescript: Promise<string> | undefined;
      const typescript59 = () =>
        (typescript ??= (async () => {
          const directory = join(TEMP_DIR, "typescript-5.9");
          await mkdir(directory, { recursive: true });
          await makeTree(directory, { "package.json": JSON.stringify({ name: "typescript-5.9", private: true }) });
          await $`cd ${directory} && ${bunExe()} add typescript@5.9.3`.env(bunEnv).quiet();
          return join(directory, "node_modules", "typescript");
        })());

      const loops = `declare const form: FormData;
         for (const [name, value] of form) if (value instanceof File) name + value.name;
         for (const value of form.values()) if (value instanceof File) value.lastModified;
         for (const key of form.keys()) key.toUpperCase();
         declare const headers: Headers;
         for (const [name, value] of headers.entries()) name + value;
         for (const [name, value] of headers) name + value;
         export {};`;

      test.concurrent("a FormData and a Headers are iterable", async () => {
        await checkSource("formdata-dom-without-iterable-check", ["ESNext", "DOM"], loops, {
          typescript: await typescript59(),
          libCheck: true,
        });
      });

      // A library of polyfills gives NodeList its iteration members. That does not say that
      // lib.dom.iterable.d.ts is loaded.
      test.concurrent("they stay iterable when a project gives NodeList its iteration members", async () => {
        await checkSource(
          "formdata-dom-with-node-list-entries-check",
          ["ESNext", "DOM"],
          `declare global {
             interface NodeList {
               entries(): IterableIterator<[number, Node]>;
             }
           }
           ${loops}`,
          { typescript: await typescript59(), libCheck: true },
        );
      });
    });

    // What the gate costs. An own member of an interface hides the member of a base. So
    // without lib.dom, a member that a project declares again in `declare global` is the only
    // signature of that member. With lib.dom loaded it is one overload more.
    test.concurrent("an overload that a project adds is one more with lib.dom", async () => {
      await checkSource(
        "formdata-augmented-lib-dom-check",
        ["ESNext", "DOM"],
        `declare global {
           interface FormData {
             get(name: string, index: number): string;
           }
         }
         declare const form: FormData;
         export const value: FormDataEntryValue | null = form.get("name");
         export const values: FormDataIterator<FormDataEntryValue> = form.values();`,
      );
    });

    test.concurrent("a member that a project declares again replaces the gated member without lib.dom", async () => {
      await checkSource(
        "formdata-augmented-check",
        ["ESNext"],
        `declare global {
           // Some versions of TypeScript report that this member is not assignable to the gated one.
           // @ts-ignore
           interface FormData {
             get(name: string, index: number): string;
             entries(): IterableIterator<[string, string]>;
           }
         }
         declare const form: FormData;
         // @ts-expect-error The signature of bun-types is gone: a call with one argument is an error.
         form.get("name");
         export const pairs: IterableIterator<[string, string]> = form.entries();`,
      );
    });
  });

  // Also runs on debug builds: spawned tsc over a single file, like the
  // Bun.mmap check above. @types/node@24 declares `off`/`removeListener` only
  // on EventEmitter, not on `Process`, so the `memoryPressure` overloads in
  // overrides.d.ts used to hide the inherited signatures and reject every
  // other event name (#40003). @types/node >= 26 declares them on `Process`
  // directly, which masks the bug, so this check pins @types/node@24 instead
  // of reusing the base fixture.
  describe("process event methods with @types/node@24", () => {
    test("removeListener and off accept other event names", async () => {
      const checkDir = join(TEMP_DIR, "types-node-24-check");
      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.include = ["index.ts"];
      await mkdir(checkDir, { recursive: true });
      await makeTree(checkDir, {
        "package.json": JSON.stringify({ name: "types-node-24-check", private: true }),
        "tsconfig.json": JSON.stringify(tsconfig, null, 2),
        "index.ts": `process.removeListener("SIGINT", () => {});
           process.off("unhandledRejection", () => {});
           process.removeListener("memoryPressure", () => {});
           process.on("memoryPressure", level => {
             level satisfies "warning" | "critical";
           });`,
      });
      await $`cd ${checkDir} && bun add @types/node@24`.quiet();
      await cp(join(BASE_FIXTURE_DIR, "node_modules", "bun-types"), join(checkDir, "node_modules", "bun-types"), {
        recursive: true,
      });
      await cp(
        join(BASE_FIXTURE_DIR, "node_modules", "@types", "bun"),
        join(checkDir, "node_modules", "@types", "bun"),
        { recursive: true },
      );

      // Guard against resolution drift silently checking the wrong major.
      const nodeTypesPkg = await Bun.file(join(checkDir, "node_modules", "@types", "node", "package.json")).json();
      expect(nodeTypesPkg.version).toStartWith("24.");

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(BASE_FIXTURE_DIR, "node_modules", "typescript", "bin", "tsc"), "-p", "."],
        env: bunEnv,
        cwd: checkDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr.trim()).toBe("");
      expect(stdout.trim()).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  // Runs on debug builds too: one install plus tsc over a single file.
  // With the isolated linker and the global store, bun-types lives under
  // <cache>/links/ and its imports resolve only through the dependencies it
  // declares. The hoisted fallback layer of the project is not on that path,
  // so `import("undici-types")` in bun.d.ts, fetch.d.ts and globals.d.ts
  // fails unless package.json declares undici-types (#43666).
  describe("isolated install with the global store", () => {
    test("bun-types resolves undici-types through its own dependencies", async () => {
      const checkDir = join(TEMP_DIR, "global-store-check");
      const cacheDir = join(checkDir, ".bun-cache");
      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.include = ["index.ts"];
      tsconfig.compilerOptions.types = ["bun-types"];
      tsconfig.compilerOptions.skipLibCheck = false;
      await mkdir(checkDir, { recursive: true });
      await $`cd ${BUN_TYPES_BUILD_DIR} && bun pm pack --destination ${checkDir}`.quiet();
      await makeTree(checkDir, {
        "package.json": JSON.stringify({
          name: "global-store-check",
          private: true,
          devDependencies: {
            "bun-types": `./${BUN_TYPES_TARBALL_NAME}`,
            "@types/node": "latest",
          },
        }),
        "bunfig.toml": `[install]\nlinker = "isolated"\nglobalStore = true\ncache = ${JSON.stringify(cacheDir)}\n`,
        "tsconfig.json": JSON.stringify(tsconfig, null, 2),
        "index.ts": `const headers: Headers = new Headers({ "content-type": "text/plain" });
           const response: Response = await fetch("https://example.com", { headers, proxy: "http://proxy" });
           console.log(response.status, Bun.version);`,
      });

      // CI exports BUN_INSTALL_CACHE_DIR, which overrides bunfig's `cache`.
      // Pin it so the store links land under checkDir. BUN_INSTALL_GLOBAL_STORE
      // overrides bunfig's `globalStore` the same way.
      const installEnv = { ...bunEnv, BUN_INSTALL_CACHE_DIR: cacheDir, BUN_INSTALL_GLOBAL_STORE: "1" };
      await using install = Bun.spawn({
        cmd: [bunExe(), "install"],
        env: installEnv,
        cwd: checkDir,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [installStdout, installStderr, installExitCode] = await Promise.all([
        install.stdout.text(),
        install.stderr.text(),
        install.exited,
      ]);
      expect(installStderr + installStdout).not.toContain("error");
      expect(installExitCode).toBe(0);

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(BASE_FIXTURE_DIR, "node_modules", "typescript", "bin", "tsc"), "-p", "."],
        env: bunEnv,
        cwd: checkDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr.trim()).toBe("");
      expect(stdout.trim()).toBe("");
      expect(exitCode).toBe(0);

      // The project links into the store, so bun-types is not under checkDir.
      // tmpdir() can contain a symlink (/var on macOS), so both sides are real paths.
      const bunTypesRealDir = await realpath(join(checkDir, "node_modules", "bun-types"));
      expect(bunTypesRealDir).toStartWith(await realpath(join(cacheDir, "links")));
      expect(existsSync(join(dirname(bunTypesRealDir), "undici-types", "package.json"))).toBe(true);
    });
  });

  // @types/node declares each builtin under one specifier and re-exports it
  // under the other: `"tls"` was the declaration and `"node:tls"` the re-export
  // until @types/node 25 swapped them. An augmentation in overrides.d.ts that
  // names only one of the two reaches only one layout, so the whole fixture is
  // also checked against the last two majors of the older layout.
  describe.each(["22", "24"])("with @types/node@%s", major => {
    test.skipIf(isDebug)("checks without lib.dom.d.ts", async () => {
      const checkDir = join(TEMP_DIR, `types-node-${major}-fixture`);
      await cp(BASE_FIXTURE_DIR, checkDir, {
        recursive: true,
        filter: source => basename(source) !== "node_modules" && basename(source) !== "bun.lock",
      });
      await Bun.write(join(checkDir, "package.json"), JSON.stringify({ name: "fixture", private: true }));
      await $`cd ${checkDir} && bun add @types/node@${major}`.quiet();
      for (const pkg of ["bun-types", join("@types", "bun")]) {
        await cp(join(BASE_FIXTURE_DIR, "node_modules", pkg), join(checkDir, "node_modules", pkg), {
          recursive: true,
        });
      }

      // Guard against resolution drift silently checking the wrong major.
      const nodeTypesPkg = await Bun.file(join(checkDir, "node_modules", "@types", "node", "package.json")).json();
      expect(nodeTypesPkg.version).toStartWith(`${major}.`);

      const { diagnostics } = await diagnose(checkDir);
      // @types/node <= 24 does not export the `StreamOptions` of "fs", so the
      // "node:fs" augmentation that declares `windowsHandle` cannot reach it.
      expect(diagnostics).toEqual([
        {
          code: 2353,
          line: "fs.ts:31:27",
          message:
            "Object literal may only specify known properties, and 'windowsHandle' does not exist in type 'ReadStreamOptions'.",
        },
        {
          code: 2353,
          line: "fs.ts:32:28",
          message:
            "Object literal may only specify known properties, and 'windowsHandle' does not exist in type 'WriteStreamOptions'.",
        },
      ]);
    });
  });

  // With @types/node >= 25 the bare specifiers are the re-exports. TypeScript 5.9 and 6.0 lose a name that
  // bun-types adds to `"x"` when the project augments `"x"` too, unless `"node:x"` has the name already.
  // The file is the only root file: one that is added to the fixture is loaded after bun-types.
  test.skipIf(isDebug)("a project that augments a module keeps what bun-types adds to it", async () => {
    const checkDir = join(TEMP_DIR, "augmented-modules");
    await mkdir(checkDir, { recursive: true });
    await makeTree(checkDir, {
      "index.ts": `
        import { exists } from "fs/promises";
        import type { BunConnectionOptions } from "tls";

        declare module "fs/promises" {
          interface FileHandle {
            tag?: string;
          }
        }
        declare module "tls" {
          interface TLSSocket {
            tag?: string;
          }
        }

        exists("/etc/passwd") satisfies Promise<boolean>;
        ({ host: "localhost", ca: Bun.file("ca.pem") }) satisfies BunConnectionOptions;
      `,
    });
    await symlink(join(BASE_FIXTURE_DIR, "node_modules"), join(checkDir, "node_modules"), "junction");

    const { diagnostics } = await diagnose(checkDir);
    expect(diagnostics).toEqual([]);
  });

  // @types/node before 22.5 has no "node:sqlite". What bun-types adds to that module must not be an error there.
  test.skipIf(isDebug)("bun-types has no declaration error of its own with @types/node@20", async () => {
    const checkDir = join(TEMP_DIR, "types-node-20");
    await mkdir(checkDir, { recursive: true });
    await makeTree(checkDir, {
      "package.json": JSON.stringify({ name: "fixture", private: true }),
      "index.ts": "export {};\n",
    });
    await $`cd ${checkDir} && bun add @types/node@20`.quiet();
    for (const pkg of ["bun-types", join("@types", "bun")]) {
      await cp(join(BASE_FIXTURE_DIR, "node_modules", pkg), join(checkDir, "node_modules", pkg), { recursive: true });
    }
    const nodeTypesPkg = await Bun.file(join(checkDir, "node_modules", "@types", "node", "package.json")).json();
    expect(nodeTypesPkg.version).toStartWith("20.");

    const { diagnostics } = await diagnose(checkDir);
    // @types/node 20 declares `CompressionStream` and `DecompressionStream` with another type than bun-types
    // does. It reports that in a file of its own.
    expect(diagnostics.filter(d => d.line?.startsWith("node_modules/bun-types"))).toEqual([]);
  });

  describe("Test Globals", () => {
    const code = `
      const test_shouldBeAFunction: Function = test;
      const it_shouldBeAFunction: Function = it;
      const describe_shouldBeAFunction: Function = describe;
      const expect_shouldBeAFunction: Function = expect;
      const beforeAll_shouldBeAFunction: Function = beforeAll;
      const beforeEach_shouldBeAFunction: Function = beforeEach;
      const afterEach_shouldBeAFunction: Function = afterEach;
      const afterAll_shouldBeAFunction: Function = afterAll;
      const jest_shouldBeDefined: object = jest;
      const vi_shouldBeDefined: object = vi;
    `;

    typeTest("checks without lib.dom.d.ts and test-globals references", {
      files: {
        "reference-the-globals.ts": `/// <reference types="bun-types/test-globals" />`,
        "my-test.test.ts": code,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: [],
    });

    typeTest("test-globals FAILS when the test-globals.d.ts is not referenced", {
      files: { "my-test.test.ts": code },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: [
        {
          "code": 2593,
          "line": "my-test.test.ts:2:48",
          "message":
            "Cannot find name 'test'. Do you need to install type definitions for a test runner? Try \`npm i --save-dev @types/jest\` or \`npm i --save-dev @types/mocha\` and then add 'jest' or 'mocha' to the types field in your tsconfig.",
        },
        {
          "code": 2593,
          "line": "my-test.test.ts:3:46",
          "message":
            "Cannot find name 'it'. Do you need to install type definitions for a test runner? Try \`npm i --save-dev @types/jest\` or \`npm i --save-dev @types/mocha\` and then add 'jest' or 'mocha' to the types field in your tsconfig.",
        },
        {
          "code": 2593,
          "line": "my-test.test.ts:4:52",
          "message":
            "Cannot find name 'describe'. Do you need to install type definitions for a test runner? Try \`npm i --save-dev @types/jest\` or \`npm i --save-dev @types/mocha\` and then add 'jest' or 'mocha' to the types field in your tsconfig.",
        },
        {
          "code": 2304,
          "line": "my-test.test.ts:5:50",
          "message": "Cannot find name 'expect'.",
        },
        {
          "code": 2304,
          "line": "my-test.test.ts:6:53",
          "message": "Cannot find name 'beforeAll'.",
        },
        {
          "code": 2593,
          "line": "my-test.test.ts:7:54",
          "message":
            "Cannot find name 'beforeEach'. Do you need to install type definitions for a test runner? Try \`npm i --save-dev @types/jest\` or \`npm i --save-dev @types/mocha\` and then add 'jest' or 'mocha' to the types field in your tsconfig.",
        },
        {
          "code": 2304,
          "line": "my-test.test.ts:8:53",
          "message": "Cannot find name 'afterEach'.",
        },
        {
          "code": 2304,
          "line": "my-test.test.ts:9:52",
          "message": "Cannot find name 'afterAll'.",
        },
        {
          "code": 2304,
          "line": "my-test.test.ts:10:44",
          "message": "Cannot find name 'jest'.",
        },
        {
          "code": 2304,
          "line": "my-test.test.ts:11:42",
          "message": "Cannot find name 'vi'.",
        },
      ],
    });
  });

  // Runs on debug builds too, same as the Bun.mmap block above.
  describe("Socket options", () => {
    typeTest("accept a value that is not set with exactOptionalPropertyTypes", {
      options: { exactOptionalPropertyTypes: true },
      files: {
        "socket-options.ts": `
          declare const settings: { reusePort?: boolean; ipv6Only?: boolean };
          const options = {
            hostname: "::",
            port: 0,
            socket: {},
            reusePort: settings.reusePort,
            ipv6Only: settings.ipv6Only,
          };
          Bun.listen(options);
          Bun.listen({ hostname: "::", port: 0, socket: {}, reusePort: settings.reusePort, ipv6Only: settings.ipv6Only });

          // Bun.connect ignores the two, and takes the same bag.
          declare const listenOptions: Bun.TCPSocketListenOptions;
          Bun.connect(listenOptions);
          Bun.connect({ hostname: "::", port: 0, socket: {}, reusePort: settings.reusePort, ipv6Only: settings.ipv6Only });

          // The address part of a listen bag spreads into Bun.serve.
          const { socket: _socket, data: _data, tls: _tls, ...address } = listenOptions;
          Bun.serve({ ...address, fetch: () => new Response("") });
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        expect(diagnostics.filter(d => d.line?.startsWith("socket-options.ts"))).toEqual([]);
      },
    });
  });

  describe('"vitest" types', () => {
    async function check(fixtureDir: string, types: string[], files: string[]) {
      const tsconfig = structuredClone(sourceTsconfig);
      tsconfig.files = files.map(file => `vitest/${file}`);
      tsconfig.compilerOptions.lib = ["ESNext", "DOM"];
      tsconfig.compilerOptions.types = types;
      tsconfig.compilerOptions.skipLibCheck = false;
      await Bun.write(join(fixtureDir, "tsconfig.vitest.json"), JSON.stringify(tsconfig, null, 2));

      await using proc = Bun.spawn({
        cmd: [bunExe(), join(fixtureDir, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.vitest.json"],
        env: bunEnv,
        cwd: fixtureDir,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
    }

    // Neither entry loads index.d.ts, so a project gets these types without Bun's globals.
    test.each([
      ["bun-types/vitest", ["api.ts", "patterns.ts", "differences.ts", "no-chai.ts"]],
      ["bun-types/vitest-globals", ["globals.ts"]],
    ])('%s declares the "vitest" module', async (entry, files) => {
      expect(await check(BASE_FIXTURE_DIR, [entry], files)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    });

    test("assert and should use chai's types when @types/chai is installed", async () => {
      const fixtureDir = await createIsolatedFixture(["@types/chai"]);
      expect(await check(fixtureDir, ["bun-types/vitest"], ["chai.ts"])).toEqual({
        stdout: "",
        stderr: "",
        exitCode: 0,
      });
    });

    // An ambient declaration would override the types of an installed vitest package.
    test('"types": ["bun"] doesn\'t declare the "vitest" module', async () => {
      const { stdout, exitCode } = await check(BASE_FIXTURE_DIR, ["bun"], ["differences.ts"]);
      expect(stdout).toContain("error TS2307: Cannot find module 'vitest'");
      expect(exitCode).not.toBe(0);
    });
  });

  describe("Bun.write and BunFile.write options", () => {
    typeTest("accept a value that is not set with exactOptionalPropertyTypes", {
      options: { exactOptionalPropertyTypes: true },
      files: {
        "write-options.ts": `
          declare const settings: { createPath?: boolean; type?: string; mode?: number };
          Bun.file("out.txt").write("data", { createPath: settings.createPath, type: settings.type });

          // Each overload of Bun.write.
          const options = { createPath: settings.createPath, mode: settings.mode };
          Bun.write("out.txt", "data", options);
          Bun.write(Bun.file("out.txt"), new Response("data"), { createPath: settings.createPath });
          Bun.write("out.txt", new Response("data"), { createPath: settings.createPath });
          Bun.write(Bun.file("out.txt"), Bun.file("in.txt"), options);
          Bun.write("out.txt", Bun.file("in.txt"), options);
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        expect(diagnostics.filter(d => d.line?.startsWith("write-options.ts"))).toEqual([]);
      },
    });
  });

  describe("bun:bundle feature()", () => {
    typeTest("Registry augmentation restricts feature() to known flags", {
      files: {
        "registry-test.ts": `
          // Augment the Registry to define known flags
          declare module "bun:bundle" {
            interface Registry {
              features: "DEBUG" | "PREMIUM" | "BETA";
            }
          }

          import { feature } from "bun:bundle";

          // Valid flags work
          const a: boolean = feature("DEBUG");
          const b: boolean = feature("PREMIUM");
          const c: boolean = feature("BETA");

          // Invalid flags are caught at compile time
          // @ts-expect-error - "INVALID_FLAG" is not assignable to "DEBUG" | "PREMIUM" | "BETA"
          const invalid: boolean = feature("INVALID_FLAG");

          // @ts-expect-error - typos are caught
          const typo: boolean = feature("DEUBG");
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        const relevantDiagnostics = diagnostics.filter(d => d.line?.startsWith("registry-test.ts"));
        expect(relevantDiagnostics).toEqual([]);
      },
    });

    typeTest("Registry augmentation produces type errors for invalid flags", {
      files: {
        "registry-invalid-test.ts": `
          declare module "bun:bundle" {
            interface Registry {
              features: "ALLOWED_FLAG";
            }
          }

          import { feature } from "bun:bundle";

          // This should cause a type error - INVALID_FLAG is not in Registry.features
          const invalid: boolean = feature("INVALID_FLAG");
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        const relevantDiagnostics = diagnostics.filter(d => d.line?.startsWith("registry-invalid-test.ts"));
        expect(relevantDiagnostics).toEqual([
          {
            "code": 2345,
            "line": "registry-invalid-test.ts:11:44",
            "message": "Argument of type '\"INVALID_FLAG\"' is not assignable to parameter of type '\"ALLOWED_FLAG\"'.",
          },
        ]);
      },
    });

    typeTest("without Registry augmentation, feature() accepts any string", {
      files: {
        "no-registry-test.ts": `
          import { feature } from "bun:bundle";

          // Any string works when Registry.features is not defined
          const a: boolean = feature("ANY_FLAG");
          const b: boolean = feature("ANOTHER_FLAG");
          const c: boolean = feature("whatever");
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        const relevantDiagnostics = diagnostics.filter(d => d.line?.startsWith("no-registry-test.ts"));
        expect(relevantDiagnostics).toEqual([]);
      },
    });
  });

  describe("SQLite options", () => {
    typeTest("accept a value that is not set with exactOptionalPropertyTypes", {
      options: { exactOptionalPropertyTypes: true },
      files: {
        "sqlite-options.ts": `
          import { SQL } from "bun";
          import { Database, type DatabaseOptions } from "bun:sqlite";

          declare const settings: {
            readonly?: boolean;
            create?: boolean;
            readwrite?: boolean;
            safeIntegers?: boolean;
            strict?: boolean;
            deterministic?: boolean;
          };
          declare const bytes: Uint8Array;
          const db = new Database(":memory:", {
            readonly: settings.readonly,
            create: settings.create,
            readwrite: settings.readwrite,
            safeIntegers: settings.safeIntegers,
            strict: settings.strict,
          });
          Database.deserialize(bytes, { readonly: settings.readonly, safeIntegers: settings.safeIntegers });
          db.function("f", { deterministic: settings.deterministic, safeIntegers: settings.safeIntegers }, () => 1);
          db.aggregate("g", { step: () => 1, inverse: undefined, deterministic: settings.deterministic });

          // Bun.SQL passes its options on to bun:sqlite.
          declare const databaseOptions: DatabaseOptions;
          const sqlOptions: SQL.SQLiteOptions = databaseOptions;
          new Database(":memory:", sqlOptions);
          Database.deserialize(bytes, databaseOptions);
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        expect(diagnostics.filter(d => d.line?.startsWith("sqlite-options.ts"))).toEqual([]);
      },
    });
  });

  describe("Plugin onLoad result", () => {
    typeTest("accepts a loader that is not set with exactOptionalPropertyTypes", {
      options: { exactOptionalPropertyTypes: true },
      files: {
        "onload-loader.ts": `
          import type { BunPlugin, Loader } from "bun";

          declare const loader: Loader | undefined;
          export const plugin: BunPlugin = {
            name: "loader-not-set",
            setup(build) {
              build.onLoad({ filter: /\\.md$/ }, () => ({ contents: "", loader }));
            },
          };
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        expect(diagnostics.filter(d => d.line?.startsWith("onload-loader.ts"))).toEqual([]);
      },
    });
  });

  describe("Uint8Array base64 options", () => {
    typeTest("accept a value that is not set with exactOptionalPropertyTypes", {
      // lib.esnext.typedarrays.d.ts declares these methods too. Without it, only bun-types does.
      options: { exactOptionalPropertyTypes: true, lib: ["lib.es2022.d.ts"] },
      files: {
        "base64-options.ts": `
          declare const settings: {
            alphabet?: "base64" | "base64url";
            lastChunkHandling?: "loose" | "strict" | "stop-before-partial";
            omitPadding?: boolean;
          };
          const bytes = Uint8Array.fromBase64("aGVsbG8=", {
            alphabet: settings.alphabet,
            lastChunkHandling: settings.lastChunkHandling,
          });
          bytes.setFromBase64("aGVsbG8=", {
            alphabet: settings.alphabet,
            lastChunkHandling: settings.lastChunkHandling,
          });
          bytes.toBase64({ alphabet: settings.alphabet, omitPadding: settings.omitPadding });
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: diagnostics => {
        expect(diagnostics.filter(d => d.line?.startsWith("base64-options.ts"))).toEqual([]);
      },
    });
  });

  describe("Bunland reaching for JSX", () => {
    typeTest("Bun.markdown.react() returns type compatible with React.ReactElement", {
      packages: ["@types/react", "@types/react-dom"],
      files: {
        "jsx-test.tsx": `
          import {expectType, expectAssignable} from './utilities.ts';
          import type React from "react";

          const markdownResult = Bun.markdown.react("# Hello");
          expectType(markdownResult).is<React.ReactElement<{}, string | React.JSXElementConstructor<any>>>();
          expectAssignable<React.JSX.Element>(markdownResult);

          function App() {
            return <div>{markdownResult}</div>;
          }
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesThatReactDeclareWhenNoDOM,
      diagnostics: [],
    });

    typeTest("Bun.markdown.react() returns unknown if React is not installed", {
      files: {
        "jsx-test.tsx": `
          import {expectType} from './utilities.ts';
          expectType(Bun.markdown.react("# Hello")).is<unknown>();
        `,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: [],
    });
  });

  describe("lib configuration", () => {
    typeTest("checks with no lib at all", {
      options: {
        lib: [],
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: [],
    });

    typeTest("fails with types: [] and no jsx", {
      options: {
        lib: [],
        types: [],
        jsx: ts.JsxEmit.None,
      },
      emptyInterfaces: expectedEmptyInterfacesWhenNoDOM,
      diagnostics: [],
    });

    typeTest("checks with lib.dom.d.ts", {
      options: {
        lib: ["ESNext", "DOM", "DOM.Iterable", "DOM.AsyncIterable"].map(name => `lib.${name.toLowerCase()}.d.ts`),
      },
      emptyInterfaces: new Set([
        "ThisType",
        "GPUExternalTextureBindingLayout",
        "RTCAnswerOptions",
        "RTCOfferAnswerOptions",
        "RTCSetParameterOptions",
        "ReportBody",
        "EXT_color_buffer_float",
        "EXT_float_blend",
        "EXT_frag_depth",
        "EXT_shader_texture_lod",
        "FragmentDirective",
        "MediaSourceHandle",
        "OES_element_index_uint",
        "OES_fbo_render_mipmap",
        "OES_texture_float",
        "OES_texture_float_linear",
        "OES_texture_half_float_linear",
        "PeriodicWave",
        "RTCRtpScriptTransform",
        "WebGLBuffer",
        "WebGLFramebuffer",
        "WebGLProgram",
        "WebGLQuery",
        "WebGLRenderbuffer",
        "WebGLSampler",
        "WebGLShader",
        "WebGLSync",
        "WebGLTexture",
        "WebGLTransformFeedback",
        "WebGLUniformLocation",
        "WebGLVertexArrayObject",
        "WebGLVertexArrayObjectOES",
      ]),
      diagnostics: [
        // lib.dom's Blob has no textStream(); node:buffer's Blob declares it
        // since @types/node 26.5.0 (added to Node.js in v24.19.0 / v26.5.0).
        {
          code: 2741,
          line: "24154.ts:11:3",
          message:
            "Property 'textStream' is missing in type 'Blob' but required in type 'import(\"node:buffer\").Blob'.",
        },
        {
          code: 2769,
          line: "fetch.ts:25:32",
          message:
            "No overload matches this call.\nOverload 1 of 3, '(input: string | Request | URL, init?: RequestInit | undefined): Promise<Response>', gave the following error.\nType 'AsyncGenerator<\"chunk1\" | \"chunk2\", void, unknown>' is not assignable to type 'BodyInit | null | undefined'.\nType 'AsyncGenerator<\"chunk1\" | \"chunk2\", void, unknown>' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.\nOverload 2 of 3, '(input: string | Request | URL, init?: BunFetchRequestInit | undefined): Promise<Response>', gave the following error.\nType 'AsyncGenerator<\"chunk1\" | \"chunk2\", void, unknown>' is not assignable to type 'BodyInit | null | undefined'.\nType 'AsyncGenerator<\"chunk1\" | \"chunk2\", void, unknown>' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.\nOverload 3 of 3, '(input: RequestInfo | URL, init?: RequestInit | undefined): Promise<Response>', gave the following error.\nType 'AsyncGenerator<\"chunk1\" | \"chunk2\", void, unknown>' is not assignable to type 'BodyInit | null | undefined'.\nType 'AsyncGenerator<\"chunk1\" | \"chunk2\", void, unknown>' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.",
        },
        {
          code: 2769,
          line: "fetch.ts:33:32",
          message:
            "No overload matches this call.\nOverload 1 of 3, '(input: string | Request | URL, init?: RequestInit | undefined): Promise<Response>', gave the following error.\nType '{ [Symbol.asyncIterator](): AsyncGenerator<\"data1\" | \"data2\", void, unknown>; }' is not assignable to type 'BodyInit | null | undefined'.\nType '{ [Symbol.asyncIterator](): AsyncGenerator<\"data1\" | \"data2\", void, unknown>; }' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.\nOverload 2 of 3, '(input: string | Request | URL, init?: BunFetchRequestInit | undefined): Promise<Response>', gave the following error.\nType '{ [Symbol.asyncIterator](): AsyncGenerator<\"data1\" | \"data2\", void, unknown>; }' is not assignable to type 'BodyInit | null | undefined'.\nType '{ [Symbol.asyncIterator](): AsyncGenerator<\"data1\" | \"data2\", void, unknown>; }' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.\nOverload 3 of 3, '(input: RequestInfo | URL, init?: RequestInit | undefined): Promise<Response>', gave the following error.\nType '{ [Symbol.asyncIterator](): AsyncGenerator<\"data1\" | \"data2\", void, unknown>; }' is not assignable to type 'BodyInit | null | undefined'.\nType '{ [Symbol.asyncIterator](): AsyncGenerator<\"data1\" | \"data2\", void, unknown>; }' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.",
        },
        {
          code: 2769,
          line: "fetch.ts:168:34",
          message:
            "No overload matches this call.\nOverload 1 of 3, '(input: string | Request | URL, init?: RequestInit | undefined): Promise<Response>', gave the following error.\nType 'SharedArrayBuffer' is not assignable to type 'BodyInit | null | undefined'.\nType 'SharedArrayBuffer' is missing the following properties from type 'ArrayBuffer': resizable, resize, detached, transfer, transferToFixedLength\nOverload 2 of 3, '(input: string | Request | URL, init?: BunFetchRequestInit | undefined): Promise<Response>', gave the following error.\nType 'SharedArrayBuffer' is not assignable to type 'BodyInit | null | undefined'.\nType 'SharedArrayBuffer' is missing the following properties from type 'ArrayBuffer': resizable, resize, detached, transfer, transferToFixedLength\nOverload 3 of 3, '(input: RequestInfo | URL, init?: RequestInit | undefined): Promise<Response>', gave the following error.\nType 'SharedArrayBuffer' is not assignable to type 'BodyInit | null | undefined'.\nType 'SharedArrayBuffer' is missing the following properties from type 'ArrayBuffer': resizable, resize, detached, transfer, transferToFixedLength",
        },
        {
          code: 2353,
          line: "globals.ts:341:5",
          message: "Object literal may only specify known properties, and 'headers' does not exist in type 'string[]'.",
        },
        {
          code: 2345,
          line: "http.ts:43:24",
          message:
            "Argument of type '() => AsyncGenerator<Uint8Array<ArrayBuffer> | \"hey\", void, unknown>' is not assignable to parameter of type 'BodyInit | null | undefined'.",
        },
        {
          code: 2345,
          line: "http.ts:55:24",
          message:
            "Argument of type 'AsyncGenerator<Uint8Array<ArrayBuffer> | \"it works!\", void, unknown>' is not assignable to parameter of type 'BodyInit | null | undefined'.\nType 'AsyncGenerator<Uint8Array<ArrayBuffer> | \"it works!\", void, unknown>' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.",
        },
        {
          code: 2345,
          line: "index.ts:196:14",
          message:
            "Argument of type 'AsyncGenerator<Uint8Array<ArrayBuffer>, void, unknown>' is not assignable to parameter of type 'BodyInit | null | undefined'.\nType 'AsyncGenerator<Uint8Array<ArrayBuffer>, void, unknown>' is missing the following properties from type 'ReadableStream<any>': locked, cancel, getReader, pipeThrough, and 7 more.",
        },
        {
          code: 2345,
          line: "index.ts:322:29",
          message:
            "Argument of type '{ headers: { \"x-bun\": string; }; }' is not assignable to parameter of type 'number'.",
        },
        {
          code: 2769,
          line: "streams.ts:18:3",
          message:
            "No overload matches this call.\nOverload 1 of 3, '(underlyingSource: UnderlyingByteSource, strategy?: { highWaterMark?: number | undefined; } | undefined): ReadableStream<Uint8Array<ArrayBuffer>>', gave the following error.\nType '\"direct\"' is not assignable to type '\"bytes\"'.",
        },
        {
          code: 2339,
          line: "streams.ts:20:16",
          message: "Property 'write' does not exist on type 'ReadableByteStreamController'.",
        },
        {
          code: 2345,
          line: "streams.ts:63:66",
          message: "Argument of type '\"brotli\"' is not assignable to parameter of type 'CompressionFormat'.",
        },
        {
          code: 2345,
          line: "streams.ts:63:113",
          message: "Argument of type '\"brotli\"' is not assignable to parameter of type 'CompressionFormat'.",
        },
        {
          code: 2345,
          line: "streams.ts:64:66",
          message: "Argument of type '\"zstd\"' is not assignable to parameter of type 'CompressionFormat'.",
        },
        {
          code: 2345,
          line: "streams.ts:64:111",
          message: "Argument of type '\"zstd\"' is not assignable to parameter of type 'CompressionFormat'.",
        },
        {
          code: 2353,
          line: "websocket.ts:25:5",
          message:
            "Object literal may only specify known properties, and 'protocols' does not exist in type 'string[]'.",
        },
        {
          code: 2353,
          line: "websocket.ts:30:5",
          message:
            "Object literal may only specify known properties, and 'protocol' does not exist in type 'string[]'.",
        },
        {
          code: 2353,
          line: "websocket.ts:35:5",
          message:
            "Object literal may only specify known properties, and 'protocol' does not exist in type 'string[]'.",
        },
        {
          code: 2353,
          line: "websocket.ts:43:5",
          message: "Object literal may only specify known properties, and 'headers' does not exist in type 'string[]'.",
        },
        {
          code: 2353,
          line: "websocket.ts:51:5",
          message:
            "Object literal may only specify known properties, and 'protocols' does not exist in type 'string[]'.",
        },
        {
          code: 2551,
          line: "websocket.ts:206:17",
          message: "Property 'URL' does not exist on type 'WebSocket'. Did you mean 'url'?",
        },
        {
          code: 2322,
          line: "websocket.ts:210:3",
          message: "Type '\"nodebuffer\"' is not assignable to type 'BinaryType'.",
        },
        {
          code: 2339,
          line: "websocket.ts:256:6",
          message: "Property 'ping' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:259:6",
          message: "Property 'ping' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:263:6",
          message: "Property 'ping' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:267:6",
          message: "Property 'ping' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:270:6",
          message: "Property 'pong' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:273:6",
          message: "Property 'pong' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:277:6",
          message: "Property 'pong' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:281:6",
          message: "Property 'pong' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "websocket.ts:284:6",
          message: "Property 'terminate' does not exist on type 'WebSocket'.",
        },
        {
          code: 2339,
          line: "worker.ts:23:11",
          message: "Property 'ref' does not exist on type 'Worker'.",
        },
        {
          code: 2339,
          line: "worker.ts:24:11",
          message: "Property 'unref' does not exist on type 'Worker'.",
        },
        {
          code: 2339,
          line: "worker.ts:25:11",
          message: "Property 'threadId' does not exist on type 'Worker'.",
        },
      ],
    });
  });
});

const expectedEmptyInterfacesWhenNoDOM = new Set(["ThisType"]);

const expectedEmptyInterfacesThatReactDeclareWhenNoDOM = new Set([
  ...expectedEmptyInterfacesWhenNoDOM,
  "Document",
  "DataTransfer",
  "StyleMedia",
  "Element",
  "DocumentFragment",
  "HTMLElement",
  "HTMLAnchorElement",
  "HTMLAreaElement",
  "HTMLAudioElement",
  "HTMLBaseElement",
  "HTMLBodyElement",
  "HTMLBRElement",
  "HTMLButtonElement",
  "HTMLCanvasElement",
  "HTMLDataElement",
  "HTMLDataListElement",
  "HTMLDetailsElement",
  "HTMLDialogElement",
  "HTMLDivElement",
  "HTMLDListElement",
  "HTMLEmbedElement",
  "HTMLFieldSetElement",
  "HTMLFormElement",
  "HTMLHeadingElement",
  "HTMLHeadElement",
  "HTMLHRElement",
  "HTMLHtmlElement",
  "HTMLIFrameElement",
  "HTMLImageElement",
  "HTMLInputElement",
  "HTMLModElement",
  "HTMLLabelElement",
  "HTMLLegendElement",
  "HTMLLIElement",
  "HTMLLinkElement",
  "HTMLMapElement",
  "HTMLMetaElement",
  "HTMLMeterElement",
  "HTMLObjectElement",
  "HTMLOListElement",
  "HTMLOptGroupElement",
  "HTMLOptionElement",
  "HTMLOutputElement",
  "HTMLParagraphElement",
  "HTMLParamElement",
  "HTMLPreElement",
  "HTMLProgressElement",
  "HTMLQuoteElement",
  "HTMLSlotElement",
  "HTMLScriptElement",
  "HTMLSelectElement",
  "HTMLSourceElement",
  "HTMLSpanElement",
  "HTMLStyleElement",
  "HTMLTableElement",
  "HTMLTableColElement",
  "HTMLTableDataCellElement",
  "HTMLTableHeaderCellElement",
  "HTMLTableRowElement",
  "HTMLTableSectionElement",
  "HTMLTemplateElement",
  "HTMLTextAreaElement",
  "HTMLTimeElement",
  "HTMLTitleElement",
  "HTMLTrackElement",
  "HTMLUListElement",
  "HTMLVideoElement",
  "HTMLWebViewElement",
  "SVGElement",
  "SVGSVGElement",
  "SVGCircleElement",
  "SVGClipPathElement",
  "SVGDefsElement",
  "SVGDescElement",
  "SVGEllipseElement",
  "SVGFEBlendElement",
  "SVGFEColorMatrixElement",
  "SVGFEComponentTransferElement",
  "SVGFECompositeElement",
  "SVGFEConvolveMatrixElement",
  "SVGFEDiffuseLightingElement",
  "SVGFEDisplacementMapElement",
  "SVGFEDistantLightElement",
  "SVGFEDropShadowElement",
  "SVGFEFloodElement",
  "SVGFEFuncAElement",
  "SVGFEFuncBElement",
  "SVGFEFuncGElement",
  "SVGFEFuncRElement",
  "SVGFEGaussianBlurElement",
  "SVGFEImageElement",
  "SVGFEMergeElement",
  "SVGFEMergeNodeElement",
  "SVGFEMorphologyElement",
  "SVGFEOffsetElement",
  "SVGFEPointLightElement",
  "SVGFESpecularLightingElement",
  "SVGFESpotLightElement",
  "SVGFETileElement",
  "SVGFETurbulenceElement",
  "SVGFilterElement",
  "SVGForeignObjectElement",
  "SVGGElement",
  "SVGImageElement",
  "SVGLineElement",
  "SVGLinearGradientElement",
  "SVGMarkerElement",
  "SVGMaskElement",
  "SVGMetadataElement",
  "SVGPathElement",
  "SVGPatternElement",
  "SVGPolygonElement",
  "SVGPolylineElement",
  "SVGRadialGradientElement",
  "SVGRectElement",
  "SVGSetElement",
  "SVGStopElement",
  "SVGSwitchElement",
  "SVGSymbolElement",
  "SVGTextElement",
  "SVGTextPathElement",
  "SVGTSpanElement",
  "SVGUseElement",
  "SVGViewElement",
  "Text",
  "TouchList",
  "WebGLRenderingContext",
  "WebGL2RenderingContext",
  "TrustedHTML",
  "MediaStream",
  "MediaSource",
]);
