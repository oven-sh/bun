"use on demand";
"use among threads";
import { Buf, charIn, concat, makeAsciiLowercase, stripPrefix, zeros } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  isAsciiUpper,
  isSame,
  isText,
  kept,
  lower,
  storeWtf8,
} from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { lastPositionFrom } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, swap } from "dough";
import { NO_RESTRICTED_IMPORTS_ON, ON_TABLE_3 } from "../../../ahead.ts";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { OfBytes4, OfU32 } from "../../../common/manuals.ts";
import { PRINT_OBJECT_LIKE_PRETTY_FORMAT_TABLE } from "../../../common/tables.ts";
import { fastGlobMatch } from "../../../glob/pattern.ts";
import { ExportSpec, ImportEqualsTargetKind, ImportSpec } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { body } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx, Report } from "../../context.ts";
import { IgnoreOptions, IgnoreRules } from "../../ignore.ts";
import { objectArray, objectBoolOr, objectGet, objectHas, objectOf, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia, tokenLen } from "../../tokens/index.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FLAGS_TYPE_ONLY } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Disallow specified modules when loaded by `import`. */
export class NoRestrictedImports implements Value {
  constructor(readonly restrictions: Restrictions) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-restricted-imports", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return NO_RESTRICTED_IMPORTS_ON;
  }

  static new(options: Lasting<Json[]>): NoRestrictedImports {
    return new NoRestrictedImports(Restrictions.new(options));
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts(ON_TABLE_3);
    if (file.language.isOxlint) on = on.withExprs([ExprTag.ImportCall]);
    return on.copy();
  }

  start(given: File): Pinned<SideEffectImports> | null {
    "use inline";
    return !this.restrictions.isEmpty() ? SideEffectImports.default() : null;
  }

  onExpr(call: Expr, cx: Pinned<Cx<NoRestrictedImports, Pinned<SideEffectImports>>>): void {
    this.restrictions.checkImportCall(cx, call);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoRestrictedImports, Pinned<SideEffectImports>>>): void {
    this.restrictions.check(cx, statement, Dialect.Eslint);
  }
}

const PATH: [Message, Message] = [
  Message.new("path", "'{{importSource}}' import is restricted from being used."),
  Message.new("pathWithCustomMessage", "'{{importSource}}' import is restricted from being used. {{customMessage}}"),
];

const PATTERNS: [Message, Message] = [
  Message.new("patterns", "'{{importSource}}' import is restricted from being used by a pattern."),
  Message.new("patternWithCustomMessage", "'{{importSource}}' import is restricted from being used by a pattern. {{customMessage}}"),
];

const PATTERN_AND_IMPORT_NAME: [Message, Message] = [
  Message.new("patternAndImportName", "'{{importName}}' import from '{{importSource}}' is restricted from being used by a pattern."),
  Message.new(
    "patternAndImportNameWithCustomMessage",
    "'{{importName}}' import from '{{importSource}}' is restricted from being used by a pattern. {{customMessage}}",
  ),
];

const PATTERN_AND_EVERYTHING: [Message, Message] = [
  Message.new(
    "patternAndEverything",
    "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted from being used by a pattern.",
  ),
  Message.new(
    "patternAndEverythingWithCustomMessage",
    "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted from being used by a pattern. {{customMessage}}",
  ),
];

const PATTERN_AND_EVERYTHING_WITH_REGEX_IMPORT_NAME: [Message, Message] = [
  Message.new(
    "patternAndEverythingWithRegexImportName",
    "* import is invalid because import name matching '{{importNames}}' pattern from '{{importSource}}' is restricted from being used.",
  ),
  Message.new(
    "patternAndEverythingWithRegexImportNameAndCustomMessage",
    "* import is invalid because import name matching '{{importNames}}' pattern from '{{importSource}}' is restricted from being used. {{customMessage}}",
  ),
];

const EVERYTHING: [Message, Message] = [
  Message.new("everything", "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted."),
  Message.new(
    "everythingWithCustomMessage",
    "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted. {{customMessage}}",
  ),
];

const IMPORT_NAME: [Message, Message] = [
  Message.new("importName", "'{{importName}}' import from '{{importSource}}' is restricted."),
  Message.new("importNameWithCustomMessage", "'{{importName}}' import from '{{importSource}}' is restricted. {{customMessage}}"),
];

const ALLOWED_IMPORT_NAME: [Message, Message] = [
  Message.new(
    "allowedImportName",
    "'{{importName}}' import from '{{importSource}}' is restricted because only {{allowedImportNames}} {{isOrAre}} allowed.",
  ),
  Message.new(
    "allowedImportNameWithCustomMessage",
    "'{{importName}}' import from '{{importSource}}' is restricted because only {{allowedImportNames}} {{isOrAre}} allowed. {{customMessage}}",
  ),
];

const EVERYTHING_WITH_ALLOW_IMPORT_NAMES: [Message, Message] = [
  Message.new(
    "everythingWithAllowImportNames",
    "* import is invalid because only {{allowedImportNames}} from '{{importSource}}' {{isOrAre}} allowed.",
  ),
  Message.new(
    "everythingWithAllowImportNamesAndCustomMessage",
    "* import is invalid because only {{allowedImportNames}} from '{{importSource}}' {{isOrAre}} allowed. {{customMessage}}",
  ),
];

const ALLOWED_IMPORT_NAME_PATTERN: [Message, Message] = [
  Message.new(
    "allowedImportNamePattern",
    "'{{importName}}' import from '{{importSource}}' is restricted because only imports that match the pattern '{{allowedImportNamePattern}}' are allowed from '{{importSource}}'.",
  ),
  Message.new(
    "allowedImportNamePatternWithCustomMessage",
    "'{{importName}}' import from '{{importSource}}' is restricted because only imports that match the pattern '{{allowedImportNamePattern}}' are allowed from '{{importSource}}'. {{customMessage}}",
  ),
];

const EVERYTHING_WITH_ALLOWED_IMPORT_NAME_PATTERN: [Message, Message] = [
  Message.new(
    "everythingWithAllowedImportNamePattern",
    "* import is invalid because only imports that match the pattern '{{allowedImportNamePattern}}' from '{{importSource}}' are allowed.",
  ),
  Message.new(
    "everythingWithAllowedImportNamePatternWithCustomMessage",
    "* import is invalid because only imports that match the pattern '{{allowedImportNamePattern}}' from '{{importSource}}' are allowed. {{customMessage}}",
  ),
];

/** `new RegExp(source, "u")` */
class NamePattern implements Value {
  constructor(
    readonly regex: Pinned<Regex>,
    /** `String(regex)` */
    readonly text: Pinned<Buf>,
  ) {}

  static new(source: string): NamePattern | null {
    const regex: Pinned<Regex> | null = orNull(() => Regex.new(source, "u"), ThrownValidatorSyntaxError);
    if (regex === null) return null;
    const text = pinned(Buf.of(PRINT_OBJECT_LIKE_PRETTY_FORMAT_TABLE));
    let isEscaped: boolean = false;
    let isInClass: boolean = false;
    for (let next: usize = 0; next < source.length;) {
      const found = charIn(source, next);
      next = next + found[1];
      const c = found[0];
      let escape: string | null;
      switch (c) {
        case 10:
          escape = "n";
          break;
        case 13:
          escape = "r";
          break;
        case 8232:
          escape = "u2028";
          break;
        case 8233:
          escape = "u2029";
          break;
        default:
          escape = null;
      }
      if (!isEscaped && (escape !== null || (c === ch("/") && !isInClass))) text.push(ch("\\"));
      if (escape !== null) {
        text.addText(escape);
      } else {
        const room = zeros(4);
        const length = storeWtf8(room, c);
        text.addText(latin1(room.subarray(0, length)));
      }
      if (isEscaped) {
        isEscaped = false;
        continue;
      }
      switch (c) {
        case ch("\\"):
          isEscaped = true;
          continue;
        case ch("["):
          isInClass = true;
          continue;
        case ch("]"):
          isInClass = false;
          continue;
      }
    }
    text.addShort(0x752fn, 2);
    return new NamePattern(regex, text);
  }
}

/**
 * `group` as oxlint 1.87 reads it: globs matched against the whole specifier, where ESLint uses `.gitignore` patterns.
 * So `a/*` doesn't match `a/b/c`, `a` doesn't match `b/a/c`, and `!a/b/c` excludes a path from `a/**`.
 */
class Globs implements Value {
  constructor(
    /** True if the pattern starts with `!`, and the rest of it. A pattern without a slash matches in any directory. */
    readonly patterns: Pinned<Vec<[boolean, Bytes]>>,
    readonly ignoresCase: boolean,
    /** True if these are the strings in `patterns`. oxlint treats each string as its own group. */
    readonly eachPatternIsAGroup: boolean,
  ) {}

  /** For the strings in `patterns`. */
  static fromStrings(strings: Lasting<string[]>): Globs {
    "use inline";
    const base = Globs.fromGroup(strings, true);
    return new Globs(base.patterns, base.ignoresCase, true);
  }

  static fromGroup(group: Lasting<string[]>, ignoresCase: boolean): Globs {
    const patterns = pinned(new Vec<[boolean, Bytes]>());
    patterns.reserve(group.length);
    for (const item of group) {
      const rest2 = stripPrefix(bytesNear(item), "!");
      let isNegated: boolean;
      let rest: Bytes;
      if (rest2 !== null) {
        isNegated = true;
        rest = rest2;
      } else {
        isNegated = false;
        rest = bytesNear(item);
      }
      const everywhere = containsChar(rest, ch("/")) ? NOTHING : letters("**/");
      const pattern = pinned(concat(everywhere, rest));
      if (ignoresCase) makeAsciiLowercase(pattern.bytes());
      patterns.push([isNegated, pattern.bytes()]);
    }
    return new Globs(patterns, ignoresCase, false);
  }

  /** oxlint's `get_group_glob_result`: the last matching pattern wins. */
  result(source: Bytes): GlobResult {
    const x = this.ignoresCase && source.some(x => isAsciiUpper(x));
    let lowercase: Pinned<Buf>;
    let source2: Bytes;
    if (x) {
      const all = pinned(new Buf());
      all.reserve(source.length);
      for (const item of source) all.push(lower(item));
      lowercase = all;
      source2 = lowercase.bytes();
    } else {
      source2 = source;
    }
    let result = GlobResult.None;
    const all = this.patterns.all();
    for (const [isNegated, pattern] of all) {
      if (fastGlobMatch(pattern, source2)) {
        result = isNegated ? GlobResult.Whitelist : GlobResult.Found;
        if (isNegated && this.eachPatternIsAGroup) break;
      }
    }
    return result;
  }
}

const enum GlobResult {
  Found,
  /** No group restricts the module, and the groups and regular expressions after this one are skipped. */
  Whitelist,
  None,
}

/** `ignore({ allowRelativePaths: true, ignoreCase }).add(group)` */
export function ignoreRules(group: Lasting<string[]>, ignoresCase: boolean): IgnoreRules {
  const rules = pinned(IgnoreRules.new(new IgnoreOptions(false, ignoresCase)));
  for (const item of group) rules.addLine(bytesNear(item));
  return rules.moved();
}

/** Selects the modules a restriction applies to. */
const enum MatcherKind {
  /** An element of `paths`. */
  Path,
  /**
   * `regex` of an element of `patterns`. The second regex is oxlint's, if it differs: there `caseSensitive` only
   * affects a `group`.
   */
  Regex,
  /** `group` of an element of `patterns`. */
  Group,
}
type Matcher =
  | { readonly kind: MatcherKind.Path; readonly value: Bytes }
  | { readonly kind: MatcherKind.Regex; readonly first: Pinned<Regex>; readonly second: Pinned<Regex> | null }
  | { readonly kind: MatcherKind.Group; readonly first: Pinned<IgnoreRules>; readonly second: Globs };

/** An element of `paths` or of `patterns`. */
class Restriction implements Value {
  constructor(
    public matcher: Matcher,
    public message: Bytes | null,
    public importNames: Pinned<Vec<Bytes>> | null,
    public importNamePattern: NamePattern | null,
    public allowImportNames: Pinned<Vec<Bytes>> | null,
    public allowImportNamePattern: NamePattern | null,
    public allowTypeImports: boolean,
  ) {}

  moved(): Restriction {
    return new Restriction(
      this.matcher,
      this.message,
      this.importNames,
      this.importNamePattern,
      this.allowImportNames,
      this.allowImportNamePattern,
      this.allowTypeImports,
    );
  }

  become(this: Pinned<Restriction>, other: Restriction): void {
    this.matcher = other.matcher;
    this.message = other.message;
    this.importNames = other.importNames;
    this.importNamePattern = other.importNamePattern;
    this.allowImportNames = other.allowImportNames;
    this.allowImportNamePattern = other.allowImportNamePattern;
    this.allowTypeImports = other.allowTypeImports;
  }

  static new(matcher: Matcher, options: Lasting<[Pinned<Buf>, Json][]>): Restriction {
    const optionsStr = objectStr(options, "message");
    const message = optionsStr !== null && optionsStr !== "" ? bytesNear(optionsStr) : null;
    const f = (key: string): Pinned<Vec<Bytes>> | null => {
      const names: Pinned<Vec<string>> | null = objectHas(options, key) ? objectStrings(options, key) : null;
      if (names === null) return null;
      return mappedList<string, Bytes>(names.all(), item => bytesNear(item));
    };
    const importNames = f("importNames");
    const f2 = (key: string): NamePattern | null => {
      const optionsStr = objectStr(options, key);
      if (!(optionsStr !== null && optionsStr !== "")) return null;
      return NamePattern.new(optionsStr);
    };
    const importNamePattern = f2("importNamePattern");
    const f3 = (key: string): Pinned<Vec<Bytes>> | null => {
      const names: Pinned<Vec<string>> | null = objectHas(options, key) ? objectStrings(options, key) : null;
      if (names === null) return null;
      return mappedList<string, Bytes>(names.all(), item => bytesNear(item));
    };
    const allowImportNames = f3("allowImportNames");
    const f4 = (key: string): NamePattern | null => {
      const optionsStr = objectStr(options, key);
      if (!(optionsStr !== null && optionsStr !== "")) return null;
      return NamePattern.new(optionsStr);
    };
    return new Restriction(
      matcher,
      message,
      importNames,
      importNamePattern,
      allowImportNames,
      /* allowImportNamePattern */ f4("allowImportNamePattern"),
      /* allowTypeImports */ objectBoolOr(options, "allowTypeImports", false),
    );
  }

  appliesTo(this: Pinned<Restriction>, source: Bytes): boolean {
    const matcher = this.matcher;
    switch (matcher.kind) {
      case MatcherKind.Path: {
        const name = matcher.value;
        return isSame(name, source);
      }
      case MatcherKind.Regex:
        return matcher.first.test(source);
      case MatcherKind.Group:
        return matcher.first.ignores(source);
    }
  }

  /** oxlint's `is_name_span_allowed`. */
  isNameAllowedByOxlint(this: Pinned<Restriction>, name: Bytes): NameResult {
    const names = this.allowImportNames;
    if (
      (names !== null && includes(names.all(), name)) ||
      (this.allowImportNamePattern !== null && this.allowImportNamePattern.regex.test(name))
    )
      return NameResult.Allowed;
    if (this.importNames === null && this.importNamePattern === null) {
      if (this.allowImportNames !== null || this.allowImportNamePattern !== null) return NameResult.NameDisallowed;
      return NameResult.GeneralDisallowed;
    }
    const names2 = this.importNames;
    if ((names2 !== null && includes(names2.all(), name)) || (this.importNamePattern !== null && this.importNamePattern.regex.test(name)))
      return NameResult.NameDisallowed;
    return NameResult.Allowed;
  }

  /** True if it restricts only some of a module's names. */
  restrictsNames(this: Pinned<Restriction>): boolean {
    "use inline";
    return (
      this.importNames !== null || this.importNamePattern !== null || this.allowImportNames !== null || this.allowImportNamePattern !== null
    );
  }

  /**
   * ESLint's `checkRestrictedPathAndReport` for one entry, and `reportPathForPatterns`. `reportAt` is the rule's
   * `Cx.report`. Two rules call this, and taking a `dyn Fn` compiles it only once.
   */
  check(this: Pinned<Restriction>, reportAt: (a: Span, b: Message) => Pinned<Report>, isOxlint: boolean, imported: Pinned<Imported>): void {
    "use noinline";
    if (this.allowTypeImports && imported.isTypeOnly) return;
    const report = (at: Span, [plain, withCustomMessage]: [Message, Message]): Pinned<Report> => {
      const message = this.message;
      return pinned(
        (message !== null
          ? pinned(reportAt(at, withCustomMessage).data<Pinned<Buf>>("customMessage", Buf.of(message)))
          : reportAt(at, plain)
        ).data<Bytes>("importSource", imported.source),
      );
    };
    const isPath = this.matcher.kind === MatcherKind.Path;
    const importNames = this.importNames;
    const restricted = importNames !== null ? importNames.all() : null;
    const restrictedPattern = this.importNamePattern;
    const allowImportNames = this.allowImportNames;
    const allowed = allowImportNames !== null ? allowImportNames.all() : null;
    const allowedPattern = this.allowImportNamePattern;
    const restrictsWholeModule = isOxlint ? imported.specifiers.length === 0 : !this.restrictsNames();
    if (restrictsWholeModule) {
      report(imported.node, isPath ? PATH : PATTERNS).drop();
      return;
    }
    if (isOxlint) {
      // For each specifier, either the whole module is restricted, or this name is, or nothing is. A `*` is
      // always restricted.
      let hasReportedModule: boolean = false;
      for (const specifier of imported.specifiers.all()) {
        const name = specifier.name;
        if (this.allowTypeImports && specifier.isTypeOnly) continue;
        if (isText(name, "*")) {
          if (restricted !== null) {
            const x = report(imported.node, isPath ? EVERYTHING : PATTERN_AND_EVERYTHING);
            let buf: Pinned<Buf>;
            if (isOxlint) {
              // oxlint joins the names with commas, and prints a pattern as written in the config.
              const buf2 = pinned(new Buf());
              let isFirst = true;
              for (const name of restricted) {
                if (!isFirst) buf2.addShort(0x202cn, 2);
                isFirst = false;
                buf2.add(name);
              }
              buf = buf2;
            } else {
              buf = formatImportNames(restricted);
            }
            x.data<Pinned<Buf>>("importNames", buf).data("isOrAre", isOrAre(restricted)).drop();
          } else if (restrictedPattern !== null) {
            const report2 = report(imported.node, PATTERN_AND_EVERYTHING_WITH_REGEX_IMPORT_NAME);
            let buf: Pinned<Buf>;
            if (isOxlint) {
              const to = Math.max(restrictedPattern.text.length - 2, 0);
              buf = Buf.of(1 <= to && to <= restrictedPattern.text.length ? cut(restrictedPattern.text.room, 1, to) : NOTHING);
            } else {
              buf = restrictedPattern.text.clone();
            }
            report2.data<Pinned<Buf>>("importNames", buf).drop();
          } else if (allowedPattern !== null) {
            const report2 = report(imported.node, EVERYTHING_WITH_ALLOWED_IMPORT_NAME_PATTERN);
            let buf: Pinned<Buf>;
            if (isOxlint) {
              const to = Math.max(allowedPattern.text.length - 2, 0);
              buf = Buf.of(1 <= to && to <= allowedPattern.text.length ? cut(allowedPattern.text.room, 1, to) : NOTHING);
            } else {
              buf = allowedPattern.text.clone();
            }
            report2.data<Pinned<Buf>>("allowedImportNamePattern", buf).drop();
          } else if (allowed !== null) {
            const report2 = report(imported.node, EVERYTHING_WITH_ALLOW_IMPORT_NAMES);
            let buf: Pinned<Buf>;
            if (isOxlint) {
              const buf2 = pinned(new Buf());
              let isFirst = true;
              for (const name of allowed) {
                if (!isFirst) buf2.addShort(0x202cn, 2);
                isFirst = false;
                buf2.add(name);
              }
              buf = buf2;
            } else {
              buf = formatImportNames(allowed);
            }
            report2.data<Pinned<Buf>>("allowedImportNames", buf).data("isOrAre", isOrAre(allowed)).drop();
          } else {
            report(imported.node, isPath ? PATH : PATTERNS).drop();
          }
          continue;
        }
        const displayName = isSame(name, NAME_THAT_CANNOT_BE_USED) ? imported.source : name;
        switch (this.isNameAllowedByOxlint(name)) {
          case NameResult.Allowed:
            break;
          case NameResult.GeneralDisallowed: {
            const old = hasReportedModule;
            hasReportedModule = true;
            if (!old) report(imported.node, isPath ? PATH : PATTERNS).drop();
            break;
          }
          default:
            if (allowed !== null) {
              const data = pinned(report(specifier.span, ALLOWED_IMPORT_NAME).data<Bytes>("importName", displayName));
              let buf: Pinned<Buf>;
              if (isOxlint) {
                const buf2 = pinned(new Buf());
                let isFirst = true;
                for (const name of allowed) {
                  if (!isFirst) buf2.addShort(0x202cn, 2);
                  isFirst = false;
                  buf2.add(name);
                }
                buf = buf2;
              } else {
                buf = formatImportNames(allowed);
              }
              data.data<Pinned<Buf>>("allowedImportNames", buf).data("isOrAre", isOrAre(allowed)).drop();
            } else if (allowedPattern !== null) {
              const data = pinned(report(specifier.span, ALLOWED_IMPORT_NAME_PATTERN).data<Bytes>("importName", displayName));
              let buf: Pinned<Buf>;
              if (isOxlint) {
                const to = Math.max(allowedPattern.text.length - 2, 0);
                buf = Buf.of(1 <= to && to <= allowedPattern.text.length ? cut(allowedPattern.text.room, 1, to) : NOTHING);
              } else {
                buf = allowedPattern.text.clone();
              }
              data.data<Pinned<Buf>>("allowedImportNamePattern", buf).drop();
            } else {
              report(specifier.span, isPath ? IMPORT_NAME : PATTERN_AND_IMPORT_NAME)
                .data<Bytes>("importName", displayName)
                .drop();
            }
            break;
        }
      }
      return;
    }
    let hasSeenEverything: boolean = false;
    for (const specifier of imported.specifiers.all()) {
      const name = specifier.name;
      if (isText(name, "*")) {
        // Report only the first of `import { "*" as a, "*" as b } from "m"`.
        const old = hasSeenEverything;
        hasSeenEverything = true;
        if (old) continue;
        if (restricted !== null) {
          const x = report(specifier.span, isPath ? EVERYTHING : PATTERN_AND_EVERYTHING);
          let buf: Pinned<Buf>;
          if (isOxlint) {
            const buf2 = pinned(new Buf());
            let isFirst = true;
            for (const name of restricted) {
              if (!isFirst) buf2.addShort(0x202cn, 2);
              isFirst = false;
              buf2.add(name);
            }
            buf = buf2;
          } else {
            buf = formatImportNames(restricted);
          }
          x.data<Pinned<Buf>>("importNames", buf).data("isOrAre", isOrAre(restricted)).drop();
        } else if (allowed !== null) {
          const report2 = report(specifier.span, EVERYTHING_WITH_ALLOW_IMPORT_NAMES);
          let buf: Pinned<Buf>;
          if (isOxlint) {
            const buf2 = pinned(new Buf());
            let isFirst = true;
            for (const name of allowed) {
              if (!isFirst) buf2.addShort(0x202cn, 2);
              isFirst = false;
              buf2.add(name);
            }
            buf = buf2;
          } else {
            buf = formatImportNames(allowed);
          }
          report2.data<Pinned<Buf>>("allowedImportNames", buf).data("isOrAre", isOrAre(allowed)).drop();
        } else if (allowedPattern !== null) {
          const report2 = report(specifier.span, EVERYTHING_WITH_ALLOWED_IMPORT_NAME_PATTERN);
          let buf: Pinned<Buf>;
          if (isOxlint) {
            const to = Math.max(allowedPattern.text.length - 2, 0);
            buf = Buf.of(1 <= to && to <= allowedPattern.text.length ? cut(allowedPattern.text.room, 1, to) : NOTHING);
          } else {
            buf = allowedPattern.text.clone();
          }
          report2.data<Pinned<Buf>>("allowedImportNamePattern", buf).drop();
        } else if (restrictedPattern !== null) {
          const report2 = report(specifier.span, PATTERN_AND_EVERYTHING_WITH_REGEX_IMPORT_NAME);
          let buf: Pinned<Buf>;
          if (isOxlint) {
            const to = Math.max(restrictedPattern.text.length - 2, 0);
            buf = Buf.of(1 <= to && to <= restrictedPattern.text.length ? cut(restrictedPattern.text.room, 1, to) : NOTHING);
          } else {
            buf = restrictedPattern.text.clone();
          }
          report2.data<Pinned<Buf>>("importNames", buf).drop();
        }
        continue;
      }
      if (this.allowTypeImports && specifier.isTypeOnly) continue;
      if ((restricted !== null && includes(restricted, name)) || (restrictedPattern !== null && restrictedPattern.regex.test(name))) {
        report(specifier.span, isPath ? IMPORT_NAME : PATTERN_AND_IMPORT_NAME)
          .data<Bytes>("importName", name)
          .drop();
      }
      if (allowed !== null && !includes(allowed, name)) {
        const data = pinned(report(specifier.span, ALLOWED_IMPORT_NAME).data<Bytes>("importName", name));
        let buf: Pinned<Buf>;
        if (isOxlint) {
          const buf2 = pinned(new Buf());
          let isFirst = true;
          for (const name of allowed) {
            if (!isFirst) buf2.addShort(0x202cn, 2);
            isFirst = false;
            buf2.add(name);
          }
          buf = buf2;
        } else {
          buf = formatImportNames(allowed);
        }
        data.data<Pinned<Buf>>("allowedImportNames", buf).data("isOrAre", isOrAre(allowed)).drop();
      } else if (allowedPattern !== null && !allowedPattern.regex.test(name)) {
        const data = pinned(report(specifier.span, ALLOWED_IMPORT_NAME_PATTERN).data<Bytes>("importName", name));
        let buf: Pinned<Buf>;
        if (isOxlint) {
          const to = Math.max(allowedPattern.text.length - 2, 0);
          buf = Buf.of(1 <= to && to <= allowedPattern.text.length ? cut(allowedPattern.text.room, 1, to) : NOTHING);
        } else {
          buf = allowedPattern.text.clone();
        }
        data.data<Pinned<Buf>>("allowedImportNamePattern", buf).drop();
      }
    }
  }
}

/** oxlint's `NameSpanAllowedResult`: a restriction's verdict on an imported name. */
const enum NameResult {
  Allowed,
  /** Nothing may be imported from the module. */
  GeneralDisallowed,
  NameDisallowed,
}

/** oxlint's stand-in for the name that `import a = require("m")` imports. */
const NAME_THAT_CANNOT_BE_USED: Bytes = bytesOf("__<>import_name_that_cant_be_used<>__");

/** State that's only used under an oxlint config. */
export class SideEffectImports implements Value {
  constructor(
    /** The modules already seen in an `import "m"`. oxlint only checks the first one for each module. */
    readonly modules: Inline<Pinned<HashSet<Bytes, typeof OfBytes4>>>,
    /** True once `Restrictions.checkReexportedImports` has run. */
    public hasSeenExports: boolean,
  ) {}

  moved(): SideEffectImports {
    return new SideEffectImports(this.modules.moved(), this.hasSeenExports);
  }

  static default(): SideEffectImports {
    return new SideEffectImports(HashSet.default2(OfBytes4), false);
  }
}

/** Returns the elements of `paths`. */
export function restrictedPaths(options: Lasting<Json[]>): Lasting<Json[]> {
  "use inline";
  const first = optionsObject(options, 0);
  if (objectHas(first, "paths") || objectHas(first, "patterns")) return objectArray(first, "paths");
  return options;
}

/** Returns the elements of `patterns`. */
export function restrictedPatterns(options: Lasting<Json[]>): Lasting<Json[]> {
  return objectArray(optionsObject(options, 0), "patterns");
}

/** How `import a = require("m")` is treated. */
export const enum Dialect {
  /** It doesn't import a name. */
  Eslint,
  /** Like `import a from "m"`. */
  TypeScript,
}

/** The statements that import from a module. */
export const STATEMENTS: [StmtTag, StmtTag, StmtTag, StmtTag] = [
  StmtTag.Import,
  StmtTag.ExportNamed,
  StmtTag.ExportStar,
  StmtTag.ImportEquals,
];

/** Returns the module that `statement` imports from. */
export function importSource(statement: Stmt, dialect: Dialect): Bytes | null {
  // oxlint doesn't trim it.
  const isOxlint = statement.file.language.isOxlint;
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Import: {
      const import_ = kind.value;
      const text = import_.spec().bytes();
      return isOxlint ? text : trimJsWhitespace(text);
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      const spec = export_.spec();
      if (spec === null) return null;
      const text = spec.bytes();
      return isOxlint ? text : trimJsWhitespace(text);
    }
    case StmtKindTag.ExportStar: {
      const spec = kind.spec;
      if (spec === null) return null;
      const text = spec.bytes();
      return isOxlint ? text : trimJsWhitespace(text);
    }
    case StmtKindTag.ImportEquals: {
      const import_ = kind.value;
      const target = import_.target();
      if (target.kind === ImportEqualsTargetKind.Require && dialect === Dialect.Eslint) {
        const spec = target.value;
        if (spec === null) return null;
        return spec.bytes();
      }
      if (target.kind === ImportEqualsTargetKind.Require && dialect === Dialect.TypeScript) {
        const spec = target.value;
        if (spec === null) return null;
        const text = spec.bytes();
        return isOxlint ? text : trimJsWhitespace(text);
      }
      return null;
    }
    default:
      return null;
  }
}

/** ESLint's `isTypeOnlyImport` and `isTypeOnlyExport`. */
export function isTypeOnly(statement: Stmt): boolean {
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Import: {
      const import_ = kind.value;
      if (import_.isTypeOnly()) return true;
      const holds =
        import_.default() === null &&
        import_.namespace() === null &&
        !import_.named().isEmpty(ImportSpec) &&
        import_.named().every(ImportSpec, importSpec => !!importSpec.isTypeOnly());
      return holds;
    }
    case StmtKindTag.ImportEquals: {
      const import_ = kind.value;
      return (import_.flags() & FLAGS_TYPE_ONLY) !== 0;
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      return (
        export_.isTypeOnly() || (!export_.items().isEmpty(ExportSpec) && export_.items().every(ExportSpec, item => !!item.isTypeOnly()))
      );
    }
    case StmtKindTag.ExportStar:
      return kind.typeOnly;
    default:
      return false;
  }
}

class Specifier implements Value {
  constructor(
    /** The name in the other module, or `*` for the whole module. */
    readonly name: Bytes,
    readonly span: Span,
    readonly isTypeOnly: boolean,
  ) {}
}

/** The imports of one statement. */
class Imported implements Value {
  constructor(
    public node: Span,
    public source: Bytes,
    public isTypeOnly: boolean,
    readonly specifiers: Inline<Pinned<Vec<Specifier>>>,
  ) {}

  moved(): Imported {
    return new Imported(this.node, this.source, this.isTypeOnly, this.specifiers.moved());
  }

  become(this: Pinned<Imported>, other: Imported): void {
    this.node = other.node;
    this.source = other.source;
    this.isTypeOnly = other.isTypeOnly;
    this.specifiers.become(other.specifiers);
  }

  static new(statement: Stmt, dialect: Dialect, source: Bytes): Imported {
    // oxlint reports a `*` at the statement, and `a as b` at the `a`.
    const isOxlint = statement.file.language.isOxlint;
    const specifiers = pinned(new Vec<Specifier>(224));
    let node = statement.span();
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        const default_ = import_.default();
        if (default_ !== null) {
          const span = default_.span();
          specifiers.push(new Specifier(letters("default"), span, false));
        }
        const namespace = import_.namespaceSpan();
        if (namespace !== null) {
          const span = isOxlint ? node : namespace;
          specifiers.push(new Specifier(letters("*"), span, false));
        }
        for (const it of import_.named().each(ImportSpec)) {
          const span = isOxlint ? it.imported().span() : it.span();
          const name = it.imported().bytes();
          const isTypeOnly2 = it.isTypeOnly();
          specifiers.push(new Specifier(name, span, isTypeOnly2));
        }
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        for (const it of export_.items().each(ExportSpec)) {
          const span = isOxlint ? it.local().span() : it.span();
          const name = it.local().bytes();
          const isTypeOnly2 = it.isTypeOnly();
          specifiers.push(new Specifier(name, span, isTypeOnly2));
        }
        break;
      }
      case StmtKindTag.ExportStar: {
        if (isOxlint) {
          specifiers.push(new Specifier(letters("*"), node, false));
          break;
        }
        // ESLint reports the second token, which is the `type` of `export type *`.
        const text = statement.file.hir.text;
        const start = skipTrivia(text, (node.start + ("export".length >>> 0)) >>> 0);
        const len = tokenLen(start <= text.length ? cut(text, start) : NOTHING);
        const span = Span.new(start, (start + (len >>> 0)) >>> 0);
        specifiers.push(new Specifier(letters("*"), span, false));
        break;
      }
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        node = statement.spanWithoutExport();
        // oxlint reports the name at the module specifier.
        const specifier = statement.moduleSpecifierSpan();
        if (specifier !== null && isOxlint) {
          const name = NAME_THAT_CANNOT_BE_USED;
          specifiers.push(new Specifier(name, specifier, false));
        } else if (dialect === Dialect.TypeScript) {
          const span = import_.getName().span();
          specifiers.push(new Specifier(letters("default"), span, false));
        }
        break;
      }
    }
    return new Imported(node, source, isTypeOnly(statement), specifiers.moved());
  }
}

/** `new Intl.ListFormat("en-US").format(..)` of the quoted names. */
function formatImportNames(names: Lasting<Bytes[]>): Buf {
  const out = pinned(new Buf());
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const x = i + 1 === names.length;
    const separator = i === 0 ? NOTHING : i === 1 && x ? letters(" and ") : x ? letters(", and ") : letters(", ");
    out.add(separator);
    out.push(ch("'"));
    out.add(name);
    out.push(ch("'"));
  }
  return out.moved();
}

function isOrAre(names: Lasting<Bytes[]>): string {
  "use inline";
  if (names.length === 1) return "is";
  return "are";
}

function includes(names: Lasting<Bytes[]>, name: Bytes): boolean {
  return names.some(x => isSame(x, name));
}

/** The rule's options: `paths`, then `patterns`. */
export class Restrictions implements Value {
  constructor(readonly all: Pinned<Records<Restriction>>) {}

  static new(options: Lasting<Json[]>): Restrictions {
    const all = pinned(new Records<Restriction>());
    for (const path of restrictedPaths(options)) {
      const object = objectOf(path);
      // The schema accepts `[{}]`. Upstream uses its missing `name` as a key, so the key is `undefined`.
      const pathStr = jsonAsStr(path);
      let bytes: Bytes | null;
      if (pathStr !== null) {
        bytes = pathStr;
      } else {
        const f = (): Bytes | null => {
          const json = objectGet(object, "name");
          if (json === null) return null;
          return jsonAsStr(json);
        };
        bytes = f();
      }
      const name = bytes ?? letters("undefined");
      all.push(Restriction.new({ kind: MatcherKind.Path, value: kept(name) }, object));
    }
    const patterns = restrictedPatterns(options);
    if (patterns.length > 0 && jsonAsStr(patterns[0]) !== null) {
      const group = pinned(new Vec<string>());
      for (const pattern of patterns) {
        const f = (it: Json): string | null => {
          const str2 = jsonAsStr(it);
          if (str2 === null) return null;
          return isUtf8(str2) ? latin1(str2) : null;
        };
        const patternF = f(pattern);
        if (patternF === null) continue;
        group.push(patternF);
      }
      const ignore = pinned(ignoreRules(group.all(), true));
      const matcher: Matcher = { kind: MatcherKind.Group, first: ignore, second: Globs.fromStrings(group.all()) };
      all.push(Restriction.new(matcher, []));
      return new Restrictions(all);
    }
    for (const pattern of patterns) {
      const object = objectOf(pattern);
      const isCaseSensitive = objectBoolOr(object, "caseSensitive", false);
      const regex = objectStr(object, "regex");
      let matcher: Matcher | null;
      if (regex !== null) {
        const oxlintRegex: Pinned<Regex> | null = isCaseSensitive ? null : orNull(() => Regex.new(regex, "u"), ThrownValidatorSyntaxError);
        const result: Pinned<Regex> | null = orNull(() => Regex.new(regex, isCaseSensitive ? "u" : "iu"), ThrownValidatorSyntaxError);
        matcher = result !== null ? { kind: MatcherKind.Regex, first: result, second: oxlintRegex } : null;
      } else if (objectHas(object, "group")) {
        const group = pinned(objectStrings(object, "group"));
        const ignore = pinned(ignoreRules(group.all(), !isCaseSensitive));
        matcher = { kind: MatcherKind.Group, first: ignore, second: Globs.fromGroup(group.all(), !isCaseSensitive) };
      } else {
        matcher = null;
      }
      if (matcher !== null) {
        const matcher2 = matcher as Matcher;
        all.push(Restriction.new(matcher2, object));
      }
    }
    return new Restrictions(all);
  }

  isEmpty(): boolean {
    return this.all.length === 0;
  }

  /** ESLint's `checkNode`, for one of the `STATEMENTS`. */
  check<R>(cx: Pinned<Cx<R, Pinned<SideEffectImports>>>, statement: Stmt, dialect: Dialect): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const source = importSource(statement, dialect);
    if (source === null) {
      if (isOxlint && statement.tag() === StmtTag.ExportNamed) this.checkReexportedImports(cx, dialect);
      return;
    }
    const applying = pinned(this.restrictionsFor(source, isOxlint));
    if (applying.length === 0) return;
    const imported = pinned(Imported.new(statement, dialect, source));
    if (!isOxlint || imported.specifiers.length !== 0) {
      for (const restriction of applying.all()) restriction.check((at, message) => pinned(cx.report(at, message)), isOxlint, imported);
      return;
    }
    // oxlint's `report_side_effects`. It doesn't report `export {} from "m"`. A restriction on some names doesn't
    // apply unless it has a `group`, and only the last `group` restriction applies. `import type {} from "m"` is
    // treated like `import {} from "m"`.
    if (statement.tag() !== StmtTag.Import || !cx.state.modules.insert(source)) return;
    const imported2 = pinned(new Imported(imported.node, imported.source, /* isTypeOnly */ false, imported.specifiers.moved()));
    const all = applying.all();
    const lastGroup = lastPositionFrom(0, all.length, i => {
      return all[i].matcher.kind === MatcherKind.Group;
    });
    const restrictions = applying.all();
    for (let i = 0; i < restrictions.length; i++) {
      const restriction = restrictions[i];
      const matcher = restriction.matcher;
      let isInEffect: boolean;
      switch (matcher.kind) {
        case MatcherKind.Path:
          isInEffect = restriction.importNames === null;
          break;
        case MatcherKind.Regex:
          isInEffect = restriction.importNames === null && restriction.importNamePattern === null;
          break;
        case MatcherKind.Group:
          isInEffect = lastGroup === i;
          break;
      }
      if (isInEffect) restriction.check((at, message) => pinned(cx.report(at, message)), isOxlint, imported2);
    }
  }

  /**
   * oxlint walks its module record, where `export { a }` of an imported name is an indirect export, as in the
   * specification: the entry has the `import`'s module and name, and in oxlint its span too. So an `import` with a
   * re-exported name is reported as if it were also `export { a } from "m"`. This runs once, at the file's first
   * `export { .. }` statement, and handles all of them.
   */
  checkReexportedImports<R>(cx: Pinned<Cx<R, Pinned<SideEffectImports>>>, dialect: Dialect): void {
    const old = cx.state.hasSeenExports;
    cx.state.hasSeenExports = true;
    if (old) return;
    const file = cx.base.file;
    // Keyed by local name, and the first import of a name wins. `null` is `* as a`, which oxlint records as a local
    // export.
    const entries = pinned(HashMap.default2<Bytes, [Stmt, Specifier] | null, typeof OfBytes4>(OfBytes4));
    for (const statement of body(file).each(Stmt)) {
      const import_ = statement.asImport();
      if (import_ === null) continue;
      // oxlint uses the local name as the imported name.
      const default_ = import_.default();
      if (default_ !== null) {
        const imported = default_ as Ident | null;
        const isTypeOnly = import_.isTypeOnly();
        entries.findOrInsertWith(default_.bytes(), () =>
          imported !== null ? [statement, new Specifier(imported.bytes(), imported.span(), isTypeOnly)] : null,
        );
      }
      const namespace = import_.namespace();
      if (namespace !== null) {
        const imported: Ident | null = null as Ident | null;
        entries.findOrInsertWith(namespace.bytes(), () =>
          imported !== null ? [statement, new Specifier(imported.bytes(), imported.span(), false)] : null,
        );
      }
      for (const it of import_.named().each(ImportSpec)) {
        const local = it.local();
        const imported: Ident | null = it.imported();
        const isTypeOnly = import_.isTypeOnly() || it.isTypeOnly();
        entries.findOrInsertWith(local.bytes(), () =>
          imported !== null ? [statement, new Specifier(imported.bytes(), imported.span(), isTypeOnly)] : null,
        );
      }
    }
    const reexportingImports = pinned(new Records<Imported>());
    // Maps an `import`'s start offset to its index in `reexportingImports`.
    const importIndexes = pinned(HashMap.default2<u32, usize, typeof OfU32>(OfU32));
    for (const statement of body(file).each(Stmt)) {
      const export_ = statement.asExportNamed();
      if (export_ === null) continue;
      for (const item of export_.items().each(ExportSpec)) {
        if (export_.spec() !== null) continue;
        const k = item.local().bytes();
        const stmt = entries.lookUp(k);
        if (!(stmt !== undefined && stmt !== null)) continue;
        const [import_, specifier] = stmt;
        const source = importSource(import_, dialect);
        if (source === null) continue;
        const default_ = reexportingImports.length;
        const at = importIndexes.getOrInsert(import_.span().start, default_);
        if (at === reexportingImports.length) {
          const specifiers = pinned(new Vec<Specifier>(224));
          reexportingImports.push(new Imported(/* node */ import_.span(), source, /* isTypeOnly */ false, specifiers.moved()));
        }
        if (at < reexportingImports.length) {
          const imported = reexportingImports.room[at];
          imported.specifiers.push(specifier);
        }
      }
    }
    for (const reexportingImport of reexportingImports.all()) {
      for (const restriction of this.restrictionsFor(reexportingImport.source, true).all()) {
        restriction.check((at, message) => pinned(cx.report(at, message)), true, reexportingImport);
      }
    }
  }

  /** Returns the restrictions that apply to the module `source`. */
  restrictionsFor(source: Bytes, isOxlint: boolean): Vec<Pinned<Restriction>> {
    const found = pinned(new Vec<Pinned<Restriction>>(64));
    outer: for (const item of this.all.all()) {
      const matcher = item.matcher;
      let applies: boolean;
      if (matcher.kind === MatcherKind.Group && isOxlint) {
        const globs = matcher.second;
        switch (globs.result(source)) {
          case GlobResult.Found:
            applies = true;
            break;
          case GlobResult.None:
            applies = false;
            break;
          default: {
            let kept = 0;
            for (let i = 0; i < found.length; i++) if (found.room[i].matcher.kind !== MatcherKind.Group) swap(found.room, kept++, i);
            found.length = kept;
            break outer;
          }
        }
      } else if (matcher.kind === MatcherKind.Regex && matcher.second !== null && isOxlint) {
        applies = matcher.second.test(source);
      } else {
        applies = item.appliesTo(source);
      }
      if (applies) found.push(item);
    }
    return found.moved();
  }

  /** oxlint checks `import("m")` like `import "m"`, but skips the restrictions on names. */
  checkImportCall<R>(cx: Pinned<Cx<R, Pinned<SideEffectImports>>>, call: Expr): void {
    const args = call.asImportCall();
    if (args === null) return;
    const expr = args.first(Expr);
    const source = expr !== null ? expr.asString() : null;
    if (source === null) return;
    const imported = pinned(
      new Imported(/* node */ call.span(), source.bytes(), /* isTypeOnly */ false, /* specifiers */ new Vec<Specifier>(224)),
    );
    const isOxlint = cx.base.file.language.isOxlint;
    for (const restriction of this.restrictionsFor(imported.source, isOxlint).all()) {
      if (!restriction.restrictsNames()) restriction.check((at, message) => pinned(cx.report(at, message)), isOxlint, imported);
    }
  }
}
