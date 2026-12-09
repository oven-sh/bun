"use on demand";
import { bytesOf64, listed, oneByte, orderOfBytes, twoBytes } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf, unreachable } from "../../rust/core.ts";
import { ThrownUsize, at2, with2 } from "../../rust/lists.ts";
import { type Aim, ToPlace, aimed, storedAll } from "../../rust/pointers.ts";
import { Vec, pinned, reversePart, searchBy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, bitsOf, int, letters, load16, store16, u64 } from "dough";
import { type BArray, BKind, type BObject, type Identifier } from "../ast/b.ts";
import type { Binding } from "../ast/binding.ts";
import type {
  Arrow,
  Await,
  BigInt,
  Binary,
  Call,
  Dot,
  EArray,
  EFunction,
  EObject,
  ERegExp,
  EString,
  If as AstEIf,
  Import as AstEImport,
  Index,
  InlinedEnum,
  New,
  Spread,
  Template,
  Unary,
  Yield,
} from "../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr } from "../ast/expr.ts";
import type { Arg, Class as AstGClass, ClassStaticBlock, Fn, Property as AstGProperty, PropertyKind } from "../ast/g.ts";
import { type AstRef, FlagsFunction, LOC_EMPTY, type Loc, Property as AstProperty, refIsValid } from "../ast/index.ts";
import { OptionalChain, StmtOrExprKind, storeRefAsPtr } from "../ast/nodes.ts";
import { TABLE, codeIsPrefix, tableGetPtrConst } from "../ast/op.ts";
import {
  type Block,
  type Break,
  type Class as AstSClass,
  type Continue,
  type DoWhile,
  type ExportDefault,
  type ExportEquals,
  type ExportFrom,
  type ExportStar,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  type Import as AstSImport,
  Kind,
  type Label,
  type Local,
  type Return,
  type SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
  type With,
} from "../ast/s.ts";
import { DataKind as AstStmtDataKind, type Stmt, getValueOfData_3 } from "../ast/stmt.ts";
import { firstNonAscii, isValidUtf8 } from "../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../bun-core/string/immutable/unicode.ts";
import type { StackCheck } from "../bun-core/util.ts";
import {
  type AutoHashContext,
  HashMap,
  MapEntryKind,
  OfAutoHashContext25,
  autoHashContextCtxEql_U8s,
  autoHashContextCtxHash_U8s,
} from "../collections/zig-hash-map.ts";
import { type ParsedOnly, parseOnlyText } from "./parse/parse-entry.ts";
import { Rc } from "../model/alloc/rcs/rc.ts";
import { slice16 } from "../model/ast/e.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { Wyhash } from "../wyhash/index.ts";

const FIELDS: u8 = 10;
const CLASS_TABLE: Bytes = listed([FIELDS]);
const BODY: u8 = 9;
const END_FUNCTION_TABLE: Bytes = listed([BODY]);

function functionKindCmp(self: FunctionKind, other: FunctionKind): int {
  return orderOf(self, other);
}

/** Which of the functions that may start at one place: JavaScriptCore's `OrderFunctionKind`. */
const enum FunctionKind {
  Function,
  /** What JavaScriptCore makes of the body of a generator, or of an async function that awaits. */
  InnerBody,
  /** Initializes a class's instance fields, or its static fields and static blocks. */
  ClassFields,
  /** Of a class that does not write one: named by what the class's members are called. */
  DefaultConstructor,
}

/** `JSC.BytecodeOrderNames.Function`. */
export class FunctionIdentity implements Value {
  constructor(
    /** In UTF-16 code units of the text, which is what JavaScriptCore counts in. */
    public start: u32,
    readonly kind: FunctionKind,
    public identity: u64,
  ) {}

  copy(): FunctionIdentity {
    return new FunctionIdentity(this.start, this.kind, this.identity);
  }

  static new(start: u32, kind: FunctionKind, identity: u64): FunctionIdentity {
    return new FunctionIdentity(start, kind, identity);
  }
}

export class FunctionIdentities implements Value {
  constructor(
    /** The top-level code. `null`: part of it is nested too deeply to walk. */
    readonly module: u64 | null,
    /** Sorted by `(start, kind)`, each once. */
    readonly functions: Pinned<Vec<Pinned<FunctionIdentity>>>,
  ) {}

  /** `chunkPaths`: the paths of the build's chunks as its texts import them, sorted. `null`: `text` does not parse. */
  static ofText(text: Bytes, kind: Text, chunkPaths: Lasting<Bytes[]>): FunctionIdentities | null {
    const firstNonAscii2 = firstNonAscii(text);
    // An internal module is Latin-1, and all of them are ASCII; any other text is UTF-8, or not the text
    // JavaScriptCore counts code units of.
    if (firstNonAscii2 !== null && (kind === Text.Builtin || !isValidUtf8(text))) return null;
    const identities = parseOnlyText(text, kind === Text.Module, kind === Text.Builtin, parsed => Walker.run(parsed, kind, chunkPaths));
    if (identities === null) return null;
    if (firstNonAscii2 !== null) startsInCodeUnits(identities.functions.all(), text, firstNonAscii2);
    return identities;
  }
}

/** How JavaScriptCore is given the text. */
export const enum Text {
  /** UTF-8, as a module. */
  Module,
  /** UTF-8, as a script: a CommonJS chunk. */
  Script,
  /** Latin-1 (a byte is a code unit), in JavaScriptCore's builtin syntax. */
  Builtin,
}

/** `functions` is sorted by `start`, in bytes of `text`, which is ASCII up to `firstNonAscii`. */
function startsInCodeUnits(functions: Lasting<Pinned<FunctionIdentity>[]>, text: Bytes, firstNonAscii2: usize): void {
  let at: usize = firstNonAscii2;
  let units: usize = firstNonAscii2;
  for (const function_ of functions) {
    const start = Math.min(function_.start, text.length);
    if (start > at) {
      // A function starts at an ASCII character, so `at` and `start` are between characters.
      const more = elementLengthUtf8IntoUtf16(text.subarray(at, start));
      units += more;
      at = start;
    }
    if (start >= firstNonAscii2) function_.start = units >>> 0;
  }
}

/** One per function being hashed. */
class Frame implements Value {
  constructor(
    readonly hasher: Inline<Pinned<Wyhash>>,
    /** What the function declares, numbered in the order it declares it. */
    readonly declared: Inline<Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>>,
    /**
     * What the module declares, numbered in the order this function mentions it: there is no telling from one build
     * to the next what else a module declares, or in what order.
     */
    readonly ofModule: Inline<Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>>,
    /** A minifier names labels apart from bindings. */
    readonly labels: Inline<Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>>,
    /** The module, or the function a CommonJS chunk is wrapped in: what it declares is the module's. */
    public isModule: boolean,
    /** For JavaScriptCore, which makes no inner function of the body of an async function that does not await. */
    public awaits: boolean,
    /** Something in it could not be walked: it has no name, and nothing around it has. */
    public isUnnamed: boolean,
    /** A class field's, which is gone when the functions in the field are walked: it declares nothing. */
    public isField: boolean,
  ) {}

  static default(): Frame {
    "use inline";
    return new Frame(
      /* hasher */ Wyhash.default().moved(),
      /* declared */ HashMap.default2(OfAutoHashContext25),
      /* ofModule */ HashMap.default2(OfAutoHashContext25),
      /* labels */ HashMap.default2(OfAutoHashContext25),
      /* isModule */ false,
      /* awaits */ false,
      /* isUnnamed */ false,
      /* isField */ false,
    );
  }
}

class Walker implements Value {
  constructor(
    readonly parsed: ParsedOnly,
    /** What the path of another chunk starts with: a chunk's name is a hash of its contents. */
    readonly chunkPaths: Lasting<Bytes[]>,
    /** A script that is one function expression: a CommonJS chunk. */
    readonly isAllOneFunction: boolean,
    readonly frames: Inline<Pinned<Vec<Pinned<Frame>>>>,
    readonly spareFrames: Inline<Pinned<Vec<Pinned<Frame>>>>,
    /**
     * The private names of each class being walked, innermost last, numbered in the order the class declares them:
     * a minifier renames them like bindings.
     */
    readonly privateNames: Inline<
      Pinned<
        Vec<
          Pinned<
            Rc<
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>,
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>
            >
          >
        >
      >
    >,
    /** The functions being walked, outermost first, one for each of `frames` that is a function's or the module's. */
    readonly open: Inline<Pinned<Vec<Pinned<Open>>>>,
    /** The property the function walked next is the value of, and what kind of property. */
    public keyOfNextFunction: [Expr, u8] | null,
    /** For each class, where in `out` the functions that initialize its instance's and its own fields are. */
    readonly fields: Inline<Pinned<Vec<[usize | null, usize | null]>>>,
    /** The class (in `fields`) and which of its two groups: of the field being walked, of the function opened next. */
    public fieldsBeingWalked: [usize, usize] | null,
    public fieldsOfNextFunction: [usize, usize] | null,
    readonly out: Inline<Pinned<Vec<Pinned<FunctionIdentity>>>>,
    /** How deeply nested what is being walked is. The limit is a count, so that every thread names the same code. */
    public depth: u32,
    readonly stackCheck: StackCheck,
  ) {}

  static run(parsed: ParsedOnly, kind: Text, chunkPaths: Lasting<Bytes[]>): FunctionIdentities {
    let isAllOneFunction = kind === Text.Script;
    if (isAllOneFunction) {
      if (
        parsed.stmts.length === 1 &&
        parsed.stmts[0].data.kind === AstStmtDataKind.SExpr &&
        storeRefAsPtr<Pinned<SExpr>>(getValueOfData_3(parsed.stmts[0].data))!.value.data.kind === AstExprDataKind.EFunction
      ) {
        isAllOneFunction = true;
      } else {
        isAllOneFunction = false;
      }
    }
    const walker = pinned(
      new Walker(
        parsed,
        chunkPaths,
        isAllOneFunction,
        new Vec<Pinned<Frame>>(),
        new Vec<Pinned<Frame>>(),
        /* privateNames */ new Vec<
          Pinned<
            Rc<
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>,
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>
            >
          >
        >(),
        new Vec<Pinned<Open>>(),
        /* keyOfNextFunction */ null,
        /* fields */ new Vec<[usize | null, usize | null]>(),
        /* fieldsBeingWalked */ null,
        /* fieldsOfNextFunction */ null,
        /* out */ new Vec<Pinned<FunctionIdentity>>(),
        /* depth */ 0,
        init(),
      ),
    );
    walker.pushFrame(true);
    walker.openFunction(null, null, InnerBody.None);
    walker.declareStmts(parsed.stmts);
    walker.stmts(parsed.stmts);
    walker.opened();
    // Each function's functions after its own code, the module's first.
    let module: u64 | null;
    for (;;) {
      const last = walker.open.length - 1;
      if (walker.open.length === 0) unreachable();
      const open = walker.open.room[last];
      const pending = open.pending.length > 0 ? open.pending.pop() : null;
      if (pending !== null) {
        walker.walk(pending);
        continue;
      }
      const walkerOpen = (walker.open.length > 0 ? walker.open.pop() : null)!;
      if (walker.open.length === 0) {
        module = walker.popFrame()[0];
        break;
      }
      walker.endFunction(walkerOpen);
    }
    const functions = pinned(walker.out.moved());
    sortPart(functions.room, 0, functions.length, (x, y) => orderOf(x.start, y.start) || functionKindCmp(x.kind, y.kind));
    // JavaScriptCore looks a function up by this key, and so does a recording: functions with one key (which there
    // should not be) are functions without a name.
    let kept: usize = 0;
    let from: usize = 0;
    while (from < functions.length) {
      let count = 0;
      for (let i = from; i < functions.length; i++) {
        const functionsFunction_ = functions.room[i];
        const function_ = functions.room[from];
        if (!(functionsFunction_.start === function_.start && functionsFunction_.kind === function_.kind)) break;
        count++;
      }
      if (count === 1) {
        functions.room[kept] = functions.room[from].copy();
        kept++;
      }
      from += count;
    }
    functions.truncate(kept);
    return new FunctionIdentities(module, functions);
  }

  openFunction(this: Pinned<Walker>, start: i32 | null, bodyStart: i32 | null, innerBody: InnerBody): void {
    "use inline";
    const fields = this.fieldsOfNextFunction;
    this.fieldsOfNextFunction = null;
    this.open.push(new Open(new Vec<Pinned<Pending>>(), start, bodyStart, innerBody, fields));
  }

  /** The code of the function opened last was walked. */
  opened(this: Pinned<Walker>): void {
    "use inline";
    const last = this.open.length - 1;
    if (this.open.length === 0) unreachable();
    const all = this.open.room[last].pending;
    reversePart(all.room, 0, all.length);
  }

  /**
   * In the code around it a function is that there is one; the functions' names follow the code's hash in the
   * order they are written (`endFunction`).
   */
  defer(this: Pinned<Walker>, function_: PendingFunction): void {
    const key = this.keyOfNextFunction;
    this.keyOfNextFunction = null;
    const fields = this.fieldsBeingWalked;
    this.byte(FUNCTION);
    const privateNames = pinned(
      vecOf<
        Pinned<
          Rc<
            Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>,
            Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>
          >
        >
      >(this.privateNames.all().map(x => Rc.another(x.it))),
    );
    const last = this.open.length - 1;
    if (this.open.length === 0) unreachable();
    this.open.room[last].pending.push(new Pending(function_, key, privateNames.moved(), fields));
  }

  walk(this: Pinned<Walker>, pending: Pinned<Pending>): void {
    this.privateNames.become(pending.privateNames);
    this.fieldsOfNextFunction = pending.fields;
    this.fieldsBeingWalked = null;
    this.depth = 0;
    const isArrow = pending.function_.kind === PendingFunctionKind.Arrow;
    this.pushFrame(false);
    this.byte(isArrow ? ARROW : FUNCTION);
    // A minifier does not rename properties: the functions `{ a: () => a, b: () => b }` have in it are not one.
    const key = pending.key;
    if (key !== null) {
      const [key2, kind] = key;
      this.byte(kind);
      this.key(key2);
    } else {
      this.byte(NONE);
    }
    const pendingFunction = pending.function_;
    switch (pendingFunction.kind) {
      case PendingFunctionKind.Function: {
        const { first: func, second: isExpression } = pendingFunction;
        this.func(func, isExpression);
        break;
      }
      case PendingFunctionKind.Arrow: {
        const { first: arrow, second: loc } = pendingFunction;
        this.arrow(arrow, loc);
        break;
      }
      case PendingFunctionKind.StaticBlock: {
        const block = pendingFunction.value;
        // To JavaScriptCore a function, which the function that initializes the static fields calls.
        this.openFunction(block.loc, null, InnerBody.None);
        this.declareStmts(block.stmts.all());
        this.stmts(block.stmts.all());
        break;
      }
    }
    this.opened();
  }

  pushFrame(this: Pinned<Walker>, isModule: boolean): void {
    const frame2 = this.spareFrames.length > 0 ? this.spareFrames.pop() : null;
    const frame = frame2 ?? pinned(Frame.default());
    frame.hasher.become(Wyhash.init(0n));
    frame.isModule = isModule;
    this.frames.push(frame);
  }

  /** The hash of what the frame saw, if all of it could be walked, and whether it awaited. */
  popFrame(this: Pinned<Walker>): [u64 | null, boolean] {
    const frame = (this.frames.length > 0 ? this.frames.pop() : null)!;
    const result = !frame.isUnnamed ? frame.hasher.final() : null;
    const awaits = frame.awaits;
    frame.declared.clear();
    frame.ofModule.clear();
    frame.labels.clear();
    frame.awaits = false;
    frame.isUnnamed = false;
    frame.isField = false;
    this.spareFrames.push(frame);
    return [result, awaits];
  }

  frame(this: Pinned<Walker>): Pinned<Frame> {
    "use inline";
    const last = this.frames.length - 1;
    if (this.frames.length === 0) unreachable();
    return this.frames.room[last];
  }

  byte(this: Pinned<Walker>, value: u8): void {
    "use inline";
    this.frame().hasher.update(oneByte(value));
  }

  number(this: Pinned<Walker>, value: u64): void {
    "use inline";
    this.frame().hasher.update(bytesOf64(value));
  }

  bytes(this: Pinned<Walker>, value: Bytes): void {
    this.byte(STRING);
    this.number(u64(value.length));
    this.frame().hasher.update(value);
  }

  /** Nothing the function being hashed is in can be named: part of it is not in its hash. */
  cannotName(this: Pinned<Walker>): void {
    "use inline";
    this.frame().isUnnamed = true;
  }

  /**
   * Every `enter` that says yes is followed by a `leave`. What is nested deeper than `MAX_DEPTH` is one tag in its
   * function's hash, on whichever thread: an edit down there does not rename the function, and that is all.
   */
  enter(this: Pinned<Walker>): boolean {
    if (this.depth >= MAX_DEPTH) {
      this.byte(TOO_DEEP);
      // (There may be an `await` down there: a row too many is harmless, one too few is a function without a name.)
      this.frame().awaits = true;
      return false;
    }
    // How much stack is left is not the same on every thread: nothing the code is in can be named.
    if (!isSafeToRecurse(this.stackCheck)) {
      this.cannotName();
      return false;
    }
    this.depth = (this.depth + 1) >>> 0;
    return true;
  }

  leave(this: Pinned<Walker>): void {
    this.depth = (this.depth - 1) >>> 0;
  }

  declare(this: Pinned<Walker>, ref: AstRef): void {
    if (refIsValid(ref)) {
      const name = this.parsed.nameOf(ref);
      const all = this.frames.all();
      let found: Pinned<Frame> | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i];
        if (!item.isField) {
          found = item;
          break;
        }
      }
      const frame = found!;
      const next = frame.declared.size >>> 0;
      const entry = frame.declared.entry(name, autoHashContextCtxEql_U8s);
      let x: Aim<u32>;
      if (entry.kind === MapEntryKind.Occupied) {
        const o = entry.value;
        const at = o.idx;
        const slot = o.map.slots.room[at];
        if (slot === null) unreachable();
        x = new ToPlace<u32>(
          () => slot[1],
          x2 => {
            o.map.slots.room[at] = [slot[0], x2];
          },
        );
      } else {
        const v = entry.value;
        const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_U8s)[0];
        v.map.slots.room[idx] = [v.key, next];
        const slot = v.map.slots.room[idx];
        if (slot === null) unreachable();
        x = new ToPlace<u32>(
          () => slot[1],
          x2 => {
            v.map.slots.room[idx] = [slot[0], x2];
          },
        );
      }
    }
  }

  declareBinding(this: Pinned<Walker>, binding: Binding): void {
    "use inline";
    // (What is declared deeper than is walked is not mentioned where it is walked either.)
    if (this.depth >= MAX_DEPTH || !this.enter()) return;
    this.declareBindingAtDepth(binding);
    this.leave();
  }

  declareBindingAtDepth(this: Pinned<Walker>, binding: Binding): void {
    const data = binding.data;
    switch (data.kind) {
      case BKind.BIdentifier:
        this.declare(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref);
        return;
      case BKind.BArray: {
        const array = data.value;
        for (const item of storeRefAsPtr<Pinned<BArray>>(array)!.getItems()) this.declareBinding(item.binding);
        return;
      }
      case BKind.BObject: {
        const object = data.value;
        for (const property of storeRefAsPtr<Pinned<BObject>>(object)!.getProperties()) this.declareBinding(property.value);
        return;
      }
      case BKind.BMissing:
        return;
    }
  }

  /**
   * What these statements declare for the function they are in (or the module), wherever in it: a `var` and a
   * function are there before they are written, and what a block declares is numbered with the rest.
   */
  declareStmts(this: Pinned<Walker>, stmts: Lasting<Stmt[]>): void {
    "use inline";
    for (const stmt of stmts) this.declareStmt(stmt);
  }

  declareStmt(this: Pinned<Walker>, stmt: Stmt): void {
    "use inline";
    // (What is declared deeper than is walked is not mentioned where it is walked either.)
    if (this.depth < MAX_DEPTH && this.enter()) {
      this.declareStmtAtDepth(stmt);
      this.leave();
    }
  }

  declareStmtAtDepth(this: Pinned<Walker>, stmt: Stmt): void {
    let stmt2 = stmt;
    for (;;) {
      const data = stmt2.data;
      switch (data.kind) {
        case AstStmtDataKind.SLocal: {
          const local = data.value;
          for (const decl of storeRefAsPtr<Pinned<Local>>(local)!.decls.all()) this.declareBinding(decl.binding);
          break;
        }
        case AstStmtDataKind.SFunction: {
          const name = storeRefAsPtr<Pinned<SFunction>>(data.value)!.func.name;
          if (name !== null) this.declare(name.ref_);
          break;
        }
        case AstStmtDataKind.SClass: {
          const name = storeRefAsPtr<Pinned<AstSClass>>(data.value)!.class_.className;
          if (name !== null) this.declare(name.ref_);
          break;
        }
        case AstStmtDataKind.SImport: {
          const s = data.value;
          const name = storeRefAsPtr<Pinned<AstSImport>>(s)!.defaultName;
          if (name !== null) this.declare(name.ref_);
          if (storeRefAsPtr<Pinned<AstSImport>>(s)!.starNameLoc !== LOC_EMPTY)
            this.declare(storeRefAsPtr<Pinned<AstSImport>>(s)!.namespaceRef);
          for (const item of storeRefAsPtr<Pinned<AstSImport>>(s)!.items) this.declare(item.name.ref_);
          break;
        }
        case AstStmtDataKind.SExportDefault: {
          const x = storeRefAsPtr<Pinned<ExportDefault>>(data.value)!.value;
          if (x.kind === StmtOrExprKind.Stmt) {
            const inner = x.value;
            this.declareStmt(inner);
          }
          break;
        }
        case AstStmtDataKind.SBlock:
          this.declareStmts(storeRefAsPtr<Pinned<Block>>(data.value)!.stmts);
          break;
        case AstStmtDataKind.SIf: {
          const s = data.value;
          this.declareStmt(storeRefAsPtr<Pinned<AstSIf>>(s)!.yes);
          // `else if` after `else if` is as deep as it is long.
          const no = storeRefAsPtr<Pinned<AstSIf>>(s)!.no;
          if (no !== null) {
            stmt2 = no;
            continue;
          }
          break;
        }
        case AstStmtDataKind.SFor: {
          const s = data.value;
          const init = storeRefAsPtr<Pinned<For>>(s)!.init;
          if (init !== null) this.declareStmt(init);
          this.declareStmt(storeRefAsPtr<Pinned<For>>(s)!.body);
          break;
        }
        case AstStmtDataKind.SForIn: {
          const s = data.value;
          this.declareStmt(storeRefAsPtr<Pinned<ForIn>>(s)!.init);
          this.declareStmt(storeRefAsPtr<Pinned<ForIn>>(s)!.body);
          break;
        }
        case AstStmtDataKind.SForOf: {
          const s = data.value;
          this.declareStmt(storeRefAsPtr<Pinned<ForOf>>(s)!.init);
          this.declareStmt(storeRefAsPtr<Pinned<ForOf>>(s)!.body);
          break;
        }
        case AstStmtDataKind.SWhile:
          this.declareStmt(storeRefAsPtr<Pinned<While>>(data.value)!.body);
          break;
        case AstStmtDataKind.SDoWhile:
          this.declareStmt(storeRefAsPtr<Pinned<DoWhile>>(data.value)!.body);
          break;
        case AstStmtDataKind.SLabel:
          this.declareStmt(storeRefAsPtr<Pinned<Label>>(data.value)!.stmt);
          break;
        case AstStmtDataKind.SWith:
          this.declareStmt(storeRefAsPtr<Pinned<With>>(data.value)!.body);
          break;
        case AstStmtDataKind.SSwitch:
          for (const case_ of storeRefAsPtr<Pinned<Switch>>(data.value)!.cases) this.declareStmts(case_.body);
          break;
        case AstStmtDataKind.STry: {
          const s = data.value;
          this.declareStmts(storeRefAsPtr<Pinned<Try>>(s)!.body);
          const catch_ = storeRefAsPtr<Pinned<Try>>(s)!.catch_;
          if (catch_ !== null) {
            const binding = catch_.binding;
            if (binding !== null) this.declareBinding(binding);
            this.declareStmts(catch_.body);
          }
          const finally_ = storeRefAsPtr<Pinned<Try>>(s)!.finally_;
          if (finally_ !== null) this.declareStmts(finally_.stmts);
          break;
        }
        case AstStmtDataKind.SBreak:
        case AstStmtDataKind.SComment:
        case AstStmtDataKind.SContinue:
        case AstStmtDataKind.SDirective:
        case AstStmtDataKind.SEnum:
        case AstStmtDataKind.SExportClause:
        case AstStmtDataKind.SExportEquals:
        case AstStmtDataKind.SExportFrom:
        case AstStmtDataKind.SExportStar:
        case AstStmtDataKind.SExpr:
        case AstStmtDataKind.SNamespace:
        case AstStmtDataKind.SReturn:
        case AstStmtDataKind.SThrow:
        case AstStmtDataKind.STypeScript:
        case AstStmtDataKind.SEmpty:
        case AstStmtDataKind.SDebugger:
        case AstStmtDataKind.SLazyExport:
          break;
      }
      return;
    }
  }

  /** What an identifier stands for (see the top of the file). */
  withName(this: Pinned<Walker>, ref: AstRef): void {
    if (!refIsValid(ref)) {
      this.byte(NONE);
      return;
    }
    const name = this.parsed.nameOf(ref);
    const all = this.frames.all();
    const count = all.length;
    let declared: [usize, u32, boolean] | null = null;
    for (let item = 0; item < count; item++) {
      const f = ([depth, frame]: [usize, Pinned<Frame>]): [usize, u32, boolean] | null => {
        const x = frame.declared.get(name, autoHashContextCtxHash_U8s, autoHashContextCtxEql_U8s);
        if (x === null) return null;
        return [depth, x, frame.isModule];
      };
      const x = f([item, all[all.length - 1 - item]]);
      if (x !== null) {
        declared = x;
        break;
      }
    }
    if (declared !== null && !declared[2]) {
      const [depth, index] = declared;
      this.byte(LOCAL);
      this.number(u64(depth));
      this.number(u64(index));
      return;
    }
    if (declared !== null && declared[2]) {
      const frame = this.frame();
      const next = frame.ofModule.size >>> 0;
      const entry = frame.ofModule.entry(name, autoHashContextCtxEql_U8s);
      let x: Aim<u32>;
      if (entry.kind === MapEntryKind.Occupied) {
        const o = entry.value;
        const at = o.idx;
        const slot = o.map.slots.room[at];
        if (slot === null) unreachable();
        x = new ToPlace<u32>(
          () => slot[1],
          x2 => {
            o.map.slots.room[at] = [slot[0], x2];
          },
        );
      } else {
        const v = entry.value;
        const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_U8s)[0];
        v.map.slots.room[idx] = [v.key, next];
        const slot = v.map.slots.room[idx];
        if (slot === null) unreachable();
        x = new ToPlace<u32>(
          () => slot[1],
          x2 => {
            v.map.slots.room[idx] = [slot[0], x2];
          },
        );
      }
      const index = aimed<u32>(x);
      this.byte(OF_MODULE);
      this.number(u64(index));
      return;
    }
    this.byte(FREE);
    this.bytes(name);
  }

  /** The how-manieth private name of the how-manieth class around. */
  privateName(this: Pinned<Walker>, ref: AstRef): void {
    const name = this.parsed.nameOf(ref);
    const all: Lasting<
      Pinned<
        Rc<
          Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>,
          Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>
        >
      >[]
    > = this.privateNames.all();
    const count = all.length;
    let declared: [usize, u32] | null = null;
    for (let item = 0; item < count; item++) {
      const f = (
        given: [
          usize,
          Pinned<
            Rc<
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>,
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>
            >
          >,
        ],
      ): [usize, u32] | null => {
        const [depth, names] = given;
        const x = names.it.value.get(name, autoHashContextCtxHash_U8s, autoHashContextCtxEql_U8s);
        if (x === null) return null;
        return [depth, x];
      };
      const x = f([item, all[all.length - 1 - item]]);
      if (x !== null) {
        declared = x;
        break;
      }
    }
    if (declared !== null) {
      const [depth, index] = declared;
      this.number(u64(depth));
      this.number(u64(index));
      return;
    }
    this.bytes(name);
  }

  label(this: Pinned<Walker>, ref: AstRef): void {
    if (!refIsValid(ref)) {
      this.byte(NONE);
      return;
    }
    const name = this.parsed.nameOf(ref);
    const frame = this.frame();
    const next = frame.labels.size >>> 0;
    const entry = frame.labels.entry(name, autoHashContextCtxEql_U8s);
    let x: Aim<u32>;
    if (entry.kind === MapEntryKind.Occupied) {
      const o = entry.value;
      const at = o.idx;
      const slot = o.map.slots.room[at];
      if (slot === null) unreachable();
      x = new ToPlace<u32>(
        () => slot[1],
        x2 => {
          o.map.slots.room[at] = [slot[0], x2];
        },
      );
    } else {
      const v = entry.value;
      const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_U8s)[0];
      v.map.slots.room[idx] = [v.key, next];
      const slot = v.map.slots.room[idx];
      if (slot === null) unreachable();
      x = new ToPlace<u32>(
        () => slot[1],
        x2 => {
          v.map.slots.room[idx] = [slot[0], x2];
        },
      );
    }
    const index = aimed<u32>(x);
    this.byte(LABEL);
    this.number(u64(index));
  }

  string(this: Pinned<Walker>, string_: Pinned<EString>): void {
    let part: Pinned<EString> | null = string_;
    for (;;) {
      if (part === null) break;
      if (part.isUtf8()) {
        this.bytes(part.slice8());
      } else {
        this.bytes(
          storedAll(slice16(part), 2, (bytes, to, at) => {
            store16(to, at, load16(to, at) | bytes);
          }),
        );
      }
      const x: Pinned<EString> | null = part.next;
      part = x !== null ? storeRefAsPtr<Pinned<EString>>(x)! : null;
    }
  }

  /**
   * Records the function at `start`, and its inner function at `bodyStart` if JavaScriptCore makes one, and
   * leaves its name in the function around it. `null`: there is no telling where JavaScriptCore says it starts.
   */
  endFunction(this: Pinned<Walker>, open: Pinned<Open>): void {
    const { start, bodyStart, innerBody } = open;
    const [identity, awaits] = this.popFrame();
    // The function that initializes the fields it is in is named with it.
    const fields = open.fields;
    const row: usize | null = fields !== null ? at2(this.fields.room[fields[0]], fields[1]) : null;
    if (row !== null) {
      const named = Wyhash.init(0n);
      named.update(bytesOf64(this.out.room[row].identity));
      named.update(bytesOf64(identity ?? 0xffffffffffffffffn));
      // (Not a name: `BytecodeOrderNames.nameOf`.)
      this.out.room[row].identity = identity !== null ? named.final() : 0xffffffffffffffffn;
    }
    if (identity === null) {
      this.cannotName();
      return;
    }
    const start2: u32 | null | undefined = start !== null ? (start >= 0 ? start : null) : undefined;
    if (start2 !== undefined && start2 !== null) this.out.push(FunctionIdentity.new(start2, FunctionKind.Function, identity));
    let hasInnerBody: boolean;
    switch (innerBody) {
      case InnerBody.None:
        hasInnerBody = false;
        break;
      case InnerBody.Always:
        hasInnerBody = true;
        break;
      default:
        hasInnerBody = awaits;
        break;
    }
    const start3: u32 | null | undefined = bodyStart !== null ? (bodyStart >= 0 ? bodyStart : null) : undefined;
    if (hasInnerBody && start3 !== undefined && start3 !== null) {
      const body = Wyhash.init(0n);
      body.update(END_FUNCTION_TABLE);
      body.update(bytesOf64(identity));
      this.out.push(FunctionIdentity.new(start3, FunctionKind.InnerBody, body.final()));
    }
    this.byte(FUNCTION);
    this.number(identity);
  }

  func(this: Pinned<Walker>, func: Pinned<Fn>, isExpression: boolean): void {
    const isAsync = (func.flags & (1 << FlagsFunction.IsAsync)) !== 0;
    const isGenerator = (func.flags & (1 << FlagsFunction.IsGenerator)) !== 0;
    this.openFunction(func.openParensLoc, func.body.loc, isGenerator ? InnerBody.Always : isAsync ? InnerBody.IfItAwaits : InnerBody.None);
    this.byte(bitOf(isAsync) | (bitOf(isGenerator) << 1));
    // A function expression's name is its own; a declaration's is the function's around it.
    const name = func.name;
    if (isExpression && name !== null) this.declare(name.ref_);
    this.declareArgs(func.args);
    this.declareStmts(func.body.stmts);
    this.byte(bitOf(func.name !== null));
    this.args(func.args);
    this.stmts(func.body.stmts);
  }

  arrow(this: Pinned<Walker>, arrow: Pinned<Arrow>, loc: Loc): void {
    // JavaScriptCore's start is the parameters: past `async`. Its inner function, if it makes one, starts at the
    // body: the block, or the expression past the `=>`.
    const start = arrow.isAsync ? this.parsed.asyncArrowParameters(loc) : loc;
    const bodyStart = arrow.preferExpr ? this.parsed.arrowExpressionBody(arrow.body.loc) : arrow.body.loc;
    this.openFunction(start, bodyStart, arrow.isAsync ? InnerBody.IfItAwaits : InnerBody.None);
    this.byte(bitOf(arrow.isAsync));
    this.declareArgs(arrow.args);
    this.declareStmts(arrow.body.stmts);
    this.args(arrow.args);
    this.stmts(arrow.body.stmts);
  }

  declareArgs(this: Pinned<Walker>, args: Lasting<Pinned<Arg>[]>): void {
    // What the function a CommonJS chunk is wrapped in declares is the module's.
    if (this.isAllOneFunction && this.frames.length === 2) this.frame().isModule = true;
    for (const arg of args) this.declareBinding(arg.binding);
  }

  args(this: Pinned<Walker>, args: Lasting<Pinned<Arg>[]>): void {
    this.number(u64(args.length));
    for (const arg of args) {
      this.binding(arg.binding);
      this.optionalExpr(arg.default_);
    }
  }

  class(this: Pinned<Walker>, class_: Pinned<AstGClass>, isExpression: boolean): void {
    this.byte(CLASS);
    // A class expression's name is its own; a declaration's is already the function's around it.
    const name = class_.className;
    if (isExpression && name !== null) this.declare(name.ref_);
    this.byte(bitOf(class_.className !== null));
    this.optionalExpr(class_.extends_);
    const classIndex = this.fields.length;
    this.fields.push([null, null]);
    const fieldsAround = this.fieldsBeingWalked;
    const privateNames = pinned(HashMap.default2<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>(OfAutoHashContext25));
    for (const property of class_.properties) {
      const key = property.key;
      const data = key !== null ? key.data : null;
      if (data !== null && data.kind === AstExprDataKind.EPrivateIdentifier) {
        const name = data.value;
        const next = privateNames.size >>> 0;
        const entry = privateNames.entry(this.parsed.nameOf(name), autoHashContextCtxEql_U8s);
        let x: Aim<u32>;
        if (entry.kind === MapEntryKind.Occupied) {
          const o = entry.value;
          const at = o.idx;
          const slot = o.map.slots.room[at];
          if (slot === null) unreachable();
          x = new ToPlace<u32>(
            () => slot[1],
            x2 => {
              o.map.slots.room[at] = [slot[0], x2];
            },
          );
        } else {
          const v = entry.value;
          const idx = v.map.getOrPutSlot_2(v.key, autoHashContextCtxEql_U8s)[0];
          v.map.slots.room[idx] = [v.key, next];
          const slot = v.map.slots.room[idx];
          if (slot === null) unreachable();
          x = new ToPlace<u32>(
            () => slot[1],
            x2 => {
              v.map.slots.room[idx] = [slot[0], x2];
            },
          );
        }
      }
    }
    this.privateNames.push(
      Rc.of<
        Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>,
        Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>
      >(privateNames),
    );
    const constructor_ = Wyhash.init(0n);
    constructor_.update(twoBytes(CONSTRUCTOR, bitOf(class_.extends_ !== null)));
    // The two functions that initialize fields (the instance's; the class's own, with its static blocks): named by
    // the fields, recorded where the first of them starts.
    let fields: [[i32 | null, Pinned<Wyhash>] | null, [i32 | null, Pinned<Wyhash>] | null] = [null, null];
    let areFieldsUnnamed: boolean = false;
    let hasConstructor: boolean = false;
    this.number(u64(class_.properties.length));
    for (const property of class_.properties) {
      const isStatic = (property.flags & (1 << AstProperty.IsStatic)) !== 0;
      const isComputed = (property.flags & (1 << AstProperty.IsComputed)) !== 0;
      const isMethod = (property.flags & (1 << AstProperty.IsMethod)) !== 0;
      const block = property.classStaticBlockRef();
      const isField = block !== null || (property.value === null && !isMethod);
      let holds: boolean = isMethod && !isStatic && !isComputed;
      if (holds) {
        const key = property.key;
        const data = key !== null ? key.data : null;
        holds =
          data !== null &&
          data.kind === AstExprDataKind.EString &&
          storeRefAsPtr<Pinned<EString>>(data.value)!.eqlComptime(letters("constructor"));
      }
      hasConstructor ||= holds;
      // A field is hashed on its own, for the class's code and for its group's name.
      if (isField) {
        this.pushFrame(false);
        this.frame().isField = true;
        this.fieldsBeingWalked = [classIndex, bitOf(isStatic || block !== null)];
      }
      this.byte(propertyKind(property.kind));
      this.byte(bitOf(isStatic) | (bitOf(isComputed) << 1));
      constructor_.update(twoBytes(propertyKind(property.kind), bitOf(isStatic) | (bitOf(isComputed) << 1)));
      const key = property.key;
      const data = key !== null ? key.data : null;
      if (!isComputed && data !== null && data.kind === AstExprDataKind.EString) {
        const name = data.value;
        if (storeRefAsPtr<Pinned<EString>>(name)!.isUtf8()) {
          constructor_.update(storeRefAsPtr<Pinned<EString>>(name)!.slice8());
        } else {
          constructor_.update(
            storedAll(slice16(storeRefAsPtr<Pinned<EString>>(name)!), 2, (bytes, to, at) => {
              store16(to, at, load16(to, at) | bytes);
            }),
          );
        }
      }
      if (block !== null) {
        this.defer({ kind: PendingFunctionKind.StaticBlock, value: block });
      } else {
        this.optionalKey(property.key);
        this.valueOfProperty(property);
      }
      if (!isField) continue;
      // All that may await in a field is its computed name, which is the code around the class's.
      const [field, awaits] = this.popFrame();
      this.fieldsBeingWalked = fieldsAround;
      this.frame().awaits ||= awaits;
      if (field === null) {
        areFieldsUnnamed = true;
        this.cannotName();
        continue;
      }
      this.byte(FIELDS);
      this.number(field);
      const at = bitOf(isStatic || block !== null);
      if (at2(fields, at) === null) {
        const namedAt = block !== null ? block.loc : property.key !== null ? property.key.loc : null;
        const start = namedAt !== null ? this.parsed.classElement(namedAt) : null;
        fields = with2(fields, at, [start, Wyhash.init(0n)]);
      }
      const group = at2(fields, at)![1];
      group.update(bytesOf64(field));
    }
    this.byte(END);
    if (this.privateNames.length > 0) this.privateNames.pop();
    if (!hasConstructor && class_.classKeyword.loc >= 0) {
      const start = class_.classKeyword.loc;
      this.out.push(FunctionIdentity.new(start, FunctionKind.DefaultConstructor, constructor_.final()));
    }
    if (areFieldsUnnamed) return;
    const [x, fieldsX] = fields;
    const wyhashs: Lasting<([i32 | null, Pinned<Wyhash>] | null)[]> = [
      x === null ? null : [x[0], x[1].copy()],
      fieldsX === null ? null : [fieldsX[0], fieldsX[1].copy()],
    ];
    for (let group = 0; group < 2; group++) {
      const wyhash = wyhashs[group];
      const fields: [i32 | null, Pinned<Wyhash>] | null = wyhash === null ? null : [wyhash[0], wyhash[1].copy()];
      if (fields === null) continue;
      const start = fields[0];
      const hasher = pinned(fields[1].copy());
      const start2: u32 | null | undefined = start !== null ? (start >= 0 ? start : null) : undefined;
      if (start2 !== undefined && start2 !== null) {
        this.fields.room[classIndex] = with2(this.fields.room[classIndex], group, this.out.length);
        const named = Wyhash.init(0n);
        named.update(CLASS_TABLE);
        named.update(bytesOf64(hasher.final()));
        this.out.push(FunctionIdentity.new(start2, FunctionKind.ClassFields, named.final()));
      }
    }
  }

  binding(this: Pinned<Walker>, binding: Binding): void {
    "use inline";
    if (!this.enter()) return;
    this.bindingAtDepth(binding);
    this.leave();
  }

  bindingAtDepth(this: Pinned<Walker>, binding: Binding): void {
    const data = binding.data;
    switch (data.kind) {
      case BKind.BIdentifier: {
        const id = data.value;
        this.byte(BINDING);
        this.withName(storeRefAsPtr<Pinned<Identifier>>(id)!.ref);
        return;
      }
      case BKind.BArray: {
        const array = data.value;
        this.byte(BINDING | 1);
        this.byte(bitOf(storeRefAsPtr<Pinned<BArray>>(array)!.hasSpread));
        this.number(u64(storeRefAsPtr<Pinned<BArray>>(array)!.getItems().length));
        for (const item of storeRefAsPtr<Pinned<BArray>>(array)!.getItems()) {
          this.binding(item.binding);
          this.optionalExpr(item.defaultValue);
        }
        return;
      }
      case BKind.BObject: {
        const object = data.value;
        this.byte(BINDING | 2);
        this.number(u64(storeRefAsPtr<Pinned<BObject>>(object)!.getProperties().length));
        for (const property of storeRefAsPtr<Pinned<BObject>>(object)!.getProperties()) {
          this.byte(
            bitOf((property.flags & (1 << AstProperty.IsComputed)) !== 0) |
              (bitOf((property.flags & (1 << AstProperty.IsSpread)) !== 0) << 1),
          );
          this.key(property.key);
          this.binding(property.value);
          this.optionalExpr(property.defaultValue);
        }
        return;
      }
      case BKind.BMissing:
        this.byte(BINDING | 3);
        return;
    }
  }

  stmts(this: Pinned<Walker>, stmts: Lasting<Stmt[]>): void {
    // (Not how many: some say nothing.)
    for (const stmt of stmts) this.stmt(stmt);
    this.byte(END);
  }

  optionalStmt(this: Pinned<Walker>, stmt: Stmt | null): void {
    if (stmt !== null) {
      this.stmt(stmt);
      return;
    }
    this.byte(NONE);
  }

  optionalExpr(this: Pinned<Walker>, expr: Expr | null): void {
    if (expr !== null) {
      this.expr(expr);
      return;
    }
    this.byte(NONE);
  }

  isPathOfAChunk(this: Pinned<Walker>, path: Bytes): boolean {
    "use inline";
    return !(searchBy(this.chunkPaths, x => orderOfBytes(x, path)) instanceof ThrownUsize);
  }

  /**
   * Whether it is not another chunk that is imported from: then what is imported goes by its own names, which
   * are part of this module's.
   */
  importPath(this: Pinned<Walker>, importRecordIndex: u32): boolean {
    "use inline";
    const path = this.parsed.importPath(importRecordIndex);
    if (this.isPathOfAChunk(path)) return false;
    this.bytes(path);
    return true;
  }

  stmt(this: Pinned<Walker>, stmt: Stmt): void {
    "use inline";
    if (this.enter()) {
      this.stmtAtDepth(stmt);
      this.leave();
    }
  }

  stmtAtDepth(this: Pinned<Walker>, stmt: Stmt): void {
    const t = STMT;
    // `else if` after `else if` is as deep as it is long.
    let stmt2 = stmt;
    for (;;) {
      const data = stmt2.data;
      if (data.kind !== AstStmtDataKind.SIf) break;
      const s = data.value;
      this.byte(t | 5);
      this.expr(storeRefAsPtr<Pinned<AstSIf>>(s)!.test);
      this.stmt(storeRefAsPtr<Pinned<AstSIf>>(s)!.yes);
      const no = storeRefAsPtr<Pinned<AstSIf>>(s)!.no;
      if (no !== null) {
        stmt2 = no;
      } else {
        this.byte(NONE);
        return;
      }
    }
    const data = stmt2.data;
    switch (data.kind) {
      case AstStmtDataKind.SIf:
        unreachable();
      case AstStmtDataKind.SBlock: {
        const block = data.value;
        this.byte(t);
        this.stmts(storeRefAsPtr<Pinned<Block>>(block)!.stmts);
        return;
      }
      case AstStmtDataKind.SExpr: {
        const e = data.value;
        this.byte(t | 1);
        this.expr(storeRefAsPtr<Pinned<SExpr>>(e)!.value);
        return;
      }
      case AstStmtDataKind.SLocal: {
        const local = data.value;
        this.byte(t | 2);
        this.byte(localKind(storeRefAsPtr<Pinned<Local>>(local)!.kind));
        const more = storeRefAsPtr<Pinned<Local>>(local)!.kind === Kind.KAwaitUsing;
        this.frame().awaits ||= more;
        this.number(u64(storeRefAsPtr<Pinned<Local>>(local)!.decls.length));
        for (const decl of storeRefAsPtr<Pinned<Local>>(local)!.decls.all()) {
          this.binding(decl.binding);
          this.optionalExpr(decl.value);
        }
        return;
      }
      case AstStmtDataKind.SReturn: {
        const ret = data.value;
        this.byte(t | 3);
        this.optionalExpr(storeRefAsPtr<Pinned<Return>>(ret)!.value);
        return;
      }
      case AstStmtDataKind.SThrow: {
        const throw_ = data.value;
        this.byte(t | 4);
        this.expr(storeRefAsPtr<Pinned<Throw>>(throw_)!.value);
        return;
      }
      case AstStmtDataKind.SFor: {
        const s = data.value;
        this.byte(t | 6);
        this.optionalStmt(storeRefAsPtr<Pinned<For>>(s)!.init);
        this.optionalExpr(storeRefAsPtr<Pinned<For>>(s)!.test);
        this.optionalExpr(storeRefAsPtr<Pinned<For>>(s)!.update);
        this.stmt(storeRefAsPtr<Pinned<For>>(s)!.body);
        return;
      }
      case AstStmtDataKind.SForIn: {
        const s = data.value;
        this.byte(t | 7);
        this.stmt(storeRefAsPtr<Pinned<ForIn>>(s)!.init);
        this.expr(storeRefAsPtr<Pinned<ForIn>>(s)!.value);
        this.stmt(storeRefAsPtr<Pinned<ForIn>>(s)!.body);
        return;
      }
      case AstStmtDataKind.SForOf: {
        const s = data.value;
        this.byte(t | 8);
        this.byte(bitOf(storeRefAsPtr<Pinned<ForOf>>(s)!.isAwait));
        const more = storeRefAsPtr<Pinned<ForOf>>(s)!.isAwait;
        this.frame().awaits ||= more;
        this.stmt(storeRefAsPtr<Pinned<ForOf>>(s)!.init);
        this.expr(storeRefAsPtr<Pinned<ForOf>>(s)!.value);
        this.stmt(storeRefAsPtr<Pinned<ForOf>>(s)!.body);
        return;
      }
      case AstStmtDataKind.SWhile: {
        const s = data.value;
        this.byte(t | 9);
        this.expr(storeRefAsPtr<Pinned<While>>(s)!.test);
        this.stmt(storeRefAsPtr<Pinned<While>>(s)!.body);
        return;
      }
      case AstStmtDataKind.SDoWhile: {
        const s = data.value;
        this.byte(t | 10);
        this.stmt(storeRefAsPtr<Pinned<DoWhile>>(s)!.body);
        this.expr(storeRefAsPtr<Pinned<DoWhile>>(s)!.test);
        return;
      }
      case AstStmtDataKind.SSwitch: {
        const s = data.value;
        this.byte(t | 11);
        this.expr(storeRefAsPtr<Pinned<Switch>>(s)!.test);
        this.number(u64(storeRefAsPtr<Pinned<Switch>>(s)!.cases.length));
        for (const case_ of storeRefAsPtr<Pinned<Switch>>(s)!.cases) {
          this.optionalExpr(case_.value);
          this.stmts(case_.body);
        }
        return;
      }
      case AstStmtDataKind.STry: {
        const s = data.value;
        this.byte(t | 12);
        this.stmts(storeRefAsPtr<Pinned<Try>>(s)!.body);
        const catch_ = storeRefAsPtr<Pinned<Try>>(s)!.catch_;
        if (catch_ !== null) {
          this.byte(1);
          const binding = catch_.binding;
          if (binding !== null) this.binding(binding);
          else this.byte(NONE);
          this.stmts(catch_.body);
        } else {
          this.byte(NONE);
        }
        const finally_ = storeRefAsPtr<Pinned<Try>>(s)!.finally_;
        if (finally_ !== null) {
          this.stmts(finally_.stmts);
          return;
        }
        this.byte(NONE);
        return;
      }
      case AstStmtDataKind.SLabel: {
        const s = data.value;
        this.byte(t | 13);
        this.label(storeRefAsPtr<Pinned<Label>>(s)!.name.ref_);
        this.stmt(storeRefAsPtr<Pinned<Label>>(s)!.stmt);
        return;
      }
      case AstStmtDataKind.SWith: {
        const s = data.value;
        this.byte(t | 14);
        this.expr(storeRefAsPtr<Pinned<With>>(s)!.value);
        this.stmt(storeRefAsPtr<Pinned<With>>(s)!.body);
        return;
      }
      case AstStmtDataKind.SFunction: {
        const s = data.value;
        this.byte(t | 15);
        this.defer({ kind: PendingFunctionKind.Function, first: storeRefAsPtr<Pinned<SFunction>>(s)!.func, second: false });
        return;
      }
      case AstStmtDataKind.SClass: {
        const s = data.value;
        this.byte(t | 16);
        this.class(storeRefAsPtr<Pinned<AstSClass>>(s)!.class_, false);
        return;
      }
      case AstStmtDataKind.SExportDefault: {
        const s = data.value;
        this.byte(t | 17);
        const x = storeRefAsPtr<Pinned<ExportDefault>>(s)!.value;
        if (x.kind === StmtOrExprKind.Stmt) {
          const stmt = x.value;
          this.stmt(stmt);
          return;
        }
        const expr = x.value;
        this.expr(expr);
        return;
      }
      case AstStmtDataKind.SExportEquals: {
        const s = data.value;
        this.byte(t | 18);
        this.expr(storeRefAsPtr<Pinned<ExportEquals>>(s)!.value);
        return;
      }
      case AstStmtDataKind.SBreak: {
        const s = data.value;
        this.byte(t | 19);
        const label = storeRefAsPtr<Pinned<Break>>(s)!.label;
        if (label !== null) {
          this.label(label.ref_);
          return;
        }
        return;
      }
      case AstStmtDataKind.SContinue: {
        const s = data.value;
        this.byte(t | 20);
        const label = storeRefAsPtr<Pinned<Continue>>(s)!.label;
        if (label !== null) {
          this.label(label.ref_);
          return;
        }
        return;
      }
      case AstStmtDataKind.SDirective: {
        const s = data.value;
        this.byte(t | 21);
        this.bytes(s.value.value);
        return;
      }
      case AstStmtDataKind.SDebugger:
        this.byte(t | 22);
        return;
      case AstStmtDataKind.SImport: {
        const s = data.value;
        // What a chunk imports from and exports to other chunks changes with what the build put where, not with
        // the chunk's code: only what comes from a package or a builtin module is part of the module's name.
        if (this.importPath(storeRefAsPtr<Pinned<AstSImport>>(s)!.importRecordIndex)) {
          this.byte(t | 25);
          this.byte(
            bitOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.defaultName !== null) |
              (bitOf(storeRefAsPtr<Pinned<AstSImport>>(s)!.starNameLoc !== LOC_EMPTY) << 1),
          );
          this.number(u64(storeRefAsPtr<Pinned<AstSImport>>(s)!.items.length));
          for (const item of storeRefAsPtr<Pinned<AstSImport>>(s)!.items) this.bytes(item.alias);
          return;
        }
        return;
      }
      case AstStmtDataKind.SExportFrom: {
        const s = data.value;
        if (this.importPath(storeRefAsPtr<Pinned<ExportFrom>>(s)!.importRecordIndex)) {
          this.byte(t | 27);
          this.number(u64(storeRefAsPtr<Pinned<ExportFrom>>(s)!.items.length));
          for (const item of storeRefAsPtr<Pinned<ExportFrom>>(s)!.items) {
            this.bytes(item.originalName);
            this.bytes(item.alias);
          }
          return;
        }
        return;
      }
      case AstStmtDataKind.SExportStar: {
        const s = data.value;
        if (this.importPath(storeRefAsPtr<Pinned<ExportStar>>(s)!.importRecordIndex)) {
          this.byte(t | 28);
          this.byte(bitOf(storeRefAsPtr<Pinned<ExportStar>>(s)!.alias !== null));
          // TypeScript's, and what only a visit makes.
          return;
        }
        return;
      }
      case AstStmtDataKind.SExportClause:
      case AstStmtDataKind.SNamespace:
      case AstStmtDataKind.SEnum:
      case AstStmtDataKind.SComment:
      case AstStmtDataKind.SEmpty:
      case AstStmtDataKind.STypeScript:
      case AstStmtDataKind.SLazyExport:
        return;
    }
  }

  expr(this: Pinned<Walker>, expr: Expr): void {
    "use inline";
    if (this.enter()) {
      this.exprAtDepth(expr);
      this.leave();
    }
  }

  exprAtDepth(this: Pinned<Walker>, expr: Expr): void {
    const t = EXPR;
    // A long `a + b + c + ...` is as deep to the left as it is long, and `a.b().c()...` at its target: what each
    // link adds, then what is left of it.
    let expr2 = expr;
    outer: for (;;) {
      const data = expr2.data;
      switch (data.kind) {
        case AstExprDataKind.EBinary: {
          const e = data.value;
          this.byte(t | 1);
          this.bytes(tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Binary>>(e)!.op).text);
          this.expr(storeRefAsPtr<Pinned<Binary>>(e)!.right);
          expr2 = storeRefAsPtr<Pinned<Binary>>(e)!.left;
          break;
        }
        case AstExprDataKind.EDot: {
          const e = data.value;
          // Made by the visit pass or by other loaders; not in what is parsed here.
          this.byte(t | 7);
          this.byte(optionalChain(storeRefAsPtr<Pinned<Dot>>(e)!.optionalChain));
          this.bytes(storeRefAsPtr<Pinned<Dot>>(e)!.name);
          expr2 = storeRefAsPtr<Pinned<Dot>>(e)!.target;
          break;
        }
        case AstExprDataKind.EIndex: {
          const e = data.value;
          this.byte(t | 8);
          this.byte(optionalChain(storeRefAsPtr<Pinned<Index>>(e)!.optionalChain));
          this.key(storeRefAsPtr<Pinned<Index>>(e)!.index);
          expr2 = storeRefAsPtr<Pinned<Index>>(e)!.target;
          break;
        }
        case AstExprDataKind.ECall: {
          const e = data.value;
          this.byte(t | 9);
          this.byte(optionalChain(storeRefAsPtr<Pinned<Call>>(e)!.optionalChain));
          this.number(u64(storeRefAsPtr<Pinned<Call>>(e)!.args.length));
          for (const arg of storeRefAsPtr<Pinned<Call>>(e)!.args.all()) this.expr(arg);
          expr2 = storeRefAsPtr<Pinned<Call>>(e)!.target;
          break;
        }
        default:
          break outer;
      }
    }
    const data = expr2.data;
    {
      let e: boolean;
      switch (data.kind) {
        case AstExprDataKind.EBinary:
        case AstExprDataKind.EDot:
        case AstExprDataKind.EIndex:
        case AstExprDataKind.ECall:
          unreachable();
        case AstExprDataKind.EIdentifier:
          this.withName(data.value);
          return;
        case AstExprDataKind.EImportIdentifier:
          this.withName(data.value);
          return;
        case AstExprDataKind.EPrivateIdentifier: {
          const e = data.value;
          this.byte(t);
          this.privateName(e);
          return;
        }
        case AstExprDataKind.ECommonjsExportIdentifier:
          this.withName(data.value);
          return;
        case AstExprDataKind.ENameOfSymbol:
          this.withName(data.value.value.ref_);
          return;
        case AstExprDataKind.EUnary: {
          const e = data.value;
          this.byte(t | 2);
          this.byte(bitOf(codeIsPrefix(storeRefAsPtr<Pinned<Unary>>(e)!.op)));
          this.bytes(tableGetPtrConst(TABLE, storeRefAsPtr<Pinned<Unary>>(e)!.op).text);
          this.expr(storeRefAsPtr<Pinned<Unary>>(e)!.value);
          return;
        }
        case AstExprDataKind.EArrow:
          this.defer({ kind: PendingFunctionKind.Arrow, first: storeRefAsPtr<Pinned<Arrow>>(data.value)!, second: expr2.loc });
          return;
        case AstExprDataKind.EFunction:
          this.defer({ kind: PendingFunctionKind.Function, first: storeRefAsPtr<Pinned<EFunction>>(data.value)!.func, second: true });
          return;
        case AstExprDataKind.EClass:
          this.class(storeRefAsPtr<Pinned<AstGClass>>(data.value)!, true);
          return;
        case AstExprDataKind.EArray: {
          const e = data.value;
          this.byte(t | 3);
          this.number(u64(storeRefAsPtr<EArray>(e)!.items.length));
          for (const item of storeRefAsPtr<EArray>(e)!.items.all()) this.expr(item);
          return;
        }
        case AstExprDataKind.EObject: {
          const e = data.value;
          this.byte(t | 4);
          this.number(u64(storeRefAsPtr<EObject>(e)!.properties.length));
          for (const property of storeRefAsPtr<EObject>(e)!.properties.all()) {
            this.byte(propertyKind(property.kind));
            this.byte(
              bitOf((property.flags & (1 << AstProperty.IsComputed)) !== 0) |
                (bitOf((property.flags & (1 << AstProperty.IsMethod)) !== 0) << 1) |
                (bitOf((property.flags & (1 << AstProperty.WasShorthand)) !== 0) << 2),
            );
            this.optionalKey(property.key);
            this.valueOfProperty(property);
          }
          return;
        }
        case AstExprDataKind.ESpread: {
          const e = data.value;
          this.byte(t | 5);
          this.expr(storeRefAsPtr<Pinned<Spread>>(e)!.value);
          return;
        }
        case AstExprDataKind.EIf: {
          // `a ? b : c ? d : ...` is as deep to the right as it is long.
          let e = data.value;
          for (;;) {
            this.byte(t | 6);
            this.expr(storeRefAsPtr<Pinned<AstEIf>>(e)!.test);
            this.expr(storeRefAsPtr<Pinned<AstEIf>>(e)!.yes);
            const data = storeRefAsPtr<Pinned<AstEIf>>(e)!.no.data;
            if (data.kind === AstExprDataKind.EIf) {
              e = data.value;
            } else {
              this.expr(storeRefAsPtr<Pinned<AstEIf>>(e)!.no);
              return;
            }
          }
          return;
        }
        case AstExprDataKind.ENew: {
          const e = data.value;
          this.byte(t | 10);
          this.expr(storeRefAsPtr<Pinned<New>>(e)!.target);
          this.number(u64(storeRefAsPtr<Pinned<New>>(e)!.args.length));
          for (const arg of storeRefAsPtr<Pinned<New>>(e)!.args.all()) this.expr(arg);
          return;
        }
        case AstExprDataKind.EImport: {
          const e = data.value;
          this.byte(t | 11);
          // What is imported is a name, unless it is a chunk's path: that is a name a build gave it.
          const data2 = storeRefAsPtr<Pinned<AstEImport>>(e)!.expr.data;
          done: {
            if (data2.kind === AstExprDataKind.EString) {
              const path = data2.value;
              if (storeRefAsPtr<Pinned<EString>>(path)!.isUtf8() && this.isPathOfAChunk(storeRefAsPtr<Pinned<EString>>(path)!.slice8()))
                break done;
            }
            this.key(storeRefAsPtr<Pinned<AstEImport>>(e)!.expr);
          }
          this.expr(storeRefAsPtr<Pinned<AstEImport>>(e)!.options);
          return;
        }
        case AstExprDataKind.EAwait: {
          const e = data.value;
          this.byte(t | 12);
          this.frame().awaits = true;
          this.expr(storeRefAsPtr<Pinned<Await>>(e)!.value);
          return;
        }
        case AstExprDataKind.EYield: {
          const e = data.value;
          this.byte(t | 13);
          this.byte(bitOf(storeRefAsPtr<Pinned<Yield>>(e)!.isStar));
          this.optionalExpr(storeRefAsPtr<Pinned<Yield>>(e)!.value);
          return;
        }
        case AstExprDataKind.ETemplate: {
          const e = data.value;
          this.byte(t | 14);
          const tag = storeRefAsPtr<Pinned<Template>>(e)!.tag;
          this.optionalExpr(tag !== null ? tag.expr : null);
          this.number(u64(storeRefAsPtr<Pinned<Template>>(e)!.getParts().length));
          for (const part of storeRefAsPtr<Pinned<Template>>(e)!.getParts()) this.expr(part.value);
          return;
        }
        case AstExprDataKind.EString:
          this.byte(STRING);
          return;
        case AstExprDataKind.ENumber: {
          const e = data.value;
          this.byte(NUMBER);
          this.number(bitsOf(e));
          return;
        }
        case AstExprDataKind.EBigInt: {
          const e = data.value;
          this.byte(t | 15);
          this.bytes(storeRefAsPtr<Pinned<BigInt>>(e)!.value);
          return;
        }
        case AstExprDataKind.ERegExp: {
          const e = data.value;
          this.byte(t | 16);
          this.bytes(storeRefAsPtr<Pinned<ERegExp>>(e)!.value);
          return;
        }
        case AstExprDataKind.EBoolean:
          e = data.value;
          break;
        case AstExprDataKind.EBranchBoolean:
          e = data.value;
          break;
        case AstExprDataKind.EInlinedEnum:
          this.expr(storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value);
          return;
        case AstExprDataKind.EThis:
          this.byte(t | 18);
          return;
        case AstExprDataKind.ESuper:
          this.byte(t | 19);
          return;
        case AstExprDataKind.ENull:
          this.byte(t | 20);
          return;
        case AstExprDataKind.EUndefined:
          this.byte(t | 21);
          return;
        case AstExprDataKind.ENewTarget:
          this.byte(t | 22);
          return;
        case AstExprDataKind.EImportMeta:
          this.byte(t | 23);
          return;
        case AstExprDataKind.EMissing:
          this.byte(t | 24);
          return;
        case AstExprDataKind.EJsxElement:
        case AstExprDataKind.EObjectJSON:
        case AstExprDataKind.EArrayJSON:
        case AstExprDataKind.ERequireString:
        case AstExprDataKind.ERequireResolveString:
        case AstExprDataKind.ERequireCallTarget:
        case AstExprDataKind.ERequireResolveCallTarget:
        case AstExprDataKind.EImportMetaMain:
        case AstExprDataKind.ERequireMain:
        case AstExprDataKind.ESpecial:
          this.byte(t | 25);
          return;
      }
      this.byte(t | 17);
      this.byte(bitOf(e));
      return;
    }
  }

  /** The value of a property and what a field is initialized to: a function there is named with the property. */
  valueOfProperty(this: Pinned<Walker>, property: Pinned<AstGProperty>): void {
    const all: Lasting<(Expr | null)[]> = [property.value, property.initializer];
    for (const value of all) {
      const key = property.key;
      if (key !== null && value !== null) {
        const holds =
          (property.flags & (1 << AstProperty.IsComputed)) === 0 &&
          (value.data.kind === AstExprDataKind.EArrow || value.data.kind === AstExprDataKind.EFunction);
        if (holds)
          this.keyOfNextFunction = [key, propertyKind(property.kind) | (bitOf((property.flags & (1 << AstProperty.IsStatic)) !== 0) << 4)];
      }
      this.optionalExpr(value);
      // (Too deep to have been walked.)
      this.keyOfNextFunction = null;
    }
  }

  /** The name of a property: a string there is a name, and says what it says. */
  key(this: Pinned<Walker>, key: Expr): void {
    "use inline";
    const data = key.data;
    if (data.kind === AstExprDataKind.EString) {
      const name = data.value;
      this.string(storeRefAsPtr<Pinned<EString>>(name)!);
      return;
    }
    this.expr(key);
  }

  optionalKey(this: Pinned<Walker>, key: Expr | null): void {
    if (key !== null) {
      this.key(key);
      return;
    }
    this.byte(NONE);
  }
}

/**
 * Of one function's own code: fits the smallest stack this runs on (a bundler thread's, in a debug build) with room to
 * spare.
 */
const MAX_DEPTH: u32 = 0x200;

/**
 * A function met in the code around it. It is walked after that code, from `Walker.run`, so that neither the stack
 * nor the depth count grows with how deeply functions are nested.
 */
class Pending implements Value {
  constructor(
    readonly function_: PendingFunction,
    readonly key: [Expr, u8] | null,
    readonly privateNames: Inline<
      Pinned<
        Vec<
          Pinned<
            Rc<
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>,
              Pinned<HashMap<Bytes, u32, AutoHashContext, typeof OfAutoHashContext25>>
            >
          >
        >
      >
    >,
    readonly fields: [usize, usize] | null,
  ) {}
}

const enum PendingFunctionKind {
  Function,
  Arrow,
  StaticBlock,
}
type PendingFunction =
  | { readonly kind: PendingFunctionKind.Function; readonly first: Pinned<Fn>; readonly second: boolean }
  | { readonly kind: PendingFunctionKind.Arrow; readonly first: Pinned<Arrow>; readonly second: Loc }
  | { readonly kind: PendingFunctionKind.StaticBlock; readonly value: Pinned<ClassStaticBlock> };

/** A function whose own code was walked, and whose functions are being. */
class Open implements Value {
  constructor(
    /** Last first. */
    readonly pending: Inline<Pinned<Vec<Pinned<Pending>>>>,
    readonly start: i32 | null,
    readonly bodyStart: i32 | null,
    readonly innerBody: InnerBody,
    /** The class fields it is in (`Walker.fields`), whose function is named with it. */
    readonly fields: [usize, usize] | null,
  ) {}
}

const FUNCTION: u8 = 1;
const ARROW: u8 = 2;
const CLASS: u8 = 3;
const LOCAL: u8 = 4;
const STRING: u8 = 5;
const NUMBER: u8 = 6;
const END: u8 = 7;
const NONE: u8 = 8;
const CONSTRUCTOR: u8 = 11;
const OF_MODULE: u8 = 12;
const FREE: u8 = 13;
const LABEL: u8 = 14;
const TOO_DEEP: u8 = 15;
const STMT: u8 = 64;
const EXPR: u8 = 128;
const BINDING: u8 = 192;

function propertyKind(kind: PropertyKind): u8 {
  return kind as int as u8;
}

function localKind(kind: Kind): u8 {
  "use inline";
  switch (kind) {
    case Kind.KVar:
      return 0;
    case Kind.KLet:
      return 1;
    case Kind.KConst:
      return 2;
    case Kind.KUsing:
      return 3;
    default:
      return 4;
  }
}

function optionalChain(chain: OptionalChain | null): u8 {
  "use inline";
  if (chain === null) return 0;
  if (chain !== null && chain === OptionalChain.Start) return 1;
  return 2;
}

/** Whether JavaScriptCore makes an inner function of a function's body. */
const enum InnerBody {
  None,
  /** A generator's. */
  Always,
  /** An async function's: not of a body that does not await. */
  IfItAwaits,
}
