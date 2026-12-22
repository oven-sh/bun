// Strings that grow in loops: the join that enters the loop and the join after it.
const log = [];
let calls = 0;
function note(x) {
  calls++;
  return x;
}
function text(i) {
  calls++;
  return "t" + i;
}
function wide(i) {
  return String.fromCharCode(0x4e00 + i);
}
function rope(n) {
  let s = "r";
  for (let i = 0; i < n; i++) s = i & 1 ? "a" + s : s + "b";
  return s;
}
function boom(i) {
  if (i === 3) throw new Error("boom " + i);
  return "q";
}
class Item {
  constructor(name, kids = []) {
    this.name = name;
    this.kids = kids;
  }
  toString() {
    calls++;
    return "I(" + this.name + ")";
  }
  get label() {
    calls++;
    return this.name + "!";
  }
}
const kept = {};
let global = "";
function attempt(name, f) {
  for (let turn = 0; turn < 2; turn++) {
    calls = 0;
    let s;
    try {
      s = f();
      s = typeof s === "string" ? s : JSON.stringify(s);
    } catch (e) {
      s = "threw " + (e && e.constructor && e.constructor.name) + " " + String(e && e.message).slice(0, 60);
    }
    log.push(
      name +
        " " +
        (s === undefined ? "u" : s.length > 400 ? s.slice(0, 200) + s.length + s.slice(-150) : s) +
        " " +
        calls,
    );
  }
}

function show2(x, p) {
  let s = "<" + x.name;
  for (const y of x.kids) s += show2(y, p);
  return s + "/" + p + ">";
}
function f0(list, p, q, n) {
  const head = q;
  let s = "a" + (q + "b");
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 4) break;
    s = s + i * 0.5;
  }
  const t = s + note(1) + "z";
  let z = t;
  for (let k = 0; k < 2; k++) z += k + ";";
  return z;
}
attempt("c0", () => f0([new Item("solo")], "p", rope(6), 1));
function f1(list, p, q, n) {
  const head = q;
  let s = head + p;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s = s + x.name.slice(1) + rope(3);
  }
  return s + (s + "x");
}
attempt("c1", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(f1([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "é", "q", 7));
  return all;
});
function f2(list, p, q, n) {
  const head = p + q;
  let s = "#" + n;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s = s + `${i}:${x.name}`;
  }
  return s;
}
attempt("c2", () => f2([new Item("solo")], "tag", wide(3), 0));
attempt("c3", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "<" + p;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += 1e21 + note(i);
    }
    const r = "(" + s + ")";
    return r + "|" + s.length;
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 5),
);
attempt("c4", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = text(1) + p;
    for (let i = n - 1; i >= 0; i--) {
      const x = list[i % list.length];
      s = s + "<li>" + x.name.slice(1);
    }
    const t = s + text(9);
    let z = t;
    for (let k = 0; k < 2; k++) z += k + ";";
    return z;
  })([new Item("solo")], "p", "q", 7),
);
attempt("c5", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = p;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += "\u4f60" + note(i) + rope(3);
      if (s.length > 40) break;
    }
    return s === p ? p : s + "!";
  })([], "p", "q", 0),
);
function f6(list, p, q, n) {
  const head = p + n;
  let s = String(n);
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s = s + -0 + null;
  }
  const r = s + text(9);
  return r + "|" + s.length;
}
attempt("c6", () => f6([], "", wide(3), 0));
function f7(list, p, q, n) {
  const head = p + n;
  let s = "";
  let i = 0;
  for (const x of list) {
    s += null;
    s += "a";
    i++;
  }
  return ((kept[s + "k"] = 1), s + Object.keys(kept).length);
}
attempt("c7", () => f7([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", wide(3), 0));
function f8(list, p, q, n) {
  const head = "h";
  let s = "<" + p + ">";
  try {
    let i = 0;
    for (const x of list) {
      s += -0 + x.name[0];
      i++;
    }
    return (global = s + "g");
  } catch (e) {
    return s + "caught" + e.message;
  }
}
attempt("c8", () => f8([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", "q", 1));
function f9(list, p, q, n) {
  const head = "h";
  let s = p;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s += p;
    s += q;
  }
  return s + show2(list[0], p);
}
attempt("c9", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f9([], "", wide(3), 7));
  return all;
});
attempt("c10", () =>
  ((list, p, q, n) => {
    const head = q;
    let s = `<${p} id="${n}">`;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += null;
      global = s;
    }
    return s + boom(1);
  })([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", "q", 0),
);
function f11(list, p, q, n) {
  const head = q;
  let s = "<" + p;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += x.kids.length + rope(3);
  }
  return s + rope(4);
}
attempt("c11", () => f11([new Item("solo")], "é", rope(6), 5));
function f12(list, p, q, n) {
  const head = p + n;
  let s = "<" + p;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s = s + "\u4f60";
  }
  return s + note(1) + "z";
}
attempt("c12", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f12([], "é", rope(6), 7));
  return all;
});
attempt("c13", () =>
  ((list, p, q, n) => {
    const head = p + q;
    let s = text(1) + p;
    let i = 0;
    for (const x of list) {
      s += "{" + x.kids.length + "}";
      if (s.length > 40) break;
      i++;
    }
    {
      for (let i = 0; i < list.length; i++) {
        const x = list[i];
        s = s + undefined + x.kids.length;
      }
    }
    return s + list[0];
  })([new Item("solo")], "p", "q", 0),
);
function f14(list, p, q, n) {
  const head = p;
  let all = p + undefined;
  for (let k = 0; k < 3; k++) {
    let s = "<" + p + ">";
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 1) continue;
      s += true + x + "<li>";
    }
    all += s + ">" + s;
  }
  return all;
}
attempt("c14", () => f14([new Item("solo")], "", "q", 5));
function f15(list, p, q, n) {
  const head = p + q;
  let s = head;
  list.forEach((x, i) => {
    s += `<${"é"}>`;
  });
  const r = s + ">";
  return r + "|" + s.length;
}
attempt("c15", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f15([new Item("solo")], "p", "q", 0));
  return all;
});
attempt("c16", () =>
  ((list, p, q, n) => {
    const head = p + q;
    let s = "x" + n + p + q + "y";
    list.forEach((x, i) => {
      s += "{" + x.name.slice(1) + "}";
    });
    return s + ">" + s;
  })(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    "q",
    7,
  ),
);
attempt("c17", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "<" + p;
    let i = 0;
    for (const x of list) {
      s = s + `${i}:${x.name}` + "";
      i++;
    }
    return s + p;
  })([new Item("solo")], "p", "q", 7),
);
function f18(list, p, q, n) {
  const head = q;
  let s = rope(5) + p;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s = s + p;
  }
  const r = s === p ? p : s + "!";
  return r + "|" + s.length;
}
attempt("c18", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f18([new Item("solo")], "p", "q", 1));
  return all;
});
function f19(list, p, q, n) {
  const head = p + n;
  let s = p + undefined;
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    if (i & 1) s += true;
    else s += rope(9);
    i++;
  }
  const t = s + list[0];
  let z = t;
  for (let k = 0; k < 2; k++) z += k + ";";
  return z;
}
attempt("c19", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(
      f19(
        [
          { name: "ab", kids: [], label: "L" },
          { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
        ],
        "tag",
        "q",
        3,
      ),
    );
  return all;
});
attempt("c20", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = p + q;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += "{" + String(x) + "}";
    }
    const r = s + "\u4f60" + n;
    return r + "|" + s.length;
  })([], "p", "q", 7),
);
function f21(list, p, q, n) {
  const head = q;
  let s = "a" + (q + "b");
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 4) break;
    s += 1e21;
  }
  return s + list[0].label + ">";
}
attempt("c21", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f21([new Item("solo")], "é", "q", 7));
  return all;
});
function f22(list, p, q, n) {
  const head = "h";
  let s = head;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += `<${1e21}>`;
  }
  return [s + q + p + "end", 1];
}
attempt("c22", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f22([], "p", wide(3), 7));
  return all;
});
function f23(list, p, q, n) {
  const head = "h";
  let s = `<${p} id="${n}">`;
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s += null;
    i++;
  }
  return s + boom(3);
}
attempt("c23", () => f23([new Item("\u4f60x"), new Item("y")], "", rope(6), 7));
function f24(list, p, q, n) {
  const head = q;
  let s = "<" + p + ">";
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s += "<li>" + p + null;
    i++;
  }
  return s + boom(3);
}
attempt("c24", () => f24([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", rope(6), 3));
function f25(list, p, q, n) {
  const head = p + q;
  let s = "";
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s = s + true + rope(9);
  }
  {
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += 1e21;
    }
  }
  return s === p ? p : s + "!";
}
attempt("c25", () => f25([new Item("solo")], "p", "q", 5));
function f26(list, p, q, n) {
  const head = "h";
  let s = p + wide(1);
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 4) break;
    s += "{" + rope(3) + "}";
  }
  return ((kept[s + "k"] = 1), s + Object.keys(kept).length);
}
attempt("c26", () => f26([new Item("\u4f60x"), new Item("y")], "p", wide(3), 7));
function f27(list, p, q, n) {
  const head = q;
  let s = "<" + p + (q + ">");
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s = s + note(i) + i * 0.5;
    i++;
  }
  return [s + s.length, s];
}
attempt("c27", () => f27([new Item("solo")], "tag", rope(6), 7));
function f28(list, p, q, n) {
  const head = q;
  let s = head;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s += n + p;
  }
  return [s === p ? p : s + "!", s.length];
}
attempt("c28", () => f28([new Item("solo")], "", "q", 5));
function f29(list, p, q, n) {
  const head = q;
  let s = "\u4f60" + p;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s += "{" + note(i) + "}";
  }
  return ((kept[s + "k"] = 1), s + Object.keys(kept).length);
}
attempt("c29", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f29([new Item("\u4f60x"), new Item("y")], "", wide(3), 3));
  return all;
});
function f30(list, p, q, n) {
  const head = p + q;
  let s = p;
  list.forEach((x, i) => {
    s += n;
  });
  const r = s + "</" + p + ">";
  return r + "|" + s.length;
}
attempt("c30", () => f30([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", wide(3), 5));
attempt("c31", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = String(n);
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s = s + String(x);
    }
    const o = { b: `${s}!` };
    return o.b;
  })([], "p", "q", 7),
);
function f32(list, p, q, n) {
  const head = "h";
  let s = p + n;
  try {
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += x.name;
      s += i;
    }
    return s + global;
  } catch (e) {
    return s + "caught" + e.message;
  }
}
attempt("c32", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(
      f32(
        [
          { name: "ab", kids: [], label: "L" },
          { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
        ],
        "é",
        rope(6),
        0,
      ),
    );
  return all;
});
function f33(list, p, q, n) {
  const head = p + q;
  let s = head;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 4) break;
    s += "{" + rope(9) + "}";
  }
  if (n > 4) s += "more";
  return s + show2(list[0], p);
}
attempt("c33", () => f33([], "", rope(6), 0));
function f34(list, p, q, n) {
  const head = p + n;
  let s = "<" + p + ">";
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s += "{" + 1e21 + "}";
    i++;
  }
  return s + s.length;
}
attempt("c34", () => f34([new Item("solo")], "tag", rope(6), 3));
attempt("c35", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = head;
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 4) break;
      s += "{" + "é" + "}";
    }
    return `${s}!`;
  })([], "p", "q", 1),
);
function f36(list, p, q, n) {
  const head = "h";
  let s = "[";
  list.forEach((x, i) => {
    s += i * 0.5;
    s += note(i);
    calls += s.length;
  });
  const t = s + "</" + p + ">";
  let z = t;
  for (let k = 0; k < 2; k++) z += k + ";";
  return z;
}
attempt("c36", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(f36([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", wide(3), 3));
  return all;
});
function f37(list, p, q, n) {
  const head = p;
  let all = "" + head;
  for (let k = 0; k < 3; k++) {
    let s = head;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += x.name;
      s += x.name;
    }
    all += `[${s}]`;
  }
  return all;
}
attempt("c37", () => f37([new Item("solo")], "", rope(6), 0));
attempt("c38", () =>
  ((list, p, q, n) => {
    const head = q;
    let s = head;
    for (let i = n - 1; i >= 0; i--) {
      const x = list[i % list.length];
      s = s + x.kids.length;
    }
    return s + list[0].name + ">";
  })([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", "q", 3),
);
function f39(list, p, q, n) {
  const head = "h";
  let s = "" + head;
  let i = 0;
  for (const x of list) {
    s += rope(3);
    s += `${i}:${x.name}`;
    i++;
  }
  const o = { a: s, b: `${s}!` };
  return o.a + o.b;
}
attempt("c39", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f39([new Item("solo")], "é", "q", 1));
  return all;
});
attempt("c40", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = text(1) + p;
    let i = 0;
    for (const x of list) {
      s = s + null + q;
      i++;
    }
    return s + s;
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 5),
);
function f41(list, p, q, n) {
  const head = p + q;
  let s = "<" + p;
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s += rope(9);
    i++;
  }
  return s;
}
attempt("c41", () => f41([], "tag", wide(3), 3));
function f42(list, p, q, n) {
  const head = "h";
  let s = "";
  try {
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 1) continue;
      s += rope(3);
      s += wide(i);
    }
    return s + (n > 3 ? "big" : "small");
  } catch (e) {
    return s + "caught" + e.message;
  }
}
attempt("c42", () => f42([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "", "q", 0));
function f43(list, p, q, n) {
  const head = p + n;
  let s = p + undefined;
  list.forEach((x, i) => {
    s += "{" + x.name + "}";
  });
  if (n > 4) s += "more";
  return "(" + s + ")";
}
attempt("c43", () => f43([], "p", rope(6), 3));
function f44(list, p, q, n) {
  const head = p + n;
  let s = rope(5) + p;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s += String(x);
  }
  {
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s = s + 1e21;
    }
  }
  return s + list[0].label + ">";
}
attempt("c44", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f44([], "p", wide(3), 7));
  return all;
});
function f45(list, p, q, n) {
  const head = "h";
  let s = "x" + n + p + q + "y";
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s += "{" + text(i) + "}";
  }
  const r = s + n;
  return r + "|" + s.length;
}
attempt("c45", () =>
  f45(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    rope(6),
    7,
  ),
);
attempt("c46", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "[";
    try {
      for (let i = 0; i < n; i++) {
        const x = list[i % list.length];
        if (i === 4) break;
        if (i & 1) s += undefined;
        else s += "\u4f60";
        if (s.length > 40) break;
      }
      return s + rope(4);
    } catch (e) {
      return s + "caught" + e.message;
    }
  })(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    "q",
    5,
  ),
);
attempt("c47", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "";
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 1) continue;
      if (i & 1) s += i & 1 ? "odd" : "even";
      else s += x.kids.length;
    }
    return `[${s}]`;
  })([], "p", "q", 7),
);
function f48(list, p, q, n) {
  const head = "h";
  let s = String(n);
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s = s + "a";
  }
  return s + rope(4);
}
attempt("c48", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(f48([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", rope(6), 5));
  return all;
});
function f49(list, p, q, n) {
  const head = "h";
  let s = "a" + (q + "b");
  list.forEach((x, i) => {
    s = s + note(i) + i;
  });
  const r = `${s}!`;
  return r + "|" + s.length;
}
attempt("c49", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f49([new Item("solo")], "p", "q", 3));
  return all;
});
attempt("c50", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = p + q;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += i;
      s += "<li>";
    }
    {
      let i = 0;
      for (const x of list) {
        s = s + null + "é";
        i++;
      }
    }
    return s + rope(4);
  })(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    "q",
    7,
  ),
);
function f51(list, p, q, n) {
  const head = p + q;
  let s = p + q;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s += q + "a" + `${i}:${x.name}`;
  }
  return s + global;
}
attempt("c51", () =>
  f51(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    wide(3),
    5,
  ),
);
function f52(list, p, q, n) {
  const head = p;
  let all = "a" + (q + "b");
  for (let k = 0; k < 3; k++) {
    let s = head + p;
    for (let i = n - 1; i >= 0; i--) {
      const x = list[i % list.length];
      s += `<${x.name}>`;
    }
    all += s === p ? p : s + "!";
  }
  return all;
}
attempt("c52", () => f52([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", rope(6), 0));
function f53(list, p, q, n) {
  const head = p + q;
  let s = p + wide(1);
  let i = 0;
  for (const x of list) {
    s += 1e21;
    s += "a";
    i++;
  }
  return s + list[0];
}
attempt("c53", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(f53([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "", wide(3), 0));
  return all;
});
function f54(list, p, q, n) {
  const head = "h";
  let s = "a" + (q + "b");
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += `<${x}>`;
    kept[s] = i;
  }
  return s + "\u4f60" + n;
}
attempt("c54", () => f54([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "", "q", 1));
attempt("c55", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "";
    let i = 0;
    for (const x of list) {
      s += "";
      s += n;
      i++;
    }
    return s + note(1) + "z";
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 5),
);
function f56(list, p, q, n) {
  const head = p + q;
  let s = rope(5) + p;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 4) break;
    s = s + x.name + i;
  }
  {
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 4) break;
      s += `<${q}>`;
    }
  }
  return "(" + s + ")";
}
attempt("c56", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(f56([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", "q", 1));
  return all;
});
attempt("c57", () =>
  ((list, p, q, n) => {
    const head = p + q;
    let s = p + undefined;
    let i = 0;
    for (const x of list) {
      s += "<li>";
      s += rope(3);
      i++;
    }
    const r = s + list[0];
    return r + "|" + s.length;
  })([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", "q", 7),
);
attempt("c58", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = p;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += note(i);
      s += i * 0.5;
    }
    if (n > 4) s += "more";
    return s + p;
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 3),
);
attempt("c59", () =>
  ((list, p, q, n) => {
    const head = p + q;
    let s = "[";
    let i = 0;
    for (const x of list) {
      s += n + -0 + x.label;
      kept[s] = i;
      i++;
    }
    return s + ">";
  })([], "p", "q", 3),
);
function f60(list, p, q, n) {
  const head = p + n;
  let s = p + n;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s += `<${""}>`;
  }
  return ["(" + s + ")", 1];
}
attempt("c60", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(
      f60(
        [
          { name: "ab", kids: [], label: "L" },
          { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
        ],
        "é",
        wide(3),
        0,
      ),
    );
  return all;
});
function f61(list, p, q, n) {
  const head = "h";
  let s = "<" + p + ">";
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += 1e21 + x.name[0];
  }
  const o = { b: s + wide(2) };
  return o.b;
}
attempt("c61", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f61([new Item("solo")], "tag", wide(3), 3));
  return all;
});
attempt("c62", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "x" + n + p + q + "y";
    try {
      for (let i = n - 1; i >= 0; i--) {
        const x = list[i % list.length];
        s = s + q + n;
      }
      return ((kept[s + "k"] = 1), s + Object.keys(kept).length);
    } catch (e) {
      return s + "caught" + e.message;
    }
  })([new Item("solo")], "p", "q", 3),
);
attempt("c63", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = p + q;
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 4) break;
      s = s + wide(i);
    }
    return [s === p ? p : s + "!", 1];
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 7),
);
function f64(list, p, q, n) {
  const head = "h";
  let s = "<" + p + ">";
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s = s + undefined;
  }
  return s + list[0].label + ">";
}
attempt("c64", () => f64([new Item("solo")], "é", "q", 7));
function f65(list, p, q, n) {
  const head = p + q;
  let s = p + n;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    if (i & 1) s += text(i);
    else s += "\u4f60";
  }
  return s + ">" + s;
}
attempt("c65", () => f65([], "", wide(3), 3));
attempt("c66", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = p + q;
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 4) break;
      s += "a";
      s += true;
    }
    const t = s + boom(3);
    let z = t;
    for (let k = 0; k < 2; k++) z += k + ";";
    return z;
  })([], "p", "q", 7),
);
function f67(list, p, q, n) {
  const head = p + n;
  let s = "a" + (q + "b");
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s = s + p;
  }
  return s + show2(list[0], p);
}
attempt("c67", () =>
  f67(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    wide(3),
    5,
  ),
);
function f68(list, p, q, n) {
  const head = q;
  let s = "[";
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += wide(i);
    if (s.length > 40) break;
  }
  {
    let i = 0;
    while (i < n) {
      const x = list[i % list.length];
      s += i;
      i++;
    }
  }
  return `[${s}]`;
}
attempt("c68", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f68([new Item("\u4f60x"), new Item("y")], "", rope(6), 0));
  return all;
});
function f69(list, p, q, n) {
  const head = p + n;
  let s = p + q;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s += rope(9);
  }
  if (n > 4) s += "more";
  return s + note(1) + "z";
}
attempt("c69", () => f69([new Item("\u4f60x"), new Item("y")], "", wide(3), 5));
function f70(list, p, q, n) {
  const head = p + q;
  let s = text(1) + p;
  let i = 0;
  for (const x of list) {
    if (i & 1) s += x.name;
    else s += 1e21;
    if (s.length > 40) break;
    i++;
  }
  return s + show2(list[0], p);
}
attempt("c70", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(f70([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "", rope(6), 5));
  return all;
});
attempt("c71", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = "x" + n + p + q + "y";
    try {
      let i = 0;
      for (const x of list) {
        s += `<${x}>`;
        i++;
      }
      return "(" + s + ")";
    } catch (e) {
      return s + "caught" + e.message;
    }
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 1),
);
function f72(list, p, q, n) {
  const head = "h";
  let s = p + q;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += "\u4f60" + x.label;
  }
  return s + s;
}
attempt("c72", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(
      f72(
        [
          { name: "ab", kids: [], label: "L" },
          { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
        ],
        "tag",
        wide(3),
        7,
      ),
    );
  return all;
});
function f73(list, p, q, n) {
  const head = p + q;
  let s = `<${p} id="${n}">`;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (i & 1) s += undefined;
    else s += "a";
  }
  return [s + note(1) + "z", s];
}
attempt("c73", () => f73([new Item("solo")], "tag", wide(3), 5));
function f74(list, p, q, n) {
  const head = p + q;
  let s = "<" + p;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += `${i}:${x.name}`;
  }
  return s + s.length;
}
attempt("c74", () => f74([new Item("\u4f60x"), new Item("y")], "p", "q", 3));
function f75(list, p, q, n) {
  const head = p + n;
  let s = "<" + p + ">";
  let i = 0;
  for (const x of list) {
    s = s + true;
    i++;
  }
  return s + global;
}
attempt("c75", () => f75([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", "q", 7));
function f76(list, p, q, n) {
  const head = q;
  let s = "[";
  let i = 0;
  for (const x of list) {
    s += note(i);
    s += true;
    i++;
  }
  if (n > 4) s += "more";
  return s + "\u4f60" + n;
}
attempt("c76", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f76([new Item("solo")], "p", wide(3), 3));
  return all;
});
function f77(list, p, q, n) {
  const head = p + q;
  let s = `<${p} id="${n}">`;
  try {
    list.forEach((x, i) => {
      s += "{" + (i & 1 ? "odd" : "even") + "}";
    });
    return s;
  } catch (e) {
    return s + "caught" + e.message;
  }
}
attempt("c77", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f77([new Item("\u4f60x"), new Item("y")], "é", wide(3), 5));
  return all;
});
function f78(list, p, q, n) {
  const head = p + q;
  let s = String(n);
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s = s + undefined + "a";
  }
  return [s + p, s.length];
}
attempt("c78", () => f78([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", rope(6), 0));
function f79(list, p, q, n) {
  const head = q;
  let s = "\u4f60" + p;
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s = s + p;
    global = s;
    i++;
  }
  if (n > 4) s += "more";
  return s + p;
}
attempt("c79", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f79([], "p", "q", 5));
  return all;
});
function f80(list, p, q, n) {
  const head = p + q;
  let s = "<" + p + (q + ">");
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 4) break;
    if (i & 1) s += true;
    else s += x;
    global = s;
  }
  return s + s;
}
attempt("c80", () => f80([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", "q", 0));
function f81(list, p, q, n) {
  const head = p + n;
  let s = "" + head;
  try {
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 4) break;
      s += `<${x.label}>`;
    }
    return s + "\u4f60" + n;
  } catch (e) {
    return s + "caught" + e.message;
  }
}
attempt("c81", () => f81([new Item("solo")], "p", "q", 0));
function f82(list, p, q, n) {
  const head = "h";
  let s = "" + head;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += "{" + 1e21 + "}";
  }
  return `[${s}]`;
}
attempt("c82", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f82([], "é", wide(3), 5));
  return all;
});
function f83(list, p, q, n) {
  const head = p + q;
  let s = "a" + (q + "b");
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 4) break;
    s += null + i * 0.5;
  }
  return s + boom(1);
}
attempt("c83", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f83([new Item("solo")], "", wide(3), 0));
  return all;
});
attempt("c84", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "a" + (q + "b");
    for (let i = n - 1; i >= 0; i--) {
      const x = list[i % list.length];
      s += x.name.slice(1) + (i & 1 ? "odd" : "even") + undefined;
      global = s;
    }
    const o = { b: s + note(1) + "z" };
    return o.b;
  })([], "p", "q", 3),
);
function f85(list, p, q, n) {
  const head = p + q;
  let s = "x" + n + p + q + "y";
  list.forEach((x, i) => {
    s += q;
  });
  return s + "\u4f60" + n;
}
attempt("c85", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(f85([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", rope(6), 0));
  return all;
});
function f86(list, p, q, n) {
  const head = p + n;
  let s = p + wide(1);
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (i & 1) s += i;
    else s += "a";
  }
  return s + "\u4f60" + n;
}
attempt("c86", () => f86([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", rope(6), 3));
attempt("c87", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = "a" + (q + "b");
    let i = 0;
    while (i < n) {
      const x = list[i % list.length];
      s = s + x.name + x.name;
      i++;
    }
    const r = s + s;
    return r + "|" + s.length;
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 5),
);
function f88(list, p, q, n) {
  const head = p;
  let all = "<" + p + (q + ">");
  for (let k = 0; k < 3; k++) {
    let s = p + undefined;
    list.forEach((x, i) => {
      s += note(i) + "a";
      if (s.length > 40) return;
    });
    all += s.length + s;
  }
  return all;
}
attempt("c88", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f88([new Item("\u4f60x"), new Item("y")], "", "q", 3));
  return all;
});
attempt("c89", () =>
  ((list, p, q, n) => {
    const head = p + q;
    let s = p;
    try {
      for (let i = n - 1; i >= 0; i--) {
        const x = list[i % list.length];
        s += `<${`${i}:${x.name}`}>`;
      }
      return s + s.length;
    } catch (e) {
      return s + "caught" + e.message;
    }
  })([], "p", "q", 0),
);
attempt("c90", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = rope(5) + p;
    for (let i = n - 1; i >= 0; i--) {
      const x = list[i % list.length];
      s += true + "é" + note(i);
    }
    if (n > 4) s += "more";
    return "(" + s + ")";
  })([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", "q", 7),
);
function f91(list, p, q, n) {
  const head = p + n;
  let s = "";
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s += `<${rope(9)}>`;
    i++;
  }
  const o = { a: s, b: ((global = s), s + "g") };
  return o.a + o.b;
}
attempt("c91", () =>
  f91(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    "q",
    5,
  ),
);
attempt("c92", () =>
  ((list, p, q, n) => {
    const head = q;
    let s = String(n);
    let i = 0;
    while (i < n) {
      const x = list[i % list.length];
      s += x.name + x + rope(3);
      i++;
    }
    return `${s}!`;
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 7),
);
attempt("c93", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = rope(5) + p;
    try {
      let i = 0;
      for (const x of list) {
        s += "{" + wide(i) + "}";
        i++;
      }
      return s + list[0].label + ">";
    } catch (e) {
      return s + "caught" + e.message;
    }
  })(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "p",
    "q",
    7,
  ),
);
function f94(list, p, q, n) {
  const head = p + n;
  let s = p + wide(1);
  let i = 0;
  while (i < n) {
    const x = list[i % list.length];
    s = s + p + i;
    global = s;
    i++;
  }
  return s + list[0];
}
attempt("c94", () => f94([], "p", "q", 3));
attempt("c95", () =>
  ((list, p, q, n) => {
    const head = p + q;
    let s = p + n;
    try {
      for (let i = 0; i < list.length; i++) {
        const x = list[i];
        s += undefined;
        s += rope(3);
      }
      return s + global;
    } catch (e) {
      return s + "caught" + e.message;
    }
  })([], "p", "q", 1),
);
function f96(list, p, q, n) {
  const head = q;
  let s = p + n;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    s += x.kids.length;
    s += x.kids.length;
  }
  return [s + "", 1];
}
attempt("c96", () => f96([new Item("\u4f60x"), new Item("y")], "", rope(6), 7));
function f97(list, p, q, n) {
  const head = q;
  let s = "x" + n + p + q + "y";
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s = s + x.name + rope(3);
  }
  const t = s + ">" + s;
  let z = t;
  for (let k = 0; k < 2; k++) z += k + ";";
  return z;
}
attempt("c97", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f97([new Item("\u4f60x"), new Item("y")], "é", "q", 0));
  return all;
});
function f98(list, p, q, n) {
  const head = p + n;
  let s = "<" + p + (q + ">");
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    s += undefined;
  }
  return ["(" + s + ")", s];
}
attempt("c98", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++) all.push(f98([], "tag", wide(3), 5));
  return all;
});
function f99(list, p, q, n) {
  const head = p + q;
  let s = text(1) + p;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += "" + wide(i);
  }
  const o = { a: s, b: s + p };
  return o.a + o.b;
}
attempt("c99", () => {
  let all = [];
  for (let turn = 0; turn < 3; turn++)
    all.push(
      f99(
        [
          { name: "ab", kids: [], label: "L" },
          { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
        ],
        "tag",
        rope(6),
        7,
      ),
    );
  return all;
});
attempt("c100", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = `<${p} id="${n}">`;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s = s + i;
    }
    return s + list[0];
  })([], "p", "q", 0),
);
attempt("c101", () =>
  ((list, p, q, n) => {
    const head = q;
    let s = "<" + p + ">";
    let i = 0;
    while (i < n) {
      const x = list[i % list.length];
      s += null;
      i++;
    }
    return s + "é";
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 7),
);
attempt("c102", () =>
  ((list, p, q, n) => {
    const head = p + n;
    let s = "<" + p + ">";
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 1) continue;
      s += x.kids.length + i * 0.5 + "<li>";
    }
    return s + note(1) + "z";
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 0),
);
attempt("c103", () =>
  ((list, p, q, n) => {
    const head = q;
    let s = "\u4f60" + p;
    let i = 0;
    for (const x of list) {
      s += `<${String(x)}>`;
      i++;
    }
    const o = { b: s + (s + "x") };
    return o.b;
  })([new Item("solo")], "p", "q", 1),
);
attempt("c104", () =>
  ((list, p, q, n) => {
    const head = q;
    let s = "<" + p + ">";
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 4) break;
      s += `<${"\u4f60"}>`;
    }
    return ((global = s), s + "g");
  })([new Item("\u4f60x"), new Item("y")], "p", "q", 3),
);
function f105(list, p, q, n) {
  const head = p + q;
  let s = "<" + p + (q + ">");
  list.forEach((x, i) => {
    if (i & 1) s += String(x);
    else s += i;
  });
  {
    for (let i = 0; i < n; i++) {
      const x = list[i % list.length];
      if (i === 1) continue;
      s = s + "<li>";
    }
  }
  return (global = s + "g");
}
attempt("c105", () => f105([new Item("\u4f60x"), new Item("y")], "", "q", 0));
attempt("c106", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = text(1) + p;
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      s += "é";
      s += p;
    }
    return s + show2(list[0], p);
  })([], "p", "q", 0),
);
attempt("c107", () =>
  ((list, p, q, n) => {
    const head = "h";
    let s = p + undefined;
    try {
      for (let i = 0; i < n; i++) {
        const x = list[i % list.length];
        if (i === 4) break;
        s += x.name;
      }
      return "(" + s + ")";
    } catch (e) {
      return s + "caught" + e.message;
    }
  })([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "p", "q", 0),
);
function f108(list, p, q, n) {
  const head = q;
  let s = p + n;
  for (let i = n - 1; i >= 0; i--) {
    const x = list[i % list.length];
    s += null;
    s += i;
    calls += s.length;
  }
  return s + p;
}
attempt("c108", () =>
  f108(
    [
      { name: "ab", kids: [], label: "L" },
      { name: "cd", kids: [{ name: "k", kids: [], label: "M" }], label: "N" },
    ],
    "",
    "q",
    1,
  ),
);
function f109(list, p, q, n) {
  const head = p + n;
  let s = head + p;
  for (let i = 0; i < n; i++) {
    const x = list[i % list.length];
    if (i === 1) continue;
    if (i & 1) s += x.name;
    else s += i & 1 ? "odd" : "even";
  }
  return s + "</" + p + ">";
}
attempt("c109", () => f109([new Item("ab"), new Item("cd", [new Item("k")]), new Item("e")], "tag", wide(3), 1));
let digest = 0;
for (const line of log) for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
if (process.argv[2] === "all") for (const line of log) console.log(line);
console.log(log.length, digest, global.length, Object.keys(kept).length);
for (let i = 0; i < log.length; i += 17) console.log(log[i].slice(0, 160));
