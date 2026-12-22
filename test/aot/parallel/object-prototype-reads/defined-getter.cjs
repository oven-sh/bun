"use strict";
const names = ["a", "b", "toString", "zz"];

function loop_has(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.hasOwnProperty("a")) + o.hasOwnProperty("b") + o.hasOwnProperty("hasOwnProperty") + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_has(o, i) {
  return String(o.hasOwnProperty("a")) + o.hasOwnProperty("b") + o.hasOwnProperty("hasOwnProperty");
}
function called_has(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_has(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("has", loop_has(9));
console.log("has", called_has(9));
console.log(
  "has",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.hasOwnProperty("a")) + o.hasOwnProperty("b") + o.hasOwnProperty("hasOwnProperty");
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_has_computed(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.hasOwnProperty(names[i & 3])) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_has_computed(o, i) {
  return String(o.hasOwnProperty(names[i & 3]));
}
function called_has_computed(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_has_computed(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("has-computed", loop_has_computed(9));
console.log("has-computed", called_has_computed(9));
console.log(
  "has-computed",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.hasOwnProperty(names[i & 3]));
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_has_read(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r +=
        (() => {
          const f = o.hasOwnProperty;
          return typeof f + (f === Object.prototype.hasOwnProperty);
        })() + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_has_read(o, i) {
  return (() => {
    const f = o.hasOwnProperty;
    return typeof f + (f === Object.prototype.hasOwnProperty);
  })();
}
function called_has_read(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_has_read(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("has-read", loop_has_read(9));
console.log("has-read", called_has_read(9));
console.log(
  "has-read",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return (() => {
          const f = o.hasOwnProperty;
          return typeof f + (f === Object.prototype.hasOwnProperty);
        })();
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_has_optional(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o?.hasOwnProperty?.("a")) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_has_optional(o, i) {
  return String(o?.hasOwnProperty?.("a"));
}
function called_has_optional(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_has_optional(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("has-optional", loop_has_optional(9));
console.log("has-optional", called_has_optional(9));
console.log(
  "has-optional",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o?.hasOwnProperty?.("a"));
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_has_call(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.hasOwnProperty.call({ zz: 1 }, "zz")) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_has_call(o, i) {
  return String(o.hasOwnProperty.call({ zz: 1 }, "zz"));
}
function called_has_call(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_has_call(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("has-call", loop_has_call(9));
console.log("has-call", called_has_call(9));
console.log(
  "has-call",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.hasOwnProperty.call({ zz: 1 }, "zz"));
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_text(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += o.toString() + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_text(o, i) {
  return o.toString();
}
function called_text(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_text(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("text", loop_text(9));
console.log("text", called_text(9));
console.log(
  "text",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return o.toString();
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_text_same(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.toString === Object.prototype.toString) + (o.valueOf === Object.prototype.valueOf) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_text_same(o, i) {
  return String(o.toString === Object.prototype.toString) + (o.valueOf === Object.prototype.valueOf);
}
function called_text_same(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_text_same(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("text-same", loop_text_same(9));
console.log("text-same", called_text_same(9));
console.log(
  "text-same",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.toString === Object.prototype.toString) + (o.valueOf === Object.prototype.valueOf);
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_locale(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += o.toLocaleString() + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_locale(o, i) {
  return o.toLocaleString();
}
function called_locale(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_locale(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("locale", loop_locale(9));
console.log("locale", called_locale(9));
console.log(
  "locale",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return o.toLocaleString();
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_value(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(typeof o.valueOf === "function" ? o.valueOf() === o : typeof o.valueOf) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_value(o, i) {
  return String(typeof o.valueOf === "function" ? o.valueOf() === o : typeof o.valueOf);
}
function called_value(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_value(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("value", loop_value(9));
console.log("value", called_value(9));
console.log(
  "value",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(typeof o.valueOf === "function" ? o.valueOf() === o : typeof o.valueOf);
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_enumerable(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.propertyIsEnumerable("a")) + o.propertyIsEnumerable("toString") + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_enumerable(o, i) {
  return String(o.propertyIsEnumerable("a")) + o.propertyIsEnumerable("toString");
}
function called_enumerable(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_enumerable(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("enumerable", loop_enumerable(9));
console.log("enumerable", called_enumerable(9));
console.log(
  "enumerable",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.propertyIsEnumerable("a")) + o.propertyIsEnumerable("toString");
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_prototype_of(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.isPrototypeOf(o)) + o.isPrototypeOf(Object.create(o)) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_prototype_of(o, i) {
  return String(o.isPrototypeOf(o)) + o.isPrototypeOf(Object.create(o));
}
function called_prototype_of(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_prototype_of(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("prototype-of", loop_prototype_of(9));
console.log("prototype-of", called_prototype_of(9));
console.log(
  "prototype-of",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.isPrototypeOf(o)) + o.isPrototypeOf(Object.create(o));
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_constructor(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.constructor === Object) + typeof o.constructor + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_constructor(o, i) {
  return String(o.constructor === Object) + typeof o.constructor;
}
function called_constructor(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_constructor(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("constructor", loop_constructor(9));
console.log("constructor", called_constructor(9));
console.log(
  "constructor",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.constructor === Object) + typeof o.constructor;
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_proto(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(o.__proto__ === Object.prototype) + (o.__proto__ === null) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_proto(o, i) {
  return String(o.__proto__ === Object.prototype) + (o.__proto__ === null);
}
function called_proto(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_proto(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("proto", loop_proto(9));
console.log("proto", called_proto(9));
console.log(
  "proto",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(o.__proto__ === Object.prototype) + (o.__proto__ === null);
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_lookup(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += typeof o.__lookupGetter__("toString") + typeof o.__defineGetter__ + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_lookup(o, i) {
  return typeof o.__lookupGetter__("toString") + typeof o.__defineGetter__;
}
function called_lookup(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_lookup(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("lookup", loop_lookup(9));
console.log("lookup", called_lookup(9));
console.log(
  "lookup",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return typeof o.__lookupGetter__("toString") + typeof o.__defineGetter__;
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_in(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String("toString" in o) + ("hasOwnProperty" in o) + ("a" in o) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_in(o, i) {
  return String("toString" in o) + ("hasOwnProperty" in o) + ("a" in o);
}
function called_in(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_in(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("in", loop_in(9));
console.log("in", called_in(9));
console.log(
  "in",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String("toString" in o) + ("hasOwnProperty" in o) + ("a" in o);
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
function loop_has_own(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += String(Object.hasOwn(o, "toString")) + Object.hasOwn(o, "a") + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
function one_has_own(o, i) {
  return String(Object.hasOwn(o, "toString")) + Object.hasOwn(o, "a");
}
function called_has_own(n) {
  let r = "";
  for (let i = 0; i < n; i++) {
    const o = (() => {
      const o = { a: i };
      if (i & 1)
        Object.defineProperty(o, "toString", {
          get() {
            return () => "getter " + this.a;
          },
        });
      return o;
    })();
    try {
      r += one_has_own(o, i) + ";";
    } catch (e) {
      r += e.constructor.name + ":" + e.message + ";";
    }
  }
  return r;
}
console.log("has-own", loop_has_own(9));
console.log("has-own", called_has_own(9));
console.log(
  "has-own",
  [0, 1, 2, 3]
    .map(i => {
      const o = (() => {
        const o = { a: i };
        if (i & 1)
          Object.defineProperty(o, "toString", {
            get() {
              return () => "getter " + this.a;
            },
          });
        return o;
      })();
      try {
        return String(Object.hasOwn(o, "toString")) + Object.hasOwn(o, "a");
      } catch (e) {
        return e.message;
      }
    })
    .join("|"),
);
