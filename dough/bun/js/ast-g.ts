import { fixedOf } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { madeFixed } from "../rust/rows.ts";
import { NO_REF } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Stmt } from "./ast-stmt.ts";
import { Binding } from "./ast-binding.ts";
import { ENUM_SET_FUNCTION_NONE, ENUM_SET_PROPERTY_NONE, PropertyFlag, SOURCE_RANGE_NONE, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { exprDataCanBeMoved } from "./ast-expr-2.ts";
import { MetadataKind } from "./ast-ts.ts";
import type { Metadata } from "./ast-ts.ts";
import { LocRef } from "./ast-nodes.ts";
import { NO_ARGS, NO_EXPRS, NO_PROPERTYS, NO_STMTS } from "./tables.ts";

export class Decl {
  constructor(
    public binding: Binding,
    public value: Expr | null,
  ) {}

  static initial(): Decl {
    return new Decl(Binding.initial(), null);
  }

  copy(): Decl {
    return new Decl(this.binding, this.value);
  }

  become(other: Own<Decl>): void {
    this.binding = other.binding;
    this.value = other.value;
  }
}

export class NamespaceAlias {
  constructor(
    readonly namespaceRef: SymbolRef,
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

export class Class {
  constructor(
    public classKeyword: SourceRange,
    public tsDecorators: Fixed<Expr>,
    public className: LocRef | null,
    public extends_: Expr | null,
    public bodyLoc: Loc,
    public closeBraceLoc: Loc,
    public properties: Fixed<Property>,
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
     * `Ref::NONE` otherwise, including for TypeScript experimental decorators.
     */
    public innerClassRef: SymbolRef,
  ) {}

  static initial(): Class {
    return new Class(SOURCE_RANGE_NONE, NO_EXPRS, null, null, -1, -1, NO_PROPERTYS, false, false, false, NO_REF);
  }

  canBeMoved(): boolean {
    if (this.extends_ !== null) return false;
    if (this.hasDecorators) return false;
    for (const property of this.properties) {
      if (property.kind === PropertyKind.ClassStaticBlock) return false;
      const f = property.flags;
      if ((f & (1 << PropertyFlag.IsComputed)) !== 0 || (f & (1 << PropertyFlag.IsSpread)) !== 0) return false;
      if (
        (property.kind === PropertyKind.Normal || property.kind === PropertyKind.AutoAccessor) &&
        (f & (1 << PropertyFlag.IsStatic)) !== 0
      ) {
        for (const val of [property.value, property.initializer]) {
          if (val !== null) {
            const data = val.data;
            if (data.kind !== ExprTag.EArrow && data.kind !== ExprTag.EFunction) if (!exprDataCanBeMoved(val.data)) return false;
          }
        }
      }
    }
    return true;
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

  become(other: Own<Class>): void {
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
}

export function deepCloneDecorators(decorators: Fixed<Expr>): Fixed<Expr> {
  const clones: Expr[] = [];
  for (const decorator of decorators) clones.push(decorator.deepCloneNoDetach());
  return fixedOf(clones);
}

export class Comment implements Value {
  constructor(
    readonly loc: Loc,
    readonly text: Bytes,
  ) {}
}

export class ClassStaticBlock {
  constructor(
    public stmts: Fixed<Stmt>,
    readonly loc: Loc,
  ) {}
}

export class Property {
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
    public classStaticBlock: ClassStaticBlock | null,
    public tsDecorators: Fixed<Expr>,
    public key: Expr | null,
    public value: Expr | null,
    public tsMetadata: Metadata,
  ) {}

  static initial(): Property {
    return new Property(null, PropertyKind.Normal, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, null, null, { kind: MetadataKind.MNone });
  }

  /**
   * Re-borrow `class_static_block` as `Option<&ClassStaticBlock>`. Routes
   * through `StoreRef::Deref` so callers (printer/visitor/can-be-removed
   * analysis) need no `unsafe`.
   */
  classStaticBlockRef(): ClassStaticBlock | null {
    "use inline";
    return this.classStaticBlock;
  }

  /**
   * Mutable sibling of [`class_static_block_ref`]. Routes through
   * `StoreRef::DerefMut` (same arena contract: callers must not hold an
   * overlapping `&`/`&mut` to the same `ClassStaticBlock` — upheld by the
   * single-threaded visitor pass).
   */
  classStaticBlockMut(): ClassStaticBlock | null {
    "use inline";
    return this.classStaticBlock;
  }

  deepClone(): Property {
    let classStaticBlock: ClassStaticBlock | null = null;
    const csbRef = this.classStaticBlockRef();
    if (csbRef !== null) {
      const newBlock = new ClassStaticBlock(csbRef.stmts, csbRef.loc);
      classStaticBlock = newBlock;
    }
    const { initializer: init, key, value } = this;
    return new Property(
      init !== null ? init.deepCloneNoDetach() : null,
      this.kind,
      this.flags,
      classStaticBlock,
      deepCloneDecorators(this.tsDecorators),
      key !== null ? key.deepCloneNoDetach() : null,
      value !== null ? value.deepCloneNoDetach() : null,
      this.tsMetadata,
    );
  }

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

  become(other: Own<Property>): void {
    this.initializer = other.initializer;
    this.kind = other.kind;
    this.flags = other.flags;
    this.classStaticBlock = other.classStaticBlock;
    this.tsDecorators = other.tsDecorators;
    this.key = other.key;
    this.value = other.value;
    this.tsMetadata = other.tsMetadata;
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
    readonly stmts: Fixed<Stmt>,
  ) {}

  withStmts(stmts: Fixed<Stmt>): FnBody {
    return new FnBody(this.loc, stmts);
  }
}

export class Fn {
  constructor(
    public name: LocRef | null,
    public openParensLoc: Loc,
    public args: Fixed<Arg>,
    public body: FnBody,
    public argumentsRef: SymbolRef,
    public flags: u8,
    public returnTsMetadata: Metadata,
  ) {}

  static initial(): Fn {
    return new Fn(null, -1, NO_ARGS, new FnBody(-1, NO_STMTS), NO_REF, ENUM_SET_FUNCTION_NONE, { kind: MetadataKind.MNone });
  }

  deepClone(): Fn {
    const srcArgs = this.args;
    const args = madeFixed(srcArgs.length, () => Arg.initial());
    for (let i = 0; i < args.length; i++) args[i] = srcArgs[i].deepClone();
    return new Fn(this.name, this.openParensLoc, fixedOf(args), this.body, this.argumentsRef, this.flags, this.returnTsMetadata);
  }

  copy(): Fn {
    return new Fn(this.name, this.openParensLoc, this.args, this.body, this.argumentsRef, this.flags, this.returnTsMetadata);
  }

  become(other: Own<Fn>): void {
    this.name = other.name;
    this.openParensLoc = other.openParensLoc;
    this.args = other.args;
    this.body = other.body;
    this.argumentsRef = other.argumentsRef;
    this.flags = other.flags;
    this.returnTsMetadata = other.returnTsMetadata;
  }
}

export class Arg {
  constructor(
    readonly tsDecorators: Fixed<Expr>,
    public binding: Binding,
    public default_: Expr | null,
    readonly isTypescriptCtorField: boolean,
    readonly tsMetadata: Metadata,
  ) {}

  static initial(): Arg {
    return new Arg(NO_EXPRS, Binding.initial(), null, false, { kind: MetadataKind.MNone });
  }

  deepClone(): Arg {
    const d = this.default_;
    return new Arg(
      deepCloneDecorators(this.tsDecorators),
      this.binding,
      d !== null ? d.deepCloneNoDetach() : null,
      this.isTypescriptCtorField,
      this.tsMetadata,
    );
  }
}
