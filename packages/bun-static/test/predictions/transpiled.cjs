// Classes and modules in the forms that transpilers and bundlers give them.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exported = { x: 1, exported: 1 };

var source = { reexported: { x: 1, reexported: 1 } };
Object.keys(source).forEach(function (key) {
  Object.defineProperty(exports, key, { enumerable: true, get: () => source[key] });
});

var extend =
  (this && this.extend) ||
  function (child, parent) {
    function Link() {
      this.constructor = child;
    }
    Object.setPrototypeOf(child, parent);
    child.prototype = parent === null ? Object.create(parent) : ((Link.prototype = parent.prototype), new Link());
  };
function Root() {
  this.x = 1;
}
Root.prototype.itself = function () {
  return this;
};
exports.Old = (function (parent) {
  extend(Old, parent);
  function Old() {
    var self = (parent !== null && parent.apply(this, arguments)) || this;
    self.old = 1;
    return self;
  }
  return Old;
})(Root);

function withMembers(constructor, members) {
  for (var member of members) Object.defineProperty(constructor.prototype, member.key, member);
  return constructor;
}
function withField(object, key, value) {
  if (key in object) Object.defineProperty(object, key, { value, enumerable: true, writable: true });
  else object[key] = value;
}
function callerOfParent(child) {
  return function () {
    return Reflect.construct(Object.getPrototypeOf(child), arguments, Object.getPrototypeOf(this).constructor);
  };
}
exports.Recent = (function (parent) {
  Recent.prototype = Object.create(parent.prototype, { constructor: { value: Recent } });
  Object.setPrototypeOf(Recent, parent);
  var callParent = callerOfParent(Recent);
  function Recent() {
    var self = callParent.call(this);
    withField(self, "recent", 1);
    return self;
  }
  return withMembers(Recent, [
    {
      key: "same",
      get: function () {
        return this.itself();
      },
    },
  ]);
})(Root);

(() => {
  var modules = {
    101: (module, exports, load) => {
      exports.Bundled = load(202).Made;
    },
    202: (module, exports, load) => {
      load.d(exports, { Made: () => Bundled });
      class Bundled {
        x = load(303).size;
      }
    },
    303: module => {
      module.exports = { size: 1 };
    },
  };
  var loaded = {};
  function load(id) {
    if (loaded[id]) return loaded[id].exports;
    var module = (loaded[id] = { exports: {} });
    modules[id](module, module.exports, load);
    return module.exports;
  }
  load.d = (exports, getters) => {
    for (var key in getters) Object.defineProperty(exports, key, { enumerable: true, get: getters[key] });
  };
  exports.Bundled = load(101).Bundled;
})();
