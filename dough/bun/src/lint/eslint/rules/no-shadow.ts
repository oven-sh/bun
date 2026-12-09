"use on demand";
"use among threads";
import { type Bytes, bytesNear, endsWithText, isSame } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { nextPowerOfTwo } from "../../../../rust/integers.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, filled, mappedList, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndU32CmpOrd2 } from "../../../common/answers.ts";
import { type Class, type Import, ImportSpec, KeyKindTag, type Module, ModuleNameKind } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeEnclosingFunction, nodeSpan } from "../../ast/node.ts";
import { StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { global as globalsGlobal } from "../../linter/globals/index.ts";
import { objectBoolOr, objectStr as lintOptionsObjectStr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_TS_ENUM_NAME,
  DECLARATION_KINDS_TS_MODULE_NAME,
  type Declaration,
  DeclarationTag,
  Reference,
  Scope,
  ScopeKind,
  SemanticSymbol,
  declarationNameSpan,
  declarationNode,
  declarationParent,
  newDeclaration,
  referenceList,
  scopeTree,
  symbolKeyLimit,
  variables,
} from "../../semantic/index.ts";
import { position as sourcePosition } from "../../source.ts";
import { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { isNamespaceOfTypes } from "../../utils/oxlint.ts";
import { referenceContainsTypeQuery } from "../../utils/ts-scope/reference-contains-type-query.ts";
import { isDefinitionFile } from "../../utils/ts-utils/misc.ts";
import { isTypeImport } from "../../utils/ts-utils/nodes.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, FLAGS_AMBIENT, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow variable declarations from shadowing variables declared in the outer scope. */
export class NoShadow implements Value {
  constructor(readonly value: Checker) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-shadow", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoShadow {
    return new NoShadow(Checker.new(options, Dialect.Eslint));
  }

  start(given: File): true | null {
    return true;
  }

  finish(cx: Pinned<Cx<NoShadow>>): void {
    this.value.check(cx);
  }
}

const NO_SHADOW: Message = Message.new(
  "noShadow",
  "'{{name}}' is already declared in the upper scope on line {{shadowedLine}} column {{shadowedColumn}}.",
);

const NO_SHADOW_GLOBAL: Message = Message.new("noShadowGlobal", "'{{name}}' is already a global variable.");

/** Only typescript-eslint has this message. */
const NO_ENUM_SHADOW: Message = Message.new(
  "noEnumShadow",
  "Enum members are added to the enum scope, so references to '{{name}}' in enum member initializers resolve to this member instead of the declaration in the upper scope on line {{shadowedLine}} column {{shadowedColumn}}.",
);

/**
 * Selects ESLint's or typescript-eslint's `no-shadow`. They differ in the default of `hoist` and in how they detect
 * the exceptions for TypeScript syntax.
 */
export const enum Dialect {
  Eslint,
  TypeScriptEslint,
}

const enum Hoist {
  All,
  Functions,
  Never,
  Types,
  FunctionsAndTypes,
}

/** The rule, for ESLint and for typescript-eslint. */
export class Checker implements Value {
  constructor(
    readonly dialect: Dialect,
    readonly allow: Pinned<Vec<Bytes>>,
    readonly builtinGlobals: boolean,
    readonly hoist: Hoist,
    readonly ignoreOnInitialization: boolean,
    readonly ignoreTypeValueShadow: boolean,
    readonly ignoreFunctionTypeParameterNameValueShadow: boolean,
  ) {}

  static new(options: Lasting<Json[]>, dialect: Dialect): Checker {
    const object = optionsObject(options, 0);
    const allow = mappedList<string, Bytes>(objectStrings(object, "allow").all(), item => bytesNear(item));
    const builtinGlobals = objectBoolOr(object, "builtinGlobals", false);
    const objectStr = lintOptionsObjectStr(object, "hoist");
    return new Checker(
      dialect,
      allow,
      builtinGlobals,
      objectStr !== null && objectStr === "all"
        ? Hoist.All
        : objectStr !== null && objectStr === "functions"
          ? Hoist.Functions
          : objectStr !== null && objectStr === "never"
            ? Hoist.Never
            : objectStr !== null && objectStr === "types"
              ? Hoist.Types
              : objectStr !== null && objectStr === "functions-and-types"
                ? Hoist.FunctionsAndTypes
                : dialect === Dialect.Eslint
                  ? Hoist.Functions
                  : Hoist.FunctionsAndTypes,
      /* ignoreOnInitialization */ objectBoolOr(object, "ignoreOnInitialization", false),
      /* ignoreTypeValueShadow */ objectBoolOr(object, "ignoreTypeValueShadow", true),
      /* ignoreFunctionTypeParameterNameValueShadow */ objectBoolOr(object, "ignoreFunctionTypeParameterNameValueShadow", true),
    );
  }

  /** ESLint's `isDeclareInDTSFile`. */
  isDeclareInDtsFile(file: File, variable: Variable): boolean {
    const path = file.path;
    const isDefinitionFile2 =
      this.dialect === Dialect.Eslint
        ? endsWithText(path, ".d.ts") || endsWithText(path, ".d.cts") || endsWithText(path, ".d.mts")
        : isDefinitionFile(path);
    if (isDefinitionFile2 && file.language.isOxlint) {
      const self = variable.symbol;
      const file2 = self.file;
      const variable2 = self.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      const self2 = variable.symbol;
      const file3 = self2.file;
      const variable3 = self2.variable();
      const decls: Lasting<Decl[]> = variable3 !== null ? variables(file3).declarationsOf(variable3) : [];
      let semanticDeclaration: Declaration | null = null;
      for (const decl of decls) {
        semanticDeclaration = newDeclaration(file3, decl);
        break;
      }
      const first = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
      if (first !== null) {
        const iterator = pinned(nodeAncestors(first));
        let holds: boolean = false;
        for (let it = iterator.next(); it !== null; it = iterator.next()) {
          let holds2: boolean;
          if (it.kind === NodeKind.Stmt) {
            // oxlint's rule checks every ancestor of the first declaration.
            holds2 = (it.value.flags() & FLAGS_AMBIENT) !== 0;
          } else if (it.kind === NodeKind.Func) {
            const func = it.value;
            holds2 = func.kind() === FnKind.Decl && !func.hasBody();
          } else {
            holds2 = false;
          }
          if (holds2) {
            holds = true;
            break;
          }
        }
        if (holds) return true;
      }
    }
    if (!isDefinitionFile2) return false;
    const self = variable.symbol;
    const file2 = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let found: boolean = false;
    for (const item of all) {
      const definition = newDeclaration(file2, item);
      let declaration: Node | null;
      switch (definition.kind) {
        case DeclarationTag.Var:
          declaration = declarationParent(definition);
          break;
        case DeclarationTag.Class:
          declaration = definition.value.owner();
          break;
        case DeclarationTag.Enum:
          declaration = { kind: NodeKind.Stmt, value: definition.value.stmt() };
          break;
        case DeclarationTag.Module:
          declaration = { kind: NodeKind.Stmt, value: definition.value.outermost().stmt() };
          break;
        default:
          declaration = null;
      }
      if (declaration !== null && declaration.kind === NodeKind.Stmt && (declaration.value.flags() & FLAGS_AMBIENT) !== 0) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** ESLint's `isInTdz`: the variable comes before the one it shadows, and that one isn't hoisted. */
  isInTdz(variable: Variable, shadowed: Variable): boolean {
    if (variable.identifier.end >= shadowed.identifier.start) return false;
    // The `node` of a parameter's definition is the function.
    const definition = shadowed.definition;
    const function_ =
      definition.kind === DeclarationTag.Fn
        ? definition.value
        : definition.kind === DeclarationTag.Param
          ? nodeEnclosingFunction({ kind: NodeKind.Pat, value: definition.value })
          : null;
    const isFunction = function_ !== null && holdsFor(function_, func => func.kind() === FnKind.Decl && func.hasBody());
    const shadowedDefinition = shadowed.definition;
    const isType = shadowedDefinition.kind === DeclarationTag.Interface || shadowedDefinition.kind === DeclarationTag.TypeAlias;
    switch (this.hoist) {
      case Hoist.All:
        return false;
      case Hoist.Functions:
        return !isFunction;
      case Hoist.Types:
        return !isType;
      case Hoist.FunctionsAndTypes:
        return !isFunction && !isType;
      default:
        return true;
    }
  }

  /** ESLint's `isTypeValueShadow`. `shadowed` is `null` for a global variable. */
  isTypeValueShadow(variable: Variable, shadowed: Variable | null): boolean {
    if (!this.ignoreTypeValueShadow) return false;
    let isShadowedValue: boolean;
    if (shadowed !== null) {
      const dialect = this.dialect;
      let isTypeImport2: boolean;
      if (dialect === Dialect.Eslint) {
        // One `type` specifier makes every specifier of the declaration count as a type.
        const import_ = importOf(shadowed.definition);
        isTypeImport2 =
          import_ !== null && (import_.isTypeOnly() || import_.named().some(ImportSpec, importSpec => importSpec.isTypeOnly()));
      } else {
        isTypeImport2 = isTypeImport(shadowed.definition);
      }
      isShadowedValue = !isTypeImport2 && shadowed.isValue;
    } else {
      isShadowedValue = true;
    }
    return variable.isValue !== isShadowedValue;
  }

  /** ESLint's `isFunctionTypeParameterNameValueShadow`. */
  isFunctionTypeParameterNameValueShadow(variable: Variable, shadowed: Variable | null, isGlobalValue: boolean): boolean {
    if (!this.ignoreFunctionTypeParameterNameValueShadow) return false;
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    let definitions: Lasting<Declaration[]> = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    if (this.dialect === Dialect.Eslint) {
      let found: boolean = false;
      for (;;) {
        const left = definitions;
        if (left.length === 0) break;
        definitions = subarray(left, 1);
        if (isDefinedByFunctionWithoutBody(left[0])) {
          found = true;
          break;
        }
      }
      return found;
    }
    if (!(shadowed !== null ? shadowed.isValue : isGlobalValue)) return false;
    let found: boolean = true;
    for (;;) {
      const left = definitions;
      if (left.length === 0) break;
      definitions = subarray(left, 1);
      if (!isDefinedByFunctionWithoutBody(left[0])) {
        found = false;
        break;
      }
    }
    return found;
  }

  /** ESLint's `isGenericOfAStaticMethodShadow`. */
  isGenericOfAStaticMethodShadow(variable: Variable, shadowed: Variable | null): boolean {
    "use inline";
    if (this.dialect === Dialect.Eslint) return isTypeParameterOfStaticMember(variable.definition);
    return isGenericOfStaticMethod(variable.definition) && shadowed !== null && isGenericOfClass(shadowed.definition);
  }

  /**
   * ESLint's `isExternalDeclarationMerging`: `import type { A } from "m"` and
   * `declare module "m" { interface A {} }`.
   */
  isExternalDeclarationMerging(variable: Variable, shadowed: Variable): boolean {
    const import_ = importOf(shadowed.definition);
    if (import_ === null) return false;
    if (this.dialect === Dialect.Eslint) {
      const name = shadowed.symbol.getName();
      const holds = import_.isTypeOnly() || import_.named().some(ImportSpec, it => it.isTypeOnly() && it.local().name.eq2(name));
      return holds && enclosingModuleName(variable.definition)?.eq2(import_.spec()) === true;
    }
    if (!(
      isTypeImport(shadowed.definition) &&
      (variable.definition.kind === DeclarationTag.Interface || variable.definition.kind === DeclarationTag.TypeAlias)
    ))
      return false;
    const node = variable.scope.node();
    if (node.kind === NodeKind.Stmt) {
      const statement = node.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Module) {
        const module = kind.value;
        const name = module.getName();
        if (name.kind === ModuleNameKind.String && name.value.name.eq2(import_.spec())) return true;
      }
    }
    return false;
  }

  /**
   * `shadowed` is what `symbol`'s name resolves to outside its scope. `null` means a global variable (with
   * `builtinGlobals`), and `isGlobalValue` is false if that's only a type from a TypeScript library.
   */
  checkVariable<R>(
    cx: Pinned<Cx<R>>,
    symbol: SemanticSymbol,
    shadowed: SemanticSymbol | null,
    isGlobalValue: boolean,
    caches: Pinned<Caches>,
  ): void {
    const name = symbol.getName();
    if (name.is("this") || this.allow.all().some(x => isSame(x, name.bytes()))) return;
    const variable = Variable.new(symbol, caches);
    if (variable === null) return;
    let shadowed2: Variable | null;
    if (shadowed !== null) {
      const shadowed3 = Variable.new(shadowed, caches);
      if (shadowed3 !== null) {
        shadowed2 = shadowed3;
      } else {
        // `arguments` or a quoted enum member, which hides anything further out.
        return;
      }
    } else {
      shadowed2 = null;
    }
    const file = cx.base.file;
    let holds: boolean =
      isGlobalAugmentation(variable.scope, caches.globalAugmentations.all()) ||
      variable.isDuplicatedClassName ||
      this.isDeclareInDtsFile(file, variable) ||
      this.isTypeValueShadow(variable, shadowed2) ||
      this.isFunctionTypeParameterNameValueShadow(variable, shadowed2, isGlobalValue);
    if (!holds) {
      holds = file.language.isOxlint && this.ignoreFunctionTypeParameterNameValueShadow;
      if (holds) {
        if (caches.withoutBody === null) caches.withoutBody = functionsWithoutBody(file);
        holds = isDeclaredInFunctionWithoutBody(variable, caches.withoutBody.all());
      }
    }
    if (holds || this.isGenericOfAStaticMethodShadow(variable, shadowed2)) return;
    if (shadowed2 === null) {
      cx.report(variable.reportSpan, NO_SHADOW_GLOBAL).data("name", name).drop();
      return;
    }
    const shadowed3 = shadowed2;
    if (
      isFunctionNameInitializerException(variable, shadowed3) ||
      (this.ignoreOnInitialization && isInitPatternNode(variable, shadowed3)) ||
      this.isInTdz(variable, shadowed3) ||
      this.isExternalDeclarationMerging(variable, shadowed3) ||
      (file.language.isOxlint && oxlintIsImportUsedOnlyAsType(variable, shadowed3, caches.onlyTypes))
    )
      return;
    const isEnum =
      this.dialect === Dialect.TypeScriptEslint && (shadowed3.symbol.declarationKinds() & DECLARATION_KINDS_TS_ENUM_NAME) !== 0;
    const position = sourcePosition(file, shadowed3.identifier.start);
    const gone = pinned(
      cx
        .report(variable.reportSpan, isEnum ? NO_ENUM_SHADOW : NO_SHADOW)
        .data("name", name)
        .data<u32>("shadowedLine", position.line)
        .data<u32>("shadowedColumn", (position.column + 1) >>> 0)
        .labelsWith(labels => {
          // The name without its type.
          const start = shadowed3.identifier.start;
          labels.push(Span.new(start, (start + (name.bytes().length >>> 0)) >>> 0), "shadowed declaration is here");
        }),
    );
    gone.drop();
  }

  /** Reports every variable in the file that shadows another. Global scope declarations can't shadow anything. */
  check<R>(cx: Pinned<Cx<R>>): void {
    const file = cx.base.file;
    const globalAugmentations = pinned(new Vec<Scope>(64));
    if (file.hasStmts([StmtTag.Module])) {
      const end = scopeTree(file).scopes.length;
      for (let i = 0; i < end; i++) {
        const scope = Scope.new(file, i);
        if (!isScopeOfGlobalAugmentation(scope)) continue;
        globalAugmentations.push(scope);
      }
    }
    const caches = pinned(
      new Caches(
        globalAugmentations.moved(),
        /* withoutBody */ null,
        /* onlyTypes */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
        /* namespacesOfTypes */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      ),
    );
    // A table indexed by the low bits of a name's atom. Each slot has the outermost scope that encloses the current
    // scope and declares a name with those bits. Scopes come in source order, so a scope that doesn't enclose this
    // one doesn't enclose any later one either. A name without such a scope can't shadow anything the file
    // declares.
    const slots = nextPowerOfTwo(symbolKeyLimit(file) * 4);
    const declaredIn = pinned(vecOf(filled<Scope | null>(slots, null)));
    const end = scopeTree(file).scopes.length;
    for (let i = 0; i < end; i++) {
      const scope = Scope.new(file, i);
      const upper = scope.parent();
      const scopeFile = scope.file;
      const [from, end2]: [usize, usize] = variables(scopeFile).rangeOfScope(scope.id);
      for (let i2 = from; i2 < end2; i2++) {
        const symbol = SemanticSymbol.at(scopeFile, i2 >>> 0);
        const at = (symbol.getName().atom & (slots - 1)) >>> 0;
        if (at >= declaredIn.length) continue;
        const it = declaredIn.room[at];
        let mayShadow: boolean;
        if (it !== null && it.contains(scope)) {
          mayShadow = !it.eq2(scope);
        } else {
          declaredIn.room[at] = scope as Scope | null;
          mayShadow = false;
        }
        if (!(upper !== null && !symbol.isImplicitArguments())) continue;
        const name = symbol.getName();
        const shadowed = mayShadow ? upper.resolveName(name) : null;
        const global = shadowed === null && this.builtinGlobals ? globalsGlobal(file, name.bytes()) : null;
        if (shadowed !== null || global !== null) {
          const isGlobalValue = global === null || global.isValue;
          this.checkVariable(cx, symbol, shadowed, isGlobalValue, caches);
        }
      }
    }
  }
}

/** ESLint's `Variable`, if it has `identifiers`. */
class Variable implements Value {
  constructor(
    readonly symbol: SemanticSymbol,
    readonly scope: Scope,
    /** `defs[0]` */
    readonly definition: Declaration,
    /** The range of `identifiers[0]`. */
    readonly identifier: Span,
    /** The span to report. For oxlint it's only the name. */
    readonly reportSpan: Span,
    /** `isValueVariable` */
    readonly isValue: boolean,
    /** ESLint's `isDuplicatedClassNameVariable`: a class declaration's name, in the class's own scope. */
    readonly isDuplicatedClassName: boolean,
  ) {}

  static new(symbol: SemanticSymbol, caches: Pinned<Caches>): Variable | null {
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    let found: Declaration | null = null;
    for (const item of all) {
      const semanticDeclaration = newDeclaration(file, item);
      if (declarationNameSpan(semanticDeclaration) !== null) {
        found = semanticDeclaration;
        break;
      }
    }
    if (found === null) return null;
    let definition = found;
    // A quoted enum member name isn't an identifier. oxlint goes by the symbol, so it counts.
    const isOxlint = symbol.file.language.isOxlint;
    const symbolFile = symbol.file;
    const symbolVariable = symbol.variable();
    const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
    let declaration: Declaration | null = null;
    for (const decl of decls) {
      const it = newDeclaration(symbolFile, decl);
      const x =
        it.kind === DeclarationTag.EnumMember
          ? isOxlint || isSomeAnd(it.value.key(), key => key.kind.kind === KeyKindTag.Ident)
          : declarationNameSpan(it) !== null;
      if (x) {
        declaration = it;
        break;
      }
    }
    if (declaration === null) return null;
    let withIdentifier = declaration;
    const class_ = classNamedLikeTypeParameter(definition, symbol.getName());
    if (class_ !== null) {
      definition = { kind: DeclarationTag.Class, value: class_ } as Declaration;
      withIdentifier = definition;
    }
    // typescript-estree includes the `?` and the type annotation in the identifier. For a rest parameter they
    // belong to the `RestElement`.
    const declaration3 = withIdentifier;
    let identifier: Span;
    if (declaration3.kind === DeclarationTag.Var || declaration3.kind === DeclarationTag.Param) {
      const pat = declaration3.value;
      const parent = pat.parent();
      if (parent.kind === NodeKind.Param && !parent.value.isRest()) identifier = parent.value.bindingSpan();
      else if (parent.kind === NodeKind.VarDecl) identifier = parent.value.bindingSpan();
      else identifier = pat.span();
    } else {
      const span = declarationNameSpan(withIdentifier);
      if (span === null) return null;
      identifier = span;
    }
    const scope = symbol.scope();
    let reportSpan: Span;
    if (symbol.file.language.isOxlint) {
      const span = declarationNameSpan(withIdentifier);
      if (span === null) return null;
      reportSpan = span;
    } else {
      reportSpan = identifier;
    }
    return new Variable(
      symbol,
      scope,
      /* definition */ definition,
      identifier,
      reportSpan,
      class_ !== null || (symbol.isValueVariable() && !caches.isNamespaceOfTypes(symbol)),
      class_ !== null,
    );
  }
}

/** Per-file caches. */
class Caches implements Value {
  constructor(
    /** The scopes of `declare global { }`. */
    readonly globalAugmentations: Inline<Pinned<Vec<Scope>>>,
    /** `functionsWithoutBody`, computed on first use. */
    public withoutBody: Pinned<Vec<Span>> | null,
    /** For an import: true if the file only uses it as a type. */
    readonly onlyTypes: Inline<Pinned<IdMap<SemanticSymbol, boolean>>>,
    /** `Caches.isNamespaceOfTypes` */
    readonly namespacesOfTypes: Inline<Pinned<IdMap<SemanticSymbol, boolean>>>,
  ) {}

  /** For oxlint, a namespace that contains only types isn't a value. */
  isNamespaceOfTypes(this: Pinned<Caches>, symbol: SemanticSymbol): boolean {
    if (!(symbol.file.language.isOxlint && (symbol.declarationKinds() & DECLARATION_KINDS_TS_MODULE_NAME) !== 0)) return false;
    const to = this.namespacesOfTypes.ids.getOrInsertWithVec(symbol.index, () => isNamespaceOfTypes(symbol));
    return aimed<boolean>(to);
  }
}

/**
 * Returns the class of `class A<A> {}`, given the type parameter. In ESLint the two are one variable in the class's
 * scope. Here the class is only declared in the enclosing scope.
 */
function classNamedLikeTypeParameter(definition: Declaration, name: Name): Class | null {
  if (definition.kind === DeclarationTag.TypeParam) {
    const typeParameter = definition.value;
    const parent = typeParameter.parent();
    if (parent.kind === NodeKind.Class) {
      const class_ = parent.value;
      if (class_.owner().kind === NodeKind.Stmt && class_.getName()?.name.eq2(name) === true) return class_;
    }
    return null;
  }
  return null;
}

/**
 * Returns the spans of the file's function types, signatures and functions without a body, in source order, skipping
 * any that's nested in another one.
 */
function functionsWithoutBody(file: File): Vec<Span> {
  const end = scopeTree(file).scopes.length;
  const all = pinned(new Vec<Span>());
  for (let i = 0; i < end; i++) {
    const scope = Scope.new(file, i);
    const kind = scope.kind();
    if (kind === ScopeKind.FunctionType) {
    } else if (kind === ScopeKind.Function) {
      const node = scope.node();
      if (!(node.kind === NodeKind.Func && !node.value.hasBody())) continue;
    } else {
      continue;
    }
    all.push(scope.span());
  }
  sortSliceUnstableByKey(all.all(), (it: Span): [u32, u32] => [it.start, 0xffffffff - it.end], u32AndU32CmpOrd2);
  let end2: u32 = 0;
  all.retain(it => {
    const isOutermost = it.end > end2;
    end2 = Math.max(end2, it.end);
    return isOutermost;
  });
  return all.moved();
}

/**
 * oxlint's `isFunctionTypeParameterNameValueShadow`: true if the variable, of any kind, is declared inside one
 * of `all`, the result of `functionsWithoutBody`. A function's name isn't declared inside that function.
 */
function isDeclaredInFunctionWithoutBody(variable: Variable, all: Lasting<Span[]>): boolean {
  const definition = variable.definition;
  let at: u32;
  if (definition.kind === DeclarationTag.Fn) {
    const func = definition.value;
    const scope = func.scope();
    at = scope !== null ? scope.span().start : variable.reportSpan.start;
  } else {
    at = variable.reportSpan.start;
  }
  const at2 = at;
  const after = partitionPoint(all, 0, all.length, it => it.start < at2);
  let span: Span | null;
  if (after >= 1) {
    const at = after - 1;
    span = at < all.length ? all[at] : null;
  } else {
    span = null;
  }
  return span !== null && at2 < span.end;
}

/** True for the scope of a `declare global { }`. */
function isScopeOfGlobalAugmentation(scope: Scope): boolean {
  if (scope.kind() !== ScopeKind.TsModule) return false;
  const node = scope.node();
  if (node.kind === NodeKind.Stmt) {
    const statement = node.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Module && kind.value.getName().kind === ModuleNameKind.Global) return true;
  }
  return false;
}

/** ESLint's `isGlobalAugmentation`: true inside `declare global { }`. `all` lists the file's `declare global` scopes. */
function isGlobalAugmentation(scope: Scope, all: Lasting<Scope[]>): boolean {
  switch (all.length) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
      return all.some(x => x.contains(scope));
    default: {
      const iterator = pinned(scope.chain());
      let found: boolean = false;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (isScopeOfGlobalAugmentation(next)) {
          found = true;
          break;
        }
      }
      return found;
    }
  }
}

/** Returns the `ImportDeclaration` that's the `parent` of a definition. */
function importOf(definition: Declaration): Import | null {
  if (definition.kind === DeclarationTag.ImportDefault || definition.kind === DeclarationTag.ImportNamespace) return definition.value;
  if (definition.kind === DeclarationTag.ImportSpec) return definition.value.import();
  return null;
}

/**
 * True if a definition's `node` is a function without a body: a signature, a function type, an overload, an ambient or
 * an abstract function. For oxlint that's true of the function's parameters but not of its name.
 */
function isDefinedByFunctionWithoutBody(definition: Declaration): boolean {
  if (definition.kind === DeclarationTag.Fn) {
    const func = definition.value;
    return !func.hasBody() && !func.file.language.isOxlint;
  }
  if (definition.kind === DeclarationTag.Param) {
    const pat = definition.value;
    const func = nodeEnclosingFunction({ kind: NodeKind.Pat, value: pat });
    return func !== null && !func.hasBody();
  }
  return false;
}

/** ESLint's `unwrapExpression`: returns the outermost expression that can evaluate to `e`. */
function unwrapExpression(e: Expr): Expr {
  for (;;) {
    const parent2 = e.parent();
    if (parent2.kind !== NodeKind.Expr) break;
    const parent = parent2.value;
    const kind = parent.kind();
    if (kind.kind === ExprKindTag.Binary) {
      const op = kind.op;
      if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) break;
    } else if (kind.kind === ExprKindTag.Cond) {
      if (!!kind.test.eq2(e)) break;
    } else {
      break;
    }
    e = parent;
  }
  return e;
}

/**
 * ESLint's `isFunctionNameInitializerException`, typescript-eslint's `isOnInitializer`:
 * `var a = function a() {}`, `var { A = foo || class A {} } = b`.
 */
function isFunctionNameInitializerException(variable: Variable, shadowed: Variable): boolean {
  const definition = variable.definition;
  let owner: Node;
  if (definition.kind === DeclarationTag.Fn && definition.value.kind() === FnKind.Expr) owner = definition.value.owner();
  else if (definition.kind === DeclarationTag.Class) owner = definition.value.owner();
  else return false;
  const shadowedDefinition = shadowed.definition;
  if (!(shadowedDefinition.kind === DeclarationTag.Var || shadowedDefinition.kind === DeclarationTag.Param)) return false;
  const outer = shadowedDefinition.value;
  const parent = outer.parent();
  let initializer: Expr | null;
  switch (parent.kind) {
    case NodeKind.VarDecl:
      initializer = parent.value.init();
      break;
    case NodeKind.PatProp:
      initializer = parent.value.default();
      break;
    case NodeKind.PatElem:
      initializer = parent.value.default();
      break;
    case NodeKind.Param:
      initializer = parent.value.default();
      break;
    default:
      initializer = null;
  }
  if (owner.kind !== NodeKind.Expr) return false;
  const e = owner.value;
  // For oxlint it can be anywhere in a variable's initializer, with no other scope in between:
  // `const A = wrap(function A() {})`, `const { A } = wrap(function A() {})`.
  if (e.file.language.isOxlint && shadowed.definition.kind === DeclarationTag.Var) {
    let expr: Expr | null;
    if (initializer !== null) {
      expr = initializer;
    } else {
      const f = (): Expr | null => {
        const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: outer }));
        let found: Expr | null | undefined = undefined;
        for (let it = iterator.next(); it !== null; it = iterator.next()) {
          const expr = it.kind === NodeKind.VarDecl ? it.value.init() : undefined;
          if (expr !== undefined) {
            found = expr;
            break;
          }
        }
        if (found === undefined) return null;
        return found;
      };
      expr = f();
    }
    return expr !== null && expr.outerSpan().contains(e.span()) && variable.scope.parent()?.eq2(shadowed.scope) === true;
  }
  return initializer !== null && unwrapExpression(e).eq2(initializer);
}

/** oxlint's `is_value_import_used_only_as_type`: a value may shadow an import that the file only uses as a type. */
function oxlintIsImportUsedOnlyAsType(
  variable: Variable,
  shadowed: Variable,
  usedOnlyAsType: Pinned<IdMap<SemanticSymbol, boolean>>,
): boolean {
  if (!(variable.isValue && importOf(shadowed.definition) !== null)) return false;
  const to = usedOnlyAsType.ids.getOrInsertWithVec(shadowed.symbol.index, () => {
    const all = referenceList(shadowed.symbol.file).ofVariable(shadowed.symbol.index);
    const list = referenceList(shadowed.symbol.file).all.all();
    let references = mappedList<u32, Reference>(all, item => new Reference(shadowed.symbol.file, list[item])).all();
    if (references.length === 0) return false;
    let found: boolean = true;
    for (;;) {
      const left = references;
      if (left.length === 0) break;
      references = subarray(left, 1);
      const it = left[0];
      if (!((it.isType() && !it.isValue()) || referenceContainsTypeQuery(it))) {
        found = false;
        break;
      }
    }
    return found;
  });
  return aimed<boolean>(to);
}

/** ESLint's `getOuterScope`. */
function getOuterScope(scope: Scope): Scope | null {
  const upper = scope.parent();
  if (upper === null) return null;
  if (upper.kind() === ScopeKind.FunctionExpressionName) return upper.parent();
  return upper;
}

/**
 * ESLint's `isInitPatternNode`: the variable is in a callback in the initializer of the variable it shadows, as in
 * `const a = [].find(a => a)`.
 */
function isInitPatternNode(variable: Variable, shadowed: Variable): boolean {
  const definition = shadowed.definition;
  if (!(definition.kind === DeclarationTag.Var || definition.kind === DeclarationTag.Param)) return false;
  const outer = definition.value;
  const variableScope = variable.scope.variableScope();
  const node = variableScope.node();
  if (node.kind !== NodeKind.Func) return false;
  const func = node.value;
  if (
    !func.hasBody() ||
    holdsFor(func.kind(), kind => kind === FnKind.Decl || kind === FnKind.StaticBlock) ||
    getOuterScope(variableScope)?.eq2(shadowed.scope) !== true
  )
    return false;
  const ancestors = pinned(nodeAncestors({ kind: NodeKind.Func, value: func }));
  let call: Node | null = null;
  for (let it = ancestors.next(); it !== null; it = ancestors.next()) {
    if (it.kind === NodeKind.Expr && it.value.tag() === ExprTag.Call) {
      call = it;
      break;
    }
  }
  if (call === null) return false;
  const location = nodeSpan(call).end;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: outer }));
  for (let node = iterator.next(); node !== null; node = iterator.next()) {
    let default_: Expr | null;
    switch (node.kind) {
      case NodeKind.Pat:
        default_ = null;
        break;
      case NodeKind.PatProp:
        default_ = node.value.default();
        break;
      case NodeKind.PatElem:
        default_ = node.value.default();
        break;
      case NodeKind.Param:
        default_ = node.value.default();
        break;
      case NodeKind.VarDecl: {
        const declarator = node.value;
        const e = declarator.init();
        if (e !== null && e.span().start <= location && location <= e.span().end) return true;
        const parent = declarator.parent();
        if (parent.kind === NodeKind.Stmt) {
          const declaration = parent.value;
          const declarationParent = declaration.parent();
          if (declarationParent.kind === NodeKind.Stmt) {
            const parent = declarationParent.value;
            const kind = parent.kind();
            let holds: boolean;
            done3: {
              if (kind.kind === StmtKindTag.ForIn) {
                const { left, expr } = kind;
                if (left.eq(declaration)) {
                  const e: Expr | null = expr;
                  if (e !== null && e.span().start <= location && location <= e.span().end) {
                    holds = true;
                    break done3;
                  }
                }
              }
              done4: {
                if (kind.kind === StmtKindTag.ForOf) {
                  const { left, expr } = kind;
                  if (left.eq(declaration)) {
                    const e: Expr | null = expr;
                    if (e !== null && e.span().start <= location && location <= e.span().end) {
                      holds = true;
                      break done4;
                    }
                  }
                }
                holds = false;
              }
            }
            if (holds) return true;
          }
        }
        return false;
      }
      default:
        return false;
    }
    if (default_ !== null && default_.span().start <= location && location <= default_.span().end) return true;
  }
  return false;
}

/**
 * ESLint's `isTypeParameterOfStaticMethod`. It reads `static` from the parent of the type parameters' owner, whatever
 * kinds of node those are.
 */
function isTypeParameterOfStaticMember(definition: Declaration): boolean {
  if (definition.kind !== DeclarationTag.TypeParam) return false;
  const typeParameter = definition.value;
  const parent = typeParameter.parent();
  let owner: Node;
  if (parent.kind === NodeKind.Func) owner = parent.value.owner();
  else if (parent.kind === NodeKind.Class) owner = parent.value.owner();
  else return false;
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    return !member.isSignature() && member.isStatic();
  }
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      if (member.init()?.eq2(e) === true && member.isStatic()) return true;
    }
    return false;
  }
  return false;
}

/** typescript-eslint's `isGenericOfStaticMethod`. */
function isGenericOfStaticMethod(definition: Declaration): boolean {
  if (definition.kind === DeclarationTag.TypeParam) {
    const typeParameter = definition.value;
    const parent = typeParameter.parent();
    if (parent.kind === NodeKind.Func) {
      const func = parent.value;
      const owner = func.owner();
      if (
        owner.kind === NodeKind.Member &&
        !owner.value.isSignature() &&
        owner.value.isStatic() &&
        (owner.value.flags() & FLAGS_ABSTRACT) === 0
      ) {
        return true;
      }
    }
  }
  return false;
}

/** typescript-eslint's `isGenericOfClass`. */
function isGenericOfClass(definition: Declaration): boolean {
  if (definition.kind === DeclarationTag.TypeParam) {
    const typeParameter = definition.value;
    if (typeParameter.parent().kind === NodeKind.Class) return true;
  }
  return false;
}

/** Returns the name of the innermost namespace or `declare module` that `definition` is in, or that it declares. */
function enclosingModuleName(definition: Declaration): Name | null {
  let start: Node;
  if (definition.kind === DeclarationTag.Var || definition.kind === DeclarationTag.Param) {
    const pat = definition.value;
    start = { kind: NodeKind.Pat, value: pat };
  } else {
    const definitionNode = declarationNode(definition);
    if (definitionNode === null) return null;
    start = definitionNode;
  }
  const all: Lasting<Node[]> = [start];
  const iterator = pinned(nodeAncestors(start));
  let found: Module | null = null;
  outer: {
    for (const item of all) {
      let module: Module | null;
      if (item.kind === NodeKind.Stmt) {
        const statement = item.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Module) module = kind.value;
        else module = null;
      } else {
        module = null;
      }
      if (module !== null) {
        found = module;
        break outer;
      }
    }
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      let module: Module | null;
      if (it.kind === NodeKind.Stmt) {
        const statement = it.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Module) module = kind.value;
        else module = null;
      } else {
        module = null;
      }
      if (module !== null) {
        found = module;
        break outer;
      }
    }
  }
  if (found === null) return null;
  const name = found.getName();
  switch (name.kind) {
    case ModuleNameKind.Ident:
      if (found.nested() !== null) return null;
      return name.value.name;
    case ModuleNameKind.String:
      return name.value.name;
    case ModuleNameKind.Global:
      // `namespace A.B` has a `TSQualifiedName`.
      return null;
  }
}
