"use on demand";
"use among threads";
import { concat, stripPrefix, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, letters, u64 } from "dough";
import { ImportSpec, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject, optionsStr } from "../../options.ts";
import { getJsxElementName, isJsxFragment } from "../jsx.ts";
import { isJsx } from "../react.ts";
import { getFragmentFromContext, getFromContext } from "../util-pragma.ts";
import { FoundKind, findVariableByName } from "../util-variable.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce shorthand or standard form for React fragments */
export class JsxFragments implements Value {
  constructor(
    /** True for `"element"`, false for `"syntax"`. */
    readonly prefersElement: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-fragments", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  /** `"element"`, or for oxlint `{ mode: "element" }` */
  static new(options: Lasting<Json[]>): JsxFragments {
    "use inline";
    return new JsxFragments((optionsStr(options, 0) ?? objectStr(optionsObject(options, 0), "mode")) === "element");
  }

  start(file: File): Names | null {
    // oxlint doesn't read the settings or the pragma comment, and doesn't check the React version.
    if (file.language.isOxlint)
      return isJsx(file)
        ? new Names(
            /* reactPragma */ letters("React"),
            /* fragmentPragma */ letters("Fragment"),
            /* fragmentNames */ new Vec<Name>(64),
            /* hasFragments */ true,
            /* canReferToReact */ false,
          )
        : null;
    const reactPragma = getFromContext(file);
    const fragmentPragma = getFragmentFromContext(file);
    const fragmentNames = pinned(new Vec<Name>(64));
    for (const item of file.stmtsOf(StmtTag.Import)) {
      const statement = Stmt.fromRaw(file, item);
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Import) {
        const import_ = kind.value;
        if (import_.spec().is("react")) {
          for (const importSpec of import_.named().each(ImportSpec)) {
            const it = importSpec.imported();
            if (!(!it.isString() && isSame(it.bytes(), fragmentPragma))) continue;
            fragmentNames.push(importSpec.local().name);
          }
        }
      }
    }
    const [x, x2, x3]: [u64, u64, u64] = getReactVersionFromContext(file);
    return new Names(
      reactPragma,
      fragmentPragma,
      fragmentNames,
      /* hasFragments */ (orderOf(x, 16n) || orderOf(x2, 2n) || orderOf(x3, 0n)) >= 0,
      /* canReferToReact */ mentionsBit(file, REQUIRE_BIT) || (isUtf8(reactPragma) && mentionsBit(file, bitOfName(latin1(reactPragma)))),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxFragments, Names>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const name = jsx.tag();
    const names = cx.state;
    const isOtherForm = name === null ? this.prefersElement : !this.prefersElement && jsx.attrs().isEmpty(Prop);
    if (names.hasFragments && !isOtherForm) return;
    const opening = jsx.openingSpan();
    const closing = jsx.closingSpan();
    // oxlint treats every `Fragment` as React's, and skips `<Fragment />`.
    if (name !== null && !(isOxlint ? isJsxFragment(jsx) && closing !== null : names.has(e, jsx))) return;
    const { reactPragma: react, fragmentPragma: fragment } = names;
    let report: Pinned<Report>;
    if (!names.hasFragments) {
      // `reportOnReactVersion`
      report = pinned(cx.report(e, FRAGMENTS_NOT_SUPPORTED));
    } else if (name === null) {
      // oxlint reports the `<>`.
      let at: Span;
      let message: Message;
      if (isOxlint) {
        at = opening;
        message = OXLINT_PREFER_ELEMENT;
      } else {
        at = e.span();
        message = PREFER_PRAGMA;
      }
      report = cx
        .report(at, message)
        .data("react", react)
        .data("fragment", fragment)
        .fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] | null => {
          const openFragLong = pinned(concat(letters("<"), react, letters("."), fragment, letters(">")));
          const closeFragLong = pinned(concat(letters("</"), react, letters("."), fragment, letters(">")));
          if (closing === null) return null;
          return [fixerReplace(fixer, opening, openFragLong), fixerReplace(fixer, closing, closeFragLong)];
        });
    } else {
      if (name === null) unreachable();
      // oxlint reports the name.
      let at: Span;
      let message: Message;
      if (isOxlint) {
        at = name.span();
        message = OXLINT_PREFER_SYNTAX;
      } else {
        at = e.span();
        message = PREFER_FRAGMENT;
      }
      report = cx
        .report(at, message)
        .data("react", react)
        .data("fragment", fragment)
        .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => {
          if (closing !== null)
            return vecOf<Pinned<Fix>>([pinned(fixerReplace(fixer, opening, "<>")), pinned(fixerReplace(fixer, closing, "</>"))]);
          return vecOf<Pinned<Fix>>([pinned(fixerReplace(fixer, opening, "<></>"))]);
        });
    }
    let reportLives = true;
    try {
      // Upstream checks the elements in `Program:exit`.
      if (name !== null && !isOxlint) {
        reportLives = false;
        report.atTheEnd().drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const FRAGMENTS_NOT_SUPPORTED: Message = Message.new(
  "fragmentsNotSupported",
  "Fragments are only supported starting from React v16.2. Please disable the `react/jsx-fragments` rule in `eslint` settings or upgrade your version of React.",
);

const PREFER_PRAGMA: Message = Message.new("preferPragma", "Prefer {{react}}.{{fragment}} over fragment shorthand");
const PREFER_FRAGMENT: Message = Message.new("preferFragment", "Prefer fragment shorthand over {{react}}.{{fragment}}");
const OXLINT_PREFER_ELEMENT: Message = Message.new("", "Standard form for React fragments is preferred.");
const OXLINT_PREFER_SYNTAX: Message = Message.new("", "Shorthand form for React fragments is preferred.");

export class Names implements Value {
  constructor(
    readonly reactPragma: Bytes,
    readonly fragmentPragma: Bytes,
    /** `fragmentNames`, except the first. */
    readonly fragmentNames: Pinned<Vec<Name>>,
    /** `testReactVersion(context, ">= 16.2.0")` */
    readonly hasFragments: boolean,
    /** True if the file mentions a name that `refersToReactFragment` looks for. */
    readonly canReferToReact: boolean,
  ) {}

  /** `fragmentNames.has(elName) || refersToReactFragment(node, elName)` */
  has(node: Expr, jsx: Jsx): boolean {
    const tag = jsx.tag();
    const exprKind = tag !== null ? tag.kind() : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) {
      const elName = exprKind.value;
      return (
        this.fragmentNames.all().some(other => other.eq2(elName)) || (this.canReferToReact && this.refersToReactFragment(node, elName))
      );
    }
    if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
      const elName = getJsxElementName(jsx);
      const rest = stripPrefixBytes(cowDeref_U8s(elName), this.reactPragma);
      const property = rest !== null ? stripPrefix(rest, ".") : null;
      return property !== null && isSame(property, this.fragmentPragma);
    }
    return false;
  }

  refersToReactFragment(node: Expr, name: Name): boolean {
    const variableByName = findVariableByName({ kind: NodeKind.Expr, value: node }, name);
    if (!(variableByName !== null && variableByName.kind === FoundKind.Init)) return false;
    const variableInit = variableByName.value;
    const kind = variableInit.kind();
    {
      let call: Call;
      switch (kind.kind) {
        case ExprKindTag.Ident:
          // `const { Fragment } = React;`
          return variableInit.asIdent()?.eq4(this.reactPragma) === true;
      }
      if (variableInit.isChainRoot()) return false;
      switch (kind.kind) {
        case ExprKindTag.Dot: {
          const { obj, name: property } = kind;
          // `const Fragment = React.Fragment;`
          return obj.asIdent()?.eq4(this.reactPragma) === true && isSame(property.bytes(), this.fragmentPragma);
        }
        case ExprKindTag.Index: {
          const { obj, index } = kind;
          return obj.asIdent()?.eq4(this.reactPragma) === true && index.asIdent()?.eq4(this.fragmentPragma) === true;
        }
        case ExprKindTag.Call:
          call = kind.value;
          break;
        case ExprKindTag.New:
          call = kind.value;
          break;
        default:
          return false;
      }
      // `const { Fragment } = require('react');`
      if (!call.callee().isIdent("require")) return false;
      const args = call.args().first(Expr);
      const name = args !== null ? args.asString() : null;
      return name !== null && name.is("react");
    }
  }
}
