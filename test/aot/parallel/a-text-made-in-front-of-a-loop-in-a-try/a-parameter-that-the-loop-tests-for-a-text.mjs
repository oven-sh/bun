// The text of a number is made in front of a loop in a try. If that throws, the handler gets the parameter as it stands there, not as the loop has tested it.
const g = JSON.parse("1") ? x => x : null;
function finallyBehindIt(x, a, b) {
  let d = 1;
  try {
    for (let i = 0; ; i++) {
      if (i > 1) break;
      d = g(x);
      d = a + b;
    }
    try {
      a = typeof x;
    } finally {
    }
  } finally {
  }
  return [a, d];
}
function catchInsideIt(x, a, b) {
  let d = 1;
  try {
    for (let i = 0; i < 2; i++) {
      d = g(x);
      d = a + b;
    }
    try {
      a = typeof x;
    } catch {}
  } finally {
  }
  return [a, d];
}
function catchesWhatThrows(x, a, b) {
  let d = 1;
  try {
    for (let i = 0; i < 2; i++) {
      d = x(i);
      d = a + b;
    }
    try {
      a = typeof x;
    } catch {}
  } catch (e) {
    return [a, d, e.message];
  }
  return [a, d];
}
for (const a of [
  ["s", 0.5],
  ["s", "t", 0.5],
  ["s", "t", "u"],
  ["s", 1, 2],
])
  console.log(finallyBehindIt(...a), catchInsideIt(...a));
const throwing = i => {
  if (i) throw new Error("turn " + i);
  return 7;
};
for (const a of [
  [throwing, "t", 0.5],
  [throwing, 2, 0.5],
  [x => x, "t", 1.5],
])
  console.log(JSON.stringify(catchesWhatThrows(...a)));
