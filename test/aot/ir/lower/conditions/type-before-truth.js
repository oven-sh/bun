// RUN: lower
// CHECK-LABEL: function {{*}}name="answersValue"
// CHECK-NOT: testedType=object @
// CHECK-LABEL: function {{*}}name="asBoolean"
// CHECK-NOT: ToBoolean
// CHECK: [[isObject]] = TypeTest [[value]] testedType=object @
// CHECK-NEXT: Branch [[isObject]] -> taken {{*}}(| 0), notTaken
// CHECK-LABEL: function {{*}}name="asksOther"
// CHECK-NOT: testedType=object @
// CHECK-LABEL: function {{*}}name="asksTwo"
// CHECK-NOT: ToBoolean
// CHECK: = TypeTest [[first]] testedType=object @
// CHECK: = ToBoolean
// CHECK: = TypeTest [[second]] testedType=object @
// CHECK-LABEL: function {{*}}name="callsBetween"
// CHECK-NOT: testedType=object @
// CHECK-LABEL: function {{*}}name="leaves"
// CHECK-NOT: ToBoolean
// CHECK: = TypeTest [[value]] testedType=object @
// CHECK-LABEL: function {{*}}name="storesBetween"
// CHECK-NOT: testedType=object @

export function answersValue(value) {
  return value && typeof value === "object";
}

export function asBoolean(value) {
  return !!value && typeof value === "object";
}

export function asksOther(value, other) {
  if (value && typeof other === "object") return 1;
  return 0;
}

export function asksTwo(first, second) {
  if (first && second && typeof first == "object" && typeof second == "object") return 1;
  return 0;
}

export function callsBetween(value, call) {
  if (value && call() && typeof value === "object") return 1;
  return 0;
}

export function leaves(value) {
  if (!value || typeof value !== "object") return 1;
  return 0;
}

export function storesBetween(value, other) {
  if (value && (value = other) && typeof value === "object") return 1;
  return 0;
}
