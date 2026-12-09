"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { contains, lastIndexOfAny } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { ImportEqualsTargetKind } from "../../ast/decl.ts";
import { programSpan, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, commentsBefore } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

const enum Policy {
  Always,
  Never,
  PreferImport,
}

function policyOf(option: string | null, default_: Policy): Policy {
  "use inline";
  if (option !== null && option === "always") return Policy.Always;
  if (option !== null && option === "never") return Policy.Never;
  if (option !== null && option === "prefer-import") return Policy.PreferImport;
  return default_;
}

/** Disallow certain triple slash directives in favor of ES6-style import declarations. */
export class TripleSlashReference implements Value {
  constructor(
    readonly lib: Policy,
    readonly path: Policy,
    readonly types: Policy,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("triple-slash-reference", Kind.Suggestion).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import, StmtTag.ImportEquals]).finish();
  }

  /**
   * `/^\/\s*<reference\s*(types|path|lib)\s*=\s*["|'](.*)["|']/`. Returns the policy for the
   * first group, and the second group.
   */
  parse(value: Bytes): [Policy, Bytes] | null {
    const text = stripPrefix(value, "/");
    if (text === null) return null;
    const rest = trimJsWhitespaceStart(text);
    const prefix = stripPrefix(rest, "<reference");
    if (prefix === null) return null;
    const rest2 = trimJsWhitespaceStart(prefix);
    const rest3 = stripPrefix(rest2, "types");
    let policy: Policy;
    let rest4: Bytes;
    if (rest3 !== null) {
      policy = this.types;
      rest4 = rest3;
    } else {
      const rest = stripPrefix(rest2, "path");
      if (rest !== null) {
        policy = this.path;
        rest4 = rest;
      } else {
        const rest = stripPrefix(rest2, "lib");
        if (rest === null) return null;
        policy = this.lib;
        rest4 = rest;
      }
    }
    const stripPrefix2 = stripPrefix(trimJsWhitespaceStart(rest4), "=");
    if (stripPrefix2 === null) return null;
    const rest5 = trimJsWhitespaceStart(stripPrefix2);
    if (rest5.length === 0) return null;
    const x = rest5[0];
    const rest6 = cut(rest5, 1);
    if (!(x === 34 || x === 124 || x === 39)) return null;
    const lastIndex = lastIndexOfAny(rest6, letters("\"|'"));
    if (lastIndex === null) return null;
    if (lastIndex > rest6.length) return null;
    return [policy, cut(rest6, 0, lastIndex)];
  }

  checkImport(stmt: Stmt, cx: Pinned<Cx<TripleSlashReference, Pinned<Vec<Directive>>>>): void {
    const kind = stmt.kind();
    let source: Name;
    if (kind.kind === StmtKindTag.Import) {
      source = kind.value.spec();
    } else if (kind.kind === StmtKindTag.ImportEquals) {
      const import_ = kind.value;
      const target = import_.target();
      if (target.kind === ImportEqualsTargetKind.Require && target.value !== null) source = target.value;
      else return;
    } else {
      return;
    }
    // oxlint ignores an import in a `declare module`.
    const isIgnored = cx.base.file.language.isOxlint && stmt.parent().kind !== NodeKind.File;
    if (isIgnored) return;
    for (const item of cx.state.all()) {
      if (!(item.policy === Policy.PreferImport && source.eq4(item.module))) continue;
      cx.report(item.comment, TRIPLE_SLASH_REFERENCE).data("module", item.module).drop();
    }
  }

  static new(options: Lasting<Json[]>): TripleSlashReference {
    const object = optionsObject(options, 0);
    return new TripleSlashReference(
      policyOf(objectStr(object, "lib"), Policy.Always),
      policyOf(objectStr(object, "path"), Policy.Never),
      policyOf(objectStr(object, "types"), Policy.PreferImport),
    );
  }

  start(file: File): Pinned<Vec<Directive>> | null {
    const directives = pinned(new Vec<Directive>());
    const program = programSpan(file);
    if (!contains(slice(file, Span.before(0, program)), letters("<reference"))) return null;
    const iterator = pinned(commentsBefore(file, program));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.raw.kind === TokenKind.Line) {
        const parse = this.parse(comment.commentValue());
        if (parse !== null) {
          const [policy, module] = parse;
          if (policy !== Policy.Always) directives.push(new Directive(comment, module, policy));
        }
      }
    }
    return directives.length !== 0 ? directives : null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<TripleSlashReference, Pinned<Vec<Directive>>>>): void {
    this.checkImport(stmt, cx);
  }

  finish(cx: Pinned<Cx<TripleSlashReference, Pinned<Vec<Directive>>>>): void {
    for (const directive of cx.state.all()) {
      if (directive.policy === Policy.Never) cx.report(directive.comment, TRIPLE_SLASH_REFERENCE).data("module", directive.module).drop();
    }
  }
}

const TRIPLE_SLASH_REFERENCE: Message = Message.new(
  "tripleSlashReference",
  "Do not use a triple slash reference for {{module}}, use `import` style instead.",
);

/** A `/// <reference .. />` that isn't unconditionally allowed. */
export class Directive implements Value {
  constructor(
    readonly comment: TokensToken,
    readonly module: Bytes,
    readonly policy: Policy,
  ) {}
}
