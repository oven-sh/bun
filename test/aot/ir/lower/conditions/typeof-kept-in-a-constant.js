// RUN: lower
// CHECK-LABEL: function {{*}}name="changedKind"
// CHECK: = StrictEq
// CHECK-LABEL: function {{*}}name="changedValue"
// CHECK: = StrictEq
// CHECK-LABEL: function {{*}}name="hoistedKind"
// CHECK: = StrictEq
// CHECK-LABEL: function {{*}}name="hoistedValue"
// CHECK: = StrictEq
// CHECK-LABEL: function {{*}}name="kept"
// CHECK: b0([[value]]: {{*}}):
// CHECK-NOT: StrictEq
// CHECK: [[isText]] = TypeTest [[value]] testedType=string
// CHECK-NEXT: Branch [[isText]] -> taken [[text]](| 0), notTaken [[rest]](| 0)
// CHECK: [[text]]([[left]]):
// CHECK-NEXT: [[named]] = NarrowByTest [[value]], [[left]]
// CHECK: = PropGet [[named]] key="length"
// CHECK-LABEL: function {{*}}name="ofMember"
// CHECK: = StrictEq
// RUN(OUTSIDE): lower
// OUTSIDE-LABEL: function {{*}}name="asksOutside"
// OUTSIDE: = StrictEq
// RUN(UNTIL): lower
// UNTIL-LABEL: function {{*}}name="keptUntilChanged"
// UNTIL: b0([[value]]: {{*}}):
// UNTIL-NOT: StrictEq
// UNTIL: = TypeTest [[value]] testedType=string
// UNTIL: [[named]] = NarrowByTest [[value]],
// UNTIL: = PropGet [[named]] key="length"
// UNTIL: = PropGet {{*}} key="other"
// UNTIL: = StrictEq
// RUN(LOOP): lower
// LOOP-LABEL: function {{*}}name="keptAroundLoop"
// LOOP: = StrictEq
// LOOP-NOT: TypeTest
// LOOP: Return
// RUN(KEPTINCATCH): lower
// KEPTINCATCH-LABEL: function {{*}}name="keptInCatch"
// KEPTINCATCH-NOT: TypeTest
// KEPTINCATCH: = StrictEq
// RUN(KEPTTHROUGHAWAIT): lower
// KEPTTHROUGHAWAIT-LABEL: function {{*}}name="keptThroughAwait"
// KEPTTHROUGHAWAIT-NOT: TypeTest
// KEPTTHROUGHAWAIT: = StrictEq
// RUN(KEPTTHROUGHCLOSURE): lower
// KEPTTHROUGHCLOSURE-LABEL: function {{*}}name="keptThroughClosure"
// KEPTTHROUGHCLOSURE-NOT: TypeTest
// KEPTTHROUGHCLOSURE: = StrictEq
// RUN(KEPTTHROUGHEVAL): lower
// KEPTTHROUGHEVAL-LABEL: function {{*}}name="keptThroughEval"
// KEPTTHROUGHEVAL-NOT: TypeTest
// KEPTTHROUGHEVAL: = StrictEq
// RUN(KEPTTHROUGHFINALLY): lower
// KEPTTHROUGHFINALLY-LABEL: function {{*}}name="keptThroughFinally"
// KEPTTHROUGHFINALLY-NOT: TypeTest
// KEPTTHROUGHFINALLY: = StrictEq
// RUN(KEPTTHROUGHLOOP): lower
// KEPTTHROUGHLOOP-LABEL: function {{*}}name="keptThroughLoop"
// KEPTTHROUGHLOOP-NOT: TypeTest
// KEPTTHROUGHLOOP: = StrictEq
// RUN(KEPTTHROUGHYIELD): lower
// KEPTTHROUGHYIELD-LABEL: function {{*}}name="keptThroughYield"
// KEPTTHROUGHYIELD-NOT: TypeTest
// KEPTTHROUGHYIELD: = StrictEq
// RUN(LATERSTORE): lower
// LATERSTORE-LABEL: function {{*}}name="keptBesideLaterStore"
// LATERSTORE: = StrictEq
// RUN(KEPTASSIGNMENT): lower
// KEPTASSIGNMENT-LABEL: function {{*}}name="keptOfAssignment"
// KEPTASSIGNMENT: = Call
// KEPTASSIGNMENT-NOT: = Call
// KEPTASSIGNMENT: = StrictEq
// RUN(LATERTYPEOF): lower
// LATERTYPEOF-LABEL: function {{*}}name="keptOfLaterTypeof"
// LATERTYPEOF-NOT: TypeTest
// LATERTYPEOF: = StrictEq
export function changedKind(value) { let kind = typeof value; if (value === null) kind = "null"; return kind === "string"; }
export function changedValue(value) { const kind = typeof value; value = 1; return kind === "string"; }
export function hoistedKind(value) { const early = kind === "string"; var kind = typeof value; return early; }
export function hoistedValue(given) { const kind = typeof value; var value = given; return kind === "string" ? value : 0; }
export function kept(value) { const kind = typeof value; return kind === "string" ? value.length : 0; }
export function keptOutside(value) { const kind = typeof value; return function asksOutside() { return kind === "string"; }; }
export function keptInCatch(value, f) { const kind = typeof value; try { value = f(); f(); } catch { if (kind === "string") return value.length; } return 0; }
export async function keptThroughAwait(value) { const kind = typeof value; value = await value; if (kind === "string") return value.length; return 0; }
export function keptThroughClosure(value) { const kind = typeof value; globalThis.change = () => { value = 1; }; globalThis.change(); if (kind === "string") return value.length; return 0; }
export function keptThroughEval(value, text) { const kind = typeof value; eval(text); if (kind === "string") return value.length; value = 2; return 0; }
export function keptThroughFinally(value, f) { const kind = typeof value; try { f(); value = 1; f(); } finally { if (kind === "string") globalThis.length = value.length; } return 0; }
export function keptThroughLoop(value) { const kind = typeof value; for (let i = 0; i < 3; i++) value = [value]; if (kind === "string") return value.length; return 0; }
export function* keptThroughYield(value) { const kind = typeof value; value = yield value; if (kind === "string") return value.length; return 0; }
export function keptUntilChanged(value) { const kind = typeof value; if (kind === "string") return value.length; value = value.other; if (kind === "number") return value; return 0; }
export function keptAroundLoop(value) { const kind = typeof value; while (true) { if (kind === "string") return value; value = value.next; } }
export function ofMember(holder) { const kind = typeof holder.held; return kind === "string"; }
export function keptBesideLaterStore(value, next) { const kind = typeof value, stored = value = next; if (kind === "string") return stored; return value; }
export function keptOfAssignment(value, f) { const kind = typeof (value = f()); if (kind === "string") return value.length; return 0; }
export function keptOfLaterTypeof(value) { var kind = typeof later; var later = typeof value; if (kind === "string") return later; return 0; }
