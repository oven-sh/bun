"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Space, group, inGroup, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, memoized, write } from "../../ir/formatter.ts";
import { AstNodesKind } from "../ast-nodes.ts";
import { FormatTypeAnnotation, formatReturnTypeOfFunctionTypeFmt } from "../format.ts";
import { writeFunctionTypeKeyword } from "./flow.ts";
import { writeParametersAndReturnType } from "./function.ts";
import { FormatFormalParameters } from "./parameters.ts";
import { typeParameters as printTypeParametersTypeParameters } from "./type-parameters.ts";
import { formatComputedOrPropertyKey } from "../utils/object.ts";
import type { Func, Member } from "../../../lint/ast/decl.ts";
import type { TypeNode } from "../../../lint/ast/ty.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { FLAGS_ABSTRACT, FLAGS_OPTIONAL, FnKind, MemberKind } from "../../../sema/hir.ts";

/** `(a: A) => R`, `new (a: A) => R`, `abstract new (a: A) => R` */
export function writeTsFunctionType(ty: TypeNode, func: Func, f: Pinned<IrFormatterFormatter>): void {
  if (f.file().isFlow && writeFunctionTypeKeyword(ty, func, f)) return;
  const signature = (f2: Pinned<IrFormatterFormatter>): void => {
    formatGroupedParametersWithReturnType(func, true, f2);
  };
  if (func.kind() === FnKind.ConstructorType) {
    inGroup(f, () => {
      write(f, (func.flags() & FLAGS_ABSTRACT) !== 0 ? "abstract " : null, "new", space());
      signature(f);
    });
    return;
  }
  signature(f);
}

/** `(a: A): R` */
export function writeTsCallSignatureDeclaration(func: Func, f: Pinned<IrFormatterFormatter>): void {
  formatGroupedParametersWithReturnType(func, false, f);
}

/** `new (a: A): R` */
export function writeTsConstructSignatureDeclaration(func: Func, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  const signature = (f2: Pinned<IrFormatterFormatter>): void => {
    formatGroupedParametersWithReturnType(func, false, f2);
  };
  inGroup(f, () => {
    write(f, "new", space());
    signature(f);
  });
}

/** `get `, `set ` */
export function writeAccessorKeyword(kind: MemberKind, f: Pinned<IrFormatterFormatter>): void {
  if (kind === MemberKind.Getter) {
    write(f, "get", space());
    return;
  }
  if (kind === MemberKind.Setter) write(f, "set", space());
}

/** `a(b: B): R`, `get a(): R`, `set a(b: B)` */
export function writeTsMethodSignature(member: Member, func: Func, f: Pinned<IrFormatterFormatter>): void {
  const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
    writeAccessorKeyword(member.kind(), f2);
    const key = member.key();
    if (key !== null) formatComputedOrPropertyKey(key, { kind: AstNodesKind.TSMethodSignature, value: member }, f2);
    write(f2, (member.flags() & FLAGS_OPTIONAL) !== 0 ? "?" : null);
    const formatReturnType = group(new FormatReturnType(func));
    const room = pinned(memoized(new FormatAllParameters(func)));
    writeParametersAndReturnType(func, room, pinned(memoized(formatReturnType)), f2);
  };
  inGroup(f, formatInner);
}

/** The type parameters, parameters and return type of a function type or an unnamed signature. */
function formatGroupedParametersWithReturnType(func: Func, isFunctionOrConstructorType: boolean, f: Pinned<IrFormatterFormatter>): void {
  inGroup(f, f2 => {
    const formatReturnType: [Space | null, FormatReturnType] = [isFunctionOrConstructorType ? space() : null, new FormatReturnType(func)];
    const room = pinned(memoized(new FormatAllParameters(func)));
    writeParametersAndReturnType(func, room, pinned(memoized(formatReturnType)), f2);
  });
}

/** `<T>(a: A)` */
class FormatAllParameters implements Value {
  constructor(readonly value: Func) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const typeParameters = printTypeParametersTypeParameters(this.value.typeParams(), { kind: NodeKind.Func, value: this.value });
    write(f, typeParameters, new FormatFormalParameters(this.value));
  }
}

/** `: R`, `=> R` */
class FormatReturnType implements Value {
  constructor(readonly value: Func) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const returnType = this.value.returnType();
    if (returnType === null) return;
    if (this.value.owner().kind === NodeKind.Type) {
      formatReturnTypeOfFunctionTypeFmt(returnType, f);
      return;
    }
    new FormatTypeAnnotation(returnType).fmt(f);
  }
}
