const extend = function (child, parent) {
  for (const key in parent) if ({}.hasOwnProperty.call(parent, key)) child[key] = parent[key];
  function ctor() {
    this.constructor = child;
  }
  ctor.prototype = parent.prototype;
  child.prototype = new ctor();
  child.__super__ = parent.prototype;
  return child;
};

const Animal = (function () {
  function Animal() {}
  Animal.kind = `animal ${globalThis.attempt}`;
  Animal.prototype.speak = function () {
    return "...";
  };
  Animal.prototype.walk = function () {
    return `walks ${globalThis.attempt}`;
  };
  return Animal;
})();
if (globalThis.attempt === 1) throw new Error("behind Animal");

const Cat = (function (superClass) {
  extend(Cat, superClass);
  function Cat() {
    return Cat.__super__.constructor.apply(this, arguments);
  }
  Cat.prototype.speak = function () {
    return "meow";
  };
  return Cat;
})(Animal);

if (globalThis.attempt === 2) Cat.prototype.walk = () => "of an early load";
if (globalThis.attempt === 2) throw new Error("behind Cat");
module.exports = Cat;
