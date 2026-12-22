// Scanners whose closures step a captured position: the position goes round the loops as an integer.
const TEXT = "abc def ghi bcd";
const T1 = "ab cde fgh  i" + process.argv.length;
const T2 = "x\u00e9\u20ac b" + process.argv.length;
const list = [4, 8, 15, 16, 23, 42, 1, 2, 3, 0];
const bytes = new Uint8Array([1, 2, 3, 250, 251, 7, 8, 9, 10, 11, 12, 13]);
const doubles = [1.5, 2.5, 3.25, -4, 5];
const words = ["a", "bc", "d", "", "e"];
function code(s: string | undefined): number {
  return s === undefined ? -7 : s.length ? s.charCodeAt(0) : -9;
}
function num(n: number | undefined): number {
  return n === undefined ? -11 : n;
}
function mix(h: number, v: number | undefined): number {
  const t = v === undefined ? 3 : v;
  return (
    ((Math.imul(h, 33) + (t === t ? (Math.round(t * 2) % 1000003) + (Object.is(t, -0) ? 1 : 0) : 17)) | 0) & 0xfffffff
  );
}
let seen: any = (k: number) => k;
function see(f: any): void {
  seen = f;
}
let lines0 = 0;
function show(v: any): string {
  return Object.is(v, -0) ? "-0" : String(v);
}
function run(name: string, f: () => number): void {
  seen = (k: number) => k;
  let a: string;
  try {
    a = show(f());
  } catch (e: any) {
    a = "!" + (e && e.constructor && e.constructor.name);
  }
  console.log(name, a);
  lines0++;
}
async function runLater(name: string, f: () => Promise<number>): Promise<void> {
  let a: string;
  try {
    a = show(await f());
  } catch (e: any) {
    a = "!" + (e && e.constructor && e.constructor.name);
  }
  console.log(name, a);
  lines0++;
}
class C_f0 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 3;
    function peek(): number {
      return code(text[pos]);
    }
    const next = (k: number): number => {
      const c = peek();
      pos++;
      if (c === 98) pos++;
      return c;
    };
    while (pos < bytes.length && turns++ < 30) {
      let n = 0;
      while (pos < bytes.length && n++ < 5 && num(peek()) > 98) h = mix(h, next(n));
      h = mix(h, pos);
      next(turns);
    }
    return mix(mix(h, pos), lines);
  }
}
run("f0", () => new C_f0().scan(T1, 2));
function f1(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 3;
  const peek = (): number => code(text.slice(pos, pos + 1));
  const next = (k: number): number => {
    const c = peek();
    pos += c & 3;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
  }
  return mix(mix(h, pos), lines);
}
run("f1", () => f1(T1, 2));
run("f1b", () => f1(T2, 1.5));
class C_f2 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = given;
    function peek(): number {
      return num(list[pos]);
    }
    const next = (k: number): number => {
      const c = num(list[pos]);
      pos += 1000003;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
      if (k === 9) see(next);
      if (k > 12) h = mix(h, seen(k));
    }
    return mix(mix(h, pos), lines);
  }
}
run("f2", () => new C_f2().scan(T1, 2));
function* f3(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = -9007199254740988;
  function peek(): number {
    return text.charCodeAt(pos);
  }
  const next = (k: number): number => {
    const c = peek();
    pos = pos + 0.5;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
    yield pos;
  }
  yield mix(mix(h, pos), lines);
}
run("f3", () => {
  let t = 0;
  for (const v of f3(T1, 2)) t = mix(t, v);
  return t;
});
function f4(text: string, given: number) {
  let lines = 0;
  let pos = 0;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => (pos < text.length ? TEXT.charCodeAt(pos) : -1);
    const next = (k: number): number => {
      const c = TEXT.charCodeAt(pos);
      if (c === 100) pos--;
      else pos++;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      if (k % 5 === 4) {
        const saved = pos;
        next(k);
        next(k);
        pos = saved;
      } else h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  };
}
run("f4", () => {
  const f = f4(T1, 2);
  return f() + f();
});
function* f5(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = given;
  function peek(): number {
    return text.charCodeAt(pos + 1);
  }
  const next = (k: number): number => {
    const c = text.charCodeAt(pos + 1);
    pos++;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    try {
      h = mix(h, next(k));
      if (k % 7 === 6) throw k;
    } catch (e) {
      h = mix(h, pos);
    }
  }
  yield mix(mix(h, pos), lines);
}
run("f5", () => {
  let t = 0;
  for (const v of f5(T1, 2)) t = mix(t, v);
  return t;
});
function f6(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 4294967290;
  function peek(): number {
    return text.charCodeAt(pos);
  }
  const next = (k: number): number => {
    const c = peek();
    pos += 1;
    return c;
  };
  out: for (let j = 0; j < 3; j++) {
    while (pos < bytes.length && turns++ < 40) {
      const c = next(turns);
      if (c === 99) continue out;
      if (c === 101 && j === 1) break out;
      h = mix(h, c);
    }
  }
  return mix(mix(h, pos), lines);
}
run("f6", () => f6(T1, 2));
run("f6b", () => f6(T2, 1.5));
async function f7(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = NaN;
  const peek = (): number => text.codePointAt(pos)!;
  const next = (k: number): number => {
    const c = text.codePointAt(pos)!;
    pos++;
    return c;
  };
  const tokens: number[] = [];
  while (pos !== text.length && pos < 60 && turns++ < 30) {
    const from = pos;
    while (pos !== text.length && pos < 60 && turns++ < 30 && peek() !== 32) next(turns);
    tokens.push(pos - from);
    next(turns);
  }
  for (const t of tokens) h = mix(h, t);
  return mix(mix(h, pos), lines);
}
runLater("f7", () => f7(T1, 2));
function f8(text: string, given: number) {
  let lines = 0;
  let pos = 2147483640;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => code(text.slice(pos, pos + 1));
    const next = (k: number): number => {
      const c = peek();
      pos = pos + 0.5;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      if (k % 5 === 4) {
        const saved = pos;
        next(k);
        next(k);
        pos = saved;
      } else h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  };
}
run("f8", () => {
  const f = f8(T1, 2);
  return f() + f();
});
class C_f9 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = -0;
    function peek(): number {
      return code(words[pos]);
    }
    const next = (k: number): number => {
      const c = code(words[pos]);
      pos += c & 3;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      if (k % 5 === 4) {
        const saved = pos;
        next(k);
        next(k);
        pos = saved;
      } else h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  }
}
run("f9", () => new C_f9().scan(T1, 2));
const f10 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0;
    const peek = (): number => TEXT.charCodeAt(pos);
    const next = (k: number): number => {
      const c = peek();
      ++pos;
      return c;
    };
    out: for (let j = 0; j < 3; j++) {
      while (pos < text.length && turns++ < 40) {
        const c = next(turns);
        if (c === 99) continue out;
        if (c === 101 && j === 1) break out;
        h = mix(h, c);
      }
    }
    return mix(mix(h, pos), lines);
  },
};
run("f10", () => f10.scan(T1, 2) + f10.scan("", 3));
const f11 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 9007199254740988;
    const peek = (): number => (pos < text.length ? text.charCodeAt(pos) : -1);
    const next = (k: number): number => {
      const c = peek();
      pos--;
      return c;
    };
    while (turns++ < 30) {
      const c = peek();
      if (!(pos < text.length)) break;
      if (c === 32) {
        next(turns);
        continue;
      }
      h = mix(h, c);
      next(turns);
    }
    return mix(mix(h, pos), lines);
  },
};
run("f11", () => f11.scan(T1, 2) + f11.scan("", 3));
async function f12(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 0.5;
  function peek(): number {
    return TEXT.charCodeAt(pos);
  }
  const next = (k: number): number => {
    const c = TEXT.charCodeAt(pos);
    pos++;
    return c;
  };
  while (pos !== text.length && pos < 60 && turns++ < 30) {
    let n = 0;
    while (pos !== text.length && pos < 60 && n++ < 5 && num(peek()) > 98) h = mix(h, next(n));
    h = mix(h, pos);
    next(turns);
  }
  return mix(mix(h, pos), lines);
}
runLater("f12", () => f12(T1, 2));
function f13(text: string, given: number) {
  let lines = 0;
  let pos = 4294967290;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => (pos < text.length ? code(TEXT[pos]) : -1);
    const next = (k: number): number => {
      const c = peek();
      pos = pos + 0.5;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  };
}
run("f13", () => {
  const f = f13(T1, 2);
  return f() + f();
});
async function f14(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 1;
  const peek = (): number => (pos < TEXT.length ? text.charCodeAt(pos) : -1);
  const next = (k: number): number => {
    const c = text.charCodeAt(pos);
    pos = Math.max(pos + 1, 0);
    return c;
  };
  const tokens: number[] = [];
  while (pos < TEXT.length && turns++ < 30) {
    const from = pos;
    while (pos < TEXT.length && turns++ < 30 && peek() !== 32) next(turns);
    tokens.push(pos - from);
    next(turns);
  }
  for (const t of tokens) h = mix(h, t);
  return mix(mix(h, pos), lines);
}
runLater("f14", () => f14(T1, 2));
function f15(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = -9007199254740988;
  const peek = (): number => TEXT.charCodeAt(pos);
  const next = (k: number): number => {
    const c = TEXT.charCodeAt(pos);
    pos = pos + 0.5;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    try {
      h = mix(h, next(k));
      if (k % 7 === 6) throw k;
    } catch (e) {
      h = mix(h, pos);
    }
  }
  return mix(mix(h, pos), lines);
}
run("f15", () => f15(T1, 2));
run("f15b", () => f15(T2, 1.5));
function f16(text: string, given: number) {
  let lines = 0;
  let pos = 2147483640;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => (true ? TEXT.charCodeAt(pos) : -1);
    const next = (k: number): number => {
      const c = TEXT.charCodeAt(pos);
      const was = pos;
      pos = was + 1;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
      if (k === 9) see(next);
      if (k > 12) h = mix(h, seen(k));
    }
    return mix(mix(h, pos), lines);
  };
}
run("f16", () => {
  const f = f16(T1, 2);
  return f() + f();
});
function f17(text: string, given: number) {
  let lines = 0;
  let pos = -9007199254740988;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => code(words[pos]);
    const next = (k: number): number => {
      const c = peek();
      pos = Math.max(pos + 1, 0);
      return c;
    };
    for (let k = 0; k < 24; k++) {
      try {
        h = mix(h, next(k));
        if (k % 7 === 6) throw k;
      } catch (e) {
        h = mix(h, pos);
      }
    }
    return mix(mix(h, pos), lines);
  };
}
run("f17", () => {
  const f = f17(T1, 2);
  return f() + f();
});
function f18(text: string, given: number) {
  let lines = 0;
  let pos = given;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => (pos !== text.length && pos < 60 ? num(doubles[pos]) : -1);
    const next = (k: number): number => {
      const c = num(doubles[pos]);
      pos = (pos + 1) | 0;
      return c;
    };
    for (const v of list) {
      h = mix(h, next(v));
      if (v === 23) see(() => pos);
    }
    return mix(mix(h, pos), lines);
  };
}
run("f18", () => {
  const f = f18(T1, 2);
  return f() + f();
});
class C_f19 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0;
    function peek(): number {
      return text.charCodeAt(pos + 1);
    }
    const next = (k: number): number => {
      const c = peek();
      if (c === 100) pos--;
      else pos++;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  }
}
run("f19", () => new C_f19().scan(T1, 2));
function* f20(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 2147483640;
  const peek = (): number => (turns < 20 ? TEXT.charCodeAt(pos) : -1);
  const next = (k: number): number => {
    const c = peek();
    pos--;
    return c;
  };
  for (const v of list) {
    h = mix(h, next(v));
    if (v === 23) see(() => pos);
  }
  yield mix(mix(h, pos), lines);
}
run("f20", () => {
  let t = 0;
  for (const v of f20(T1, 2)) t = mix(t, v);
  return t;
});
const f21 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = given;
    function peek(): number {
      return TEXT.charCodeAt(pos);
    }
    const next = (k: number): number => {
      const c = peek();
      pos--;
      return c;
    };
    out: for (let j = 0; j < 3; j++) {
      while (pos <= list.length && turns++ < 40) {
        const c = next(turns);
        if (c === 99) continue out;
        if (c === 101 && j === 1) break out;
        h = mix(h, c);
      }
    }
    return mix(mix(h, pos), lines);
  },
};
run("f21", () => f21.scan(T1, 2) + f21.scan("", 3));
class C_f22 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0;
    const peek = (): number => code(text.slice(pos, pos + 1));
    const next = (k: number): number => {
      const c = peek();
      pos--;
      return c;
    };
    while (peek() === peek() && turns++ < 30) {
      let n = 0;
      while (peek() === peek() && n++ < 5 && num(peek()) > 98) h = mix(h, next(n));
      h = mix(h, pos);
      next(turns);
    }
    return mix(mix(h, pos), lines);
  }
}
run("f22", () => new C_f22().scan(T1, 2));
class C_f23 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = -9007199254740988;
    const peek = (): number => (pos < text.length ? text.charCodeAt(pos - 1) : -1);
    const next = (k: number): number => {
      const c = peek();
      pos = Math.max(pos + 1, 0);
      return c;
    };
    for (const v of list) {
      h = mix(h, next(v));
      if (v === 23) see(() => pos);
    }
    return mix(mix(h, pos), lines);
  }
}
run("f23", () => new C_f23().scan(T1, 2));
const f24 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0;
    const peek = (): number => (!(pos >= text.length) ? num(doubles[pos]) : -1);
    const next = (k: number): number => {
      const c = num(doubles[pos]);
      pos++;
      return c;
    };
    while (turns++ < 30) {
      const c = peek();
      if (!!(pos >= text.length)) break;
      if (c === 32) {
        next(turns);
        continue;
      }
      h = mix(h, c);
      next(turns);
    }
    return mix(mix(h, pos), lines);
  },
};
run("f24", () => f24.scan(T1, 2) + f24.scan("", 3));
function f25(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = -9007199254740988;
  function peek(): number {
    return code(text.slice(pos, pos + 1));
  }
  const next = (k: number): number => {
    const c = peek();
    pos++;
    pos++;
    pos--;
    return c;
  };
  while (pos < text.length && turns++ < 30) {
    h = mix(h, next(turns));
  }
  return mix(mix(h, pos), lines);
}
run("f25", () => f25(T1, 2));
run("f25b", () => f25(T2, 1.5));
const f26 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = TEXT.length - 1;
    const peek = (): number => (turns < 20 ? code(TEXT[pos]) : -1);
    const next = (k: number): number => {
      const c = code(TEXT[pos]);
      const was = pos;
      pos = was + 1;
      return c;
    };
    while (turns < 20 && turns++ < 30) {
      h = mix(h, next(turns));
    }
    return mix(mix(h, pos), lines);
  },
};
run("f26", () => f26.scan(T1, 2) + f26.scan("", 3));
function f27(text: string, given: number) {
  let lines = 0;
  let pos = 3;
  return (): number => {
    let h = 7;
    let turns = 0;
    function peek(): number {
      return text.charCodeAt(pos + 1);
    }
    const next = (k: number): number => {
      const c = peek();
      pos++;
      pos++;
      pos--;
      return c;
    };
    while (turns < 20 && turns++ < 30) {
      let n = 0;
      while (turns < 20 && n++ < 5 && num(peek()) > 98) h = mix(h, next(n));
      h = mix(h, pos);
      next(turns);
    }
    return mix(mix(h, pos), lines);
  };
}
run("f27", () => {
  const f = f27(T1, 2);
  return f() + f();
});
function* f28(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = given;
  const peek = (): number => (pos < text.length ? code(text[pos]) : -1);
  const next = (k: number): number => {
    const c = peek();
    pos += 1;
    return c;
  };
  while (turns++ < 30) {
    const c = peek();
    if (!(pos < text.length)) break;
    if (c === 32) {
      next(turns);
      continue;
    }
    h = mix(h, c);
    next(turns);
  }
  yield mix(mix(h, pos), lines);
}
run("f28", () => {
  let t = 0;
  for (const v of f28(T1, 2)) t = mix(t, v);
  return t;
});
function f29(text: string, given: number) {
  let lines = 0;
  let pos = 9007199254740988;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => (pos < bytes.length ? text.charCodeAt(pos) : -1);
    const next = (k: number): number => {
      const c = text.charCodeAt(pos);
      pos++;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      try {
        h = mix(h, next(k));
        if (k % 7 === 6) throw k;
      } catch (e) {
        h = mix(h, pos);
      }
    }
    return mix(mix(h, pos), lines);
  };
}
run("f29", () => {
  const f = f29(T1, 2);
  return f() + f();
});
function f30(text: string, given: number) {
  let lines = 0;
  let pos = 0;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => code(text[pos]);
    const next = (k: number): number => {
      const c = code(text[pos]);
      pos--;
      return c;
    };
    const tokens: number[] = [];
    while (!(pos >= text.length) && turns++ < 30) {
      const from = pos;
      while (!(pos >= text.length) && turns++ < 30 && peek() !== 32) next(turns);
      tokens.push(pos - from);
      next(turns);
    }
    for (const t of tokens) h = mix(h, t);
    return mix(mix(h, pos), lines);
  };
}
run("f30", () => {
  const f = f30(T1, 2);
  return f() + f();
});
const f31 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 9007199254740988;
    function peek(): number {
      return text.charCodeAt(pos);
    }
    const next = (k: number): number => {
      const c = peek();
      pos++;
      return c;
    };
    list.forEach((v, k) => {
      h = mix(h, next(k));
      h = mix(h, v);
    });
    return mix(mix(h, pos), lines);
  },
};
run("f31", () => f31.scan(T1, 2) + f31.scan("", 3));
function f32(text: string, given: number) {
  let lines = 0;
  let pos = 0.5;
  return (): number => {
    let h = 7;
    let turns = 0;
    function peek(): number {
      return text.charCodeAt(pos + 1);
    }
    const next = (k: number): number => {
      const c = peek();
      pos = pos + 0.5;
      return c;
    };
    while (turns++ < 30) {
      const c = peek();
      if (!(pos < TEXT.length)) break;
      if (c === 32) {
        next(turns);
        continue;
      }
      h = mix(h, c);
      next(turns);
    }
    return mix(mix(h, pos), lines);
  };
}
run("f32", () => {
  const f = f32(T1, 2);
  return f() + f();
});
class C_f33 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = given;
    const peek = (): number => (pos <= list.length ? code(TEXT[pos]) : -1);
    const next = (k: number): number => {
      const c = peek();
      ++pos;
      return c;
    };
    for (const v of list) {
      h = mix(h, next(v));
      if (v === 23) see(() => pos);
    }
    return mix(mix(h, pos), lines);
  }
}
run("f33", () => new C_f33().scan(T1, 2));
function* f34(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = -2;
  const peek = (): number => (pos < text.length ? num(doubles[pos]) : -1);
  const next = (k: number): number => {
    const c = peek();
    pos++;
    if (c === 98) pos++;
    return c;
  };
  while (turns++ < 30) {
    const c = peek();
    if (!(pos < text.length)) break;
    if (c === 32) {
      next(turns);
      continue;
    }
    h = mix(h, c);
    next(turns);
  }
  yield mix(mix(h, pos), lines);
}
run("f34", () => {
  let t = 0;
  for (const v of f34(T1, 2)) t = mix(t, v);
  return t;
});
const f35 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = given;
    const peek = (): number => TEXT.charCodeAt(pos);
    const next = (k: number): number => {
      const c = peek();
      pos += 1000003;
      return c;
    };
    while (pos < text.length && turns++ < 30) {
      h = mix(h, next(turns));
    }
    return mix(mix(h, pos), lines);
  },
};
run("f35", () => f35.scan(T1, 2) + f35.scan("", 3));
async function f36(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 0;
  function peek(): number {
    return text.charCodeAt(pos - 1);
  }
  const next = (k: number): number => {
    const c = peek();
    pos--;
    return c;
  };
  do {
    h = mix(h, next(turns));
  } while (pos <= list.length && turns++ < 30);
  return mix(mix(h, pos), lines);
}
runLater("f36", () => f36(T1, 2));
class C_f37 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = -2;
    function peek(): number {
      return text.charCodeAt(pos - 1);
    }
    const next = (k: number): number => {
      const c = text.charCodeAt(pos - 1);
      pos++;
      return c;
    };
    while (turns++ < 30) {
      const c = peek();
      if (!(pos < text.length)) break;
      if (c === 32) {
        next(turns);
        continue;
      }
      h = mix(h, c);
      next(turns);
    }
    return mix(mix(h, pos), lines);
  }
}
run("f37", () => new C_f37().scan(T1, 2));
class C_f38 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0;
    function peek(): number {
      return code(TEXT[pos]);
    }
    const next = (k: number): number => {
      const c = peek();
      pos++;
      return c;
    };
    for (const v of list) {
      h = mix(h, next(v));
      if (v === 23) see(() => pos);
    }
    return mix(mix(h, pos), lines);
  }
}
run("f38", () => new C_f38().scan(T1, 2));
function f39(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 1;
  const peek = (): number => code(text.slice(pos, pos + 1));
  const next = (k: number): number => {
    const c = code(text.slice(pos, pos + 1));
    pos++;
    pos++;
    pos--;
    return c;
  };
  for (const v of list) {
    h = mix(h, next(v));
    if (v === 23) see(() => pos);
  }
  return mix(mix(h, pos), lines);
}
run("f39", () => f39(T1, 2));
run("f39b", () => f39(T2, 1.5));
async function f40(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 0.5;
  function peek(): number {
    return num(doubles[pos]);
  }
  const next = (k: number): number => {
    const c = peek();
    pos--;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
    if (k === 9) see(next);
    if (k > 12) h = mix(h, seen(k));
  }
  return mix(mix(h, pos), lines);
}
runLater("f40", () => f40(T1, 2));
function f41(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 3;
  const peek = (): number => text.codePointAt(pos)!;
  const next = (k: number): number => {
    const c = peek();
    pos++;
    lines += c === 32 ? 1 : 0;
    return c;
  };
  while (pos < bytes.length && turns++ < 30) {
    let n = 0;
    while (pos < bytes.length && n++ < 5 && num(peek()) > 98) h = mix(h, next(n));
    h = mix(h, pos);
    next(turns);
  }
  return mix(mix(h, pos), lines);
}
run("f41", () => f41(T1, 2));
run("f41b", () => f41(T2, 1.5));
function* f42(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = -0;
  const peek = (): number => code(text[pos]);
  const next = (k: number): number => {
    const c = code(text[pos]);
    if (c === 100) pos--;
    else pos++;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    if (k % 5 === 4) {
      const saved = pos;
      next(k);
      next(k);
      pos = saved;
    } else h = mix(h, next(k));
  }
  yield mix(mix(h, pos), lines);
}
run("f42", () => {
  let t = 0;
  for (const v of f42(T1, 2)) t = mix(t, v);
  return t;
});
function* f43(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 0;
  function peek(): number {
    return num(list.at(pos));
  }
  const next = (k: number): number => {
    const c = peek();
    pos += 1000003;
    return c;
  };
  while (turns++ < 30) {
    const c = peek();
    if (!(pos <= list.length)) break;
    if (c === 32) {
      next(turns);
      continue;
    }
    h = mix(h, c);
    next(turns);
  }
  yield mix(mix(h, pos), lines);
}
run("f43", () => {
  let t = 0;
  for (const v of f43(T1, 2)) t = mix(t, v);
  return t;
});
function* f44(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 9007199254740988;
  const peek = (): number => TEXT.charCodeAt(pos);
  const next = (k: number): number => {
    const c = peek();
    pos = k;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    if (k % 5 === 4) {
      const saved = pos;
      next(k);
      next(k);
      pos = saved;
    } else h = mix(h, next(k));
  }
  yield mix(mix(h, pos), lines);
}
run("f44", () => {
  let t = 0;
  for (const v of f44(T1, 2)) t = mix(t, v);
  return t;
});
async function f45(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 4294967290;
  function peek(): number {
    return TEXT.charCodeAt(pos);
  }
  const next = (k: number): number => {
    const c = peek();
    pos += 65;
    return c;
  };
  for (const v of list) {
    h = mix(h, next(v));
    if (v === 23) see(() => pos);
  }
  return mix(mix(h, pos), lines);
}
runLater("f45", () => f45(T1, 2));
function* f46(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = given;
  function peek(): number {
    return num(list.at(pos));
  }
  const next = (k: number): number => {
    const c = peek();
    pos++;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
    yield pos;
  }
  yield mix(mix(h, pos), lines);
}
run("f46", () => {
  let t = 0;
  for (const v of f46(T1, 2)) t = mix(t, v);
  return t;
});
class C_f47 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 9007199254740988;
    const peek = (): number => num(bytes[pos]);
    const next = (k: number): number => {
      const c = num(bytes[pos]);
      pos--;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  }
}
run("f47", () => new C_f47().scan(T1, 2));
const f48 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0;
    const peek = (): number => (!(pos >= text.length) ? num(doubles[pos]) : -1);
    const next = (k: number): number => {
      const c = num(doubles[pos]);
      pos++;
      pos++;
      pos--;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  },
};
run("f48", () => f48.scan(T1, 2) + f48.scan("", 3));
async function f49(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 4294967290;
  function peek(): number {
    return num(doubles[pos]);
  }
  const next = (k: number): number => {
    const c = num(doubles[pos]);
    pos++;
    pos++;
    pos--;
    return c;
  };
  while (turns++ < 30) {
    const c = peek();
    if (!(pos < TEXT.length)) break;
    if (c === 32) {
      next(turns);
      continue;
    }
    h = mix(h, c);
    next(turns);
  }
  return mix(mix(h, pos), lines);
}
runLater("f49", () => f49(T1, 2));
const f50 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = -0;
    const peek = (): number => code(text[pos]);
    const next = (k: number): number => {
      const c = code(text[pos]);
      pos += 1;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  },
};
run("f50", () => f50.scan(T1, 2) + f50.scan("", 3));
function* f51(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 1;
  function peek(): number {
    return num(list[pos]);
  }
  const next = (k: number): number => {
    const c = peek();
    pos -= 1;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    try {
      h = mix(h, next(k));
      if (k % 7 === 6) throw k;
    } catch (e) {
      h = mix(h, pos);
    }
  }
  yield mix(mix(h, pos), lines);
}
run("f51", () => {
  let t = 0;
  for (const v of f51(T1, 2)) t = mix(t, v);
  return t;
});
class C_f52 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = NaN;
    function peek(): number {
      return TEXT.charCodeAt(pos);
    }
    const next = (k: number): number => {
      const c = peek();
      pos += 1000003;
      return c;
    };
    do {
      h = mix(h, next(turns));
    } while (pos < text.length && turns++ < 30);
    return mix(mix(h, pos), lines);
  }
}
run("f52", () => new C_f52().scan(T1, 2));
function* f53(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = NaN;
  const peek = (): number => (pos < bytes.length ? text.charCodeAt(pos - 1) : -1);
  const next = (k: number): number => {
    const c = peek();
    pos = Math.max(pos + 1, 0);
    return c;
  };
  list.forEach((v, k) => {
    h = mix(h, next(k));
    h = mix(h, v);
  });
  yield mix(mix(h, pos), lines);
}
run("f53", () => {
  let t = 0;
  for (const v of f53(T1, 2)) t = mix(t, v);
  return t;
});
function f54(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 1;
  const peek = (): number => (!(pos >= text.length) ? num(doubles[pos]) : -1);
  const next = (k: number): number => {
    const c = num(doubles[pos]);
    pos += 65;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
    if (k === 9) see(next);
    if (k > 12) h = mix(h, seen(k));
  }
  return mix(mix(h, pos), lines);
}
run("f54", () => f54(T1, 2));
run("f54b", () => f54(T2, 1.5));
function* f55(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = TEXT.length - 1;
  const peek = (): number => num(list.at(pos));
  const next = (k: number): number => {
    const c = num(list.at(pos));
    pos = (pos + 1) | 0;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    try {
      h = mix(h, next(k));
      if (k % 7 === 6) throw k;
    } catch (e) {
      h = mix(h, pos);
    }
  }
  yield mix(mix(h, pos), lines);
}
run("f55", () => {
  let t = 0;
  for (const v of f55(T1, 2)) t = mix(t, v);
  return t;
});
function* f56(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 4294967290;
  function peek(): number {
    return TEXT.charCodeAt(pos);
  }
  const next = (k: number): number => {
    const c = TEXT.charCodeAt(pos);
    pos++;
    pos++;
    pos--;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
    if (k === 9) see(next);
    if (k > 12) h = mix(h, seen(k));
  }
  yield mix(mix(h, pos), lines);
}
run("f56", () => {
  let t = 0;
  for (const v of f56(T1, 2)) t = mix(t, v);
  return t;
});
const f57 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = -2;
    const peek = (): number => (pos <= list.length ? num(list.at(pos)) : -1);
    const next = (k: number): number => {
      const c = peek();
      pos = pos + 1;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  },
};
run("f57", () => f57.scan(T1, 2) + f57.scan("", 3));
function f58(text: string, given: number) {
  let lines = 0;
  let pos = 4294967290;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => (pos < text.length ? TEXT.charCodeAt(pos) : -1);
    const next = (k: number): number => {
      const c = TEXT.charCodeAt(pos);
      pos++;
      if (c === 98) pos++;
      return c;
    };
    list.forEach((v, k) => {
      h = mix(h, next(k));
      h = mix(h, v);
    });
    return mix(mix(h, pos), lines);
  };
}
run("f58", () => {
  const f = f58(T1, 2);
  return f() + f();
});
const f59 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 1;
    const peek = (): number => (pos < text.length ? text.charCodeAt(pos - 1) : -1);
    const next = (k: number): number => {
      const c = text.charCodeAt(pos - 1);
      pos = c === 32 ? pos + 2 : pos + 1;
      return c;
    };
    const tokens: number[] = [];
    while (pos < text.length && turns++ < 30) {
      const from = pos;
      while (pos < text.length && turns++ < 30 && peek() !== 32) next(turns);
      tokens.push(pos - from);
      next(turns);
    }
    for (const t of tokens) h = mix(h, t);
    return mix(mix(h, pos), lines);
  },
};
run("f59", () => f59.scan(T1, 2) + f59.scan("", 3));
const f60 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0;
    const peek = (): number => (pos <= list.length ? num(list.at(pos)) : -1);
    const next = (k: number): number => {
      const c = peek();
      pos = k;
      return c;
    };
    do {
      h = mix(h, next(turns));
    } while (pos <= list.length && turns++ < 30);
    return mix(mix(h, pos), lines);
  },
};
run("f60", () => f60.scan(T1, 2) + f60.scan("", 3));
async function f61(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = -0;
  const peek = (): number => (pos < TEXT.length ? num(bytes[pos]) : -1);
  const next = (k: number): number => {
    const c = peek();
    pos--;
    return c;
  };
  while (turns++ < 30) {
    const c = peek();
    if (!(pos < TEXT.length)) break;
    if (c === 32) {
      next(turns);
      continue;
    }
    h = mix(h, c);
    next(turns);
  }
  return mix(mix(h, pos), lines);
}
runLater("f61", () => f61(T1, 2));
const f62 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 9007199254740988;
    const peek = (): number => TEXT.charCodeAt(pos);
    const next = (k: number): number => {
      const c = TEXT.charCodeAt(pos);
      pos += 3;
      pos--;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
    }
    return mix(mix(h, pos), lines);
  },
};
run("f62", () => f62.scan(T1, 2) + f62.scan("", 3));
function* f63(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 0.5;
  const peek = (): number => code(TEXT[pos]);
  const next = (k: number): number => {
    const c = peek();
    pos += 2;
    return c;
  };
  while (turns++ < 30) {
    const c = peek();
    if (!(turns < 20)) break;
    if (c === 32) {
      next(turns);
      continue;
    }
    h = mix(h, c);
    next(turns);
  }
  yield mix(mix(h, pos), lines);
}
run("f63", () => {
  let t = 0;
  for (const v of f63(T1, 2)) t = mix(t, v);
  return t;
});
const f64 = {
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 9007199254740988;
    const peek = (): number => (true ? text.charCodeAt(pos - 1) : -1);
    const next = (k: number): number => {
      const c = peek();
      ++pos;
      return c;
    };
    for (const v of list) {
      h = mix(h, next(v));
      if (v === 23) see(() => pos);
    }
    return mix(mix(h, pos), lines);
  },
};
run("f64", () => f64.scan(T1, 2) + f64.scan("", 3));
function f65(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 9007199254740988;
  function peek(): number {
    return TEXT.charCodeAt(pos);
  }
  const next = (k: number): number => {
    const c = peek();
    pos += 1;
    return c;
  };
  while (turns++ < 30) {
    const c = peek();
    if (!(pos < bytes.length)) break;
    if (c === 32) {
      next(turns);
      continue;
    }
    h = mix(h, c);
    next(turns);
  }
  return mix(mix(h, pos), lines);
}
run("f65", () => f65(T1, 2));
run("f65b", () => f65(T2, 1.5));
async function f66(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = given;
  function peek(): number {
    return text.charCodeAt(pos);
  }
  const next = (k: number): number => {
    const c = text.charCodeAt(pos);
    if (pos > 8) pos = 0;
    else pos++;
    return c;
  };
  out: for (let j = 0; j < 3; j++) {
    while (pos <= list.length && turns++ < 40) {
      const c = next(turns);
      if (c === 99) continue out;
      if (c === 101 && j === 1) break out;
      h = mix(h, c);
    }
  }
  return mix(mix(h, pos), lines);
}
runLater("f66", () => f66(T1, 2));
function* f67(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 4294967290;
  const peek = (): number => code(text[pos]);
  const next = (k: number): number => {
    const c = code(text[pos]);
    pos = k;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
  }
  yield mix(mix(h, pos), lines);
}
run("f67", () => {
  let t = 0;
  for (const v of f67(T1, 2)) t = mix(t, v);
  return t;
});
function f68(text: string, given: number): number {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 0;
  const peek = (): number => num(bytes[pos]);
  const next = (k: number): number => {
    const c = num(bytes[pos]);
    if (c === 100) pos--;
    else pos++;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
  }
  return mix(mix(h, pos), lines);
}
run("f68", () => f68(T1, 2));
run("f68b", () => f68(T2, 1.5));
function* f69(text: string, given: number): Generator<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = 9007199254740988;
  const peek = (): number => (pos <= list.length ? code(TEXT[pos]) : -1);
  const next = (k: number): number => {
    const c = peek();
    pos += 2;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
    yield pos;
  }
  yield mix(mix(h, pos), lines);
}
run("f69", () => {
  let t = 0;
  for (const v of f69(T1, 2)) t = mix(t, v);
  return t;
});
function f70(text: string, given: number) {
  let lines = 0;
  let pos = -9007199254740988;
  return (): number => {
    let h = 7;
    let turns = 0;
    const peek = (): number => text.charCodeAt(pos);
    const next = (k: number): number => {
      const c = text.charCodeAt(pos);
      pos++;
      lines += c === 32 ? 1 : 0;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
      if (k === 9) see(next);
      if (k > 12) h = mix(h, seen(k));
    }
    return mix(mix(h, pos), lines);
  };
}
run("f70", () => {
  const f = f70(T1, 2);
  return f() + f();
});
async function f71(text: string, given: number): Promise<number> {
  let h = 7;
  let turns = 0;
  let lines = 0;
  let pos = TEXT.length - 1;
  const peek = (): number => (pos < text.length ? text.codePointAt(pos)! : -1);
  const next = (k: number): number => {
    const c = text.codePointAt(pos)!;
    pos -= 70;
    return c;
  };
  for (let k = 0; k < 24; k++) {
    h = mix(h, next(k));
    await null;
  }
  return mix(mix(h, pos), lines);
}
runLater("f71", () => f71(T1, 2));
function f72(text: string, given: number) {
  let lines = 0;
  let pos = -2;
  return (): number => {
    let h = 7;
    let turns = 0;
    function peek(): number {
      return TEXT.charCodeAt(pos);
    }
    const next = (k: number): number => {
      const c = TEXT.charCodeAt(pos);
      pos = c === 32 ? pos + 2 : pos + 1;
      return c;
    };
    for (const v of list) {
      h = mix(h, next(v));
      if (v === 23) see(() => pos);
    }
    return mix(mix(h, pos), lines);
  };
}
run("f72", () => {
  const f = f72(T1, 2);
  return f() + f();
});
class C_f73 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 0.5;
    function peek(): number {
      return code(words[pos]);
    }
    const next = (k: number): number => {
      const c = peek();
      pos += 2;
      return c;
    };
    const tokens: number[] = [];
    while (pos < TEXT.length && turns++ < 30) {
      const from = pos;
      while (pos < TEXT.length && turns++ < 30 && peek() !== 32) next(turns);
      tokens.push(pos - from);
      next(turns);
    }
    for (const t of tokens) h = mix(h, t);
    return mix(mix(h, pos), lines);
  }
}
run("f73", () => new C_f73().scan(T1, 2));
class C_f74 {
  text = T1;
  scan(text: string, given: number): number {
    let h = 7;
    let turns = 0;
    let lines = 0;
    let pos = 3;
    const peek = (): number => code(TEXT[pos]);
    const next = (k: number): number => {
      const c = peek();
      if (c & 1) pos++;
      else pos += 2;
      return c;
    };
    for (let k = 0; k < 24; k++) {
      h = mix(h, next(k));
      if (k === 9) see(next);
      if (k > 12) h = mix(h, seen(k));
    }
    return mix(mix(h, pos), lines);
  }
}
run("f74", () => new C_f74().scan(T1, 2));
console.log(lines0);
export {};
