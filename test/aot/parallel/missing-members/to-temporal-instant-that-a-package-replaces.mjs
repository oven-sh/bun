// temporal-polyfill lays its own Date.prototype.toTemporalInstant with Object.defineProperties, and the README of @js-temporal/polyfill has a plain store. The realm has the method here, and each store replaces it.
const date = new Date(5);
console.log(String(date.toTemporalInstant()));
Date.prototype.toTemporalInstant ??= function () {
  return "never laid";
};
console.log(String(date.toTemporalInstant()));
const builtIn = Date.prototype.toTemporalInstant;
Object.defineProperties(Date.prototype, {
  toTemporalInstant: {
    value() {
      return "defined by the program: " + this.getTime();
    },
    writable: true,
    configurable: true,
  },
});
console.log(date.toTemporalInstant());
Date.prototype.toTemporalInstant = function toTemporalInstant() {
  return "stored by the program: " + this.getTime();
};
console.log(date.toTemporalInstant());
Date.prototype.toTemporalInstant = builtIn;
console.log(String(date.toTemporalInstant()));
delete Date.prototype.toTemporalInstant;
try {
  date.toTemporalInstant();
} catch (error) {
  console.log(error.constructor.name);
}
