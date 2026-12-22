// tables queried by text: a lexer, a parser, joins, groups, orders, indexes and transactions
"use strict";
function lex(s) {
  var re = /\s*(?:('(?:[^']|'')*')|(\d+(?:\.\d+)?)|([a-z_]\w*(?:\.\w+)?)|(<>|[<>]=?|[=(),*+\-\/;?]))/iy,
    out = [],
    m;
  re.lastIndex = 0;
  s = s.trim();
  while (re.lastIndex < s.length) {
    var at = re.lastIndex;
    if (!(m = re.exec(s))) throw new SyntaxError('near "' + s.slice(at, at + 8) + '"');
    if (m[1] !== undefined) out.push({ k: "str", v: m[1].slice(1, -1).replace(/''/g, "'") });
    else if (m[2] !== undefined) out.push({ k: "num", v: +m[2] });
    else if (m[3] !== undefined) out.push({ k: "id", v: m[3], u: m[3].toUpperCase() });
    else out.push({ k: "op", v: m[4] });
  }
  return out;
}
function P(tokens, params) {
  this.t = tokens;
  this.i = 0;
  this.params = params || [];
  this.p = 0;
}
P.prototype.is = function (w) {
  var t = this.t[this.i];
  return !!t && (t.k === "id" ? t.u === w : t.k === "op" && t.v === w);
};
P.prototype.take = function (w) {
  if (this.is(w)) {
    this.i++;
    return true;
  }
  return false;
};
P.prototype.need = function (w) {
  if (!this.take(w))
    throw new SyntaxError("expected " + w + " near " + JSON.stringify(this.t[this.i] ? this.t[this.i].v : "end"));
};
P.prototype.name = function () {
  var t = this.t[this.i++];
  if (!t || t.k !== "id") throw new SyntaxError("expected a name");
  return t.v;
};
P.prototype.list = function (f) {
  var out = [f.call(this)];
  while (this.take(",")) out.push(f.call(this));
  return out;
};
P.prototype.expr = function () {
  var l = this.and();
  while (this.take("OR")) l = { op: "OR", l: l, r: this.and() };
  return l;
};
P.prototype.and = function () {
  var l = this.not();
  while (this.take("AND")) l = { op: "AND", l: l, r: this.not() };
  return l;
};
P.prototype.not = function () {
  if (this.take("NOT")) return { op: "NOT", l: this.not() };
  return this.cmp();
};
P.prototype.cmp = function () {
  var l = this.sum(),
    self = this;
  var op = ["=", "<>", "<=", ">=", "<", ">"].filter(function (o) {
    return self.is(o);
  })[0];
  if (op) {
    this.i++;
    return { op: op, l: l, r: this.sum() };
  }
  if (this.take("LIKE")) return { op: "LIKE", l: l, r: this.sum() };
  if (this.take("IN")) {
    this.need("(");
    var items = this.list(this.expr);
    this.need(")");
    return { op: "IN", l: l, items: items };
  }
  if (this.take("IS")) {
    var not = this.take("NOT");
    this.need("NULL");
    return { op: not ? "NOTNULL" : "ISNULL", l: l };
  }
  if (this.take("BETWEEN")) {
    var a = this.sum();
    this.need("AND");
    return { op: "BETWEEN", l: l, a: a, b: this.sum() };
  }
  return l;
};
P.prototype.sum = function () {
  var l = this.mul(),
    op;
  while (this.is("+") || this.is("-")) {
    op = this.t[this.i++].v;
    l = { op: op, l: l, r: this.mul() };
  }
  return l;
};
P.prototype.mul = function () {
  var l = this.atom(),
    op;
  while (this.is("*") || this.is("/")) {
    op = this.t[this.i++].v;
    l = { op: op, l: l, r: this.atom() };
  }
  return l;
};
P.prototype.atom = function () {
  var t = this.t[this.i++];
  if (!t) throw new SyntaxError("unexpected end");
  if (t.k === "num" || t.k === "str") return { op: "lit", v: t.v };
  if (t.v === "?") return { op: "lit", v: this.params[this.p++] };
  if (t.v === "(") {
    var e = this.expr();
    this.need(")");
    return e;
  }
  if (t.v === "-") return { op: "-", l: { op: "lit", v: 0 }, r: this.atom() };
  if (t.k !== "id") throw new SyntaxError("unexpected " + t.v);
  if (t.u === "NULL") return { op: "lit", v: null };
  if (this.take("(")) {
    var args = this.take("*") ? [{ op: "star" }] : this.list(this.expr);
    this.need(")");
    return { op: "call", f: t.u, args: args };
  }
  return { op: "col", n: t.v };
};
var AGG = { COUNT: 1, SUM: 1, AVG: 1, MIN: 1, MAX: 1 };
function hasAgg(e) {
  return (
    !!e &&
    typeof e === "object" &&
    ((e.op === "call" && AGG[e.f] === 1) || hasAgg(e.l) || hasAgg(e.r) || (e.args || []).some(hasAgg))
  );
}
function ev(e, row, group) {
  switch (e.op) {
    case "lit":
      return e.v;
    case "col":
      if (Object.prototype.hasOwnProperty.call(row, e.n)) return row[e.n];
      for (var k in row) if (k.slice(k.indexOf(".") + 1) === e.n) return row[k];
      throw new ReferenceError("no such column: " + e.n);
    case "AND":
      var a = ev(e.l, row, group);
      return a ? ev(e.r, row, group) : a;
    case "OR":
      return ev(e.l, row, group) || ev(e.r, row, group);
    case "NOT":
      var n = ev(e.l, row, group);
      return n === null ? null : !n;
    case "ISNULL":
      return ev(e.l, row, group) === null;
    case "NOTNULL":
      return ev(e.l, row, group) !== null;
    case "IN":
      var x = ev(e.l, row, group);
      return e.items.some(function (i) {
        return ev(i, row, group) === x;
      });
    case "BETWEEN":
      var y = ev(e.l, row, group);
      return y >= ev(e.a, row, group) && y <= ev(e.b, row, group);
    case "LIKE":
      return new RegExp(
        "^" +
          String(ev(e.r, row, group))
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
            .replace(/%/g, ".*")
            .replace(/_/g, ".") +
          "$",
        "i",
      ).test(String(ev(e.l, row, group)));
    case "call":
      if (AGG[e.f] === 1) {
        var vals =
          e.args[0].op === "star"
            ? group
            : group
                .map(function (r) {
                  return ev(e.args[0], r, group);
                })
                .filter(function (v) {
                  return v !== null;
                });
        switch (e.f) {
          case "COUNT":
            return vals.length;
          case "SUM":
            return vals.reduce(function (s, v) {
              return s + v;
            }, 0);
          case "AVG":
            return vals.length
              ? vals.reduce(function (s, v) {
                  return s + v;
                }, 0) / vals.length
              : null;
          case "MIN":
            return vals.reduce(function (m, v) {
              return m === null || v < m ? v : m;
            }, null);
          default:
            return vals.reduce(function (m, v) {
              return m === null || v > m ? v : m;
            }, null);
        }
      }
      var args = e.args.map(function (z) {
        return ev(z, row, group);
      });
      switch (e.f) {
        case "UPPER":
          return String(args[0]).toUpperCase();
        case "LENGTH":
          return args[0] === null ? null : String(args[0]).length;
        case "COALESCE":
          for (var i = 0; i < args.length; i++) if (args[i] !== null) return args[i];
          return null;
        case "ROUND":
          return +args[0].toFixed(args[1] || 0);
        case "CONCAT":
          return args.join("");
        default:
          throw new ReferenceError("no such function: " + e.f);
      }
    default:
      var l = ev(e.l, row, group),
        r = ev(e.r, row, group);
      if (l === null || r === null) return null;
      switch (e.op) {
        case "=":
          return l === r;
        case "<>":
          return l !== r;
        case "<":
          return l < r;
        case ">":
          return l > r;
        case "<=":
          return l <= r;
        case ">=":
          return l >= r;
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return r === 0 ? null : l / r;
      }
  }
}
function Db() {
  this.tables = Object.create(null);
  this.saved = [];
  this.reads = 0;
}
Db.prototype.table = function (n) {
  var t = this.tables[n.toLowerCase()];
  if (!t) throw new ReferenceError("no such table: " + n);
  return t;
};
Db.prototype.run = function (sql, params) {
  var p = new P(lex(sql), params),
    r;
  if (p.take("CREATE")) {
    p.need("TABLE");
    var n = p.name().toLowerCase();
    p.need("(");
    this.tables[n] = {
      cols: p.list(function () {
        var c = { n: this.name(), type: this.name().toUpperCase() };
        if (this.take("NOT")) {
          this.need("NULL");
          c.required = true;
        }
        if (this.take("UNIQUE")) c.unique = true;
        return c;
      }),
      rows: [],
    };
    p.need(")");
    r = 0;
  } else if (p.take("INSERT")) r = this.insert(p);
  else if (p.take("SELECT")) r = this.select(p);
  else if (p.take("UPDATE")) r = this.update(p);
  else if (p.take("DELETE")) {
    p.need("FROM");
    var t = this.table(p.name()),
      w = p.take("WHERE") ? p.expr() : null,
      before = t.rows.length;
    t.rows = t.rows.filter(function (row) {
      return w && !ev(w, row);
    });
    r = before - t.rows.length;
  } else if (p.take("BEGIN")) {
    var copy = Object.create(null);
    for (var k in this.tables)
      copy[k] = {
        cols: this.tables[k].cols,
        rows: this.tables[k].rows.map(function (x) {
          return Object.assign({}, x);
        }),
      };
    this.saved.push(copy);
    r = this.saved.length;
  } else if (p.take("COMMIT")) {
    this.saved.pop();
    r = this.saved.length;
  } else if (p.take("ROLLBACK")) {
    if (!this.saved.length) throw new Error("no transaction");
    this.tables = this.saved.pop();
    r = this.saved.length;
  } else throw new SyntaxError("unknown statement");
  p.take(";");
  if (p.i < p.t.length) throw new SyntaxError("more text: " + p.t[p.i].v);
  return r;
};
Db.prototype.insert = function (p) {
  p.need("INTO");
  var t = this.table(p.name()),
    cols = t.cols.map(function (c) {
      return c.n;
    }),
    n = 0;
  if (p.take("(")) {
    cols = p.list(p.name);
    p.need(")");
  }
  p.need("VALUES");
  p.list(function () {
    this.need("(");
    var vals = this.list(this.expr).map(function (e) {
      return ev(e, {});
    });
    this.need(")");
    if (vals.length !== cols.length) throw new RangeError(vals.length + " values for " + cols.length + " columns");
    var row = {};
    t.cols.forEach(function (c) {
      var i = cols.indexOf(c.n),
        v = i < 0 ? null : vals[i];
      if (v === undefined) v = null;
      if (v === null && c.required) throw new TypeError("NOT NULL: " + c.n);
      if (v !== null) v = c.type === "INT" ? Math.trunc(+v) : c.type === "REAL" ? +v : String(v);
      if (
        c.unique &&
        t.rows.some(function (r) {
          return r[c.n] === v;
        })
      )
        throw new TypeError("UNIQUE: " + c.n + " " + v);
      row[c.n] = v;
    });
    t.rows.push(row);
    n++;
  });
  return n;
};
Db.prototype.update = function (p) {
  var t = this.table(p.name());
  p.need("SET");
  var sets = p.list(function () {
      var n = this.name();
      this.need("=");
      return [n, this.expr()];
    }),
    w = p.take("WHERE") ? p.expr() : null,
    n = 0;
  t.rows.forEach(function (row) {
    if (w && !ev(w, row)) return;
    var next = sets.map(function (s) {
      return [s[0], ev(s[1], row)];
    });
    next.forEach(function (s) {
      row[s[0]] = s[1];
    });
    n++;
  });
  return n;
};
Db.prototype.select = function (p) {
  var self = this,
    distinct = p.take("DISTINCT"),
    cols = p.list(function () {
      if (this.take("*")) return { star: true };
      var from = this.i,
        e = this.expr(),
        n = this.take("AS")
          ? this.name()
          : e.op === "col"
            ? e.n.replace(/^\w+\./, "")
            : this.t
                .slice(from, this.i)
                .map(function (t) {
                  return t.v;
                })
                .join("");
      return { e: e, n: n };
    }),
    rows = [{}];
  if (p.take("FROM")) {
    var source = function (n, a) {
      self.reads++;
      return self.table(n).rows.map(function (r) {
        var o = {};
        for (var k in r) o[a + "." + k] = r[k];
        return o;
      });
    };
    var n = p.name(),
      alias = p.take("AS") ? p.name() : n;
    rows = source(n, alias);
    for (;;) {
      var kind = p.take("LEFT") ? "left" : p.is("JOIN") ? "inner" : null;
      if (!kind) break;
      p.need("JOIN");
      var jn = p.name(),
        ja = p.take("AS") ? p.name() : jn;
      p.need("ON");
      var on = p.expr(),
        right = source(jn, ja),
        empty = {};
      self.table(jn).cols.forEach(function (c) {
        empty[ja + "." + c.n] = null;
      });
      rows = [].concat.apply(
        [],
        rows.map(function (l) {
          var m = right
            .map(function (r) {
              return Object.assign({}, l, r);
            })
            .filter(function (r) {
              return ev(on, r);
            });
          return m.length || kind === "inner" ? m : [Object.assign({}, l, empty)];
        }),
      );
    }
  }
  if (p.take("WHERE")) {
    var w = p.expr();
    rows = rows.filter(function (r) {
      return ev(w, r);
    });
  }
  var groups = null,
    having = null;
  if (p.take("GROUP")) {
    p.need("BY");
    var keys = p.list(p.expr),
      map = new Map();
    rows.forEach(function (r) {
      var k = JSON.stringify(
        keys.map(function (e) {
          return ev(e, r);
        }),
      );
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    });
    groups = Array.from(map.values());
    if (p.take("HAVING")) having = p.expr();
  } else if (
    cols.some(function (c) {
      return !c.star && hasAgg(c.e);
    })
  )
    groups = [rows];
  var out = (groups || rows).map(function (g) {
    var r = groups ? g[0] || {} : g;
    return { r: r, g: groups ? g : null };
  });
  if (having)
    out = out.filter(function (x) {
      return ev(having, x.r, x.g);
    });
  if (p.take("ORDER")) {
    p.need("BY");
    var by = p.list(function () {
      var e = this.expr(),
        d = this.take("DESC") ? -1 : (this.take("ASC"), 1);
      if (e.op === "col") {
        var c = cols.filter(function (x) {
          return x.n === e.n && x.e;
        })[0];
        if (c) e = c.e;
      }
      return [e, d];
    });
    out.sort(function (a, b) {
      for (var i = 0; i < by.length; i++) {
        var x = ev(by[i][0], a.r, a.g),
          y = ev(by[i][0], b.r, b.g);
        if (x === y) continue;
        if (x === null) return -by[i][1];
        if (y === null) return by[i][1];
        return x < y ? -by[i][1] : by[i][1];
      }
      return 0;
    });
  }
  if (p.take("LIMIT")) {
    var lim = ev(p.atom(), {}),
      off = p.take("OFFSET") ? ev(p.atom(), {}) : 0;
    out = out.slice(off, off + lim);
  }
  out = out.map(function (x) {
    var o = {};
    cols.forEach(function (c) {
      if (c.star) for (var k in x.r) o[k.replace(/^\w+\./, "")] = x.r[k];
      else o[c.n] = ev(c.e, x.r, x.g);
    });
    return o;
  });
  if (distinct) {
    var seen = {};
    out = out.filter(function (o) {
      var k = JSON.stringify(o);
      return seen.hasOwnProperty(k) ? false : (seen[k] = true);
    });
  }
  return out;
};
module.exports = Db;
