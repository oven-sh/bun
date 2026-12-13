// RUN(NONE): lower
// NONE-LABEL: function {{*}}name="none"{{*}}HasArgumentCount, HasHiddenRest
// NONE: b0([[count]]: {{*}}, [[rest]]: Array):
// NONE: [[slice]] = Builtin builtin=ArrayPrototypeSlice
// NONE: = Call {{*}}, [[slice]], [[rest]] calleeKey="call"
// RUN(BEHIND): lower
// BEHIND-LABEL: function {{*}}name="behind"{{*}}HasArgumentCount, HasHiddenRest
// BEHIND: b0([[count]]: {{*}}, [[first]]: anything, [[rest]]: Array):
// BEHIND: [[slice]] = Builtin builtin=ArrayPrototypeSlice
// BEHIND: [[start]] = Integer @
// BEHIND: = Call {{*}}, [[slice]], [[rest]], [[start]] calleeKey="call"
// RUN(LATER): lower
// LATER-LABEL: function {{*}}name="later"{{*}}HasArgumentCount, HasHiddenRest
// LATER: b0([[count]]: {{*}}, [[first]]: anything, [[rest]]: Array):
// LATER: [[slice]] = Builtin builtin=ArrayPrototypeSlice
// LATER: [[start]] = Integer integer=2 @
// LATER: = Call {{*}}, [[slice]], [[rest]], [[start]] calleeKey="call"
// RUN(WITHIN): lower
// WITHIN-LABEL: function {{*}}name="within"
// WITHIN: [[arguments]] = CreateUnmappedArguments
// WITHIN: [[slice]] = Builtin builtin=ArrayPrototypeSlice
// WITHIN: [[start]] = Integer integer=1 @
// WITHIN: = Call {{*}}, [[slice]], [[arguments]], [[start]] calleeKey="call"
// RUN(TWICE): lower
// TWICE-LABEL: function {{*}}name="twice"
// TWICE: [[arguments]] = CreateUnmappedArguments
// TWICE: [[slice]] = Builtin builtin=ArrayPrototypeSlice
// TWICE: = Call {{*}}, [[slice]], [[arguments]], {{*}} calleeKey="call"
// RUN(HANDEDON): lower
// HANDEDON-LABEL: function {{*}}name="handedOn"
// HANDEDON: [[arguments]] = CreateUnmappedArguments
// HANDEDON: [[slice]] = Builtin builtin=ArrayPrototypeSlice
// HANDEDON: = Call {{*}}, [[slice]], [[arguments]], {{*}} calleeKey="call"
// RUN(INARROW): lower
// INARROW-LABEL: function {{*}}name="inArrow"
// INARROW: [[arguments]] = CreateUnmappedArguments
// INARROW: = NewClosure [[arguments]] function=
// INARROW-LABEL: function {{*}}kind=Arrow
// INARROW: b0([[copy]]: anything):
// INARROW: [[slice]] = Builtin builtin=ArrayPrototypeSlice
// INARROW: = Call {{*}}, [[slice]], [[copy]], {{*}} calleeKey="call"

export function none() { return Array.prototype.slice.call(arguments); }
export function behind(first) { return Array.prototype.slice.call(arguments, 1); }
export function later(first) { return Array.prototype.slice.call(arguments, 3); }
export function within(first, second) { return Array.prototype.slice.call(arguments, 1); }
export function twice(first) { arguments[1] = "stored"; return Array.prototype.slice.call(arguments, 1); }
export function handedOn(first) { change(arguments); return Array.prototype.slice.call(arguments, 1); }
export function inArrow(first) { return (() => Array.prototype.slice.call(arguments, 1))(); }
function change(list) { list[1] = "changed"; }
