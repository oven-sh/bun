// The step or the iterator of a loop in Babel's form gets another value without being assigned.
function _createForOfIteratorHelperLoose(r, e) {
  var t = ("undefined" != typeof Symbol && r[Symbol.iterator]) || r["@@iterator"];
  if (t) return (t = t.call(r)).next.bind(t);
  throw new TypeError("Invalid attempt to iterate non-iterable instance.");
}
function stepDeclaredAgain(list, seen) {
  for (var next = _createForOfIteratorHelperLoose(list), step; !(step = next()).done; ) {
    var step = { value: 9 };
    seen.push(step.value);
  }
}
function iteratorDeclaredAgain(list, seen) {
  for (var next = _createForOfIteratorHelperLoose(list), step; !(step = next()).done; ) {
    seen.push(step.value);
    var next = () => ({ done: true });
  }
}
function stepHidden(list, seen) {
  for (var next = _createForOfIteratorHelperLoose(list), step; !(step = next()).done; ) {
    with ({ step: { value: 3 } }) seen.push(step.value);
  }
}
function stepInDeadZone(list, seen) {
  for (var next = _createForOfIteratorHelperLoose(list); !(step = next()).done; ) seen.push(step.value);
  let step;
}
function _createForOfIteratorHelper(r, e) {
  var t = "undefined" != typeof Symbol && r[Symbol.iterator] || r["@@iterator"];
  if (!t) {
    if (Array.isArray(r) || e && r && "number" == typeof r.length) {
      t && (r = t);
      var _n = 0, F = function F() {};
      return { s: F, n: function n() { return _n >= r.length ? { done: !0 } : { done: !1, value: r[_n++] }; }, e: function e(r) { throw r; }, f: F };
    }
    throw new TypeError("Invalid attempt to iterate non-iterable instance.");
  }
  var o, a = !0, u = !1;
  return { s: function s() { t = t.call(r); }, n: function n() { var r = t.next(); return a = r.done, r; }, e: function e(r) { u = !0, o = r; }, f: function f() { try { a || null == t.return || t.return(); } finally { if (u) throw o; } } };
}
function closingIteratorDeclaredAgain(list, seen) {
  var iterator = _createForOfIteratorHelper(list), step;
  try {
    for (iterator.s(); !(step = iterator.n()).done; ) {
      seen.push(step.value);
      var iterator = { n: () => ({ done: true }), f() {} };
    }
  } catch (err) { iterator.e(err); } finally { iterator.f(); }
}
function stepJumpedOver(list, seen) {
  switch (list.length) {
    case 0:
      let step;
    case 2:
      for (var next = _createForOfIteratorHelperLoose(list); !(step = next()).done; ) seen.push(step.value);
  }
}
for (const run of [stepDeclaredAgain, iteratorDeclaredAgain, closingIteratorDeclaredAgain, stepHidden, stepInDeadZone, stepJumpedOver]) {
  const seen = [];
  try {
    run([1, 2], seen);
  } catch (error) {
    seen.push(error.name);
  }
  console.log(run.name, seen);
}
