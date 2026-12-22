"use strict";
let kept;
const namesAdded = ["b", "d"];
function grow(o) {
  try {
    o.b = 7;
  } catch {}
}
function change(o, i) {
  try {
    if (i % 3 === 0) delete o.b;
    else if (i % 3 === 1) o.added = i;
    else o.a = "changed";
  } catch {}
}
const recs = [{ a: 1, b: 2 }, undefined, { a: 3, b: 4 }, null];
function again(i) {
  return recs[i & 3];
}
function l_sum(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) r.push(k + ":" + String(o[k]) + ",");
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_sum(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) r.push(k + ":" + String(o[k]) + ",");
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_sum(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) r.push(k + ":" + String(o[k]) + ",");
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("sum", l_sum(7));
console.log("sum", m_sum(7));
console.log("sum", [0, 1, 2, 3, 4, 5, 6].map(i => o_sum(again(i), i)).join("|"));
function l_const_list(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      r.push(ks.length);
      for (const k of ks) r.push(k + o[k] + ks.length);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_const_list(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      r.push(ks.length);
      for (const k of ks) r.push(k + o[k] + ks.length);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_const_list(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    r.push(ks.length);
    for (const k of ks) r.push(k + o[k] + ks.length);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("const-list", l_const_list(7));
console.log("const-list", m_const_list(7));
console.log("const-list", [0, 1, 2, 3, 4, 5, 6].map(i => o_const_list(again(i), i)).join("|"));
function l_copy(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const t = {};
      for (const k of Object.keys(o)) t[k] = o[k];
      r.push(JSON.stringify(t));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_copy(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const t = {};
      for (const k of Object.keys(o)) t[k] = o[k];
      r.push(JSON.stringify(t));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_copy(o, i) {
  const r = [];
  try {
    const t = {};
    for (const k of Object.keys(o)) t[k] = o[k];
    r.push(JSON.stringify(t));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("copy", l_copy(7));
console.log("copy", m_copy(7));
console.log("copy", [0, 1, 2, 3, 4, 5, 6].map(i => o_copy(again(i), i)).join("|"));
function l_pick(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const t = {};
      for (const k of Object.keys(o)) if (k !== "b") t[k] = o[k];
      r.push(JSON.stringify(t));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_pick(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const t = {};
      for (const k of Object.keys(o)) if (k !== "b") t[k] = o[k];
      r.push(JSON.stringify(t));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_pick(o, i) {
  const r = [];
  try {
    const t = {};
    for (const k of Object.keys(o)) if (k !== "b") t[k] = o[k];
    r.push(JSON.stringify(t));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("pick", l_pick(7));
console.log("pick", m_pick(7));
console.log("pick", [0, 1, 2, 3, 4, 5, 6].map(i => o_pick(again(i), i)).join("|"));
function l_break(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        if (k === "b") break;
        r.push(k + o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_break(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        if (k === "b") break;
        r.push(k + o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_break(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      if (k === "b") break;
      r.push(k + o[k]);
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("break", l_break(7));
console.log("break", m_break(7));
console.log("break", [0, 1, 2, 3, 4, 5, 6].map(i => o_break(again(i), i)).join("|"));
function l_continue(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        if (k === "a") continue;
        r.push(k + o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_continue(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        if (k === "a") continue;
        r.push(k + o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_continue(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      if (k === "a") continue;
      r.push(k + o[k]);
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("continue", l_continue(7));
console.log("continue", m_continue(7));
console.log("continue", [0, 1, 2, 3, 4, 5, 6].map(i => o_continue(again(i), i)).join("|"));
function l_return(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const x = (() => {
        for (const k of Object.keys(o)) if (o[k] === 2) return k;
        return "none";
      })();
      r.push(x);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_return(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const x = (() => {
        for (const k of Object.keys(o)) if (o[k] === 2) return k;
        return "none";
      })();
      r.push(x);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_return(o, i) {
  const r = [];
  try {
    const x = (() => {
      for (const k of Object.keys(o)) if (o[k] === 2) return k;
      return "none";
    })();
    r.push(x);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("return", l_return(7));
console.log("return", m_return(7));
console.log("return", [0, 1, 2, 3, 4, 5, 6].map(i => o_return(again(i), i)).join("|"));
function l_compare(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const x = (() => {
        const p = again(i),
          ka = Object.keys(o),
          kb = Object.keys(p);
        if (ka.length !== kb.length) return "length";
        for (const k of ka) if (o[k] !== p[k]) return "other " + k;
        return "same";
      })();
      r.push(x);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_compare(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const x = (() => {
        const p = again(i),
          ka = Object.keys(o),
          kb = Object.keys(p);
        if (ka.length !== kb.length) return "length";
        for (const k of ka) if (o[k] !== p[k]) return "other " + k;
        return "same";
      })();
      r.push(x);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_compare(o, i) {
  const r = [];
  try {
    const x = (() => {
      const p = again(i),
        ka = Object.keys(o),
        kb = Object.keys(p);
      if (ka.length !== kb.length) return "length";
      for (const k of ka) if (o[k] !== p[k]) return "other " + k;
      return "same";
    })();
    r.push(x);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("compare", l_compare(7));
console.log("compare", m_compare(7));
console.log("compare", [0, 1, 2, 3, 4, 5, 6].map(i => o_compare(again(i), i)).join("|"));
function l_delete_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        r.push(k + (k in o) + o[k]);
        delete o.b;
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_delete_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        r.push(k + (k in o) + o[k]);
        delete o.b;
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_delete_in(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      r.push(k + (k in o) + o[k]);
      delete o.b;
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("delete-in", l_delete_in(7));
console.log("delete-in", m_delete_in(7));
console.log("delete-in", [0, 1, 2, 3, 4, 5, 6].map(i => o_delete_in(again(i), i)).join("|"));
function l_delete_own(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        delete o[k];
        r.push(k + (k in o));
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_delete_own(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        delete o[k];
        r.push(k + (k in o));
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_delete_own(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      delete o[k];
      r.push(k + (k in o));
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("delete-own", l_delete_own(7));
console.log("delete-own", m_delete_own(7));
console.log("delete-own", [0, 1, 2, 3, 4, 5, 6].map(i => o_delete_own(again(i), i)).join("|"));
function l_add_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        o[k + k] = 1;
        r.push(k);
      }
      r.push(Object.keys(o).length);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        o[k + k] = 1;
        r.push(k);
      }
      r.push(Object.keys(o).length);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_in(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      o[k + k] = 1;
      r.push(k);
    }
    r.push(Object.keys(o).length);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-in", l_add_in(7));
console.log("add-in", m_add_in(7));
console.log("add-in", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_in(again(i), i)).join("|"));
function l_store_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        o[k] = k + "!";
        r.push(o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_store_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        o[k] = k + "!";
        r.push(o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_store_in(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      o[k] = k + "!";
      r.push(o[k]);
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("store-in", l_store_in(7));
console.log("store-in", m_store_in(7));
console.log("store-in", [0, 1, 2, 3, 4, 5, 6].map(i => o_store_in(again(i), i)).join("|"));
function l_store_a(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        o.a = r.length;
        r.push(k + o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_store_a(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        o.a = r.length;
        r.push(k + o[k]);
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_store_a(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      o.a = r.length;
      r.push(k + o[k]);
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("store-a", l_store_a(7));
console.log("store-a", m_store_a(7));
console.log("store-a", [0, 1, 2, 3, 4, 5, 6].map(i => o_store_a(again(i), i)).join("|"));
function l_delete_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      delete o.a;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_delete_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      delete o.a;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_delete_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    delete o.a;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("delete-before", l_delete_before(7));
console.log("delete-before", m_delete_before(7));
console.log("delete-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_delete_before(again(i), i)).join("|"));
function l_add_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      o.late2 = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      o.late2 = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    o.late2 = 5;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-before", l_add_before(7));
console.log("add-before", m_add_before(7));
console.log("add-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_before(again(i), i)).join("|"));
function l_change_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      change(o, i);
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_change_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      change(o, i);
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_change_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    change(o, i);
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("change-before", l_change_before(7));
console.log("change-before", m_change_before(7));
console.log("change-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_change_before(again(i), i)).join("|"));
function l_reorder_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      const a = o.a;
      delete o.a;
      o.a = a;
      for (const k of ks) r.push(k + String(o[k]));
      r.push(Object.keys(o));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_reorder_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      const a = o.a;
      delete o.a;
      o.a = a;
      for (const k of ks) r.push(k + String(o[k]));
      r.push(Object.keys(o));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_reorder_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    const a = o.a;
    delete o.a;
    o.a = a;
    for (const k of ks) r.push(k + String(o[k]));
    r.push(Object.keys(o));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("reorder-before", l_reorder_before(7));
console.log("reorder-before", m_reorder_before(7));
console.log("reorder-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_reorder_before(again(i), i)).join("|"));
function l_replace(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      let p = o;
      const ks = Object.keys(p);
      p = { x: 1, a: 2 };
      for (const k of ks) r.push(k + String(p[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_replace(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      let p = o;
      const ks = Object.keys(p);
      p = { x: 1, a: 2 };
      for (const k of ks) r.push(k + String(p[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_replace(o, i) {
  const r = [];
  try {
    let p = o;
    const ks = Object.keys(p);
    p = { x: 1, a: 2 };
    for (const k of ks) r.push(k + String(p[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("replace", l_replace(7));
console.log("replace", m_replace(7));
console.log("replace", [0, 1, 2, 3, 4, 5, 6].map(i => o_replace(again(i), i)).join("|"));
function l_push_list(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      ks.push("pushed");
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_push_list(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      ks.push("pushed");
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_push_list(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    ks.push("pushed");
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("push-list", l_push_list(7));
console.log("push-list", m_push_list(7));
console.log("push-list", [0, 1, 2, 3, 4, 5, 6].map(i => o_push_list(again(i), i)).join("|"));
function l_sort_list(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      ks.sort().reverse();
      for (const k of ks) r.push(k);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_sort_list(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      ks.sort().reverse();
      for (const k of ks) r.push(k);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_sort_list(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    ks.sort().reverse();
    for (const k of ks) r.push(k);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("sort-list", l_sort_list(7));
console.log("sort-list", m_sort_list(7));
console.log("sort-list", [0, 1, 2, 3, 4, 5, 6].map(i => o_sort_list(again(i), i)).join("|"));
function l_push_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      let n = 0;
      for (const k of ks) {
        if (n++ < 2) ks.push("p" + n);
        r.push(k + String(o[k]));
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_push_in(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      let n = 0;
      for (const k of ks) {
        if (n++ < 2) ks.push("p" + n);
        r.push(k + String(o[k]));
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_push_in(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    let n = 0;
    for (const k of ks) {
      if (n++ < 2) ks.push("p" + n);
      r.push(k + String(o[k]));
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("push-in", l_push_in(7));
console.log("push-in", m_push_in(7));
console.log("push-in", [0, 1, 2, 3, 4, 5, 6].map(i => o_push_in(again(i), i)).join("|"));
function l_list_kept(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      kept = ks;
      if (i & 1) kept[0] = "x";
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_list_kept(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      kept = ks;
      if (i & 1) kept[0] = "x";
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_list_kept(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    kept = ks;
    if (i & 1) kept[0] = "x";
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("list-kept", l_list_kept(7));
console.log("list-kept", m_list_kept(7));
console.log("list-kept", [0, 1, 2, 3, 4, 5, 6].map(i => o_list_kept(again(i), i)).join("|"));
function l_nested(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) for (const j of Object.keys(o)) r.push(k + j + (o[k] === o[j]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_nested(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) for (const j of Object.keys(o)) r.push(k + j + (o[k] === o[j]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_nested(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) for (const j of Object.keys(o)) r.push(k + j + (o[k] === o[j]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("nested", l_nested(7));
console.log("nested", m_nested(7));
console.log("nested", [0, 1, 2, 3, 4, 5, 6].map(i => o_nested(again(i), i)).join("|"));
function l_twice(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) r.push(o[k]);
      for (const k of Object.keys(o)) r.push(k + o[k]);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_twice(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) r.push(o[k]);
      for (const k of Object.keys(o)) r.push(k + o[k]);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_twice(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) r.push(o[k]);
    for (const k of Object.keys(o)) r.push(k + o[k]);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("twice", l_twice(7));
console.log("twice", m_twice(7));
console.log("twice", [0, 1, 2, 3, 4, 5, 6].map(i => o_twice(again(i), i)).join("|"));
function l_try(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      try {
        for (const k of Object.keys(o)) {
          if (o[k] === 3) throw new Error(k);
          r.push(k + o[k]);
        }
      } catch (e) {
        r.push("caught" + e.message);
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_try(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      try {
        for (const k of Object.keys(o)) {
          if (o[k] === 3) throw new Error(k);
          r.push(k + o[k]);
        }
      } catch (e) {
        r.push("caught" + e.message);
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_try(o, i) {
  const r = [];
  try {
    try {
      for (const k of Object.keys(o)) {
        if (o[k] === 3) throw new Error(k);
        r.push(k + o[k]);
      }
    } catch (e) {
      r.push("caught" + e.message);
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("try", l_try(7));
console.log("try", m_try(7));
console.log("try", [0, 1, 2, 3, 4, 5, 6].map(i => o_try(again(i), i)).join("|"));
function l_finally(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        try {
          if (k === "b") continue;
          r.push(k + o[k]);
        } finally {
          r.push("f");
        }
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_finally(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        try {
          if (k === "b") continue;
          r.push(k + o[k]);
        } finally {
          r.push("f");
        }
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_finally(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      try {
        if (k === "b") continue;
        r.push(k + o[k]);
      } finally {
        r.push("f");
      }
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("finally", l_finally(7));
console.log("finally", m_finally(7));
console.log("finally", [0, 1, 2, 3, 4, 5, 6].map(i => o_finally(again(i), i)).join("|"));
function l_closure(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const fs = [];
      for (const k of Object.keys(o)) fs.push(() => k + String(o[k]));
      r.push(fs.map(f => f()).join());
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_closure(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const fs = [];
      for (const k of Object.keys(o)) fs.push(() => k + String(o[k]));
      r.push(fs.map(f => f()).join());
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_closure(o, i) {
  const r = [];
  try {
    const fs = [];
    for (const k of Object.keys(o)) fs.push(() => k + String(o[k]));
    r.push(fs.map(f => f()).join());
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("closure", l_closure(7));
console.log("closure", m_closure(7));
console.log("closure", [0, 1, 2, 3, 4, 5, 6].map(i => o_closure(again(i), i)).join("|"));
function l_label(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      out: for (const k of Object.keys(o)) {
        for (const j of Object.keys(o)) {
          if (j !== k) continue out;
          r.push(k + j);
        }
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_label(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      out: for (const k of Object.keys(o)) {
        for (const j of Object.keys(o)) {
          if (j !== k) continue out;
          r.push(k + j);
        }
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_label(o, i) {
  const r = [];
  try {
    out: for (const k of Object.keys(o)) {
      for (const j of Object.keys(o)) {
        if (j !== k) continue out;
        r.push(k + j);
      }
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("label", l_label(7));
console.log("label", m_label(7));
console.log("label", [0, 1, 2, 3, 4, 5, 6].map(i => o_label(again(i), i)).join("|"));
function l_generator(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      function* g() {
        for (const k of Object.keys(o)) yield k + String(o[k]);
      }
      for (const x of g()) r.push(x);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_generator(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      function* g() {
        for (const k of Object.keys(o)) yield k + String(o[k]);
      }
      for (const x of g()) r.push(x);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_generator(o, i) {
  const r = [];
  try {
    function* g() {
      for (const k of Object.keys(o)) yield k + String(o[k]);
    }
    for (const x of g()) r.push(x);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("generator", l_generator(7));
console.log("generator", m_generator(7));
console.log("generator", [0, 1, 2, 3, 4, 5, 6].map(i => o_generator(again(i), i)).join("|"));
function l_index(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      for (let j = 0; j < ks.length; j++) r.push(ks[j] + String(o[ks[j]]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_index(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      for (let j = 0; j < ks.length; j++) r.push(ks[j] + String(o[ks[j]]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_index(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    for (let j = 0; j < ks.length; j++) r.push(ks[j] + String(o[ks[j]]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("index", l_index(7));
console.log("index", m_index(7));
console.log("index", [0, 1, 2, 3, 4, 5, 6].map(i => o_index(again(i), i)).join("|"));
function l_other(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const p = { a: 10, b: 20, c: 30, z: 40 };
      for (const k of Object.keys(o)) r.push(String(p[k]) + (k in p));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_other(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const p = { a: 10, b: 20, c: 30, z: 40 };
      for (const k of Object.keys(o)) r.push(String(p[k]) + (k in p));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_other(o, i) {
  const r = [];
  try {
    const p = { a: 10, b: 20, c: 30, z: 40 };
    for (const k of Object.keys(o)) r.push(String(p[k]) + (k in p));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("other", l_other(7));
console.log("other", m_other(7));
console.log("other", [0, 1, 2, 3, 4, 5, 6].map(i => o_other(again(i), i)).join("|"));
function l_has(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) r.push(Object.hasOwn(o, k) + "" + o.hasOwnProperty?.(k));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_has(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) r.push(Object.hasOwn(o, k) + "" + o.hasOwnProperty?.(k));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_has(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) r.push(Object.hasOwn(o, k) + "" + o.hasOwnProperty?.(k));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("has", l_has(7));
console.log("has", m_has(7));
console.log("has", [0, 1, 2, 3, 4, 5, 6].map(i => o_has(again(i), i)).join("|"));
function l_number(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      let s = 0;
      for (const k of Object.keys(o)) s += +o[k] || 0;
      r.push(s);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_number(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      let s = 0;
      for (const k of Object.keys(o)) s += +o[k] || 0;
      r.push(s);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_number(o, i) {
  const r = [];
  try {
    let s = 0;
    for (const k of Object.keys(o)) s += +o[k] || 0;
    r.push(s);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("number", l_number(7));
console.log("number", m_number(7));
console.log("number", [0, 1, 2, 3, 4, 5, 6].map(i => o_number(again(i), i)).join("|"));
function l_let(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (let k of Object.keys(o)) {
        k = k + "2";
        r.push(k + String(o[k]));
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_let(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (let k of Object.keys(o)) {
        k = k + "2";
        r.push(k + String(o[k]));
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_let(o, i) {
  const r = [];
  try {
    for (let k of Object.keys(o)) {
      k = k + "2";
      r.push(k + String(o[k]));
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("let", l_let(7));
console.log("let", m_let(7));
console.log("let", [0, 1, 2, 3, 4, 5, 6].map(i => o_let(again(i), i)).join("|"));
function l_values(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        const v = o[k];
        r.push(typeof v);
        if (typeof v === "number") r.push(v + 1);
        else if (v === null) r.push("nil");
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_values(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        const v = o[k];
        r.push(typeof v);
        if (typeof v === "number") r.push(v + 1);
        else if (v === null) r.push("nil");
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_values(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      const v = o[k];
      r.push(typeof v);
      if (typeof v === "number") r.push(v + 1);
      else if (v === null) r.push("nil");
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("values", l_values(7));
console.log("values", m_values(7));
console.log("values", [0, 1, 2, 3, 4, 5, 6].map(i => o_values(again(i), i)).join("|"));
function l_spread_keys(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = [...Object.keys(o)];
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_spread_keys(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = [...Object.keys(o)];
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_spread_keys(o, i) {
  const r = [];
  try {
    const ks = [...Object.keys(o)];
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("spread-keys", l_spread_keys(7));
console.log("spread-keys", m_spread_keys(7));
console.log("spread-keys", [0, 1, 2, 3, 4, 5, 6].map(i => o_spread_keys(again(i), i)).join("|"));
function l_add_b_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      o.b = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_b_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      o.b = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_b_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    o.b = 5;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-b-before", l_add_b_before(7));
console.log("add-b-before", m_add_b_before(7));
console.log("add-b-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_b_before(again(i), i)).join("|"));
function l_add_d_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      o.b = 5;
      o.d = 6;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_d_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      o.b = 5;
      o.d = 6;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_d_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    o.b = 5;
    o.d = 6;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-d-before", l_add_d_before(7));
console.log("add-d-before", m_add_d_before(7));
console.log("add-d-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_d_before(again(i), i)).join("|"));
function l_add_alias(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o),
        q = o;
      if (i & 1) q.b = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_alias(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o),
        q = o;
      if (i & 1) q.b = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_alias(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o),
      q = o;
    if (i & 1) q.b = 5;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-alias", l_add_alias(7));
console.log("add-alias", m_add_alias(7));
console.log("add-alias", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_alias(again(i), i)).join("|"));
function l_delete_b_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      delete o.b;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_delete_b_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      delete o.b;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_delete_b_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    delete o.b;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("delete-b-before", l_delete_b_before(7));
console.log("delete-b-before", m_delete_b_before(7));
console.log("delete-b-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_delete_b_before(again(i), i)).join("|"));
function l_delete_add_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      delete o.b;
      o.b = 8;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_delete_add_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      delete o.b;
      o.b = 8;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_delete_add_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    delete o.b;
    o.b = 8;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("delete-add-before", l_delete_add_before(7));
console.log("delete-add-before", m_delete_add_before(7));
console.log("delete-add-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_delete_add_before(again(i), i)).join("|"));
function l_add_call(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      grow(o);
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_call(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      grow(o);
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_call(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    grow(o);
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-call", l_add_call(7));
console.log("add-call", m_add_call(7));
console.log("add-call", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_call(again(i), i)).join("|"));
function l_add_computed(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      o[namesAdded[i & 1]] = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_computed(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      o[namesAdded[i & 1]] = 5;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_computed(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    o[namesAdded[i & 1]] = 5;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-computed", l_add_computed(7));
console.log("add-computed", m_add_computed(7));
console.log("add-computed", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_computed(again(i), i)).join("|"));
function l_define_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      Object.defineProperty(o, "b", { value: 4, enumerable: true, configurable: true, writable: true });
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_define_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      Object.defineProperty(o, "b", { value: 4, enumerable: true, configurable: true, writable: true });
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_define_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    Object.defineProperty(o, "b", { value: 4, enumerable: true, configurable: true, writable: true });
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("define-before", l_define_before(7));
console.log("define-before", m_define_before(7));
console.log("define-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_define_before(again(i), i)).join("|"));
function l_assign_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      Object.assign(o, { b: 4 });
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_assign_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      Object.assign(o, { b: 4 });
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_assign_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    Object.assign(o, { b: 4 });
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("assign-before", l_assign_before(7));
console.log("assign-before", m_assign_before(7));
console.log("assign-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_assign_before(again(i), i)).join("|"));
function l_add_in_loop_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      for (let j = 0; j < 2; j++) {
        for (const k of ks) r.push(k + String(o[k]));
        o.b = j;
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_add_in_loop_before(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      for (let j = 0; j < 2; j++) {
        for (const k of ks) r.push(k + String(o[k]));
        o.b = j;
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_add_in_loop_before(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    for (let j = 0; j < 2; j++) {
      for (const k of ks) r.push(k + String(o[k]));
      o.b = j;
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("add-in-loop-before", l_add_in_loop_before(7));
console.log("add-in-loop-before", m_add_in_loop_before(7));
console.log("add-in-loop-before", [0, 1, 2, 3, 4, 5, 6].map(i => o_add_in_loop_before(again(i), i)).join("|"));
function l_two_lists(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      o.b = 1;
      const js = Object.keys(o);
      for (const k of ks) r.push(k);
      for (const k of js) r.push(k);
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_two_lists(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      o.b = 1;
      const js = Object.keys(o);
      for (const k of ks) r.push(k);
      for (const k of js) r.push(k);
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_two_lists(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    o.b = 1;
    const js = Object.keys(o);
    for (const k of ks) r.push(k);
    for (const k of js) r.push(k);
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("two-lists", l_two_lists(7));
console.log("two-lists", m_two_lists(7));
console.log("two-lists", [0, 1, 2, 3, 4, 5, 6].map(i => o_two_lists(again(i), i)).join("|"));
function l_list_var(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      let ks = Object.keys(o);
      if (i & 1) ks = Object.keys({ z: 1 });
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_list_var(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      let ks = Object.keys(o);
      if (i & 1) ks = Object.keys({ z: 1 });
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_list_var(o, i) {
  const r = [];
  try {
    let ks = Object.keys(o);
    if (i & 1) ks = Object.keys({ z: 1 });
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("list-var", l_list_var(7));
console.log("list-var", m_list_var(7));
console.log("list-var", [0, 1, 2, 3, 4, 5, 6].map(i => o_list_var(again(i), i)).join("|"));
function l_branch(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      const ks = Object.keys(o);
      if (i & 1) o.b = 2;
      else delete o.b;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_branch(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      const ks = Object.keys(o);
      if (i & 1) o.b = 2;
      else delete o.b;
      for (const k of ks) r.push(k + String(o[k]));
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_branch(o, i) {
  const r = [];
  try {
    const ks = Object.keys(o);
    if (i & 1) o.b = 2;
    else delete o.b;
    for (const k of ks) r.push(k + String(o[k]));
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("branch", l_branch(7));
console.log("branch", m_branch(7));
console.log("branch", [0, 1, 2, 3, 4, 5, 6].map(i => o_branch(again(i), i)).join("|"));
function l_call(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = again(i);
    try {
      for (const k of Object.keys(o)) {
        change(o, i);
        r.push(k + String(o[k]));
      }
    } catch (e) {
      r.push(e.constructor.name + ":" + e.message);
    }
    r.push(";");
  }
  return r.join();
}
function m_call(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const o = recs[i & 3];
    try {
      for (const k of Object.keys(o)) {
        change(o, i);
        r.push(k + String(o[k]));
      }
    } catch (e) {
      r.push(e.constructor.name);
    }
    r.push(";");
  }
  return r.join();
}
function o_call(o, i) {
  const r = [];
  try {
    for (const k of Object.keys(o)) {
      change(o, i);
      r.push(k + String(o[k]));
    }
  } catch (e) {
    r.push(e.constructor.name);
  }
  return r.join();
}
console.log("call", l_call(7));
console.log("call", m_call(7));
console.log("call", [0, 1, 2, 3, 4, 5, 6].map(i => o_call(again(i), i)).join("|"));
