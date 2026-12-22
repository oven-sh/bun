let calls = 0;
function call(value) {
  calls++;
  return value;
}
const questions = {
  storedByLaterDeclarator(value) {
    var kind = typeof value,
      x = (value = 1);
    return kind === "string" ? "text" + x : "other" + x;
  },
  storedByLaterPattern(value) {
    var kind = typeof value,
      [x = (value = 1)] = [];
    return kind === "string" ? "text" + x : "other" + x;
  },
  storedByLaterCall(value) {
    var kind = typeof value,
      x = (() => {
        value = 1;
      })();
    if (kind === "string") return "text" + x;
    return "other" + value;
  },
  storedBetweenTwo(value) {
    let kind = typeof value,
      x = (value = 2),
      next = typeof value;
    return (kind === "string") + " " + (next === "number" ? value + 1 : x);
  },
  ofAssignment(value) {
    var copy;
    var kind = typeof (copy = call(value));
    if (kind === "string") return "text" + calls;
    return "other" + calls;
  },
  ofAssignmentToParameter(value) {
    const kind = typeof (value = call(value));
    if (kind === "string") return value.length + "text" + calls;
    return "other" + calls;
  },
  ofComma(value) {
    const kind = typeof (calls++, value);
    value = value;
    if (kind === "string") return "text" + calls;
    return "other" + calls;
  },
  ofItself() {
    var kind = typeof kind;
    return [kind === "string", kind === "undefined"];
  },
  ofLaterTypeof(value) {
    var kind = typeof later;
    var later = typeof value;
    return [kind === "string", kind === "undefined", later === "string"];
  },
  ofLaterTypeofInConstant(value) {
    const kind = typeof later;
    var later = typeof value;
    return [kind === "string", kind === "undefined"];
  },
  ofEarlierTypeof(value) {
    var kind = typeof value;
    var of = typeof kind;
    return [of === "string", kind === "string"];
  },
  inLoop(value) {
    var all = "";
    for (var i = 0; i < 3; i++) {
      if (kind === "string") all += "before";
      var kind = typeof value,
        x = (value = i);
      if (kind === "string") all += "behind" + x;
    }
    return all;
  },
  inHead(value) {
    for (var kind = typeof value, i = (value = 0); i < 1; i++) if (kind === "string") return "text" + value;
    return "other";
  },
  inArm(value) {
    if (value === "a") var kind = typeof value;
    if (kind === "string") return "text";
    return "other";
  },
  inCase(value) {
    switch (value) {
      case "a":
        var kind = typeof value;
        value = 1;
      case 1:
        if (kind === "string") return "text" + value;
    }
    return "other";
  },
  throughArguments(value) {
    var kind = typeof value;
    arguments[0] = 1;
    return kind === "string" ? "text" + value : "other" + value;
  },
  throughEval(value) {
    var kind = typeof value;
    eval("value = 1");
    return kind === "string" ? "text" + value : "other" + value;
  },
  throughClosure(value) {
    var kind = typeof value;
    const store = () => {
      value = 1;
    };
    store();
    return kind === "string" ? "text" + value : "other" + value;
  },
};
for (const name in questions)
  console.log(
    name,
    ["a", "", 3, undefined, null, { a: 1 }].map(value => JSON.stringify(questions[name](value))).join(" "),
  );
