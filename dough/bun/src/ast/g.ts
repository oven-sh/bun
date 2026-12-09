"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { Binding } from "./binding.ts";
import { type Data, DataKind, type Expr, dataCanBeMoved } from "./expr.ts";
import {
  type AstRef,
  FUNCTION_NONE,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  Property as AstProperty,
  RANGE_NONE,
  REF_NONE,
  type Range,
} from "./index.ts";
import { type LocRef, storeRefAsPtr, storeRefFromBump, storeSliceFromVec } from "./nodes.ts";
import { Return } from "./s.ts";
import { Stmt } from "./stmt.ts";
import { type Metadata, MetadataKind } from "./ts.ts";
import { astAllocVecFromSlice } from "../bun-alloc/index.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import { alloc, allocSliceFillDefault2, allocSliceFillWith } from "../model/alloc/mimalloc-arena.ts";
import { append_GClass } from "../model/ast/expr/data.ts";

export class Decl implements Value {
  constructor(
    public binding: Binding,
    public value: Expr | null,
  ) {}

  copy(): Decl {
    return new Decl(this.binding, this.value);
  }

  moved(): Decl {
    return new Decl(this.binding, this.value);
  }

  become(this: Pinned<Decl>, other: Decl): void {
    this.binding = other.binding;
    this.value = other.value;
  }

  static default(): Decl {
    return new Decl(Binding.default(), null);
  }
}

export class NamespaceAlias implements Value {
  constructor(
    readonly namespaceRef: AstRef,
    readonly alias: Bytes,
    readonly wasOriginallyPropertyAccess: boolean,
    readonly importRecordIndex: u32,
  ) {}
}

export class ExportStarAlias implements Value {
  constructor(
    readonly loc: Loc,
    readonly originalName: Bytes,
  ) {}
}

export class Class implements Value {
  constructor(
    public classKeyword: Range,
    public tsDecorators: Lasting<Expr[]>,
    public className: LocRef | null,
    public extends_: Expr | null,
    public bodyLoc: Loc,
    public closeBraceLoc: Loc,
    public properties: Lasting<Pinned<Property>[]>,
    public hasDecorators: boolean,
    public shouldLowerStandardDecorators: boolean,
    /**
     * `useDefineForClassFields: false` turned the instance fields into
     * assignments in the constructor.
     */
    public assignsFieldsInConstructor: boolean,
    /**
     * What the body reads the class name as when standard (TC39) class
     * decorators are lowered: the lowering assigns the decorated class to it.
     * `Ref.NONE` otherwise, including for TypeScript experimental decorators.
     */
    public innerClassRef: AstRef,
  ) {}

  moved(): Class {
    return new Class(
      this.classKeyword,
      this.tsDecorators,
      this.className,
      this.extends_,
      this.bodyLoc,
      this.closeBraceLoc,
      this.properties,
      this.hasDecorators,
      this.shouldLowerStandardDecorators,
      this.assignsFieldsInConstructor,
      this.innerClassRef,
    );
  }

  become(this: Pinned<Class>, other: Class): void {
    this.classKeyword = other.classKeyword;
    this.tsDecorators = other.tsDecorators;
    this.className = other.className;
    this.extends_ = other.extends_;
    this.bodyLoc = other.bodyLoc;
    this.closeBraceLoc = other.closeBraceLoc;
    this.properties = other.properties;
    this.hasDecorators = other.hasDecorators;
    this.shouldLowerStandardDecorators = other.shouldLowerStandardDecorators;
    this.assignsFieldsInConstructor = other.assignsFieldsInConstructor;
    this.innerClassRef = other.innerClassRef;
  }

  copy(): Class {
    return new Class(
      this.classKeyword,
      this.tsDecorators,
      this.className,
      this.extends_,
      this.bodyLoc,
      this.closeBraceLoc,
      this.properties,
      this.hasDecorators,
      this.shouldLowerStandardDecorators,
      this.assignsFieldsInConstructor,
      this.innerClassRef,
    );
  }

  static default(): Class {
    "use inline";
    return new Class(
      /* classKeyword */ RANGE_NONE,
      /* tsDecorators */ [],
      /* className */ null,
      /* extends_ */ null,
      /* bodyLoc */ LOC_EMPTY,
      /* closeBraceLoc */ LOC_EMPTY,
      /* properties */ [],
      /* hasDecorators */ false,
      /* shouldLowerStandardDecorators */ false,
      /* assignsFieldsInConstructor */ false,
      /* innerClassRef */ REF_NONE,
    );
  }

  canBeMoved(this: Pinned<Class>): boolean {
    if (this.extends_ !== null) return false;
    if (this.hasDecorators) return false;
    for (const property of this.properties) {
      if (property.kind === PropertyKind.ClassStaticBlock) return false;
      const f = property.flags;
      if ((f & (1 << AstProperty.IsComputed)) !== 0 || (f & (1 << AstProperty.IsSpread)) !== 0) return false;
      if (
        ((property.kind as PropertyKind) === PropertyKind.Normal || (property.kind as PropertyKind) === PropertyKind.AutoAccessor) &&
        (f & (1 << AstProperty.IsStatic)) !== 0
      ) {
        const exprs: Lasting<(Expr | null)[]> = [property.value, property.initializer];
        for (const val of exprs) {
          if (val === null) continue;
          const data = val.data;
          if (!(data.kind === DataKind.EArrow || data.kind === DataKind.EFunction) && !dataCanBeMoved(val.data)) return false;
        }
      }
    }
    return true;
  }

  intoDataStore(this: Pinned<Class>): Data {
    return { kind: DataKind.EClass, value: append_GClass(this) };
  }
}

export function deepCloneDecorators(decorators: Lasting<Expr[]>, stackCheck: StackCheck): Lasting<Expr[]> {
  "use inline";
  const clones = pinned(roomy<Expr>(decorators.length));
  for (const decorator of decorators) clones.push(decorator.deepCloneNoDetach(stackCheck));
  return storeSliceFromVec(clones);
}

export class Comment implements Value {
  constructor(readonly text: Bytes) {}
}

export class ClassStaticBlock implements Value {
  constructor(
    readonly stmts: Inline<Pinned<Vec<Stmt>>>,
    readonly loc: Loc,
  ) {}
}

export class Property implements Value {
  constructor(
    /**
     * This is used when parsing a pattern that uses default values:
     *
     *   [a = 1] = [];
     *   ({a = 1} = {});
     *
     * It's also used for class fields:
     *
     *   class Foo { a = 1 }
     *
     */
    public initializer: Expr | null,
    public kind: PropertyKind,
    public flags: u8,
    public classStaticBlock: Pinned<ClassStaticBlock> | null,
    public tsDecorators: Lasting<Expr[]>,
    public key: Expr | null,
    public value: Expr | null,
    public tsMetadata: Metadata,
  ) {}

  copy(): Property {
    return new Property(
      this.initializer,
      this.kind,
      this.flags,
      this.classStaticBlock,
      this.tsDecorators,
      this.key,
      this.value,
      this.tsMetadata,
    );
  }

  become(this: Pinned<Property>, other: Property): void {
    this.initializer = other.initializer;
    this.kind = other.kind;
    this.flags = other.flags;
    this.classStaticBlock = other.classStaticBlock;
    this.tsDecorators = other.tsDecorators;
    this.key = other.key;
    this.value = other.value;
    this.tsMetadata = other.tsMetadata;
  }

  moved(): Property {
    return new Property(
      this.initializer,
      this.kind,
      this.flags,
      this.classStaticBlock,
      this.tsDecorators,
      this.key,
      this.value,
      this.tsMetadata,
    );
  }

  static default(): Property {
    "use inline";
    return new Property(
      /* initializer */ null,
      PropertyKind.Normal,
      /* flags */ PROPERTY_NONE,
      /* classStaticBlock */ null,
      /* tsDecorators */ [],
      /* key */ null,
      /* value */ null,
      { kind: MetadataKind.MNone },
    );
  }

  /**
   * Re-borrow `classStaticBlock` as `Option<&ClassStaticBlock>`. Routes
   * through `StoreRef::Deref` so callers (printer/visitor/can-be-removed
   * analysis) need no `unsafe`.
   */
  classStaticBlockRef(this: Pinned<Property>): Pinned<ClassStaticBlock> | null {
    "use inline";
    const classStaticBlock = this.classStaticBlock;
    return classStaticBlock !== null ? storeRefAsPtr<Pinned<ClassStaticBlock>>(classStaticBlock)! : null;
  }

  /**
   * Mutable sibling of `classStaticBlockRef`. Routes through
   * `StoreRef::DerefMut` (same arena contract: callers must not hold an
   * overlapping `&`/`&mut` to the same `ClassStaticBlock` — upheld by the
   * single-threaded visitor pass).
   */
  classStaticBlockMut(this: Pinned<Property>): Pinned<ClassStaticBlock> | null {
    "use inline";
    const classStaticBlock = this.classStaticBlock;
    return classStaticBlock !== null ? storeRefAsPtr<Pinned<ClassStaticBlock>>(classStaticBlock)! : null;
  }

  deepClone(this: Pinned<Property>, stackCheck: StackCheck): Property {
    let classStaticBlock: Pinned<ClassStaticBlock> | null = null;
    const csbRef = this.classStaticBlockRef();
    if (csbRef !== null) {
      const loc = csbRef.loc;
      const stmts = pinned(astAllocVecFromSlice(vecSlice<Vec<Stmt>, Stmt>(csbRef.stmts)));
      const newBlock = alloc<Pinned<ClassStaticBlock>>(new ClassStaticBlock(stmts.moved(), loc));
      classStaticBlock = storeRefFromBump<Pinned<ClassStaticBlock>>(newBlock);
    }
    const init = this.initializer;
    const initializer = init !== null ? init.deepCloneNoDetach(stackCheck) : null;
    const tsDecorators = deepCloneDecorators(this.tsDecorators, stackCheck);
    const key = this.key;
    const expr = key !== null ? key.deepCloneNoDetach(stackCheck) : null;
    const value = this.value;
    return new Property(
      initializer,
      this.kind,
      this.flags,
      classStaticBlock,
      tsDecorators,
      /* key */ expr,
      value !== null ? value.deepCloneNoDetach(stackCheck) : null,
      this.tsMetadata,
    );
  }
}

export function FromFrom(propertyKind: PropertyKind): string {
  switch (propertyKind) {
    case PropertyKind.Normal:
      return "normal";
    case PropertyKind.Get:
      return "get";
    case PropertyKind.Set:
      return "set";
    case PropertyKind.Spread:
      return "spread";
    case PropertyKind.Declare:
      return "declare";
    case PropertyKind.Abstract:
      return "abstract";
    case PropertyKind.ClassStaticBlock:
      return "class_static_block";
    default:
      return "auto_accessor";
  }
}

export const enum PropertyKind {
  Normal,
  Get,
  Set,
  Spread,
  Declare,
  Abstract,
  ClassStaticBlock,
  AutoAccessor,
}

export class FnBody implements Value {
  constructor(
    readonly loc: Loc,
    readonly stmts: Lasting<Stmt[]>,
  ) {}

  withStmts(value: Lasting<Stmt[]>): FnBody {
    "use inline";
    return new FnBody(this.loc, value);
  }

  static initReturnExpr(expr: Expr): FnBody {
    const stmts = allocSliceFillWith(1, given => Stmt.alloc(pinned(new Return(expr)), expr.loc));
    return new FnBody(expr.loc, stmts);
  }
}

export class Fn implements Value {
  constructor(
    public name: LocRef | null,
    public openParensLoc: Loc,
    public args: Lasting<Pinned<Arg>[]>,
    public body: FnBody,
    public argumentsRef: AstRef,
    public flags: u8,
    public returnTsMetadata: Metadata,
  ) {}

  moved(): Fn {
    return new Fn(this.name, this.openParensLoc, this.args, this.body, this.argumentsRef, this.flags, this.returnTsMetadata);
  }

  become(this: Pinned<Fn>, other: Fn): void {
    this.name = other.name;
    this.openParensLoc = other.openParensLoc;
    this.args = other.args;
    this.body = other.body;
    this.argumentsRef = other.argumentsRef;
    this.flags = other.flags;
    this.returnTsMetadata = other.returnTsMetadata;
  }

  copy(): Fn {
    return new Fn(this.name, this.openParensLoc, this.args, this.body, this.argumentsRef, this.flags, this.returnTsMetadata);
  }

  static default(): Fn {
    return new Fn(
      /* name */ null,
      /* openParensLoc */ LOC_EMPTY,
      /* args */ [],
      new FnBody(LOC_EMPTY, []),
      /* argumentsRef */ REF_NONE,
      /* flags */ FUNCTION_NONE,
      /* returnTsMetadata */ { kind: MetadataKind.MNone },
    );
  }

  deepClone(this: Pinned<Fn>, stackCheck: StackCheck): Fn {
    const srcArgs = this.args;
    const args = allocSliceFillDefault2(srcArgs.length, Arg.default);
    const end = args.length;
    for (let i = 0; i < end; i++) {
      const next = pinned(srcArgs[i].deepClone(stackCheck));
      args[i] = next;
    }
    return new Fn(this.name, this.openParensLoc, args, this.body, this.argumentsRef, this.flags, this.returnTsMetadata);
  }
}

export class Arg implements Value {
  constructor(
    public tsDecorators: Lasting<Expr[]>,
    public binding: Binding,
    public default_: Expr | null,
    readonly isTypescriptCtorField: boolean,
    readonly tsMetadata: Metadata,
  ) {}

  copy(): Arg {
    return new Arg(this.tsDecorators, this.binding, this.default_, this.isTypescriptCtorField, this.tsMetadata);
  }

  static default(): Pinned<Arg> {
    return Arg.default2();
  }

  static default2(): Arg {
    "use inline";
    return new Arg(/* tsDecorators */ [], Binding.default(), /* default_ */ null, /* isTypescriptCtorField */ false, {
      kind: MetadataKind.MNone,
    });
  }

  deepClone(this: Pinned<Arg>, stackCheck: StackCheck): Arg {
    const tsDecorators = deepCloneDecorators(this.tsDecorators, stackCheck);
    const d = this.default_;
    return new Arg(
      tsDecorators,
      this.binding,
      /* default_ */ d !== null ? d.deepCloneNoDetach(stackCheck) : null,
      this.isTypescriptCtorField,
      this.tsMetadata,
    );
  }
}
