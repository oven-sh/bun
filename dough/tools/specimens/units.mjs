// Units of weight and length used on seed packets. Imported by module.mjs.

export const GRAM = 1;
export const KILOGRAM = 1000 * GRAM;
export const OUNCE = 28.35 * GRAM,
  POUND = 16 * OUNCE;

export const factors = { g: GRAM, kg: KILOGRAM, oz: OUNCE, lb: POUND };

export let conversions = 0;

export function convert(amount, from, to) {
  if (!(from in factors) || !(to in factors)) {
    throw new RangeError(`Cannot convert ${from} to ${to}`);
  }
  conversions += 1;
  return (amount * factors[from]) / factors[to];
}

export function neverImported() {
  return "a bundler may drop this function";
}

export default class Quantity {
  constructor(amount, unit = "g") {
    this.amount = amount;
    this.unit = unit;
  }

  to(unit) {
    return new Quantity(convert(this.amount, this.unit, unit), unit);
  }

  plus(other) {
    return new Quantity(this.amount + other.to(this.unit).amount, this.unit);
  }

  toString() {
    return `${this.amount.toFixed(1)} ${this.unit}`;
  }
}
