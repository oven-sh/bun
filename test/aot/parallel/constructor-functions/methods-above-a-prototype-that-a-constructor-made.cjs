"use strict";
// The prototype object of each constructor is itself made by a constructor. What a constructor calls lies above it, until something is laid in front.
function Base() {
  this.parent = null;
  this.rank = 0;
}
Base.prototype.adopt = function (child, parent) {
  this.rank++;
  if (child && child instanceof Base) child.parent = parent;
  return "base";
};
Base.prototype.name = function () {
  return "base of " + this.type;
};

function family() {
  var Leaf = function (value) {
    this.value = value;
    this.said = this.adopt(value, this);
  };
  Leaf.prototype = Object.assign(new Base(), { type: "Leaf" });
  var Branch = function (value, other) {
    this.value = value;
    this.other = other;
    this.said = this.adopt(value, this) + this.adopt(other, this);
    this.named = this.name();
  };
  Branch.prototype = Object.assign(new Base(), {
    type: "Branch",
    grow: function () {
      return new Branch(this.value, new Leaf(this.other));
    },
  });
  return { Leaf: Leaf, Branch: Branch };
}

var Leaf = function (value) {
  this.value = value;
  this.said = this.adopt(value, this);
};
Leaf.prototype = Object.assign(new Base(), { type: "Leaf" });
var Branch = function (value, other) {
  this.value = value;
  this.other = other;
  this.said = this.adopt(value, this) + this.adopt(other, this);
  this.named = this.name();
};
Branch.prototype = Object.assign(new Base(), {
  type: "Branch",
  grow: function () {
    return new Branch(this.value, new Leaf(this.other));
  },
});
var Twig = function (value) {
  this.value = value;
  this.said = this.adopt(value, this);
  this.named = this.name();
};
Twig.prototype = Object.assign(new Branch(new Leaf(0), new Leaf(0)), { type: "Twig" });
var Seed = function (value) {
  this.value = value;
  this.said = this.adopt(value, this);
};
Seed.prototype = new Base();
var Bud = function (value) {
  this.value = value;
  this.said = this.adopt(value, this);
};
Bud.prototype = Object.assign(Object.create(Base.prototype), { type: "Bud" });

function show(text, o) {
  console.log(text, o.said, o.named, o.rank, Object.keys(o).join(), o.value && o.value.parent === o);
}
function all(text) {
  for (var i = 0; i < 40; i++) {
    var leaf = new Leaf(null);
    var branch = new Branch(leaf, new Leaf(leaf));
    var made = [leaf, branch, branch.grow(), new Twig(leaf), new Seed(branch), new Bud(leaf)];
    if (i === 39)
      made.forEach(function (o) {
        show(text, o);
      });
  }
}
function attempt(text, change) {
  try {
    change();
  } catch (e) {
    console.log(text, e.name);
  }
  try {
    all(text);
  } catch (e) {
    console.log(text, e.name);
  }
}

all("as made");
var adopt = Base.prototype.adopt;
attempt("replaced above", function () {
  Base.prototype.adopt = function (child) {
    return "other" + !!child;
  };
});
attempt("restored", function () {
  Base.prototype.adopt = adopt;
});
attempt("laid in front", function () {
  Branch.prototype.adopt = function () {
    return "front";
  };
});
attempt("in front replaced", function () {
  Branch.prototype.adopt = function () {
    return "front again";
  };
});
attempt("taken away", function () {
  delete Branch.prototype.adopt;
});
attempt("assigned in front", function () {
  Object.assign(Leaf.prototype, {
    adopt: function () {
      return "assigned";
    },
  });
});
attempt("taken away again", function () {
  delete Leaf.prototype.adopt;
});
attempt("a getter in front", function () {
  Object.defineProperty(Twig.prototype, "adopt", {
    configurable: true,
    get: function () {
      return function () {
        return "got";
      };
    },
  });
});
attempt("a value in front", function () {
  Object.defineProperty(Seed.prototype, "name", {
    configurable: true,
    writable: true,
    value: function () {
      return "seed";
    },
  });
});
attempt("below a key", function () {
  Leaf.prototype[["na", "me"].join("")] = function () {
    return "by key";
  };
});
attempt("a store into a field of the one in front", function () {
  Branch.prototype.rank = 70;
  Branch.prototype.value = "above";
});
var below = new Branch(new Leaf(1), null);
attempt("laid on one object", function () {
  below.adopt = function () {
    return "own";
  };
  show("own", below);
  below.said = below.adopt();
  show("own", below);
});
attempt("the one in front frozen", function () {
  Object.freeze(Bud.prototype);
  Object.freeze(Seed.prototype);
});
attempt("linked elsewhere", function () {
  Object.setPrototypeOf(Branch.prototype, {
    adopt: function () {
      return "elsewhere";
    },
    name: function () {
      return "nobody";
    },
  });
});
attempt("linked back", function () {
  Object.setPrototypeOf(Branch.prototype, Base.prototype);
});
attempt("another prototype", function () {
  Leaf.prototype = Object.assign(new Base(), {
    type: "new Leaf",
    adopt: function () {
      return "new";
    },
  });
});
attempt("nothing above", function () {
  delete Base.prototype.adopt;
});
attempt("laid above again", function () {
  Base.prototype.adopt = adopt;
});

for (var round = 0; round < 3; round++) {
  var made = family();
  var leaf = new made.Leaf(null);
  var branch = new made.Branch(leaf, leaf);
  show("made " + round, branch);
  if (round === 1)
    made.Branch.prototype.name = function () {
      return "renamed";
    };
  show("made " + round, branch.grow());
  show("made " + round, new made.Branch(branch, null));
}
