"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { subarray } from "dough";
import { query } from "../../ahead.ts";
import type { File } from "../runner.ts";
import { TsNode } from "./node.ts";
import { SymbolList, TsSymbol } from "./symbol.ts";
import { Type, TypeList } from "./ty.ts";
import type { IndexInfoData, SignatureInfo, TypePredicateData } from "../../sema/check/services/vocabulary.ts";
import type { SigId } from "../../sema/types.ts";

/** `ts.Signature` */
export class Signature implements Value {
  constructor(
    readonly file: File,
    readonly id: SigId,
  ) {}

  static new(file: File, id: SigId): Signature {
    return new Signature(file, id);
  }

  info(): SignatureInfo {
    "use inline";
    return query<SignatureInfo>(this.file, q => q.signatureInfo(this.id));
  }

  /**
   * `signature.parameters`, `signature.getParameters()`. The `this` parameter isn't included. A parameter's type is
   * `TsSymbol.getType`, already instantiated.
   */
  parameters(): SymbolList {
    return SymbolList.new(this.file, this.info().parameters);
  }

  /** `signature.getParameters()` */
  getParameters(): SymbolList {
    return this.parameters();
  }

  /** `signature.typeParameters`, `signature.getTypeParameters()`. Empty where TypeScript has `undefined`. */
  typeParameters(): TypeList {
    return TypeList.new(this.file, this.info().typeParameters);
  }

  /** `signature.thisParameter` */
  thisParameter(): TsSymbol | null {
    "use inline";
    const thisParameter2 = this.info().thisParameter;
    return thisParameter2 !== null ? TsSymbol.new(this.file, thisParameter2) : null;
  }

  /** `signature.declaration`, `signature.getDeclaration()` */
  declaration(): TsNode | null {
    "use inline";
    const declaration2 = this.info().declaration;
    return declaration2 !== null ? TsNode.of(this.file, declaration2) : null;
  }

  /** `signature.getReturnType()`, `checker.getReturnTypeOfSignature(signature)` */
  getReturnType(): Type {
    "use inline";
    return Type.new(
      this.file,
      query(this.file, q => q.returnTypeOfSignature(this.id)),
    );
  }

  /** `checker.getTypePredicateOfSignature(signature)` */
  getTypePredicate(): TypePredicate | null {
    "use inline";
    const data = query(this.file, q => q.typePredicateOfSignature(this.id));
    if (data === null) return null;
    return new TypePredicate(this.file, data);
  }

  /** The text of the `deprecated` tag in `signature.getJsDocTags()`. */
  deprecation(): Bytes | null {
    "use inline";
    return query<Bytes | null>(this.file, q => q.deprecationOfSignature(this.id));
  }
}

/** A list of signatures. */
export class SignatureList implements Value {
  constructor(
    readonly file: File,
    readonly ids: Lasting<SigId[]>,
  ) {}

  static new(file: File, ids: Lasting<SigId[]>): SignatureList {
    return new SignatureList(file, ids);
  }

  len(): usize {
    return this.ids.length;
  }

  isEmpty(): boolean {
    return this.ids.length === 0;
  }

  get(i: usize): Signature | null {
    "use inline";
    return i < this.ids.length ? Signature.new(this.file, this.ids[i]) : null;
  }

  first(): Signature | null {
    return this.get(0);
  }

  iter(): SignatureIter {
    "use inline";
    const ids = this.ids;
    return new SignatureIter(this.file, ids);
  }

  intoIter(): SignatureIter {
    return this.iter();
  }
}

export class SignatureIter implements Value {
  constructor(
    readonly file: File,
    public ids: Lasting<SigId[]>,
  ) {}

  next(this: Pinned<SignatureIter>): Signature | null {
    "use inline";
    const left = this.ids;
    if (left.length > 0) this.ids = subarray(left, 1);
    return left.length > 0 ? Signature.new(this.file, left[0]) : null;
  }
}

/** `ts.TypePredicate`: `x is T`, `asserts x` */
export class TypePredicate implements Value {
  constructor(
    readonly file: File,
    readonly data: TypePredicateData,
  ) {}

  /** `predicate.parameterIndex`. `null` for `this`. */
  parameterIndex(): usize | null {
    return this.data.parameterIndex;
  }

  /** `predicate.type`. `null` for `asserts x`. */
  ty(): Type | null {
    "use inline";
    const ty2 = this.data.ty;
    return ty2 !== null ? Type.new(this.file, ty2) : null;
  }
}

/** `ts.IndexInfo`: `[key: keyType]: type` */
export class IndexInfo implements Value {
  constructor(
    readonly file: File,
    readonly data: IndexInfoData,
  ) {}

  static new(file: File, data: IndexInfoData): IndexInfo {
    return new IndexInfo(file, data);
  }

  /** `info.keyType` */
  keyType(): Type {
    return Type.new(this.file, this.data.keyType);
  }

  /** `info.type` */
  ty(): Type {
    return Type.new(this.file, this.data.ty);
  }
}
