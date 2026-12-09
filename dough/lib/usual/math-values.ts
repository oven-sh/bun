/** What is passed on gets any number of arguments. */
export abstract class Math$values {
  static abs$value(x: number = NaN): number {
    return Math.abs(x);
  }

  static acos$value(x: number = NaN): number {
    return Math.acos(x);
  }

  static acosh$value(x: number = NaN): number {
    return Math.acosh(x);
  }

  static asin$value(x: number = NaN): number {
    return Math.asin(x);
  }

  static asinh$value(x: number = NaN): number {
    return Math.asinh(x);
  }

  static atan$value(x: number = NaN): number {
    return Math.atan(x);
  }

  static atanh$value(x: number = NaN): number {
    return Math.atanh(x);
  }

  static cbrt$value(x: number = NaN): number {
    return Math.cbrt(x);
  }

  static ceil$value(x: number = NaN): number {
    return Math.ceil(x);
  }

  static clz32$value(x: number = NaN): number {
    return Math.clz32(x);
  }

  static cos$value(x: number = NaN): number {
    return Math.cos(x);
  }

  static cosh$value(x: number = NaN): number {
    return Math.cosh(x);
  }

  static exp$value(x: number = NaN): number {
    return Math.exp(x);
  }

  static expm1$value(x: number = NaN): number {
    return Math.expm1(x);
  }

  static floor$value(x: number = NaN): number {
    return Math.floor(x);
  }

  static fround$value(x: number = NaN): number {
    return Math.fround(x);
  }

  static log$value(x: number = NaN): number {
    return Math.log(x);
  }

  static log10$value(x: number = NaN): number {
    return Math.log10(x);
  }

  static log1p$value(x: number = NaN): number {
    return Math.log1p(x);
  }

  static log2$value(x: number = NaN): number {
    return Math.log2(x);
  }

  static round$value(x: number = NaN): number {
    return Math.round(x);
  }

  static sign$value(x: number = NaN): number {
    return Math.sign(x);
  }

  static sin$value(x: number = NaN): number {
    return Math.sin(x);
  }

  static sinh$value(x: number = NaN): number {
    return Math.sinh(x);
  }

  static sqrt$value(x: number = NaN): number {
    return Math.sqrt(x);
  }

  static tan$value(x: number = NaN): number {
    return Math.tan(x);
  }

  static tanh$value(x: number = NaN): number {
    return Math.tanh(x);
  }

  static trunc$value(x: number = NaN): number {
    return Math.trunc(x);
  }

  static atan2$value(a: number = NaN, b: number = NaN): number {
    return Math.atan2(a, b);
  }

  static imul$value(a: number = NaN, b: number = NaN): number {
    return Math.imul(a, b);
  }

  static pow$value(a: number = NaN, b: number = NaN): number {
    return Math.pow(a, b);
  }

  static hypot$value(...all: number[]): number {
    return Math.hypot(...all);
  }

  static max$value(...all: number[]): number {
    return Math.max(...all);
  }

  static min$value(...all: number[]): number {
    return Math.min(...all);
  }
}
