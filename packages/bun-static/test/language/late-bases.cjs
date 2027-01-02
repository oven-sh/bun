// A class is not made ahead of the statements that change its base or its keys.
function Top() {}
Top.prototype.name = () => "top";
function Assigned() {}
function Passed() {}
const inherit = (C, Base) => (C.prototype = Object.create(Base.prototype));
console.log(process.argv.length > 0);
Assigned.prototype = Object.create(Top.prototype);
inherit(Passed, Top);
Symbol.observable ??= Symbol("observable");
globalThis.Date = class extends Date {
  static now = () => 5;
};
class First extends Assigned {}
class Second extends Passed {}
class Third extends Date {}
class Fourth {
  [Symbol.observable]() {
    return 4;
  }
}
console.log(new First().name(), new Second().name(), Third.now(), new Fourth()[Symbol.observable]());
