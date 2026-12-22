// graphs by maps of arrays: shortest paths with a heap, order, components, spanning trees, flows, cycles and colors
function Graph(directed) {
  this.directed = directed !== false;
  this.nodes = {};
  this.order = [];
  this.edges = 0;
}
Graph.prototype.node = function (id, data) {
  if (!this.nodes.hasOwnProperty(id)) {
    this.nodes[id] = { id: id, out: [], data: data };
    this.order.push(id);
  }
  return this.nodes[id];
};
Graph.prototype.edge = function (a, b, w) {
  this.node(a).out.push({ to: b, w: w === undefined ? 1 : w });
  this.node(b);
  if (!this.directed) this.nodes[b].out.push({ to: a, w: w === undefined ? 1 : w });
  this.edges++;
  return this;
};
Graph.prototype.remove = function (id) {
  if (!this.nodes[id]) return false;
  delete this.nodes[id];
  this.order.splice(this.order.indexOf(id), 1);
  for (var k in this.nodes)
    this.nodes[k].out = this.nodes[k].out.filter(function (e) {
      return e.to != id;
    });
  return true;
};
function Heap() {
  this.items = [];
}
Heap.prototype.push = function (k, p) {
  var a = this.items,
    i = a.length;
  a.push({ k: k, p: p });
  while (i > 0) {
    var up = (i - 1) >> 1;
    if (a[up].p <= p) break;
    a[i] = a[up];
    i = up;
  }
  a[i] = { k: k, p: p };
};
Heap.prototype.pop = function () {
  var a = this.items,
    top = a[0],
    last = a.pop();
  if (a.length) {
    var i = 0,
      n = a.length;
    for (;;) {
      var c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && a[c + 1].p < a[c].p) c++;
      if (a[c].p >= last.p) break;
      a[i] = a[c];
      i = c;
    }
    a[i] = last;
  }
  return top;
};
Graph.prototype.paths = function (from, guess, to) {
  var dist = {},
    prev = {},
    h = new Heap(),
    seen = {},
    visits = 0;
  dist[from] = 0;
  h.push(from, 0);
  while (h.items.length) {
    var n = h.pop().k;
    if (seen[n]) continue;
    seen[n] = true;
    visits++;
    if (to !== undefined && n === to) break;
    var out = this.nodes[n].out;
    for (var i = 0; i < out.length; i++) {
      var e = out[i],
        d = dist[n] + e.w;
      if (dist[e.to] === undefined || d < dist[e.to]) {
        dist[e.to] = d;
        prev[e.to] = n;
        h.push(e.to, d + (guess ? guess(e.to) : 0));
      }
    }
  }
  return {
    dist: dist,
    prev: prev,
    visits: visits,
    to: function (t) {
      if (dist[t] === undefined) return null;
      var p = [];
      for (var x = t; x !== undefined; x = prev[x]) p.unshift(x);
      return p;
    },
  };
};
Graph.prototype.sorted = function () {
  var state = {},
    out = [],
    self = this,
    path = [];
  function visit(id) {
    if (state[id] === 2) return;
    path.push(id);
    if (state[id] === 1) {
      var e = new Error("cycle: " + path.slice(path.indexOf(id)).join(" > "));
      e.cycle = path.length;
      throw e;
    }
    state[id] = 1;
    self.nodes[id].out.forEach(function (x) {
      visit(x.to);
    });
    state[id] = 2;
    path.pop();
    out.unshift(id);
  }
  this.order.forEach(visit);
  return out;
};
Graph.prototype.strong = function () {
  var index = 0,
    stack = [],
    on = {},
    idx = {},
    low = {},
    out = [],
    self = this;
  function go(v) {
    idx[v] = low[v] = index++;
    stack.push(v);
    on[v] = true;
    self.nodes[v].out.forEach(function (e) {
      if (idx[e.to] === undefined) {
        go(e.to);
        low[v] = Math.min(low[v], low[e.to]);
      } else if (on[e.to]) low[v] = Math.min(low[v], idx[e.to]);
    });
    if (low[v] === idx[v]) {
      var c = [],
        w;
      do {
        w = stack.pop();
        on[w] = false;
        c.push(w);
      } while (w !== v);
      out.push(c.sort());
    }
  }
  this.order.forEach(function (v) {
    if (idx[v] === undefined) go(v);
  });
  return out;
};
Graph.prototype.spanning = function () {
  var parent = {},
    rank = {},
    list = [],
    total = 0,
    used = [];
  function find(x) {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  }
  var self = this;
  this.order.forEach(function (id) {
    parent[id] = id;
    rank[id] = 0;
    self.nodes[id].out.forEach(function (e) {
      if (self.directed || String(id) <= String(e.to)) list.push([id, e.to, e.w]);
    });
  });
  list.sort(function (a, b) {
    return a[2] - b[2];
  });
  for (var i = 0; i < list.length; i++) {
    var a = find(list[i][0]),
      b = find(list[i][1]);
    if (a === b) continue;
    if (rank[a] < rank[b]) {
      var t = a;
      a = b;
      b = t;
    }
    parent[b] = a;
    if (rank[a] === rank[b]) rank[a]++;
    total += list[i][2];
    used.push(list[i][0] + "-" + list[i][1]);
  }
  return { total: total, used: used };
};
Graph.prototype.flow = function (s, t) {
  var cap = {},
    self = this,
    total = 0,
    rounds = 0;
  this.order.forEach(function (a) {
    self.nodes[a].out.forEach(function (e) {
      (cap[a] = cap[a] || {})[e.to] = (cap[a][e.to] || 0) + e.w;
      (cap[e.to] = cap[e.to] || {})[a] = cap[e.to][a] || 0;
    });
  });
  for (;;) {
    var prev = {},
      q = [s];
    prev[s] = s;
    while (q.length && prev[t] === undefined) {
      var v = q.shift();
      for (var w in cap[v])
        if (cap[v][w] > 0 && prev[w] === undefined) {
          prev[w] = v;
          q.push(w);
        }
    }
    if (prev[t] === undefined) return { total: total, rounds: rounds };
    var least = Infinity;
    for (var x = t; x !== s; x = prev[x]) least = Math.min(least, cap[prev[x]][x]);
    for (x = t; x !== s; x = prev[x]) {
      cap[prev[x]][x] -= least;
      cap[x][prev[x]] += least;
    }
    total += least;
    rounds++;
  }
};
module.exports = Graph;
