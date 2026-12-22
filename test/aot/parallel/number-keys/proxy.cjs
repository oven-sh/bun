let hits = 0;
class K {
  constructor() {
    this[0] = "k0";
    this[2] = "k2";
    this.a = 1;
  }
}
function mappedArguments(a, b) {
  a = "changed";
  return arguments;
}
function cow() {
  return [10, 20, 30];
}
const ids = [];
for (let i = 0; i < 9; i++) ids.push({ id: i, name: "n" + i });
function show(v) {
  return typeof v === "object" && v ? JSON.stringify(v) : String(v);
}
function has_int(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(i in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_int(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[i]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_int(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = i;
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_int(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[i];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += i in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "int",
  has_int(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_int(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_int(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_int(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function has_double(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(i * 0.5 in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_double(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[i * 0.5]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_double(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = i * 0.5;
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_double(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[i * 0.5];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += i * 0.5 in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "double",
  has_double(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_double(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_double(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_double(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function has_wrapped(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(ids[i].id in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_wrapped(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[ids[i].id]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_wrapped(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = ids[i].id;
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_wrapped(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[ids[i].id];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += ids[i].id in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "wrapped",
  has_wrapped(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_wrapped(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_wrapped(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_wrapped(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function has_negative(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(i - 3 in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_negative(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[i - 3]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_negative(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = i - 3;
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_negative(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[i - 3];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += i - 3 in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "negative",
  has_negative(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_negative(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_negative(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_negative(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function has_big(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(i * 2147483647 in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_big(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[i * 2147483647]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_big(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = i * 2147483647;
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_big(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[i * 2147483647];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += i * 2147483647 in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "big",
  has_big(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_big(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_big(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_big(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function has_or_text(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(i & 1 ? i : String(i) in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_or_text(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[i & 1 ? i : String(i)]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_or_text(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = i & 1 ? i : String(i);
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_or_text(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[i & 1 ? i : String(i)];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += i & 1 ? i : String(i) in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "or-text",
  has_or_text(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_or_text(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_or_text(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_or_text(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function has_nan(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(i === 2 ? NaN : i in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_nan(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[i === 2 ? NaN : i]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_nan(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = i === 2 ? NaN : i;
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_nan(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[i === 2 ? NaN : i];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += i === 2 ? NaN : i in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "nan",
  has_nan(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_nan(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_nan(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_nan(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function has_zero(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(-i * 0 in o);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function get_zero(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      r.push(show(o[-i * 0]));
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function memo_zero(o) {
  const r = [];
  for (let i = 0; i < 8; i++) {
    try {
      const k = -i * 0;
      r.push(k in o ? show(o[k]) : (o[k] = "m" + i));
      if (i === 3) delete o[2];
      if (i === 5) o.length = 1;
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
function sum_zero(o) {
  let s = 0;
  for (let t = 0; t < 2; t++)
    for (let i = 0; i < 8; i++) {
      try {
        const v = o[-i * 0];
        if (typeof v === "number") s += v;
        else if (v === undefined) s += 100;
        s += -i * 0 in o ? 1000 : 0;
      } catch (e) {
        s += 7;
      }
    }
  return s;
}
console.log(
  "zero",
  has_zero(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  get_zero(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  memo_zero(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  sum_zero(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
);
function test(o) {
  const r = [];
  for (let i = 0; i < 4; i++) {
    try {
      r.push(i in o);
    } catch (e) {
      r.push(e.message);
    }
  }
  return r.join();
}
console.log(
  test(
    new Proxy([1, 2], {
      has(t, k) {
        hits++;
        return k === "1";
      },
      get(t, k) {
        hits += 10;
        return "p" + String(k);
      },
    }),
  ),
  hits,
);
for (const o of [5, "abc", null, undefined, true, Symbol.iterator]) console.log(test(o));
