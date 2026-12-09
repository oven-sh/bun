"use on demand";
"use among threads";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../rust/bytes.ts";
import { parseU32 } from "../../rust/integers.ts";
import { saturatingAddU8 } from "../../rust/rare.ts";
import { pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { bitOf, ch, ctz64, int, latin1, letters, subarray, u64, wrapU64 } from "dough";
import { NodeKind } from "../ahead.ts";
import { split } from "../bun-core/string/immutable.ts";
import { filled3U64 } from "../common/members.ts";
import type { Class, EnumMember, ExportSpec, Func, ImportSpec, Member, Param, Prop, TypeParam } from "./ast/decl.ts";
import type { Expr } from "./ast/expr.ts";
import { PAT_TAG_COUNT, type Pat, type PatTag } from "./ast/pat.ts";
import { type Case, STMT_TAG_COUNT, type Stmt, type StmtTag, type VarDecl } from "./ast/stmt.ts";
import { TYPE_TAG_COUNT, type TypeNode, type TypeTag } from "./ast/ty.ts";
import type { Node } from "./ast/walk.ts";
import { pluginDocsDirectory } from "./docs.ts";
import type { Literal } from "./literal.ts";
import { copied3U64 } from "./members.ts";
import type { File } from "./runner.ts";
import type { SemanticSymbol } from "./semantic/index.ts";
import type { FxHasher } from "../model/rustc-hash.ts";
import { type BinOp, EXPR_TAG_COUNT, ExprTag, type UnOp, mentionBit } from "../sema/hir.ts";
import type { Json } from "../sema/json.ts";
import { hashConst } from "../wyhash/index.ts";

/** Where a rule comes from. It determines the prefix of the rule's name in a config. */
export const enum Plugin {
  /** `no-debugger` */
  Eslint,
  /** `@typescript-eslint/no-explicit-any` */
  TypeScript,
  /** `react-hooks/rules-of-hooks` */
  ReactHooks,
  /** `import/no-cycle` */
  Import,
  /** `n/no-unsupported-features/es-syntax` */
  Node,
  /** `oxc/no-accumulating-spread` */
  Oxc,
  /** `unicorn/no-null` */
  Unicorn,
  /** `react/jsx-key` */
  React,
  /** `react-perf/jsx-no-new-object-as-prop` */
  ReactPerf,
  /** `jsx-a11y/alt-text` */
  JsxA11y,
  /** `@next/next/no-img-element` */
  Nextjs,
  /** `promise/param-names` */
  Promise,
  /** `jest/no-focused-tests` */
  Jest,
  /** `vitest/no-focused-tests` */
  Vitest,
  /** `jsdoc/require-param` */
  Jsdoc,
  /** `vue/no-dupe-keys` */
  Vue,
  /** `bun/no-eager-dynamic-import` */
  Bun,
  /** `bun:test/no-focused-tests` */
  BunTest,
  /** `prettier/prettier` */
  Prettier,
  /** `json/no-duplicate-keys` */
  Json,
  /** `markdown/no-html` */
  Markdown,
}

/** A plugin's names, and which implementation runs it. */
class Names implements Value {
  constructor(
    /**
     * The prefixes allowed before the `/`. The first one is used in the name that a rule is reported under, and it's
     * the usual name with ESLint. The others are oxlint's names for the plugin.
     */
    readonly prefixes: Lasting<string[]>,
    readonly underEslint: UnderEslint,
    readonly has: Has,
  ) {}
}

/** Which implementation runs a plugin's rules under an ESLint config. */
const enum UnderEslintKind {
  /** The built-in rules, and no tool's config has to list the plugin. These are ESLint's own rules and Bun's. */
  Always,
  /** The built-in rules. There's no package that could run instead. */
  Here,
  /**
   * The built-in rules, replacing those of the package with this name. The package is still loaded for the rules
   * that aren't built in. Without a name, it doesn't matter what the config's plugin says it's called. The second
   * field is the package version that the built-in rules match.
   */
  Replaces,
  /**
   * Like `Replaces`, for a plugin that defines [languages](crate::languages) and rules for files in those
   * languages. Only ESLint has languages, so the plugin doesn't exist with any other config, or without a config.
   */
  Languages,
  /**
   * The project's package, which has different messages and options. The built-in rules are oxlint's, for an oxlint
   * config.
   */
  Package,
}
type UnderEslint =
  | { readonly kind: UnderEslintKind.Always }
  | { readonly kind: UnderEslintKind.Here }
  | { readonly kind: UnderEslintKind.Replaces; readonly first: string | null; readonly second: string }
  | { readonly kind: UnderEslintKind.Languages; readonly first: string; readonly second: string }
  | { readonly kind: UnderEslintKind.Package };

/**
 * How many of a plugin's rules are built in. With `Part`, an unknown rule that's only mentioned in a comment is
 * assumed to belong to the package, so it isn't an error.
 */
const enum Has {
  Whole,
  Part,
  /** oxlint has the plugin built in. Its config can list the plugin and its rules, but they don't run. */
  Nothing,
}

const RULEPLUGINNAMES_FOLDED: Lasting<Names[]> = [
  pluginNames(Plugin.Eslint),
  pluginNames(Plugin.TypeScript),
  pluginNames(Plugin.ReactHooks),
  pluginNames(Plugin.Import),
  pluginNames(Plugin.Node),
  pluginNames(Plugin.Oxc),
  pluginNames(Plugin.Unicorn),
  pluginNames(Plugin.React),
  pluginNames(Plugin.ReactPerf),
  pluginNames(Plugin.JsxA11y),
  pluginNames(Plugin.Nextjs),
  pluginNames(Plugin.Promise),
  pluginNames(Plugin.Jest),
  pluginNames(Plugin.Vitest),
  pluginNames(Plugin.Jsdoc),
  pluginNames(Plugin.Vue),
  pluginNames(Plugin.Bun),
  pluginNames(Plugin.BunTest),
  pluginNames(Plugin.Prettier),
  pluginNames(Plugin.Json),
  pluginNames(Plugin.Markdown),
];

export function pluginEq(self: Plugin, other: Plugin): boolean {
  return self === other;
}

export type Rule = object & {
  narrow?(file: File): On;
  onExpr?(it: Expr, cx: unknown): void;
  onOptionalChain?(it: Expr, cx: unknown): void;
  onBinary?(it: Expr, cx: unknown): void;
  onUnary?(it: Expr, cx: unknown): void;
  onStmt?(it: Stmt, cx: unknown): void;
  onTy?(it: TypeNode, cx: unknown): void;
  onPat?(it: Pat, cx: unknown): void;
  onFunc?(it: Func, cx: unknown): void;
  onClass?(it: Class, cx: unknown): void;
  onMember?(it: Member, cx: unknown): void;
  onProp?(it: Prop, cx: unknown): void;
  onParam?(it: Param, cx: unknown): void;
  onTypeParam?(it: TypeParam, cx: unknown): void;
  onVarDecl?(it: VarDecl, cx: unknown): void;
  onCase?(it: Case, cx: unknown): void;
  onEnumMember?(it: EnumMember, cx: unknown): void;
  onImportSpec?(it: ImportSpec, cx: unknown): void;
  onExportSpec?(it: ExportSpec, cx: unknown): void;
  onSymbol?(it: SemanticSymbol, cx: unknown): void;
  onStringLiteral?(it: Literal, cx: unknown): void;
  onNumberLiteral?(it: Literal, cx: unknown): void;
  onNode?(it: Node, cx: unknown): void;
  enter?(it: Node, cx: unknown): void;
  exit?(it: Node, cx: unknown): void;
  finish?(cx: unknown): void;
};

/**
 * Frameworks and test runners that have their own lint plugin. `bun lint` detects them from package.json, so that
 * `[lint.categories]` doesn't enable Next.js rules in a project that doesn't use Next.js.
 */
export type Frameworks = u8;

/** The configs published by ESLint and typescript-eslint that enable the rule. */
type Presets = u8;

/**
 * A message that a rule reports. `{{name}}` in `text` is replaced with the value passed to
 * `Report.data`.
 */
export class Message implements Value {
  constructor(
    /** ESLint's `messageId`. */
    readonly id: string,
    readonly text: string,
    /** True if `text` contains a `{{`. */
    readonly mayHavePlaceholders: boolean,
    /**
     * A hash of `id` and `text`. `oxlintHelp` uses it with `Meta.key` to look up the help
     * for a rule's message. `id` and `text` are constants, so both keys are too.
     */
    readonly key: u32,
  ) {}

  static new(id: string, text: string): Message {
    let at: usize = 1;
    let mayHavePlaceholders: boolean = false;
    while (at < text.length) {
      mayHavePlaceholders ||= text.charCodeAt(at - 1) === ch("{") && text.charCodeAt(at) === ch("{");
      at++;
    }
    return new Message(
      id,
      text,
      mayHavePlaceholders,
      /* key */ int(hashConst(hashConst(0n, bytesNear(id)), bytesNear(text)) & 0xffffffffn),
    );
  }
}

export function pluginHash_123(self: Plugin, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

export const PLUGIN_ALL: Lasting<Plugin[]> = [
  Plugin.Eslint,
  Plugin.TypeScript,
  Plugin.ReactHooks,
  Plugin.Import,
  Plugin.Node,
  Plugin.Oxc,
  Plugin.Unicorn,
  Plugin.React,
  Plugin.ReactPerf,
  Plugin.JsxA11y,
  Plugin.Nextjs,
  Plugin.Promise,
  Plugin.Jest,
  Plugin.Vitest,
  Plugin.Jsdoc,
  Plugin.Vue,
  Plugin.Bun,
  Plugin.BunTest,
  Plugin.Prettier,
  Plugin.Json,
  Plugin.Markdown,
];

function pluginNames(self: Plugin): Names {
  switch (self) {
    case Plugin.Eslint:
      return new Names(["", "eslint"], { kind: UnderEslintKind.Always }, Has.Whole);
    case Plugin.TypeScript:
      return new Names(
        ["@typescript-eslint", "typescript-eslint", "typescript"],
        { kind: UnderEslintKind.Replaces, first: null, second: "8.71.1" },
        Has.Whole,
      );
    case Plugin.ReactHooks:
      return new Names(
        ["react-hooks", "react_hooks"],
        { kind: UnderEslintKind.Replaces, first: "eslint-plugin-react-hooks", second: "7.1.1" },
        Has.Part,
      );
    case Plugin.Import:
      return new Names(
        ["import", "import-x"],
        { kind: UnderEslintKind.Replaces, first: "eslint-plugin-import", second: "2.32.0" },
        Has.Part,
      );
    case Plugin.Node:
      return new Names(["n", "node"], { kind: UnderEslintKind.Replaces, first: "eslint-plugin-n", second: "18.4.1" }, Has.Part);
    case Plugin.Oxc:
      return new Names(["oxc"], { kind: UnderEslintKind.Here }, Has.Part);
    case Plugin.Unicorn:
      return new Names(["unicorn"], { kind: UnderEslintKind.Package }, Has.Part);
    case Plugin.React:
      return new Names(
        ["react", "react-hooks", "react_hooks"],
        { kind: UnderEslintKind.Replaces, first: "eslint-plugin-react", second: "7.37.5" },
        Has.Part,
      );
    case Plugin.ReactPerf:
      return new Names(["react-perf", "react_perf"], { kind: UnderEslintKind.Package }, Has.Part);
    case Plugin.JsxA11y:
      return new Names(["jsx-a11y", "jsx_a11y"], { kind: UnderEslintKind.Package }, Has.Part);
    case Plugin.Nextjs:
      return new Names(["@next/next", "nextjs"], { kind: UnderEslintKind.Package }, Has.Part);
    case Plugin.Promise:
      return new Names(["promise"], { kind: UnderEslintKind.Package }, Has.Part);
    case Plugin.Jest:
      return new Names(["jest"], { kind: UnderEslintKind.Package }, Has.Part);
    case Plugin.Vitest:
      return new Names(["vitest"], { kind: UnderEslintKind.Package }, Has.Part);
    case Plugin.Jsdoc:
      return new Names(["jsdoc"], { kind: UnderEslintKind.Package }, Has.Nothing);
    case Plugin.Vue:
      return new Names(["vue"], { kind: UnderEslintKind.Package }, Has.Nothing);
    case Plugin.Bun:
      return new Names(["bun"], { kind: UnderEslintKind.Always }, Has.Whole);
    case Plugin.BunTest:
      return new Names(["bun:test"], { kind: UnderEslintKind.Always }, Has.Whole);
    case Plugin.Prettier:
      return new Names(["prettier"], { kind: UnderEslintKind.Replaces, first: "eslint-plugin-prettier", second: "5.5.6" }, Has.Whole);
    case Plugin.Json:
      return new Names(["json"], { kind: UnderEslintKind.Languages, first: "@eslint/json", second: "2.1.1" }, Has.Whole);
    default:
      return new Names(["markdown"], { kind: UnderEslintKind.Languages, first: "@eslint/markdown", second: "8.0.3" }, Has.Whole);
  }
}

/** The part before the `/` in the name that a rule is reported under. Empty for ESLint's own rules. */
export function pluginPrefix(self: Plugin): string {
  "use inline";
  const all = RULEPLUGINNAMES_FOLDED[self].prefixes;
  if (all.length > 0) {
    const prefix = all[0];
    return prefix;
  }
  return "";
}

function pluginHasPrefix(self: Plugin, prefix: Bytes): boolean {
  return RULEPLUGINNAMES_FOLDED[self].prefixes.some(x => isText(prefix, x));
}

/** True if its rules can be configured without listing the plugin. A project plugin with the same name shadows it. */
export function pluginIsAlwaysAvailable(self: Plugin): boolean {
  return RULEPLUGINNAMES_FOLDED[self].underEslint.kind === UnderEslintKind.Always;
}

export function pluginIsWhole(self: Plugin): boolean {
  return RULEPLUGINNAMES_FOLDED[self].has === Has.Whole;
}

/** True if none of its rules are built in. */
export function pluginHasNoRules(self: Plugin): boolean {
  return RULEPLUGINNAMES_FOLDED[self].has === Has.Nothing;
}

function pluginIsOxlintOnly(self: Plugin): boolean {
  "use inline";
  return RULEPLUGINNAMES_FOLDED[self].underEslint.kind === UnderEslintKind.Package;
}

/** The plugin that a config or comment calls `prefix`, by its usual ESLint name or by one of oxlint's names. */
export function pluginFromPrefix(prefix: Bytes): Plugin | null {
  // `react-hooks` is also one of oxlint's names for its `react`.
  let found: Plugin | null = null;
  for (const item of PLUGIN_ALL) {
    if (pluginIsOxlintOnly(item)) continue;
    if (isText(prefix, pluginPrefix(item))) {
      found = item;
      break;
    }
  }
  if (found !== null) return found;
  let plugin: Plugin | null = null;
  for (const item of PLUGIN_ALL) {
    if (pluginIsOxlintOnly(item)) continue;
    if (pluginHasPrefix(item, prefix)) {
      plugin = item;
      break;
    }
  }
  return plugin;
}

/**
 * Same, for an oxlint config and the comments of a file linted with one. oxlint has more plugins built in. With
 * ESLint those are packages in the project.
 */
export function pluginFromOxlintPrefix(prefix: Bytes): Plugin | null {
  let found: Plugin | null = null;
  for (const item of PLUGIN_ALL) {
    if (pluginIsOxlintOnly(item) && pluginHasPrefix(item, prefix)) {
      found = item;
      break;
    }
  }
  const it = found ?? pluginFromPrefix(prefix);
  const rulePlugin = it !== null ? (RULEPLUGINNAMES_FOLDED[it].underEslint.kind !== UnderEslintKind.Languages ? it : null) : null;
  return rulePlugin !== null ? pluginInOxlint(rulePlugin) : null;
}

/**
 * True if the built-in rules replace the package's for the plugin that an ESLint config registers as `prefix`.
 * That requires the plugin's usual prefix and the matching package. `package` is the name the plugin reports for
 * itself, if any.
 */
export function pluginReplacesPackage(prefix: Bytes, package_: Bytes | null): boolean {
  let found: boolean = false;
  for (const item of PLUGIN_ALL) {
    const underEslint = RULEPLUGINNAMES_FOLDED[item].underEslint;
    let holds: boolean;
    switch (underEslint.kind) {
      case UnderEslintKind.Replaces: {
        const usual = underEslint.first;
        // The prefix alone isn't enough: `json` is also the prefix that ESLint derives from eslint-plugin-json.
        holds = isText(prefix, pluginPrefix(item)) && (!(usual !== null && package_ !== null) || isText(package_, usual));
        break;
      }
      case UnderEslintKind.Languages: {
        const usual = underEslint.first;
        holds = isText(prefix, pluginPrefix(item)) && package_ !== null && isText(package_, usual);
        break;
      }
      case UnderEslintKind.Always:
      case UnderEslintKind.Here:
      case UnderEslintKind.Package:
        holds = false;
        break;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if, with an ESLint config, the built-in rules run for the plugin usually called `prefix`. */
export function pluginIsNativeUnderEslint(prefix: Bytes): boolean {
  return pluginReplacesPackage(prefix, null);
}

/** The package version that the built-in rules match, if they replace a package. */
export function pluginFollows(self: Plugin): string | null {
  "use inline";
  const underEslint = RULEPLUGINNAMES_FOLDED[self].underEslint;
  if (underEslint.kind === UnderEslintKind.Replaces || underEslint.kind === UnderEslintKind.Languages) return underEslint.second;
  return null;
}

/** The package that the built-in rules replace, if they only replace that specific package. */
export function pluginPackage(self: Plugin): string | null {
  const underEslint = RULEPLUGINNAMES_FOLDED[self].underEslint;
  switch (underEslint.kind) {
    case UnderEslintKind.Replaces: {
      const package_ = underEslint.first;
      return package_;
    }
    case UnderEslintKind.Languages:
      return underEslint.first;
    case UnderEslintKind.Always:
    case UnderEslintKind.Here:
    case UnderEslintKind.Package:
      return null;
  }
}

/**
 * Prefixes accepted for this plugin's rules when there's no ESLint or oxlint config. Includes every name that either
 * tool uses. The first one is `Plugin.prefix`.
 */
export function pluginSpellings(self: Plugin): Lasting<string[]> {
  // oxlint accepts both prefixes for both plugins. Here `react-hooks/` only works for the hooks rules.
  if (self === Plugin.ReactHooks) return ["react-hooks", "react_hooks", "react"];
  if (self === Plugin.React) return ["react"];
  if (RULEPLUGINNAMES_FOLDED[self].underEslint.kind === UnderEslintKind.Languages) return [];
  return RULEPLUGINNAMES_FOLDED[self].prefixes;
}

/** The framework or test runner this plugin's rules target. Empty for general-purpose plugins. */
export function pluginFramework(self: Plugin): Frameworks {
  switch (self) {
    case Plugin.React:
    case Plugin.ReactHooks:
    case Plugin.ReactPerf:
    case Plugin.JsxA11y:
      return FRAMEWORKS_REACT;
    case Plugin.Nextjs:
      return FRAMEWORKS_NEXT;
    case Plugin.Jest:
      return FRAMEWORKS_JEST;
    case Plugin.Vitest:
      return FRAMEWORKS_VITEST;
    default:
      return 0;
  }
}

/** The oxlint plugin that has this plugin's rules. The `react-hooks` rules are in its `react`. */
export function pluginInOxlint(self: Plugin): Plugin {
  "use inline";
  if (self === Plugin.ReactHooks) return Plugin.React;
  return self;
}

const FRAMEWORKS_REACT: Frameworks = 1 << 0;

const FRAMEWORKS_NEXT: Frameworks = 1 << 1;

const FRAMEWORKS_JEST: Frameworks = 1 << 2;

const FRAMEWORKS_VITEST: Frameworks = 1 << 3;

/** The npm package name for each flag. */
export const FRAMEWORKS_PACKAGES: [[string, Frameworks], [string, Frameworks], [string, Frameworks], [string, Frameworks]] = [
  ["react", FRAMEWORKS_REACT],
  ["next", FRAMEWORKS_NEXT],
  ["jest", FRAMEWORKS_JEST],
  ["vitest", FRAMEWORKS_VITEST],
];

/** The major and minor version in `version`. */
export function minorOf(version: Bytes): [u32, u32] | null {
  const parts = split(version, letters("."));
  const f = (): u32 | null => {
    const bytes = parts.next();
    if (bytes === null) return null;
    if (!isUtf8(bytes)) return null;
    return parseU32(latin1(bytes), 10);
  };
  const f2 = f();
  if (f2 === null) return null;
  const f22 = (): u32 | null => {
    const bytes = parts.next();
    if (bytes === null) return null;
    if (!isUtf8(bytes)) return null;
    return parseU32(latin1(bytes), 10);
  };
  const f222 = f22();
  if (f222 === null) return null;
  return [f2, f222];
}

/** ESLint's `meta.type`. */
export const enum Kind {
  /** Code that is an error or may be confusing. */
  Problem,
  /** Code that could be written in a better way. */
  Suggestion,
  /** Whitespace, semicolons, commas, parentheses. */
  Layout,
  /** The rule doesn't specify one. */
  None,
}

/** ESLint's `meta.fixable`. */
export const enum Fixable {
  No,
  Code,
  Whitespace,
}

/** When the original rule reports. This determines the order of reports that start at the same position. */
export const enum When {
  /** Before any node, rule by rule: an oxlint rule's `runOnce`, or `Meta.reportsOnCreation`. */
  Once,
  /** In a listener called on entering a node. Longer nodes come first. */
  Entering,
  /** `Report.bySelector` */
  EnteringBySelector,
  /** `Report.shorterFirst` */
  EnteringShorterFirst,
  /** `Meta.reportsOnExit` */
  Leaving,
  /** `Meta.reportsOnCodePathEnd` */
  LeavingCodePath,
  /** `Meta.reportsAtTheEnd` */
  AtTheEnd,
  /** After everything else, longer nodes first. This is for tsgolint's reports. */
  Last,
}

/** ESLint's `meta`. */
export class Meta implements Value {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  constructor(
    /** Without the plugin's prefix. */
    readonly name: string,
    readonly plugin: Plugin,
    readonly kind: Kind,
    public fixable: Fixable,
    public hasSuggestions: boolean,
    public presets: Presets,
    /**
     * The rule only runs on files of a type-checked program, where `File.types` never
     * fails.
     */
    public requiresTypes: boolean,
    /** The rule also runs without types, and uses them in files that have them. */
    public usesTypes: boolean,
    public isDeprecated: boolean,
    /** The ESLint rule that this typescript-eslint rule replaces. */
    public extendsBaseRule: string | null,
    /**
     * For a rule without types: the typescript-eslint rule that checks the same thing with types. See
     * `Pairs`, which is built from this at compile time.
     */
    public withTypes: string | null,
    /** The rule looks at several files. See `modules`. */
    public needsModules: boolean,
    /**
     * The rule is a port of oxlint's version, not of the ESLint plugin's, so the messages, locations, fixes and options are
     * oxlint's. It doesn't exist with an ESLint config. The project's installed package runs there instead.
     */
    public followsOxlint: boolean,
    /**
     * The rule only replaces a package's rule for some files. For the others it calls `File.handBack`, and the
     * package's rule runs.
     */
    public handsBack: boolean,
    /** Upstream sets `fixable`, but the rule never attaches a fix. `--rules` and the docs don't list it as fixable. */
    public neverFixes: boolean,
    /** Upstream sets `hasSuggestions`, but the rule never attaches a suggestion. */
    public neverSuggests: boolean,
    /** `Meta.hints` */
    public hasHints: boolean,
    /** `Meta.languages` */
    public languages: Lasting<string[]>,
    /** `Meta.onInAnyLanguage` */
    public isOnInAnyLanguage: boolean,
    public reports: When,
    /** A hash of `name`. */
    readonly key: u32,
  ) {}

  copy(): Meta {
    return new Meta(
      this.name,
      this.plugin,
      this.kind,
      this.fixable,
      this.hasSuggestions,
      this.presets,
      this.requiresTypes,
      this.usesTypes,
      this.isDeprecated,
      this.extendsBaseRule,
      this.withTypes,
      this.needsModules,
      this.followsOxlint,
      this.handsBack,
      this.neverFixes,
      this.neverSuggests,
      this.hasHints,
      this.languages,
      this.isOnInAnyLanguage,
      this.reports,
      this.key,
    );
  }

  /** The rule's page, relative to `docs/lint/rules` and without `.mdx`, like `typescript/no-explicit-any`. */
  page(this: Pinned<Meta>): Buf {
    "use inline";
    const directory = pluginDocsDirectory(this.plugin);
    return concat(bytesNear(directory), letters("/"), bytesNear(this.name));
  }

  /** `https://bun.com/docs/lint/rules/typescript/no-explicit-any` */
  docsUrl(this: Pinned<Meta>): Buf {
    "use inline";
    return concat(letters("https://bun.com/docs/lint/rules/"), this.page().bytes());
  }

  static new(plugin: Plugin, name: string, kind: Kind): Meta {
    "use inline";
    return new Meta(
      name,
      plugin,
      kind,
      Fixable.No,
      /* hasSuggestions */ false,
      /* presets */ 0,
      /* requiresTypes */ false,
      /* usesTypes */ false,
      /* isDeprecated */ false,
      /* extendsBaseRule */ null,
      /* withTypes */ null,
      /* needsModules */ false,
      /* followsOxlint */ false,
      /* handsBack */ false,
      /* neverFixes */ false,
      /* neverSuggests */ false,
      /* hasHints */ false,
      /* languages */ [],
      /* isOnInAnyLanguage */ false,
      /* reports */ When.Entering,
      /* key */ int(hashConst(0n, bytesNear(name)) & 0xffffffffn),
    );
  }

  static eslint(name: string, kind: Kind): Meta {
    return Meta.new(Plugin.Eslint, name, kind);
  }

  static typescript(name: string, kind: Kind): Meta {
    return Meta.new(Plugin.TypeScript, name, kind);
  }

  /** A rule from another plugin. */
  static withPlugin(plugin: Plugin, name: string, kind: Kind): Meta {
    return Meta.new(plugin, name, kind);
  }

  /** A rule from a plugin that's built into oxlint, ported from oxlint's version: `Meta.followsOxlint`. */
  static oxlint(plugin: Plugin, name: string, kind: Kind): Meta {
    const meta = pinned(Meta.new(plugin, name, kind));
    meta.followsOxlint = true;
    return meta.copy();
  }

  withFixable(this: Pinned<Meta>, fixable: Fixable): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.fixable = fixable;
    return self.copy();
  }

  getHasSuggestions(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.hasSuggestions = true;
    return self.copy();
  }

  getNeverFixes(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.neverFixes = true;
    return self.copy();
  }

  getNeverSuggests(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.neverSuggests = true;
    return self.copy();
  }

  recommended(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.presets |= PRESETS_RECOMMENDED;
    return self.copy();
  }

  withPresets(this: Pinned<Meta>, presets: Presets): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.presets |= presets;
    return self.copy();
  }

  getRequiresTypes(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.requiresTypes = true;
    return self.copy();
  }

  getUsesTypes(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.usesTypes = true;
    return self.copy();
  }

  /** True if enabling this rule gets a file type checked, provided the file's config asks for types. */
  triggersTypeCheck(this: Pinned<Meta>): boolean {
    return this.requiresTypes || this.usesTypes;
  }

  getNeedsModules(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.needsModules = true;
    return self.copy();
  }

  getHandsBack(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.handsBack = true;
    return self.copy();
  }

  /** Some of the rule's reports have a `Report.hint`. Hints aren't shown without this. */
  hints(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.hasHints = true;
    return self.copy();
  }

  /**
   * ESLint's `meta.languages`, for a rule about a [language](crate::languages) other than JavaScript, such as
   * `json/json`. The rule only runs on files in these languages, and it only exists with an ESLint config.
   */
  withLanguages(this: Pinned<Meta>, languages: Lasting<string[]>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.languages = languages;
    return self.copy();
  }

  /**
   * Upstream's `meta` has no `languages`, so ESLint allows the rule to be enabled for a file in any language. It
   * reports nothing in a language that isn't in `Meta.languages`.
   */
  onInAnyLanguage(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.isOnInAnyLanguage = true;
    return self.copy();
  }

  /**
   * Among reports that start at the same position, this rule's come before everything reported for a node, in rule
   * order. That matches reports from `create`, which ESLint calls for every rule before it visits the first node.
   */
  reportsOnCreation(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.reports = When.Once;
    return self.copy();
  }

  /**
   * Among reports that start at the same position, this rule's come last, shorter nodes first. That matches a
   * listener called on leaving a node, where the inner node comes first. Without this, longer nodes come first.
   */
  reportsOnExit(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.reports = When.Leaving;
    return self.copy();
  }

  /**
   * Like `Meta.reportsOnExit`, for a rule that reports when a function's code path ends. ESLint calls the
   * listeners for leaving the function first.
   */
  reportsOnCodePathEnd(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.reports = When.LeavingCodePath;
    return self.copy();
  }

  /**
   * Among reports that start at the same position, this rule's come after everything reported for a node, in rule
   * order. That matches a listener called at the end of the program.
   */
  reportsAtTheEnd(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.reports = When.AtTheEnd;
    return self.copy();
  }

  deprecated(this: Pinned<Meta>): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.isDeprecated = true;
    return self.copy();
  }

  /** `Meta.withTypes` */
  withWithTypes(this: Pinned<Meta>, name: string): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.withTypes = name;
    return self.copy();
  }

  withExtendsBaseRule(this: Pinned<Meta>, name: string): Meta {
    "use inline";
    const self = pinned(this.copy());
    self.extendsBaseRule = name;
    return self.copy();
  }
}

/** Monorepos usually list these only in the root package.json, so nested packages inherit them. */
export const FRAMEWORKS_TEST_RUNNERS: Frameworks = FRAMEWORKS_JEST | FRAMEWORKS_VITEST;

/**
 * Not a framework. Set if the nearest package.json has `"type": "module"`. It's a flag here because it's read
 * from the same file, and config objects test for it the same way.
 */
export const FRAMEWORKS_TYPE_MODULE: Frameworks = 1 << 4;

/** `js.configs.recommended`, `tseslint.configs.recommended` */
export const PRESETS_RECOMMENDED: Presets = 1 << 0;

/** `tseslint.configs.recommendedTypeChecked`, but not `recommended` */
export const PRESETS_RECOMMENDED_TYPE_CHECKED: Presets = 1 << 1;

/** `tseslint.configs.strict` */
export const PRESETS_STRICT: Presets = 1 << 2;

export const PRESETS_STRICT_TYPE_CHECKED: Presets = 1 << 3;

/** `tseslint.configs.stylistic` */
export const PRESETS_STYLISTIC: Presets = 1 << 4;

export const PRESETS_STYLISTIC_TYPE_CHECKED: Presets = 1 << 5;

/**
 * Checks `options` for problems that the rule's schema can't express, where ESLint's rule throws. Returns the
 * message.
 */
export function validate(options: Lasting<Json[]>): void {
  "use inline";
}

/**
 * The subset of `Rule.ON` that the rule listens to in this file with its options. It's for a rule that needs
 * fewer kinds in some cases, or whose kinds depend on its options. Anything that isn't in `ON` is ignored, because
 * the set of called methods is a constant.
 */
export function narrow<Self, SelfClass extends { readonly ON: Pinned<On> }>(self: Self, file: File, classOfSelf: SelfClass): On {
  return classOfSelf.ON.copy();
}

/**
 * The set of nodes a rule listens to: `Rule.ON`. Each method's docs link to the `Rule` method that it enables.
 *
 * `On::new().exprs(&[ExprTag::Call, ExprTag::New]).binaries(&[BinOp::EqEq]).funcs().finish()`
 */
export class On implements Value {
  constructor(
    public exprs: u64,
    public binaries: u64,
    public unaries: u64,
    public stmts: u64,
    public types: u64,
    public pats: u64,
    /** [`On.methodCalls`]: one bit per `nameClass`. Then [`On.functionCalls`]: one bit per two classes. */
    readonly calls: Inline<Lasting<u64[]>, 3>,
    /** [`On.membersNamed`]: one bit per `nameClass`. */
    readonly members: Inline<Lasting<u64[]>, 2>,
    /**
     * `mentionBit` of each name in `calls` and `members`, and how many there are. If there are more than fit, the
     * names are unknown.
     */
    readonly mentions: Inline<Lasting<u16[]>, 12>,
    public mentionCount: u8,
    /** A combination of the constants below. */
    public sorts: u32,
    public nodes: Wide,
    public enter: Wide,
    public exit: Wide,
  ) {}

  copy(): On {
    return new On(
      this.exprs,
      this.binaries,
      this.unaries,
      this.stmts,
      this.types,
      this.pats,
      this.calls.slice(),
      this.members.slice(),
      this.mentions.slice(),
      this.mentionCount,
      this.sorts,
      this.nodes,
      this.enter,
      this.exit,
    );
  }

  /** `Rule.binary` */
  withBinaries(this: Pinned<On>, kinds: Lasting<BinOp[]>): On {
    "use inline";
    const self = pinned(this.copy());
    let at: usize = 0;
    while (at < kinds.length) {
      self.binaries |= wrapU64(1n << u64(kinds[at]));
      at++;
    }
    return self.copy();
  }

  /** `Rule.expr` */
  withExprs(this: Pinned<On>, kinds: Lasting<ExprTag[]>): On {
    "use inline";
    const self = pinned(this.copy());
    let at: usize = 0;
    while (at < kinds.length) {
      self.exprs |= wrapU64(1n << u64(kinds[at]));
      at++;
    }
    return self.copy();
  }

  /** `Rule.pat` */
  withPats(this: Pinned<On>, kinds: Lasting<PatTag[]>): On {
    "use inline";
    const self = pinned(this.copy());
    let at: usize = 0;
    while (at < kinds.length) {
      self.pats |= wrapU64(1n << u64(kinds[at]));
      at++;
    }
    return self.copy();
  }

  /** `Rule.stmt` */
  withStmts(this: Pinned<On>, kinds: Lasting<StmtTag[]>): On {
    "use inline";
    const self = pinned(this.copy());
    let at: usize = 0;
    while (at < kinds.length) {
      self.stmts |= wrapU64(1n << u64(kinds[at]));
      at++;
    }
    return self.copy();
  }

  /** `Rule.ty` */
  withTypes(this: Pinned<On>, kinds: Lasting<TypeTag[]>): On {
    "use inline";
    const self = pinned(this.copy());
    let at: usize = 0;
    while (at < kinds.length) {
      self.types |= wrapU64(1n << u64(kinds[at]));
      at++;
    }
    return self.copy();
  }

  /** `Rule.unary` */
  withUnaries(this: Pinned<On>, kinds: Lasting<UnOp[]>): On {
    "use inline";
    const self = pinned(this.copy());
    let at: usize = 0;
    while (at < kinds.length) {
      self.unaries |= wrapU64(1n << u64(kinds[at]));
      at++;
    }
    return self.copy();
  }

  /** `Rule.case` */
  cases(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_CASES) >>> 0;
    return self.copy();
  }

  /** `Rule.class` */
  classes(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_CLASSES) >>> 0;
    return self.copy();
  }

  /** `Rule.enumMember` */
  enumMembers(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_ENUM_MEMBERS) >>> 0;
    return self.copy();
  }

  /** `Rule.exportSpec` */
  exportSpecs(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_EXPORT_SPECS) >>> 0;
    return self.copy();
  }

  /** `Rule.finish` */
  finish(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_FINISH) >>> 0;
    return self.copy();
  }

  /** `Rule.func` */
  funcs(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_FUNCS) >>> 0;
    return self.copy();
  }

  /** `Rule.importSpec` */
  importSpecs(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_IMPORT_SPECS) >>> 0;
    return self.copy();
  }

  /** `Rule.member` */
  getMembers(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_MEMBERS) >>> 0;
    return self.copy();
  }

  /** `Rule.numberLiteral` */
  numberLiterals(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_NUMBER_LITERALS) >>> 0;
    return self.copy();
  }

  /** `Rule.optionalChain` */
  optionalChains(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_OPTIONAL_CHAINS) >>> 0;
    return self.copy();
  }

  /** `Rule.param` */
  params(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_PARAMS) >>> 0;
    return self.copy();
  }

  /** `Rule.prop` */
  props(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_PROPS) >>> 0;
    return self.copy();
  }

  /** `Rule.stringLiteral` */
  stringLiterals(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_STRING_LITERALS) >>> 0;
    return self.copy();
  }

  /** `Rule.symbol` */
  symbols(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_SYMBOLS) >>> 0;
    return self.copy();
  }

  /** `Rule.typeParam` */
  typeParams(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_TYPE_PARAMS) >>> 0;
    return self.copy();
  }

  /** `Rule.varDecl` */
  varDecls(this: Pinned<On>): On {
    "use inline";
    const self = pinned(this.copy());
    self.sorts = (self.sorts | ON_VAR_DECLS) >>> 0;
    return self.copy();
  }

  static new(): On {
    "use inline";
    return new On(
      /* exprs */ 0n,
      /* binaries */ 0n,
      /* unaries */ 0n,
      /* stmts */ 0n,
      /* types */ 0n,
      /* pats */ 0n,
      /* calls */ new Array<u64>(3).fill(0n),
      /* members */ [0n, 0n],
      /* mentions */ new Array<u16>(12).fill(0),
      /* mentionCount */ 0,
      /* sorts */ 0,
      /* nodes */ NODE_TAGS_EMPTY,
      /* enter */ NODE_TAGS_EMPTY,
      /* exit */ NODE_TAGS_EMPTY,
    );
  }

  /**
   * `Rule.expr`, with fewer `Call`s than `.exprs(&[ExprTag::Call])`. It's for a rule that ignores a call unless
   * the callee has one of a few names. The callee is `Call.callee`, which skips
   * parentheses and JSDoc casts. Every `Call` in a file is one of three sorts:
   * - The callee is a `Dot` whose name isn't private: `a.b()`, `a?.b()`, `a.b?.()`, `(a.b)()`, `super.b()`,
   *   `a.\u0062()`. The rule is called with it if the name, as returned by `Expr.memberName`, is one of `names`.
   * - The callee is an identifier: `b()`, `b?.()`, `(b)()`. See `On.functionCalls`.
   * - Everything else: ``a["b"]()``, ``a[`b`]()``, `a.#b()`, `a.b!()`, `(a.b as T)()`, `(<T>a.b)()`, `a()()`,
   *   `super()`, `(a || b)()`, `(function () {})()`. The rule is called with all of them.
   *
   * `new a.b()`, ``a.b`c` `` and `import()` aren't `Call`s.
   *
   * **The rule still has to compare the name.** Calls are grouped by name class, so the rule is also called with a
   * few calls of other names. The calls arrive in the same order and at the same point as they would with every
   * `Call` enabled. The rule isn't started in a file that has none of them. A file that [mentions](File::mentions)
   * none of up to 12 names is only searched for calls of the third sort.
   *
   * With `.exprs(&[ExprTag::Call])` as well, the rule is called with every call. If a rule has that in its `ON`, its
   * `Rule.narrow` can list methods and functions that come from its options.
   */
  methodCalls(this: Pinned<On>, names: Lasting<string[]>): On {
    "use inline";
    let self: Pinned<On> = this.copy();
    let at: usize = 0;
    while (at < names.length) {
      self = self.methodCall(bytesNear(names[at]));
      at++;
    }
    return self.copy();
  }

  /** `On.methodCalls` with one name. */
  methodCall(this: Pinned<On>, name: Bytes): On {
    const self = pinned(this.copy());
    const class_ = nameClass(name);
    self.calls[Math.trunc(class_ / 64)] |= wrapU64(1n << u64(class_ % 64));
    return self.withMentionOf(name);
  }

  withMentionOf(this: Pinned<On>, name: Bytes): On {
    const self = pinned(this.copy());
    const bit = mentionBit(name) & 0xffff;
    const count = self.mentionCount;
    let at: usize = 0;
    while (at < count && at < ON_MAX_MENTIONS) {
      if (self.mentions[at] === bit) return self.copy();
      at++;
    }
    if (count < ON_MAX_MENTIONS) self.mentions[count] = bit;
    self.mentionCount = saturatingAddU8(self.mentionCount, 1);
    return self.copy();
  }

  /** `mentionBit` of each name that a `Call` or `Dot` selected by name can have. `null` if that's unknown. */
  getMentions(this: Pinned<On>): Lasting<u16[]> | null {
    "use inline";
    return this.mentionCount <= 12 ? subarray(this.mentions, 0, this.mentionCount) : null;
  }

  /**
   * Like `On.methodCalls`, and can be combined with it: the `Call`s whose callee is an identifier in `names`.
   * With only one of the two, the rule isn't called with calls of the other sort.
   */
  functionCalls(this: Pinned<On>, names: Lasting<string[]>): On {
    "use inline";
    let self: Pinned<On> = this.copy();
    let at: usize = 0;
    while (at < names.length) {
      self = self.functionCall(bytesNear(names[at]));
      at++;
    }
    return self.copy();
  }

  /** `On.functionCalls` with one name. */
  functionCall(this: Pinned<On>, name: Bytes): On {
    const self = pinned(this.copy());
    self.calls[2] |= wrapU64(1n << u64(nameClass(name) % 64));
    return self.withMentionOf(name);
  }

  /** `On.methodCalls` and `On.functionCalls` with the same names: `a.b()` and `b()`. */
  callsNamed(this: Pinned<On>, names: Lasting<string[]>): On {
    return this.methodCalls(names).functionCalls(names);
  }

  /**
   * `Rule.expr`, with fewer `Dot`s than `.exprs(&[ExprTag::Dot])`: those whose name, as returned by
   * `Expr.memberName`, is one of `names`, plus all with a private name (`a.#b`). As with `On.methodCalls`,
   * the rule still has to compare the name, the order is the same as with every `Dot` enabled, and adding
   * `.exprs(&[ExprTag::Dot])` enables all of them.
   */
  membersNamed(this: Pinned<On>, names: Lasting<string[]>): On {
    "use inline";
    let self: Pinned<On> = this.copy();
    let at: usize = 0;
    while (at < names.length) {
      self = self.memberNamed(bytesNear(names[at]));
      at++;
    }
    return self.copy();
  }

  /** `On.membersNamed` with one name. */
  memberNamed(this: Pinned<On>, name: Bytes): On {
    const self = pinned(this.copy());
    const class_ = nameClass(name);
    self.members[Math.trunc(class_ / 64)] |= wrapU64(1n << u64(class_ % 64));
    return self.withMentionOf(name);
  }

  /**
   * The groups of `Call`s by name that the rule is called with: see `runner::ByName`. All zero if it's called with
   * every `Call` or with none.
   */
  callNameGroups(this: Pinned<On>): [u64, u64, u64, u64] {
    "use inline";
    const low = this.calls[0];
    const high = this.calls[1];
    const functions = this.calls[2];
    if (!this.hasExpr(ExprTag.Call) && (low | high | functions) !== 0n) return [low, high, functions, 1n];
    return [0n, 0n, 0n, 0n];
  }

  /** Same for `Dot`s. */
  memberNameGroups(this: Pinned<On>): [u64, u64, u64, u64] {
    "use inline";
    const low = this.members[0];
    const high = this.members[1];
    if (!this.hasExpr(ExprTag.Dot) && (low | high) !== 0n) return [low, high, 0n, 1n];
    return [0n, 0n, 0n, 0n];
  }

  hasExpr(this: Pinned<On>, kind: ExprTag): boolean {
    "use inline";
    return (this.exprs & wrapU64(1n << u64(kind))) !== 0n;
  }

  /** `Rule.node` */
  withNodes(this: Pinned<On>, kinds: Wide): On {
    "use inline";
    const self = pinned(this.copy());
    self.nodes = nodeTagsUnion(self.nodes, kinds);
    return self.copy();
  }

  /** `Rule.enter` */
  withEnter(this: Pinned<On>, kinds: Wide): On {
    "use inline";
    const self = pinned(this.copy());
    self.enter = nodeTagsUnion(self.enter, kinds);
    return self.copy();
  }

  /** `Rule.exit` */
  withExit(this: Pinned<On>, kinds: Wide): On {
    "use inline";
    const self = pinned(this.copy());
    self.exit = nodeTagsUnion(self.exit, kinds);
    return self.copy();
  }

  /** The rows this `On` selects, as pairs of a starting row and a bitmask of the rows from there on. */
  rows(this: Pinned<On>): Lasting<[usize, u64][]> {
    const inEveryFile = ON_SYMBOLS | ON_STRING_LITERALS | ON_NUMBER_LITERALS;
    const isAlways = this.hasLater() || this.has(inEveryFile) || !nodeTagsIsEmpty(this.nodes);
    const named: u64 = wrapU64(this.callNameGroups()[3] << 20n) | wrapU64(this.memberNameGroups()[3] << 18n);
    return [
      [0, this.exprs | named],
      [ON_BINARIES, this.binaries],
      [ON_UNARIES, this.unaries],
      [ON_STMTS, this.stmts],
      [ON_TYPES, this.types],
      [ON_PATS, this.pats],
      [ON_SORTS, u64(this.sorts & 0xfff)],
      [ON_ALWAYS, u64(bitOf(isAlways))],
    ];
  }

  /** The intersection of the two. */
  and(this: Pinned<On>, other: Pinned<On>): On {
    // Listening to a whole kind is the same as listening to every name.
    const hasExpr = this.hasExpr(ExprTag.Call);
    const otherHasExpr = other.hasExpr(ExprTag.Call);
    const calls = hasExpr ? filled3U64(0xffffffffffffffffn) : copied3U64(this.calls);
    const otherCalls = otherHasExpr ? filled3U64(0xffffffffffffffffn) : copied3U64(other.calls);
    const hasExpr2 = this.hasExpr(ExprTag.Dot);
    const hasExpr3 = other.hasExpr(ExprTag.Dot);
    const members: [u64, u64] = hasExpr2 ? [0xffffffffffffffffn, 0xffffffffffffffffn] : [this.members[0], this.members[1]];
    const otherMembers: [u64, u64] = hasExpr3 ? [0xffffffffffffffffn, 0xffffffffffffffffn] : [other.members[0], other.members[1]];
    // Whatever one side selects by name is among that side's names, so its mentions still cover the intersection.
    const allCalls = this.hasExpr(ExprTag.Call);
    const allMembers = this.hasExpr(ExprTag.Dot);
    const otherAllCalls = other.hasExpr(ExprTag.Call);
    const otherAllMembers = other.hasExpr(ExprTag.Dot);
    let mentions: Lasting<u16[]>;
    let mentionCount: u8;
    if ((!otherAllCalls || allCalls) && (!otherAllMembers || allMembers)) {
      mentions = other.mentions.slice();
      mentionCount = other.mentionCount;
    } else if ((!allCalls || otherAllCalls) && (!allMembers || otherAllMembers)) {
      mentions = this.mentions.slice();
      mentionCount = this.mentionCount;
    } else {
      mentions = this.mentions.slice();
      mentionCount = 255;
    }
    return new On(
      this.exprs & other.exprs,
      this.binaries & other.binaries,
      this.unaries & other.unaries,
      this.stmts & other.stmts,
      this.types & other.types,
      this.pats & other.pats,
      [calls[0] & otherCalls[0], calls[1] & otherCalls[1], calls[2] & otherCalls[2]],
      [members[0] & otherMembers[0], members[1] & otherMembers[1]],
      mentions.slice(),
      mentionCount,
      (this.sorts & other.sorts) >>> 0,
      nodeTagsAnd(this.nodes, other.nodes),
      nodeTagsAnd(this.enter, other.enter),
      nodeTagsAnd(this.exit, other.exit),
    );
  }

  /** `sort` is one or more of the constants. */
  has(this: Pinned<On>, sort: u32): boolean {
    return (this.sorts & sort) !== 0;
  }

  /** True if any method runs in source order or at the end. */
  hasLater(this: Pinned<On>): boolean {
    return this.has(ON_FINISH) || !nodeTagsIsEmpty(this.enter) || !nodeTagsIsEmpty(this.exit);
  }
}

/** Number of classes that `nameClass` distinguishes. */
export const NAME_CLASSES: usize = 128;

/**
 * A name's class. A file's calls and members are grouped by it. It depends only on the text, so for a name in
 * `Rule.ON` it's a compile-time constant, and no name has to be looked up in a file. Different names can have the
 * same class.
 */
export function nameClass(text: Bytes): usize {
  "use inline";
  const len = text.length;
  if (len === 0) return 0;
  const mixed =
    ((((((Math.imul(text[0], 0x9e3779b1) >>> 0) + (Math.imul(text[Math.trunc(len / 2)], 0x85ebca77) >>> 0)) >>> 0) +
      (Math.imul(text[len - 1], 0xc2b2ae3d) >>> 0)) >>>
      0) +
      (Math.imul(len >>> 0, 0x27d4eb2f) >>> 0)) >>>
    0;
  return mixed >>> ((32 - ctz64(u64(NAME_CLASSES))) >>> 0);
}

export const ON_CASES: u32 = 1 << 8;

export const ON_CLASSES: u32 = 1 << 2;

export const ON_ENUM_MEMBERS: u32 = 1 << 9;

export const ON_EXPORT_SPECS: u32 = 1 << 11;

export const ON_FINISH: u32 = 1 << 15;

export const ON_FUNCS: u32 = 1 << 1;

export const ON_IMPORT_SPECS: u32 = 1 << 10;

export const ON_MEMBERS: u32 = 1 << 3;

export const ON_NUMBER_LITERALS: u32 = 1 << 14;

export const ON_OPTIONAL_CHAINS: u32 = 1 << 0;

export const ON_PARAMS: u32 = 1 << 5;

export const ON_PROPS: u32 = 1 << 4;

export const ON_STRING_LITERALS: u32 = 1 << 13;

export const ON_SYMBOLS: u32 = 1 << 12;

export const ON_TYPE_PARAMS: u32 = 1 << 6;

export const ON_VAR_DECLS: u32 = 1 << 7;

const ON_MAX_MENTIONS: usize = 12;

const ON_BINARIES: usize = EXPR_TAG_COUNT;

const ON_UNARIES: usize = 64;

const ON_STMTS: usize = 75;

const ON_TYPES: usize = ON_STMTS + STMT_TAG_COUNT;

const ON_PATS: usize = ON_TYPES + TYPE_TAG_COUNT;

export const ON_SORTS: usize = ON_PATS + PAT_TAG_COUNT;

/** The sorts that have kinds: each one's first row, and the row after its last. */
export const ON_KINDS: Lasting<[usize, usize][]> = [
  [0, ON_BINARIES],
  [ON_BINARIES, ON_UNARIES],
  [ON_UNARIES, ON_STMTS],
  [ON_STMTS, ON_TYPES],
  [ON_TYPES, ON_PATS],
  [ON_PATS, ON_SORTS],
];

/** The row for rules that are started regardless of what a file contains. */
export const ON_ALWAYS: usize = ON_SORTS + 12;

/**
 * Things a file can have or lack: one row per kind of expression, operator, statement, type and pattern, in this
 * order, one per sort from `optionalChains` to `exportSpecs`, and `On.ALWAYS`.
 */
export const ON_ROWS: usize = ON_ALWAYS + 1;

const STMTS: u32 = EXPR_TAG_COUNT;

const TYPES: u32 = STMTS + STMT_TAG_COUNT;

const REST: u32 = TYPES + TYPE_TAG_COUNT;

export const NODE_TAGS_EMPTY: Wide = new Wide(0n, 0n);

export const NODE_TAGS_FILE: Wide = new Wide(0n, 0x100000000n);

export const NODE_TAGS_FUNC: Wide = new Wide(0n, 0x200000000n);

export const NODE_TAGS_CLASS: Wide = new Wide(0n, 0x400000000n);

export const NODE_TAGS_MEMBER: Wide = new Wide(0n, 0x800000000n);

export const NODE_TAGS_PROP: Wide = new Wide(0n, 0x1000000000n);

export const NODE_TAGS_PARAM: Wide = new Wide(0n, 0x2000000000n);

export const NODE_TAGS_TYPE_PARAM: Wide = new Wide(0n, 0x4000000000n);

export const NODE_TAGS_VAR_DECL: Wide = new Wide(0n, 0x8000000000n);

export const NODE_TAGS_CASE: Wide = new Wide(0n, 0x10000000000n);

export const NODE_TAGS_ENUM_MEMBER: Wide = new Wide(0n, 0x20000000000n);

export const NODE_TAGS_IMPORT_SPEC: Wide = new Wide(0n, 0x40000000000n);

export const NODE_TAGS_EXPORT_SPEC: Wide = new Wide(0n, 0x80000000000n);

export const NODE_TAGS_TUPLE_ELEM: Wide = new Wide(0n, 0x100000000000n);

export const NODE_TAGS_PAT: Wide = new Wide(0n, 0x200000000000n);

export const NODE_TAGS_PAT_PROP: Wide = new Wide(0n, 0x400000000000n);

export const NODE_TAGS_PAT_ELEM: Wide = new Wide(0n, 0x800000000000n);

export const NODE_TAGS_ALL: Wide = new Wide(0xffffffffffffffffn, 0xffffffffffffffffn);

export const NODE_TAGS_COUNT: usize = REST + 16;

/** For use in a constant: `NodeTags::new().exprs(&[ExprTag::Fn]).stmts(&[StmtTag::Block]).union(NodeTags::FUNC)` */
export function newNodeTags(): Wide {
  return NODE_TAGS_EMPTY;
}

export function nodeTagsExprs(self: Wide, kinds: Lasting<ExprTag[]>): Wide {
  "use inline";
  let at: usize = 0;
  while (at < kinds.length) {
    self = self.or(new Wide(1n, 0n).shl(kinds[at]));
    at++;
  }
  return self;
}

export function nodeTagsStmts(self: Wide, kinds: Lasting<StmtTag[]>): Wide {
  "use inline";
  let at: usize = 0;
  while (at < kinds.length) {
    self = self.or(new Wide(1n, 0n).shl(STMTS + kinds[at]));
    at++;
  }
  return self;
}

export function nodeTagsIsEmpty(self: Wide): boolean {
  "use inline";
  return self.isZero();
}

export function nodeTagsUnion(self: Wide, other: Wide): Wide {
  return self.or(other);
}

function nodeTagsAnd(self: Wide, other: Wide): Wide {
  return self.and(other);
}

export function nodeTagsIntersects(self: Wide, other: Wide): boolean {
  "use inline";
  return !self.and(other).isZero();
}

export function nodeTagsHasIndex(self: Wide, index: u32): boolean {
  "use inline";
  return !self.and(new Wide(1n, 0n).shl(index)).isZero();
}

/**
 * The index of the lowest set bit. For a single kind, that's what `NodeTags::indexOf` returns for a node of
 * that kind.
 */
export function nodeTagsFirstIndex(self: Wide): u32 {
  return self.trailingZeros();
}

export function nodeTagsContains(self: Wide, node: Node): boolean {
  "use inline";
  return nodeTagsHasIndex(self, nodeTagsIndexOf(node));
}

/** The bit index for `node`'s kind. */
function nodeTagsIndexOf(node: Node): u32 {
  switch (node.kind) {
    case NodeKind.Expr:
      return node.value.tag();
    case NodeKind.Stmt:
      return STMTS + node.value.tag();
    case NodeKind.Type:
      return TYPES + node.value.tag();
    case NodeKind.File:
      return REST;
    case NodeKind.Func:
      return REST + 1;
    case NodeKind.Class:
      return REST + 2;
    case NodeKind.Member:
      return REST + 3;
    case NodeKind.Prop:
      return REST + 4;
    case NodeKind.Param:
      return REST + 5;
    case NodeKind.TypeParam:
      return REST + 6;
    case NodeKind.VarDecl:
      return REST + 7;
    case NodeKind.Case:
      return REST + 8;
    case NodeKind.EnumMember:
      return REST + 9;
    case NodeKind.ImportSpec:
      return REST + 10;
    case NodeKind.ExportSpec:
      return REST + 11;
    case NodeKind.TupleElem:
      return REST + 12;
    case NodeKind.Pat:
      return REST + 13;
    case NodeKind.PatProp:
      return REST + 14;
    case NodeKind.PatElem:
      return REST + 15;
  }
}

export function nodeTagsBitor(self: Wide, other: Wide): Wide {
  return nodeTagsUnion(self, other);
}

export function nodeTagsFromHirExprTag(tag: ExprTag): Wide {
  return new Wide(1n, 0n).shl(tag);
}

export function nodeTagsFromStmtStmtTag(tag: StmtTag): Wide {
  "use inline";
  return new Wide(1n, 0n).shl(STMTS + tag);
}

export function nodeTagsFromTyTypeTag(tag: TypeTag): Wide {
  "use inline";
  return new Wide(1n, 0n).shl(TYPES + tag);
}

export function nodeTagsFrom3<T_>(tags: [T_, T_], from2: (tag: T_) => Wide): Wide {
  let nodeTags = NODE_TAGS_EMPTY;
  for (const item of [tags[0], tags[1]] as const) nodeTags = nodeTagsBitor(nodeTags, from2(item));
  return nodeTags;
}

export function nodeTagsFrom_1293<T_>(tags: Lasting<T_[]>, from2: (tag: T_) => Wide): Wide {
  "use inline";
  let nodeTags = NODE_TAGS_EMPTY;
  for (const tag of tags) nodeTags = nodeTagsBitor(nodeTags, from2(tag));
  return nodeTags;
}

export function nodeTagsFrom2<T_>(tags: [T_, T_, T_, T_, T_], from2: (tag: T_) => Wide): Wide {
  let nodeTags = NODE_TAGS_EMPTY;
  for (const item of [tags[0], tags[1], tags[2], tags[3], tags[4]] as const) nodeTags = nodeTagsBitor(nodeTags, from2(item));
  return nodeTags;
}

export function nodeTagsFrom_TyTypeTag3(tags: [TypeTag, TypeTag, TypeTag]): Wide {
  let nodeTags = NODE_TAGS_EMPTY;
  for (const item of [tags[0], tags[1], tags[2]] as const) nodeTags = nodeTagsBitor(nodeTags, nodeTagsFromTyTypeTag(item));
  return nodeTags;
}

export function nodeTagsFromFnsN_HirExprTag22(tags: [ExprTag, ExprTag]): Wide {
  return nodeTagsFrom3<ExprTag>(tags, nodeTagsFromHirExprTag);
}
