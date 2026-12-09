import * as P from "./primitives.ts";

export function weave<F>(like: F, plan: Uint32Array, units: Fixed<u16>): F | null {
  "use inline";
  return P.$weave<F>(like, plan, units, 0, 0);
}

export function weaveAhead<F>(like: F, plan: Uint32Array, units: Fixed<u16>, ticket: u32): void {
  "use inline";
  if (ticket !== 0) P.$weave<F>(like, plan, units, 1, ticket);
}

export function takeCloth<F>(like: F, ticket: u32, isWanted: boolean, units: Fixed<u16>): F | null {
  "use inline";
  return P.$weave<F>(like, new Uint32Array(0), units, isWanted ? 2 : 3, ticket);
}

export function traitsOf<F>(like: F, stencil: u32): u32 {
  "use inline";
  return P.$traits<F>(like, stencil);
}

export function unweave<F>(cloth: F): void {
  "use inline";
  P.$unweave<F>(cloth);
}

export function yarn<T>(i: u8, list: Fixed<T>): void {
  "use inline";
  P.$fixedYarn<T>(i, list);
}

export function wear<F>(cloth: F | null): void {
  "use inline";
  if (!P.$isSpecialized()) P.$wear<F>(cloth);
}

export function sewn<T>(list: Fixed<T>, i: u32): T {
  "use inline";
  return P.$isSpecialized() ? list[i] : P.$fixedSettled<T>(list, i);
}

export function hold<T extends Copy>(list: Fixed<T>, x: T): void {
  "use inline";
  if (!P.$isSpecialized()) P.$fixedHold<T>(list, x);
}

export function held<T>(list: Fixed<T>): T {
  "use inline";
  return P.$isSpecialized() ? list[0] : P.$fixedHeld<T>(list);
}

export function atLength(): void {
  "use inline";
  if (!P.$isSpecialized()) P.$atLength();
}

export function takeStep(): void {
  "use inline";
  if (!P.$isSpecialized()) P.$takeStep();
}

export function aside(): void {
  "use inline";
  if (!P.$isSpecialized()) P.$aside();
}

/** Also in a copy */
export function farAside(): void {
  "use inline";
  P.$aside();
}

export function unitsIn(all: Fixed<u16>): Fixed<u16> {
  "use inline";
  return P.$isSpecialized() ? all : P.$units(all);
}

export function anywhere(place: u32): u32 {
  "use inline";
  return P.$anywhere(place);
}

export function early(unit: Int<1, 7>, x: u32): u32 {
  "use inline";
  return P.$isSpecialized() ? x : P.$early(unit, x);
}

export function usually<T extends Copy>(x: T, usual: T): T {
  "use inline";
  return P.$isSpecialized() ? x : P.$usually<T>(x, usual);
}

export function caseOf(unit: u16): Int<0, 511> {
  "use inline";
  return P.$isSpecialized() ? unit & 255 : P.$select(unit);
}

export function caseAmong(unit: u16): Int<0, 2047> {
  "use inline";
  return P.$selectAmong(unit);
}

export declare function among(first: number, count: number): number;
export declare function chosen(): u32;

export function grasped<T extends Copy>(window: Window<u64>, i: u16): T {
  "use inline";
  return P.$grasped<T>(window, i);
}

export function grasp<T extends Copy>(window: Window<u64>, i: u16, x: T): void {
  "use inline";
  P.$grasp<T>(window, i, x);
}

export function wideAt(window: Window<u64>, i: u16): u64x2 {
  "use inline";
  return P.$wideAt(window, i);
}

export function setWide(window: Window<u64>, i: u16, x: u64x2): void {
  "use inline";
  P.$setWide(window, i, x);
}

export function numberFrom(unit: u16): void {
  "use inline";
  P.$numberFrom(unit);
}

export function anyLength(bytes: Uint8Array): View<Uint8Array> {
  "use inline";
  return P.$anyLength(bytes);
}

export function braid<F>(like: F, plan: Uint32Array): u32 {
  "use inline";
  return P.$braid<F>(like, plan, 0);
}

export function braidAhead<F>(like: F, plan: Uint32Array, ticket: u32): boolean {
  "use inline";
  return ticket !== 0 && P.$braid<F>(like, plan, ticket) !== 0;
}

export function formOf<F>(like: F, stencil: u32): u32 {
  "use inline";
  return P.$forms<F>(like, stencil);
}

export function shut<F>(like: F, gate: u32): void {
  "use inline";
  P.$shut<F>(like, gate);
}

export function leadLike(gate: u32, other: u32): void {
  "use inline";
  P.$leadLike(gate, other);
}

export function unbraid(braid: u32): void {
  "use inline";
  P.$unbraid(braid);
}

export function isMade(gate: u32): boolean {
  "use inline";
  return P.$isMade(gate);
}

export function isOpen(gate: u32): boolean {
  "use inline";
  return P.$isOpen(gate);
}

export function descend(gate: u32, inner: Window<u64>): void {
  "use inline";
  P.$descend(gate, inner);
}

export function descendAside(inner: Window<u64>): void {
  "use inline";
  P.$descendAside(inner);
}

export function passOn(gate: u32): void {
  "use inline";
  P.$passOn(gate);
}

export function ascend(result: u64): void {
  "use inline";
  P.$ascend(result);
}

export function byRow(row: u32): void {
  "use inline";
  P.$byRow(row);
}

export function isNested(): boolean {
  "use inline";
  return P.$isNested();
}

export function stay(): boolean {
  "use inline";
  return P.$stay();
}

export function isBraided(): boolean {
  "use inline";
  return P.$isBraided();
}

export function fitsAbove(from: Window<u64>, by: u16, last: Window<u64>): boolean {
  "use inline";
  return P.$fitsAbove(from, by, last);
}

export function windowAbove(from: Window<u64>, by: u16, last: Window<u64>): Window<u64> {
  "use inline";
  return P.$windowAbove(from, by, last);
}

export function windowBelow(from: Window<u64>, by: u16, first: Window<u64>): Window<u64> {
  "use inline";
  return P.$windowBelow(from, by, first);
}

export function startIn(window: Window<u64>, all: Fixed<u64>): u32 {
  "use inline";
  return P.$startIn(window, all);
}

export function distance(from: Fixed<u64>, to: Stack): u64 {
  "use inline";
  return P.$distance(from, to);
}

export function windowBeside(window: Window<u64>, by: u64): Window<unknown> {
  "use inline";
  return P.$windowBeside(window, by);
}

export function plait<F>(like: F, plan: Uint32Array, declared: Uint8Array): u32 {
  "use inline";
  return P.$plait<F>(like, plan, declared, 0);
}

export function plaitAhead<F>(like: F, plan: Uint32Array, declared: Uint8Array, ticket: u32): boolean {
  "use inline";
  return ticket !== 0 && P.$plait<F>(like, plan, declared, ticket) !== 0;
}

export function takePlait(ticket: u32, isWanted: boolean): u32 {
  "use inline";
  return P.$takePlait(ticket, isWanted);
}

export function needsOf<F>(like: F, stencil: u32, word: u8): u32 {
  "use inline";
  return P.$demands<F>(like, stencil, word);
}

export function bar<F>(like: F, gate: u32): void {
  "use inline";
  P.$bar<F>(like, gate);
}

export function spools<T extends Copy>(): Window<T> {
  "use inline";
  return P.$spools<T>();
}

export function sewnAs<T extends Copy>(unit: u16): T {
  "use inline";
  return P.$sewnAs<T>(unit);
}

export function spread(all: Uint8Array): void {
  "use inline";
  P.$spread(all);
}

export function spreadList<T extends Copy>(all: T[]): void {
  "use inline";
  P.$spreadList<T>(all);
}

export function settle(i: u8, all: Uint8Array): boolean {
  "use inline";
  return P.$typedSettle<u8, Uint8Array>(all, i);
}

export function settled(): void {
  "use inline";
  P.$settled();
}

export function regroup(size: u8): void {
  "use inline";
  P.$regroup(size);
}

export function takeFraction(x: unknown | Empty): boolean {
  "use inline";
  return P.$takeFraction(x);
}

export function takeNumber(x: unknown | Empty): boolean {
  "use inline";
  return P.$takeNumber(x);
}

export function takeTwo<T extends Copy>(all: Fixed<T>, i: u16, it: T): boolean {
  "use inline";
  return P.$takeTwo(all, i, it);
}

export function takeTwoNumbers<T extends Copy>(all: Fixed<T>, i: u16, it: T): boolean {
  "use inline";
  return P.$takeTwoNumbers(all, i, it);
}

export function takeTwoOf<T extends Copy>(all: T[], i: u16): boolean {
  "use inline";
  return P.$takeTwoOf<T>(all, i);
}

export function takeTwoNumbersOf<T extends Copy>(all: T[], i: u16): boolean {
  "use inline";
  return P.$takeTwoNumbersOf<T>(all, i);
}

export function putTwo(all: Fixed<unknown>, i: u16, it: unknown, a: number, b: number): boolean {
  "use inline";
  return P.$putTwo(all, i, it, a, b);
}

export function putTwoNumbers(all: Fixed<unknown>, i: u16, it: unknown, a: number, b: number): boolean {
  "use inline";
  return P.$putTwoNumbers(all, i, it, a, b);
}

export function spreadAs<A extends Copy>(unit: u16): A {
  "use inline";
  return P.$spreadAs<A>(unit);
}

export function award<T extends Copy>(x: T, badge: u16): void {
  "use inline";
  P.$award<T>(x, badge);
}

export function badgeOf<T extends Copy>(x: T): u16 {
  "use inline";
  return P.$badgeOf<T>(x);
}

export function isShowing<V extends Copy>(x: V, number: u16, badge: u16): boolean {
  "use inline";
  return P.$isShowing<V>(x, number, badge);
}

export function seemsShowing<V extends Copy>(x: V, number: u16, badge: u16): boolean {
  "use inline";
  return P.$seemsShowing<V>(x, number, badge);
}

export function showing<T extends Copy, V extends Copy>(x: V, number: u16, badge: u16): T {
  "use inline";
  return P.$showing<T, V>(x, number, badge);
}

export function valueInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, nothing: u16, isRare: boolean = false): unknown {
  "use inline";
  return P.$valueInField(x, second, third, stage, which, nothing, isRare);
}

export function intInField(x: unknown, second: u16, third: u16, stage: u16, which: u16): i32 {
  "use inline";
  return P.$intInField(x, second, third, stage, which);
}

export function truthInField(x: unknown, second: u16, third: u16, stage: u16, which: u16): boolean {
  "use inline";
  return P.$truthInField(x, second, third, stage, which);
}

export function numberInField(x: unknown, second: u16, third: u16, stage: u16, which: u16): number {
  "use inline";
  return P.$numberInField(x, second, third, stage, which);
}

export function putIntInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, value: i32): void {
  "use inline";
  P.$putIntInField(x, second, third, stage, which, value);
}

export function putTruthInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, value: boolean): void {
  "use inline";
  P.$putTruthInField(x, second, third, stage, which, value);
}

export function putNumberInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, value: number): void {
  "use inline";
  P.$putNumberInField(x, second, third, stage, which, value);
}

export function putCellInField(x: unknown, low: u16, more: u16, stage: u16, which: u16, other: u16, value: unknown, isOne: boolean = false): void {
  "use inline";
  P.$putCellInField(x, low, more, stage, which, other, value, isOne);
}

export function putOtherInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, other: u16): void {
  "use inline";
  P.$putOtherInField(x, second, third, stage, which, other);
}

export function boxIntInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, value: i32): void {
  "use inline";
  P.$boxIntInField(x, second, third, stage, which, value);
}

export function boxedInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, other: u16, value: unknown): void {
  "use inline";
  P.$boxedInField(x, second, third, stage, which, other, value);
}

export function wholeInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, other: u16, value: unknown): void {
  "use inline";
  P.$wholeInField(x, second, third, stage, which, other, value);
}

export function putAnyInField(x: unknown, second: u16, third: u16, stage: u16, which: u16, value: unknown): void {
  "use inline";
  P.$putAnyInField(x, second, third, stage, which, value);
}

export function beAtStage(x: unknown, second: u16, third: u16, stage: u16): void {
  "use inline";
  P.$beAtStage(x, second, third, stage);
}

export function goToStage(x: unknown, low: u16, more: u16, stage: u16, to: u16): void {
  "use inline";
  P.$goToStage(x, low, more, stage, to);
}

export function bornAtStage<T extends Copy>(kind: u16, size: u16, stage: u16, final: u16): T {
  "use inline";
  return P.$bornAtStage<T>(kind, size, stage, final);
}

export function tellOf<T extends Copy>(x: T): void {
  "use inline";
  P.$tellOf<T>(x);
}

export function told<T extends Copy>(x: T): T {
  "use inline";
  return P.$told<T>(x);
}

export function pinOn<T extends Copy>(x: T, number: u16, badge: u16): void {
  "use inline";
  P.$pinOn<T>(x, number, badge);
}

export function giveUp(): void {
  "use inline";
  P.$giveUp();
}

export function branch(): void {
  "use inline";
  P.$branch();
}

export function handed(): u32 {
  "use inline";
  return P.$handed();
}

export function callThrough(gate: u32, count: u32): void {
  "use inline";
  P.$callThrough(gate, count);
}

export function jumpThrough(gate: u32, count: u32): void {
  "use inline";
  P.$jumpThrough(gate, count);
}

export function goBack(result: unknown): void {
  "use inline";
  P.$goBack(result);
}

export function valueIn(place: u8): unknown {
  "use inline";
  return P.$valueIn(place);
}

export function wordIn(place: u8): u64 {
  "use inline";
  return P.$wordIn(place);
}

export function floatIn(spool: u8): number {
  "use inline";
  return P.$floatIn(spool);
}

export function anyLevel(depth: u16): u16 {
  "use inline";
  return P.$anyLevel(depth);
}

export function takeThrown(): unknown {
  "use inline";
  return P.$takeThrown();
}

export function stackPlace(): u64 {
  "use inline";
  return P.$stackPlace();
}

export function placeOfWindow(a: Stack, w: Window<unknown>): u32 {
  "use inline";
  return P.$placeOfWindow(a, w);
}

/** A hint: it is likely to be a number that is not whole. */
export function fraction<T extends Copy>(x: T): T {
  "use inline";
  return P.$fraction<T>(x);
}

/** Of the caller, or further down. */
export function stackPlaceHere(): u64 {
  "use inline";
  return P.$stackPlaceHere();
}
