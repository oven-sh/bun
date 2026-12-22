exports.changes = {
  nothing: function () {},
  textCount: function (object) {
    object.count = "5";
  },
  fractionCount: function (object) {
    object.count = 0.5;
  },
  largeCount: function (object) {
    object.count = 2147483647;
  },
  bigCount: function (object) {
    object.count = 5n;
  },
  objectCount: function (object) {
    object.count = {
      valueOf: function () {
        return 7;
      },
    };
  },
  missingCount: function (object) {
    delete object.count;
  },
  getterCount: function (object) {
    Object.defineProperty(object, "count", {
      get: function () {
        return 3;
      },
      set: function () {},
      configurable: true,
    });
  },
  numberLabel: function (object) {
    object.label = 5;
  },
  listLabel: function (object) {
    object.label = ["a", "b"];
  },
  nullLabel: function (object) {
    object.label = null;
  },
  textItems: function (object) {
    object.items = "abc";
  },
  likeItems: function (object) {
    object.items = {
      length: 2,
      push: function () {
        return "own push";
      },
    };
  },
  setItems: function (object) {
    object.items = new Set([1]);
  },
  frozenItems: function (object) {
    Object.freeze(object.items);
  },
  textFlag: function (object) {
    object.isOpen = "false";
  },
  zeroFlag: function (object) {
    object.isOpen = 0;
  },
  objectFlag: function (object) {
    object.isOpen = new Boolean(false);
  },
  textLimits: function (object) {
    if (object.limits) ((object.limits.high = "10"), (object.limits.low = "1"));
  },
  noLimits: function (object) {
    object.limits = undefined;
  },
  undefinedOwner: function (object) {
    object.owner = undefined;
  },
  textOwner: function (object) {
    object.owner = "a text";
  },
  realOwner: function (object) {
    object.owner = { name: "somebody" };
  },
};
