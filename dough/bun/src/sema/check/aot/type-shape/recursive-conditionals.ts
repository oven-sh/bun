"use on demand";
"use among threads";
import { Pulled, Vec, pinned, vecOf } from "../../../../../rust/vec.ts";
import { subarray } from "dough";
import { aliasTargetSymbol, resolveSymbol } from "../../../../ahead.ts";
import "../../../../model/rustc-hash.ts";
import { HashSet } from "../../../../model/std/collections/hash/set.ts";
import { type Decl, DeclKind, SYM_FLAGS_TYPE_ALIAS } from "../../../bind/index.ts";
import { constraintOfTypeParam, resolveImportType, resolveTypeReferenceName } from "../../decl.ts";
import type { Checker } from "../../flow.ts";
import { checkerBound, checkerHir, checkerTypes, data } from "../../index.ts";
import {
  type Alias,
  type AliasId,
  type IdList,
  type TypeNodeId,
  TypeNodeKindTag,
  tupleElemIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsSome,
} from "../../../hir.ts";
import { type FileId, OfSym, type Sym } from "../../../program.ts";
import { TypeDataKind, type TypeId } from "../../../types.ts";
import { listDeref } from "../../../util.ts";

const MAX_CONSTRAINT_STEPS: usize = 8;

export function hasCostlyBaseConstraint(self: Checker, ty: TypeId): boolean {
  const answeredLowering = self.answersLowering;
  self.answersLowering = false;
  // tsgo has no such step. It asks for the constraints of type parameters, and one of those may be what is being
  // resolved: `Cases extends { [K in Exclude<keyof Cases, ..>]: never }`. Without the barrier that closes a ring that
  // tsgo never goes around, and `Cases` is stored as circular for every task.
  const resolutionStart = self.resolutionStart;
  self.resolutionStart = self.stack.length;
  const isCostly = weighBaseConstraint(self, ty);
  self.resolutionStart = resolutionStart;
  self.answersLowering = answeredLowering;
  return isCostly;
}

function weighBaseConstraint(self: Checker, ty: TypeId): boolean {
  const pending = pinned(vecOf<u32>([ty]));
  let steps: usize = 0;
  while (pending.length > 0) {
    const part = pending.pop();
    steps++;
    if (steps > MAX_CONSTRAINT_STEPS) return true;
    const partData = data(self, part);
    switch (partData.it.kind) {
      case TypeDataKind.Cond: {
        const { file, node, mapper } = partData.it;
        if (isRecursiveConditional(self, file, node)) return true;
        for (const item of checkerTypes(self).mapping(mapper)) {
          const [from, to] = item;
          if (from === to) continue;
          pending.push(item[1]);
        }
        break;
      }
      case TypeDataKind.IndexedAccess:
        pending.pushAll(partData.it.obj, partData.it.index);
        break;
      case TypeDataKind.Keyof: {
        const operand = partData.it.value;
        pending.push(operand);
        break;
      }
      case TypeDataKind.Substitution:
        pending.push(partData.it.base);
        break;
      case TypeDataKind.TypeParam: {
        const constraint = constraintOfTypeParam(self, part);
        if (constraint !== null) pending.push(constraint);
        break;
      }
    }
  }
  return false;
}

function isRecursiveConditional(self: Checker, file: FileId, node: TypeNodeId): boolean {
  const known = self.recursiveConditionals.lookUp([file, node]);
  if (known !== undefined) {
    return known;
  }
  const isRecursive = reachesItself(self, file, node);
  self.recursiveConditionals.insert([file, node], isRecursive);
  return isRecursive;
}

function reachesItself(self: Checker, file: FileId, node: TypeNodeId): boolean {
  const kind = checkerHir(self, file).types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Cond) return false;
  const { check_, extends_, yes, no } = kind;
  const entered = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
  const pending = pinned(new Vec<[u32, u32]>());
  pending.push([file, check_]);
  pending.push([file, extends_]);
  pending.push([file, yes]);
  pending.push([file, no]);
  while (pending.length > 0) {
    const [partFile, part] = pending.pop();
    if (partFile === file && part === node) return true;
    const hir = checkerHir(self, partFile);
    const kind = hir.types[part].kind;
    let named: Sym | null;
    matched: {
      let args: IdList<TypeNodeId>;
      let operand: TypeNodeId;
      let list: IdList<TypeNodeId>;
      arm3: {
        arm2: {
          arm: {
            switch (kind.kind) {
              case TypeNodeKindTag.Ref: {
                const name = kind.name;
                const range = kind.args.range();
                const all = hir.ids;
                const [from, to] = range;
                const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
                  [],
                  (function* (): Generator<u32> {
                    for (let i = from; i < to; i++) yield typeNodeIdFrom(all[i]);
                  })(),
                );
                while (!!nodes.has()) {
                  const typeNodeId = nodes.take();
                  if (!typeNodeIdIsSome(typeNodeId)) continue;
                  pending.push([partFile, typeNodeId]);
                }
                const scope = checkerBound(self, partFile).typeScope[part];
                named = resolveTypeReferenceName(self, partFile, scope, name, true);
                break matched;
              }
              case TypeNodeKindTag.Import:
                if (!kind.isTypeof) {
                  const range = kind.args.range();
                  const all = hir.ids;
                  const [from, to] = range;
                  const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
                    [],
                    (function* (): Generator<u32> {
                      for (let i = from; i < to; i++) yield typeNodeIdFrom(all[i]);
                    })(),
                  );
                  while (!!nodes.has()) {
                    const typeNodeId = nodes.take();
                    if (!typeNodeIdIsSome(typeNodeId)) continue;
                    pending.push([partFile, typeNodeId]);
                  }
                  const target = resolveImportType(self, partFile, part, false);
                  named = target !== null ? aliasTargetSymbol(resolveSymbol(self, target)) : null;
                  break matched;
                }
                if (kind.isTypeof as boolean) {
                  args = kind.args;
                  break arm;
                }
                break;
              case TypeNodeKindTag.Typeof:
                args = kind.args;
                break arm;
              case TypeNodeKindTag.Array:
                operand = kind.value;
                break arm2;
              case TypeNodeKindTag.Readonly:
                operand = kind.value;
                break arm2;
              case TypeNodeKindTag.Unique:
                operand = kind.value;
                break arm2;
              case TypeNodeKindTag.Keyof:
                operand = kind.value;
                break arm2;
              case TypeNodeKindTag.JSDoc:
                operand = kind.ty;
                break arm2;
              case TypeNodeKindTag.Tuple: {
                const elements = kind.value;
                const from = elements.start;
                const end = (elements.start + elements.len) >>> 0;
                const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
                  [],
                  (function* (): Generator<u32> {
                    for (let i = from; i < end; i++) {
                      const id = tupleElemIdFrom(i);
                      const list = hir.tupleElems;
                      yield (list !== null ? list.all() : [])[id].ty;
                    }
                  })(),
                );
                while (!!nodes.has()) {
                  const typeNodeId = nodes.take();
                  if (!typeNodeIdIsSome(typeNodeId)) continue;
                  pending.push([partFile, typeNodeId]);
                }
                named = null;
                break matched;
              }
              case TypeNodeKindTag.Union:
                list = kind.value;
                break arm3;
              case TypeNodeKindTag.Intersection:
                list = kind.value;
                break arm3;
              case TypeNodeKindTag.Template:
                list = kind.types;
                break arm3;
              case TypeNodeKindTag.Heritage:
                list = kind.args;
                break arm3;
              case TypeNodeKindTag.Cond: {
                const { check_: check, extends_: extends2, yes, no } = kind;
                const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
                  [],
                  (function* (): Generator<u32> {
                    for (const item of [check, extends2, yes, no] as const) yield item;
                  })(),
                );
                while (!!nodes.has()) {
                  const typeNodeId = nodes.take();
                  if (!typeNodeIdIsSome(typeNodeId)) continue;
                  pending.push([partFile, typeNodeId]);
                }
                named = null;
                break matched;
              }
              case TypeNodeKindTag.IndexedAccess: {
                const { obj, index } = kind;
                const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
                  [],
                  (function* (): Generator<u32> {
                    for (const item of [obj, index] as const) yield item;
                  })(),
                );
                while (!!nodes.has()) {
                  const typeNodeId = nodes.take();
                  if (!typeNodeIdIsSome(typeNodeId)) continue;
                  pending.push([partFile, typeNodeId]);
                }
                named = null;
                break matched;
              }
            }
            named = null;
            break matched;
          }
          const range = args.range();
          const all = hir.ids;
          const [from, to] = range;
          const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
            [],
            (function* (): Generator<u32> {
              for (let i = from; i < to; i++) yield typeNodeIdFrom(all[i]);
            })(),
          );
          while (!!nodes.has()) {
            const typeNodeId = nodes.take();
            if (!typeNodeIdIsSome(typeNodeId)) continue;
            pending.push([partFile, typeNodeId]);
          }
          named = null;
          break matched;
        }
        const operand2 = operand;
        const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
          [],
          (function* (): Generator<u32> {
            for (const item of [operand2] as const) yield item;
          })(),
        );
        while (!!nodes.has()) {
          const typeNodeId = nodes.take();
          if (!typeNodeIdIsSome(typeNodeId)) continue;
          pending.push([partFile, typeNodeId]);
        }
        named = null;
        break matched;
      }
      const range = list.range();
      const all = hir.ids;
      const [from, to] = range;
      const nodes: Pulled<TypeNodeId> = new Pulled<u32>(
        [],
        (function* (): Generator<u32> {
          for (let i = from; i < to; i++) yield typeNodeIdFrom(all[i]);
        })(),
      );
      while (!!nodes.has()) {
        const typeNodeId = nodes.take();
        if (!typeNodeIdIsSome(typeNodeId)) continue;
        pending.push([partFile, typeNodeId]);
      }
      named = null;
    }
    if (named === null) continue;
    const named3 = self.files.canonical(named);
    const onlyAliasDeclaration = findOnlyAliasDeclaration(self, named3);
    if (onlyAliasDeclaration !== null) {
      const [aliasFile, alias] = onlyAliasDeclaration;
      if (entered.insert(named3)) pending.push([aliasFile, alias.ty]);
    }
  }
  return false;
}

function findOnlyAliasDeclaration(self: Checker, symbol: Sym): [FileId, Alias] | null {
  const files = self.files;
  if ((files.flags(symbol) & SYM_FLAGS_TYPE_ALIAS) === 0) return null;
  const declarations = files.declsOf(symbol);
  let left: Lasting<[FileId, Decl][]> = listDeref(declarations);
  let found: [u32, u32] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const [file, decl] = left2[0];
    const fileId: [FileId, AliasId] | null = decl.kind === DeclKind.Alias ? [file, decl.value] : null;
    if (fileId === null) continue;
    found = fileId;
    break;
  }
  let found2: [u32, u32] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const [file, decl] = left2[0];
    const fileId: [FileId, AliasId] | null = decl.kind === DeclKind.Alias ? [file, decl.value] : null;
    if (fileId === null) continue;
    found2 = fileId;
    break;
  }
  if (!(found !== null && found2 === null)) return null;
  const [file, alias] = found;
  return [file, checkerHir(self, file).aliases[alias]];
}
