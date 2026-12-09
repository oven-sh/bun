"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import {
  CallTarget,
  FunctionRef,
  GaveUp,
  PositionTypes,
  SignatureParameter,
  SignatureShape,
  ThrownGaveUp,
  type WrittenType,
  WrittenTypeKind,
  writtenTypeAndThen,
  writtenTypeFromResult,
  writtenTypeWritten,
} from "./answers.ts";
import { classAndSideOfMemberFn } from "./class-stores.ts";
import type { Queries } from "./inferred-from-use.ts";
import { ask, askWritten, list, queriesHir, queriesSignature, resolved, writtenType } from "./queries.ts";
import { compiledClass, fileTrust, trustIsTrusted } from "./trust.ts";
import { computeWrittenType } from "./written-type.ts";
import { resolvedSignature } from "../call.ts";
import {
  declaredType,
  defaultConstructBaseSig,
  isOptionalCallSignatureOf,
  localTypeParamsOfSymbol,
  sigDecl,
  sigReturn,
  typeFromNode,
} from "../decl.ts";
import { classSym, typeOfThisParameter } from "../expr.ts";
import { checkerBound, checkerHir, checkerTypes, typeParam } from "../index.ts";
import { instantiate, isDeclaredAmong } from "../instantiate.ts";
import { returnTypeOfFn, typeOfParam } from "../symbols.ts";
import {
  type CallId,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_OPTIONAL,
  FLAGS_REST,
  type FnId,
  FnKind,
  type TypeNodeId,
  exprIdIsSome,
  fileInListAt,
  paramIdFrom,
  paramIdSome,
  typeNodeIdFrom,
  typeParamIdFrom,
} from "../../hir.ts";
import type { FileId, Sym } from "../../program.ts";
import {
  MAPPER_ID_IDENTITY,
  type MapperId,
  SigDataKind,
  type SigId,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_UNKNOWN,
  type TypeId,
} from "../../types.ts";

const UNTYPED: PositionTypes = new PositionTypes({ kind: WrittenTypeKind.Unwritten }, TYPE_ID_ANY);

function isConstructSignature(kind: FnKind): boolean {
  "use inline";
  if (kind === FnKind.Constructor || kind === FnKind.ConstructSignature || kind === FnKind.ConstructorType) return true;
  return false;
}

function promisesNothing(writtenForm: TypeId): boolean {
  return writtenForm === TYPE_ID_UNKNOWN;
}

export function computeResolvedCall(self: Pinned<Queries>, call: ExprId): CallTarget | null | ThrownGaveUp {
  const hir = queriesHir(self);
  const kind = hir.exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)) return null;
  const site = kind.value;
  const found = resolvedSignature(self.c, self.file, call);
  const signature = found.sig;
  if (signature === null) {
    if (found.ret === TYPE_ID_BLANK) return new ThrownGaveUp(GaveUp.Unresolved);
    return null;
  }
  const decl = sigDecl(self.c, signature);
  const declaration = decl !== null ? new FunctionRef(decl[0], decl[1]) : null;
  const checked = resolved(self, found.ret);
  const isConstruction = hir.exprs[call].kind.kind === ExprKindTag.New;
  const called = skipOptionalCallClone(self, signature);
  const sig = checkerTypes(self.c).sig(called);
  let result: PositionTypes;
  matched: {
    let class_: Sym;
    switch (sig.kind) {
      case SigDataKind.Decl: {
        const { file: of, func } = sig;
        const declared = checkerHir(self.c, of).fns[func];
        if (isConstruction && !isConstructSignature(declared.kind)) {
          result = PositionTypes.unwritten(checked);
        } else {
          const writtenMapper = explicitArgumentsMapper(self, of, func, site);
          result = annotatedPosition(self, of, declared.ret, writtenMapper, checked);
        }
        break matched;
      }
      case SigDataKind.Construct:
        class_ = sig.class_;
        break;
      case SigDataKind.DefaultConstruct:
        class_ = sig.class_;
        break;
      case SigDataKind.Synth:
      case SigDataKind.WithReturn:
        result = PositionTypes.unwritten(checked);
        break matched;
    }
    const base = classResult(self, class_);
    result = new PositionTypes(base.written, checked);
  }
  return new CallTarget(signature, declaration, result);
}

export function computeSignature(self: Pinned<Queries>, signature: SigId): SignatureShape {
  const sig = checkerTypes(self.c).sig(signature);
  let file: FileId;
  let func: FnId;
  let mapper: MapperId;
  switch (sig.kind) {
    case SigDataKind.Decl: {
      const { file: file2, func: func2, mapper: mapper2 } = sig;
      file = file2;
      func = func2;
      mapper = mapper2;
      break;
    }
    case SigDataKind.Construct: {
      const { file: file2, func: func2, mapper: mapper2 } = sig;
      file = file2;
      func = func2;
      mapper = mapper2;
      break;
    }
    case SigDataKind.DefaultConstruct:
      return defaultConstructorShape(self, signature, sig.class_);
    case SigDataKind.Synth: {
      const typeParams = sig.value.typeParams;
      const params = sig.value.params;
      const this_ = sig.value.this_;
      const parameters = pinned(new Vec<SignatureParameter>(160));
      parameters.reserve(params.length);
      for (const param of params) {
        const result = resolved(self, param.ty);
        parameters.push(new SignatureParameter(PositionTypes.unwritten(result), param.optional, param.rest));
      }
      let result: TypeId | ThrownGaveUp;
      {
        const result2 = ask<TypeId | ThrownGaveUp>(self, queries => {
          const ty = sigReturn(queries.c, signature);
          const resolved2 = resolved(queries, ty);
          if (resolved2 instanceof ThrownGaveUp) return resolved2;
          return resolved2;
        });
        result = result2;
      }
      const thisType = this_ !== null ? PositionTypes.unwritten(resolved(self, this_)) : UNTYPED;
      return new SignatureShape(
        thisType,
        list(self, parameters.all()),
        PositionTypes.unwritten(result),
        /* hasTypeParameters */ typeParams.length !== 0,
      );
    }
    case SigDataKind.WithReturn: {
      const { sig: inner, ret } = sig;
      const shape = queriesSignature(self, inner);
      if (skipOptionalCallClone(self, signature) === inner) return shape;
      const result = resolved(self, ret);
      return new SignatureShape(shape.thisType, shape.parameters, PositionTypes.unwritten(result), shape.hasTypeParameters);
    }
  }
  const outer = outerMapper(self, file, func, mapper);
  return declarationShape(self, file, func, outer, mapper, true);
}

export function findFileOfSignature(self: Pinned<Queries>, signature: SigId): FileId | null {
  const sig = checkerTypes(self.c).sig(signature);
  switch (sig.kind) {
    case SigDataKind.Decl:
      return sig.file;
    case SigDataKind.Construct:
      return sig.file;
    case SigDataKind.DefaultConstruct: {
      const base = sig.base;
      if (base === null) return null;
      return findFileOfSignature(self, base);
    }
    case SigDataKind.Synth:
      return null;
    case SigDataKind.WithReturn: {
      const inner = sig.sig;
      return findFileOfSignature(self, inner);
    }
  }
}

function checkedResult(self: Pinned<Queries>, of: FileId, func: FnId, checkedMapper: MapperId): TypeId | ThrownGaveUp {
  const result = ask<TypeId | ThrownGaveUp>(self, queries => {
    const declared = returnTypeOfFn(queries.c, of, func);
    const declared2 = resolved(queries, declared);
    if (declared2 instanceof ThrownGaveUp) return declared2;
    const queriesDeclared = queries.inferResultType(of, func, declared2);
    const signatureType = instantiateSignatureType(queries, queriesDeclared, checkedMapper);
    if (signatureType instanceof ThrownGaveUp) return signatureType;
    return signatureType;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function computeFunctionSignature(self: Pinned<Queries>, function_: FunctionRef): SignatureShape {
  "use inline";
  return declarationShape(self, function_.file, function_.function_, MAPPER_ID_IDENTITY, MAPPER_ID_IDENTITY, false);
}

export function computeFunctionResult(self: Pinned<Queries>, function_: FunctionRef): TypeId | ThrownGaveUp {
  "use inline";
  const result = checkedResult(self, function_.file, function_.function_, MAPPER_ID_IDENTITY);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function skipOptionalCallClone(self: Pinned<Queries>, signature: SigId): SigId {
  const sig = checkerTypes(self.c).sig(signature);
  if (sig.kind === SigDataKind.WithReturn && sig.ret === TYPE_ID_BLANK) {
    const inner = sig.sig;
    if (isOptionalCallSignatureOf(self.c, inner)) return inner;
  }
  return signature;
}

function findConstructorClass(self: Pinned<Queries>, of: FileId, func: FnId): ClassId | null {
  if (checkerHir(self.c, of).fns[func].kind !== FnKind.Constructor) return null;
  return checkerBound(self.c, of).functionClass(func);
}

function outerMapper(self: Pinned<Queries>, of: FileId, func: FnId, mapper: MapperId): MapperId {
  if (mapper === MAPPER_ID_IDENTITY) return mapper;
  const ownParams = checkerHir(self.c, of).fns[func].typeParams;
  const class_ = findConstructorClass(self, of, func);
  let classParams: Pinned<Vec<TypeId>>;
  if (class_ !== null) {
    const symbol = classSym(self.c, of, class_);
    classParams = localTypeParamsOfSymbol(self.c, symbol);
  } else {
    classParams = new Vec<u32>(64);
  }
  const all = checkerTypes(self.c).mapping(mapper);
  const pairs = pinned(new Vec<[u32, u32]>(64));
  for (const item of all) {
    if (!(!isDeclaredAmong(self.c, item[0], of, ownParams) && !classParams.all().includes(item[0]) && !promisesNothing(item[1]))) continue;
    pairs.push(item);
  }
  return checkerTypes(self.c).mapperOf(pairs.all());
}

function explicitArgumentsMapper(self: Pinned<Queries>, of: FileId, func: FnId, site: CallId): MapperId {
  const hir = queriesHir(self);
  const arguments_ = fileInListAt(hir, hir.calls[site].typeArgs);
  if (arguments_.isEmpty()) return MAPPER_ID_IDENTITY;
  const parameters = checkerHir(self.c, of).fns[func].typeParams;
  const pairs = pinned(new Vec<[u32, u32]>(64));
  const from = parameters.start;
  const end = (parameters.start + parameters.len) >>> 0;
  const range = arguments_.range();
  const all = hir.ids;
  const [rangeFrom, to] = range;
  const count = Math.min(end - from, to - rangeFrom);
  for (let i = 0; i < count; i++) {
    const parameter = typeParamIdFrom(from + i);
    const argument = typeNodeIdFrom(all[rangeFrom + i]);
    const form = writtenTypeWritten(writtenType(self, argument));
    if (form !== null && form === typeFromNode(self.c, self.file, argument)) pairs.push([typeParam(self.c, of, parameter), form]);
  }
  return checkerTypes(self.c).mapperOf(pairs.all());
}

function instantiateSignatureType(self: Pinned<Queries>, declared: TypeId, mapper: MapperId): TypeId | ThrownGaveUp {
  const declared2 = resolved(self, declared);
  if (declared2 instanceof ThrownGaveUp) return declared2;
  const ty = instantiate(self.c, declared2, mapper);
  if (ty === declared2) return ty;
  const tyResolved = resolved(self, ty);
  if (tyResolved instanceof ThrownGaveUp) return tyResolved;
  return tyResolved;
}

function annotatedPosition(
  self: Pinned<Queries>,
  of: FileId,
  node: TypeNodeId,
  writtenMapper: MapperId,
  checked: TypeId | ThrownGaveUp,
): PositionTypes {
  const written = askWritten(self, queries => {
    const written2 = computeWrittenType(queries, of, node);
    return writtenTypeAndThen(written2, ty => {
      const result = instantiateSignatureType(queries, ty, writtenMapper);
      if (result instanceof ThrownGaveUp) return result;
      return result;
    });
  });
  return new PositionTypes(written, checked);
}

function classInstanceType(self: Pinned<Queries>, class_: Sym): TypeId | ThrownGaveUp {
  const result = ask<TypeId | ThrownGaveUp>(self, queries => {
    const ty = declaredType(queries.c, class_);
    const result2 = resolved(queries, ty);
    if (result2 instanceof ThrownGaveUp) return result2;
    return result2;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function classResult(self: Pinned<Queries>, class_: Sym): PositionTypes {
  const checked = classInstanceType(self, class_);
  const classRef = compiledClass(self, class_);
  const isTrusted2 = classRef !== null && trustIsTrusted(fileTrust(self, classRef.file));
  const written: WrittenType = isTrusted2 ? writtenTypeFromResult(checked) : { kind: WrittenTypeKind.Unwritten };
  return new PositionTypes(written, checked);
}

function defaultConstructorShape(self: Pinned<Queries>, signature: SigId, class_: Sym): SignatureShape {
  const result = classResult(self, class_);
  let base: SigId | null | ThrownGaveUp;
  {
    const ask2 = ask<SigId | null | ThrownGaveUp>(self, queries => defaultConstructBaseSig(queries.c, signature));
    base = ask2;
  }
  let parameters: Lasting<SignatureParameter[]>;
  if (!(base instanceof ThrownGaveUp) && base !== null) {
    parameters = queriesSignature(self, base).parameters;
  } else if (!(base instanceof ThrownGaveUp) && base === null) {
    parameters = list(self, []);
  } else {
    if (!(base instanceof ThrownGaveUp)) unreachable();
    const reason = base.error;
    parameters = list(self, [new SignatureParameter(PositionTypes.unwritten(new ThrownGaveUp(reason)), false, true)]);
  }
  return new SignatureShape(
    /* thisType */ PositionTypes.unwritten(result.checked),
    parameters,
    result,
    /* hasTypeParameters */ pinned(localTypeParamsOfSymbol(self.c, class_)).length !== 0,
  );
}

function declarationShape(
  self: Pinned<Queries>,
  of: FileId,
  func: FnId,
  writtenMapper: MapperId,
  checkedMapper: MapperId,
  infersResult: boolean,
): SignatureShape {
  const hir = checkerHir(self.c, of);
  const constructorClass = findConstructorClass(self, of, func);
  const parameters = signatureParameters(self, of, func, writtenMapper, checkedMapper);
  const thisType = signatureThisType(self, of, func, writtenMapper, checkedMapper);
  let result: PositionTypes;
  if (constructorClass !== null) {
    const symbol = classSym(self.c, of, constructorClass);
    result = classResult(self, symbol);
  } else {
    const unasked: TypeId | ThrownGaveUp = new ThrownGaveUp(GaveUp.Unresolved);
    const position = annotatedPosition(self, of, hir.fns[func].ret, writtenMapper, unasked);
    if (infersResult || position.written.kind !== WrittenTypeKind.Unwritten) {
      const checked = checkedResult(self, of, func, checkedMapper);
      result = new PositionTypes(position.written, checked);
    } else {
      result = position;
    }
  }
  const hasClassTypeParameters = constructorClass !== null && !hir.classes[constructorClass].typeParams.isEmpty();
  return new SignatureShape(
    thisType,
    parameters,
    result,
    /* hasTypeParameters */ !hir.fns[func].typeParams.isEmpty() || hasClassTypeParameters,
  );
}

function signatureParameters(
  queries: Pinned<Queries>,
  of: FileId,
  func: FnId,
  writtenMapper: MapperId,
  checkedMapper: MapperId,
): Lasting<SignatureParameter[]> {
  const hir = checkerHir(queries.c, of);
  const parameters = pinned(new Vec<SignatureParameter>(160));
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = paramIdFrom(i);
    const parameter = hir.params[id];
    let checked: TypeId | ThrownGaveUp;
    {
      const result = ask<TypeId | ThrownGaveUp>(queries, queries2 => {
        const declared = typeOfParam(queries2.c, of, id);
        const declared2 = resolved(queries2, declared);
        if (declared2 instanceof ThrownGaveUp) return declared2;
        const declared3 = queries2.inferParameterType(of, id, declared2);
        const signatureType = instantiateSignatureType(queries2, declared3, checkedMapper);
        if (signatureType instanceof ThrownGaveUp) return signatureType;
        return signatureType;
      });
      checked = result;
    }
    parameters.push(
      new SignatureParameter(
        annotatedPosition(queries, of, parameter.ty, writtenMapper, checked),
        (parameter.flags & FLAGS_OPTIONAL) !== 0 || exprIdIsSome(parameter.default_),
        (parameter.flags & FLAGS_REST) !== 0,
      ),
    );
  }
  return list(queries, parameters.all());
}

function signatureThisType(self: Pinned<Queries>, of: FileId, func: FnId, writtenMapper: MapperId, checkedMapper: MapperId): PositionTypes {
  const hir = checkerHir(self.c, of);
  const thisParam = paramIdSome(hir.fns[func].thisParam);
  if (thisParam !== null) {
    let checked: TypeId | ThrownGaveUp;
    {
      const result = ask<TypeId | ThrownGaveUp>(self, queries => {
        const declared = typeOfThisParameter(queries.c, of, func);
        const signatureType = instantiateSignatureType(queries, declared, checkedMapper);
        if (signatureType instanceof ThrownGaveUp) return signatureType;
        return signatureType;
      });
      checked = result;
    }
    return annotatedPosition(self, of, hir.params[thisParam].ty, writtenMapper, checked);
  }
  const classAndSide = classAndSideOfMemberFn(self, of, func);
  if (classAndSide === null) {
    const checked: TypeId | ThrownGaveUp = ask(self, queries => queries.inferThisType(of, func));
    return PositionTypes.unwritten(checked);
  }
  const [class_, isStatic] = classAndSide;
  if (isStatic) return UNTYPED;
  const kind = hir.fns[func].kind;
  if (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter || kind === FnKind.Constructor) {
    const symbol = classSym(self.c, of, class_);
    const checked = classInstanceType(self, symbol);
    return PositionTypes.unwritten(checked);
  }
  return UNTYPED;
}
