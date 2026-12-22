// text wrapped, aligned, boxed; differences of lines; distances; cases; a rope that is built and cut
"use strict";
function width(s) {
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c === 27) {
      var e = s.indexOf("m", i);
      if (e > 0) {
        i = e;
        continue;
      }
    }
    n +=
      c >= 0x1100 &&
      (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xff00 && c <= 0xff60))
        ? 2
        : 1;
  }
  return n;
}
function pad(s, w, side) {
  var front = "",
    behind = "";
  for (var room = width(s); room < w; room++) {
    if (side === "right" || (side === "center" && front.length < behind.length)) front += " ";
    else behind += " ";
  }
  return front + s + behind;
}
function wrap(text, w, o) {
  o = o || {};
  var out = [];
  text.split("\n").forEach(function (para) {
    var line = o.first || "",
      lw = width(line),
      empty = true;
    para.split(/(\s+)/).forEach(function (word) {
      if (/^\s*$/.test(word)) {
        if (!empty) {
          line += word;
          lw += width(word);
        }
        return;
      }
      var ww = width(word);
      while (ww > w && o.hard) {
        var cut = word.slice(0, Math.max(1, w - lw));
        out.push(line + cut);
        word = word.slice(cut.length);
        ww = width(word);
        line = o.indent || "";
        lw = width(line);
      }
      if (lw + ww > w && !empty) {
        out.push(line.replace(/\s+$/, ""));
        line = (o.indent || "") + word;
        lw = width(line);
      } else {
        line += word;
        lw += ww;
      }
      empty = false;
    });
    out.push(line.replace(/\s+$/, ""));
  });
  return out;
}
function table(rows, o) {
  o = o || {};
  var cells = rows.map(function (r) {
      return r.map(function (c) {
        return c === null || c === undefined ? [""] : String(c).split("\n");
      });
    }),
    widths = [],
    n = Math.max.apply(
      null,
      cells.map(function (r) {
        return r.length;
      }),
    ),
    out = [];
  for (var c = 0; c < n; c++) {
    widths[c] = 0;
    for (var r = 0; r < cells.length; r++)
      (cells[r][c] || [""]).forEach(function (l) {
        widths[c] = Math.max(widths[c], width(l));
      });
    if (o.max && widths[c] > o.max) {
      widths[c] = o.max;
      cells.forEach(function (row) {
        if (row[c])
          row[c] = [].concat.apply(
            [],
            row[c].map(function (l) {
              return wrap(l, o.max, { hard: true });
            }),
          );
      });
    }
  }
  var rule =
    "+" +
    widths
      .map(function (w) {
        return "-".repeat(w + 2);
      })
      .join("+") +
    "+";
  out.push(rule);
  cells.forEach(function (row, i) {
    var h = Math.max.apply(
      null,
      row
        .map(function (x) {
          return x.length;
        })
        .concat(1),
    );
    for (var l = 0; l < h; l++) {
      var s = "|";
      for (var c = 0; c < n; c++) s += " " + pad((row[c] || [])[l] || "", widths[c], (o.align || [])[c]) + " |";
      out.push(s);
    }
    if (i === 0 && o.head) out.push(rule);
  });
  out.push(rule);
  return out.join("\n");
}
function lcs(a, b) {
  var m = a.length,
    n = b.length,
    t = [];
  for (var i = 0; i <= m; i++) {
    t[i] = new Array(n + 1).fill(0);
  }
  for (i = m - 1; i >= 0; i--)
    for (var j = n - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  var out = [];
  i = j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(["=", a[i]]);
      i++;
      j++;
    } else if (t[i + 1][j] >= t[i][j + 1]) out.push(["-", a[i++]]);
    else out.push(["+", b[j++]]);
  }
  while (i < m) out.push(["-", a[i++]]);
  while (j < n) out.push(["+", b[j++]]);
  return out;
}
function distance(a, b, swap) {
  var prev2,
    prev = [],
    cur;
  for (var j = 0; j <= b.length; j++) prev[j] = j;
  for (var i = 1; i <= a.length; i++) {
    cur = [i];
    for (j = 1; j <= b.length; j++) {
      var cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (swap && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
    }
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}
function words(s) {
  return s.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) || [];
}
var cases = {
  camel: function (s) {
    return words(s)
      .map(function (w, i) {
        w = w.toLowerCase();
        return i ? w[0].toUpperCase() + w.slice(1) : w;
      })
      .join("");
  },
  snake: function (s) {
    return words(s).join("_").toLowerCase();
  },
  kebab: function (s) {
    return words(s).join("-").toLowerCase();
  },
  title: function (s) {
    return s.replace(/\b(\w)(\w*)/g, function (m, a, b) {
      return a.toUpperCase() + b.toLowerCase();
    });
  },
  slug: function (s) {
    return s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  },
  swap: function (s) {
    var o = "";
    for (var i = 0; i < s.length; i++) {
      var c = s[i],
        u = c.toUpperCase();
      o += c === u ? c.toLowerCase() : u;
    }
    return o;
  },
};
function Rope(a, b) {
  if (b === undefined) {
    this.leaf = a;
    this.length = a.length;
    this.depth = 0;
  } else {
    this.a = a;
    this.b = b;
    this.length = a.length + b.length;
    this.depth = 1 + Math.max(a.depth, b.depth);
  }
}
Rope.prototype.concat = function (o) {
  if (typeof o === "string") o = new Rope(o);
  if (!o.length) return this;
  if (!this.length) return o;
  if (this.leaf !== undefined && o.leaf !== undefined && this.length + o.length < 16)
    return new Rope(this.leaf + o.leaf);
  var r = new Rope(this, o);
  return r.depth > 12 ? r.balance() : r;
};
Rope.prototype.slice = function (s, e) {
  if (s <= 0 && e >= this.length) return this;
  if (s >= e) return new Rope("");
  if (this.leaf !== undefined) return new Rope(this.leaf.slice(s, e));
  var n = this.a.length;
  if (e <= n) return this.a.slice(s, e);
  if (s >= n) return this.b.slice(s - n, e - n);
  return this.a.slice(s, n).concat(this.b.slice(0, e - n));
};
Rope.prototype.insert = function (i, t) {
  return this.slice(0, i).concat(t).concat(this.slice(i, this.length));
};
Rope.prototype.charAt = function (i) {
  var r = this;
  while (r.leaf === undefined) {
    if (i < r.a.length) r = r.a;
    else {
      i -= r.a.length;
      r = r.b;
    }
  }
  return r.leaf.charAt(i);
};
Rope.prototype.leaves = function (out) {
  if (this.leaf !== undefined) out.push(this);
  else {
    this.a.leaves(out);
    this.b.leaves(out);
  }
  return out;
};
Rope.prototype.balance = function () {
  var l = this.leaves([]);
  while (l.length > 1) {
    var n = [];
    for (var i = 0; i < l.length; i += 2) n.push(i + 1 < l.length ? new Rope(l[i], l[i + 1]) : l[i]);
    l = n;
  }
  return l[0];
};
Rope.prototype.toString = function () {
  return this.leaf !== undefined ? this.leaf : this.a.toString() + this.b.toString();
};
module.exports = {
  width: width,
  pad: pad,
  wrap: wrap,
  table: table,
  lcs: lcs,
  distance: distance,
  words: words,
  cases: cases,
  Rope: Rope,
};
