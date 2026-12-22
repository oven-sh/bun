const out = [];
const say = (...a) =>
  out.push(
    a
      .map(x =>
        typeof x === "string"
          ? x
          : x === undefined
            ? "undefined"
            : Buffer.isBuffer(x)
              ? "B" + x.toString("hex")
              : JSON.stringify(x),
      )
      .join(" "),
  );
const norm = o => {
  const r = {};
  for (const k in o) r[k] = o[k];
  if (typeof r.quote === "string") r.quote = Buffer.from(r.quote);
  if (!Array.isArray(r.delimiter)) r.delimiter = [r.delimiter];
  r.delimiter = r.delimiter.map(d => (typeof d === "string" ? Buffer.from(d) : d));
  r.state = { buf: undefined, n: 0 };
  return r;
};
const scan = (o, b) => {
  let n = 0;
  const { quote, delimiter } = o;
  for (let p = 0; p < b.length; p++) {
    const c = b[p];
    if (quote !== null && quote !== undefined && quote[0] === c) n += 1;
    for (let i = 0; i < delimiter.length; i++) {
      const d = delimiter[i];
      let k = 0;
      for (; k < d.length; k++) if (d[k] !== b[p + k]) break;
      if (k === d.length) n += 1000;
    }
  }
  return n;
};
const text = Buffer.from('a,"b";;c,"d"\n'.repeat(20));
const t = (name, f) => {
  try {
    say(name, f());
  } catch (e) {
    say(name, "threw", e.constructor.name, e.message);
  }
};
for (let i = 0; i < 200; i++) scan(norm({ quote: '"', delimiter: [",", ";;"] }), text);
t("usual", () => scan(norm({ quote: '"', delimiter: [",", ";;"] }), text));
t("text quote put back", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = '"';
  return scan(o, text);
});
t("array quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = [34];
  return scan(o, text);
});
t("null quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = null;
  return scan(o, text);
});
t("deleted quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  delete o.quote;
  return scan(o, text);
});
t("getter quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  let k = 0;
  Object.defineProperty(o, "quote", {
    get() {
      k++;
      return [34];
    },
  });
  return scan(o, text) + k;
});
t("u16 quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = new Uint16Array([34]);
  return scan(o, text);
});
t("bigint quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = new BigInt64Array([34n]);
  return scan(o, text);
});
t("dataview quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = new DataView(new ArrayBuffer(2));
  return scan(o, text);
});
t("proxy quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = new Proxy([34], {});
  return scan(o, text);
});
t("inherited quote", () => {
  const o = Object.create({ quote: [34], delimiter: [[44]] });
  return scan(o, text);
});
t("emptied quote", () => {
  const o = norm({ quote: '"', delimiter: "," });
  o.quote = Buffer.alloc(0);
  return scan(o, text);
});
t("delimiter of texts", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = [",", ";;"];
  return scan(o, text);
});
t("delimiter of lists", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = [[44], [59, 59]];
  return scan(o, text);
});
t("delimiter mixed", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = [Buffer.from(","), [59, 59], ";"];
  return scan(o, text);
});
t("delimiter holey", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = [Buffer.from(","), , Buffer.from(";;")];
  return scan(o, text);
});
t("delimiter one buffer", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = Buffer.from(",");
  return scan(o, text);
});
t("delimiter text", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = ",;";
  return scan(o, text);
});
t("delimiter number", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = [44];
  return scan(o, text);
});
t("delimiter null", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter = null;
  return scan(o, text);
});
t("delimiter given buffers", () =>
  scan(norm({ quote: '"', delimiter: [Buffer.from(","), new Uint8Array([59]), { length: 1, 0: 59 }] }), text),
);
t("delimiter pushed", () => {
  const o = norm({ quote: '"', delimiter: [","] });
  o.delimiter.push(";;", [34]);
  return scan(o, text);
});
t("frozen", () => scan(Object.freeze(norm({ quote: '"', delimiter: [","] })), text));
t("buffer as text", () => scan(norm({ quote: '"', delimiter: [","] }), text.toString()));
t("species", () => {
  class L extends Array {}
  const l = L.from([",", ";"]);
  return scan(norm({ quote: '"', delimiter: l }), text);
});
t("usual again", () => scan(norm({ quote: '"', delimiter: [",", ";;"] }), text));
class P {
  constructor(o) {
    this.options = norm(o);
    this.state = { prev: undefined, pos: 0 };
  }
  run(b) {
    const { prev } = this.state;
    const buf = prev === undefined ? b : Buffer.concat([prev, b]);
    this.state.prev = buf.slice(buf.length - 3);
    return scan(this.options, buf);
  }
}
t("parser", () => {
  const p = new P({ quote: '"', delimiter: "," });
  const r = [];
  for (let i = 0; i < 50; i++) r.push(p.run(text));
  p.state.prev = new Uint8Array([34, 44]);
  r.push(p.run(text));
  p.options = { quote: '"', delimiter: [","] };
  r.push(p.run(text));
  p.options = new Proxy(p.options, {});
  r.push(p.run(text));
  p.state = { prev: "x" };
  try {
    p.run(text);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r;
});
console.log(out.join("\n"));
