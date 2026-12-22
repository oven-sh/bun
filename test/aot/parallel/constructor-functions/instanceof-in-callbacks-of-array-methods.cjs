"use strict";
// What instanceof answers in the callbacks of array methods, before and after a change to the classes.

var lib1 = { default: null, below: null };
var Node1 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A1 = function (a) {
  this.a = a;
};
A1.prototype = Object.assign(new Node1(), {
  type: "A",
  again: function () {
    return new A1(this.a);
  },
});
var B1 = function (a, b) {
  this.a = a;
  this.b = b;
};
B1.prototype = Object.assign(new Node1(), { type: "B" });
var C1 = function (a) {
  this.a = a;
};
C1.prototype = Object.assign(new A1(0), { type: "C" });
var D1 = function (a) {
  this.a = a;
};
D1.prototype = { type: "D" };
lib1.default = Node1;
lib1.below = A1;
function objects1() {
  var bare = Object.create(Node1.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A1.prototype);
  return [
    new A1(1),
    new B1(1, 2),
    new C1(3),
    new D1(4),
    new Node1(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A1(9), {}),
    A1,
    A1.prototype,
  ];
}
function say1(when, list) {
  var line = [
    list[0] instanceof Node1,
    new Node1().count ? (Node1.prototype.count ? Node1.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A1 ? "a" : value instanceof Node1 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib1.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib1.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B1 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C1;
    }),
    list.every(function (value) {
      return value instanceof Node1;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib1.default ? "n" : ".") + (list[i] instanceof lib1.below ? "a" : ".");
  line.push(text);
  console.log("1", when, line.join(" "));
}
function run1(change) {
  var list = objects1();
  say1("before", list);
  say1("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("1", error.name);
  }
  try {
    say1("after", list);
  } catch (error) {
    console.log("1", error.name);
  }
  try {
    say1("fresh", objects1());
  } catch (error) {
    console.log("1", error.name);
  }
}
run1(function (list) {
  Object.setPrototypeOf(list[0], null);
  Object.setPrototypeOf(list[1], D1.prototype);
});

var lib2 = { default: null, below: null };
var Node2 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A2 = function (a) {
  this.a = a;
};
A2.prototype = Object.assign(new Node2(), {
  type: "A",
  again: function () {
    return new A2(this.a);
  },
});
var B2 = function (a, b) {
  this.a = a;
  this.b = b;
};
B2.prototype = Object.assign(new Node2(), { type: "B" });
var C2 = function (a) {
  this.a = a;
};
C2.prototype = Object.assign(new A2(0), { type: "C" });
var D2 = function (a) {
  this.a = a;
};
D2.prototype = { type: "D" };
lib2.default = Node2;
lib2.below = A2;
function objects2() {
  var bare = Object.create(Node2.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A2.prototype);
  return [
    new A2(1),
    new B2(1, 2),
    new C2(3),
    new D2(4),
    new Node2(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A2(9), {}),
    A2,
    A2.prototype,
  ];
}
function say2(when, list) {
  var line = [
    list[0] instanceof Node2,
    new Node2().count ? (Node2.prototype.count ? Node2.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A2 ? "a" : value instanceof Node2 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib2.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib2.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B2 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C2;
    }),
    list.every(function (value) {
      return value instanceof Node2;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib2.default ? "n" : ".") + (list[i] instanceof lib2.below ? "a" : ".");
  line.push(text);
  console.log("2", when, line.join(" "));
}
function run2(change) {
  var list = objects2();
  say2("before", list);
  say2("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("2", error.name);
  }
  try {
    say2("after", list);
  } catch (error) {
    console.log("2", error.name);
  }
  try {
    say2("fresh", objects2());
  } catch (error) {
    console.log("2", error.name);
  }
}
run2(function () {
  A2.prototype = Object.assign(new D2(1), { type: "A2" });
});

var lib3 = { default: null, below: null };
var Node3 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A3 = function (a) {
  this.a = a;
};
A3.prototype = Object.assign(new Node3(), {
  type: "A",
  again: function () {
    return new A3(this.a);
  },
});
var B3 = function (a, b) {
  this.a = a;
  this.b = b;
};
B3.prototype = Object.assign(new Node3(), { type: "B" });
var C3 = function (a) {
  this.a = a;
};
C3.prototype = Object.assign(new A3(0), { type: "C" });
var D3 = function (a) {
  this.a = a;
};
D3.prototype = { type: "D" };
lib3.default = Node3;
lib3.below = A3;
function objects3() {
  var bare = Object.create(Node3.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A3.prototype);
  return [
    new A3(1),
    new B3(1, 2),
    new C3(3),
    new D3(4),
    new Node3(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A3(9), {}),
    A3,
    A3.prototype,
  ];
}
function say3(when, list) {
  var line = [
    list[0] instanceof Node3,
    new Node3().count ? (Node3.prototype.count ? Node3.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A3 ? "a" : value instanceof Node3 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib3.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib3.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B3 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C3;
    }),
    list.every(function (value) {
      return value instanceof Node3;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib3.default ? "n" : ".") + (list[i] instanceof lib3.below ? "a" : ".");
  line.push(text);
  console.log("3", when, line.join(" "));
}
function run3(change) {
  var list = objects3();
  say3("before", list);
  say3("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("3", error.name);
  }
  try {
    say3("after", list);
  } catch (error) {
    console.log("3", error.name);
  }
  try {
    say3("fresh", objects3());
  } catch (error) {
    console.log("3", error.name);
  }
}
run3(function () {
  Object.setPrototypeOf(A3.prototype, D3.prototype);
});

var lib4 = { default: null, below: null };
var Node4 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A4 = function (a) {
  this.a = a;
};
A4.prototype = Object.assign(new Node4(), {
  type: "A",
  again: function () {
    return new A4(this.a);
  },
});
var B4 = function (a, b) {
  this.a = a;
  this.b = b;
};
B4.prototype = Object.assign(new Node4(), { type: "B" });
var C4 = function (a) {
  this.a = a;
};
C4.prototype = Object.assign(new A4(0), { type: "C" });
var D4 = function (a) {
  this.a = a;
};
D4.prototype = { type: "D" };
lib4.default = Node4;
lib4.below = A4;
function objects4() {
  var bare = Object.create(Node4.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A4.prototype);
  return [
    new A4(1),
    new B4(1, 2),
    new C4(3),
    new D4(4),
    new Node4(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A4(9), {}),
    A4,
    A4.prototype,
  ];
}
function say4(when, list) {
  var line = [
    list[0] instanceof Node4,
    new Node4().count ? (Node4.prototype.count ? Node4.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A4 ? "a" : value instanceof Node4 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib4.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib4.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B4 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C4;
    }),
    list.every(function (value) {
      return value instanceof Node4;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib4.default ? "n" : ".") + (list[i] instanceof lib4.below ? "a" : ".");
  line.push(text);
  console.log("4", when, line.join(" "));
}
function run4(change) {
  var list = objects4();
  say4("before", list);
  say4("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("4", error.name);
  }
  try {
    say4("after", list);
  } catch (error) {
    console.log("4", error.name);
  }
  try {
    say4("fresh", objects4());
  } catch (error) {
    console.log("4", error.name);
  }
}
run4(function () {
  Object.defineProperty(Node4, Symbol.hasInstance, {
    value: function (value) {
      return value === 1 || value === "a";
    },
  });
});

var lib5 = { default: null, below: null };
var Node5 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A5 = function (a) {
  this.a = a;
};
A5.prototype = Object.assign(new Node5(), {
  type: "A",
  again: function () {
    return new A5(this.a);
  },
});
var B5 = function (a, b) {
  this.a = a;
  this.b = b;
};
B5.prototype = Object.assign(new Node5(), { type: "B" });
var C5 = function (a) {
  this.a = a;
};
C5.prototype = Object.assign(new A5(0), { type: "C" });
var D5 = function (a) {
  this.a = a;
};
D5.prototype = { type: "D" };
lib5.default = Node5;
lib5.below = A5;
function objects5() {
  var bare = Object.create(Node5.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A5.prototype);
  return [
    new A5(1),
    new B5(1, 2),
    new C5(3),
    new D5(4),
    new Node5(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A5(9), {}),
    A5,
    A5.prototype,
  ];
}
function say5(when, list) {
  var line = [
    list[0] instanceof Node5,
    new Node5().count ? (Node5.prototype.count ? Node5.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A5 ? "a" : value instanceof Node5 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib5.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib5.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B5 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C5;
    }),
    list.every(function (value) {
      return value instanceof Node5;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib5.default ? "n" : ".") + (list[i] instanceof lib5.below ? "a" : ".");
  line.push(text);
  console.log("5", when, line.join(" "));
}
function run5(change) {
  var list = objects5();
  say5("before", list);
  say5("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("5", error.name);
  }
  try {
    say5("after", list);
  } catch (error) {
    console.log("5", error.name);
  }
  try {
    say5("fresh", objects5());
  } catch (error) {
    console.log("5", error.name);
  }
}
run5(function () {
  lib5.default = D5;
  lib5.below = B5;
});

var lib6 = { default: null, below: null };
var Node6 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A6 = function (a) {
  this.a = a;
};
A6.prototype = Object.assign(new Node6(), {
  type: "A",
  again: function () {
    return new A6(this.a);
  },
});
var B6 = function (a, b) {
  this.a = a;
  this.b = b;
};
B6.prototype = Object.assign(new Node6(), { type: "B" });
var C6 = function (a) {
  this.a = a;
};
C6.prototype = Object.assign(new A6(0), { type: "C" });
var D6 = function (a) {
  this.a = a;
};
D6.prototype = { type: "D" };
lib6.default = Node6;
lib6.below = A6;
function objects6() {
  var bare = Object.create(Node6.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A6.prototype);
  return [
    new A6(1),
    new B6(1, 2),
    new C6(3),
    new D6(4),
    new Node6(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A6(9), {}),
    A6,
    A6.prototype,
  ];
}
function say6(when, list) {
  var line = [
    list[0] instanceof Node6,
    new Node6().count ? (Node6.prototype.count ? Node6.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A6 ? "a" : value instanceof Node6 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib6.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib6.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B6 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C6;
    }),
    list.every(function (value) {
      return value instanceof Node6;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib6.default ? "n" : ".") + (list[i] instanceof lib6.below ? "a" : ".");
  line.push(text);
  console.log("6", when, line.join(" "));
}
function run6(change) {
  var list = objects6();
  say6("before", list);
  say6("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("6", error.name);
  }
  try {
    say6("after", list);
  } catch (error) {
    console.log("6", error.name);
  }
  try {
    say6("fresh", objects6());
  } catch (error) {
    console.log("6", error.name);
  }
}
run6(function () {
  lib6.default = class extends Node6 {};
});

var lib7 = { default: null, below: null };
var Node7 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A7 = function (a) {
  this.a = a;
};
A7.prototype = Object.assign(new Node7(), {
  type: "A",
  again: function () {
    return new A7(this.a);
  },
});
var B7 = function (a, b) {
  this.a = a;
  this.b = b;
};
B7.prototype = Object.assign(new Node7(), { type: "B" });
var C7 = function (a) {
  this.a = a;
};
C7.prototype = Object.assign(new A7(0), { type: "C" });
var D7 = function (a) {
  this.a = a;
};
D7.prototype = { type: "D" };
lib7.default = Node7;
lib7.below = A7;
function objects7() {
  var bare = Object.create(Node7.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A7.prototype);
  return [
    new A7(1),
    new B7(1, 2),
    new C7(3),
    new D7(4),
    new Node7(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A7(9), {}),
    A7,
    A7.prototype,
  ];
}
function say7(when, list) {
  var line = [
    list[0] instanceof Node7,
    new Node7().count ? (Node7.prototype.count ? Node7.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A7 ? "a" : value instanceof Node7 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib7.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib7.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B7 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C7;
    }),
    list.every(function (value) {
      return value instanceof Node7;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib7.default ? "n" : ".") + (list[i] instanceof lib7.below ? "a" : ".");
  line.push(text);
  console.log("7", when, line.join(" "));
}
function run7(change) {
  var list = objects7();
  say7("before", list);
  say7("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("7", error.name);
  }
  try {
    say7("after", list);
  } catch (error) {
    console.log("7", error.name);
  }
  try {
    say7("fresh", objects7());
  } catch (error) {
    console.log("7", error.name);
  }
}
run7(function () {
  lib7 = {
    get default() {
      return B7;
    },
    get below() {
      return Node7;
    },
  };
});

var lib8 = { default: null, below: null };
var Node8 = (function () {
  function Node() {
    this.parent = null;
  }
  Node.prototype.count = function (list) {
    var found = 0;
    function look(value) {
      if (value && value instanceof Node) found++;
    }
    list.forEach(look);
    return found;
  };
  return Node;
})();
var A8 = function (a) {
  this.a = a;
};
A8.prototype = Object.assign(new Node8(), {
  type: "A",
  again: function () {
    return new A8(this.a);
  },
});
var B8 = function (a, b) {
  this.a = a;
  this.b = b;
};
B8.prototype = Object.assign(new Node8(), { type: "B" });
var C8 = function (a) {
  this.a = a;
};
C8.prototype = Object.assign(new A8(0), { type: "C" });
var D8 = function (a) {
  this.a = a;
};
D8.prototype = { type: "D" };
lib8.default = Node8;
lib8.below = A8;
function objects8() {
  var bare = Object.create(Node8.prototype),
    moved = {};
  Object.setPrototypeOf(moved, A8.prototype);
  return [
    new A8(1),
    new B8(1, 2),
    new C8(3),
    new D8(4),
    new Node8(),
    bare,
    moved,
    { a: 1 },
    [1],
    null,
    undefined,
    1,
    "a",
    Symbol.iterator,
    function () {},
    new Proxy(new A8(9), {}),
    A8,
    A8.prototype,
  ];
}
function say8(when, list) {
  var line = [
    list[0] instanceof Node8,
    new Node8().count ? (Node8.prototype.count ? Node8.prototype.count.call(null, list) : "gone") : "none",
  ];
  line.push(
    list
      .map(function (value) {
        return value instanceof A8 ? "a" : value instanceof Node8 ? "n" : ".";
      })
      .join(""),
  );
  line.push(
    list.filter(function (value) {
      return value instanceof lib8.default;
    }).length,
    list.filter(function (value) {
      return value instanceof lib8.below;
    }).length,
  );
  line.push(
    list.reduce(function (sum, value) {
      return sum + (value instanceof B8 ? 1 : 0);
    }, 0),
    list.some(function (value) {
      return value instanceof C8;
    }),
    list.every(function (value) {
      return value instanceof Node8;
    }),
  );
  var text = "";
  for (var i = 0; i < list.length; i++)
    text += (list[i] instanceof lib8.default ? "n" : ".") + (list[i] instanceof lib8.below ? "a" : ".");
  line.push(text);
  console.log("8", when, line.join(" "));
}
function run8(change) {
  var list = objects8();
  say8("before", list);
  say8("again", list);
  try {
    change(list);
  } catch (error) {
    console.log("8", error.name);
  }
  try {
    say8("after", list);
  } catch (error) {
    console.log("8", error.name);
  }
  try {
    say8("fresh", objects8());
  } catch (error) {
    console.log("8", error.name);
  }
}
run8(function () {
  Node8.prototype = { count: Node8.prototype.count };
});
