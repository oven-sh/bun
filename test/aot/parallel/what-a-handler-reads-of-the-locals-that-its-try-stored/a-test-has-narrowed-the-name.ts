// A test has narrowed the local, and the try under the test stores another kind of value. So many names are stored to under each try that they are kept in fields.
function trip(fails: boolean) {
  if (fails) throw 0;
}
function deed(held: string | number | null, fails: boolean): string {
  if (typeof held === "string") {
    let a0 = 0,
      a1 = 0,
      a2 = 0,
      a3 = 0,
      a4 = 0,
      a5 = 0,
      a6 = 0,
      a7 = 0,
      a8 = 0,
      a9 = 0,
      a10 = 0,
      a11 = 0,
      a12 = 0,
      a13 = 0,
      a14 = 0,
      a15 = 0,
      a16 = 0,
      a17 = 0,
      a18 = 0,
      a19 = 0,
      a20 = 0,
      a21 = 0,
      a22 = 0,
      a23 = 0;
    try {
      a0 =
        a1 =
        a2 =
        a3 =
        a4 =
        a5 =
        a6 =
        a7 =
        a8 =
        a9 =
        a10 =
        a11 =
        a12 =
        a13 =
        a14 =
        a15 =
        a16 =
        a17 =
        a18 =
        a19 =
        a20 =
        a21 =
        a22 =
        a23 =
          1;
      trip(false);
      held = held.length;
      trip(fails);
      held = null;
      trip(fails);
    } catch {
      return "caught " + typeof held + " " + held;
    }
    return "end " + typeof held + " " + held;
  }
  return "other";
}
console.log(deed("four", false), deed("four", true), deed(1, true));
