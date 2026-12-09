"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isAsciiLower, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { OfU32 } from "../../../common/manuals.ts";
import {
  type Class,
  type ExportSpec,
  type Func,
  ImportEqualsTargetKind,
  type ImportSpec,
  type Key,
  KeyKindTag,
  type Member,
  Prop,
} from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { nodeEnclosingFunction, nodeFromPatPat } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type ImportAttributes, TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  SemanticSymbol,
  declarationNameSpan,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { Variables } from "../../semantic/variables.ts";
import type { Span } from "../../span.ts";
import { isConfiguredGlobal, isImportAttributeKey } from "../../utils/ast-utils.ts";
import { estreeSpan, isAssignmentTarget } from "../../utils/estree-compat.ts";
import { isUpperCase } from "../../utils/text.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce camelcase naming convention. */
export class Camelcase implements Value {
  constructor(
    /** Each entry verbatim, and compiled as a regular expression. */
    readonly allow: Pinned<Vec<[Bytes, Pinned<Regex> | null]>>,
    readonly ignoresDestructuring: boolean,
    readonly ignoresGlobals: boolean,
    readonly ignoresImports: boolean,
    readonly checksProperties: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("camelcase", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Dot, ExprTag.Ident, ExprTag.Jsx])
      .withStmts([
        StmtTag.Labeled,
        StmtTag.Break,
        StmtTag.Continue,
        StmtTag.ExportStar,
        StmtTag.Import,
        StmtTag.ImportEquals,
        StmtTag.ExportAsNamespace,
      ])
      .withTypes([TypeTag.Ref, TypeTag.Predicate, TypeTag.Import])
      .withPats([PatTag.Ident])
      .funcs()
      .classes()
      .getMembers()
      .props()
      .importSpecs()
      .exportSpecs()
      .finish();
  }

  isGoodName(name: Bytes): boolean {
    let isUnderscored2 = !isUnderscored(name);
    if (!isUnderscored2) {
      isUnderscored2 = this.allow.all().some(([entry, regex]) => {
        return isSame(entry, name) || (regex !== null && regex.test(name));
      });
    }
    return isUnderscored2;
  }

  /** Reports a name that's neither declared in a scope nor a reference. */
  checkName(name: Ident, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    if (!this.isGoodName(name.bytes())) report(cx, name.span(), name.bytes(), NOT_CAMEL_CASE);
  }

  /** Records a name that's declared in a scope or is a reference. */
  noteVariableName(name: Name, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    "use inline";
    if (!cx.state.hasBadVariableName && !this.isGoodName(name.bytes())) cx.state.hasBadVariableName = true;
  }

  /** Checks the `b` of an `a.b` that's assigned to. */
  checkMemberAccess(e: Expr, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const name = kind.name;
    // The head of a `for`-`in` or `for`-`of` doesn't count.
    if (this.isGoodName(name.bytes()) || startsWithText(name.bytes(), "#") || e.parent().kind === NodeKind.Stmt || !isAssignmentTarget(e))
      return;
    report(cx, name.span(), name.bytes(), NOT_CAMEL_CASE);
  }

  /** ESLint's `reportReferenceId`. */
  reportReference(reference: Reference, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const node = reference.node();
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const parent = e.parent();
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          const kind = parent2.kind();
          if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) return;
          if (kind.kind === ExprKindTag.Assign && kind.value.eq2(e) && isAssignmentPattern(parent2)) return;
          break;
        }
        case NodeKind.Param:
          if (parent.value.default()?.eq2(e) === true) return;
          break;
        case NodeKind.PatProp:
          if (parent.value.default()?.eq2(e) === true) return;
          break;
        case NodeKind.PatElem:
          if (parent.value.default()?.eq2(e) === true) return;
          break;
        case NodeKind.Prop: {
          const prop = parent.value;
          if (prop.kind() === PropKind.Shorthand && isImportAttributeKey(prop)) return;
          break;
        }
      }
      if (this.ignoresDestructuring && referenceEqualsToOriginalName(e)) return;
    } else if (node.kind === NodeKind.Pat) {
      const pat = node.value;
      if (!(this.ignoresDestructuring && bindingEqualsToOriginalName(pat)))
        report(cx, estreeSpan(nodeFromPatPat(pat)), reference.getName().bytes(), NOT_CAMEL_CASE);
      return;
    }
    report(cx, reference.span(), reference.getName().bytes(), NOT_CAMEL_CASE);
  }

  /**
   * Checks a symbol declared by a variable declaration, function, class, `catch` clause or import, and the
   * references to it.
   */
  checkSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    let isDeclared: boolean = false;
    let isImported: boolean = false;
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    for (const item of all) {
      const declaration = newDeclaration(file, item);
      switch (declaration.kind) {
        case DeclarationTag.Var:
        case DeclarationTag.Class:
          isDeclared = true;
          break;
        case DeclarationTag.Fn: {
          const func = declaration.value;
          // A function without a body is a different node type.
          isDeclared ||= func.hasBody();
          break;
        }
        case DeclarationTag.Param: {
          const pat = declaration.value;
          const func = nodeEnclosingFunction({ kind: NodeKind.Pat, value: pat });
          isDeclared ||= func !== null && func.hasBody();
          break;
        }
        case DeclarationTag.ImportDefault:
        case DeclarationTag.ImportNamespace:
        case DeclarationTag.ImportSpec:
          isImported = true;
          break;
      }
    }
    const symbolFile = symbol.file;
    const symbolVariable = symbol.variable();
    const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
    const file2 = symbol.file;
    const variable2 = symbol.variable();
    const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let first: Declaration | null = null;
    for (const item of decls2) {
      first = newDeclaration(file2, item);
      break;
    }
    if (!(first !== null && (isDeclared || isImported))) return;
    const equalsToOriginalName =
      first.kind === DeclarationTag.Var || first.kind === DeclarationTag.Param
        ? bindingEqualsToOriginalName(first.value)
        : first.kind === DeclarationTag.ImportSpec
          ? first.value.imported().name.eq2(first.value.local().name)
          : false;
    const id =
      first.kind === DeclarationTag.Var || first.kind === DeclarationTag.Param
        ? estreeSpan(nodeFromPatPat(first.value))
        : declarationNameSpan(first);
    if (
      ((isDeclared && !(this.ignoresDestructuring && equalsToOriginalName)) ||
        (isImported && !(this.ignoresImports && equalsToOriginalName))) &&
      id !== null
    ) {
      report(cx, id, symbol.getName().bytes(), NOT_CAMEL_CASE);
    }
    // In ESLint a class also declares its name in its own inner scope, and that declaration comes first.
    const file3 = symbol.file;
    const variable3 = symbol.variable();
    const decls3: Lasting<Decl[]> = variable3 !== null ? variables(file3).declarationsOf(variable3) : [];
    for (const item of decls3) {
      const declaration = newDeclaration(file3, item);
      if (declaration.kind === DeclarationTag.Class) {
        const class_ = declaration.value;
        const name = class_.getName();
        if (name !== null) report(cx, name.span(), name.bytes(), NOT_CAMEL_CASE);
      }
    }
    const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    for (const item of ofVariable) {
      const reference = new Reference(symbol.file, list[item]);
      if (isImported || !reference.isInit()) this.reportReference(reference, cx);
    }
  }

  static new(options: Lasting<Json[]>): Camelcase {
    const object = optionsObject(options, 0);
    const all = objectStrings(object, "allow").all();
    const allow = mappedList<string, [Bytes, Pinned<Regex> | null]>(all, item => [
      bytesNear(item),
      orNull(() => Regex.new(item, "u"), ThrownValidatorSyntaxError),
    ]);
    return new Camelcase(
      allow,
      /* ignoresDestructuring */ objectBoolOr(object, "ignoreDestructuring", false),
      /* ignoresGlobals */ objectBoolOr(object, "ignoreGlobals", false),
      /* ignoresImports */ objectBoolOr(object, "ignoreImports", false),
      /* checksProperties */ objectStr(object, "properties") !== "never",
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new()
      .withStmts([
        StmtTag.Labeled,
        StmtTag.Break,
        StmtTag.Continue,
        StmtTag.ExportStar,
        StmtTag.Import,
        StmtTag.ImportEquals,
        StmtTag.ExportAsNamespace,
      ])
      .exportSpecs()
      .importSpecs()
      .withPats([PatTag.Ident])
      .funcs()
      .classes()
      .withExprs([ExprTag.Ident, ExprTag.Jsx])
      .finish();
    if (this.checksProperties) on = on.props().getMembers().withExprs([ExprTag.Dot]);
    if (!file.isJs) on = on.withTypes([TypeTag.Ref, TypeTag.Predicate, TypeTag.Import]);
    return on.copy();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    switch (e.tag()) {
      case ExprTag.Dot:
        this.checkMemberAccess(e, cx);
        return;
      case ExprTag.Ident: {
        const name = e.asIdent();
        if (name !== null) {
          this.noteVariableName(name, cx);
          return;
        }
        return;
      }
      case ExprTag.Jsx: {
        // The tags `a-b` and `a:b` are references too.
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Jsx) {
          const jsx = kind.value;
          const tag = jsx.tag();
          if (tag !== null && tag.kind().kind === ExprKindTag.String && containsChar(tag.text(), ch("_"))) {
            cx.state.hasBadVariableName = true;
            return;
          }
        }
        return;
      }
      default:
        return;
    }
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const kind = stmt.kind();
    switch (kind.kind) {
      case StmtKindTag.Labeled:
      case StmtKindTag.Break:
      case StmtKindTag.Continue: {
        const label = stmt.label();
        if (label !== null) {
          this.checkName(label, cx);
          return;
        }
        return;
      }
      case StmtKindTag.ExportStar:
        if (kind.alias !== null) {
          const alias = kind.alias;
          if (!alias.isString()) {
            this.checkName(alias, cx);
            return;
          }
        }
        break;
      case StmtKindTag.Import: {
        const import_ = kind.value;
        const ident = import_.default();
        const all: Lasting<Ident[]> = ident !== null ? [ident] : [];
        const namespace = import_.namespace();
        const idents: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
        for (const local of all) this.noteVariableName(local.name, cx);
        for (const local of idents) this.noteVariableName(local.name, cx);
        return;
      }
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const entity = target.value;
          const first = entity.first();
          if (first !== null) {
            this.noteVariableName(first.name, cx);
            return;
          }
        }
        return;
      }
      case StmtKindTag.ExportAsNamespace: {
        const name = kind.value;
        this.noteVariableName(name, cx);
        return;
      }
    }
  }

  /**
   * Checks the names in a type that are references, and the keys in `import("m", { with: { key: "" } })`, which is
   * an object literal in ESLint.
   */
  onTy(ty: TypeNode, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const kind = ty.kind();
    switch (kind.kind) {
      case TypeKindTag.Ref: {
        const first = kind.name.first();
        if (first !== null) {
          this.noteVariableName(first.name, cx);
          return;
        }
        return;
      }
      case TypeKindTag.Predicate:
        this.noteVariableName(kind.param, cx);
        return;
      case TypeKindTag.Import:
        if (this.checksProperties) {
          const importAttributes = ty.importAttributes();
          const all: Lasting<ImportAttributes[]> = importAttributes !== null ? [importAttributes] : [];
          for (const part of all) {
            for (const entry of part.entries().each(Prop)) {
              const key = entry.key();
              if (key !== null) {
                const kind = key.kind;
                if (kind.kind === KeyKindTag.Ident) {
                  const name = kind.value;
                  if (!this.isGoodName(name.bytes())) report(cx, key.span(cx.base.file), name.bytes(), NOT_CAMEL_CASE);
                }
              }
            }
          }
          return;
        }
        break;
    }
  }

  onPat(pat: Pat, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const name = pat.asIdent();
    if (name !== null) this.noteVariableName(name, cx);
  }

  onFunc(func: Func, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    "use inline";
    const name = func.getName();
    if (name !== null) this.noteVariableName(name.name, cx);
  }

  onClass(class_: Class, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const name = class_.getName();
    if (name !== null) this.noteVariableName(name.name, cx);
  }

  /** Checks the key of a class method or field. */
  onMember(member: Member, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const key = member.key();
    if (key === null) return;
    const kind = key.kind;
    let name: Bytes;
    let message: Message;
    if (kind.kind === KeyKindTag.Ident) {
      name = kind.value.bytes();
      message = NOT_CAMEL_CASE;
    } else if (kind.kind === KeyKindTag.Private) {
      const name2 = kind.value;
      const name3 = name2.bytes();
      name = stripPrefix(name3, "#") ?? name3;
      message = NOT_CAMEL_CASE_PRIVATE;
    } else {
      return;
    }
    // An abstract member and an `accessor` field are different node types.
    if (this.isGoodName(name) || member.isSignature() || (member.flags() & (FLAGS_ABSTRACT | FLAGS_ACCESSOR)) !== 0) return;
    report(cx, key.span(cx.base.file), name, message);
  }

  /** Checks the key of an object literal's property. */
  onProp(prop: Prop, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    const key = prop.key();
    if (key === null) return;
    const kind = key.kind;
    if (kind.kind !== KeyKindTag.Ident) return;
    const name = kind.value;
    if (this.isGoodName(name.bytes()) || prop.isJsxAttribute() || isImportAttributeKey(prop)) return;
    const parent = prop.parent();
    if (!(parent.kind === NodeKind.Expr && !isAssignmentTarget(parent.value))) return;
    report(cx, key.span(cx.base.file), name.bytes(), NOT_CAMEL_CASE);
  }

  onImportSpec(spec: ImportSpec, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    this.noteVariableName(spec.local().name, cx);
  }

  onExportSpec(spec: ExportSpec, cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    if (!spec.exported().isString()) this.checkName(spec.exported(), cx);
    if (!spec.export().hasFrom()) this.noteVariableName(spec.local().name, cx);
  }

  finish(cx: Pinned<Cx<Camelcase, Pinned<State>>>): void {
    if (!cx.state.hasBadVariableName) return;
    const file = cx.base.file;
    const all = variables(file).list.all();
    for (let symbol = 0; symbol < all.length; symbol++) {
      if (Variables.isImplicit(all[symbol])) continue;
      const symbol2 = SemanticSymbol.at(file, symbol >>> 0);
      if (!this.isGoodName(symbol2.getName().bytes())) this.checkSymbol(symbol2, cx);
    }
    const unresolved = referenceList(file).unresolved();
    const list = referenceList(file).all.all();
    for (const item of unresolved) {
      const reference = new Reference(file, list[item]);
      const name = reference.getName().bytes();
      if (!this.isGoodName(name) && !(this.ignoresGlobals && isConfiguredGlobal(file, name))) this.reportReference(reference, cx);
    }
  }
}

const NOT_CAMEL_CASE: Message = Message.new("notCamelCase", "Identifier '{{name}}' is not in camel case.");
const NOT_CAMEL_CASE_PRIVATE: Message = Message.new("notCamelCasePrivate", "#{{name}} is not in camel case.");

export class State implements Value {
  constructor(
    /** The start offsets of reported identifiers. A shorthand property's key and value are reported once. */
    readonly reported: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
    /** Some declared or referenced name isn't good, so it's worth looking at the variables. */
    public hasBadVariableName: boolean,
  ) {}

  moved(): State {
    return new State(this.reported.moved(), this.hasBadVariableName);
  }

  static default(): State {
    return new State(HashSet.default2(OfU32), false);
  }
}

/** True if `name` has an underscore that isn't at either end, and isn't all upper case. */
function isUnderscored(name: Bytes): boolean {
  if (!containsChar(name, ch("_"))) return false;
  let body = name;
  for (;;) {
    if (!(body.length >= 1 && body[0] === ch("_"))) break;
    const rest = cut(body, 1);
    body = rest;
  }
  for (;;) {
    if (!(body.length >= 1 && body[body.length - 1] === ch("_"))) break;
    const rest = cut(body, 0, body.length - 1);
    body = rest;
  }
  return containsChar(body, ch("_")) && (body.some(x => isAsciiLower(x)) || !isUpperCase(body));
}

/** True if `key` is the identifier `name` and isn't computed. */
function isIdentifierKey(key: Key | null, name: Name): boolean {
  const keyKind = key !== null ? key.kind : null;
  if (keyKind !== null && keyKind.kind === KeyKindTag.Ident && keyKind.value.eq2(name)) return true;
  return false;
}

/** True for `a = 1` in the target of a destructuring assignment, which is an `AssignmentPattern` in ESLint. */
function isAssignmentPattern(e: Expr): boolean {
  "use inline";
  const kind = e.kind();
  return kind.kind === ExprKindTag.Assign && kind.op === 255 && isAssignmentTarget(e);
}

/**
 * `equalsToOriginalName` for an identifier expression: it's the value of a property with the same name, in an object
 * literal or in the target of a destructuring assignment.
 */
function referenceEqualsToOriginalName(e: Expr): boolean {
  const local = e.asIdent();
  if (local === null) return false;
  const parent = e.parent();
  const value = parent.kind === NodeKind.Expr && isAssignmentPattern(parent.value) ? parent.value : e;
  const parent2 = value.parent();
  if (parent2.kind === NodeKind.Prop) {
    const prop = parent2.value;
    if (prop.value()?.eq2(value) === true && !prop.isJsxAttribute() && isIdentifierKey(prop.key(), local)) return true;
  }
  return false;
}

/** `equalsToOriginalName` for an identifier that a pattern binds. */
function bindingEqualsToOriginalName(pat: Pat): boolean {
  const parent = pat.parent();
  const local = pat.asIdent();
  if (parent.kind === NodeKind.PatProp && local !== null) {
    const prop = parent.value;
    if (isIdentifierKey(prop.key(), local)) return true;
  }
  return false;
}

function report(cx: Pinned<Cx<Camelcase, Pinned<State>>>, at: Span, name: Bytes, message: Message): void {
  if (cx.state.reported.insert(at.start)) cx.report(at, message).data("name", name).drop();
}
