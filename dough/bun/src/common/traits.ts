"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { int, u64 } from "dough";
import { stringHashMapKeyHashOne, u32HashOne } from "./answers.ts";

export function buildHasherForBuildHasherDefaultHashOne<T extends BuildHasherForBuildHasherDefault>(self: T): u64 {
  "use inline";
  if (self instanceof Uint8Array) return stringHashMapKeyHashOne(self);
  if (typeof self === "number") return u32HashOne(self);
  unreachable();
}

export type BuildHasherForBuildHasherDefault = Bytes | u32;

export function ownIntoDataStore<T extends { intoDataStore(): R }, R = unknown>(self: T) {
  return self.intoDataStore();
}

export function ownDrop_3<T extends { drop_3(): void }>(self: T): void {
  return self.drop_3();
}

export function ownDrop<T extends { drop(): void }>(self: T): void {
  return self.drop();
}

export function ownDrop_2<T extends { drop_2(): void }>(self: T): void {
  return self.drop_2();
}

export function ownDrop_4<T extends { drop_4(): void }>(self: T): void {
  return self.drop_4();
}

export function ownWriteAll<T extends { writeAll(a: A): void }, A>(self: T, a: A): void {
  return self.writeAll(a);
}

export function ownIteratorNext<T extends { iteratorNext(): R }, R = unknown>(self: T) {
  return self.iteratorNext();
}

export function ownDeepCloneDeepClone<T extends { deepCloneDeepClone(): R }, R = unknown>(self: T) {
  return self.deepCloneDeepClone();
}

export function ownClone<T extends { clone(): R }, R = unknown>(self: T) {
  return self.clone();
}

export function ownNext<T extends { next(): R }, R = unknown>(self: T) {
  return self.next();
}

export function ownEq<T extends { eq(a: A): boolean }, A>(self: T, a: A): boolean {
  return self.eq(a);
}

export function ownDrop_5<T extends { drop_5(): void }>(self: T): void {
  return self.drop_5();
}

export function ownDrop_6<T extends { drop_6(): void }>(self: T): void {
  return self.drop_6();
}

export function ownDrop_7<T extends { drop_7(): void }>(self: T): void {
  return self.drop_7();
}

export function ownDrop_8<T extends { drop_8(): void }>(self: T): void {
  return self.drop_8();
}

export function ownDrop_9<T extends { drop_9(): void }>(self: T): void {
  return self.drop_9();
}

export function ownDrop_10<T extends { drop_10(): void }>(self: T): void {
  return self.drop_10();
}

export function ownDrop_11<T extends { drop_11(): void }>(self: T): void {
  return self.drop_11();
}

export function ownDrop_13<T extends { drop_13(): void }>(self: T): void {
  return self.drop_13();
}

export function ownDrop_14<T extends { drop_14(): void }>(self: T): void {
  return self.drop_14();
}

export function ownDrop_15<T extends { drop_15(): void }>(self: T): void {
  return self.drop_15();
}

export function ownHash2<T extends { hash2(a: A): void }, A>(self: T, a: A): void {
  return self.hash2(a);
}

export function throughhash2_void<T extends { hash(a: A): void }, A>(self: T, a: A): void {
  return self.hash(a);
}

export function ownHash3<T extends { hash(a: A): u32 }, A>(self: T, a: A): u32 {
  return self.hash(a);
}

export function ownEql2<T extends { eql(a: A, b: B, c: C): boolean }, A, B, C>(self: T, a: A, b: B, c: C): boolean {
  return self.eql(a, b, c);
}

export function ownEq2<T extends { eq2(a: A): boolean }, A>(self: T, a: A): boolean {
  return self.eq2(a);
}

export function ownToNode<T extends { toNode(a: A): R }, A, R = unknown>(self: T, a: A) {
  return self.toNode(a);
}

export function ownWriteStr<T extends { writeStr(a: A): R }, A, R = unknown>(self: T, a: A) {
  return self.writeStr(a);
}

export function ownWriteFmt<T extends { writeFmt(a: A): void }, A>(self: T, a: A): void {
  return self.writeFmt(a);
}

export function ownFmt<T extends { fmt(a: A): R }, A, R = unknown>(self: T, a: A) {
  return self.fmt(a);
}

export function ownFmt_2<T extends { fmt_2(a: A): R }, A, R = unknown>(self: T, a: A) {
  return self.fmt_2(a);
}

export function ownWrite_2<T extends { write_2(a: A, b: B): void }, A, B>(self: T, a: A, b: B): void {
  return self.write_2(a, b);
}

export function ownWrite_3<T extends { write_3(a: A, b: B): void }, A, B>(self: T, a: A, b: B): void {
  return self.write_3(a, b);
}

export function ownWriteAllBytes<T extends { writeAllBytes(a: A): void }, A>(self: T, a: A): void {
  return self.writeAllBytes(a);
}

export function ownEndElement_2<T extends { endElement_2(): void }>(self: T): void {
  return self.endElement_2();
}

export function ownText<T extends { text(a: A, b: B): void }, A, B>(self: T, a: A, b: B): void {
  return self.text(a, b);
}

export function ownEndElement<T extends { endElement(): void }>(self: T): void {
  return self.endElement();
}

export function ownText_2<T extends { text_2(a: A, b: B): void }, A, B>(self: T, a: A, b: B): void {
  return self.text_2(a, b);
}

export function ownVisit<T extends { visit(a: A): void }, A>(self: T, a: A): void {
  return self.visit(a);
}

export function ownVisit_3<T extends { visit_3(a: A): void }, A>(self: T, a: A): void {
  return self.visit_3(a);
}

export function ownFmt2<T extends { fmt2(a: A): R }, A, R = unknown>(self: T, a: A) {
  return self.fmt2(a);
}

export function ownPosition<T extends { position(a: A): R }, A, R = unknown>(self: T, a: A) {
  return self.position(a);
}

export function ownIsCompatibleBrowsers<T extends { isCompatibleBrowsers(a: A): boolean }, A>(self: T, a: A): boolean {
  return self.isCompatibleBrowsers(a);
}

export function ownEntriesRetain<T extends { entriesRetain(a: A): void }, A>(self: T, a: A): void {
  return self.entriesRetain(a);
}

export function ownEntriesRetain_2<T extends { entriesRetain_2(a: A): void }, A>(self: T, a: A): void {
  return self.entriesRetain_2(a);
}

export function ownToCssPrinter<T extends { toCssPrinter(a: A): R }, A, R = unknown>(self: T, a: A) {
  return self.toCssPrinter(a);
}

export function ownIteratorNext_2<T extends { iteratorNext_2(): R }, R = unknown>(self: T) {
  return self.iteratorNext_2();
}

export function ownEql3<T extends { eql(a: A): boolean }, A>(self: T, a: A): boolean {
  return self.eql(a);
}

export function ownDeepClone<T extends { deepClone(): R }, R = unknown>(self: T) {
  return self.deepClone();
}

export function ownCmp2<T extends { cmp2(a: A): int }, A>(self: T, a: A): int {
  return self.cmp2(a);
}

export function ownVisitBlock<T extends { visitBlock(a: A, b: B): void }, A, B>(self: T, a: A, b: B): void {
  return self.visitBlock(a, b);
}

export function ownVisitValue<T extends { visitValue(a: A, b: B, c: C): void }, A, B, C>(self: T, a: A, b: B, c: C): void {
  return self.visitValue(a, b, c);
}

export function ownNext_2<T extends { next_2(): R }, R = unknown>(self: T) {
  return self.next_2();
}

export function ownWrite_4<T extends { write_4(a: A, b: B): void }, A, B>(self: T, a: A, b: B): void {
  return self.write_4(a, b);
}

export function ownCloneIn<T extends { cloneIn(): R }, R = unknown>(self: T) {
  return self.cloneIn();
}

export function ownEqRcExecutionValue_2<T extends { eqRcExecutionValue_2(a: A): boolean }, A>(self: T, a: A): boolean {
  return self.eqRcExecutionValue_2(a);
}

export function ownHashOneShotHasher<T extends { hashOneShotHasher(a: A): void }, A>(self: T, a: A): void {
  return self.hashOneShotHasher(a);
}

export function ownSocket2<T extends { socket2(): R }, R = unknown>(self: T) {
  return self.socket2();
}

export function ownSocket3<T extends { socket3(): R }, R = unknown>(self: T) {
  return self.socket3();
}

export function ownVisit_4<T extends { visit_4(a: A): void }, A>(self: T, a: A): void {
  return self.visit_4(a);
}

export function ownClone_2<T extends { clone_2(): R }, R = unknown>(self: T) {
  return self.clone_2();
}

export function ownClone_3<T extends { clone_3(): R }, R = unknown>(self: T) {
  return self.clone_3();
}

export function ownVisitInstruction<T extends { visitInstruction(a: A, b: B): void }, A, B>(self: T, a: A, b: B): void {
  return self.visitInstruction(a, b);
}

export function ownVisit_2<T extends { visit_2(a: A): void }, A>(self: T, a: A): void {
  return self.visit_2(a);
}
