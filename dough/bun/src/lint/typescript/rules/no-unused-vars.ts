"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isAsciiBlank,
  isSame,
  isText,
  lower,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../../rust/core.ts";
import { asUtf8, isAscii } from "../../../../rust/highway.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { partitionOfRecords } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceUnstable_ReverseU32AndU32AndU32 } from "../../../collections/index-sort.ts";
import { FnBodyKind, type Func, type Import, ImportSpec, KeyKindTag, Member, ModuleNameKind, Param } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, body, isDeclarationFile, slice, span } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { nodeAncestors, nodeAsExpr, nodeAsStmt, nodeAsType, nodeEq, nodeFromAstStmtStmt, nodeParent, nodeSpan } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import {
  Args,
  NoUnusedVars as RulesNoUnusedVarsNoUnusedVars,
  type Pattern,
  UNUSED_VAR,
  USED_IGNORED_VAR,
  VariableType,
  Vars,
  isFirstParameterNamed,
} from "../../eslint/rules/no-unused-vars.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { global, nameInGlobalComment } from "../../linter/globals/index.ts";
import { globalsInComments } from "../../linter/per-file.ts";
import { objectBoolOr, objectObject, objectStr, optionsGet, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  DECLARATION_KINDS_CATCH_CLAUSE,
  DECLARATION_KINDS_IMPORT_BINDING,
  DECLARATION_KINDS_TS_ENUM_NAME,
  DECLARATION_KINDS_TS_MODULE_NAME,
  DECLARATION_KINDS_TYPE,
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  Reference,
  type Scope,
  ScopeKind,
  SemanticSymbol,
  declarationIsCatchParameter,
  declarationKind_586,
  declarationNameSpan,
  declarationNode,
  fileScope,
  isGlobalMarkedUsed,
  newDeclaration,
  nodeDeclaredSymbols,
  nodeScope,
  referenceList,
  topLevelScope,
  variables,
} from "../../semantic/index.ts";
import { Variables, type VariablesVariable as VariablesVariablesVariable } from "../../semantic/variables.ts";
import { lineCount, lineOf, lineSpan, position } from "../../source.ts";
import { Position, Span } from "../../span.ts";
import { type TokensToken, tokenAfter, tokenBefore, tokensIn } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ambientAncestorsHasAmbientTypescriptAncestor } from "../../utils/oxlint.ts";
import {
  SymbolSet,
  UsedMarks,
  type VariableAnalysis,
  VariablesVariable as CollectUnusedVariablesVariablesVariable,
  collectUnusedVariables,
  collectVariables,
  hasRestSibling,
  isClass as tsScopeCollectUnusedVariablesIsClass,
  isDefinedInArrayPattern,
  isDefinition,
  isReferencedInArrayPattern,
  isUsedGlobalVariable,
} from "../../utils/ts-scope/collect-unused-variables.ts";
import { isTypeOnlyReference } from "../../utils/ts-scope/is-type-only-reference.ts";
import { isDefinitionFile as miscIsDefinitionFile } from "../../utils/ts-utils/misc.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, FLAGS_AMBIENT, FLAGS_OVERRIDE, FnKind, MemberKind, UnOp, VarKind } from "../../../sema/hir.ts";
import { type Json, jsonAsObject } from "../../../sema/json.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const UPDATES: [UnOp, UnOp, UnOp, UnOp] = [UnOp.PreInc, UnOp.PreDec, UnOp.PostInc, UnOp.PostDec];

const ON_TABLE_6: Lasting<UnOp[]> = [UPDATES[0], UPDATES[1], UPDATES[2], UPDATES[3]];

const PRONOUNS: Lasting<[string, string][]> = [
  ["Function", "functions"],
  ["Class", "classes"],
  ["Interface", "interfaces"],
  ["Type alias", "type aliases"],
  ["Enum", "enums"],
  ["Enum member", "enum members"],
  ["Type", "types"],
  ["Identifier", "identifiers"],
  ["Catch parameter", "caught errors"],
];

const PRONOUNS_AT_HAND: Inline<Lasting<[string, string][]>, 9> = PRONOUNS.slice();

/** Disallow unused variables. */
export class NoUnusedVars implements Value {
  constructor(
    /** The options shared with ESLint's rule. */
    readonly base: Pinned<RulesNoUnusedVarsNoUnusedVars>,
    readonly autofixesImports: boolean,
    /** oxlint options. */
    readonly fixImports: FixMode,
    readonly fixVariables: FixMode,
    /** True if the options are an object. */
    readonly hasOptionsObject: boolean,
    /** An oxlint option. */
    readonly reportsVarsOnlyUsedAsTypes: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unused-vars", Kind.Problem)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .recommended()
      .withExtendsBaseRule("no-unused-vars")
      .reportsAtTheEnd()
      .hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Module]).finish().withBinaries([BinOp.Comma]).withUnaries(ON_TABLE_6);
  }

  /** Unless its options are an object, oxlint defaults `varsIgnorePattern` and `argsIgnorePattern` to `^_`. */
  oxlintIgnoresUnderscoreByDefault(file: File): boolean {
    return file.language.isOxlint && !this.hasOptionsObject;
  }

  defToVariableType(def: Declaration): VariableType {
    if (this.base.destructuredArrayIgnorePattern !== null && isDefinedInArrayPattern(def)) return VariableType.ArrayDestructure;
    const declarationKind = declarationKind_586(def);
    if (declarationKind !== null && declarationKind === DeclarationKind.CatchClause) return VariableType.CatchClause;
    if (declarationKind !== null && declarationKind === DeclarationKind.Parameter) return VariableType.Parameter;
    return VariableType.Variable;
  }

  /** The `additional` of `getDefinedMessageData` and `getAssignedMessageData`. */
  getUnusedMessageData(unusedVar: CollectUnusedVariablesVariablesVariable, file: File): string {
    const unusedVarClass = unusedVar.class_;
    const own: Declaration | null = unusedVarClass !== null ? { kind: DeclarationTag.Class, value: unusedVarClass } : null;
    let declarations: Lasting<Declaration[]> | null;
    if (own === null) {
      const self = unusedVar.symbol;
      const file = self.file;
      const variable = self.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    } else {
      declarations = null;
    }
    const all: Lasting<Declaration[]> = own !== null ? [own] : [];
    const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
    const class2 = unusedVar.class_;
    const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
    let declarations3: Lasting<Declaration[]> | null;
    if (own2 === null) {
      const self = unusedVar.symbol;
      const file = self.file;
      const variable = self.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
    } else {
      declarations3 = null;
    }
    const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
    const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
    let found: Declaration | null = null;
    outer: {
      for (const item of declarations4) {
        found = item;
        break outer;
      }
      for (const part of declarations5) {
        for (const item of part) {
          if (!isDefinition(item)) continue;
          found = item;
          break outer;
        }
      }
    }
    return found !== null ? this.base.unusedMessageData(this.defToVariableType(found), file) : "";
  }

  /**
   * The end of an oxlint message: how unused `plural` should be named. `hasDefault` means the pattern is `^_`
   * without options.
   */
  oxlintHint(pattern: Pattern | null, hasDefault: boolean, plural: string): string {
    const source = pattern !== null ? pattern.source() : null;
    if (source === null && (!hasDefault || this.hasOptionsObject)) return "";
    if (source === null || (source !== null && source === "^_")) {
      return ` Unused ${plural} should start with a '_'.`;
    }
    if (source === null) unreachable();
    return ` Unused ${plural} should match /${source}/.`;
  }

  /** oxlint's text for `variable` where typescript-eslint's message is `message`. */
  oxlintText(variable: CollectUnusedVariablesVariablesVariable, message: Message): Buf {
    const name = variable.getName().bytes();
    const [pronoun, plural]: [string, string] = oxlintPronounForSymbol(variable);
    if (message.id === USED_IGNORED_VAR.id)
      return concat(
        bytesNear(pronoun),
        letters(" '"),
        name,
        letters("' is "),
        letters("marked as ignored but is used"),
        letters("."),
        NOTHING,
      );
    const isOnlyUsedAsType = message.id === USED_ONLY_AS_TYPE.id;
    const variableClass = variable.class_;
    const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
    let declarations: Lasting<Declaration[]> | null;
    if (own === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    } else {
      declarations = null;
    }
    const all: Lasting<Declaration[]> = own !== null ? [own] : [];
    const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
    const class2 = variable.class_;
    const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
    let declarations3: Lasting<Declaration[]> | null;
    if (own2 === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
    } else {
      declarations3 = null;
    }
    const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
    const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
    let found: Declaration | null = null;
    outer: {
      for (const item of declarations4) {
        found = item;
        break outer;
      }
      for (const part of declarations5) {
        for (const item of part) {
          if (!isDefinition(item)) continue;
          found = item;
          break outer;
        }
      }
    }
    const def = found;
    if (
      def !== null &&
      (def.kind === DeclarationTag.ImportDefault || def.kind === DeclarationTag.ImportNamespace || def.kind === DeclarationTag.ImportSpec)
    )
      return concat(bytesNear(pronoun), letters(" '"), name, letters("' is "), letters("imported but never used"), letters("."), NOTHING);
    if (def !== null && def.kind === DeclarationTag.Param) {
      const isDefault = this.base.argsIgnorePattern === null && !this.hasOptionsObject;
      const hint = isDefault && isText(name, "_") ? "" : this.oxlintHint(this.base.argsIgnorePattern, true, "parameters");
      const what = isOnlyUsedAsType ? letters("' is declared but only used as a type.") : letters("' is declared but never used.");
      return concat(letters("Parameter '"), name, what, bytesNear(hint));
    }
    if (def !== null && def.kind === DeclarationTag.Var && declarationIsCatchParameter(def)) {
      const hint = this.oxlintHint(this.base.caughtErrorsIgnorePattern, false, plural);
      return concat(
        bytesNear(pronoun),
        letters(" '"),
        name,
        letters("' is "),
        letters("caught but never used"),
        letters("."),
        bytesNear(hint),
      );
    }
    if (def !== null && def.kind === DeclarationTag.Var) {
      const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
      const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
      const list = referenceList(variable.symbol.file).all.all();
      const found = ofVariable.some(item => {
        const it = new Reference(variable.symbol.file, list[item]);
        if (!(!isClass || variable.hasReferenceAt(it.ident().start))) return false;
        return it.isWrite() && !it.isInit();
      });
      if (found) {
        const hint = this.oxlintHint(this.base.varsIgnorePattern, true, plural);
        return concat(
          bytesNear(pronoun),
          letters(" '"),
          name,
          letters("' is "),
          letters("assigned a value but never used"),
          letters("."),
          bytesNear(hint),
        );
      }
    }
    if (def !== null && def.kind === DeclarationTag.Var && isOnlyUsedAsType)
      return concat(
        bytesNear(pronoun),
        letters(" is declared but only used as a type."),
        bytesNear(this.oxlintHint(this.base.varsIgnorePattern, true, plural)),
      );
    if (def !== null && (def.kind === DeclarationTag.Var || def.kind === DeclarationTag.TypeParam)) {
      const hint = this.oxlintHint(this.base.varsIgnorePattern, true, plural);
      return concat(
        bytesNear(pronoun),
        letters(" '"),
        name,
        letters("' is "),
        letters("declared but never used"),
        letters("."),
        bytesNear(hint),
      );
    }
    return concat(bytesNear(pronoun), letters(" '"), name, letters("' is "), letters("declared but never used"), letters("."), NOTHING);
  }

  /** oxlint's `help`. */
  oxlintHelp(variable: CollectUnusedVariablesVariablesVariable, message: Message): string {
    "use cold";
    if (message.id === USED_IGNORED_VAR.id) {
      const withoutUnderscore = stripPrefix(variable.getName().bytes(), "_");
      const varsIgnorePattern = this.base.varsIgnorePattern;
      const source = varsIgnorePattern !== null ? varsIgnorePattern.source() : null;
      let to: string;
      if (source === null && this.hasOptionsObject) {
        to = ".";
      } else if ((source === null || (source !== null && source === "^_")) && withoutUnderscore !== null) {
        to = ` to '${asUtf8(withoutUnderscore)}'.`;
      } else if ((source === null || (source !== null && source === "^_")) && withoutUnderscore === null) {
        to = ".";
      } else {
        if (source === null) unreachable();
        to = ` to match the pattern /${source}/.`;
      }
      const pronoun = latin1(mappedBytes(bytesOf(oxlintPronounForSymbol(variable)[0]), lower).bytes());
      return `Consider renaming this ${pronoun}${to}`;
    }
    const variableClass = variable.class_;
    const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
    let declarations: Lasting<Declaration[]> | null;
    if (own === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    } else {
      declarations = null;
    }
    const all: Lasting<Declaration[]> = own !== null ? [own] : [];
    const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
    const class2 = variable.class_;
    const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
    let declarations3: Lasting<Declaration[]> | null;
    if (own2 === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
    } else {
      declarations3 = null;
    }
    const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
    const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
    let found: Declaration | null = null;
    outer: {
      for (const item of declarations4) {
        found = item;
        break outer;
      }
      for (const part of declarations5) {
        for (const item of part) {
          if (!isDefinition(item)) continue;
          found = item;
          break outer;
        }
      }
    }
    const def = found;
    if (
      def !== null &&
      (def.kind === DeclarationTag.ImportDefault || def.kind === DeclarationTag.ImportNamespace || def.kind === DeclarationTag.ImportSpec)
    ) {
      return "Consider removing this import.";
    }
    if (def !== null && def.kind === DeclarationTag.Param) return "Consider removing this parameter.";
    if (def !== null && def.kind === DeclarationTag.Var && declarationIsCatchParameter(def)) return "Consider handling this error.";
    if (def !== null && def.kind === DeclarationTag.Var) {
      const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
      const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
      const list = referenceList(variable.symbol.file).all.all();
      const found = ofVariable.some(item => {
        const it = new Reference(variable.symbol.file, list[item]);
        if (!(!isClass || variable.hasReferenceAt(it.ident().start))) return false;
        return it.isWrite() && !it.isInit();
      });
      if (found) return "Did you mean to use this variable?";
    }
    return "Consider removing this declaration.";
  }

  /** oxlint's `rename_or_remove_var_declaration`. `own` is where the declarator binds the name. */
  oxlintFixVariable(fixer: File, variable: CollectUnusedVariablesVariablesVariable, own: Pat): Pinned<Vec<Pinned<Fix>>> | null {
    "use cold";
    const text = fixer.hir.text;
    const node2 = declarationNode({ kind: DeclarationTag.Var, value: own });
    if (!(node2 !== null && node2.kind === NodeKind.VarDecl)) return null;
    const declarator = node2.value;
    const parent = declarator.parent();
    if (parent.kind !== NodeKind.Stmt) return null;
    const statement = parent.value;
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Var) return null;
    const declarators = kind.value;
    const init = declarator.init();
    if (init !== null) {
      const tag = init.skipTypeWrappers().tag();
      if (tag === ExprTag.Fn ? variable.scope().eq2(topLevelScope(fixer)) : (tag as ExprTag) === ExprTag.Await) return null;
    }
    const statementParent = statement.parent();
    let isInHead: boolean = false;
    if (statementParent.kind === NodeKind.Stmt) {
      const tag = statementParent.value.tag();
      if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) isInHead = true;
    }
    let holds = isInHead;
    if (!holds) {
      const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
      const all = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
      const list = referenceList(variable.symbol.file).all.all();
      const found = all.some(item => {
        const reference = new Reference(variable.symbol.file, list[item]);
        if (!(!isClass || variable.hasReferenceAt(reference.ident().start))) return false;
        return !reference.isInit();
      });
      holds = found;
    }
    if (holds) {
      const pattern = this.base.varsIgnorePattern;
      const canRename = pattern !== null ? pattern.source() === "^_" : this.oxlintIgnoresUnderscoreByDefault(fixer);
      if (canRename) return oxlintRename(fixer, variable);
      return null;
    }
    // Whether the pattern is an array, its length, its last item, and whether that item is a `...a`.
    let isInArray: boolean;
    const declaratorKind = declarator.pat().kind();
    let count: usize;
    let last: Span;
    let hasRest: boolean;
    if (declaratorKind.kind === PatKindTag.Object) {
      const all = declaratorKind.value;
      const len = all.getLen(PatProp);
      const patProp = all.last(PatProp);
      if (patProp === null) return null;
      const span = patProp.span();
      const allPatProp = all.last(PatProp);
      if (allPatProp === null) return null;
      isInArray = false;
      count = len;
      last = span;
      hasRest = allPatProp.isRest();
    } else if (declaratorKind.kind === PatKindTag.Array) {
      const all = declaratorKind.value;
      const len = all.getLen(PatElem);
      const patElem = all.last(PatElem);
      if (patElem === null) return null;
      const span = patElem.span();
      const allPatElem = all.last(PatElem);
      if (allPatElem === null) return null;
      isInArray = true;
      count = len;
      last = span;
      hasRest = allPatElem.isRest();
    } else {
      if (declarators.getLen(VarDecl) > 1) {
        const removeDeclarator = oxlintRemoveDeclarator(fixer, declarator);
        if (removeDeclarator === null) return null;
        return vecOf<Pinned<Fix>>([removeDeclarator]);
      }
      return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, statement))]);
    }
    // What's removed: a whole `...a` if the name is anywhere inside it, or else the name's own item in the pattern.
    const isRest = hasRest && last.contains(own.span());
    const ownParent = own.parent();
    let part: Span;
    if (isRest) {
      part = last;
    } else {
      done3: {
        if (ownParent.kind === NodeKind.PatProp) {
          const it = ownParent.value;
          const parent = it.parent();
          if (nodeEq(parent, { kind: NodeKind.Pat, value: declarator.pat() })) {
            part = it.span();
            break done3;
          }
        }
        {
          if (ownParent.kind !== NodeKind.PatElem) return null;
          const it = ownParent.value;
          const parent = it.parent();
          if (!nodeEq(parent, { kind: NodeKind.Pat, value: declarator.pat() })) return null;
          part = it.span();
        }
      }
    }
    const isLast = !isInArray || part.equals(last);
    if (!isRest && count === 1) return declarators.getLen(VarDecl) === 1 ? vecOf([pinned(fixerRemove(fixer, statement))]) : null;
    if (isRest && count >= 3) return null;
    const start = isInArray && isLast && count > 1 ? startOfWhitespace(text, part.start, true) : part.start;
    const removed = Span.new(start, endOfWhitespace(text, part.end, true));
    // In an array the items after it must keep their positions.
    return vecOf<Pinned<Fix>>([pinned(fixerReplace(fixer, removed, isLast ? "" : ","))]);
  }

  /** oxlint's fix for a variable that `def` declares. `reported` holds everything that's unused in the file. */
  oxlintFix(
    fixer: File,
    variable: CollectUnusedVariablesVariablesVariable,
    def: Declaration,
    reported: Pinned<SymbolSet>,
  ): Pinned<Vec<Pinned<Fix>>> | null {
    "use cold";
    switch (def.kind) {
      case DeclarationTag.Var: {
        if (declarationIsCatchParameter(def)) {
          // oxlint's `remove_unused_catch_parameter`, which also removes the parentheses.
          const defNode = declarationNode(def);
          if (!(defNode !== null && defNode.kind === NodeKind.VarDecl)) return null;
          const parameter = defNode.value;
          const open = tokenBefore(fixer, parameter.pat());
          if (!(open !== null && open.isPunctuator("("))) return null;
          const close = tokenAfter(fixer, parameter.bindingSpan());
          if (!(close !== null && close.isPunctuator(")"))) return null;
          return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, Span.new(open.raw.start, close.raw.end)))]);
        }
        const own = def.value;
        return this.oxlintFixVariable(fixer, variable, own);
      }
      case DeclarationTag.Param: {
        const own = def.value;
        // oxlint's `rename_unused_function_parameter`
        const pattern = this.base.argsIgnorePattern;
        const canRename = pattern !== null ? pattern.source() === "^_" : this.oxlintIgnoresUnderscoreByDefault(fixer);
        const parent = own.parent();
        const isPlain2 = parent.kind === NodeKind.Param && !parent.value.isRest() && !parent.value.isParameterProperty();
        if (canRename && isPlain2) return oxlintRename(fixer, variable);
        return null;
      }
      default:
        return oxlintRemoveImport(fixer, def, reported);
    }
  }

  report(
    cx: Pinned<Cx<NoUnusedVars, State>>,
    reported: Pinned<SymbolSet>,
    unusedVar: CollectUnusedVariablesVariablesVariable,
    message: Message,
    given: [string, string],
  ): void {
    const self = this;
    const [action, additional] = given;
    // oxlint's fixes use it as the set of unused variables.
    if (message.id !== USED_IGNORED_VAR.id || !cx.base.file.language.isOxlint) reported.insert(unusedVar.symbol);
    // The last assignment in the function that declares the variable, or the first declaration.
    const scope = unusedVar.scope().variableScope();
    const isClass = tsScopeCollectUnusedVariablesIsClass(unusedVar.symbol);
    const all = referenceList(unusedVar.symbol.file).ofVariable(unusedVar.symbol.index);
    const list = referenceList(unusedVar.symbol.file).all.all();
    let sum: Reference | null = null;
    for (const item of all) {
      const it = new Reference(unusedVar.symbol.file, list[item]);
      if (!(!isClass || unusedVar.hasReferenceAt(it.ident().start))) continue;
      if (!(it.isWrite() && it.scope().variableScope().eq2(scope) && !oxlintReportsAtDeclaration(cx.base.file))) continue;
      sum = it;
    }
    let id: Span | null;
    if (sum !== null) {
      id = sum.span();
    } else {
      const unusedVarClass = unusedVar.class_;
      const own: Declaration | null = unusedVarClass !== null ? { kind: DeclarationTag.Class, value: unusedVarClass } : null;
      let declarations: Lasting<Declaration[]> | null;
      if (own === null) {
        const self = unusedVar.symbol;
        const file = self.file;
        const variable = self.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
      } else {
        declarations = null;
      }
      const declarations2 = declarations;
      const declarations3: Lasting<Declaration[]> = own !== null ? [own] : [];
      const declarations4: Lasting<Lasting<Declaration[]>[]> = declarations2 !== null ? [declarations2] : [];
      const class2 = unusedVar.class_;
      const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
      let declarations5: Lasting<Declaration[]> | null;
      if (own2 === null) {
        const self = unusedVar.symbol;
        const file = self.file;
        const variable = self.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        declarations5 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
      } else {
        declarations5 = null;
      }
      const declarations6 = declarations5;
      const declarations7: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
      const declarations8: Lasting<Lasting<Declaration[]>[]> = declarations6 !== null ? [declarations6] : [];
      let def: Declaration | null = null;
      outer: {
        for (const item of declarations7) {
          def = item;
          break outer;
        }
        for (const part of declarations8) {
          for (const item of part) {
            if (!isDefinition(item)) continue;
            def = item;
            break outer;
          }
        }
      }
      id = def !== null ? declarationNameSpan(def) : null;
    }
    if (id === null) return;
    const name = unusedVar.getName();
    const isOxlint = cx.base.file.language.isOxlint;
    // `message` is one of the three this rule reports.
    let report: Pinned<Report> = pinned(
      cx.report(
        id,
        isOxlint
          ? message.id === USED_IGNORED_VAR.id
            ? Message.new(USED_IGNORED_VAR.id, "{{text}}")
            : message.id === USED_ONLY_AS_TYPE.id
              ? Message.new(USED_ONLY_AS_TYPE.id, "{{text}}")
              : Message.new(UNUSED_VAR.id, "{{text}}")
          : message,
      ),
    );
    let reportLives = true;
    try {
      // As many columns as the name is long, however it's written. oxlint labels the source text.
      if (!isOxlint) {
        const bytes = name.bytes();
        if (!isSame(slice(cx.base.file, id), bytes) || !isAscii(name.bytes())) {
          const start = position(cx.base.file, id.start);
          reportLives = false;
          const next = pinned(report.endAt(new Position(start.line, (start.column + wtf8LenUtf16(name.bytes())) >>> 0)));
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
      }
      reportLives = false;
      const next = pinned(report.data("varName", name).data("action", action).data("additional", additional));
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
      if (message.id === UNUSED_VAR.id) {
        reportLives = false;
        const unusedVarClass = unusedVar.class_;
        const own: Declaration | null = unusedVarClass !== null ? { kind: DeclarationTag.Class, value: unusedVarClass } : null;
        let declarations: Lasting<Declaration[]> | null;
        if (own === null) {
          const self = unusedVar.symbol;
          const file = self.file;
          const variable = self.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
        } else {
          declarations = null;
        }
        const declarations2 = declarations;
        const declarations3: Lasting<Declaration[]> = own !== null ? [own] : [];
        const declarations4: Lasting<Lasting<Declaration[]>[]> = declarations2 !== null ? [declarations2] : [];
        const class2 = unusedVar.class_;
        const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
        let declarations5: Lasting<Declaration[]> | null;
        if (own2 === null) {
          const self = unusedVar.symbol;
          const file = self.file;
          const variable = self.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          declarations5 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
        } else {
          declarations5 = null;
        }
        const declarations6 = declarations5;
        const declarations7: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
        const declarations8: Lasting<Lasting<Declaration[]>[]> = declarations6 !== null ? [declarations6] : [];
        let def: Declaration | null = null;
        outer: {
          for (const item of declarations7) {
            def = item;
            break outer;
          }
          for (const part of declarations8) {
            for (const item of part) {
              if (!isDefinition(item)) continue;
              def = item;
              break outer;
            }
          }
        }
        const next = pinned(report.hint(def !== null ? self.base.hint(def, self.defToVariableType(def)) : ""));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      if (isOxlint) {
        reportLives = false;
        const next = pinned(
          report
            .data<Pinned<Buf>>("text", self.oxlintText(unusedVar, message))
            .helpWith(() => self.oxlintHelp(unusedVar, message))
            .labelsWith(labels => {
              const unusedVarClass = unusedVar.class_;
              const own: Declaration | null = unusedVarClass !== null ? { kind: DeclarationTag.Class, value: unusedVarClass } : null;
              let declarations: Lasting<Declaration[]> | null;
              if (own === null) {
                const self = unusedVar.symbol;
                const file = self.file;
                const variable = self.variable();
                const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
                declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
              } else {
                declarations = null;
              }
              const declarations3: Lasting<Declaration[]> = own !== null ? [own] : [];
              const declarations4: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
              const class2 = unusedVar.class_;
              const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
              let declarations5: Lasting<Declaration[]> | null;
              if (own2 === null) {
                const self = unusedVar.symbol;
                const file = self.file;
                const variable = self.variable();
                const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
                declarations5 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
              } else {
                declarations5 = null;
              }
              const declarations7: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
              const declarations8: Lasting<Lasting<Declaration[]>[]> = declarations5 !== null ? [declarations5] : [];
              let def2: Declaration | null = null;
              outer: {
                for (const item of declarations7) {
                  def2 = item;
                  break outer;
                }
                for (const part of declarations8) {
                  for (const item of part) {
                    if (!isDefinition(item)) continue;
                    def2 = item;
                    break outer;
                  }
                }
              }
              const def: Declaration | null = def2 !== null && message.id !== USED_IGNORED_VAR.id ? def2 : null;
              const declarationKind: DeclarationKind | null = def !== null ? declarationKind_586(def) : null;
              const how =
                def !== null && def.kind === DeclarationTag.ImportEquals
                  ? "declared"
                  : declarationKind !== null && declarationKind === DeclarationKind.ImportBinding
                    ? "imported"
                    : "declared";
              labels.first_2(`'${asUtf8(name.bytes())}' is ${how} here`);
              if (def !== null && def.kind === DeclarationTag.Var && !declarationIsCatchParameter(def)) {
                const isClass2 = tsScopeCollectUnusedVariablesIsClass(unusedVar.symbol);
                const ofVariable = referenceList(unusedVar.symbol.file).ofVariable(unusedVar.symbol.index);
                const list = referenceList(unusedVar.symbol.file).all.all();
                let sum: Reference | null = null;
                for (const item of ofVariable) {
                  const it = new Reference(unusedVar.symbol.file, list[item]);
                  if (!(!isClass2 || unusedVar.hasReferenceAt(it.ident().start))) continue;
                  if (!(it.isWrite() && !it.isInit())) continue;
                  sum = it;
                }
                if (sum !== null) {
                  labels.push(sum.span(), "it was last assigned here");
                  return;
                }
              }
            }),
        );
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
        const unusedVarClass = unusedVar.class_;
        const own: Declaration | null = unusedVarClass !== null ? { kind: DeclarationTag.Class, value: unusedVarClass } : null;
        let declarations: Lasting<Declaration[]> | null;
        if (own === null) {
          const self = unusedVar.symbol;
          const file = self.file;
          const variable = self.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
        } else {
          declarations = null;
        }
        const declarations3: Lasting<Declaration[]> = own !== null ? [own] : [];
        const declarations4: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
        const class2 = unusedVar.class_;
        const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
        let declarations5: Lasting<Declaration[]> | null;
        if (own2 === null) {
          const self = unusedVar.symbol;
          const file = self.file;
          const variable = self.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          declarations5 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
        } else {
          declarations5 = null;
        }
        const declarations7: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
        const declarations8: Lasting<Lasting<Declaration[]>[]> = declarations5 !== null ? [declarations5] : [];
        let found: Declaration | null = null;
        outer: {
          for (const item of declarations7) {
            found = item;
            break outer;
          }
          for (const part of declarations8) {
            for (const item of part) {
              if (!isDefinition(item)) continue;
              found = item;
              break outer;
            }
          }
        }
        const def = found;
        if (!(def !== null && message.id !== USED_IGNORED_VAR.id)) return;
        const isImport = declarationKind_586(def) === DeclarationKind.ImportBinding;
        const fix = (fixer: File): Pinned<Vec<Pinned<Fix>>> | null => self.oxlintFix(fixer, unusedVar, def, reported);
        const x = isImport ? self.fixImports : self.fixVariables;
        matched: {
          switch (x) {
            case FixMode.Off:
              break matched;
          }
          if (def.kind === DeclarationTag.ImportEquals) break matched;
          switch (x) {
            case FixMode.SafeFix:
              reportLives = false;
              report.fix(fix).drop();
              break matched;
            case FixMode.Suggestion:
              if (isImport || declarationIsCatchParameter(def)) {
                reportLives = false;
                report.suggestWith(REMOVE_UNUSED_VAR, [["varName", name.bytes()]], fix).drop();
                break matched;
              }
              break;
          }
          reportLives = false;
          report.fixDangerously(fix).drop();
        }
        return;
      }
      const fix: ImportFix | null = getImportFixer(unusedVar, reported);
      if (fix === null) return;
      if (self.autofixesImports) {
        reportLives = false;
        report.fix(fixer => fixImport(fixer, fix, reported)).drop();
        return;
      }
      const suggestion = fix.kind === ImportFixKind.Declaration ? REMOVE_UNUSED_IMPORT_DECLARATION : REMOVE_UNUSED_VAR;
      reportLives = false;
      report.suggestWith(suggestion, [["varName", name.bytes()]], fixer => fixImport(fixer, fix, reported)).drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  hasRestSpreadSibling(variable: CollectUnusedVariablesVariablesVariable): boolean {
    if (!this.base.ignoreRestSiblings) return false;
    const variableClass = variable.class_;
    const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
    let declarations: Lasting<Declaration[]> | null;
    if (own === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    } else {
      declarations = null;
    }
    const all: Lasting<Declaration[]> = own !== null ? [own] : [];
    const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
    let found: boolean = false;
    outer: {
      for (const item of all) {
        if (
          (item.kind === DeclarationTag.Var || item.kind === DeclarationTag.Param) &&
          hasRestSibling({ kind: NodeKind.Pat, value: item.value })
        ) {
          found = true;
          break outer;
        }
      }
      for (const part of declarations2) {
        for (const declaration of part) {
          if (!isDefinition(declaration)) continue;
          if (
            (declaration.kind === DeclarationTag.Var || declaration.kind === DeclarationTag.Param) &&
            hasRestSibling({ kind: NodeKind.Pat, value: declaration.value })
          ) {
            found = true;
            break outer;
          }
        }
      }
    }
    if (found) return true;
    const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
    const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
    const list = referenceList(variable.symbol.file).all.all();
    const ofVariableFound = ofVariable.some(item => {
      const reference = new Reference(variable.symbol.file, list[item]);
      if (!(!isClass || variable.hasReferenceAt(reference.ident().start))) return false;
      return hasRestSibling(reference.node());
    });
    return ofVariableFound;
  }

  /**
   * One iteration of the loop in upstream's `collectUnusedVariables`: returns true if `variable` should be reported
   * as unused. A variable that's used despite its ignored name is reported here.
   */
  isUnusedVariable(
    cx: Pinned<Cx<NoUnusedVars, State>>,
    given: [Pinned<VariableAnalysis>, Pinned<SymbolSet>, Pinned<OxlintWalks>],
    given2: [Pinned<SymbolSet>, Pinned<IdMap<Func, u32>>],
    given3: [boolean, CollectUnusedVariablesVariablesVariable],
  ): boolean {
    const self = this;
    const [analysis, unusedForOxlint, walks] = given;
    const [reported, lastUsedArgs] = given2;
    const [used, variable] = given3;
    const variableClass = variable.class_;
    const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
    let declarations: Lasting<Declaration[]> | null;
    if (own === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    } else {
      declarations = null;
    }
    const all: Lasting<Declaration[]> = own !== null ? [own] : [];
    const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
    const class2 = variable.class_;
    const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
    let declarations3: Lasting<Declaration[]> | null;
    if (own2 === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
    } else {
      declarations3 = null;
    }
    const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
    const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
    let found: Declaration | null = null;
    outer: {
      for (const item of declarations4) {
        found = item;
        break outer;
      }
      for (const part of declarations5) {
        for (const item of part) {
          if (!isDefinition(item)) continue;
          found = item;
          break outer;
        }
      }
    }
    const def = found;
    if (def === null) return false;
    const isOxlint = cx.base.file.language.isOxlint;
    const isGlobal = isOxlint ? oxlintTreatsAsGlobal(variable, def) : variable.scope().kind() === ScopeKind.Global;
    if (self.base.vars === Vars.Local && isGlobal) return false;
    const name = variable.getName();
    const ignoresUnderscore = self.oxlintIgnoresUnderscoreByDefault(cx.base.file);
    const pattern = self.base.destructuredArrayIgnorePattern;
    const isUnderscoreIgnored = ignoresUnderscore && startsWithText(name.bytes(), "_") && false;
    if (isNamedByIdentifier(def) && (isUnderscoreIgnored || (pattern !== null && pattern.test(name)))) {
      let isDefined: boolean = isDefinedInArrayPattern(def);
      if (!isDefined) {
        const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
        const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
        const list = referenceList(variable.symbol.file).all.all();
        const found = ofVariable.some(item => {
          const reference = new Reference(variable.symbol.file, list[item]);
          if (!(!isClass || variable.hasReferenceAt(reference.ident().start))) return false;
          return isReferencedInArrayPattern(reference);
        });
        isDefined = found;
      }
      if (isDefined) {
        if (self.base.reportUsedIgnorePattern && used) {
          const additional = self.base.usedIgnoredMessageData(VariableType.ArrayDestructure);
          self.report(cx, reported, variable, USED_IGNORED_VAR, ["", additional]);
        }
        return false;
      }
    }
    if (self.base.ignoreClassWithStaticInitBlock) {
      if (def.kind === DeclarationTag.Class) {
        const class_ = def.value;
        if (class_.members().some(Member, member => member.kind() === MemberKind.StaticBlock)) return false;
      }
    }
    const kind = declarationKind_586(def);
    if (kind !== null && kind === DeclarationKind.CatchClause) {
      if (!self.base.checksCaughtErrors) return false;
      const pattern = self.base.caughtErrorsIgnorePattern;
      const isUnderscoreIgnored = ignoresUnderscore && startsWithText(name.bytes(), "_") && false;
      if (isNamedByIdentifier(def) && (isUnderscoreIgnored || (pattern !== null && pattern.test(name)))) {
        if (self.base.reportUsedIgnorePattern && used) {
          const additional = self.base.usedIgnoredMessageData(VariableType.CatchClause);
          self.report(cx, reported, variable, USED_IGNORED_VAR, ["", additional]);
        }
        return false;
      }
    } else if (kind !== null && kind === DeclarationKind.Parameter) {
      if (self.base.args === Args.None) return false;
      const pattern = self.base.argsIgnorePattern;
      const hasDefault = !name.is("_");
      const isUnderscoreIgnored = ignoresUnderscore && startsWithText(name.bytes(), "_") && hasDefault;
      if (isNamedByIdentifier(def) && (isUnderscoreIgnored || (pattern !== null && pattern.test(name)))) {
        if (self.base.reportUsedIgnorePattern && used) {
          const additional = self.base.usedIgnoredMessageData(VariableType.Parameter);
          self.report(cx, reported, variable, USED_IGNORED_VAR, ["", additional]);
        }
        return false;
      }
      // Upstream's `isAfterLastUsedArg`.
      // Upstream counts every reference as a use, even the default value. oxlint doesn't.
      if ((self.base.args as Args) === Args.AfterUsed) {
        const function_: Func | null = functionOfPlainParameter(def, isOxlint);
        if (function_ !== null) {
          if (def.kind === DeclarationTag.Param) {
            const pat = def.value;
            const start = pat.span().start;
            const to = lastUsedArgs.ids.getOrInsertWithVec(function_.id, () =>
              lastUsedArg(function_, it => {
                const it2 = CollectUnusedVariablesVariablesVariable.new(it);
                if (isOxlint && unusedForOxlint.contains(it2.symbol)) return false;
                if (isOxlint) return !analysis.isUnused(it2.symbol) || oxlintCountsAsUsed(it2, self.reportsVarsOnlyUsedAsTypes, walks);
                if (isOxlint) unreachable();
                const isClass = tsScopeCollectUnusedVariablesIsClass(it2.symbol);
                const ofVariable = referenceList(it2.symbol.file).ofVariable(it2.symbol.index);
                referenceList(it2.symbol.file).all.all();
                const isClass2 = tsScopeCollectUnusedVariablesIsClass(it2.symbol);
                const ofVariable2 = referenceList(it2.symbol.file).ofVariable(it2.symbol.index);
                const rawReferences = referenceList(it2.symbol.file).all.all();
                let reference: Reference | null = null;
                for (const item of ofVariable2) {
                  const reference2 = new Reference(it2.symbol.file, rawReferences[item]);
                  if (!(!isClass2 || it2.hasReferenceAt(reference2.ident().start))) continue;
                  reference = reference2;
                  break;
                }
                return reference !== null || analysis.isEslintUsed(it2);
              }),
            );
            if (start < aimed<u32>(to)) return false;
          }
        }
      }
    } else {
      const pattern = self.base.varsIgnorePattern;
      // A parameter named `_` isn't ignored.
      const isUnderscoreIgnored = ignoresUnderscore && startsWithText(name.bytes(), "_");
      if (isNamedByIdentifier(def) && (isUnderscoreIgnored || (pattern !== null && pattern.test(name)))) {
        // Enum members always count as used, whether they are or not.
        if (kind !== DeclarationKind.TsEnumMember) {
          if (self.base.reportUsedIgnorePattern && used) {
            const additional = self.base.usedIgnoredMessageData(VariableType.Variable);
            self.report(cx, reported, variable, USED_IGNORED_VAR, ["", additional]);
          }
        }
        return false;
      }
    }
    let holds: boolean = self.base.ignoreUsingDeclarations && declarationKind_586(def) === DeclarationKind.Variable;
    if (holds) {
      const defNode = declarationNode(def);
      done2: {
        if (defNode !== null && defNode.kind === NodeKind.VarDecl) {
          const varKind = defNode.value.varKind();
          if (varKind === VarKind.Using || varKind === VarKind.AwaitUsing) {
            holds = true;
            break done2;
          }
        }
        holds = false;
      }
    }
    if (holds) return false;
    let holds2: boolean = !used && !self.hasRestSpreadSibling(variable);
    if (holds2) {
      let holds: boolean = isOxlint && self.base.ignoreRestSiblings;
      if (holds) {
        const variableClass = variable.class_;
        const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
        let declarations: Lasting<Declaration[]> | null;
        if (own === null) {
          const self = variable.symbol;
          const file = self.file;
          const variable2 = self.variable();
          const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
          declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
        } else {
          declarations = null;
        }
        const declarations2: Lasting<Declaration[]> = own !== null ? [own] : [];
        const declarations3: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
        let holds2: boolean = false;
        outer: {
          for (const item of declarations2) {
            if (oxlintHasRestSibling(item)) {
              holds2 = true;
              break outer;
            }
          }
          for (const part of declarations3) {
            for (const item of part) {
              if (!isDefinition(item)) continue;
              if (oxlintHasRestSibling(item)) {
                holds2 = true;
                break outer;
              }
            }
          }
        }
        holds = holds2;
      }
      holds2 = !holds;
    }
    return holds2 && !analysis.isEslintUsed(variable);
  }

  checkModule(node: Stmt, cx: Pinned<Cx<NoUnusedVars, State>>): void {
    const kind = node.kind();
    if (kind.kind !== StmtKindTag.Module) return;
    const module = kind.value;
    // oxlint skips declaration files.
    const asOxlint = cx.base.file.language.isOxlint && !cx.state.isDefinitionFile;
    let isDefinitionFile = cx.state.isDefinitionFile;
    if (!isDefinitionFile) {
      const it: Node = { kind: NodeKind.Stmt, value: node };
      if (it.kind === NodeKind.Stmt && asOxlint) {
        const it2 = it.value;
        const kind = it2.kind();
        if (
          kind.kind === StmtKindTag.Module &&
          isDeclaredModule(nodeFromAstStmtStmt(it2)) &&
          !hasOverridingExportStatement(kind.value.innermost().body(), true)
        ) {
          isDefinitionFile = true;
        } else {
          isDefinitionFile = false;
        }
      } else {
        isDefinitionFile = isDeclaredModule(it);
      }
    }
    if (
      isDefinitionFile ||
      cx.state.declared.find({ kind: NodeKind.Stmt, value: node }, (given: Node, it: Node): true | null => {
        let holds: boolean;
        if (it.kind === NodeKind.Stmt && asOxlint) {
          const it2 = it.value;
          const kind = it2.kind();
          if (
            kind.kind === StmtKindTag.Module &&
            isDeclaredModule(nodeFromAstStmtStmt(it2)) &&
            !hasOverridingExportStatement(kind.value.innermost().body(), true)
          ) {
            holds = true;
          } else {
            holds = false;
          }
        } else {
          holds = isDeclaredModule(it);
        }
        return holds ? true : null;
      }) !== null
    ) {
      markAmbientDeclarations(module.innermost().body(), asOxlint);
    }
  }

  /** Reports the names in `/* global a, b * /` comments that nothing refers to. */
  static checkGlobalsInComments(cx: Pinned<Cx<NoUnusedVars, State>>): void {
    const file = cx.base.file;
    for (const item of globalsInComments(file)) {
      const name = item.name;
      const variable = global(file, name);
      if (variable === null) continue;
      if (variable.comments.length === 0) continue;
      const directiveComment = variable.comments[0];
      // A name that a script also declares has definitions, and is checked through those.
      if (
        variable.isInLib ||
        variable.isExported ||
        isGlobalMarkedUsed(file, name) ||
        fileScope(file).getBytes(name) !== null ||
        isUsedGlobalVariable(file, name)
      )
        continue;
      cx.report(nameInGlobalComment(file, directiveComment, name), UNUSED_VAR)
        .data("varName", name)
        .data("action", "defined")
        .data("additional", "")
        .drop();
    }
  }

  checkProgram(cx: Pinned<Cx<NoUnusedVars, State>>): void {
    const file = cx.base.file;
    // Like upstream's, it sets `variable.eslintUsed` for the rules that finish after this one.
    const analysis = this.base.reportUsedIgnorePattern
      ? pinned(collectVariables(file, UsedMarks.default()))
      : pinned(collectUnusedVariables(file, UsedMarks.default()));
    const reported = pinned(SymbolSet.default());
    const usedVariables = analysis.getUsedVariables();
    // Variables that are unused only for oxlint.
    const candidates = file.language.isOxlint
      ? pinned(oxlintUnusedCandidates(file, cx.state.commas.all(), cx.state.updates.all()))
      : pinned(new Vec<SemanticSymbol>());
    const walks = pinned(OxlintWalks.default());
    const all = candidates.all();
    const added = pinned(new Vec<CollectUnusedVariablesVariablesVariable>());
    for (const item of all) {
      const it = CollectUnusedVariablesVariablesVariable.new(item);
      if (!(
        !analysis.isUnused(it.symbol) &&
        !analysis.isEslintUsed(it) &&
        !oxlintCountsAsUsed(it, this.reportsVarsOnlyUsedAsTypes, walks) &&
        !isExported(it)
      ))
        continue;
      added.push(it);
    }
    const unusedForOxlint = pinned(SymbolSet.default());
    for (const variable of added.all()) unusedForOxlint.insert(variable.symbol);
    const unusedVariables = analysis.getUnusedVariables();
    const addedVariables = added.all();
    const unusedVars = pinned(new Vec<CollectUnusedVariablesVariablesVariable>());
    const lastUsedArgs: Gc<Ref<Pinned<IdMap<Func, u32>>>> = new Ref<Pinned<IdMap<Func, u32>>>(
      IdMap.default<Func, u32>(() => HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32)),
    );
    for (const variable of unusedVariables) {
      if (this.isUnusedVariable(cx, [analysis, unusedForOxlint, walks], [reported, lastUsedArgs.value], [false, variable]))
        unusedVars.push(variable);
    }
    for (const variable of addedVariables) {
      if (this.isUnusedVariable(cx, [analysis, unusedForOxlint, walks], [reported, lastUsedArgs.value], [false, variable]))
        unusedVars.push(variable);
    }
    for (const variable of usedVariables) {
      if (unusedForOxlint.contains(variable.symbol)) continue;
      if (this.isUnusedVariable(cx, [analysis, unusedForOxlint, walks], [reported, lastUsedArgs.value], [true, variable]))
        unusedVars.push(variable);
    }
    let usesHiddenByTypeParameters: Pinned<SymbolSet> | null = null;
    const found = pinned(new Vec<[CollectUnusedVariablesVariablesVariable, boolean]>());
    for (const unusedVar of unusedVars.all()) {
      if (file.language.isOxlint) {
        let holds: boolean = oxlintNeverReports(unusedVar) || oxlintCountsAsUsed(unusedVar, this.reportsVarsOnlyUsedAsTypes, walks);
        if (!holds) {
          const unusedVarClass = unusedVar.class_;
          const own: Declaration | null = unusedVarClass !== null ? { kind: DeclarationTag.Class, value: unusedVarClass } : null;
          let declarations: Lasting<Declaration[]> | null;
          if (own === null) {
            const self = unusedVar.symbol;
            const file = self.file;
            const variable: VariablesVariablesVariable | null = self.variable();
            const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
            declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
          } else {
            declarations = null;
          }
          const declarations2: Lasting<Declaration[]> = own !== null ? [own] : [];
          const declarations3: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
          let holds2: boolean = false;
          outer2: {
            for (const item of declarations2) {
              if (canBeHiddenByTypeParameter(item)) {
                holds2 = true;
                break outer2;
              }
            }
            for (const part of declarations3) {
              for (const item of part) {
                if (!isDefinition(item)) continue;
                if (canBeHiddenByTypeParameter(item)) {
                  holds2 = true;
                  break outer2;
                }
              }
            }
          }
          holds = holds2;
          if (holds) {
            if (usesHiddenByTypeParameters === null) usesHiddenByTypeParameters = oxlintUsesHiddenByTypeParameters(file);
            holds = usesHiddenByTypeParameters.contains(unusedVar.symbol);
          }
        }
        if (holds) continue;
      }
      const isClass = tsScopeCollectUnusedVariablesIsClass(unusedVar.symbol);
      const ofVariable: Lasting<u32[]> = referenceList(unusedVar.symbol.file).ofVariable(unusedVar.symbol.index);
      const list = referenceList(unusedVar.symbol.file).all.all();
      const ofVariableFound = ofVariable.some(item => {
        const reference = new Reference(unusedVar.symbol.file, list[item]);
        if (!(!isClass || unusedVar.hasReferenceAt(reference.ident().start))) return false;
        return isTypeOnlyReference(unusedVar.symbol, reference);
      });
      // Before version 8, that counted as a use.
      const eslint8 = file.language.eslint8;
      const countsAsUse = eslint8 !== null && eslint8.hasTypescriptEslintBefore8();
      if (ofVariableFound) {
        if (countsAsUse) continue;
        const unusedVarClass = unusedVar.class_;
        const own: Declaration | null = unusedVarClass !== null ? { kind: DeclarationTag.Class, value: unusedVarClass } : null;
        let declarations: Lasting<Declaration[]> | null;
        if (own === null) {
          const self = unusedVar.symbol;
          const file = self.file;
          const variable = self.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
        } else {
          declarations = null;
        }
        const declarations2: Lasting<Declaration[]> = own !== null ? [own] : [];
        const declarations3: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
        let holds: boolean = false;
        outer2: {
          for (const item of declarations2) {
            if (declarationKind_586(item) === DeclarationKind.ImportBinding) {
              holds = true;
              break outer2;
            }
          }
          for (const part of declarations3) {
            for (const item of part) {
              if (!isDefinition(item)) continue;
              if (declarationKind_586(item) === DeclarationKind.ImportBinding) {
                holds = true;
                break outer2;
              }
            }
          }
        }
        if (holds) continue;
      }
      found.push([unusedVar, ofVariableFound]);
    }
    // oxlint's fix for an import depends on which of the other imports are unused.
    if (file.language.isOxlint) {
      const foundVariables = found.all();
      for (const [unusedVar] of foundVariables) reported.insert(unusedVar.symbol);
    }
    const foundVariables = found.all();
    for (const [unusedVar, usedOnlyAsType] of foundVariables) {
      const isClass = tsScopeCollectUnusedVariablesIsClass(unusedVar.symbol);
      const ofVariable = referenceList(unusedVar.symbol.file).ofVariable(unusedVar.symbol.index);
      const list = referenceList(unusedVar.symbol.file).all.all();
      const found = ofVariable.some(item => {
        const reference = new Reference(unusedVar.symbol.file, list[item]);
        if (!(!isClass || unusedVar.hasReferenceAt(reference.ident().start))) return false;
        return reference.isWrite();
      });
      const action = found ? "assigned a value" : "defined";
      const message = usedOnlyAsType ? USED_ONLY_AS_TYPE : UNUSED_VAR;
      const additional = this.getUnusedMessageData(unusedVar, file);
      this.report(cx, reported, unusedVar, message, [action, additional]);
    }
    if (!oxlintIgnoresGlobalsInComments(file)) NoUnusedVars.checkGlobalsInComments(cx);
  }

  static new(options: Lasting<Json[]>): NoUnusedVars {
    const object = optionsObject(options, 0);
    const base = pinned(RulesNoUnusedVarsNoUnusedVars.new(options));
    const autofixesImports = objectBoolOr(objectObject(object, "enableAutofixRemoval"), "imports", false);
    const fixImports = newFixMode(objectObject(object, "fix"), "imports");
    const fixVariables = newFixMode(objectObject(object, "fix"), "variables");
    const json = optionsGet(options, 0);
    return new NoUnusedVars(
      base,
      autofixesImports,
      fixImports,
      fixVariables,
      /* hasOptionsObject */ json !== null && jsonAsObject(json) !== null,
      /* reportsVarsOnlyUsedAsTypes */ objectBoolOr(object, "reportVarsOnlyUsedAsTypes", false),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Module]).finish();
    if (file.language.isOxlint) on = on.withBinaries([BinOp.Comma]).withUnaries(ON_TABLE_6);
    return on.copy();
  }

  start(file: File): State | null {
    const definitionFile = miscIsDefinitionFile(file.path);
    if (definitionFile) markAmbientDeclarations(body(file), false);
    return new State(definitionFile, /* declared */ AncestorMemo.default(), /* commas */ new Vec<Expr>(), /* updates */ new Vec<Expr>());
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoUnusedVars, State>>): void {
    cx.state.commas.push(e);
  }

  onUnary(e: Expr, cx: Pinned<Cx<NoUnusedVars, State>>): void {
    cx.state.updates.push(e);
  }

  onStmt(node: Stmt, cx: Pinned<Cx<NoUnusedVars, State>>): void {
    this.checkModule(node, cx);
  }

  finish(cx: Pinned<Cx<NoUnusedVars, State>>): void {
    this.checkProgram(cx);
  }
}

const REMOVE_UNUSED_IMPORT_DECLARATION: Message = Message.new("removeUnusedImportDeclaration", "Remove unused import declaration.");

const REMOVE_UNUSED_VAR: Message = Message.new("removeUnusedVar", 'Remove unused variable "{{varName}}".');

const USED_ONLY_AS_TYPE: Message = Message.new("usedOnlyAsType", "'{{varName}}' is {{action}} but only used as a type{{additional}}.");

/** oxlint doesn't report the names in `/* global a * /`. */
function oxlintIgnoresGlobalsInComments(file: File): boolean {
  return file.language.isOxlint;
}

/** With `vars: "local"`, oxlint ignores a `var` at the top level of the file, even in a module. */
function oxlintTreatsAsGlobal(variable: CollectUnusedVariablesVariablesVariable, def: Declaration): boolean {
  const kind = variable.scope().kind();
  if (!(kind === ScopeKind.Global || kind === ScopeKind.Module)) return false;
  const defNode = declarationNode(def);
  return defNode !== null && defNode.kind === NodeKind.VarDecl && defNode.value.varKind() === VarKind.Var;
}

/** oxlint reports a variable that's assigned but never read at its declaration, not at the last assignment. */
function oxlintReportsAtDeclaration(file: File): boolean {
  return file.language.isOxlint;
}

/**
 * True if oxlint 1.87 counts `variable` as used although typescript-eslint doesn't. This is its rule's `has_usages`,
 * as far as value reads are concerned. It's only called for the few variables that are about to be reported.
 */
function oxlintCountsAsUsed(
  variable: CollectUnusedVariablesVariablesVariable,
  reportsVarsOnlyUsedAsTypes: boolean,
  walks: Pinned<OxlintWalks>,
): boolean {
  let isVariable: boolean = false;
  let isFunctionOrClass: boolean = false;
  const variableClass = variable.class_;
  const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
  let declarations: Lasting<Declaration[]> | null;
  if (own === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  } else {
    declarations = null;
  }
  const all: Lasting<Declaration[]> = own !== null ? [own] : [];
  const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
  for (const def of all) {
    isVariable ||= def.kind === DeclarationTag.Var || def.kind === DeclarationTag.Param;
    isFunctionOrClass ||= def.kind === DeclarationTag.Fn || def.kind === DeclarationTag.Class;
  }
  for (const part of declarations2) {
    for (const def of part) {
      if (!isDefinition(def)) continue;
      isVariable ||= def.kind === DeclarationTag.Var || def.kind === DeclarationTag.Param;
      isFunctionOrClass ||= def.kind === DeclarationTag.Fn || def.kind === DeclarationTag.Class;
    }
  }
  const kinds = variable.symbol.declarationKinds();
  let isCallable2: boolean = isVariable || isFunctionOrClass;
  if (isCallable2) {
    let holds: boolean = (kinds & DECLARATION_KINDS_CATCH_CLAUSE) !== 0;
    if (holds) {
      const variableClass = variable.class_;
      const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
      let declarations: Lasting<Declaration[]> | null;
      if (own === null) {
        const self = variable.symbol;
        const file = self.file;
        const variable2 = self.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
        declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
      } else {
        declarations = null;
      }
      const declarations2: Lasting<Declaration[]> = own !== null ? [own] : [];
      const declarations3: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
      let found: boolean = false;
      outer: {
        for (const item of declarations2) {
          if (declarationIsCatchParameter(item)) {
            found = true;
            break outer;
          }
        }
        for (const part of declarations3) {
          for (const item of part) {
            if (!isDefinition(item)) continue;
            if (declarationIsCatchParameter(item)) {
              found = true;
              break outer;
            }
          }
        }
      }
      holds = found;
    }
    isCallable2 = !holds;
  }
  const statements =
    DECLARATION_KINDS_TYPE | DECLARATION_KINDS_TS_ENUM_NAME | DECLARATION_KINDS_TS_MODULE_NAME | DECLARATION_KINDS_IMPORT_BINDING;
  // A value and a type with the same name are one symbol: `const A = 0; export type A = typeof A;`
  if ((kinds & statements) !== 0) {
    const kind = variable.scope().kind();
    if (kind === ScopeKind.Global || kind === ScopeKind.Module) {
      const variableClass = variable.class_;
      const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
      let declarations: Lasting<Declaration[]> | null;
      if (own === null) {
        const self = variable.symbol;
        const file = self.file;
        const variable2 = self.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
        declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
      } else {
        declarations = null;
      }
      const declarations2: Lasting<Declaration[]> = own !== null ? [own] : [];
      const declarations3: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
      let found: boolean = false;
      outer: {
        for (const item of declarations2) {
          const node2 = declarationNode(item);
          if (node2 !== null && node2.kind === NodeKind.Stmt && node2.value.isExported()) {
            found = true;
            break outer;
          }
        }
        for (const part of declarations3) {
          for (const item of part) {
            if (!isDefinition(item)) continue;
            const node2 = declarationNode(item);
            if (node2 !== null && node2.kind === NodeKind.Stmt && node2.value.isExported()) {
              found = true;
              break outer;
            }
          }
        }
      }
      if (found) return true;
    }
  }
  walks.values = null;
  // oxc has no reference to `React` for a JSX element.
  const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
  const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
  const list = referenceList(variable.symbol.file).all.all();
  let found: boolean = false;
  for (const item of ofVariable) {
    const it = new Reference(variable.symbol.file, list[item]);
    if (!(!isClass || variable.hasReferenceAt(it.ident().start))) continue;
    if (it.isJsxPragma()) continue;
    let holds: boolean;
    if (!it.isValue()) {
      const variableClass = variable.class_;
      const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
      let declarations: Lasting<Declaration[]> | null;
      if (own === null) {
        const self = variable.symbol;
        const file = self.file;
        const variable2 = self.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
        declarations = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
      } else {
        declarations = null;
      }
      const declarations2: Lasting<Declaration[]> = own !== null ? [own] : [];
      const declarations3: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
      let holds2: boolean = false;
      outer2: {
        for (const item of declarations2) {
          const astNodeNode = declarationNode(item);
          if (astNodeNode === null) continue;
          if (nodeSpan(astNodeNode).contains(it.span())) {
            holds2 = true;
            break outer2;
          }
        }
        for (const part of declarations3) {
          for (const item of part) {
            if (!isDefinition(item)) continue;
            const astNodeNode = declarationNode(item);
            if (astNodeNode === null) continue;
            if (nodeSpan(astNodeNode).contains(it.span())) {
              holds2 = true;
              break outer2;
            }
          }
        }
      }
      holds = !holds2;
    } else if (isTypeOnlyReference(variable.symbol, it)) {
      holds = !reportsVarsOnlyUsedAsTypes && oxlintCountsTypeQueryAsUse(variable, it);
    } else if (oxlintIsInOwnDeclaration(variable, it) && oxlintIsTypeOnlyRead(variable.symbol.file, it)) {
      holds = false;
    } else {
      // `is_definitely_reassignable_variable` is true for a `const` too, because it only excludes a `const`
      // that's also a function.
      holds =
        it.isRead() &&
        !(isVariable && oxlintIsSelfReassignment(variable, it, walks)) &&
        !(isVariable && oxlintIsDiscardedRead(variable, it, walks)) &&
        !(isCallable2 && oxlintIsSelfCall(variable, it, isFunctionOrClass, walks));
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if one of its declarations starts with `export`. */
function isExported(variable: CollectUnusedVariablesVariablesVariable): boolean {
  const variableClass = variable.class_;
  const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
  let declarations: Lasting<Declaration[]> | null;
  if (own === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  } else {
    declarations = null;
  }
  const all: Lasting<Declaration[]> = own !== null ? [own] : [];
  const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
  let found: boolean = false;
  const vec = pinned(new Vec<Declaration>());
  vec.add(all);
  for (const part of declarations2) {
    for (const item of part) {
      if (!isDefinition(item)) continue;
      vec.push(item);
    }
  }
  for (const item of vec.all()) {
    let holds: boolean;
    if (item.kind === DeclarationTag.Param) {
      holds = false;
    } else {
      const node2 = declarationNode(item);
      if (node2 !== null) {
        switch (node2.kind) {
          case NodeKind.VarDecl: {
            const declaration = node2.value;
            const owner = declaration.parent();
            holds = owner.kind === NodeKind.Stmt && owner.value.isExported();
            break;
          }
          case NodeKind.Func: {
            const func = node2.value;
            const owner = func.owner();
            holds = owner.kind === NodeKind.Stmt && owner.value.isExported();
            break;
          }
          case NodeKind.Class: {
            const class_ = node2.value;
            const owner = class_.owner();
            holds = owner.kind === NodeKind.Stmt && owner.value.isExported();
            break;
          }
          default:
            holds = node2.kind === NodeKind.Stmt && node2.value.isExported();
        }
      } else {
        holds = false;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** A deduplicated list of the variables mentioned somewhere. */
class Mentioned implements Value {
  constructor(
    readonly seen: Inline<Pinned<SymbolSet>>,
    readonly all: Inline<Pinned<Vec<SemanticSymbol>>>,
  ) {}

  static default(): Mentioned {
    "use inline";
    return new Mentioned(SymbolSet.default(), new Vec<SemanticSymbol>());
  }

  add(this: Pinned<Mentioned>, symbol: SemanticSymbol): void {
    "use inline";
    if (!this.seen.contains(symbol)) {
      this.seen.insert(symbol);
      this.all.push(symbol);
    }
  }

  enter(this: Pinned<Mentioned>, node: Node): void {
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      if (e.tag() === ExprTag.Ident) {
        const reference = e.reference();
        const symbol = reference !== null ? reference.symbol() : null;
        if (symbol !== null) this.add(symbol);
      }
    }
  }
}

/**
 * Returns the spans the comma operators `commas` discard: from each operator's start to the end of its left operand,
 * omitting spans nested in another one.
 */
function oxlintDiscardedParts(commas: Lasting<Expr[]>): Vec<Span> {
  // Sort by end, descending, and put the outer one first among those that end together. The parser creates them in
  // the opposite order.
  const operators = pinned(new Vec<[u32, u32, u32]>());
  for (let i = commas.length - 1; i >= 0; i--) {
    const f = (it: Expr): [u32, u32, u32] | null => {
      const end = it.spannedSpan().end;
      const start = it.spannedSpan().start;
      const left = it.left();
      if (left === null) return null;
      return [end, start, left.span().end];
    };
    const f2 = f(commas[i]);
    if (f2 === null) continue;
    operators.push(f2);
  }
  if (
    !allFrom(1, operators.length, i => {
      const operator = operators.room[i - 1];
      const operatorsOperator = operators.room[i];
      const x = operatorsOperator[0];
      const [operatorX, x2] = operator;
      const operatorsOperatorX = operatorsOperator[1];
      const x3 = operator[2];
      const x4 = operatorsOperator[2];
      return (orderOf(x, operatorX) || orderOf(x2, operatorsOperatorX) || orderOf(x3, x4)) <= 0;
    })
  ) {
    sortSliceUnstable_ReverseU32AndU32AndU32(operators.all());
  }
  const parts = pinned(new Vec<Span>());
  // The spans that can still contain upcoming operators. The others start after them.
  const open = pinned(new Vec<Span>());
  const all = operators.all();
  for (const [end, start, endOfLeft] of all) {
    while (open.length > 0 && open.room[open.length - 1].start >= end) if (open.length > 0) open.pop();
    if (!(open.length > 0 && open.room[open.length - 1].contains(Span.new(start, end)))) {
      open.push(Span.new(start, endOfLeft));
      parts.push(Span.new(start, endOfLeft));
    }
  }
  return parts.moved();
}

/**
 * Returns the variables that typescript-eslint counts as used and oxlint may not: targets of a logical assignment, as
 * in `a ||= 1;`, variables mentioned where a value is discarded, as in `(a, 0)`, and variables modified in the middle
 * of an expression, as in `b && a++` and `for (;; a = a + 1);`. Most files have none.
 *
 * `commas` holds the comma operators, `updates` the `++` and `--` expressions.
 */
function oxlintUnusedCandidates(file: File, commas: Lasting<Expr[]>, updates: Lasting<Expr[]>): Vec<SemanticSymbol> {
  const named = pinned(Mentioned.default());
  for (const item of file.exprsOf(ExprTag.Assign)) {
    const e = groupedExpr(file, item);
    const assignOp = e.assignOp();
    if (assignOp !== undefined && assignOp !== null && (assignOp === BinOp.And || assignOp === BinOp.Or || assignOp === BinOp.Nullish)) {
      const assign = e.asAssign();
      if (assign !== null) {
        const target = assign[1];
        named.enter({ kind: NodeKind.Expr, value: target });
      }
    }
  }
  for (const part of oxlintDiscardedParts(commas).all()) {
    const list = referenceList(file).all.all();
    const rest = subarray(
      list,
      partitionOfRecords(list, 0, list.length, it => it.pos < part.start),
    );
    const within = subarray(
      rest,
      0,
      partitionOfRecords(rest, 0, rest.length, it => it.pos < part.end),
    );
    for (const item of within) {
      const reference = new Reference(file, item);
      if (reference.expr() === null) continue;
      const it = reference.symbol();
      if (it === null) continue;
      named.add(it);
    }
  }
  for (const e of updates) {
    const parent = e.parent();
    if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr) continue;
    const target = e.operand();
    let symbol2: SemanticSymbol | null;
    if (target !== null) {
      // It's only read by `++`, `+=` and the like.
      const reference = target.reference();
      const symbol: SemanticSymbol | null = reference !== null ? reference.symbol() : null;
      if (symbol !== null) {
        const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        symbol2 = ofVariable.every(x => new Reference(symbol.file, list[x]).isWrite()) ? symbol : null;
      } else {
        symbol2 = null;
      }
    } else {
      symbol2 = null;
    }
    const symbols: Lasting<SemanticSymbol[]> = symbol2 !== null ? [symbol2] : [];
    for (const symbol2 of symbols) named.add(symbol2);
  }
  for (const item of file.exprsOf(ExprTag.Assign)) {
    const expr = groupedExpr(file, item);
    const parent = expr.parent();
    if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr) continue;
    const assignOp = expr.assignOp();
    const assign = expr.asAssign();
    if (!(assignOp !== undefined && assignOp !== null && (assignOp === BinOp.And || assignOp === BinOp.Or || assignOp === BinOp.Nullish))) {
      if (assignOp !== undefined && assignOp !== null && assign !== null) {
        const target = assign[1];
        const reference = target.reference();
        const symbol: SemanticSymbol | null = reference !== null ? reference.symbol() : null;
        let symbol2: SemanticSymbol | null;
        if (symbol !== null) {
          const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
          const list = referenceList(symbol.file).all.all();
          symbol2 = ofVariable.every(x => new Reference(symbol.file, list[x]).isWrite()) ? symbol : null;
        } else {
          symbol2 = null;
        }
        const symbols: Lasting<SemanticSymbol[]> = symbol2 !== null ? [symbol2] : [];
        for (const symbol2 of symbols) named.add(symbol2);
      } else if (assignOp !== undefined && assignOp === null && assign !== null) {
        const target = assign[1];
        named.enter({ kind: NodeKind.Expr, value: target });
      }
    }
  }
  return named.all.moved();
}

/** See `oxlintUsesHiddenByTypeParameters`. */
function canBeHiddenByTypeParameter(def: Declaration): boolean {
  "use inline";
  switch (def.kind) {
    case DeclarationTag.TypeParam:
    case DeclarationTag.Module:
    case DeclarationTag.Enum:
    case DeclarationTag.ImportDefault:
    case DeclarationTag.ImportNamespace:
    case DeclarationTag.ImportSpec:
    case DeclarationTag.ImportEquals:
      return true;
    default:
      return false;
  }
}

/**
 * typescript-eslint puts what an `infer` declares in scope for the whole conditional type. For oxlint, as for
 * TypeScript, it's only in scope where the condition holds, so `type A<T> = B<T> extends { c: infer T } ? T : never`
 * uses its parameter. typescript-eslint also resolves the `A` in `A.B` to a type parameter with that name, although it
 * can only be a namespace, an enum or an import: `type C<A> = A.B<A>`. Returns the variables that are used in those
 * ways.
 */
function oxlintUsesHiddenByTypeParameters(file: File): SymbolSet {
  const used = pinned(SymbolSet.default());
  const all = variables(file).list.all();
  for (let symbol = 0; symbol < all.length; symbol++) {
    if (Variables.isImplicit(all[symbol])) continue;
    const symbol2 = SemanticSymbol.at(file, symbol >>> 0);
    const file2 = symbol2.file;
    const variable = symbol2.variable();
    const decls: Lasting<Decl[]> = variable !== null ? variables(file2).declarationsOf(variable) : [];
    const file3 = symbol2.file;
    const variable2 = symbol2.variable();
    const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file3).declarationsOf(variable2) : [];
    let found: Declaration | null = null;
    for (const item of decls2) {
      found = newDeclaration(file3, item);
      break;
    }
    if (!(found !== null && found.kind === DeclarationTag.TypeParam)) continue;
    const param = found.value;
    const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
    const list = referenceList(symbol2.file).all.all();
    let holds: boolean = false;
    for (const item of ofVariable) {
      const it = new Reference(symbol2.file, list[item]);
      const node = it.node();
      if (node.kind === NodeKind.Type) {
        const kind = node.value.kind();
        if (kind.kind === TypeKindTag.Ref && kind.name.len() > 1) {
          holds = true;
          break;
        }
      }
    }
    if (holds) {
      const parent = symbol2.scope().parent();
      const outer = parent !== null ? parent.resolveName(symbol2.getName()) : null;
      if (outer !== null) used.insert(outer);
    }
    const parent = param.parent();
    if (parent.kind !== NodeKind.Type) continue;
    const infer = parent.value;
    if (infer.tag() !== TypeTag.Infer) continue;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Type, value: infer }));
    let span: [Span, Span] | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const f = (it: Node): [Span, Span] | null => {
        const typeNode = nodeAsType(it);
        if (typeNode === null) return null;
        const kind = typeNode.kind();
        if (kind.kind === TypeKindTag.Cond) {
          const { extends_, yes } = kind;
          if (extends_.outerSpan().contains(infer.span())) return [extends_.outerSpan(), yes.outerSpan()];
        }
        return null;
      };
      const nextF = f(next);
      if (nextF !== null) {
        span = nextF;
        break;
      }
    }
    const inScope = span;
    const outerScope = symbol2.scope().parent();
    if (!(inScope !== null && outerScope !== null)) continue;
    const ofVariable2 = referenceList(symbol2.file).ofVariable(symbol2.index);
    const rawReferences = referenceList(symbol2.file).all.all();
    if (
      ofVariable2.some(x => {
        const it = new Reference(symbol2.file, rawReferences[x]);
        const spans: Lasting<Span[]> = [inScope[0], inScope[1]];
        return !spans.some(x => x.contains(it.span()));
      })
    ) {
      const outer = outerScope.resolveName(symbol2.getName());
      if (outer !== null) used.insert(outer);
    }
  }
  return used.moved();
}

/**
 * `typeof a` in a type, outside `a`'s own declaration. oxlint has an option for it, `reportVarsOnlyUsedAsTypes`, which
 * is off by default.
 */
function oxlintCountsTypeQueryAsUse(variable: CollectUnusedVariablesVariablesVariable, reference: Reference): boolean {
  return isTypeOnlyReference(variable.symbol, reference) && reference.expr() !== null && !oxlintIsInOwnDeclaration(variable, reference);
}

/**
 * True for the first identifier of an expression that's never evaluated at run time: the computed name of an interface
 * or type literal member, of an `abstract` or `declare` class member, or of an ambient class's member, and an ambient
 * class's `extends` expression. Inside the variable's own declaration oxlint doesn't count that as a use, just as it
 * doesn't count a type reference there.
 */
function oxlintIsTypeOnlyRead(file: File, reference: Reference): boolean {
  const name = reference.expr();
  if (name === null) return false;
  // oxc's `inAmbientContext`
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: name }));
  let owner: Node | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.kind === NodeKind.Member || it.kind === NodeKind.Class || it.kind === NodeKind.Stmt) {
      owner = it;
      break;
    }
  }
  let evaluated: Expr | null;
  if (owner !== null && owner.kind === NodeKind.Member) {
    const member = owner.value;
    const computedKey = member.computedKey();
    if (computedKey !== null) {
      let holds: boolean = member.isSignature() || (member.flags() & (FLAGS_ABSTRACT | FLAGS_AMBIENT)) !== 0;
      if (!holds) {
        const parent = member.parent();
        done3: {
          if (parent.kind === NodeKind.Class) {
            const class_ = parent.value;
            const holds2 =
              isDeclarationFile(file) ||
              (class_.flags() & FLAGS_AMBIENT) !== 0 ||
              ambientAncestorsHasAmbientTypescriptAncestor(pinned(AncestorMemo.default<true>()), { kind: NodeKind.Class, value: class_ });
            if (holds2) {
              holds = true;
              break done3;
            }
          }
          holds = false;
        }
      }
      evaluated = holds ? computedKey : null;
    } else {
      evaluated = null;
    }
  } else if (owner !== null && owner.kind === NodeKind.Class) {
    const class_ = owner.value;
    const extends2 = class_.extends();
    if (extends2 !== null) {
      const holds =
        isDeclarationFile(file) ||
        (class_.flags() & FLAGS_AMBIENT) !== 0 ||
        ambientAncestorsHasAmbientTypescriptAncestor(pinned(AncestorMemo.default<true>()), { kind: NodeKind.Class, value: class_ });
      evaluated = holds ? extends2 : null;
    } else {
      evaluated = null;
    }
  } else {
    evaluated = null;
  }
  if (evaluated === null) return false;
  const start = evaluated.span().start;
  const at = name.span().start;
  if (!evaluated.span().contains(name.span())) return false;
  const span = Span.new(start, at);
  const all = referenceList(file).all.all();
  const rest = subarray(
    all,
    partitionOfRecords(all, 0, all.length, it => it.pos < span.start),
  );
  const within = subarray(
    rest,
    0,
    partitionOfRecords(rest, 0, rest.length, it => it.pos < span.end),
  );
  return !within.some(x => new Reference(file, x).expr() !== null);
}

/** True if `reference` is in `variable`'s first declaration, which for a parameter is the parameter. */
function oxlintIsInOwnDeclaration(variable: CollectUnusedVariablesVariablesVariable, reference: Reference): boolean {
  const variableClass = variable.class_;
  const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
  let declarations: Lasting<Declaration[]> | null;
  if (own === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  } else {
    declarations = null;
  }
  const all: Lasting<Declaration[]> = own !== null ? [own] : [];
  const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
  const class2 = variable.class_;
  const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
  let declarations3: Lasting<Declaration[]> | null;
  if (own2 === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
  } else {
    declarations3 = null;
  }
  const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
  const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
  let def: Declaration | null = null;
  outer: {
    for (const item of declarations4) {
      def = item;
      break outer;
    }
    for (const part of declarations5) {
      for (const item of part) {
        if (!isDefinition(item)) continue;
        def = item;
        break outer;
      }
    }
  }
  let declaration: Node | null;
  if (def !== null && def.kind === DeclarationTag.Param) {
    const pat = def.value;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
    let node2: Node | null = null;
    for (let it: Node | null = iterator.next(); it !== null; it = iterator.next()) {
      if (it.kind === NodeKind.Param) {
        node2 = it;
        break;
      }
    }
    declaration = node2;
  } else if (def !== null) {
    declaration = declarationNode(def);
  } else {
    declaration = null;
  }
  return declaration !== null && nodeSpan(declaration).contains(reference.span());
}

/**
 * True if oxlint 1.87 doesn't report `variable` because of how it's declared: its rule's `should_skip_symbol`,
 * `isIgnored` and `is_allowed_*`, as far as typescript-eslint would report it. Only the first declaration counts.
 */
function oxlintNeverReports(variable: CollectUnusedVariablesVariablesVariable): boolean {
  const variableClass = variable.class_;
  const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
  let declarations: Lasting<Declaration[]> | null;
  if (own === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  } else {
    declarations = null;
  }
  const all: Lasting<Declaration[]> = own !== null ? [own] : [];
  const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
  const class2 = variable.class_;
  const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
  let declarations3: Lasting<Declaration[]> | null;
  if (own2 === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
  } else {
    declarations3 = null;
  }
  const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
  const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
  let import_: Declaration | null = null;
  outer: {
    for (const item of declarations4) {
      import_ = item;
      break outer;
    }
    for (const part of declarations5) {
      for (const item of part) {
        if (!isDefinition(item)) continue;
        import_ = item;
        break outer;
      }
    }
  }
  let isExempt: boolean;
  if (import_ !== null && import_.kind === DeclarationTag.Class) {
    const class_ = import_.value;
    const owner = class_.owner();
    isExempt = owner.kind === NodeKind.Stmt && (owner.value.flags() & FLAGS_AMBIENT) !== 0;
  } else if (import_ !== null && import_.kind === DeclarationTag.Fn) {
    const function_ = import_.value;
    isExempt = !function_.hasBody();
    if (isExempt) {
      const owner = function_.owner();
      isExempt = owner.kind === NodeKind.Stmt && (owner.value.flags() & FLAGS_AMBIENT) !== 0;
    }
  } else if (import_ !== null && import_.kind === DeclarationTag.Module) {
    const module = import_.value;
    const owner: Node = { kind: NodeKind.Stmt, value: module.stmt() };
    isExempt = owner.kind === NodeKind.Stmt && (owner.value.flags() & FLAGS_AMBIENT) !== 0;
  } else if (
    import_ !== null &&
    (import_.kind === DeclarationTag.ImportDefault ||
      import_.kind === DeclarationTag.ImportNamespace ||
      import_.kind === DeclarationTag.ImportSpec ||
      import_.kind === DeclarationTag.ImportEquals)
  ) {
    // The names JSX can compile to, in a file that can have JSX.
    const file = variable.symbol.file;
    const isType: boolean =
      import_.kind === DeclarationTag.ImportDefault || import_.kind === DeclarationTag.ImportNamespace
        ? import_.value.isTypeOnly()
        : import_.kind === DeclarationTag.ImportSpec
          ? import_.value.import().isTypeOnly()
          : false;
    isExempt = !isType && variable.getName().isAny(["React", "h"]) && (file.isJs || endsWithText(file.path, ".tsx"));
  } else if (import_ !== null && import_.kind === DeclarationTag.TypeParam) {
    const parameter = import_.value;
    // An interface's merged declarations must have the same type parameters.
    const parent = parameter.parent();
    if (parent.kind === NodeKind.Stmt) {
      const interface_ = parent.value;
      isExempt = interface_.tag() === StmtTag.Interface && isDeclaredModule(interface_.parent());
    } else {
      isExempt = false;
    }
  } else if (import_ !== null && import_.kind === DeclarationTag.Param) {
    const pat = import_.value;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
    let param: Param | null = null;
    for (let it: Node | null = iterator.next(); it !== null; it = iterator.next()) {
      const param2: Param | null = it.kind === NodeKind.Param ? it.value : null;
      if (param2 !== null) {
        param = param2;
        break;
      }
    }
    const method: Func | null = param !== null && !param.isRest() ? param.func() : null;
    if (method !== null) {
      const owner = method.owner();
      isExempt = owner.kind === NodeKind.Member && (owner.value.flags() & FLAGS_OVERRIDE) !== 0;
    } else {
      isExempt = false;
    }
  } else {
    isExempt = false;
  }
  const self = variable.symbol;
  const file = self.file;
  const variable2 = self.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const self2 = variable.symbol;
  const file2 = self2.file;
  const variable3 = self2.variable();
  const decls2: Lasting<Decl[]> = variable3 !== null ? variables(file2).declarationsOf(variable3) : [];
  let declaration: Declaration | null = null;
  for (const item of decls2) {
    declaration = newDeclaration(file2, item);
    break;
  }
  const isDotted =
    declaration !== null &&
    declaration.kind === DeclarationTag.Module &&
    (declaration.value.nested() !== null || !declaration.value.outermost().eq(declaration.value));
  // A name in `namespace A.B { }`, which typescript-eslint has no definition for.
  if (isExempt || isDotted) return true;
  const iterator = pinned(variable.scope().chain());
  let holds: boolean = false;
  for (let it: Scope | null = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    const node = it.node();
    if (node.kind === NodeKind.Stmt) {
      const kind = node.value.kind();
      if (kind.kind === StmtKindTag.Module && kind.value.getName().kind === ModuleNameKind.Global) {
        holds = true;
        break;
      }
    }
  }
  return holds;
}

/** For oxlint a property with a default value has siblings too: `const { a = 1, ...rest } = b`. */
function oxlintHasRestSibling(def: Declaration): boolean {
  if (!(def.kind === DeclarationTag.Var || def.kind === DeclarationTag.Param)) return false;
  const pat = def.value;
  const parent = pat.parent();
  if (parent.kind !== NodeKind.PatProp) return false;
  const property = parent.value;
  if (property.default() === null) return false;
  const propertyParent = property.parent();
  if (propertyParent.kind === NodeKind.Pat) {
    const object = propertyParent.value;
    const kind = object.kind();
    if (kind.kind === PatKindTag.Object && kind.value.last(PatProp)?.isRest() === true) return true;
  }
  return false;
}

function isMemberExpression(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index) return true;
  return false;
}

/**
 * Returns `node`'s parent as oxc sees it, skipping what oxc calls transparent: parentheses, which aren't nodes here,
 * and type-only wrappers. A function and a sequence are one node each. `null` for the file.
 */
function oxlintRelevantParent(node: Node, walks: Pinned<OxlintWalks>): Node | null {
  let at = node;
  while (at.kind !== NodeKind.File) {
    at = nodeParent(at);
    const node = at;
    if (node.kind !== NodeKind.Expr) return at;
    const e = node.value;
    const tag = e.tag();
    switch (tag) {
      case ExprTag.As:
      case ExprTag.AsConst:
      case ExprTag.Satisfies:
      case ExprTag.NonNull:
      case ExprTag.Instantiation:
      case ExprTag.Fn:
      case ExprTag.Class:
        continue;
      case ExprTag.Binary:
        if (e.binaryOp() === BinOp.Comma) {
          return walks.sequences.find(at, (child, parent) => {
            let holds: boolean = false;
            if (parent.kind === NodeKind.Expr) {
              const it = parent.value;
              if (it.binaryOp() === BinOp.Comma) {
                const left = it.left();
                if (left !== null && nodeEq({ kind: NodeKind.Expr, value: left }, child)) holds = true;
              }
            }
            return !holds ? child : null;
          });
        }
        break;
    }
    return at;
  }
  return null;
}

/**
 * Memoizes the upward walks from a file's references, for the ones that start deep down: the operands of
 * `a = a + a + ..` and `a(), b(), ..`.
 */
class OxlintWalks implements Value {
  constructor(
    /** The outermost `a, b` that a node is, or is the left operand of. */
    readonly sequences: Inline<Pinned<AncestorMemo<Node>>>,
    /** The enclosing statement. */
    readonly statements: Inline<Pinned<AncestorMemo<Stmt>>>,
    /** The enclosing loop, function or file. */
    readonly loops: Inline<Pinned<AncestorMemo<Node>>>,
    /** The first ancestor that `oxlintIsSelfReassignment` examines. */
    readonly examinedAncestors: Inline<Pinned<AncestorMemo<Node>>>,
    /** `oxlintOutermostOperation` */
    readonly operations: Inline<Pinned<AncestorMemo<Node>>>,
    /** The outermost `a && b`, `a || b` or `a ?? b` in the unbroken chain of logical operators a node is an operand of. */
    readonly logical: Inline<Pinned<AncestorMemo<Node>>>,
    /** The spans of the values assigned to the variable being checked. */
    public values: Pinned<Vec<Span>> | null,
  ) {}

  static default(): OxlintWalks {
    "use inline";
    return new OxlintWalks(
      /* sequences */ AncestorMemo.default(),
      /* statements */ AncestorMemo.default(),
      /* loops */ AncestorMemo.default(),
      /* examinedAncestors */ AncestorMemo.default(),
      /* operations */ AncestorMemo.default(),
      /* logical */ AncestorMemo.default(),
      /* values */ null,
    );
  }
}

/** True if `oxlintIsSelfReassignment` ignores `node`. */
function oxlintSelfReassignmentIgnores(node: Node): boolean {
  if (node.kind === NodeKind.Expr) {
    const e = node.value;
    const kind = e.kind();
    let holds: boolean;
    switch (kind.kind) {
      case ExprKindTag.Call:
      case ExprKindTag.New:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.Cond:
      case ExprKindTag.Unary:
      case ExprKindTag.Assign:
      case ExprKindTag.Yield:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds && !isLogical(node) && e.jsxContainerSpan() === null) return true;
  }
  return false;
}

function isLogical(node: Node): boolean {
  if (node.kind === NodeKind.Expr) {
    const kind = node.value.kind();
    if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) return true;
  }
  return false;
}

/** From the first argument to the last. */
function argumentsSpan(call: Call): Span | null {
  const args = call.args().first(Expr);
  if (args === null) return null;
  const start = args.outerSpan().start;
  const callArgs = call.args().last(Expr);
  if (callArgs === null) return null;
  return Span.new(start, callArgs.outerSpan().end);
}

/**
 * Returns `node`, or the outermost `a + b`, `a * b`, .. in the unbroken chain of such operations `node` is an operand
 * of. The walks that examine a node together with its parent do nothing when both are such operations.
 */
function oxlintOutermostOperation(node: Node, walks: Pinned<OxlintWalks>): Node {
  const walksNode = walks.operations.find(node, (child, parent) => {
    let holds: boolean;
    done: {
      if (parent.kind === NodeKind.Expr) {
        const kind = parent.value.kind();
        if (kind.kind === ExprKindTag.Binary) {
          switch (kind.op) {
            case BinOp.And:
            case BinOp.Or:
            case BinOp.Nullish:
            case BinOp.Lt:
            case BinOp.Le:
            case BinOp.Gt:
            case BinOp.Ge:
            case BinOp.In:
            case BinOp.Instanceof:
            case BinOp.Comma:
              break;
            default:
              holds = true;
              break done;
          }
        }
      }
      holds = false;
    }
    return !holds ? child : null;
  });
  return walksNode ?? node;
}

function refersTo(e: Expr, variable: CollectUnusedVariablesVariablesVariable): boolean {
  if (e.tag() !== ExprTag.Ident) return false;
  const reference = e.reference();
  const symbol2 = reference !== null ? reference.symbol() : null;
  return symbol2 !== null && symbol2.eq(variable.symbol);
}

/** oxlint's `is_self_reassignment`: the read is only used to modify the variable itself, as in `a++;` and `a = a + 1;`. */
function oxlintIsSelfReassignment(
  variable: CollectUnusedVariablesVariablesVariable,
  reference: Reference,
  walks: Pinned<OxlintWalks>,
): boolean {
  const e = reference.expr();
  if (e === null) return false;
  const at = e.span();
  if (e.jsxContainerSpan() !== null) return false;
  let isUsedByOthers: boolean = true;
  let sawSelfUpdate: boolean = false;
  let inner: Node = { kind: NodeKind.Expr, value: e };
  outer: for (;;) {
    const node = walks.examinedAncestors.find(inner, (given, it) => (!oxlintSelfReassignmentIgnores(it) ? it : null));
    if (node === null) break;
    inner = node;
    switch (node.kind) {
      case NodeKind.VarDecl:
        return false;
      case NodeKind.Member: {
        const member = node.value;
        if (member.kind() === MemberKind.Property) return false;
        break;
      }
      case NodeKind.Param:
        if (sawSelfUpdate) return oxlintIsDiscardedRead(variable, reference, walks);
        break;
      case NodeKind.Expr: {
        const parent = node.value;
        const kind = parent.kind();
        switch (kind.kind) {
          case ExprKindTag.Call: {
            const call = kind.value;
            if (argumentsSpan(call)?.contains(at) === true) return false;
            break;
          }
          case ExprKindTag.New: {
            const call = kind.value;
            if (call.callee().outerSpan().contains(at) || argumentsSpan(call)?.contains(at) === true) return false;
            break;
          }
          case ExprKindTag.Dot:
          case ExprKindTag.Index:
            // The enclosing logical operators don't change anything after this.
            isUsedByOthers = true;
            break;
          case ExprKindTag.Cond:
            if (kind.test.span().contains(at)) {
              isUsedByOthers = true;
              break;
            }
            break;
          case ExprKindTag.Binary: {
            const left = kind.left;
            if (isLogical(node) && left.span().contains(at)) {
              isUsedByOthers = true;
              const outermost = (child: Node, enclosingNode: Node): Node | null => (!isLogical(enclosingNode) ? child : null);
              inner = walks.logical.find(node, outermost) ?? node;
              const expr = nodeAsExpr(inner);
              if (expr !== null && expr.jsxContainerSpan() !== null) return false;
              break;
            }
            break;
          }
          case ExprKindTag.Unary:
            if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
              const operand = kind.operand;
              // `for (let x = 0; x++; ) {}`: whether the body runs depends on it.
              const stmt = walks.statements.find(node, (given, it) => nodeAsStmt(it));
              const head = stmt !== null ? stmt.kind() : null;
              const isInHead =
                head !== null &&
                head.kind === StmtKindTag.For &&
                ((head.test !== null && head.test.span().contains(at)) || (head.update !== null && head.update.span().contains(at)));
              if (!isInHead && !isMemberExpression(operand.skipTypeWrappers())) {
                isUsedByOthers = false;
                sawSelfUpdate = true;
              }
              break;
            }
            break;
          case ExprKindTag.Assign: {
            const target = kind.target;
            if (!parent.isAssignmentTarget()) {
              const tag = target.tag();
              matched3: {
                switch (tag) {
                  case ExprTag.Ident:
                    if (refersTo(target, variable)) {
                      // In another function, the value can still be observed later.
                      if (!reference.scope().variableScope().eq2(variable.scope().variableScope())) return false;
                      isUsedByOthers = false;
                      break matched3;
                    }
                    return false;
                  case ExprTag.Dot:
                  case ExprTag.Index:
                    return false;
                }
                const operand = target.operand();
                if (operand !== null && isMemberExpression(operand)) return false;
              }
              break;
            }
            break;
          }
          case ExprKindTag.Yield:
            return false;
        }
        if (parent.jsxContainerSpan() !== null) return false;
        continue;
      }
      case NodeKind.Stmt: {
        const statement = node.value;
        const kind = statement.kind();
        switch (kind.kind) {
          case StmtKindTag.If:
            if (kind.test.span().contains(at)) return false;
            break;
          case StmtKindTag.While:
            if (kind.test.span().contains(at)) return false;
            break outer;
          case StmtKindTag.DoWhile:
            if (kind.test.span().contains(at)) return false;
            break;
          case StmtKindTag.Switch:
            if (kind.expr.span().contains(at)) return false;
            break;
          case StmtKindTag.ForIn:
          case StmtKindTag.ForOf:
            break outer;
          case StmtKindTag.Expr:
            if (oxlintIsInLoopBody(statement, walks) || oxlintIsInReturnStatement(statement)) return false;
            break outer;
          case StmtKindTag.Return:
            // True if it's returned by the function that the variable holds.
            return oxlintNearestFunction(node, variable, walks)?.eq(variable.symbol) === true;
        }
        continue;
      }
      case NodeKind.Case: {
        const case_ = node.value;
        if (case_.test()?.span().contains(at) === true) return false;
        break;
      }
      case NodeKind.Func: {
        const func = node.value;
        if (func.kind() === FnKind.Decl) break outer;
        const nodeFunc = node.value;
        if (nodeFunc.isArrow() && nodeFunc.body().kind === FnBodyKind.Expr) return false;
        break;
      }
    }
  }
  return !isUsedByOthers;
}

/** oxlint's `get_nearest_function`: the variable that the function around `node` declares, or is the value of. */
function oxlintNearestFunction(
  node: Node,
  variable: CollectUnusedVariablesVariablesVariable,
  walks: Pinned<OxlintWalks>,
): SemanticSymbol | null {
  let isArrow: boolean = false;
  let assigned: SemanticSymbol | null = null;
  let child = node;
  for (;;) {
    const parent = oxlintRelevantParent(child, walks);
    if (parent === null) break;
    switch (parent.kind) {
      case NodeKind.Func: {
        const func = parent.value;
        if (func.isArrow()) {
          isArrow = true;
          break;
        }
        return parent.value.symbol();
      }
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        if (isArrow) return declarator.pat().symbol();
        break;
      }
      case NodeKind.Expr: {
        const e = parent.value;
        if (isArrow) {
          const kind = e.kind();
          switch (kind.kind) {
            case ExprKindTag.Assign: {
              const target = kind.target;
              if (!e.isAssignmentTarget()) {
                // A function assigned to the variable itself can still be passed on to somewhere else.
                if (!refersTo(target, variable)) {
                  const reference = target.reference();
                  const name = reference !== null && target.tag() === ExprTag.Ident ? reference : null;
                  return name !== null ? name.symbol() : null;
                }
                // An argument can be called later.
                assigned = variable.symbol;
                break;
              }
              break;
            }
            case ExprKindTag.Call: {
              const call = kind.value;
              if (!call.callee().outerSpan().contains(nodeSpan(child))) return null;
              break;
            }
            case ExprKindTag.New: {
              const call = kind.value;
              if (!call.callee().outerSpan().contains(nodeSpan(child))) return null;
              break;
            }
          }
          break;
        }
        break;
      }
    }
    child = parent;
  }
  return assigned;
}

/** oxlint's `is_discarded_read`: true if it's in a sequence, but not in its last part. */
function oxlintIsDiscardedRead(
  variable: CollectUnusedVariablesVariablesVariable,
  reference: Reference,
  walks: Pinned<OxlintWalks>,
): boolean {
  const e = reference.expr();
  if (e === null) return false;
  const at = e.span();
  let parent = oxlintOutermostOperation({ kind: NodeKind.Expr, value: e }, walks);
  outer: for (;;) {
    const grandparent = oxlintRelevantParent(parent, walks);
    if (grandparent === null) break;
    const inner2 = parent;
    parent = grandparent;
    const expr = nodeAsExpr(grandparent);
    const outer2 = expr !== null ? expr.kind() : null;
    if (inner2.kind !== NodeKind.Expr) {
      // A function.
      if (outer2 !== null && outer2.kind === ExprKindTag.Binary && outer2.op === BinOp.Comma) {
        const last = outer2.right;
        if (!last.outerSpan().contains(nodeSpan(inner2))) return true;
      }
      continue;
    }
    const inner = inner2.value;
    if (outer2 !== null && (outer2.kind === ExprKindTag.Call || outer2.kind === ExprKindTag.New)) {
      if (inner.eq2(e)) continue;
      break;
    }
    const kind = inner.kind();
    switch (kind.kind) {
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        if (
          outer2 !== null &&
          outer2.kind === ExprKindTag.Unary &&
          (outer2.op === UnOp.PreInc || outer2.op === UnOp.PreDec || outer2.op === UnOp.PostInc || outer2.op === UnOp.PostDec)
        )
          break outer;
        // Whether the right operand is evaluated depends on the left one.
        return false;
      case ExprKindTag.Assign:
        if (!refersTo(kind.target, variable)) break outer;
        break;
      case ExprKindTag.Cond:
        if (kind.test.span().contains(at)) return false;
        break;
      case ExprKindTag.Binary: {
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          if (kind.left.span().contains(at)) return false;
        }
        const op = kind.op;
        const { left, right } = kind;
        let holds: boolean;
        switch (op) {
          case BinOp.Lt:
          case BinOp.Le:
          case BinOp.Gt:
          case BinOp.Ge:
          case BinOp.In:
          case BinOp.Instanceof:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (holds && left.span().contains(at) && right.skipTypeWrappers().tag() === ExprTag.Assign) return false;
        break;
      }
    }
    if (outer2 !== null && outer2.kind === ExprKindTag.Binary && outer2.op === BinOp.Comma) {
      const last = outer2.right;
      const isKept =
        kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.Yield || inner.isChainRoot();
      if (!isKept && !last.outerSpan().contains(inner.span())) return true;
    }
  }
  return false;
}

/** oxlint's `is_self_call`: true if it's inside the function or class that the variable holds. */
function oxlintIsSelfCall(
  variable: CollectUnusedVariablesVariablesVariable,
  reference: Reference,
  isFunctionOrClass: boolean,
  walks: Pinned<OxlintWalks>,
): boolean {
  if (isFunctionOrClass) {
    const variableClass = variable.class_;
    const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
    let declarations: Lasting<Declaration[]> | null;
    if (own === null) {
      const self = variable.symbol;
      const file = self.file;
      const variable2 = self.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
      declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    } else {
      declarations = null;
    }
    const all: Lasting<Declaration[]> = own !== null ? [own] : [];
    const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
    const vec = pinned(new Vec<Declaration>());
    vec.add(all);
    for (const part of declarations2) {
      for (const item of part) {
        if (!isDefinition(item)) continue;
        vec.push(item);
      }
    }
    let left = vec.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const declaration = left2[0];
      const span =
        declaration.kind === DeclarationTag.Fn
          ? declaration.value.estreeSpan()
          : declaration.kind === DeclarationTag.Class
            ? declaration.value.estreeSpan()
            : null;
      if (span === null) continue;
      if (span.contains(reference.span())) {
        found = true;
        break;
      }
    }
    return found;
  }
  // A function that's assigned to the variable doesn't contain the variable's declaration.
  let canBe = !reference.scope().variableScope().eq2(variable.scope().variableScope());
  if (canBe) {
    const at = reference.ident().start;
    if (walks.values === null) {
      const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
      const all = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
      const list = referenceList(variable.symbol.file).all.all();
      const values = pinned(new Vec<Span>(64));
      for (const item of all) {
        const reference = new Reference(variable.symbol.file, list[item]);
        if (!(!isClass || variable.hasReferenceAt(reference.ident().start))) continue;
        const writeExpr = reference.writeExpr();
        if (writeExpr === null) continue;
        values.push(writeExpr.span());
      }
      walks.values = values;
    }
    canBe = walks.values.all().some(x => x.containsOffset(at));
  }
  return canBe && oxlintIsInFunctionHeldByVariable(variable, reference, walks);
}

function oxlintIsInFunctionHeldByVariable(
  variable: CollectUnusedVariablesVariablesVariable,
  reference: Reference,
  walks: Pinned<OxlintWalks>,
): boolean {
  const start = oxlintOutermostOperation(reference.node(), walks);
  let nextParent = oxlintRelevantParent(start, walks);
  let isValueOfVariable: boolean = false;
  for (;;) {
    const parent = nextParent;
    if (parent === null) break;
    nextParent = oxlintRelevantParent(parent, walks);
    let isFunctionExpression: boolean = false;
    if (parent.kind === NodeKind.Func) {
      const func = parent.value;
      const kind = func.kind();
      if (kind === FnKind.Expr || kind === FnKind.Arrow) isFunctionExpression = true;
    }
    // Whether the parent assigns or passes the value to something, and whether that's the variable.
    let isPassedOn: boolean;
    const node = nextParent;
    let isVariable: boolean;
    if (node !== null && node.kind === NodeKind.VarDecl) {
      const declarator = node.value;
      const declaratorSymbol = declarator.pat().symbol();
      isPassedOn = true;
      isVariable = declaratorSymbol !== null && declaratorSymbol.eq(variable.symbol);
    } else if (node !== null && node.kind === NodeKind.Expr) {
      const nextParent = node.value;
      const kind = nextParent.kind();
      if (kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        isPassedOn = true;
        isVariable = refersTo(target, variable);
      } else if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
        const call = kind.value;
        isPassedOn = !call.callee().outerSpan().contains(nodeSpan(parent));
        isVariable = false;
      } else {
        isPassedOn = false;
        isVariable = false;
      }
    } else {
      isPassedOn = false;
      isVariable = false;
    }
    if (isValueOfVariable && isPassedOn && !isVariable) return false;
    isValueOfVariable ||= isFunctionExpression && isVariable;
  }
  return isValueOfVariable;
}

/** oxlint's `is_in_loop_body`: the value a variable gets in one iteration can be seen by the next. */
function oxlintIsInLoopBody(statement: Stmt, walks: Pinned<OxlintWalks>): boolean {
  const loopOrBoundary = walks.loops.find({ kind: NodeKind.Stmt, value: statement }, (given: Node, it: Node): Node | null => {
    if (it.kind === NodeKind.Stmt) {
      const loopOrNot = it.value;
      return loopOrNot.isLoop() ? it : null;
    }
    if (it.kind === NodeKind.Func || it.kind === NodeKind.File) return it;
    return null;
  });
  const stmt = loopOrBoundary !== null ? nodeAsStmt(loopOrBoundary) : null;
  const stmtKind = stmt !== null ? stmt.kind() : null;
  if (
    stmtKind !== null &&
    (stmtKind.kind === StmtKindTag.For ||
      stmtKind.kind === StmtKindTag.ForIn ||
      stmtKind.kind === StmtKindTag.ForOf ||
      stmtKind.kind === StmtKindTag.While ||
      stmtKind.kind === StmtKindTag.DoWhile)
  ) {
    return stmtKind.body.span().contains(statement.span());
  }
  return false;
}

/**
 * oxlint's `is_in_return_statement`: true if it's at the top level of a function that's part of a returned value. For
 * oxc, declarations other than variable declarations aren't statements.
 */
function oxlintIsInReturnStatement(statement: Stmt): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: statement }));
  for (let node = iterator.next(); node !== null; node = iterator.next()) {
    switch (node.kind) {
      case NodeKind.Stmt:
        if (node.value.tag() === StmtTag.Return) return true;
        switch (node.value.tag()) {
          case StmtTag.Expr:
          case StmtTag.Fn:
          case StmtTag.Class:
          case StmtTag.Interface:
          case StmtTag.TypeAlias:
          case StmtTag.Enum:
          case StmtTag.Module:
            continue;
        }
        return false;
      case NodeKind.File:
        return false;
      case NodeKind.Func: {
        const func = node.value;
        if (func.isArrow() && func.body().kind === FnBodyKind.Expr) return true;
        break;
      }
    }
  }
  return false;
}

/** oxlint's `pronoun_for_symbol`: what it calls a variable, in the singular and the plural. */
function oxlintPronounForSymbol(variable: CollectUnusedVariablesVariablesVariable): [string, string] {
  const variableClass = variable.class_;
  const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
  let declarations: Lasting<Declaration[]> | null;
  if (own === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  } else {
    declarations = null;
  }
  const all: Lasting<Declaration[]> = own !== null ? [own] : [];
  const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
  let best: usize | null = null;
  let top: usize | null = null;
  const vec = pinned(new Vec<Declaration>());
  vec.add(all);
  for (const part of declarations2) {
    for (const item of part) {
      if (!isDefinition(item)) continue;
      vec.push(item);
    }
  }
  for (const item of vec.all()) {
    let x: usize;
    matched: {
      switch (item.kind) {
        case DeclarationTag.Fn:
          x = 0;
          break matched;
        case DeclarationTag.Class:
          x = 1;
          break matched;
        case DeclarationTag.Interface:
          x = 2;
          break matched;
        case DeclarationTag.TypeAlias:
          x = 3;
          break matched;
        case DeclarationTag.Enum:
          x = 4;
          break matched;
        case DeclarationTag.EnumMember:
          x = 5;
          break matched;
        case DeclarationTag.ImportDefault: {
          const import_ = item.value;
          if (import_.isTypeOnly()) {
            x = 6;
            break matched;
          }
          x = 7;
          break matched;
        }
        case DeclarationTag.ImportNamespace: {
          const import_ = item.value;
          if (import_.isTypeOnly()) {
            x = 6;
            break matched;
          }
          x = 7;
          break matched;
        }
        case DeclarationTag.ImportSpec: {
          const specifier = item.value;
          if (specifier.isTypeOnly() || specifier.import().isTypeOnly()) {
            x = 6;
            break matched;
          }
          x = 7;
          break matched;
        }
        case DeclarationTag.ImportEquals:
          x = 7;
          break matched;
      }
      if (declarationIsCatchParameter(item)) {
        x = 8;
        break matched;
      }
      x = 9;
    }
    if (top === null || orderOf(x, top) < 0) {
      best = x;
      top = x;
    }
  }
  const x: [string, string] | null = best !== null ? (best < 9 ? PRONOUNS_AT_HAND[best] : null) : null;
  return x ?? ["Variable", "variables"];
}

export class State implements Value {
  constructor(
    readonly isDefinitionFile: boolean,
    /** Caches that a node is in a `declare namespace`. */
    readonly declared: Pinned<AncestorMemo<true>>,
    /** For oxlint: the comma operators. */
    readonly commas: Pinned<Vec<Expr>>,
    /** For oxlint: the `++` and `--`. */
    readonly updates: Pinned<Vec<Expr>>,
  ) {}
}

/** `anyDefault` gives oxlint's `has_explicit_exports`. */
function hasOverridingExportStatement(body: List<Stmt>, anyDefault: boolean): boolean {
  const found = body.some(Stmt, statement => {
    const kind = statement.kind();
    const holds =
      kind.kind === StmtKindTag.ExportNamed || kind.kind === StmtKindTag.ExportStar || kind.kind === StmtKindTag.ExportAssign
        ? true
        : kind.kind === StmtKindTag.ExportDefault
          ? anyDefault || kind.value.tag() === ExprTag.Ident
          : false;
    return holds;
  });
  return found;
}

/**
 * Sets `variable.eslintUsed`, which other rules see as well, such as ESLint's own `no-unused-vars`. `onlyTypes`
 * follows oxlint, which reports an ambient namespace's variables, classes and enums.
 */
function markDeclarationChildAsUsed(node: Stmt, onlyTypes: boolean): void {
  const kind = node.kind();
  switch (kind.kind) {
    case StmtKindTag.Fn: {
      const function_ = kind.value;
      if (function_.hasBody()) return;
      const function2 = kind.value;
      const symbol2 = function2.symbol();
      const all: Lasting<SemanticSymbol[]> = symbol2 !== null ? [symbol2] : [];
      for (const item of all) {
        // For something that's declared several times, oxlint goes by the first declaration: `class A {} interface A {}`.
        const file = item.file;
        const variable = item.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const file2 = item.file;
        const variable2 = item.variable();
        const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let first: Declaration | null = null;
        for (const item of decls2) {
          first = newDeclaration(file2, item);
          break;
        }
        if (!(
          !onlyTypes ||
          !(
            first !== null &&
            (first.kind === DeclarationTag.Class || first.kind === DeclarationTag.Enum || first.kind === DeclarationTag.Var)
          )
        ))
          continue;
        item.markUsed();
      }
      // A `FunctionDeclaration` isn't ambient, a `TSDeclareFunction` is.
      return;
    }
    case StmtKindTag.Class: {
      if (onlyTypes) return;
      const class_ = kind.value;
      const symbol2 = class_.symbol();
      const all: Lasting<SemanticSymbol[]> = symbol2 !== null ? [symbol2] : [];
      for (const item of all) item.markUsed();
      return;
    }
    case StmtKindTag.Enum:
    case StmtKindTag.Var:
      if (onlyTypes) return;
      break;
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Module:
      break;
    default:
      return;
  }
  for (const item of nodeDeclaredSymbols({ kind: NodeKind.Stmt, value: node }).all()) {
    const file = item.file;
    const variable = item.variable();
    const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const file2 = item.file;
    const variable2 = item.variable();
    const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let first: Declaration | null = null;
    for (const item of decls2) {
      first = newDeclaration(file2, item);
      break;
    }
    if (!(
      !onlyTypes ||
      !(first !== null && (first.kind === DeclarationTag.Class || first.kind === DeclarationTag.Enum || first.kind === DeclarationTag.Var))
    ))
      continue;
    item.markUsed();
  }
}

/**
 * Marks what the statements of a declaration file or an ambient namespace declare, unless an export statement there
 * overrides that. With `asOxlint`, that check was already made on the namespace that has the `declare`.
 */
function markAmbientDeclarations(body: List<Stmt>, asOxlint: boolean): void {
  if (!asOxlint && hasOverridingExportStatement(body, false)) return;
  for (const statement of body.each(Stmt)) {
    if (statement.isExported()) continue;
    markDeclarationChildAsUsed(statement, asOxlint);
  }
}

/** `TSModuleDeclaration[declare = true]` */
function isDeclaredModule(node: Node): boolean {
  if (node.kind === NodeKind.Stmt) {
    const it = node.value;
    if (it.tag() === StmtTag.Module && (it.flags() & FLAGS_AMBIENT) !== 0) return true;
  }
  return false;
}

/** `def.name.type === AST_NODE_TYPES.Identifier` */
function isNamedByIdentifier(def: Declaration): boolean {
  if (def.kind === DeclarationTag.EnumMember) {
    const member = def.value;
    const key = member.key();
    const keyKind = key !== null ? key.kind : null;
    if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) return true;
    return false;
  }
  return true;
}

/**
 * Returns the function if `isFunction(def.name.parent)`, that is, if the name is a whole parameter. For oxlint the
 * parameter can have a default value.
 */
function functionOfPlainParameter(def: Declaration, isOxlint: boolean): Func | null {
  if (def.kind !== DeclarationTag.Param) return null;
  const pat = def.value;
  const parent = pat.parent();
  if (parent.kind !== NodeKind.Param) return null;
  const param = parent.value;
  if (param.isRest() || (param.default() !== null && !isOxlint) || param.isParameterProperty()) return null;
  const func = param.func();
  return func !== null && func.hasBody() ? func : null;
}

/** Returns the start of `function`'s last used parameter, or 0 if none is used. */
function lastUsedArg(function_: Func, isUsed: (a: SemanticSymbol) => boolean): u32 {
  let last: u32 = 0;
  for (const param of function_.params().each(Param)) {
    param.pat().forEachBinding(pat => {
      const it = pat.symbol();
      if (it !== null && isUsed(it) && isFirstParameterNamed(it, pat)) {
        last = pat.span().start;
        return;
      }
    });
  }
  return last;
}

/** How to remove an unused import. */
const enum ImportFixKind {
  /** The whole `ImportDeclaration` or `TSImportEqualsDeclaration`. */
  Declaration,
  /** `import Unused, { Used } from 'module'` */
  Default,
  /** One of several specifiers, some of which are used. */
  Specifier,
}
type ImportFix =
  | { readonly kind: ImportFixKind.Declaration; readonly value: Span }
  | { readonly kind: ImportFixKind.Default; readonly value: Import }
  | { readonly kind: ImportFixKind.Specifier; readonly value: ImportSpec };

function areAllSpecifiersUnused(declaration: Import, reported: Pinned<SymbolSet>): boolean {
  const scope = nodeScope({ kind: NodeKind.Stmt, value: declaration.stmt() });
  const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
  const ident = declaration.default();
  const all: Lasting<Ident[]> = ident !== null ? [ident] : [];
  const namespace = declaration.namespace();
  const idents: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
  let found: boolean = true;
  outer: {
    for (let next: ImportSpec | null = iterator.nextBack(ImportSpec); next !== null; next = iterator.nextBack(ImportSpec)) {
      const name = scope.getName(next.local().name);
      if (name === null) continue;
      if (!reported.contains(name)) {
        found = false;
        break outer;
      }
    }
    for (let i = idents.length - 1; i >= 0; i--) {
      const name = scope.getName(idents[i].name);
      if (name === null) continue;
      if (!reported.contains(name)) {
        found = false;
        break outer;
      }
    }
    for (let i = all.length - 1; i >= 0; i--) {
      const name = scope.getName(all[i].name);
      if (name === null) continue;
      if (!reported.contains(name)) {
        found = false;
        break outer;
      }
    }
  }
  return found;
}

function getImportFixer(variable: CollectUnusedVariablesVariablesVariable, reported: Pinned<SymbolSet>): ImportFix | null {
  const variableClass = variable.class_;
  const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
  let declarations: Lasting<Declaration[]> | null;
  if (own === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  } else {
    declarations = null;
  }
  const all: Lasting<Declaration[]> = own !== null ? [own] : [];
  const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
  const vec = pinned(new Vec<Declaration>());
  vec.add(all);
  for (const part of declarations2) {
    for (const item of part) {
      if (!isDefinition(item)) continue;
      vec.push(item);
    }
  }
  let defs: Lasting<Declaration[]> = vec.all();
  const left = defs;
  if (left.length > 0) defs = subarray(left, 1);
  if (left.length === 0) return null;
  const def = left[0];
  // With several definitions, all of them would have to be removed.
  const left2 = defs;
  if (left2.length > 0) defs = subarray(left2, 1);
  if (left2.length > 0) return null;
  switch (def.kind) {
    case DeclarationTag.ImportEquals: {
      const declaration = def.value;
      return { kind: ImportFixKind.Declaration, value: declaration.stmt().spanWithoutExport() };
    }
    case DeclarationTag.ImportNamespace: {
      const declaration = def.value;
      return { kind: ImportFixKind.Declaration, value: declaration.span() };
    }
    case DeclarationTag.ImportDefault: {
      const declaration = def.value;
      const specifiers =
        bitOf(declaration.default() !== null) + bitOf(declaration.namespace() !== null) + declaration.named().getLen(ImportSpec);
      if (specifiers === 1 || areAllSpecifiersUnused(declaration, reported)) {
        return { kind: ImportFixKind.Declaration, value: declaration.span() };
      }
      const defDeclaration = def.value;
      return { kind: ImportFixKind.Default, value: defDeclaration };
    }
    case DeclarationTag.ImportSpec: {
      const specifier = def.value;
      const declaration = specifier.import();
      const specifiers =
        bitOf(declaration.default() !== null) + bitOf(declaration.namespace() !== null) + declaration.named().getLen(ImportSpec);
      if (specifiers === 1 || areAllSpecifiersUnused(declaration, reported)) {
        return { kind: ImportFixKind.Declaration, value: specifier.import().span() };
      }
      const defSpecifier = def.value;
      return { kind: ImportFixKind.Specifier, value: defSpecifier };
    }
    default:
      return null;
  }
}

/** Removes `node`, along with its lines if there's nothing else on them. */
function removeNodeWithTrailingNewline(fixer: File, node: Span): Fix {
  const endLine = lineOf(fixer, node.end);
  const lineRangeStart = lineSpan(fixer, lineOf(fixer, node.start)).start;
  const lineRangeEnd = endLine < lineCount(fixer) ? lineSpan(fixer, (endLine + 1) >>> 0).start : span(fixer).end;
  const lines = Span.new(lineRangeStart, lineRangeEnd);
  if (isSame(slice(fixer, node), trimJsWhitespace(slice(fixer, lines)))) return fixerRemove(fixer, lines);
  return fixerRemove(fixer, node);
}

/** Removes `node` and the `comma` next to it. */
function removeWithComma(fixer: File, node: Span, comma: TokensToken): Fix {
  "use inline";
  return fixerRemove(fixer, Span.new(Math.min(node.start, comma.raw.start), Math.max(node.end, comma.raw.end)));
}

function fixImportSpecifier(fixer: File, specifier: ImportSpec, reported: Pinned<SymbolSet>): Pinned<Fix> | null {
  const declaration = specifier.import().stmt();
  const specifierDeclaration = specifier.import();
  const scope = nodeScope({ kind: NodeKind.Stmt, value: specifierDeclaration.stmt() });
  const iterator: Pinned<Iter<ImportSpec>> = specifierDeclaration.named().iter();
  const ident = specifierDeclaration.default();
  const all: Lasting<Ident[]> = ident !== null ? [ident] : [];
  const namespace = specifierDeclaration.namespace();
  const idents: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
  let found: boolean = false;
  const vec = pinned(new Vec<Ident>());
  for (let next: ImportSpec | null = iterator.nextBack(ImportSpec); next !== null; next = iterator.nextBack(ImportSpec)) {
    vec.push(next.local());
  }
  for (let i = idents.length - 1; i >= 0; i--) vec.push(idents[i]);
  for (let i = all.length - 1; i >= 0; i--) vec.push(all[i]);
  for (const item of vec.all()) {
    const it = scope.getName(item.name);
    if (it === null) continue;
    if (!reported.contains(it)) {
      const file = it.file;
      const variable = it.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = it.file;
      const variable2 = it.variable();
      const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      let declaration: Declaration | null = null;
      for (const item of decls2) {
        declaration = newDeclaration(file2, item);
        break;
      }
      if (declaration !== null && declaration.kind === DeclarationTag.ImportSpec) {
        found = true;
        break;
      }
    }
  }
  if (!found) {
    // `import Used, { Unused } from 'module'`: from the `,` to the `}`.
    const iterator = pinned(tokensIn(fixer, declaration));
    let token: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isPunctuator("{")) {
        token = next;
        break;
      }
    }
    if (token === null) return null;
    const leftToken = tokenBefore(fixer, token);
    if (!(leftToken !== null && leftToken.isPunctuator(","))) return null;
    const iterator2 = pinned(tokensIn(fixer, declaration));
    let rightToken: TokensToken | null = null;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next.isPunctuator("}")) {
        rightToken = next;
        break;
      }
    }
    if (rightToken === null) return null;
    return pinned(fixerRemove(fixer, Span.new(leftToken.raw.start, rightToken.raw.end)));
  }
  // Removing the `,` before it gives the nicer result. The first specifier has none.
  const node = specifier.span();
  const before = tokenBefore(fixer, node);
  let comma: TokensToken | null;
  if (before !== null && before.isPunctuator(",")) {
    comma = before;
  } else {
    const after = tokenAfter(fixer, node);
    comma = after !== null && after.isPunctuator(",") ? after : null;
  }
  if (comma === null) return null;
  return removeWithComma(fixer, node, comma);
}

function fixImport(fixer: File, fix: ImportFix, reported: Pinned<SymbolSet>): Pinned<Fix> | null {
  switch (fix.kind) {
    case ImportFixKind.Declaration: {
      const node = fix.value;
      return removeNodeWithTrailingNewline(fixer, node);
    }
    case ImportFixKind.Default: {
      const declaration = fix.value;
      const ident = declaration.default();
      if (ident === null) return null;
      const node = ident.span();
      const comma = tokenAfter(fixer, node);
      if (!(comma !== null && comma.isPunctuator(","))) return null;
      return removeWithComma(fixer, node, comma);
    }
    case ImportFixKind.Specifier: {
      const specifier = fix.value;
      return fixImportSpecifier(fixer, specifier, reported);
    }
  }
}

/** oxlint's `fix.imports` and `fix.variables`. */
const enum FixMode {
  Off,
  Suggestion,
  Fix,
  SafeFix,
}

function newFixMode(options: Lasting<[Pinned<Buf>, Json][]>, key: string): FixMode {
  const optionsStr = objectStr(options, key);
  if (optionsStr !== null && optionsStr === "off") return FixMode.Off;
  if (optionsStr !== null && optionsStr === "fix") return FixMode.Fix;
  if (optionsStr !== null && optionsStr === "safe-fix") return FixMode.SafeFix;
  return FixMode.Suggestion;
}

/** Returns the end of the whitespace that starts at `from`, including commas if `withCommas`. */
function endOfWhitespace(text: Bytes, from: u32, withCommas: boolean): u32 {
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  let count = 0;
  for (const item of rest) {
    if (!(isAsciiBlank(item) || item === 11 || (withCommas && item === ch(",")))) break;
    count++;
  }
  return (from + (count >>> 0)) >>> 0;
}

/** Returns the start of the whitespace that ends at `to`. It includes commas and line breaks only if `withCommas`. */
function startOfWhitespace(text: Bytes, to: u32, withCommas: boolean): u32 {
  const before = to <= text.length ? cut(text, 0, to) : NOTHING;
  let count = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const it = before[i];
    if (!(it === ch(",") || it === 10 || it === 13 ? withCommas : isAsciiBlank(it) || it === 11)) break;
    count++;
  }
  return (to - (count >>> 0)) >>> 0;
}

/** oxlint's `remove_unused_import_declaration`. `reported` holds everything that's unused in the file. */
function oxlintRemoveImport(fixer: File, def: Declaration, reported: Pinned<SymbolSet>): Pinned<Vec<Pinned<Fix>>> | null {
  "use cold";
  const text = fixer.hir.text;
  let import_: Import;
  if (def.kind === DeclarationTag.ImportDefault || def.kind === DeclarationTag.ImportNamespace) import_ = def.value;
  else if (def.kind === DeclarationTag.ImportSpec) import_ = def.value.import();
  else return null;
  const whole = import_.span();
  if (areAllSpecifiersUnused(import_, reported)) {
    const at = whole.end;
    const hasBreak = at < text.length && (text[at] === 10 || text[at] === 13);
    const lines = Span.new(startOfWhitespace(text, whole.start, false), (whole.end + bitOf(hasBreak)) >>> 0);
    return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, lines))]);
  }
  const ident = import_.default();
  const default_ = ident !== null ? ident.span() : null;
  if (def.kind !== DeclarationTag.ImportSpec) {
    // `import a, * as b from "c"`, `import a, { b } from "c"`
    const namespace = import_.namespaceSpan();
    let others: Span;
    if (namespace !== null) {
      others = namespace;
    } else {
      if (default_ === null) return null;
      const iterator = pinned(tokensIn(fixer, Span.after(default_, whole.end)));
      let found: TokensToken | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next.isPunctuator("{")) {
          found = next;
          break;
        }
      }
      if (found === null) return null;
      others = found.span();
    }
    let at: Span;
    if (def.kind === DeclarationTag.ImportDefault) {
      if (default_ === null) return null;
      at = Span.before(default_.start, others);
    } else {
      if (default_ === null) return null;
      at = Span.after(default_, others.end);
    }
    return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, at))]);
  }
  const specifier = def.value;
  const own = specifier.span();
  const before = tokenBefore(fixer, own);
  if (before === null) return null;
  const after = tokenAfter(fixer, own);
  if (after === null) return null;
  let next: TokensToken;
  if (after.isPunctuator(",")) {
    const token = tokenAfter(fixer, after);
    if (token === null) return null;
    next = token;
  } else {
    next = after;
  }
  const isFirst = before.isPunctuator("{");
  const isLast = next.isPunctuator("}");
  if (isFirst && isLast) {
    // `import a, { b } from "c"`: from the `,` to the `}`.
    if (default_ === null) return null;
    const comma = tokenAfter(fixer, default_);
    if (!(comma !== null && comma.isPunctuator(","))) return null;
    return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, Span.new(comma.raw.start, next.raw.end)))]);
  }
  if (isLast) {
    // Including the `,` before it. One after it stays.
    const whitespaceEnd = endOfWhitespace(text, own.end, false);
    const end = whitespaceEnd < text.length && text[whitespaceEnd] === ch(",") ? whitespaceEnd : own.end;
    const token = tokenBefore(fixer, before);
    if (token === null) return null;
    return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, Span.after(token.span(), end)))]);
  }
  const whitespaceEnd = endOfWhitespace(text, own.end, true);
  // There's a comment before the `,`.
  const x = after.raw.start >= whitespaceEnd;
  return x
    ? vecOf([pinned(fixerRemove(fixer, own)), pinned(fixerRemove(fixer, after))])
    : vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, Span.new(own.start, whitespaceEnd)))]);
}

/** oxlint's `would_capture_existing_reference`: true if something in `symbol`'s scope uses `name` for something else. */
function oxlintWouldCapture(symbol: SemanticSymbol, name: Bytes): boolean {
  const scope = symbol.scope();
  const parent = scope.parent();
  const outer = parent !== null ? parent.resolveBytes(name) : null;
  let holds: boolean;
  if (outer !== null) {
    const all = referenceList(outer.file).ofVariable(outer.index);
    const list = referenceList(outer.file).all.all();
    holds = all.some(x => {
      const it = new Reference(outer.file, list[x]);
      return it.isValue() && scope.contains(it.scope());
    });
  } else {
    holds = false;
  }
  let holds2 = holds;
  if (!holds2) {
    const all = referenceList(symbol.file).unresolvedNamed(symbol.file.atoms.intern(name));
    const list = referenceList(symbol.file).all.all();
    holds2 = all.some(x => {
      const it = new Reference(symbol.file, list[x]);
      return it.isValue() && scope.contains(it.scope());
    });
  }
  return holds2;
}

/**
 * oxlint's `Symbol.rename` to the name from `get_unused_name`: a `_` prefix, plus a number suffix if that name is
 * taken.
 */
function oxlintRename(fixer: File, variable: CollectUnusedVariablesVariablesVariable): Pinned<Vec<Pinned<Fix>>> | null {
  "use cold";
  const symbol = variable.symbol;
  const name = pinned(concat(letters("_"), variable.getName().bytes()));
  const len = name.length;
  let number: u32 = 0;
  while (symbol.scope().getBytes(name.bytes()) !== null || oxlintWouldCapture(symbol, name.bytes())) {
    name.truncate(len);
    name.addText(String(number));
    number = (number + 1) >>> 0;
  }
  const variableClass = variable.class_;
  const own: Declaration | null = variableClass !== null ? { kind: DeclarationTag.Class, value: variableClass } : null;
  let declarations: Lasting<Declaration[]> | null;
  if (own === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  } else {
    declarations = null;
  }
  const all: Lasting<Declaration[]> = own !== null ? [own] : [];
  const declarations2: Lasting<Lasting<Declaration[]>[]> = declarations !== null ? [declarations] : [];
  const class2 = variable.class_;
  const own2: Declaration | null = class2 !== null ? { kind: DeclarationTag.Class, value: class2 } : null;
  let declarations3: Lasting<Declaration[]> | null;
  if (own2 === null) {
    const self = variable.symbol;
    const file = self.file;
    const variable2 = self.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    declarations3 = mappedList<Decl, Declaration>(decls, item => newDeclaration(file, item)).all();
  } else {
    declarations3 = null;
  }
  const declarations4: Lasting<Declaration[]> = own2 !== null ? [own2] : [];
  const declarations5: Lasting<Lasting<Declaration[]>[]> = declarations3 !== null ? [declarations3] : [];
  let semanticDeclaration: Declaration | null = null;
  outer: {
    for (const item of declarations4) {
      semanticDeclaration = item;
      break outer;
    }
    for (const part of declarations5) {
      for (const item of part) {
        if (!isDefinition(item)) continue;
        semanticDeclaration = item;
        break outer;
      }
    }
  }
  if (semanticDeclaration === null) return null;
  const span = declarationNameSpan(semanticDeclaration);
  if (span === null) return null;
  const nameSpans = pinned(vecOf([span]));
  // For oxc a declaration's initialization isn't a reference, and neither is the `a` in `a is T`.
  const isClass = tsScopeCollectUnusedVariablesIsClass(variable.symbol);
  const ofVariable = referenceList(variable.symbol.file).ofVariable(variable.symbol.index);
  const list = referenceList(variable.symbol.file).all.all();
  for (const item of ofVariable) {
    const it = new Reference(variable.symbol.file, list[item]);
    if (!(!isClass || variable.hasReferenceAt(it.ident().start))) continue;
    if (!!it.isInit()) continue;
    const node = it.node();
    if (!!(node.kind === NodeKind.Type && node.value.tag() === TypeTag.Predicate)) continue;
    nameSpans.push(it.span());
  }
  nameSpans.dedup((x, y) => x.equals(y));
  return mappedList<Span, Pinned<Fix>>(nameSpans.all(), item => fixerReplace(fixer, item, name.bytes()));
}

/** oxlint's `delete_from_list`, for a declarator that's one of several. */
function oxlintRemoveDeclarator(fixer: File, declarator: VarDecl): Pinned<Fix> | null {
  let removed = declarator.span();
  const before = tokenBefore(fixer, removed);
  const before2 = before !== null && before.isPunctuator(",") ? before : null;
  const after = tokenAfter(fixer, removed);
  const after2 = after !== null && after.isPunctuator(",") ? after : null;
  if (before2 !== null) {
    const before = tokenBefore(fixer, before2);
    if (before === null) return null;
    removed = removed.withStart(before.raw.end);
  }
  if (after2 !== null) {
    const after = tokenAfter(fixer, after2);
    if (after === null) return null;
    removed = removed.withEnd(after.raw.start);
  }
  return pinned(fixerReplace(fixer, removed, before2 !== null && after2 !== null ? ", " : ""));
}
