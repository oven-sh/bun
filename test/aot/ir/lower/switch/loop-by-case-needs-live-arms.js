// RUN: lower
// CHECK-LABEL: function {{*}}name="folded"
// CHECK: LoopHint
// CHECK-NOT: LoopHint
// CHECK-LABEL: function {{*}}name="given"
// CHECK-COUNT-3: LoopHint

export function given(list, mode) {
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    if (mode === "sum") total += list[i];
    else if (mode === "difference") total -= list[i];
  }
  return total;
}

export function folded(list) {
  const mode = "difference";
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    if (mode === "sum") total += list[i];
    else if (mode === "difference") total -= list[i];
  }
  return total;
}
