"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isAsciiLetter, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { USIZE_MAX, isSomeAnd, orNull } from "../../../../rust/core.ts";
import { usizeOfFloat } from "../../../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, floatOf, subarray } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import {
  type Class,
  type EnumMember,
  FnBodyKind,
  type Func,
  ImportEqualsTargetKind,
  type ImportSpec,
  type Key,
  KeyKindTag,
  type Member,
  type Module,
  ModuleNameKind,
  Prop,
  type TypeParam,
} from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { ident, slice } from "../../ast/index.ts";
import type { Ident, Name as AstNameName } from "../../ast/name.ts";
import { nodeAsStmt } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TupleElem, TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectNumber, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ByName, fileNameOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isFunctionWithBody, isImportAttributeKey } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { getGraphemeCount } from "../../utils/string-utils.ts";
import { numberToString } from "../../utils/text.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import {
  type BinOp,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FnKind,
  MemberKind,
  type Name as SemaHirName,
  PropKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Enforce minimum and maximum identifier lengths. */
export class IdLength implements Value {
  constructor(
    readonly min: number,
    readonly max: number,
    readonly properties: boolean,
    readonly exceptions: Pinned<Vec<Bytes>>,
    readonly exceptionPatterns: Pinned<Vec<Pinned<Regex>>>,
    /** An oxlint option. */
    readonly checkGeneric: boolean,
    /**
     * A name that starts with this many ASCII letters has a valid length, whatever follows them. `usize::MAX` if the
     * length can't be judged from a prefix.
     */
    readonly sufficientPrefixLen: usize,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("id-length", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Ident, ExprTag.Dot, ExprTag.Assign, ExprTag.PrivateIdentifier])
      .withStmts([
        StmtTag.Interface,
        StmtTag.TypeAlias,
        StmtTag.Enum,
        StmtTag.ImportEquals,
        StmtTag.ExportAsNamespace,
        StmtTag.ExportStar,
        StmtTag.Import,
        StmtTag.Module,
      ])
      .withTypes([TypeTag.Import, TypeTag.Tuple, TypeTag.Ref, TypeTag.Typeof, TypeTag.Predicate])
      .withPats([PatTag.Ident, PatTag.Object])
      .funcs()
      .classes()
      .getMembers()
      .props()
      .typeParams()
      .enumMembers()
      .importSpecs();
  }

  /**
   * Fast path: true if `IdLength.sufficientPrefixLen` shows that the name at the start of `text` has a valid
   * length.
   */
  hasValidLengthByPrefix(text: Bytes): boolean {
    "use inline";
    return this.sufficientPrefixLen <= text.length && cut(text, 0, this.sufficientPrefixLen).every(x => isAsciiLetter(x));
  }

  /** Same for the name at offset `start`. */
  hasValidLengthAt(file: File, start: u32): boolean {
    "use inline";
    return start <= file.hir.text.length && this.hasValidLengthByPrefix(cut(file.hir.text, start));
  }

  /**
   * Returns what to report for an identifier named `name`, given without its `#`, and the limit that the message
   * mentions.
   */
  problem(name: Bytes, isPrivate: boolean): [Message, string, number] | null {
    if (this.hasValidLengthByPrefix(name)) return null;
    const length = getGraphemeCount(name);
    let problem: [Message, string, number];
    if (length < this.min) problem = [isPrivate ? TOO_SHORT_PRIVATE : TOO_SHORT, "min", this.min];
    else if (length > this.max) problem = [isPrivate ? TOO_LONG_PRIVATE : TOO_LONG, "max", this.max];
    else return null;
    const isException = this.exceptions.all().some(x => isSame(x, name)) || this.exceptionPatterns.all().some(x => x.test(name));
    return !isException ? problem : null;
  }

  /**
   * Reports an identifier named `name` if its length is wrong. `at` is only called in that case. It returns where to
   * report, or `null` if the rule doesn't check the identifier in that position.
   */
  check(cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>, name: AstNameName, at: () => Span | null): void {
    "use inline";
    if (cx.state.getOrInsertWith(name, () => this.problemOf(name)[1] !== null)) this.report(cx, name, at);
  }

  /** Returns `name` without its `#`, and its `IdLength.problem`. */
  problemOf(name: AstNameName): [Bytes, [Message, string, number] | null] {
    "use noinline";
    const name2 = name.bytes();
    if (name2.length >= 1 && name2[0] === ch("#")) {
      const rest = cut(name2, 1);
      return [rest, this.problem(rest, true)];
    }
    return [name2, this.problem(name2, false)];
  }

  /** Kept out of the listeners, because few names get this far. */
  report(cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>, name: AstNameName, at: () => Span | null): void {
    "use noinline";
    const problemOf = this.problemOf(name);
    if (problemOf[1] !== null) {
      const name = problemOf[0];
      const message = problemOf[1][0];
      const limit = problemOf[1][1];
      const value = problemOf[1][2];
      const span = at();
      if (span !== null) {
        const report = pinned(cx.report(span, message).calledWithName());
        report.data("name", name).data<Pinned<Buf>>(limit, numberToString(value)).drop();
      }
    }
  }

  /** Checks `value`, named `name`, the value of an object pattern property with the key `key`. */
  propertyOfPattern(file: File, key: Key, name: AstNameName, value: Span): Span | null {
    "use inline";
    if (keyIdentifier(key)?.eq2(name) === true) return this.properties ? key.innerSpan(file) : null;
    return value;
  }

  checkBinding(pat: Pat, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    const name = pat.asIdent();
    if (name === null) return;
    const file = cx.base.file;
    this.check(cx, name, () => {
      const parent = pat.parent();
      switch (parent.kind) {
        case NodeKind.VarDecl:
          return parent.value.bindingSpan();
        case NodeKind.Param: {
          const param = parent.value;
          if (param.isRest()) return pat.span();
          const parentParam = parent.value;
          const isSupported =
            parentParam.default() !== null ||
            (!parentParam.isParameterProperty() && isSomeAnd(parentParam.func(), func => isFunctionWithBody(func)));
          return isSupported ? parentParam.bindingSpan() : null;
        }
        case NodeKind.PatElem:
          return pat.span();
        case NodeKind.PatProp: {
          const prop = parent.value;
          if (prop.isRest() || prop.default() !== null) return pat.span();
          const parentProp = parent.value;
          const key = parentProp.key();
          if (key === null) return null;
          return this.propertyOfPattern(file, key, name, pat.span());
        }
        default:
          return null;
      }
    });
  }

  checkReference(e: Expr, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    const name = e.asIdent();
    if (name === null) return;
    const file = cx.base.file;
    this.check(cx, name, () => {
      const parent = e.parent();
      let isSupported: boolean;
      switch (parent.kind) {
        case NodeKind.Expr: {
          const parent2 = parent.value;
          const kind = parent2.kind();
          switch (kind.kind) {
            case ExprKindTag.Dot:
              isSupported = this.properties && isAssignedMember(parent2);
              break;
            case ExprKindTag.Assign:
              if (kind.op === 255) {
                isSupported = kind.target.eq2(e) && isAssignmentTarget(parent2);
                break;
              }
              isSupported = false;
              break;
            case ExprKindTag.Array:
            case ExprKindTag.Spread:
              isSupported = isAssignmentTarget(parent2);
              break;
            default:
              isSupported = false;
          }
          break;
        }
        case NodeKind.Func: {
          const func = parent.value;
          const body = func.body();
          if (body.kind === FnBodyKind.Expr && body.value.eq2(e)) isSupported = true;
          else isSupported = false;
          break;
        }
        case NodeKind.Class: {
          const class_ = parent.value;
          isSupported = class_.extends()?.eq2(e) === true && class_.owner().kind === NodeKind.Stmt;
          break;
        }
        case NodeKind.Member: {
          const member = parent.value;
          const key = member.key();
          if (key === null) return null;
          const kind = key.kind;
          const isKey = kind.kind === KeyKindTag.Computed && kind.value.eq2(e);
          isSupported = (isKey || member.init()?.eq2(e) === true) && isDefinition(member);
          break;
        }
        case NodeKind.Prop: {
          const prop = parent.value;
          if (prop.isJsxAttribute() || prop.value()?.eq2(e) !== true) return null;
          const propParent = prop.parent();
          if (propParent.kind !== NodeKind.Expr) return null;
          const object = propParent.value;
          const kind = prop.kind();
          const assignmentTarget = isAssignmentTarget(object);
          if (kind === PropKind.Spread && assignmentTarget) {
            isSupported = true;
          } else if (kind === PropKind.Shorthand && assignmentTarget) {
            isSupported = this.properties;
          } else {
            if (kind === PropKind.Init && assignmentTarget) {
              const key = prop.key();
              if (key === null) return null;
              return this.propertyOfPattern(file, key, name, e.span());
            }
            if (kind === PropKind.Init && !assignmentTarget) {
              // `checkProperty` reports the key, which for a shorthand is the value.
              let properties = this.properties;
              if (properties) {
                const key = prop.key();
                if (key === null) return null;
                const kind = key.kind;
                properties = kind.kind === KeyKindTag.Ident && kind.value.eq2(name);
              }
              isSupported = properties;
            } else {
              isSupported = false;
            }
          }
          break;
        }
        default:
          isSupported = false;
      }
      return isSupported ? e.span() : null;
    });
  }

  /** Checks the key of an object literal's property. */
  checkProperty(prop: Prop, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    const key = prop.key();
    if (key === null) return;
    const kind = key.kind;
    if (kind.kind !== KeyKindTag.Ident) return;
    const name = kind.value;
    const file = cx.base.file;
    this.check(cx, name, () => {
      // For oxlint the options of `import("a", { with: { type: "json" } })` are an ordinary object.
      const isAttribute = file.language.isOxlint ? prop.isImportAttribute() : isImportAttributeKey(prop);
      let isSupported: boolean = !prop.isJsxAttribute() && !isAttribute;
      if (isSupported) {
        const parent = prop.parent();
        isSupported = parent.kind === NodeKind.Expr && !isAssignmentTarget(parent.value);
      }
      return isSupported ? key.span(file) : null;
    });
  }

  /**
   * Checks the keys of `{ with: { key: "" } }` in `import("m", { with: { key: "" } })`, which is an object literal
   * in ESLint.
   */
  checkImportType(ty: TypeNode, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    "use noinline";
    const attributes = ty.importAttributes();
    if (attributes === null) return;
    const file = cx.base.file;
    const keyword = attributes.keywordSpan();
    const isAssert = isText(slice(file, keyword), "assert");
    this.check(cx, fileNameOf(file, isAssert ? "assert" : "with"), (): Span | null => keyword);
    for (const entry of attributes.entries().each(Prop)) {
      const key = entry.key();
      if (key === null) continue;
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Ident) {
        const name = kind.value;
        this.check(cx, name, () => key.span(file));
      }
    }
  }

  checkMember(member: Member, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    const key = member.key();
    if (key !== null) {
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.Private) {
        const name = kind.value;
        const file = cx.base.file;
        this.check(cx, name, () => (isDefinition(member) ? key.span(file) : null));
        return;
      }
      return;
    }
    const keyword = member.constructorKeyword();
    if (keyword !== null && !keyword.isString()) this.check(cx, keyword.name, () => (isDefinition(member) ? keyword.span() : null));
  }

  checkIdent(name: Ident, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    if (!this.hasValidLengthAt(cx.base.file, name.start) && !name.isString()) this.check(cx, name.name, () => name.span());
  }

  checkKey(key: Key | null, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    if (key !== null) {
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.Private) {
        const name = kind.value;
        const file = cx.base.file;
        this.check(cx, name, () => key.span(file));
      }
    }
  }

  checkBindingAsOxlint(pat: Pat, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    const name = pat.asIdent();
    if (name === null) return;
    // `{ a }`
    this.check(cx, name, () => {
      const parent = pat.parent();
      switch (parent.kind) {
        case NodeKind.Param: {
          const param = parent.value;
          const func = param.func();
          if (func !== null && func.kind() === FnKind.IndexSignature) return null;
          if (name.is("this")) return null;
          break;
        }
        case NodeKind.PatProp: {
          const prop = parent.value;
          if (prop.isShorthand() && prop.default() === null && !this.properties) return null;
          break;
        }
      }
      return pat.span();
    });
  }

  /** Checks the keys of an object pattern, except in `{ a: b }` and `{ a: { b } }`. `{ a = 1 }` is reported twice. */
  checkKeysOfPattern(pat: Pat, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    "use noinline";
    const kind = pat.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const props = kind.value;
    for (const prop of props.each(PatProp)) {
      if (prop.default() !== null || prop.value().tag() === PatTag.Array) {
        const key = prop.key();
        this.checkKey(key !== null && !key.isPrivate() ? key : null, cx);
      }
    }
  }

  checkMemberAsOxlint(member: Member, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    if (!this.properties && member.parent().kind !== NodeKind.Class) return;
    const key = member.key();
    if (key === null) {
      const keyword = member.constructorKeyword();
      if (keyword !== null) {
        this.checkIdent(keyword, cx);
        return;
      }
      return;
    }
    this.checkKey(key, cx);
  }

  checkStatementAsOxlint(statement: Stmt, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    "use noinline";
    const kind = statement.kind();
    let names: [Ident | null, Ident | null];
    switch (kind.kind) {
      case StmtKindTag.Interface:
        names = [kind.value.getName(), null];
        break;
      case StmtKindTag.TypeAlias:
        names = [kind.value.getName(), null];
        break;
      case StmtKindTag.Enum:
        names = [kind.value.getName(), null];
        break;
      case StmtKindTag.ImportEquals: {
        const it = kind.value;
        // The `b` and the `c` of `import x = a.b.c`.
        const target = it.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const target2 = target.value;
          const file = target2.file;
          const [from, to]: [usize, usize] = target2.names.range();
          const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
          for (let i = 1; i < names.length; i++) {
            const name = names[i];
            const name2 = ident(file, name.text, name.pos());
            this.checkIdent(name2, cx);
          }
        }
        names = [it.getName(), null];
        break;
      }
      case StmtKindTag.ExportAsNamespace:
        names = [statement.namespaceExportName(), null];
        break;
      case StmtKindTag.ExportStar: {
        const alias = kind.alias;
        names = [alias, null];
        break;
      }
      case StmtKindTag.Import: {
        const it = kind.value;
        names = [it.default(), it.namespace()];
        break;
      }
      case StmtKindTag.Module: {
        // `namespace A.B {}` is one statement.
        let module: Module | null = kind.value;
        for (;;) {
          if (module === null) break;
          const name = module.getName();
          if (name.kind === ModuleNameKind.Ident) {
            const name2 = name.value;
            this.checkIdent(name2, cx);
          }
          module = module.nested();
        }
        names = [null, null];
        break;
      }
      default:
        names = [null, null];
    }
    for (const name of [names[0], names[1]] as const) {
      if (name === null) continue;
      this.checkIdent(name, cx);
    }
  }

  /**
   * `e` is the target of an assignment, or the value of a property, possibly in an object pattern. There are far
   * fewer of these than there are `a.b` expressions.
   */
  checkAssigned(e: Expr, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    const start = e.memberNameStart();
    if (start !== null && !this.hasValidLengthAt(cx.base.file, start) && !(cx.base.file.language.isOxlint && e.isPrivateMember())) {
      // oxlint's rule visits private names separately.
      this.checkMemberExpression(e, cx);
    }
  }

  checkMemberExpression(e: Expr, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    "use noinline";
    const name = e.memberName();
    if (name === null) return;
    if (cx.base.file.language.isOxlint) {
      this.checkMemberExpressionAsOxlint(e, name, cx);
      return;
    }
    this.check(cx, name.name, () => (isAssignedMember(e) ? name.span() : null));
  }

  /** Checks `a.b`: a private name, or the target of an assignment or of an object pattern property. */
  checkMemberExpressionAsOxlint(e: Expr, name: Ident, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    this.check(cx, name.name, () => {
      let starts = startsWithText(name.bytes(), "#");
      if (!starts) {
        starts = this.properties;
        if (starts) {
          const parent = e.parent();
          if (parent.kind === NodeKind.Expr) {
            const parent2 = parent.value;
            const assign = parent2.asAssign();
            starts = assign !== null && assign[1].eq2(e);
          } else if (parent.kind === NodeKind.Prop) {
            const prop = parent.value;
            starts = prop.kind() === PropKind.Init && prop.value()?.eq2(e) === true;
            if (starts) {
              const parent = prop.parent();
              starts = parent.kind === NodeKind.Expr && isAssignmentTarget(parent.value);
            }
          } else {
            starts = false;
          }
        }
      }
      return starts ? name.span() : null;
    });
  }

  /** Checks the names in types that don't refer to a variable. */
  checkTypeAsOxlint(ty: TypeNode, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    "use noinline";
    const kind = ty.kind();
    switch (kind.kind) {
      case TypeKindTag.Tuple: {
        const elements = kind.value;
        for (const element of elements.each(TupleElem)) {
          const name = element.getName();
          if (name === null) continue;
          this.checkIdent(name, cx);
        }
        return;
      }
      case TypeKindTag.Ref: {
        const name = kind.name;
        if (name.len() > 1) {
          const file = name.file;
          const [from, to]: [usize, usize] = name.names.range();
          const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
          for (let i = 1; i < names.length; i++) {
            const name = names[i];
            const name2 = ident(file, name.text, name.pos());
            this.checkIdent(name2, cx);
          }
          return;
        }
        break;
      }
      case TypeKindTag.Import: {
        const name = kind.name;
        const file = name.file;
        const [from, to]: [usize, usize] = name.names.range();
        const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
        for (const name of names) {
          const name2 = ident(file, name.text, name.pos());
          this.checkIdent(name2, cx);
        }
        return;
      }
      case TypeKindTag.Typeof: {
        let at = kind.expr;
        for (;;) {
          const kind = at.kind();
          if (kind.kind !== ExprKindTag.Dot) break;
          const obj = kind.obj;
          this.checkIdent(kind.name, cx);
          at = obj;
        }
        return;
      }
      case TypeKindTag.Predicate: {
        const param = ty.predicateParam();
        if (param !== null && !param.name.is("this")) {
          this.checkIdent(param, cx);
          return;
        }
        return;
      }
    }
  }

  static new(options: Lasting<Json[]>): IdLength {
    const options2 = optionsObject(options, 0);
    const patterns = pinned(objectStrings(options2, "exceptionPatterns"));
    const min = objectNumber(options2, "min") ?? 2;
    const max = objectNumber(options2, "max") ?? floatOf(0x7ff0000000000000n);
    const properties = objectStr(options2, "properties") !== "never";
    const exceptions = mappedList<string, Bytes>(objectStrings(options2, "exceptions").all(), item => bytesNear(item));
    const all: Lasting<string[]> = patterns.all();
    const exceptionPatterns = pinned(new Vec<Pinned<Regex>>());
    for (const item of all) {
      const result: Pinned<Regex> | null = orNull(() => Regex.new(item, "u"), ThrownValidatorSyntaxError);
      if (result === null) continue;
      exceptionPatterns.push(result);
    }
    return new IdLength(
      min,
      max,
      properties,
      exceptions,
      exceptionPatterns,
      /* checkGeneric */ objectBoolOr(options2, "checkGeneric", true),
      /* sufficientPrefixLen */ max === floatOf(0x7ff0000000000000n) ? usizeOfFloat(Math.ceil(+min)) : USIZE_MAX,
    );
  }

  narrow(file: File): On {
    if (file.language.isOxlint) {
      let on: Pinned<On> = On.new()
        .withPats([PatTag.Ident])
        .funcs()
        .classes()
        .importSpecs()
        .withStmts([
          StmtTag.Interface,
          StmtTag.TypeAlias,
          StmtTag.Enum,
          StmtTag.ImportEquals,
          StmtTag.ExportAsNamespace,
          StmtTag.ExportStar,
          StmtTag.Import,
          StmtTag.Module,
        ])
        .getMembers()
        .enumMembers()
        .withTypes([TypeTag.Import, TypeTag.Tuple, TypeTag.Ref, TypeTag.Typeof, TypeTag.Predicate]);
      if (this.checkGeneric) on = on.typeParams();
      if (this.properties) on = on.withPats([PatTag.Object]).props().withExprs([ExprTag.Assign]);
      // Private names, wherever they appear.
      if (containsChar(file.hir.text, ch("#"))) on = on.withExprs([ExprTag.Dot, ExprTag.PrivateIdentifier]);
      return on.copy();
    }
    let on: Pinned<On> = On.new()
      .withPats([PatTag.Ident])
      .withExprs([ExprTag.Ident])
      .getMembers()
      .funcs()
      .classes()
      .withStmts([StmtTag.Import])
      .importSpecs();
    if (this.properties) on = on.props().withTypes([TypeTag.Import]).withExprs([ExprTag.Assign]);
    return on.copy();
  }

  start(given: File): Pinned<ByName<boolean, Vec<boolean>>> | null {
    "use inline";
    return ByName.default<boolean, typeof HashMap, Vec<boolean>>(HashMap, () =>
      HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    switch (e.tag()) {
      case ExprTag.Ident:
        this.checkReference(e, cx);
        return;
      case ExprTag.Assign: {
        const target = e.left();
        if (target !== null) {
          this.checkAssigned(target, cx);
          return;
        }
        return;
      }
      case ExprTag.Dot:
        if (e.isPrivateMember()) {
          this.checkMemberExpression(e, cx);
          return;
        }
        break;
      case ExprTag.PrivateIdentifier: {
        const kind = e.kind();
        if (kind.kind === ExprKindTag.PrivateIdentifier) {
          const name = kind.value;
          this.check(cx, name, () => e.span());
          return;
        }
        return;
      }
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    if (cx.base.file.language.isOxlint) {
      this.checkStatementAsOxlint(statement, cx);
      return;
    }
    const import_ = statement.asImport();
    if (import_ === null) return;
    const all: Lasting<(Ident | null)[]> = [import_.default(), import_.namespace()];
    for (const name of all) {
      if (name === null) continue;
      this.check(cx, name.name, () => name.span());
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    // Fast path, since nearly all the types that oxlint's rule is called with look like this.
    const ref = ty.asRef();
    if (ref !== null && ref[0].len() === 1) return;
    const tag = ty.tag();
    const isOxlint = cx.base.file.language.isOxlint;
    switch (tag) {
      case TypeTag.Import:
        if (!isOxlint) {
          this.checkImportType(ty, cx);
          return;
        }
        if (isOxlint) break;
        return;
      case TypeTag.Tuple:
      case TypeTag.Ref:
      case TypeTag.Typeof:
      case TypeTag.Predicate:
        if (isOxlint) break;
        return;
      default:
        return;
    }
    this.checkTypeAsOxlint(ty, cx);
  }

  onPat(pat: Pat, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    const tag = pat.tag();
    const isOxlint = cx.base.file.language.isOxlint;
    if (tag === PatTag.Ident && !isOxlint) {
      this.checkBinding(pat, cx);
      return;
    }
    if (tag === PatTag.Ident && isOxlint) {
      this.checkBindingAsOxlint(pat, cx);
      return;
    }
    if (tag === PatTag.Object && isOxlint) this.checkKeysOfPattern(pat, cx);
  }

  onFunc(func: Func, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    if (cx.base.file.language.isOxlint) {
      const name = func.getName();
      if (name !== null) this.checkIdent(name, cx);
      return;
    }
    const name = func.getName();
    if (name !== null) this.check(cx, name.name, () => (func.hasBody() ? name.span() : null));
  }

  onClass(class_: Class, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    if (cx.base.file.language.isOxlint) {
      const name = class_.getName();
      if (name !== null) this.checkIdent(name, cx);
      return;
    }
    const name = class_.getName();
    if (name !== null) {
      this.check(cx, name.name, () => {
        return class_.owner().kind === NodeKind.Stmt ? name.span() : null;
      });
    }
  }

  onMember(member: Member, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    "use inline";
    if (cx.base.file.language.isOxlint) {
      this.checkMemberAsOxlint(member, cx);
      return;
    }
    this.checkMember(member, cx);
  }

  onProp(prop: Prop, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    "use inline";
    this.checkProperty(prop, cx);
    const value = prop.value();
    if (value !== null) this.checkAssigned(value, cx);
  }

  onTypeParam(it: TypeParam, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    this.checkIdent(it.getName(), cx);
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    this.checkKey(member.key(), cx);
  }

  onImportSpec(specifier: ImportSpec, cx: Pinned<Cx<IdLength, Pinned<ByName<boolean, Vec<boolean>>>>>): void {
    if (cx.base.file.language.isOxlint) {
      if (!specifier.imported().name.eq2(specifier.local().name)) this.checkIdent(specifier.local(), cx);
      return;
    }
    const local = specifier.local();
    if (!specifier.imported().name.eq2(local.name)) this.check(cx, local.name, () => local.span());
  }
}

const TOO_SHORT: Message = Message.new("tooShort", "Identifier name '{{name}}' is too short (< {{min}}).");

const TOO_SHORT_PRIVATE: Message = Message.new("tooShortPrivate", "Identifier name '#{{name}}' is too short (< {{min}}).");

const TOO_LONG: Message = Message.new("tooLong", "Identifier name '{{name}}' is too long (> {{max}}).");

const TOO_LONG_PRIVATE: Message = Message.new("tooLongPrivate", "Identifier name '#{{name}}' is too long (> {{max}}).");

/** ESTree's `key.name`: the name of a key that's an `Identifier`, computed or not. */
export function keyIdentifier(key: Key): AstNameName | null {
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Ident) return kind.value;
  if (kind.kind === KeyKindTag.Computed) return kind.value.asIdent();
  return null;
}

/** True if `head` is the `left` of the `for`-`in` or `for`-`of` loop `statement`. */
function isHeadOf(head: Stmt, statement: Stmt): boolean {
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.ForIn) {
    if (kind.left.eq(head)) return true;
  }
  if (kind.kind === StmtKindTag.ForOf) {
    if (kind.left.eq(head)) return true;
  }
  return false;
}

/** True if `e` is the `left` of an assignment, of a default value in a pattern, or of a `for`-`in` or `for`-`of` loop. */
function isLeft(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const assign = parent2.asAssign();
    return assign !== null && assign[1].eq2(e);
  }
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const statement = nodeAsStmt(parent2.parent());
      return statement !== null && isHeadOf(parent2, statement);
    }
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return kind.left.asExpr()?.eq2(e) === true;
    return false;
  }
  return false;
}

/**
 * True if `member`, an `a.b`, is the target of an assignment expression, or the value of a property in an object
 * pattern that isn't nested in another pattern.
 */
function isAssignedMember(member: Expr): boolean {
  const parent = member.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Assign) {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      return kind.target.eq2(member) && (op !== null || !isAssignmentTarget(parent2));
    }
    return false;
  }
  if (parent.kind === NodeKind.Prop) {
    const prop = parent.value;
    if (!(prop.kind() === PropKind.Init && prop.value()?.eq2(member) === true)) return false;
    const propParent = prop.parent();
    return propParent.kind === NodeKind.Expr && isLeft(propParent.value);
  }
  return false;
}

/** True if `member` is an ESTree `MethodDefinition` or `PropertyDefinition`. */
function isDefinition(member: Member): boolean {
  const flags = member.flags();
  let holds: boolean = (flags & FLAGS_ABSTRACT) === 0 && !member.isSignature();
  if (holds) {
    switch (member.kind()) {
      case MemberKind.Property:
        holds = (flags & FLAGS_ACCESSOR) === 0;
        break;
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter:
      case MemberKind.Constructor:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds;
}
