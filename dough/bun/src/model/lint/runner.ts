"use on demand";
import { at4 } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { EMPTY, u64, wrapU64 } from "dough";
import { PAT_TAG_ALL, Pat } from "../../lint/ast/pat.ts";
import { STMT_TAG_ALL, Stmt, type StmtTag } from "../../lint/ast/stmt.ts";
import { TYPE_TAG_ALL, TypeNode, type TypeTag } from "../../lint/ast/ty.ts";
import { Cx, CxBase } from "../../lint/context.ts";
import { everyNumberLiteral, everyStringLiteral } from "../../lint/literal.ts";
import "../../lint/plugins/rules/import-no-import-module-exports.ts";
import "../../lint/react/rules/react-no-this-in-sfc.ts";
import {
  type Meta,
  ON_CASES,
  ON_CLASSES,
  ON_ENUM_MEMBERS,
  ON_EXPORT_SPECS,
  ON_FINISH,
  ON_FUNCS,
  ON_IMPORT_SPECS,
  ON_MEMBERS,
  ON_NUMBER_LITERALS,
  ON_OPTIONAL_CHAINS,
  ON_PARAMS,
  ON_PROPS,
  ON_STRING_LITERALS,
  ON_SYMBOLS,
  ON_TYPE_PARAMS,
  ON_VAR_DECLS,
  type On,
  type Rule,
  nodeTagsIsEmpty,
} from "../../lint/rule.ts";
import {
  CHAINED,
  EXPR_TAGS,
  type File,
  RuleEntry,
  RuleInstance,
  RuleRun,
  type Start,
  eachBit,
  groupedExpr,
  hasAnyOf,
  nodesOf,
} from "../../lint/runner.ts";
import { SemanticSymbol, variables } from "../../lint/semantic/index.ts";
import { Variables } from "../../lint/semantic/variables.ts";
import type { Node } from "../../lint/ast/walk.ts";
import type { Json } from "../../sema/json.ts";
import type { ExprTag } from "../../sema/hir.ts";

const EXPR_TAGS_AT_HAND: Inline<Lasting<ExprTag[]>, 38> = EXPR_TAGS.slice();
const STMT_STMT_TAG_ALL_AT_HAND: Inline<Lasting<StmtTag[]>, 31> = STMT_TAG_ALL.slice();
const TY_TYPE_TAG_ALL_AT_HAND: Inline<Lasting<TypeTag[]>, 27> = TYPE_TAG_ALL.slice();

class Later<R extends Rule, C> extends RuleRun {
  constructor(
    readonly rule: R,
    on: Pinned<On>,
    readonly cx: Inline<Pinned<C>>,
  ) {
    super(on.enter, on.exit, on.has(ON_FINISH));
  }

  onEnter(node: Node): void {
    const { rule } = this;
    if ("enter" in rule) rule.enter!(node, this.cx);
  }

  onExit(node: Node): void {
    const { rule } = this;
    if ("exit" in rule) rule.exit!(node, this.cx);
  }

  finish(): void {
    const { rule } = this;
    if ("finish" in rule) {
      if (this.finishes) rule.finish!(this.cx);
    }
  }
}

function run<R extends Rule, U>(rule: R, state: U, meta: Pinned<Meta>, on: Pinned<On>, start: Start): RuleRun | null {
  "use inline";
  const cx = pinned(new Cx<R, U>(state, new CxBase(start.file, meta, start.rule, start.severity, /* oxlintRuleMessages */ null)));
  callUnordered<R, Pinned<Cx<R, U>>>(rule, start.file, on, cx);
  return on.hasLater() ? new Later<R, Cx<R, U>>(rule, on, cx.moved()) : null;
}

type RuleClass<R> = (abstract new (...given: never) => unknown) & {
  readonly META: Pinned<Meta>;
  readonly ON: Pinned<On>;
  "new"(options: Lasting<Json[]>): R;
};

type Validate = ((options: Lasting<Json[]>) => void) | null;

class PlainInstance<R extends Rule & { start(file: File): U | null }, U> extends RuleInstance {
  constructor(
    entry: RuleEntry,
    number: u16,
    readonly rule: R,
  ) {
    super(entry, number);
  }

  start(start: Start): RuleRun | null {
    const { rule, entry } = this;
    const { file } = start;
    if (entry.meta.requiresTypes && file.types === null) return null;
    const on = "narrow" in rule ? pinned(entry.on.and(rule.narrow!(file))) : entry.on;
    if (!hasAnyOf(file, on)) return null;
    const state: U | null = rule.start(file);
    return state === null ? null : run<R, U>(rule, state, entry.meta, on, start);
  }
}

/** A rule whose `start` returns its state, a `U`, or `null` if the file is nothing to it. */
export class RuleOf<
  Its extends RuleClass<R>,
  U = true,
  R extends Rule & { start(file: File): U | null } = InstanceType<Its> & Rule & { start(file: File): U | null },
> extends RuleEntry {
  constructor(
    readonly its: Its,
    validate: Validate = null,
  ) {
    super(its.META, its.ON, validate);
  }

  build(number: u16, options: Lasting<Json[]>): RuleInstance {
    return new PlainInstance<R, U>(this, number, this.its.new(options));
  }
}

/** The same for a class that is several rules. */
export class RuleMadeBy<R extends Rule & { start(file: File): U | null }, U = true> extends RuleEntry {
  constructor(
    meta: Pinned<Meta>,
    on: Pinned<On>,
    readonly make: (options: Lasting<Json[]>) => R,
  ) {
    super(meta, on, null);
  }

  build(number: u16, options: Lasting<Json[]>): RuleInstance {
    return new PlainInstance<R, U>(this, number, this.make(options));
  }
}

class NullableInstance<R extends Rule & { start(file: File): U | undefined }, U> extends RuleInstance {
  constructor(
    entry: RuleEntry,
    number: u16,
    readonly rule: R,
  ) {
    super(entry, number);
  }

  start(start: Start): RuleRun | null {
    const { rule, entry } = this;
    const { file } = start;
    if (entry.meta.requiresTypes && file.types === null) return null;
    const on = "narrow" in rule ? pinned(entry.on.and(rule.narrow!(file))) : entry.on;
    if (!hasAnyOf(file, on)) return null;
    const state: U | undefined = rule.start(file);
    return state === undefined ? null : run<R, U>(rule, state, entry.meta, on, start);
  }
}

/** A rule whose state can be `null`: `start` declines with `undefined`. */
export class RuleOfNullable<
  Its extends RuleClass<R>,
  U,
  R extends Rule & { start(file: File): U | undefined } = InstanceType<Its> & Rule & { start(file: File): U | undefined },
> extends RuleEntry {
  constructor(
    readonly its: Its,
    validate: Validate = null,
  ) {
    super(its.META, its.ON, validate);
  }

  build(number: u16, options: Lasting<Json[]>): RuleInstance {
    return new NullableInstance<R, U>(this, number, this.its.new(options));
  }
}

class OptionalInstance<R extends Rule & { start(file: File): U | Empty }, U> extends RuleInstance {
  constructor(
    entry: RuleEntry,
    number: u16,
    readonly rule: R,
  ) {
    super(entry, number);
  }

  start(start: Start): RuleRun | null {
    const { rule, entry } = this;
    const { file } = start;
    if (entry.meta.requiresTypes && file.types === null) return null;
    const on = "narrow" in rule ? pinned(entry.on.and(rule.narrow!(file))) : entry.on;
    if (!hasAnyOf(file, on)) return null;
    const state: U | Empty = rule.start(file);
    return state === EMPTY ? null : run<R, U>(rule, state as U, entry.meta, on, start);
  }
}

/** A rule whose state can be `null` or `undefined`: `start` declines with `EMPTY`. */
export class RuleOfOptional<
  Its extends RuleClass<R>,
  U,
  R extends Rule & { start(file: File): U | Empty } = InstanceType<Its> & Rule & { start(file: File): U | Empty },
> extends RuleEntry {
  constructor(
    readonly its: Its,
    validate: Validate = null,
  ) {
    super(its.META, its.ON, validate);
  }

  build(number: u16, options: Lasting<Json[]>): RuleInstance {
    return new OptionalInstance<R, U>(this, number, this.its.new(options));
  }
}

function callUnordered<R extends Rule, C>(rule: R, file: File, on: Pinned<On>, cx: C): void {
  if ("onExpr" in rule) {
    const calls = on.callNameGroups();
    const members = on.memberNameGroups();
    const named: u64 = wrapU64(calls[3] << 20n) | wrapU64(members[3] << 18n);
    const mayHaveNames = named !== 0n && file.mayHaveNamesOf(on);
    eachBit(on.exprs | named, (kind: usize): void => {
      const groups: [u64, u64, u64, u64] = kind === 20 ? calls : members;
      const found: Pinned<Vec<u32>> | null =
        (named & wrapU64(1n << u64(kind))) !== 0n ? file.named(EXPR_TAGS_AT_HAND[kind], groups, mayHaveNames) : null;
      const all: Lasting<u32[]> = found !== null ? found.all() : file.exprsOf(EXPR_TAGS_AT_HAND[kind]);
      for (const id of all) rule.onExpr!(groupedExpr(file, id), cx);
      if (found !== null) {
        file.lazy.byKind.spare.become(found);
        return;
      }
    });
  }
  if ("onOptionalChain" in rule) {
    if (on.has(ON_OPTIONAL_CHAINS)) {
      for (const kind of [CHAINED[0], CHAINED[1], CHAINED[2]] as const) {
        for (const id of file.chainedExprsOf(kind)) rule.onOptionalChain!(groupedExpr(file, id), cx);
      }
    }
  }
  if ("onBinary" in rule) {
    eachBit(on.binaries, op => {
      for (const id of file.binariesAt(op)) rule.onBinary!(groupedExpr(file, id), cx);
    });
  }
  if ("onUnary" in rule) {
    eachBit(on.unaries, op => {
      for (const id of file.unariesAt(op)) rule.onUnary!(groupedExpr(file, id), cx);
    });
  }
  if ("onStmt" in rule) {
    eachBit(on.stmts, kind => {
      for (const id of file.stmtsOf(STMT_STMT_TAG_ALL_AT_HAND[kind])) rule.onStmt!(Stmt.fromRaw(file, id), cx);
    });
  }
  if ("onTy" in rule) {
    eachBit(on.types, kind => {
      for (const id of file.typesOf(TY_TYPE_TAG_ALL_AT_HAND[kind])) rule.onTy!(TypeNode.fromRaw(file, id), cx);
    });
  }
  if ("onPat" in rule) {
    eachBit(on.pats, kind => {
      for (const id of file.patsOf(at4(PAT_TAG_ALL, kind))) rule.onPat!(Pat.fromRaw(file, id), cx);
    });
  }
  if ("onFunc" in rule) {
    if (on.has(ON_FUNCS)) {
      file.everyFunc(it => {
        rule.onFunc!(it, cx);
      });
    }
  }
  if ("onClass" in rule) {
    if (on.has(ON_CLASSES)) {
      file.everyClass(it => {
        rule.onClass!(it, cx);
      });
    }
  }
  if ("onMember" in rule) {
    if (on.has(ON_MEMBERS)) {
      file.everyMember(it => {
        rule.onMember!(it, cx);
      });
    }
  }
  if ("onProp" in rule) {
    if (on.has(ON_PROPS)) {
      file.everyProp(it => {
        rule.onProp!(it, cx);
      });
    }
  }
  if ("onParam" in rule) {
    if (on.has(ON_PARAMS)) {
      file.everyParam(it => {
        rule.onParam!(it, cx);
      });
    }
  }
  if ("onTypeParam" in rule) {
    if (on.has(ON_TYPE_PARAMS)) {
      file.everyTypeParam(it => {
        rule.onTypeParam!(it, cx);
      });
    }
  }
  if ("onVarDecl" in rule) {
    if (on.has(ON_VAR_DECLS)) {
      file.everyVarDecl(it => {
        rule.onVarDecl!(it, cx);
      });
    }
  }
  if ("onCase" in rule) {
    if (on.has(ON_CASES)) {
      file.everyCase(it => {
        rule.onCase!(it, cx);
      });
    }
  }
  if ("onEnumMember" in rule) {
    if (on.has(ON_ENUM_MEMBERS)) {
      file.everyEnumMember(it => {
        rule.onEnumMember!(it, cx);
      });
    }
  }
  if ("onImportSpec" in rule) {
    if (on.has(ON_IMPORT_SPECS)) {
      file.everyImportSpec(it => {
        rule.onImportSpec!(it, cx);
      });
    }
  }
  if ("onExportSpec" in rule) {
    if (on.has(ON_EXPORT_SPECS)) {
      file.everyExportSpec(it => {
        rule.onExportSpec!(it, cx);
      });
    }
  }
  if ("onSymbol" in rule) {
    if (on.has(ON_SYMBOLS)) {
      const all = variables(file).list.all();
      for (let symbol = 0; symbol < all.length; symbol++) {
        if (Variables.isImplicit(all[symbol])) continue;
        const symbol2 = SemanticSymbol.at(file, symbol >>> 0);
        rule.onSymbol!(symbol2, cx);
      }
    }
  }
  if ("onStringLiteral" in rule) {
    if (on.has(ON_STRING_LITERALS)) {
      everyStringLiteral(file, it => {
        rule.onStringLiteral!(it, cx);
      });
    }
  }
  if ("onNumberLiteral" in rule) {
    if (on.has(ON_NUMBER_LITERALS)) {
      everyNumberLiteral(file, it => {
        rule.onNumberLiteral!(it, cx);
      });
    }
  }
  if ("onNode" in rule) {
    if (!nodeTagsIsEmpty(on.nodes)) {
      for (const node of nodesOf(file, on.nodes).all()) rule.onNode!(node, cx);
    }
  }
}
