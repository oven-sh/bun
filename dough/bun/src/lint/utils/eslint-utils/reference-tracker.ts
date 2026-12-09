"use on demand";
"use among threads";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Records, swapRecords } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import {
  ExportSpec,
  ExprExpr as Expr,
  ExprKindTag,
  ImportSpec,
  NodeKind,
  Reference,
  body,
  nodeAsExpr,
  nodeFromAstStmtStmt,
  nodeFromDeclExportSpec,
  nodeFromDeclImportSpec,
  nodeFromExprExpr,
  nodeSpan,
  referenceList,
  topLevelScope,
} from "../../../ahead.ts";
import type { Call } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import type { Node } from "../../ast/walk.ts";
import { global } from "../../linter/globals/index.ts";
import type { File } from "../../runner.ts";
import type { SemanticSymbol } from "../../semantic/index.ts";
import { findName } from "../../source.ts";
import type { Span } from "../../span.ts";
import { findVariableOf } from "./find-variable.ts";
import { getPropertyName, propertyNameOfKey } from "./get-property-name.ts";
import { getStringIfConstant } from "./get-string-if-constant.ts";
import {
  type Target,
  TargetKindTag,
  TargetTag,
  isSequenceRoot,
  targetElements,
  targetKind as utilsEstreeCompatTargetKind,
} from "../estree-compat.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp } from "../../../sema/hir.ts";

export abstract class Trace {
  abstract info(a: ReferenceKind): u16 | null;
  abstract isEsm(): boolean;
  abstract member(a: usize): [string, Trace] | null;
  abstract get(a: Bytes): [string, Trace] | null;
}

export class TraceMapAsTrace extends Trace {
  constructor(readonly it: Gc<Ref<TraceMap>>) {
    super();
  }

  info(a: ReferenceKind): u16 | null {
    return this.it.value.info(a);
  }

  isEsm(): boolean {
    return this.it.value.esm;
  }

  member(a: usize): [string, Trace] | null {
    return this.it.value.member(a);
  }

  get(a: Bytes): [string, Trace] | null {
    return this.it.value.get(a);
  }
}

function equalsVariable(variable: Variable, variable2: Variable): boolean {
  switch (variable.kind) {
    case VariableKind.Symbol:
      return variable2.kind === VariableKind.Symbol && variable.value.eq(variable2.value);
    case VariableKind.Global:
      return variable2.kind === VariableKind.Global && variable.value.eq2(variable2.value);
  }
}

/** `[ESM]: true`: the module is an ES module, whose `default` export isn't the module itself. */
export function isEsm<Self>(self: Self): boolean {
  return false;
}

/** `[ESM]: true`: the module is an ES module, whose `default` export isn't the module itself. */
export function isEsm_NoCwdDependentPathFileSystem(): boolean {
  return false;
}

/**
 * eslint-utils' `TraceMap`. If upstream has `true` at `[READ]`, `[CALL]` and `[CONSTRUCT]`, `T` is `()`.
 *
 * It can be a constant:
 * ```ignore
 * // { Object: { assign: { [CALL]: true } }, RegExp: { [CALL]: true, [CONSTRUCT]: true } }
 * const MAP: TraceMap<'static, ()> = TraceMap::new(&[
 *     ("Object", TraceMap::new(&[("assign", TraceMap::EMPTY.call(()))])),
 *     ("RegExp", TraceMap::EMPTY.call(()).construct(())),
 * ]);
 * ```
 * or be built from options:
 * ```ignore
 * let members: Vec<_> = names.iter().map(|name| (name.as_str(), TraceMap::EMPTY.call(()))).collect();
 * let map = TraceMap::new(&members);
 * ```
 */
export class TraceMap implements Value {
  constructor(
    /** `[READ]` */
    readonly read: true | null,
    /** `[CALL]` */
    readonly call: true | null,
    /** `[CONSTRUCT]` */
    readonly construct: true | null,
    /** `[ESM]: true`: the module is an ES module, whose `default` export isn't the module itself. */
    readonly esm: boolean,
    /** The properties, by name. */
    readonly members: Lasting<[string, TraceMap][]>,
  ) {}

  static new(members: Lasting<[string, TraceMap][]>): TraceMap {
    return new TraceMap(/* read */ null, /* call */ null, /* construct */ null, /* esm */ false, members);
  }

  /** `[READ]: info` */
  withRead(info: true): TraceMap {
    "use inline";
    return new TraceMap(/* read */ info, this.call, this.construct, this.esm, this.members);
  }

  /** `[CALL]: info` */
  withCall(info: true): TraceMap {
    "use inline";
    return new TraceMap(this.read, /* call */ info, this.construct, this.esm, this.members);
  }

  /** `[CONSTRUCT]: info` */
  withConstruct(info: true): TraceMap {
    "use inline";
    return new TraceMap(this.read, this.call, /* construct */ info, this.esm, this.members);
  }

  info(kind: ReferenceKind): u16 | null {
    "use inline";
    let info: true | null;
    switch (kind) {
      case ReferenceKind.Read:
        info = this.read;
        break;
      case ReferenceKind.Call:
        info = this.call;
        break;
      default:
        info = this.construct;
        break;
    }
    return info !== null ? 0 : null;
  }

  member(index: usize): [string, Trace] | null {
    "use inline";
    if (index >= this.members.length) return null;
    const [name, map] = this.members[index];
    return [name, new TraceMapAsTrace(boxed(map))];
  }

  get(name: Bytes): [string, Trace] | null {
    const result = this.members.find(item => isText(name, item[0])) ?? null;
    if (result === null) return null;
    const [name2, map] = result;
    return [name2, new TraceMapAsTrace(boxed(map))];
  }
}

export const TRACE_MAP_EMPTY_Unit: TraceMap = TraceMap.new([]);

/** eslint-utils' `READ`, `CALL` and `CONSTRUCT`, as the `type` of a tracked reference. */
export const enum ReferenceKind {
  Read,
  Call,
  Construct,
}

/** eslint-utils' `TrackedReferences`: one use of something that a `TraceMap` lists. */
export class TrackedReference implements Value {
  constructor(
    /**
     * - `Call`, `Construct`: the call or the `new` expression.
     * - `Read`: the identifier or the member access. In a destructuring pattern, the `PatProp` or the `Prop`. For a
     *   module, the `require()` call, the import's or export's `Stmt`, the `ImportSpec` or the `ExportSpec`.
     *
     * Where upstream has an identifier that isn't a node here, this is the node that contains the identifier, and
     * `span` is the identifier's span: the import's `Stmt` for the `ImportDefaultSpecifier`, `Reference.node` for a
     * name in a type.
     */
    public node: Node,
    /** The span of the node that upstream reports. */
    public span: Span,
    /** The names in the trace map that lead here: `["Object", "assign"]`. */
    readonly path: Inline<Pinned<Vec<string>>>,
    public kind: ReferenceKind,
    /** `Trace.info` */
    public info: u16,
  ) {}

  moved(): TrackedReference {
    return new TrackedReference(this.node, this.span, this.path.moved(), this.kind, this.info);
  }

  become(this: Pinned<TrackedReference>, other: TrackedReference): void {
    this.node = other.node;
    this.span = other.span;
    this.path.become(other.path);
    this.kind = other.kind;
    this.info = other.info;
  }

  /** `node`, if it's an expression. */
  expr(this: Pinned<TrackedReference>): Expr | null {
    "use inline";
    return nodeAsExpr(this.node);
  }

  /** The callee and the arguments, if `kind` is `Call` or `Construct`. */
  getCall(this: Pinned<TrackedReference>): Call | null {
    const expr = this.expr();
    if (expr === null) return null;
    return expr.asCallOrNew();
  }
}

/**
 * eslint-utils' `ReferenceTrackerOptions["mode"]`: how to interpret an `import` of a CommonJS module, which is one
 * whose trace map has no `[ESM]`.
 */
export const enum Mode {
  /** The module is the `default` export. */
  Strict,
  /** Its properties are also named exports. */
  Legacy,
}

/**
 * eslint-utils' `ReferenceTracker`: finds the uses of global variables and modules, through aliases, destructuring and
 * the global object.
 *
 * `new ReferenceTracker(sourceCode.getScope(program))` is `ReferenceTracker.new(file)`.
 */
export class ReferenceTracker implements Value {
  constructor(
    readonly file: File,
    readonly mode: Mode,
  ) {}

  static new(file: File): ReferenceTracker {
    return new ReferenceTracker(file, Mode.Strict);
  }

  /** The `mode` option. */
  withMode(mode: Mode): ReferenceTracker {
    return new ReferenceTracker(this.file, mode);
  }

  walk(): Walk {
    "use inline";
    return new Walk(this.file, new Vec<Variable>(64), new Records<TrackedReference>());
  }

  /**
   * eslint-utils' `iterateGlobalReferences`: the uses of the global variables listed as `map`'s members, directly or
   * as properties of the global object. It skips a variable that the file declares or assigns to, and one that isn't
   * configured to exist.
   */
  iterateGlobalReferences(map: Trace): Records<TrackedReference> {
    const walk = pinned(this.walk());
    for (let i = 0; ; i++) {
      const mapMember = map.member(i);
      if (mapMember === null) break;
      const [name, member] = mapMember;
      const variable = walk.unmodifiedGlobal(name);
      if (variable !== null) walk.variableReferences(variable, vecOf([name]), { kind: ViewKind.Map, value: member }, true);
    }
    for (const name of [GLOBAL_OBJECT_NAMES[0], GLOBAL_OBJECT_NAMES[1], GLOBAL_OBJECT_NAMES[2], GLOBAL_OBJECT_NAMES[3]] as const) {
      const variable = walk.unmodifiedGlobal(name);
      if (variable !== null) walk.variableReferences(variable, new Vec<string>(64), { kind: ViewKind.Map, value: map }, false);
    }
    return walk.found.moved();
  }

  /**
   * eslint-utils' `iterateCjsReferences`: the uses of the modules listed as `map`'s members, where they're loaded
   * with `require()`.
   */
  iterateCjsReferences(map: Trace): Records<TrackedReference> {
    const walk = pinned(this.walk());
    for (const item of this.iterateGlobalReferences(new TraceMapAsTrace(boxed(REQUIRE))).all()) {
      const node = item.expr();
      const call = item.getCall();
      if (!(node !== null && call !== null)) continue;
      const expr = call.args().first(Expr);
      const key = expr !== null ? getStringIfConstant(expr, null) : null;
      if (key === null) continue;
      const trace = map.get(cowDeref_U8s(key));
      if (trace === null) continue;
      const [traceKey, module] = trace;
      const path = pinned(vecOf([traceKey]));
      walk.report(nodeFromExprExpr(node), path, ReferenceKind.Read, { kind: ViewKind.Map, value: module });
      walk.propertyReferences(node, path, { kind: ViewKind.Map, value: module });
    }
    return walk.found.moved();
  }

  /**
   * eslint-utils' `iterateEsmReferences`: the uses of the modules listed as `map`'s members, where they're loaded
   * with `import` or `export .. from`.
   */
  iterateEsmReferences(map: Trace): Records<TrackedReference> {
    const walk = pinned(this.walk());
    for (const statement of body(this.file).each(Stmt)) {
      const kind = statement.kind();
      let specifier: Name | null;
      switch (kind.kind) {
        case StmtKindTag.Import:
          specifier = kind.value.spec();
          break;
        case StmtKindTag.ExportNamed:
          specifier = kind.value.spec();
          break;
        case StmtKindTag.ExportStar: {
          const spec = kind.spec;
          specifier = spec;
          break;
        }
        default:
          specifier = null;
      }
      const trace = specifier !== null ? map.get(specifier.bytes()) : null;
      if (trace === null) continue;
      const [key, module] = trace;
      const path = pinned(vecOf([key]));
      walk.report(nodeFromAstStmtStmt(statement), path, ReferenceKind.Read, { kind: ViewKind.Map, value: module });
      const isEsm = module.isEsm();
      const mode = this.mode;
      const view: ReferenceTrackerView = isEsm
        ? { kind: ViewKind.Map, value: module }
        : !isEsm && mode === Mode.Legacy
          ? { kind: ViewKind.DefaultAndMembers, value: module }
          : { kind: ViewKind.Default, value: module };
      const first = walk.found.length;
      const statementKind = statement.kind();
      switch (statementKind.kind) {
        case StmtKindTag.ExportStar:
          for (let i = 0; ; i++) {
            const moduleMember = module.member(i);
            if (moduleMember === null) break;
            const [name, member] = moduleMember;
            walk.report(nodeFromAstStmtStmt(statement), referenceTrackerWith(path, name), ReferenceKind.Read, {
              kind: ViewKind.Map,
              value: member,
            });
          }
          continue;
        case StmtKindTag.Import: {
          const import_ = statementKind.value;
          const scope = topLevelScope(this.file);
          const local = import_.default();
          if (local !== null) {
            const view2: [string, ReferenceTrackerView] | null = viewGet(view, letters("default"));
            if (view2 !== null) {
              const [name, next] = view2;
              const path2 = pinned(referenceTrackerWith(path, name));
              walk.reportAt(nodeFromAstStmtStmt(statement), local.span(), path2, next);
              const scopeName = scope.getName(local.name);
              if (scopeName !== null) {
                const variable: Variable = { kind: VariableKind.Symbol, value: scopeName };
                walk.variableReferences(variable, path2, next, false);
              }
            }
          }
          const local2 = import_.namespace();
          if (local2 !== null) {
            const name = scope.getName(local2.name);
            if (name !== null) {
              const variable: Variable = { kind: VariableKind.Symbol, value: name };
              walk.variableReferences(variable, path, view, false);
            }
          }
          for (const named of import_.named().each(ImportSpec)) {
            const view2 = viewGet(view, named.imported().bytes());
            if (view2 === null) continue;
            const [name, next] = view2;
            const path2 = pinned(referenceTrackerWith(path, name));
            walk.report(nodeFromDeclImportSpec(named), path2, ReferenceKind.Read, next);
            const scopeName = scope.getName(named.local().name);
            if (scopeName !== null) {
              const variable: Variable = { kind: VariableKind.Symbol, value: scopeName };
              walk.variableReferences(variable, path2, next, false);
            }
          }
          break;
        }
        case StmtKindTag.ExportNamed: {
          const export_ = statementKind.value;
          for (const item of export_.items().each(ExportSpec)) {
            const view2 = viewGet(view, item.local().bytes());
            if (view2 !== null) {
              const [name, next] = view2;
              walk.report(nodeFromDeclExportSpec(item), referenceTrackerWith(path, name), ReferenceKind.Read, next);
            }
          }
          break;
        }
      }
      if (!module.isEsm()) {
        // The `default` that represents the module itself isn't part of the path.
        let at: usize = 0;
        const list = walk.found;
        let kept = 0;
        for (let i = 0; i < list.length; i++) {
          const found = list.room[i];
          at++;
          let holds: boolean;
          if (at <= first) {
            holds = true;
          } else {
            if (1 < found.path.length && found.path.room[1] === "default") found.path.remove(1);
            holds = found.path.length >= 2 || found.kind !== ReferenceKind.Read;
          }
          if (holds) swapRecords(list.room, kept++, i);
        }
        list.length = kept;
      }
    }
    return walk.found.moved();
  }

  /** eslint-utils' `iteratePropertyReferences`: the uses of `expr`'s value that `map` lists. */
  iteratePropertyReferences(expr: Expr, map: Trace): Records<TrackedReference> {
    const walk = pinned(this.walk());
    walk.propertyReferences(expr, new Vec<string>(64), { kind: ViewKind.Map, value: map });
    return walk.found.moved();
  }
}

/** The default of the `globalObjectNames` option. */
const GLOBAL_OBJECT_NAMES: [string, string, string, string] = ["global", "globalThis", "self", "window"];

/** A trace map, or the shape `import` gives a CommonJS module's trace map. */
const enum ViewKind {
  Map,
  /** `{ default: map }` */
  Default,
  /** `{ default: map, ...map }` */
  DefaultAndMembers,
}
type ReferenceTrackerView =
  | { readonly kind: ViewKind.Map; readonly value: Trace }
  | { readonly kind: ViewKind.Default; readonly value: Trace }
  | { readonly kind: ViewKind.DefaultAndMembers; readonly value: Trace };

/** The value at `[READ]`, `[CALL]` or `[CONSTRUCT]`. */
function viewInfo(self: ReferenceTrackerView, kind: ReferenceKind): u16 | null {
  "use inline";
  if (self.kind === ViewKind.Map || self.kind === ViewKind.DefaultAndMembers) return self.value.info(kind);
  return null;
}

function viewGet(self: ReferenceTrackerView, name: Bytes): [string, ReferenceTrackerView] | null {
  switch (self.kind) {
    case ViewKind.Map: {
      const map = self.value;
      const trace = map.get(name);
      return trace !== null ? [trace[0], { kind: ViewKind.Map, value: trace[1] }] : null;
    }
    case ViewKind.Default: {
      const map = self.value;
      return isText(name, "default") ? ["default", { kind: ViewKind.Map, value: map }] : null;
    }
    case ViewKind.DefaultAndMembers: {
      const map = self.value;
      const trace = map.get(name);
      return trace !== null
        ? [trace[0], { kind: ViewKind.Map, value: trace[1] }]
        : isText(name, "default")
          ? ["default", { kind: ViewKind.Map, value: map }]
          : null;
    }
  }
}

/** ESLint's `Variable`. */
const enum VariableKind {
  Symbol,
  /** A variable that the file doesn't declare. */
  Global,
}
type Variable =
  { readonly kind: VariableKind.Symbol; readonly value: SemanticSymbol } | { readonly kind: VariableKind.Global; readonly value: Name };

function referenceTrackerWith(path: Pinned<Vec<string>>, name: string): Vec<string> {
  "use inline";
  const path2 = pinned(path.clone());
  path2.push(name);
  return path2.moved();
}

class Walk implements Value {
  constructor(
    readonly file: File,
    /** The variables whose references are being followed. */
    readonly variables: Inline<Pinned<Vec<Variable>>>,
    readonly found: Inline<Pinned<Records<TrackedReference>>>,
  ) {}

  /** Reports at `span` that `node` reads the value `map` describes, if `map` has a `[READ]`. */
  reportAt(this: Pinned<Walk>, node: Node, span: Span, path: Pinned<Vec<string>>, map: ReferenceTrackerView): void {
    const info = viewInfo(map, ReferenceKind.Read);
    if (info !== null) this.found.push(new TrackedReference(node, span, path.clone(), ReferenceKind.Read, info));
  }

  /** Reports `node`, if `map` lists this kind of use. */
  report(this: Pinned<Walk>, node: Node, path: Pinned<Vec<string>>, kind: ReferenceKind, map: ReferenceTrackerView): void {
    const info = viewInfo(map, kind);
    if (info !== null) this.found.push(new TrackedReference(node, nodeSpan(node), path.clone(), kind, info));
  }

  /**
   * The global variable `name`, unless upstream's `isModifiedGlobal` is true for it. Also `null` if nothing refers
   * to it.
   */
  unmodifiedGlobal(this: Pinned<Walk>, name: string): Variable | null {
    if (findName(this.file, name) === null) return null;
    const all = referenceList(this.file).unresolvedNamed(this.file.atoms.intern(bytesNear(name)));
    const list = referenceList(this.file).all.all();
    let references = mappedList<u32, Reference>(all, item => new Reference(this.file, list[item])).all();
    const left = references;
    if (left.length > 0) references = subarray(left, 1);
    if (left.length === 0) return null;
    const first = left[0];
    let isModified = first.isWrite();
    if (!isModified) {
      let found: boolean = false;
      for (;;) {
        const left = references;
        if (left.length === 0) break;
        references = subarray(left, 1);
        if (left[0].isWrite()) {
          found = true;
          break;
        }
      }
      isModified = found;
    }
    return !isModified && global(this.file, bytesNear(name)) !== null ? { kind: VariableKind.Global, value: first.getName() } : null;
  }

  /** Upstream's `_iterateVariableReferences`. */
  variableReferences(
    this: Pinned<Walk>,
    variable: Variable,
    path: Pinned<Vec<string>>,
    map: ReferenceTrackerView,
    shouldReport: boolean,
  ): void {
    if (this.variables.all().some(other => equalsVariable(other, variable))) return;
    this.variables.push(variable);
    let references: Pinned<Vec<Reference>>;
    if (variable.kind === VariableKind.Symbol) {
      const symbol = variable.value;
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      references = mappedList<u32, Reference>(all, item => new Reference(symbol.file, list[item]));
    } else {
      const name = variable.value;
      const name2 = name.bytes();
      const all = referenceList(this.file).unresolvedNamed(this.file.atoms.intern(name2));
      const list = referenceList(this.file).all.all();
      references = mappedList<u32, Reference>(all, item => new Reference(this.file, list[item]));
    }
    for (const reference of references.all()) {
      if (!reference.isRead()) continue;
      if (shouldReport) this.reportAt(reference.node(), reference.span(), path, map);
      const identifier = reference.expr();
      if (identifier !== null) this.propertyReferences(identifier, path, map);
    }
    if (this.variables.length > 0) this.variables.pop();
  }

  /** Upstream's `_iteratePropertyReferences`. */
  propertyReferences(this: Pinned<Walk>, root: Expr, path: Pinned<Vec<string>>, map: ReferenceTrackerView): void {
    let node = root;
    for (;;) {
      const parent = passThroughParent(node);
      if (parent === null) break;
      node = parent;
    }
    const parent = node.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        switch (kind.kind) {
          case ExprKindTag.Dot:
            if (kind.obj.eq2(node) && isMemberExpression(parent2)) {
              const cow = getPropertyName(parent2, null);
              const view = cow !== null ? viewGet(map, cowDeref_U8s(cow)) : null;
              if (view === null) return;
              const [name, next] = view;
              const path2 = pinned(referenceTrackerWith(path, name));
              this.report(nodeFromExprExpr(parent2), path2, ReferenceKind.Read, next);
              this.propertyReferences(parent2, path2, next);
              return;
            }
            break;
          case ExprKindTag.Index:
            if (kind.obj.eq2(node) && isMemberExpression(parent2)) {
              const cow = getPropertyName(parent2, null);
              const view = cow !== null ? viewGet(map, cowDeref_U8s(cow)) : null;
              if (view === null) return;
              const [name, next] = view;
              const path2 = pinned(referenceTrackerWith(path, name));
              this.report(nodeFromExprExpr(parent2), path2, ReferenceKind.Read, next);
              this.propertyReferences(parent2, path2, next);
              return;
            }
            break;
          case ExprKindTag.Call: {
            const call = kind.value;
            if (call.callee().eq2(node)) {
              this.report(nodeFromExprExpr(parent2), path, ReferenceKind.Call, map);
              return;
            }
            break;
          }
          case ExprKindTag.New: {
            const call = kind.value;
            if (call.callee().eq2(node)) {
              this.report(nodeFromExprExpr(parent2), path, ReferenceKind.Construct, map);
              return;
            }
            break;
          }
          case ExprKindTag.Assign: {
            const target = kind.target;
            if (kind.value.eq2(node)) {
              // Also the default value in a destructuring assignment, which isn't followed any further.
              this.lhsReferences({ kind: TargetTag.Expr, value: target }, path, map);
              this.propertyReferences(parent2, path, map);
              return;
            }
            break;
          }
        }
        return;
      }
      case NodeKind.VarDecl: {
        const declaration = parent.value;
        this.lhsReferences({ kind: TargetTag.Pat, value: declaration.pat() }, path, map);
        return;
      }
      case NodeKind.Param: {
        const param = parent.value;
        if (param.default()?.eq2(node) === true) {
          this.lhsReferences({ kind: TargetTag.Pat, value: param.pat() }, path, map);
          return;
        }
        break;
      }
      case NodeKind.PatProp: {
        const prop = parent.value;
        if (prop.default()?.eq2(node) === true) {
          this.lhsReferences({ kind: TargetTag.Pat, value: prop.value() }, path, map);
          return;
        }
        break;
      }
      case NodeKind.PatElem: {
        const element = parent.value;
        const pat = element.pat();
        if (pat !== null) {
          this.lhsReferences({ kind: TargetTag.Pat, value: pat }, path, map);
          return;
        }
        return;
      }
    }
  }

  /** Upstream's `_iterateLhsReferences`. */
  lhsReferences(this: Pinned<Walk>, pattern: Target, path: Pinned<Vec<string>>, map: ReferenceTrackerView): void {
    const targetKind = utilsEstreeCompatTargetKind(pattern);
    switch (targetKind.kind) {
      case TargetKindTag.Ident: {
        const name = targetKind.value;
        const symbol = pattern.kind === TargetTag.Pat ? pattern.value.symbol() : findVariableOf(pattern.value);
        let variable: Variable;
        if (symbol !== null) variable = { kind: VariableKind.Symbol, value: symbol };
        else if (symbol === null && global(this.file, name.bytes()) !== null) variable = { kind: VariableKind.Global, value: name };
        else return;
        this.variableReferences(variable, path, map, false);
        return;
      }
      case TargetKindTag.Object:
        for (const property of targetElements(pattern).all()) {
          const key = property.key;
          const cow = key !== null ? propertyNameOfKey(key, null) : null;
          const view = cow !== null ? viewGet(map, cowDeref_U8s(cow)) : null;
          if (view === null) continue;
          const [name, next] = view;
          const path2 = pinned(referenceTrackerWith(path, name));
          this.report(property.node, path2, ReferenceKind.Read, next);
          const target = property.target;
          if (target !== null) this.lhsReferences(target, path2, next);
        }
        return;
      case TargetKindTag.Array:
      case TargetKindTag.Other:
        return;
    }
  }
}

const REQUIRE: TraceMap = TraceMap.new([["require", TRACE_MAP_EMPTY_Unit.withCall(true)]]);

/** Upstream's `isPassThrough`: returns the parent if it evaluates to `e`'s value, like `a || e` and `c ? a : e`. */
function passThroughParent(e: Expr): Expr | null {
  const parent = nodeAsExpr(e.parent());
  if (parent === null) return null;
  const kind = parent.kind();
  let passes: boolean;
  switch (kind.kind) {
    case ExprKindTag.Cond: {
      const { yes, no } = kind;
      passes = yes.eq2(e) || no.eq2(e);
      break;
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
        passes = true;
        break;
      }
      if (kind.op === BinOp.Comma) {
        passes = kind.right.eq2(e) && isSequenceRoot(parent);
        break;
      }
      passes = false;
      break;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
    case ExprKindTag.Satisfies:
    case ExprKindTag.NonNull:
    case ExprKindTag.Instantiation:
      passes = true;
      break;
    default:
      passes = false;
  }
  return passes ? parent : null;
}

/**
 * True if `member`, a `Dot` or an `Index`, is an ESTree `MemberExpression`, not the `JSXMemberExpression` in `<a.b />`
 * or the `TSQualifiedName` in the type `typeof a.b`.
 */
function isMemberExpression(member: Expr): boolean {
  let whole = member;
  for (;;) {
    const parent = whole.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Dot) {
        whole = parent2;
      } else {
        if (kind.kind === ExprKindTag.Jsx) {
          const jsx = kind.value;
          return jsx.tag()?.eq2(whole) !== true && jsx.closeTag()?.eq2(whole) !== true;
        }
        return true;
      }
    } else {
      if (parent.kind === NodeKind.Type) return parent.value.kind().kind !== TypeKindTag.Typeof;
      return true;
    }
  }
}
