// answers: without-library
// # A counter that starts at 0 and steps by 2 below 6 takes 0, 2 and 4, so `from[n + 1]` reads at most index 5. The head compared the counter with 6 as written, so the test
// # in front of the typed build asked 6 < from.length, which fails for a table of 6, and every call ran the other build. Where the loop reads or writes beyond the counter,
// # the head now asks the last value the counter takes, and so does the test in front: also for `1 + n`, a step written `n = 2 + n`, `<=` and a step of 3 from 1.
// # A loop that reads only at the counter keeps the bound as written. A table one element short fails the test in front, and the other build answers.
// # f1 = mix, f2 = mixTurned, f3 = mixAtMost, f4 = mixByThree, f5 = mixAtCounter
// # RUN(FORM): walk f1 f2 f3 f4 f5 mechanisms=all
// # FORM-LABEL: code f1:Body
// # FORM: [[bound]]: 5 @Int32 = Integer integer=5
// # FORM-NOT: integer=6
// # FORM: [[last]]: 5 @Int64 = Integer integer=5
// # FORM-NOT: integer=6
// # FORM: = Less {{*}}, [[bound]] form=Integers
// # FORM: = Less [[last]], {{*}} form=Integers
// # FORM-LABEL: code f2:Body
// # FORM: [[turned]]: 5 @Int32 = Integer integer=5
// # FORM-NOT: integer=6
// # FORM: = Less {{*}}, [[turned]] form=Integers
// # FORM-LABEL: code f3:Body
// # FORM: [[most]]: 40 @Int32 = Integer integer=40
// # FORM: = LessEq {{*}}, [[most]] form=Integers
// # FORM-LABEL: code f4:Body
// # FORM: [[third]]: 38 @Int32 = Integer integer=38
// # FORM: = Less {{*}}, [[third]] form=Integers
// # FORM-LABEL: code f5:Body
// # FORM: [[written]]: 40 @Int32 = Integer integer=40
// # FORM: = Less {{*}}, [[written]] form=Integers
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 10 of 10 of 10
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): any;
const table = [3, 5, 7, 11, 13, 17];
const short = [3, 5, 7, 11, 13];
const long: number[] = [];
for (let at = 0; at < 42; at++) long.push(at * 3 + 1);
const views = new Int32Array(40);
for (let at = 0; at < 40; at++) views[at] = at * 5 + 2;
function mix(state: number[], from: number[]): number { let sum = 0; for (let n = 0; n < 6; n += 2) { state[0] = (state[0]! ^ from[n]!) | 0; state[1] = (state[1]! ^ from[n + 1]!) | 0; sum = (sum + state[0]! + state[1]!) | 0; } return sum; }
function mixTurned(state: number[], from: number[]): number { let sum = 0; for (let n = 0; n < 6; n = 2 + n) { state[0] = (state[0]! ^ from[n]!) | 0; state[1] = (state[1]! ^ from[1 + n]!) | 0; sum = (sum + state[0]! + state[1]!) | 0; } return sum; }
function mixAtMost(from: number[]): number { let sum = 0; for (let n = 0; n <= 41; n += 2) sum = (sum * 31 + (from[n]! ^ from[n + 1]!)) | 0; return sum; }
function mixByThree(from: Int32Array): number { let sum = 0; for (let n = 1; n < 40; n += 3) sum = (sum * 31 + from[n]! + from[n + 2]!) | 0; return sum; }
function mixAtCounter(from: number[]): number { let sum = 0; for (let n = 0; n < 40; n += 2) sum = (sum * 31 + from[n]!) | 0; return sum; }
function said(answer: unknown): string { return typeof answer + " " + String(answer); }
let total = 0;
for (let turn = 0; turn < 50; turn++) total = (total + mix([1, 2], table)) | 0;
report(said(total));
report(said(mixTurned([1, 2], table)));
report(said(mix([1, 2], short)));
report(said(mixTurned([1, 2], short)));
report(said(mixAtMost(long)));
report(said(mixAtMost(long.slice(0, 41))));
report(said(mixByThree(views)));
report(said(mixByThree(views.subarray(0, 39))));
report(said(mixAtCounter(long)));
report("end");
