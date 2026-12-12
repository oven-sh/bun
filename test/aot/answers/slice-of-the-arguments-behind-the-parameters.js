// answers: without-library
// # `slice` is called on an arguments object, from the first argument behind the parameters, from a later one and from one of the parameters; with fewer arguments than parameters; where the arguments object is named twice, stored into and handed on
// # At the end the shell runs the same text itself: every answer is the same.
// # LIBRARY: own
// # RUN: run-in-shell $SHELL
// # CHECK: 26 of 26 of 26
// # CHECK-NEXT: exited with 0
"use strict";
const slice = Array.prototype.slice;
function none() { return Array.prototype.slice.call(arguments); }
function behind(first) { return Array.prototype.slice.call(arguments, 1); }
function later(first) { return Array.prototype.slice.call(arguments, 3); }
function within(first, second) { return Array.prototype.slice.call(arguments, 1); }
function negative(first) { return Array.prototype.slice.call(arguments, -1); }
function throughVariable(first) { return slice.call(arguments, 1); }
function twice(first) { arguments[1] = "stored"; return Array.prototype.slice.call(arguments, 1); }
function handedOn(first) { change(arguments); return Array.prototype.slice.call(arguments, 1); }
function inLoop(first) { let sum = ""; for (let i = 0; i < 2; i++) { const list = Array.prototype.slice.call(arguments, 1); list.push(i); sum += list.join() + ";"; } return sum; }
function change(list) { list[1] = "changed"; }
function inArrow(first) { return (() => Array.prototype.slice.call(arguments, 1))(); }
const functions = [none, behind, later, within, negative, throughVariable, twice, handedOn];
for (const called of functions) {
    for (const list of [[], ["a"], ["a", "b", , "d", 5]])
        report(called.name + ":" + JSON.stringify(called(...list)));
}
report(inLoop(1, 2, 3) + inArrow(1, 2, 3).join() + none.call(null, ...slice.call([1, , 3])).length);
report("end");
