"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes, stripSuffix, stripSuffixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, vecCopied, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, containsChar } from "../../../bun-core/string/immutable.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { boolAndBoolAndReverseI32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import {
  type Class,
  type EnumMember,
  type Func,
  type Import,
  ImportSpec,
  type Key,
  KeyKindTag,
  type Member,
  Modifier,
  Param,
  type Prop,
  type TypeParam,
} from "../../ast/decl.ts";
import { type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import type { Pat } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  objectBool as lintOptionsObjectBool,
  objectGet,
  objectOf,
  objectStr as lintOptionsObjectStr,
  objectStrings,
  optionsIsEmpty,
} from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type Scope, ScopeKind, nodeScope, referenceList } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { nameOfTy, lintTypesLocateNameOfTy } from "../../types/locate.ts";
import type { Type } from "../../types/ty.ts";
import { isLowerCase, isUpperCase } from "../../utils/text.ts";
import { UsedMarks, type VariableAnalysis, collectVariables } from "../../utils/ts-scope/collect-unused-variables.ts";
import { requiresQuoting } from "../../utils/ts-utils/misc.ts";
import {
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_EXPORT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_READONLY,
  FLAGS_STATIC,
  type Flags,
  FnKind,
  MemberKind,
  PropKind,
  VarKind,
} from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Each `Selector`'s name in the options, and what `selectorTypeToMessageString` turns it into. */
const SELECTORS: Lasting<[string, string][]> = [
  ["variable", "Variable"],
  ["function", "Function"],
  ["parameter", "Parameter"],
  ["parameterProperty", "Parameter Property"],
  ["classicAccessor", "Classic Accessor"],
  ["enumMember", "Enum Member"],
  ["classMethod", "Class Method"],
  ["objectLiteralMethod", "Object Literal Method"],
  ["typeMethod", "Type Method"],
  ["classProperty", "Class Property"],
  ["objectLiteralProperty", "Object Literal Property"],
  ["typeProperty", "Type Property"],
  ["autoAccessor", "Auto Accessor"],
  ["class", "Class"],
  ["interface", "Interface"],
  ["typeAlias", "Type Alias"],
  ["enum", "Enum"],
  ["typeParameter", "Type Parameter"],
  ["import", "Import"],
];

const NAMING_CONVENTION_SELECTORS_AT_HAND: Inline<Lasting<[string, string][]>, 19> = SELECTORS.slice();

/** Upstream's `TypeModifiers`, whose values continue after those of `MODIFIERS`. */
const TYPE_MODIFIERS: [string, string, string, string, string] = ["boolean", "string", "number", "function", "array"];

const NORMALIZE_OPTION_TABLE: Lasting<string[]> = [
  TYPE_MODIFIERS[0],
  TYPE_MODIFIERS[1],
  TYPE_MODIFIERS[2],
  TYPE_MODIFIERS[3],
  TYPE_MODIFIERS[4],
];

/** Enforce naming conventions for everything across a codebase. */
export class NamingConvention implements Value {
  constructor(
    readonly options: Inline<Pinned<Records<NormalizedOption>>>,
    /** Indexed by `Selector`. */
    readonly validators: Inline<Lasting<Validator[]>, 19>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("naming-convention", Kind.Suggestion).getUsesTypes();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .funcs()
      .varDecls()
      .getMembers()
      .props()
      .classes()
      .withStmts([StmtTag.Enum, StmtTag.Interface, StmtTag.TypeAlias, StmtTag.Import])
      .enumMembers()
      .typeParams();
  }

  validator(this: Pinned<NamingConvention>, selector: Selector): Validator {
    return this.validators[selector];
  }

  has(this: Pinned<NamingConvention>, selectors: Lasting<Selector[]>): boolean {
    "use inline";
    return selectors.some(x => this.validator(x).configs.length !== 0);
  }

  /** The function that upstream's `createValidator` returns. */
  validate(
    this: Pinned<NamingConvention>,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
    selector: Selector,
    id: Identifier,
    modifiers: u32,
  ): void {
    for (const config of this.validator(selector).configs.all()) {
      if (config >= this.options.length) continue;
      const config2 = this.options.room[config];
      const filter = config2.filter;
      if (
        (filter !== null && filter.regex.test(id.name) !== filter.isMatch) ||
        (config2.modifiers & ~modifiers) !== 0 ||
        !isCorrectType(config2.types, selector, id.node)
      )
        continue;
      let name = id.name;
      const underscoreOptions: Lasting<[UnderscoreOption | null, string][]> = [
        [config2.leadingUnderscore, "leading"],
        [config2.trailingUnderscore, "trailing"],
      ];
      for (const [option, position] of underscoreOptions) {
        let name2: Bytes | ThrownRuleMessageAndStr;
        try {
          name2 = validateUnderscore(option, position === "leading", name);
        } catch (e) {
          if (!(e instanceof ThrownRuleMessageAndStr)) throw e;
          name2 = e;
        }
        if (name2 instanceof ThrownRuleMessageAndStr) {
          const message = name2.error[0];
          const count = name2.error[1];
          cx.report(id.span, message)
            .data("type", selectorMessageString(selector))
            .data("name", id.name)
            .data("count", count)
            .data("position", position)
            .drop();
          return;
        }
        name = name2;
      }
      const bufs: Lasting<[Pinned<Vec<Pinned<Buf>>>, string][]> = [
        [config2.prefix, "prefix"],
        [config2.suffix, "suffix"],
      ];
      for (const [affixes, position] of bufs) {
        const name2 = validateAffix(affixes.all(), position === "prefix", name);
        if (name2 === null) {
          const data = pinned(
            cx
              .report(id.span, MISSING_AFFIX)
              .data("type", selectorMessageString(selector))
              .data("name", id.name)
              .data("position", position),
          );
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const affixe of affixes.all()) {
            if (!isFirst) buf.addShort(0x202cn, 2);
            isFirst = false;
            buf.add(affixe.bytes());
          }
          data.data("affixes", buf).drop();
          return;
        }
        name = name2;
      }
      const custom = config2.custom;
      if (custom !== null && custom.regex.test(name) !== custom.isMatch) {
        const x = pinned(
          cx
            .report(id.span, SATISFY_CUSTOM)
            .data("type", selectorMessageString(selector))
            .data("name", id.name)
            .data("regexMatch", custom.isMatch ? "match" : "not match"),
        );
        x.data("regex", displayed(custom.regex)).drop();
        return;
      }
      if (
        config2.format.length !== 0 &&
        ((modifiers & REQUIRES_QUOTES) !== 0 || !config2.format.all().some(x => predefinedFormatCheck(x, name)))
      ) {
        const formats = mappedList<PredefinedFormat, string>(config2.format.all(), item => predefinedFormatName(item));
        const isTrimmed = name.length !== id.name.length;
        const gone = pinned(
          cx
            .report(id.span, isTrimmed ? DOES_NOT_MATCH_FORMAT_TRIMMED : DOES_NOT_MATCH_FORMAT)
            .data("type", selectorMessageString(selector))
            .data("name", id.name)
            .data("processedName", name)
            .data("formats", formats.all().join(", ")),
        );
        gone.drop();
      }
      return;
    }
  }

  /**
   * Returns the modifiers among `global`, `exported` and `unused` that are in `kinds`, that a config for `selector`
   * requires, and that `name` has. `scope` returns the scope upstream looks it up in.
   */
  scopeModifiers(
    this: Pinned<NamingConvention>,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
    selector: Selector,
    name: Name,
    hasExportKeyword: boolean,
    kinds: u32,
    scope: () => Scope | null,
  ): u32 {
    "use inline";
    const modifiers = hasExportKeyword ? EXPORTED : 0;
    const wanted = (this.validator(selector).modifiers & kinds & ~modifiers) >>> 0;
    if (wanted === 0) return modifiers;
    return (modifiers | modifiersInScope(cx, name, wanted, scope())) >>> 0;
  }

  checkFunction(
    this: Pinned<NamingConvention>,
    func: Func,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    const id = func.getName();
    if (id !== null) {
      const hasExportKeyword = (func.flags() & FLAGS_EXPORT) !== 0 || isDefaultExport(func.owner());
      let modifiers: u32 = this.scopeModifiers(cx, Selector.Function, id.name, hasExportKeyword, GLOBAL | EXPORTED | UNUSED, () => {
        const scope = func.scope();
        if (scope === null) return null;
        return scope.parent();
      });
      if (func.isAsync()) modifiers = (modifiers | ASYNC) >>> 0;
      this.validate(cx, Selector.Function, Identifier.new(id), modifiers);
    }
    if (!isFunctionNode(func)) return;
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    for (const param of all) {
      // With a keyword in front, it's a `TSParameterProperty`.
      let flags: u32 = 0;
      for (const modifier of param.modifiers().each(Modifier)) flags = (flags | modifier.flag()) >>> 0;
      const selector = flags === 0 ? Selector.Parameter : Selector.ParameterProperty;
      param.pat().forEachBinding(pat => {
        const name = pat.asIdent();
        if (name === null) return;
        const selector2 = selector as Selector;
        let modifiers: u32;
        if (selector2 === Selector.Parameter) {
          const destructured = isDestructured(pat) ? DESTRUCTURED : 0;
          modifiers = (destructured | this.scopeModifiers(cx, selector, name, false, UNUSED, () => func.scope())) >>> 0;
        } else {
          modifiers = getMemberModifiers(flags, false);
        }
        const span = pat.eq(param.pat()) && !param.isRest() ? param.bindingSpan() : pat.span();
        const id: Identifier = new Identifier(name.bytes(), span, { kind: TypedNodeKind.Pat, value: pat });
        this.validate(cx, selector, id, modifiers);
      });
    }
    for (;;) {
      const param: Param | null = iterator.next(Param);
      if (param === null) break;
      let flags: u32 = 0;
      for (const modifier of param.modifiers().each(Modifier)) flags = (flags | modifier.flag()) >>> 0;
      const selector = flags === 0 ? Selector.Parameter : Selector.ParameterProperty;
      param.pat().forEachBinding(pat => {
        const name = pat.asIdent();
        if (name === null) return;
        const selector2 = selector as Selector;
        let modifiers: u32;
        if (selector2 === Selector.Parameter) {
          const destructured = isDestructured(pat) ? DESTRUCTURED : 0;
          modifiers = (destructured | this.scopeModifiers(cx, selector, name, false, UNUSED, () => func.scope())) >>> 0;
        } else {
          modifiers = getMemberModifiers(flags, false);
        }
        // The type annotation of `...a: T` is part of the `RestElement`.
        const span = pat.eq(param.pat()) && !param.isRest() ? param.bindingSpan() : pat.span();
        const id: Identifier = new Identifier(name.bytes(), span, { kind: TypedNodeKind.Pat, value: pat });
        this.validate(cx, selector, id, modifiers);
      });
    }
  }

  checkVariableDeclarator(
    this: Pinned<NamingConvention>,
    declarator: VarDecl,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    // A `catch` parameter isn't a declarator.
    const declaratorParent = declarator.parent();
    if (declaratorParent.kind !== NodeKind.Stmt) return;
    const parent = declaratorParent.value;
    if (parent.tag() !== StmtTag.Var) return;
    const isConst = declarator.varKind() === VarKind.Const;
    const init = declarator.init();
    const func = init !== null ? init.asFn() : null;
    const isAsync = func !== null && func.isAsync();
    declarator.pat().forEachBinding(pat => {
      const name = pat.asIdent();
      if (name === null) return;
      const isWhole = pat.eq(declarator.pat());
      let modifiers: u32 = this.scopeModifiers(cx, Selector.Variable, name, parent.isExported(), GLOBAL | EXPORTED | UNUSED, () =>
        nodeScope({ kind: NodeKind.VarDecl, value: declarator }),
      );
      if (isConst) modifiers = (modifiers | CONST) >>> 0;
      if (isDestructured(pat)) modifiers = (modifiers | DESTRUCTURED) >>> 0;
      if (isWhole && isAsync) modifiers = (modifiers | ASYNC) >>> 0;
      const id = new Identifier(name.bytes(), isWhole ? declarator.bindingSpan() : pat.span(), { kind: TypedNodeKind.Pat, value: pat });
      this.validate(cx, Selector.Variable, id, modifiers);
    });
  }

  checkMember(
    this: Pinned<NamingConvention>,
    member: Member,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    const flags = member.flags();
    const isSignature = member.isSignature();
    const init = member.init();
    const functionValue = init !== null ? init.asFn() : null;
    const kind = member.kind();
    let selector: Selector;
    switch (kind) {
      case MemberKind.Property:
        if (isSignature) {
          const ty = member.ty();
          const typeKind = ty !== null ? ty.kind() : null;
          if (typeKind !== null && typeKind.kind === TypeKindTag.Fn && typeKind.value.kind() === FnKind.FunctionType) {
            selector = Selector.TypeMethod;
          } else {
            selector = Selector.TypeProperty;
          }
          break;
        }
        if ((flags & FLAGS_ACCESSOR) !== 0) {
          selector = Selector.AutoAccessor;
          break;
        }
        if (functionValue !== null) {
          selector = Selector.ClassMethod;
          break;
        }
        selector = Selector.ClassProperty;
        break;
      case MemberKind.Method:
        if (isSignature) {
          selector = Selector.TypeMethod;
          break;
        }
        selector = Selector.ClassMethod;
        break;
      case MemberKind.Getter:
      case MemberKind.Setter:
        if (isSignature) {
          selector = Selector.TypeMethod;
          break;
        }
        selector = Selector.ClassicAccessor;
        break;
      case MemberKind.Constructor:
        if ((flags & FLAGS_STATIC) !== 0) {
          // `static constructor() {}` is a method.
          selector = Selector.ClassMethod;
          break;
        }
        return;
      default:
        return;
    }
    if (this.validator(selector).configs.length === 0) return;
    const key = member.key();
    const keyword = member.constructorKeyword();
    if (key !== null && key.isComputed() && (selector as Selector) !== Selector.AutoAccessor) return;
    let id: Identifier;
    if (key !== null) {
      id = Identifier.fromKey(key, cx.base.file, { kind: TypedNodeKind.Member, value: member });
    } else if (key === null && keyword !== null) {
      id = new Identifier(letters("constructor"), keyword.span(), { kind: TypedNodeKind.None });
    } else {
      // Upstream doesn't check whether an `AccessorProperty`'s key is computed.
      return;
    }
    let modifiers: u32 =
      isSignature && (selector as Selector) === Selector.TypeProperty && (flags & FLAGS_READONLY) !== 0
        ? PUBLIC | READONLY
        : isSignature
          ? PUBLIC
          : getMemberModifiers(flags, key !== null && key.isPrivate());
    if ((selector as Selector) === Selector.ClassMethod) {
      const func = member.func() ?? functionValue;
      if (func !== null && func.isAsync()) modifiers = (modifiers | ASYNC) >>> 0;
    }
    if (requiresQuoting(id.name)) modifiers = (modifiers | REQUIRES_QUOTES) >>> 0;
    this.validate(cx, selector, id, modifiers);
  }

  checkProperty(
    this: Pinned<NamingConvention>,
    property: Prop,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    if (property.isJsxAttribute()) return;
    const expr = property.value();
    const functionValue = expr !== null ? expr.asFn() : null;
    const kind = property.kind();
    let selector: Selector;
    switch (kind) {
      case PropKind.Spread:
        return;
      case PropKind.Getter:
      case PropKind.Setter:
        selector = Selector.ClassicAccessor;
        break;
      case PropKind.Method:
        selector = Selector.ObjectLiteralMethod;
        break;
      case PropKind.Init:
        if (functionValue !== null) {
          selector = Selector.ObjectLiteralMethod;
          break;
        }
        selector = Selector.ObjectLiteralProperty;
        break;
      default:
        selector = Selector.ObjectLiteralProperty;
        break;
    }
    if (this.validator(selector).configs.length === 0) return;
    const key = property.key();
    if (!(key !== null && !key.isComputed())) return;
    // `:not(ObjectPattern) > Property`
    if ((selector as Selector) === Selector.ObjectLiteralProperty) {
      const parent = property.parent();
      if (parent.kind === NodeKind.Expr && parent.value.isAssignmentTarget()) return;
    }
    const id = Identifier.fromKey(key, cx.base.file, { kind: TypedNodeKind.Prop, value: property });
    let modifiers: u32 = PUBLIC;
    if ((selector as Selector) === Selector.ObjectLiteralMethod && functionValue !== null && functionValue.isAsync())
      modifiers = (modifiers | ASYNC) >>> 0;
    if (requiresQuoting(id.name)) modifiers = (modifiers | REQUIRES_QUOTES) >>> 0;
    this.validate(cx, selector, id, modifiers);
  }

  checkClass(
    this: Pinned<NamingConvention>,
    class_: Class,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    const id = class_.getName();
    if (id === null) return;
    const hasExportKeyword = (class_.flags() & FLAGS_EXPORT) !== 0 || isDefaultExport(class_.owner());
    let modifiers: u32 = this.scopeModifiers(cx, Selector.Class, id.name, hasExportKeyword, EXPORTED | UNUSED, (): Scope | null => {
      const scope = class_.scope();
      if (scope === null) return null;
      return scope.parent();
    });
    if ((class_.flags() & FLAGS_ABSTRACT) !== 0) modifiers = (modifiers | ABSTRACT) >>> 0;
    this.validate(cx, Selector.Class, Identifier.new(id), modifiers);
  }

  checkImport(
    this: Pinned<NamingConvention>,
    import_: Import,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    const local = import_.default();
    if (local !== null) this.validate(cx, Selector.Import, Identifier.new(local), DEFAULT);
    const local2 = import_.namespace();
    if (local2 !== null) this.validate(cx, Selector.Import, Identifier.new(local2), NAMESPACE);
    for (const specifier of import_.named().each(ImportSpec)) {
      // `import { default as Foo }`. As upstream, this also matches a name written as a string.
      const imported = specifier.imported();
      if (imported.isString() || imported.name.is("default"))
        this.validate(cx, Selector.Import, Identifier.new(specifier.local()), DEFAULT);
    }
  }

  checkStatement(
    this: Pinned<NamingConvention>,
    statement: Stmt,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    const kind = statement.kind();
    let selector: Selector;
    let id: Ident;
    let flags: u32;
    switch (kind.kind) {
      case StmtKindTag.Enum: {
        const it = kind.value;
        selector = Selector.Enum;
        id = it.getName();
        flags = it.flags();
        break;
      }
      case StmtKindTag.Interface: {
        const it = kind.value;
        selector = Selector.Interface;
        id = it.getName();
        flags = it.flags();
        break;
      }
      case StmtKindTag.TypeAlias: {
        const it = kind.value;
        selector = Selector.TypeAlias;
        id = it.getName();
        flags = it.flags();
        break;
      }
      case StmtKindTag.Import: {
        const import_ = kind.value;
        this.checkImport(import_, cx);
        return;
      }
      default:
        return;
    }
    const selector2 = selector;
    const hasExportKeyword = (flags & FLAGS_EXPORT) !== 0;
    const modifiers = this.scopeModifiers(cx, selector2, id.name, hasExportKeyword, EXPORTED | UNUSED, (): Scope | null => {
      const scope = nodeScope({ kind: NodeKind.Stmt, value: statement });
      // "enums create their own nested scope"
      if (selector2 === Selector.Enum) return scope.parent();
      return scope;
    });
    this.validate(cx, selector2, Identifier.new(id), modifiers);
  }

  checkEnumMember(
    this: Pinned<NamingConvention>,
    member: EnumMember,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    const key = member.key();
    if (key === null) return;
    const id = Identifier.fromKey(key, cx.base.file, { kind: TypedNodeKind.None });
    const modifiers = requiresQuoting(id.name) ? REQUIRES_QUOTES : 0;
    this.validate(cx, Selector.EnumMember, id, modifiers);
  }

  checkTypeParameter(
    this: Pinned<NamingConvention>,
    param: TypeParam,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    // `TSTypeParameterDeclaration > TSTypeParameter`: not the one of an `infer` or a mapped type.
    if (param.parent().kind === NodeKind.Type) return;
    const id = param.getName();
    const modifiers = this.scopeModifiers(cx, Selector.TypeParameter, id.name, false, UNUSED, () =>
      nodeScope({ kind: NodeKind.TypeParam, value: param }),
    );
    this.validate(cx, Selector.TypeParameter, Identifier.new(id), modifiers);
  }

  static new(options: Lasting<Json[]>): NamingConvention {
    const empty = optionsIsEmpty(options);
    let parsed: Pinned<Vec<[Pinned<Vec<i32>>, Pinned<NormalizedOption>]>>;
    if (empty) {
      parsed = defaultOptions();
    } else {
      const all = pinned(new Vec<[Pinned<Vec<i32>>, Pinned<NormalizedOption>]>());
      for (const option of options) {
        const normalizedOptions = normalizeOption(option);
        if (normalizedOptions === null) continue;
        all.push(normalizedOptions);
      }
      parsed = all;
    }
    const all = parsed.all();
    const allConfigs = pinned(new Vec<[i32, usize]>());
    for (let part = 0; part < all.length; part++) {
      for (const item of all[part][0].all()) allConfigs.push([item, part]);
    }
    const normalizedOptions = parsed.all();
    const options2 = pinned(new Records<NormalizedOption>());
    options2.reserve(normalizedOptions.length);
    for (const normalizedOption of normalizedOptions) options2.push(normalizedOption[1]);
    const vec = pinned(new Vec<Validator>());
    vec.reserve(19);
    for (let i = 0; i < 19; i++) {
      const all = allConfigs.all();
      const configs = pinned(new Vec<[i32, usize]>());
      for (const item of all) {
        if ((item[0] & (1 << i)) === 0) continue;
        configs.push(item);
      }
      // Selectors sort before meta selectors, and among those `method` and `property` come first.
      sortSliceByKey(
        configs.all(),
        ([selector, index]: [i32, usize]): [boolean, boolean, i32, u32] => {
          return [
            META_SELECTORS.some(x => x[1] === selector),
            selector !== METHOD && selector !== PROPERTY,
            selector,
            index < options2.length ? options2.room[index].modifierWeight : 0,
          ];
        },
        boolAndBoolAndReverseI32AndReverseU32CmpOrd2,
      );
      const configsAll = configs.all();
      let modifiers: u32 = 0;
      for (const [, at] of configsAll) modifiers = (modifiers | (at < options2.length ? options2.room[at].modifiers : 0)) >>> 0;
      const all2 = configs.all();
      const vec2 = pinned(new Vec<usize>());
      vec2.reserve(all2.length);
      for (const item of all2) vec2.push(item[1]);
      vec.push(new Validator(vec2, modifiers));
    }
    const validators = vec.all();
    return new NamingConvention(options2.moved(), validators.slice());
  }

  narrow(this: Pinned<NamingConvention>, given: File): On {
    let on: Pinned<On> = On.new();
    if (this.has([Selector.Function, Selector.Parameter, Selector.ParameterProperty])) on = on.funcs();
    if (this.has([Selector.Variable])) on = on.varDecls();
    if (
      this.has([
        Selector.ClassProperty,
        Selector.ClassMethod,
        Selector.ClassicAccessor,
        Selector.AutoAccessor,
        Selector.TypeProperty,
        Selector.TypeMethod,
      ])
    )
      on = on.getMembers();
    if (this.has([Selector.ObjectLiteralProperty, Selector.ObjectLiteralMethod, Selector.ClassicAccessor])) on = on.props();
    if (this.has([Selector.Class])) on = on.classes();
    const all: Lasting<[Selector, StmtTag][]> = [
      [Selector.Enum, StmtTag.Enum],
      [Selector.Interface, StmtTag.Interface],
      [Selector.TypeAlias, StmtTag.TypeAlias],
      [Selector.Import, StmtTag.Import],
    ];
    for (const [selector, tag] of all) if (this.has([selector])) on = on.withStmts([tag]);
    if (this.has([Selector.EnumMember])) on = on.enumMembers();
    if (this.has([Selector.TypeParameter])) on = on.typeParams();
    return on.copy();
  }

  start(this: Pinned<NamingConvention>, given: File): Pinned<VariableAnalysis> | null | undefined {
    return null;
  }

  onFunc(this: Pinned<NamingConvention>, func: Func, cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>): void {
    this.checkFunction(func, cx);
  }

  onVarDecl(
    this: Pinned<NamingConvention>,
    declarator: VarDecl,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    this.checkVariableDeclarator(declarator, cx);
  }

  onMember(
    this: Pinned<NamingConvention>,
    member: Member,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    this.checkMember(member, cx);
  }

  onProp(this: Pinned<NamingConvention>, property: Prop, cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>): void {
    this.checkProperty(property, cx);
  }

  onClass(this: Pinned<NamingConvention>, class_: Class, cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>): void {
    this.checkClass(class_, cx);
  }

  onStmt(this: Pinned<NamingConvention>, statement: Stmt, cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>): void {
    this.checkStatement(statement, cx);
  }

  onEnumMember(
    this: Pinned<NamingConvention>,
    member: EnumMember,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    this.checkEnumMember(member, cx);
  }

  onTypeParam(
    this: Pinned<NamingConvention>,
    param: TypeParam,
    cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  ): void {
    this.checkTypeParameter(param, cx);
  }
}

const DOES_NOT_MATCH_FORMAT: Message = Message.new(
  "doesNotMatchFormat",
  "{{type}} name `{{name}}` must match one of the following formats: {{formats}}",
);

const DOES_NOT_MATCH_FORMAT_TRIMMED: Message = Message.new(
  "doesNotMatchFormatTrimmed",
  "{{type}} name `{{name}}` trimmed as `{{processedName}}` must match one of the following formats: {{formats}}",
);

const MISSING_AFFIX: Message = Message.new(
  "missingAffix",
  "{{type}} name `{{name}}` must have one of the following {{position}}es: {{affixes}}",
);

const MISSING_UNDERSCORE: Message = Message.new(
  "missingUnderscore",
  "{{type}} name `{{name}}` must have {{count}} {{position}} underscore(s).",
);

const SATISFY_CUSTOM: Message = Message.new("satisfyCustom", "{{type}} name `{{name}}` must {{regexMatch}} the RegExp: {{regex}}");

const UNEXPECTED_UNDERSCORE: Message = Message.new(
  "unexpectedUnderscore",
  "{{type}} name `{{name}}` must not have a {{position}} underscore.",
);

/** Upstream's `Selectors`. The upstream value is `1 << selector`. */
const enum Selector {
  Variable,
  Function,
  Parameter,
  ParameterProperty,
  ClassicAccessor,
  EnumMember,
  ClassMethod,
  ObjectLiteralMethod,
  TypeMethod,
  ClassProperty,
  ObjectLiteralProperty,
  TypeProperty,
  AutoAccessor,
  Class,
  Interface,
  TypeAlias,
  Enum,
  TypeParameter,
  Import,
}

function selectorBit(self: Selector): i32 {
  return 1 << self;
}

function selectorMessageString(self: Selector): string {
  return NAMING_CONVENTION_SELECTORS_AT_HAND[self][1];
}

const METHOD: i32 = 448;
const PROPERTY: i32 = 3584;
const ACCESSOR: i32 = 0x1010;

/** Upstream's `MetaSelectors`. */
const META_SELECTORS: Lasting<[string, i32][]> = [
  ["default", -1],
  ["variableLike", selectorBit(Selector.Variable) | selectorBit(Selector.Function) | selectorBit(Selector.Parameter)],
  ["memberLike", PROPERTY | METHOD | ACCESSOR | selectorBit(Selector.ParameterProperty) | selectorBit(Selector.EnumMember)],
  [
    "typeLike",
    selectorBit(Selector.Class) |
      selectorBit(Selector.Interface) |
      selectorBit(Selector.TypeAlias) |
      selectorBit(Selector.Enum) |
      selectorBit(Selector.TypeParameter),
  ],
  ["method", METHOD],
  ["property", PROPERTY],
  ["accessor", ACCESSOR],
];

const SELECTORS_ALLOWED_TO_HAVE_TYPES: i32 = 3613;

function parseSelector(name: Bytes): i32 | null {
  const index = positionFrom(0, 19, i => isText(name, NAMING_CONVENTION_SELECTORS_AT_HAND[i][0]));
  if (index !== null) return 1 << index;
  let found: [string, i32] | null = null;
  for (const item of META_SELECTORS) {
    if (isText(name, item[0])) {
      found = item;
      break;
    }
  }
  return found !== null ? found[1] : null;
}

/** Upstream's `Modifiers`. The one at index `i` has the value `1 << i`. */
const MODIFIERS: Lasting<string[]> = [
  "const",
  "readonly",
  "static",
  "public",
  "protected",
  "private",
  "#private",
  "abstract",
  "destructured",
  "global",
  "exported",
  "unused",
  "requiresQuotes",
  "override",
  "async",
  "default",
  "namespace",
];

const CONST: u32 = 1 << 0;
const READONLY: u32 = 1 << 1;
const STATIC: u32 = 1 << 2;
const PUBLIC: u32 = 1 << 3;
const PROTECTED: u32 = 1 << 4;
const PRIVATE: u32 = 1 << 5;
const HASH_PRIVATE: u32 = 1 << 6;
const ABSTRACT: u32 = 1 << 7;
const DESTRUCTURED: u32 = 1 << 8;
const GLOBAL: u32 = 1 << 9;
const EXPORTED: u32 = 1 << 10;
const UNUSED: u32 = 1 << 11;
const REQUIRES_QUOTES: u32 = 1 << 12;
const OVERRIDE: u32 = 1 << 13;
const ASYNC: u32 = 1 << 14;
const DEFAULT: u32 = 1 << 15;
const NAMESPACE: u32 = 1 << 16;
const BOOLEAN: u32 = 1 << 17;
const STRING: u32 = 1 << 18;
const NUMBER: u32 = 1 << 19;
const FUNCTION: u32 = 1 << 20;
const ARRAY: u32 = 1 << 21;

/** ORs together the values of the `names` that are in `all`, where the first entry of `all` has the value `first`. */
function parseFlags(names: Lasting<string[]>, all: Lasting<string[]>, first: u32): u32 {
  let sum: u32 = 0;
  for (const name of names) {
    const index = positionFrom(0, all.length, i => all[i] === name);
    sum = index !== null ? (sum | (first << index)) >>> 0 : sum;
  }
  return sum;
}

const enum UnderscoreOption {
  Forbid,
  Allow,
  Require,
  RequireDouble,
  AllowDouble,
  AllowSingleOrDouble,
}

function underscoreOptionParse(name: string): UnderscoreOption | null {
  if (name === "forbid") return UnderscoreOption.Forbid;
  if (name === "allow") return UnderscoreOption.Allow;
  if (name === "require") return UnderscoreOption.Require;
  if (name === "requireDouble") return UnderscoreOption.RequireDouble;
  if (name === "allowDouble") return UnderscoreOption.AllowDouble;
  if (name === "allowSingleOrDouble") return UnderscoreOption.AllowSingleOrDouble;
  return null;
}

const enum PredefinedFormat {
  CamelCase,
  StrictCamelCase,
  PascalCase,
  StrictPascalCase,
  SnakeCase,
  UpperCase,
}

/** `is_in_case(name[0])`. Half of a surrogate pair has no case. */
function isFirstInCase(name: Bytes, isInCase: (a: Bytes) => boolean): boolean {
  let points = wtf8Codepoints(name);
  const ref = new Ref<Wtf8Codepoints>(points);
  const result = wtf8CodepointsNext(ref);
  points = ref.value;
  if (result !== null) {
    const c = result[1];
    if (c <= 0xffff) {
      const ref = new Ref<Wtf8Codepoints>(points);
      const result = wtf8CodepointsNext(ref);
      points = ref.value;
      const end = result !== null ? result[0] : name.length;
      return isInCase(end <= name.length ? cut(name, 0, end) : NOTHING);
    }
  }
  return true;
}

function hasStrictCamelHumps(name: Bytes, isUpper: boolean): boolean {
  if (startsWithText(name, "_")) return false;
  let iterator = wtf8Codepoints(name);
  const all = pinned(new Vec<[usize, u32]>());
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    all.push(result);
  }
  let points = all.all();
  let isFirst: boolean = true;
  for (;;) {
    const left = points;
    if (left.length > 0) points = subarray(left, 1);
    if (left.length === 0) break;
    const at = left[0][0];
    const c = left[0][1];
    const end = points.length > 0 ? points[0][0] : name.length;
    const x = c > 0xffff;
    let isUppercaseChar: boolean;
    if (x) {
      // From the second character on, upstream works on UTF-16 code units.
      isUppercaseChar = false;
    } else {
      if (!x && isFirst) {
        isFirst = false;
        continue;
      }
      const unit = at <= end && end <= name.length ? cut(name, at, end) : NOTHING;
      if (isText(unit, "_")) return false;
      isUppercaseChar = isUpperCase(unit) && !isLowerCase(unit);
    }
    isFirst = false;
    if (isUpper !== isUppercaseChar) isUpper = !isUpper;
    else if (isUpper) return false;
  }
  return true;
}

/** No leading, trailing or adjacent underscores. */
function validateUnderscores(name: Bytes): boolean {
  "use inline";
  return !startsWithText(name, "_") && !endsWithText(name, "_") && !contains(name, letters("__"));
}

function predefinedFormatParse(name: string): PredefinedFormat | null {
  if (name === "camelCase") return PredefinedFormat.CamelCase;
  if (name === "strictCamelCase") return PredefinedFormat.StrictCamelCase;
  if (name === "PascalCase") return PredefinedFormat.PascalCase;
  if (name === "StrictPascalCase") return PredefinedFormat.StrictPascalCase;
  if (name === "snake_case") return PredefinedFormat.SnakeCase;
  if (name === "UPPER_CASE") return PredefinedFormat.UpperCase;
  return null;
}

function predefinedFormatName(self: PredefinedFormat): string {
  "use inline";
  switch (self) {
    case PredefinedFormat.CamelCase:
      return "camelCase";
    case PredefinedFormat.StrictCamelCase:
      return "strictCamelCase";
    case PredefinedFormat.PascalCase:
      return "PascalCase";
    case PredefinedFormat.StrictPascalCase:
      return "StrictPascalCase";
    case PredefinedFormat.SnakeCase:
      return "snake_case";
    default:
      return "UPPER_CASE";
  }
}

/** Upstream's `PredefinedFormatToCheckFunction`. */
function predefinedFormatCheck(self: PredefinedFormat, name: Bytes): boolean {
  let holds = name.length === 0;
  if (!holds) {
    switch (self) {
      case PredefinedFormat.CamelCase:
        holds = isFirstInCase(name, isLowerCase) && !containsChar(name, ch("_"));
        break;
      case PredefinedFormat.StrictCamelCase:
        holds = isFirstInCase(name, isLowerCase) && hasStrictCamelHumps(name, false);
        break;
      case PredefinedFormat.PascalCase:
        holds = isFirstInCase(name, isUpperCase) && !containsChar(name, ch("_"));
        break;
      case PredefinedFormat.StrictPascalCase:
        holds = isFirstInCase(name, isUpperCase) && hasStrictCamelHumps(name, true);
        break;
      case PredefinedFormat.SnakeCase:
        holds = isLowerCase(name) && validateUnderscores(name);
        break;
      default:
        holds = isUpperCase(name) && validateUnderscores(name);
        break;
    }
  }
  return holds;
}

class NormalizedMatchRegex implements Value {
  constructor(
    readonly isMatch: boolean,
    readonly regex: Pinned<Regex>,
  ) {}

  /** `null` if the pattern is invalid. */
  static parse(value: Json): NormalizedMatchRegex | null {
    let pattern: Bytes;
    let isMatch: boolean;
    if (value.kind === JsonKind.String) {
      pattern = value.value.bytes();
      isMatch = true;
    } else {
      const object = objectOf(value);
      const objectStr = lintOptionsObjectStr(object, "regex");
      if (objectStr === null) return null;
      const objectBool = lintOptionsObjectBool(object, "match");
      if (objectBool === null) return null;
      pattern = bytesNear(objectStr);
      isMatch = objectBool;
    }
    let regex: Pinned<Regex> | null;
    try {
      regex = Regex.fromBytes(pattern, letters("u"));
    } catch (e) {
      if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
      regex = null;
    }
    if (regex === null) return null;
    return new NormalizedMatchRegex(isMatch, regex);
  }
}

/** Upstream's `NormalizedSelector` without the `selector`. */
class NormalizedOption implements Value {
  constructor(
    public custom: NormalizedMatchRegex | null,
    public filter: NormalizedMatchRegex | null,
    readonly format: Inline<Pinned<Vec<PredefinedFormat>>>,
    public leadingUnderscore: UnderscoreOption | null,
    public trailingUnderscore: UnderscoreOption | null,
    public modifiers: u32,
    public modifierWeight: u32,
    readonly prefix: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly suffix: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public types: u32 | null,
  ) {}

  moved(): NormalizedOption {
    return new NormalizedOption(
      this.custom,
      this.filter,
      this.format.moved(),
      this.leadingUnderscore,
      this.trailingUnderscore,
      this.modifiers,
      this.modifierWeight,
      this.prefix.moved(),
      this.suffix.moved(),
      this.types,
    );
  }

  become(this: Pinned<NormalizedOption>, other: NormalizedOption): void {
    this.custom = other.custom;
    this.filter = other.filter;
    this.format.become(other.format);
    this.leadingUnderscore = other.leadingUnderscore;
    this.trailingUnderscore = other.trailingUnderscore;
    this.modifiers = other.modifiers;
    this.modifierWeight = other.modifierWeight;
    this.prefix.become(other.prefix);
    this.suffix.become(other.suffix);
    this.types = other.types;
  }
}

/** Upstream's `normalizeOption`: the selectors, and the settings that apply to all of them. */
function normalizeOption(option: Json): [Pinned<Vec<i32>>, Pinned<NormalizedOption>] | null {
  const object = objectOf(option);
  const name = objectGet(object, "selector");
  if (name === null) return null;
  let selectors: Pinned<Vec<i32>>;
  if (name.kind === JsonKind.Array) {
    const names = name.value;
    const all = names.all();
    const vec = pinned(new Vec<i32>());
    for (const item of all) {
      const f = (name: Json): i32 | null => {
        const nameStr = jsonAsStr(name);
        if (nameStr === null) return null;
        return parseSelector(nameStr);
      };
      const f2 = f(item);
      if (f2 === null) continue;
      vec.push(f2);
    }
    selectors = vec;
  } else {
    const nameStr = jsonAsStr(name);
    if (nameStr === null) return null;
    const selector = parseSelector(nameStr);
    if (selector === null) return null;
    selectors = vecOf([selector]);
  }
  const key = "filter";
  const value = objectGet(object, key);
  const normalizedMatchRegex =
    value === null || (value !== null && value.kind === JsonKind.Null) ? null : (NormalizedMatchRegex.parse(value) ?? undefined);
  if (normalizedMatchRegex === undefined) return null;
  const modifiers = parseFlags(objectStrings(object, "modifiers").all(), MODIFIERS, CONST);
  const json = objectGet(object, "types");
  const jsons = json !== null ? jsonAsArray(json) : null;
  const types = jsons !== null ? parseFlags(objectStrings(object, "types").all(), NORMALIZE_OPTION_TABLE, BOOLEAN) : null;
  // A selector with a filter has the highest priority.
  const filterWeight = normalizedMatchRegex !== null ? 0x40000000 : 0;
  const key2 = "custom";
  const value2 = objectGet(object, key2);
  const custom =
    value2 === null || (value2 !== null && value2.kind === JsonKind.Null) ? null : (NormalizedMatchRegex.parse(value2) ?? undefined);
  if (custom === undefined) return null;
  const all = objectStrings(object, "format").all();
  const vec = pinned(new Vec<PredefinedFormat>());
  for (const item of all) {
    const predefinedFormat = predefinedFormatParse(item);
    if (predefinedFormat === null) continue;
    vec.push(predefinedFormat);
  }
  const objectStr = lintOptionsObjectStr(object, "leadingUnderscore");
  const leadingUnderscore = objectStr !== null ? underscoreOptionParse(objectStr) : null;
  const str2 = lintOptionsObjectStr(object, "trailingUnderscore");
  const trailingUnderscore = str2 !== null ? underscoreOptionParse(str2) : null;
  const modifierWeight = (modifiers | (types ?? 0) | filterWeight) >>> 0;
  const key3 = "prefix";
  const list = mappedList<string, Pinned<Buf>>(objectStrings(object, key3).all(), item => Buf.ofText(item));
  const key4 = "suffix";
  const mappedList2 = mappedList<string, Pinned<Buf>>(objectStrings(object, key4).all(), item => Buf.ofText(item));
  const normalized = pinned(
    new NormalizedOption(
      custom,
      normalizedMatchRegex,
      /* format */ vec.moved(),
      leadingUnderscore,
      trailingUnderscore,
      modifiers,
      modifierWeight,
      /* prefix */ list.moved(),
      /* suffix */ mappedList2.moved(),
      types,
    ),
  );
  return [selectors, normalized];
}

/** Upstream's `defaultCamelCaseAllTheThingsConfig`. */
function defaultOptions(): Vec<[Pinned<Vec<i32>>, Pinned<NormalizedOption>]> {
  const all: Lasting<PredefinedFormat[]> = [PredefinedFormat.CamelCase];
  const underscore: UnderscoreOption | null = UnderscoreOption.Allow as UnderscoreOption | null;
  const normalized = pinned(
    new NormalizedOption(
      /* custom */ null,
      /* filter */ null,
      vecCopied(all),
      underscore,
      underscore,
      /* modifiers */ 0,
      /* modifierWeight */ 0,
      /* prefix */ new Vec<Pinned<Buf>>(),
      /* suffix */ new Vec<Pinned<Buf>>(),
      /* types */ null,
    ),
  );
  const selector = parseSelector(letters("default"));
  const all2: Lasting<i32[]> = selector !== null ? [selector] : [];
  const x = pinned(vecOf(all2));
  const predefinedFormats: Lasting<PredefinedFormat[]> = [PredefinedFormat.CamelCase, PredefinedFormat.PascalCase];
  const underscore2: UnderscoreOption | null = null as UnderscoreOption | null;
  const normalized2 = pinned(
    new NormalizedOption(
      /* custom */ null,
      /* filter */ null,
      vecCopied(predefinedFormats),
      underscore2,
      underscore2,
      /* modifiers */ 0,
      /* modifierWeight */ 0,
      /* prefix */ new Vec<Pinned<Buf>>(),
      /* suffix */ new Vec<Pinned<Buf>>(),
      /* types */ null,
    ),
  );
  const selector2 = parseSelector(letters("import"));
  const all3: Lasting<i32[]> = selector2 !== null ? [selector2] : [];
  const x2 = pinned(vecOf(all3));
  const predefinedFormats2: Lasting<PredefinedFormat[]> = [PredefinedFormat.CamelCase, PredefinedFormat.UpperCase];
  const underscore3: UnderscoreOption | null = UnderscoreOption.Allow as UnderscoreOption | null;
  const normalized3 = pinned(
    new NormalizedOption(
      /* custom */ null,
      /* filter */ null,
      vecCopied(predefinedFormats2),
      underscore3,
      underscore3,
      /* modifiers */ 0,
      /* modifierWeight */ 0,
      /* prefix */ new Vec<Pinned<Buf>>(),
      /* suffix */ new Vec<Pinned<Buf>>(),
      /* types */ null,
    ),
  );
  const selector3 = parseSelector(letters("variable"));
  const all4: Lasting<i32[]> = selector3 !== null ? [selector3] : [];
  const x3 = pinned(vecOf(all4));
  const predefinedFormats3: Lasting<PredefinedFormat[]> = [PredefinedFormat.PascalCase];
  const underscore4: UnderscoreOption | null = null as UnderscoreOption | null;
  const normalized4 = pinned(
    new NormalizedOption(
      /* custom */ null,
      /* filter */ null,
      vecCopied(predefinedFormats3),
      underscore4,
      underscore4,
      /* modifiers */ 0,
      /* modifierWeight */ 0,
      /* prefix */ new Vec<Pinned<Buf>>(),
      /* suffix */ new Vec<Pinned<Buf>>(),
      /* types */ null,
    ),
  );
  const selector4 = parseSelector(letters("typeLike"));
  const all5: Lasting<i32[]> = selector4 !== null ? [selector4] : [];
  return vecOf<[Pinned<Vec<i32>>, Pinned<NormalizedOption>]>([
    [x, normalized],
    [x2, normalized2],
    [x3, normalized3],
    [vecOf(all5), normalized4],
  ]);
}

/** The data upstream's `createValidator` computes for a `Selector`. */
class Validator implements Value {
  constructor(
    /** Indices into `NamingConvention.options`, highest priority first. */
    readonly configs: Pinned<Vec<usize>>,
    /** The modifiers that any of them requires. */
    readonly modifiers: u32,
  ) {}
}

/** The node passed to `getTypeAtLocation` for a name. */
const enum TypedNodeKind {
  Pat,
  Member,
  Prop,
  /** For a selector that isn't allowed to have types. */
  None,
}
type TypedNode =
  | { readonly kind: TypedNodeKind.Pat; readonly value: Pat }
  | { readonly kind: TypedNodeKind.Member; readonly value: Member }
  | { readonly kind: TypedNodeKind.Prop; readonly value: Prop }
  | { readonly kind: TypedNodeKind.None };

/** The `Identifier`, `PrivateIdentifier` or `Literal` that a validator is called with. */
class Identifier implements Value {
  constructor(
    /** `node.name`, or `${node.value}` */
    readonly name: Bytes,
    readonly span: Span,
    readonly node: TypedNode,
  ) {}

  static new(ident: Ident): Identifier {
    return new Identifier(ident.bytes(), ident.span(), { kind: TypedNodeKind.None });
  }

  static fromKey(key: Key, file: File, node: TypedNode): Identifier {
    const span = key.innerSpan(file);
    const kind = key.kind;
    let name: Bytes;
    switch (kind.kind) {
      case KeyKindTag.Ident:
        name = kind.value.bytes();
        break;
      case KeyKindTag.String:
        name = kind.value.bytes();
        break;
      case KeyKindTag.Number:
        name = kind.value.bytes();
        break;
      case KeyKindTag.ComputedNumber:
        name = kind.value.bytes();
        break;
      case KeyKindTag.Private: {
        const name2 = kind.value;
        const all = name2.bytes();
        name = 1 <= all.length ? cut(all, 1) : NOTHING;
        break;
      }
      case KeyKindTag.ComputedString:
        if (startsWithText(slice(file, span), "`")) {
          // A `TemplateLiteral` has no `value`, like any other expression.
          name = letters("undefined");
          break;
        }
        name = kind.value.bytes();
        break;
      case KeyKindTag.Computed: {
        const kind2: ExprKind = kind.value.kind();
        switch (kind2.kind) {
          case ExprKindTag.Ident:
            name = kind2.value.bytes();
            break;
          case ExprKindTag.True:
            name = letters("true");
            break;
          case ExprKindTag.False:
            name = letters("false");
            break;
          case ExprKindTag.Null:
            name = letters("null");
            break;
          default:
            name = letters("undefined");
        }
        break;
      }
    }
    return new Identifier(name, span, node);
  }
}

/** Upstream's `isAllTypesMatch`. */
function isAllTypesMatch(ty: Type, cb: (a: Type) => boolean): boolean {
  if (ty.isUnion()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!cb(next)) {
        found = false;
        break;
      }
    }
    return found;
  }
  return cb(ty);
}

/** Upstream's `isCorrectType`. */
function isCorrectType(types: u32 | null, selector: Selector, node: TypedNode): boolean {
  if (types === null) return true;
  if ((SELECTORS_ALLOWED_TO_HAVE_TYPES & selectorBit(selector)) === 0) return true;
  let ty: Type;
  switch (node.kind) {
    case TypedNodeKind.Pat:
      ty = node.value.ty();
      break;
    case TypedNodeKind.Member: {
      const member = node.value;
      ty = nameOfTy(member);
      break;
    }
    case TypedNodeKind.Prop: {
      const prop = node.value;
      ty = lintTypesLocateNameOfTy(prop);
      break;
    }
    case TypedNodeKind.None:
      return false;
  }
  const ty2 = ty.getNonNullableType();
  if ((types & ARRAY) !== 0 && isAllTypesMatch(ty2, it => it.isArrayType() || it.isTupleType())) return true;
  if ((types & FUNCTION) !== 0 && isAllTypesMatch(ty2, it => !it.getCallSignatures().isEmpty())) return true;
  if ((types & (BOOLEAN | NUMBER | STRING)) === 0) return false;
  const buffer = pinned(ty2.getBaseTypeOfLiteralType().getWidenedType().toText());
  const allowed = isText(buffer.bytes(), "boolean")
    ? BOOLEAN
    : isText(buffer.bytes(), "number")
      ? NUMBER
      : isText(buffer.bytes(), "string")
        ? STRING
        : 0;
  return (types & allowed) !== 0;
}

/** Upstream's `validateUnderscore`: returns the name without the underscore, or the message and its `count`. */
function validateUnderscore(option: UnderscoreOption | null, isLeading: boolean, name: Bytes): Bytes {
  if (option === null) return name;
  switch (option) {
    case UnderscoreOption.Allow: {
      const bytes = isLeading ? stripPrefix(name, "_") : stripSuffix(name, "_");
      return bytes ?? name;
    }
    case UnderscoreOption.AllowDouble: {
      const bytes = isLeading ? stripPrefix(name, "__") : stripSuffix(name, "__");
      return bytes ?? name;
    }
    case UnderscoreOption.AllowSingleOrDouble: {
      const bytes = isLeading ? stripPrefix(name, "__") : stripSuffix(name, "__");
      const bytes2: Bytes | null = bytes ?? (isLeading ? stripPrefix(name, "_") : stripSuffix(name, "_"));
      return bytes2 ?? name;
    }
    case UnderscoreOption.Forbid: {
      const bytes = isLeading ? stripPrefix(name, "_") : stripSuffix(name, "_");
      if (bytes !== null) throw new ThrownRuleMessageAndStr([UNEXPECTED_UNDERSCORE, "one"]);
      return name;
    }
    case UnderscoreOption.Require: {
      const bytes = isLeading ? stripPrefix(name, "_") : stripSuffix(name, "_");
      if (bytes === null) throw new ThrownRuleMessageAndStr([MISSING_UNDERSCORE, "one"]);
      return bytes;
    }
    default: {
      const bytes = isLeading ? stripPrefix(name, "__") : stripSuffix(name, "__");
      if (bytes === null) throw new ThrownRuleMessageAndStr([MISSING_UNDERSCORE, "two"]);
      return bytes;
    }
  }
}

/** Upstream's `validateAffix`: returns the name without the affix, or `None` if it has none of them. */
function validateAffix(affixes: Lasting<Pinned<Buf>[]>, isPrefix: boolean, name: Bytes): Bytes | null {
  if (affixes.length === 0) return name;
  let found: Bytes | null = null;
  for (const affixe of affixes) {
    const bytes = isPrefix ? stripPrefixBytes(name, affixe.bytes()) : stripSuffixBytes(name, affixe.bytes());
    if (bytes !== null) {
      found = bytes;
      break;
    }
  }
  return found;
}

/** Upstream's `getMemberModifiers`. */
function getMemberModifiers(flags: Flags, isPrivateIdentifier: boolean): u32 {
  let modifiers: u32 = isPrivateIdentifier
    ? HASH_PRIVATE
    : (flags & FLAGS_PRIVATE) !== 0
      ? PRIVATE
      : (flags & FLAGS_PROTECTED) !== 0
        ? PROTECTED
        : PUBLIC;
  const all: Lasting<[u32, u32][]> = [
    [FLAGS_STATIC, STATIC],
    [FLAGS_READONLY, READONLY],
    [FLAGS_OVERRIDE, OVERRIDE],
    [FLAGS_ABSTRACT, ABSTRACT],
  ];
  for (const [flag, modifier] of all) {
    if ((flags & flag) >>> 0 === flag) modifiers = (modifiers | modifier) >>> 0;
  }
  return modifiers;
}

/** Upstream's `isDestructured`: `{ x }` and `{ x = 2 }`, not `{ x: y }`. */
function isDestructured(id: Pat): boolean {
  "use inline";
  const parent = id.parent();
  if (parent.kind === NodeKind.PatProp) {
    const property = parent.value;
    if (property.isShorthand()) return true;
  }
  return false;
}

/** True if `owner` is a function or class expression after `export default`. */
function isDefaultExport(owner: Node): boolean {
  if (owner.kind === NodeKind.Expr) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.ExportDefault) return true;
  }
  return false;
}

/** The second half of upstream's `isExported`: `export { name }` or `export default name`. */
function hasExportReference(name: Name, scope: Scope | null): boolean {
  const variable = scope !== null ? scope.getName(name) : null;
  if (variable === null) return false;
  const all = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  return all.some(x => {
    const reference = new Reference(variable.file, list[x]);
    const node = reference.node();
    return node.kind === NodeKind.ExportSpec || isDefaultExport(node);
  });
}

/** Upstream's `isUnused`. */
function isUnused(cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>, name: Name, scope: Scope | null): boolean {
  const variable = scope !== null ? scope.resolveName(name) : null;
  if (variable === null) return false;
  cx.state ??= collectVariables(cx.base.file, UsedMarks.default());
  return cx.state.isUnused(variable);
}

/**
 * ESTree's `FunctionDeclaration`, `TSDeclareFunction`, `TSEmptyBodyFunctionExpression`,
 * `FunctionExpression` and `ArrowFunctionExpression`.
 */
function isFunctionNode(func: Func): boolean {
  switch (func.kind()) {
    case FnKind.Decl:
    case FnKind.Expr:
    case FnKind.Arrow:
      return true;
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter:
    case FnKind.Constructor: {
      const owner = func.owner();
      return !(owner.kind === NodeKind.Member && owner.value.isSignature());
    }
    default:
      return false;
  }
}

/** Returns the modifiers among `global`, `exported` and `unused` that are in `wanted` and that `name` has in `scope`. */
function modifiersInScope(
  cx: Pinned<Cx<Pinned<NamingConvention>, Pinned<VariableAnalysis> | null>>,
  name: Name,
  wanted: u32,
  scope: Scope | null,
): u32 {
  let modifiers: u32 = 0;
  if ((wanted & GLOBAL) !== 0 && scope !== null && (scope.kind() === ScopeKind.Global || scope.isTopLevelOfModule()))
    modifiers = (modifiers | GLOBAL) >>> 0;
  if ((wanted & EXPORTED) !== 0 && hasExportReference(name, scope)) modifiers = (modifiers | EXPORTED) >>> 0;
  if ((wanted & UNUSED) !== 0 && isUnused(cx, name, scope)) modifiers = (modifiers | UNUSED) >>> 0;
  return modifiers;
}

class ThrownRuleMessageAndStr {
  constructor(readonly error: [Message, string]) {}
}
