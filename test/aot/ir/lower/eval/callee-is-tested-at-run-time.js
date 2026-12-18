// RUN: link
// CHECK: module [[entry]] path="{{*}}callee-is-tested-at-run-time.js"
// CHECK: evalscope [[scope]] flags=
// CHECK: function [[f]] name="f" module=[[entry]]
// CHECK: [[eval]] = Builtin builtin=Eval
// CHECK-NEXT: [[isEval]] = StrictEq [[callee]], [[eval]]
// CHECK-NEXT: Branch [[isEval]] -> taken [[direct]](), notTaken [[ordinary]](| 0)
// CHECK: [[direct]]():
// CHECK: [[evaluated]] = DirectEval {{*}}evalScope=[[scope]]
// CHECK: Return [[evaluated]]
// What is called there is any function but eval, so strict code calls it as the last thing that it does.
// CHECK: [[ordinary]]([[other]]):
// CHECK: [[returned]] = Call [[other]],
// CHECK: ReturnCall [[returned]]

// RUN(ONE): lower
// ONE-COUNT-1: = DirectEval
// ONE-NOT: = DirectEval

export function f(s) {
  return eval(s);
}
