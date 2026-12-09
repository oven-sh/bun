"use on demand";
"use among threads";
import { Buf, concat, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, subarray, swap, u64 } from "dough";
import { splitOnceChar } from "../../../bun-core/string/immutable.ts";
import type { Class, ImportSpec } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { ident, slice } from "../../ast/index.ts";
import type { Name as AstNameName } from "../../ast/name.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getComponentProperties, getPropertyNameNode, nameOfKey, propertyName, propertyNode } from "../util-ast.ts";
import { Pragmas, isEs5Component, isEs6Component } from "../util-component-util.ts";
import { isInObjectPrototype } from "../util-prop-types.ts";
import { getReactVersionFromContext } from "../util-version.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { ExprTag, type Name as SemaHirName, mentionBit } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** One entry of the object that `getDeprecated(pragma)` returns. */
class Deprecated implements Value {
  constructor(
    /** The part of the key before the first `.`. `null` means the pragma, empty means the key has no `.`. */
    readonly object: string | null,
    /** The part after it. */
    readonly property: string,
    readonly version: [u64, u64, u64],
    /** Empty if there is none. If it starts with a `.`, the pragma goes in front. */
    readonly newMethod: string,
    /** Empty if there are none. For a key without a `.`, `CODEMOD` is appended. */
    readonly refs: string,
    /** `mentionBit` of the key's last name. */
    readonly bit: u32,
  ) {}

  static new(object: string, property: string, version: [u64, u64, u64], newMethod: string, refs: string): Deprecated {
    let start: usize = property.length;
    while (start > 0 && property.charCodeAt(start - 1) !== ch(".")) start--;
    const bit = mentionBit(bytesNear(property.slice(start, property.length)));
    return new Deprecated(object, property, version, newMethod, refs, bit);
  }

  static pragmaMember(property: string, version: [u64, u64, u64], newMethod: string): Deprecated {
    "use inline";
    const base = Deprecated.new("", property, version, newMethod, "");
    return new Deprecated(/* object */ null, base.property, base.version, base.newMethod, base.refs, base.bit);
  }

  /** `deprecated[method]` */
  static get(pragma: Bytes, object: Bytes, property: Bytes): Deprecated | null {
    let found: Deprecated | null = null;
    for (let i = 31 - 1; i >= 0; i--) {
      const it = ALL_DEPRECATED_AT_HAND[i];
      if (isText(property, it.property) && isSame(it.object !== null ? bytesNear(it.object) : pragma, object)) {
        found = it;
        break;
      }
    }
    return found;
  }
}

const CREATE_ROOT: string = "https://reactjs.org/link/switch-to-createroot";

/** In upstream's order. If two entries have the same key, the later one wins. */
const ALL_DEPRECATED: Lasting<Deprecated[]> = [
  Deprecated.pragmaMember("renderComponent", [0n, 12n, 0n], ".render"),
  Deprecated.pragmaMember("renderComponentToString", [0n, 12n, 0n], ".renderToString"),
  Deprecated.pragmaMember("renderComponentToStaticMarkup", [0n, 12n, 0n], ".renderToStaticMarkup"),
  Deprecated.pragmaMember("isValidComponent", [0n, 12n, 0n], ".isValidElement"),
  Deprecated.pragmaMember("PropTypes.component", [0n, 12n, 0n], ".PropTypes.element"),
  Deprecated.pragmaMember("PropTypes.renderable", [0n, 12n, 0n], ".PropTypes.node"),
  Deprecated.pragmaMember("isValidClass", [0n, 12n, 0n], ""),
  Deprecated.new("this", "transferPropsTo", [0n, 12n, 0n], "spread operator ({...})", ""),
  Deprecated.pragmaMember("addons.classSet", [0n, 13n, 0n], "the npm module classnames"),
  Deprecated.pragmaMember("addons.cloneWithProps", [0n, 13n, 0n], ".cloneElement"),
  Deprecated.pragmaMember("render", [0n, 14n, 0n], "ReactDOM.render"),
  Deprecated.pragmaMember("unmountComponentAtNode", [0n, 14n, 0n], "ReactDOM.unmountComponentAtNode"),
  Deprecated.pragmaMember("findDOMNode", [0n, 14n, 0n], "ReactDOM.findDOMNode"),
  Deprecated.pragmaMember("renderToString", [0n, 14n, 0n], "ReactDOMServer.renderToString"),
  Deprecated.pragmaMember("renderToStaticMarkup", [0n, 14n, 0n], "ReactDOMServer.renderToStaticMarkup"),
  Deprecated.pragmaMember("addons.LinkedStateMixin", [15n, 0n, 0n], ""),
  Deprecated.new("ReactPerf", "printDOM", [15n, 0n, 0n], "ReactPerf.printOperations", ""),
  Deprecated.new("Perf", "printDOM", [15n, 0n, 0n], "Perf.printOperations", ""),
  Deprecated.new("ReactPerf", "getMeasurementsSummaryMap", [15n, 0n, 0n], "ReactPerf.getWasted", ""),
  Deprecated.new("Perf", "getMeasurementsSummaryMap", [15n, 0n, 0n], "Perf.getWasted", ""),
  Deprecated.pragmaMember("createClass", [15n, 5n, 0n], "the npm module create-react-class"),
  Deprecated.pragmaMember("addons.TestUtils", [15n, 5n, 0n], "ReactDOM.TestUtils"),
  Deprecated.pragmaMember("PropTypes", [15n, 5n, 0n], "the npm module prop-types"),
  Deprecated.pragmaMember("DOM", [15n, 6n, 0n], "the npm module react-dom-factories"),
  Deprecated.new(
    "",
    "componentWillMount",
    [16n, 9n, 0n],
    "UNSAFE_componentWillMount",
    "https://reactjs.org/docs/react-component.html#unsafe_componentwillmount. ",
  ),
  Deprecated.new(
    "",
    "componentWillReceiveProps",
    [16n, 9n, 0n],
    "UNSAFE_componentWillReceiveProps",
    "https://reactjs.org/docs/react-component.html#unsafe_componentwillreceiveprops. ",
  ),
  Deprecated.new(
    "",
    "componentWillUpdate",
    [16n, 9n, 0n],
    "UNSAFE_componentWillUpdate",
    "https://reactjs.org/docs/react-component.html#unsafe_componentwillupdate. ",
  ),
  Deprecated.new("ReactDOM", "render", [18n, 0n, 0n], "createRoot", CREATE_ROOT),
  Deprecated.new("ReactDOM", "hydrate", [18n, 0n, 0n], "hydrateRoot", CREATE_ROOT),
  Deprecated.new("ReactDOM", "unmountComponentAtNode", [18n, 0n, 0n], "root.unmount", CREATE_ROOT),
  Deprecated.new(
    "ReactDOMServer",
    "renderToNodeStream",
    [18n, 0n, 0n],
    "renderToPipeableStream",
    "https://reactjs.org/docs/react-dom-server.html#rendertonodestream",
  ),
];

const ALL_DEPRECATED_AT_HAND: Inline<Lasting<Deprecated[]>, 31> = ALL_DEPRECATED.slice();
const BYTES_23_COMPONENTWILLMOUNT_FOLDED: u32 = mentionBit(letters("#componentWillMount"));
const BYTES_23_COMPONENTWILLRECEIVEPROPS_FOLDED: u32 = mentionBit(letters("#componentWillReceiveProps"));
const BYTES_23_COMPONENTWILLUPDATE_FOLDED: u32 = mentionBit(letters("#componentWillUpdate"));
const BYTES_COMPONENTWILLMOUNT_FOLDED: u32 = mentionBit(letters("componentWillMount"));
const BYTES_COMPONENTWILLRECEIVEPROPS_FOLDED: u32 = mentionBit(letters("componentWillReceiveProps"));
const BYTES_COMPONENTWILLUPDATE_FOLDED: u32 = mentionBit(letters("componentWillUpdate"));
const BYTES_PERF_2_FOLDED: u32 = mentionBit(letters("Perf"));
const BYTES_REACTDOMSERVER_FOLDED: u32 = mentionBit(letters("ReactDOMServer"));
const BYTES_REACTDOM_FOLDED: u32 = mentionBit(letters("ReactDOM"));
const BYTES_REACTPERF_FOLDED: u32 = mentionBit(letters("ReactPerf"));
const BYTES_REACT_ADDONS_PERF_FOLDED: u32 = mentionBit(letters("react-addons-perf"));
const BYTES_REACT_DOM_SERVER_FOLDED: u32 = mentionBit(letters("react-dom/server"));
const BYTES_REACT_DOM_FOLDED: u32 = mentionBit(letters("react-dom"));
const BYTES_REACT_FOLDED: u32 = mentionBit(letters("react"));
const BYTES_REQUIRE_FOLDED: u32 = mentionBit(letters("require"));
const BYTES_TRANSFERPROPSTO_FOLDED: u32 = mentionBit(letters("transferPropsTo"));

/** Disallow usage of deprecated methods. */
export class NoDeprecated implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-deprecated", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Object]).withStmts([StmtTag.Interface]).classes().varDecls().importSpecs();
  }

  static new(given: Lasting<Json[]>): NoDeprecated {
    return new NoDeprecated();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Dot]).varDecls().importSpecs();
    if (mentionsLifeCycleMethods(file)) on = on.withExprs([ExprTag.Object]).classes();
    if (!file.isJs) on = on.withStmts([StmtTag.Interface]).classes();
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    const hasMethods = mentionsLifeCycleMethods(file);
    if (!hasMethods && !ALL_DEPRECATED.some(x => mentionsBit(file, x.bit))) return null;
    const pragmas = Pragmas.new(file);
    // An import from a module named like an `Object.prototype` property is checked as a member of `undefined`,
    // which only matches if that's the pragma.
    if (
      !hasMethods &&
      !ABOUT_REACT.some(x => mentionsBit(file, x)) &&
      !mentionsBit(file, mentionBit(pragmas.pragma)) &&
      !isText(pragmas.pragma, "undefined")
    )
      return null;
    let objects: [AstNameName, AstNameName, AstNameName, AstNameName, AstNameName] = [
      fileNameOf(file, MODULE_NAMES[0]),
      fileNameOf(file, MODULE_NAMES[1]),
      fileNameOf(file, MODULE_NAMES[2]),
      fileNameOf(file, MODULE_NAMES[3]),
      fileNameOf(file, MODULE_NAMES[4]),
    ];
    objects = [fileNameOf(file, isUtf8(pragmas.pragma) ? latin1(pragmas.pragma) : ""), objects[1], objects[2], objects[3], objects[4]];
    return new State(pragmas, objects, null);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const object = e.object();
    if (object === null) {
      // `isES5Component` only applies to an object inside a call.
      const parent = e.parent();
      if (parent.kind === NodeKind.Expr && parent.value.callee() !== null) {
        this.checkLifeCycleMethods({ kind: NodeKind.Expr, value: e }, cx);
      }
      return;
    }
    // The keys have at most three names.
    const object2 = object.object();
    const expr2 = object2 !== null && object.tag() === ExprTag.Dot ? object2 : null;
    const first = expr2 ?? object;
    const name = first.asIdent();
    let canBeDeprecated: boolean;
    if (name !== null) {
      canBeDeprecated =
        name.eq2(cx.state.objects[0]) ||
        name.eq2(cx.state.objects[1]) ||
        name.eq2(cx.state.objects[2]) ||
        name.eq2(cx.state.objects[3]) ||
        name.eq2(cx.state.objects[4]);
    } else {
      canBeDeprecated =
        first.tag() === ExprTag.This && (e.memberName()?.name.is("transferPropsTo") === true || isText(cx.state.pragmas.pragma, "this"));
    }
    if (canBeDeprecated && isMemberExpression(e)) this.checkMemberExpression(e.span(), cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      for (const ty of interface_.extends().each(TypeNode)) this.checkHeritage(ty, cx);
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    for (const ty of class_.implements().each(TypeNode)) this.checkHeritage(ty, cx);
    if (mentionsLifeCycleMethods(cx.base.file)) this.checkLifeCycleMethods({ kind: NodeKind.Class, value: class_ }, cx);
  }

  onVarDecl(node: VarDecl, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const kind = node.pat().kind();
    if (kind.kind !== PatKindTag.Object) return;
    const properties = kind.value;
    const init = node.init();
    const module = init !== null ? moduleRequiredBy(init, cx.state.pragmas.pragma) : null;
    if (module === null) return;
    for (const property of properties.each(PatProp)) {
      const key = property.key();
      const name = key !== null ? nameOfKey(key) : null;
      if (name !== null) this.checkDeprecation(property.span(), module, name, cx);
    }
  }

  onImportSpec(specifier: ImportSpec, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const source = specifier.import().spec().bytes();
    const imported = specifier.imported();
    // `MODULES[source]` also finds `Object.prototype`'s properties, which have no `[0]`.
    const module = moduleName(source) ?? (isInObjectPrototype(source) ? "undefined" : null);
    if (module !== null && !imported.isString()) this.checkDeprecation(specifier.span(), bytesNear(module), imported.bytes(), cx);
  }

  /** `checkDeprecation`, for the method `object.property`, or `property` if `object` is empty. */
  checkDeprecation(at: Span, object: Bytes, property: Bytes, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const file = cx.base.file;
    const pragma = cx.state.pragmas.pragma;
    const deprecated = Deprecated.get(pragma, object, property);
    if (deprecated === null) return;
    if (cx.state.version === null) cx.state.version = getReactVersionFromContext(file);
    const version = cx.state.version;
    const x = version[0];
    const deprecatedX = deprecated.version[0];
    const versionX = version[1];
    const x2 = deprecated.version[1];
    const x3 = version[2];
    const x4 = deprecated.version[2];
    if ((orderOf(x, deprecatedX) || orderOf(versionX, x2) || orderOf(x3, x4)) < 0) return;
    const oldMethod = object.length === 0 ? pinned(Buf.of(property)) : pinned(concat(object, letters("."), property));
    const [major, minor, patch] = deprecated.version;
    const it = deprecated.newMethod;
    const newMethod =
      it === ""
        ? pinned(new Buf())
        : it.startsWith(utf8Of(ch(".")))
          ? pinned(concat(letters(", use "), pragma, bytesNear(it), letters(" instead")))
          : pinned(concat(letters(", use "), bytesNear(it), letters(" instead")));
    const deprecatedIt = deprecated.refs;
    const refs =
      deprecatedIt === ""
        ? pinned(new Buf())
        : object.length === 0
          ? pinned(concat(letters(", see "), bytesNear(deprecatedIt), bytesNear(CODEMOD)))
          : pinned(concat(letters(", see "), bytesNear(deprecatedIt)));
    const gone = pinned(
      cx
        .report(at, DEPRECATED)
        .data("oldMethod", oldMethod)
        .data("version", `${major}.${minor}.${patch}`)
        .data("newMethod", newMethod)
        .data("refs", refs),
    );
    gone.drop();
  }

  /** `MemberExpression(node)` */
  checkMemberExpression(node: Span, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const parts = splitOnceChar(slice(cx.base.file, node), ch("."));
    if (parts !== null) {
      const [object, property] = parts;
      this.checkDeprecation(node, object, property, cx);
    }
  }

  /** `implements a.b`, and an interface's `extends a.b`: ESTree has a `MemberExpression` there. */
  checkHeritage(ty: TypeNode, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const name = kind.name;
    const first = name.first();
    if (first === null) return;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 1; i < names.length; i++) {
      const name = names[i];
      const part = ident(file, name.text, name.pos());
      this.checkMemberExpression(first.span().to(part.span()), cx);
    }
  }

  /** `checkLifeCycleMethods`, for a class or an object literal. */
  checkLifeCycleMethods(node: Node, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const pragmas = cx.state.pragmas;
    const methods = pinned(getComponentProperties(node));
    let kept = 0;
    for (let i = 0; i < methods.length; i++) {
      const name2 = propertyName(methods.room[i]);
      if (name2 !== null && Deprecated.get(pragmas.pragma, NOTHING, name2) !== null) swap(methods.room, kept++, i);
    }
    methods.length = kept;
    if (methods.length === 0 || !(isEs5Component(node, pragmas) || (node.kind === NodeKind.Class && isEs6Component(node.value, pragmas))))
      return;
    for (const method of methods.all()) {
      const name = propertyName(method);
      const at = getPropertyNameNode(propertyNode(method));
      if (name !== null && at !== null) this.checkDeprecation(at, NOTHING, name, cx);
    }
  }
}

const DEPRECATED: Message = Message.new("deprecated", "{{oldMethod}} is deprecated since React {{version}}{{newMethod}}{{refs}}");
const CODEMOD: string = "Use https://github.com/reactjs/react-codemod#rename-unsafe-lifecycles to automatically update your components.";

/** The method names in the table. A `PrivateIdentifier`'s `name` doesn't include the `#`. */
const LIFE_CYCLE_METHODS: Lasting<u32[]> = [
  BYTES_COMPONENTWILLMOUNT_FOLDED,
  BYTES_COMPONENTWILLRECEIVEPROPS_FOLDED,
  BYTES_COMPONENTWILLUPDATE_FOLDED,
  BYTES_23_COMPONENTWILLMOUNT_FOLDED,
  BYTES_23_COMPONENTWILLRECEIVEPROPS_FOLDED,
  BYTES_23_COMPONENTWILLUPDATE_FOLDED,
];

/** A file that uses anything else deprecated has to mention the pragma or one of these: an object, a module, `require`. */
const ABOUT_REACT: Lasting<u32[]> = [
  BYTES_REACTPERF_FOLDED,
  BYTES_PERF_2_FOLDED,
  BYTES_REACTDOM_FOLDED,
  BYTES_REACTDOMSERVER_FOLDED,
  BYTES_TRANSFERPROPSTO_FOLDED,
  BYTES_REACT_FOLDED,
  BYTES_REACT_ADDONS_PERF_FOLDED,
  BYTES_REACT_DOM_FOLDED,
  BYTES_REACT_DOM_SERVER_FOLDED,
  BYTES_REQUIRE_FOLDED,
];

/** The values of `MODULES`. */
const MODULE_NAMES: [string, string, string, string, string] = ["React", "ReactPerf", "Perf", "ReactDOM", "ReactDOMServer"];

export class State implements Value {
  constructor(
    readonly pragmas: Pragmas,
    /** The names a deprecated `MemberExpression`'s text can start with, other than `this`. */
    readonly objects: [AstNameName, AstNameName, AstNameName, AstNameName, AstNameName],
    /** The React version, computed lazily. */
    public version: [u64, u64, u64] | null,
  ) {}

  moved(): State {
    return new State(this.pragmas, this.objects, this.version);
  }
}

function mentionsLifeCycleMethods(file: File): boolean {
  return LIFE_CYCLE_METHODS.some(x => mentionsBit(file, x));
}

/** `MODULES[source][0]` */
function moduleName(source: Bytes): string | null {
  if (isText(source, "react")) return "React";
  if (isText(source, "react-addons-perf")) return "ReactPerf";
  if (isText(source, "react-dom")) return "ReactDOM";
  if (isText(source, "react-dom/server")) return "ReactDOMServer";
  return null;
}

/** `reactModuleName || pragma` for a declarator with that `init`. `null` where upstream stops looking. */
function moduleRequiredBy(init: Expr, pragma: Bytes): Bytes | null {
  const name = init.asIdent();
  if (name !== null) {
    let found: string | null = null;
    for (const item of [MODULE_NAMES[0], MODULE_NAMES[1], MODULE_NAMES[2], MODULE_NAMES[3], MODULE_NAMES[4]] as const) {
      if (name.is(item)) {
        found = item;
        break;
      }
    }
    return found !== null ? bytesNear(found) : null;
  }
  // A `ChainExpression` has no `arguments`.
  const kind = init.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return null;
  const call = kind.value;
  const args = call.args().get(0, Expr);
  if (!(args !== null && !init.isChainRoot())) return null;
  const argsString = args.asString();
  if (argsString === null) return null;
  const source = argsString.bytes();
  // `MODULES[source]` also finds `Object.prototype`'s properties.
  const sourceModuleName = moduleName(source);
  return sourceModuleName !== null
    ? bytesNear(sourceModuleName)
    : call.callee().isIdent("require") && isInObjectPrototype(source)
      ? pragma
      : null;
}
