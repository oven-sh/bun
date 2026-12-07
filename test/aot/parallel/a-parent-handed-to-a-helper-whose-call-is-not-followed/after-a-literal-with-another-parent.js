(() => {
  function extend(heir, parent) {
    function Link() {
      this.constructor = heir;
    }
    Link.prototype = parent.prototype;
    heir.prototype = new Link();
  }
  function Other(value) {
    this.value = value;
  }
  class Parent {
    describe() {
      return "parent " + this.value;
    }
  }
  function Heir(value) {
    this.value = value;
  }
  Heir.prototype = { __proto__: Other.prototype, count: 4 };
  extend(Heir, Parent);
  const heir = new Heir(2);
  console.log(heir.describe?.(), heir instanceof Parent, heir.constructor === Heir);
})();
