export {};
interface S12 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
}
interface W12 extends S12 {
  extra: number;
}
function make12(k: number): S12 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
  };
}
function backwards12(k: number): S12 {
  return {
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set12(s: S12, v: number): S12 {
  return { ...s, f6: v };
}
function setFirst12(s: S12, v: number): S12 {
  return { f0: v, ...(s as Partial<S12>) } as S12;
}
function wider12(s: S12, v: number): W12 {
  return { ...s, extra: v };
}
function widerInFront12(s: S12, v: number): W12 {
  return { extra: v, ...s };
}
function both12(s: S12, t: S12): S12 {
  return { ...s, ...t };
}
interface S31 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
}
interface W31 extends S31 {
  extra: number;
}
function make31(k: number): S31 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
    f12: 12 + k,
    f13: 13 + k,
    f14: 14 + k,
    f15: 15 + k,
    f16: 16 + k,
    f17: 17 + k,
    f18: 18 + k,
    f19: 19 + k,
    f20: 20 + k,
    f21: 21 + k,
    f22: 22 + k,
    f23: 23 + k,
    f24: 24 + k,
    f25: 25 + k,
    f26: 26 + k,
    f27: 27 + k,
    f28: 28 + k,
    f29: 29 + k,
    f30: 30 + k,
  };
}
function backwards31(k: number): S31 {
  return {
    f30: 30 * k,
    f29: 29 * k,
    f28: 28 * k,
    f27: 27 * k,
    f26: 26 * k,
    f25: 25 * k,
    f24: 24 * k,
    f23: 23 * k,
    f22: 22 * k,
    f21: 21 * k,
    f20: 20 * k,
    f19: 19 * k,
    f18: 18 * k,
    f17: 17 * k,
    f16: 16 * k,
    f15: 15 * k,
    f14: 14 * k,
    f13: 13 * k,
    f12: 12 * k,
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set31(s: S31, v: number): S31 {
  return { ...s, f15: v };
}
function setFirst31(s: S31, v: number): S31 {
  return { f0: v, ...(s as Partial<S31>) } as S31;
}
function wider31(s: S31, v: number): W31 {
  return { ...s, extra: v };
}
function widerInFront31(s: S31, v: number): W31 {
  return { extra: v, ...s };
}
function both31(s: S31, t: S31): S31 {
  return { ...s, ...t };
}
interface S32 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
  f31: number;
}
interface W32 extends S32 {
  extra: number;
}
function make32(k: number): S32 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
    f12: 12 + k,
    f13: 13 + k,
    f14: 14 + k,
    f15: 15 + k,
    f16: 16 + k,
    f17: 17 + k,
    f18: 18 + k,
    f19: 19 + k,
    f20: 20 + k,
    f21: 21 + k,
    f22: 22 + k,
    f23: 23 + k,
    f24: 24 + k,
    f25: 25 + k,
    f26: 26 + k,
    f27: 27 + k,
    f28: 28 + k,
    f29: 29 + k,
    f30: 30 + k,
    f31: 31 + k,
  };
}
function backwards32(k: number): S32 {
  return {
    f31: 31 * k,
    f30: 30 * k,
    f29: 29 * k,
    f28: 28 * k,
    f27: 27 * k,
    f26: 26 * k,
    f25: 25 * k,
    f24: 24 * k,
    f23: 23 * k,
    f22: 22 * k,
    f21: 21 * k,
    f20: 20 * k,
    f19: 19 * k,
    f18: 18 * k,
    f17: 17 * k,
    f16: 16 * k,
    f15: 15 * k,
    f14: 14 * k,
    f13: 13 * k,
    f12: 12 * k,
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set32(s: S32, v: number): S32 {
  return { ...s, f16: v };
}
function setFirst32(s: S32, v: number): S32 {
  return { f0: v, ...(s as Partial<S32>) } as S32;
}
function wider32(s: S32, v: number): W32 {
  return { ...s, extra: v };
}
function widerInFront32(s: S32, v: number): W32 {
  return { extra: v, ...s };
}
function both32(s: S32, t: S32): S32 {
  return { ...s, ...t };
}
interface S33 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
  f31: number;
  f32: number;
}
interface W33 extends S33 {
  extra: number;
}
function make33(k: number): S33 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
    f12: 12 + k,
    f13: 13 + k,
    f14: 14 + k,
    f15: 15 + k,
    f16: 16 + k,
    f17: 17 + k,
    f18: 18 + k,
    f19: 19 + k,
    f20: 20 + k,
    f21: 21 + k,
    f22: 22 + k,
    f23: 23 + k,
    f24: 24 + k,
    f25: 25 + k,
    f26: 26 + k,
    f27: 27 + k,
    f28: 28 + k,
    f29: 29 + k,
    f30: 30 + k,
    f31: 31 + k,
    f32: 32 + k,
  };
}
function backwards33(k: number): S33 {
  return {
    f32: 32 * k,
    f31: 31 * k,
    f30: 30 * k,
    f29: 29 * k,
    f28: 28 * k,
    f27: 27 * k,
    f26: 26 * k,
    f25: 25 * k,
    f24: 24 * k,
    f23: 23 * k,
    f22: 22 * k,
    f21: 21 * k,
    f20: 20 * k,
    f19: 19 * k,
    f18: 18 * k,
    f17: 17 * k,
    f16: 16 * k,
    f15: 15 * k,
    f14: 14 * k,
    f13: 13 * k,
    f12: 12 * k,
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set33(s: S33, v: number): S33 {
  return { ...s, f16: v };
}
function setFirst33(s: S33, v: number): S33 {
  return { f0: v, ...(s as Partial<S33>) } as S33;
}
function wider33(s: S33, v: number): W33 {
  return { ...s, extra: v };
}
function widerInFront33(s: S33, v: number): W33 {
  return { extra: v, ...s };
}
function both33(s: S33, t: S33): S33 {
  return { ...s, ...t };
}
interface S34 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
  f31: number;
  f32: number;
  f33: number;
}
interface W34 extends S34 {
  extra: number;
}
function make34(k: number): S34 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
    f12: 12 + k,
    f13: 13 + k,
    f14: 14 + k,
    f15: 15 + k,
    f16: 16 + k,
    f17: 17 + k,
    f18: 18 + k,
    f19: 19 + k,
    f20: 20 + k,
    f21: 21 + k,
    f22: 22 + k,
    f23: 23 + k,
    f24: 24 + k,
    f25: 25 + k,
    f26: 26 + k,
    f27: 27 + k,
    f28: 28 + k,
    f29: 29 + k,
    f30: 30 + k,
    f31: 31 + k,
    f32: 32 + k,
    f33: 33 + k,
  };
}
function backwards34(k: number): S34 {
  return {
    f33: 33 * k,
    f32: 32 * k,
    f31: 31 * k,
    f30: 30 * k,
    f29: 29 * k,
    f28: 28 * k,
    f27: 27 * k,
    f26: 26 * k,
    f25: 25 * k,
    f24: 24 * k,
    f23: 23 * k,
    f22: 22 * k,
    f21: 21 * k,
    f20: 20 * k,
    f19: 19 * k,
    f18: 18 * k,
    f17: 17 * k,
    f16: 16 * k,
    f15: 15 * k,
    f14: 14 * k,
    f13: 13 * k,
    f12: 12 * k,
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set34(s: S34, v: number): S34 {
  return { ...s, f17: v };
}
function setFirst34(s: S34, v: number): S34 {
  return { f0: v, ...(s as Partial<S34>) } as S34;
}
function wider34(s: S34, v: number): W34 {
  return { ...s, extra: v };
}
function widerInFront34(s: S34, v: number): W34 {
  return { extra: v, ...s };
}
function both34(s: S34, t: S34): S34 {
  return { ...s, ...t };
}
interface S64 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
  f31: number;
  f32: number;
  f33: number;
  f34: number;
  f35: number;
  f36: number;
  f37: number;
  f38: number;
  f39: number;
  f40: number;
  f41: number;
  f42: number;
  f43: number;
  f44: number;
  f45: number;
  f46: number;
  f47: number;
  f48: number;
  f49: number;
  f50: number;
  f51: number;
  f52: number;
  f53: number;
  f54: number;
  f55: number;
  f56: number;
  f57: number;
  f58: number;
  f59: number;
  f60: number;
  f61: number;
  f62: number;
  f63: number;
}
interface W64 extends S64 {
  extra: number;
}
function make64(k: number): S64 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
    f12: 12 + k,
    f13: 13 + k,
    f14: 14 + k,
    f15: 15 + k,
    f16: 16 + k,
    f17: 17 + k,
    f18: 18 + k,
    f19: 19 + k,
    f20: 20 + k,
    f21: 21 + k,
    f22: 22 + k,
    f23: 23 + k,
    f24: 24 + k,
    f25: 25 + k,
    f26: 26 + k,
    f27: 27 + k,
    f28: 28 + k,
    f29: 29 + k,
    f30: 30 + k,
    f31: 31 + k,
    f32: 32 + k,
    f33: 33 + k,
    f34: 34 + k,
    f35: 35 + k,
    f36: 36 + k,
    f37: 37 + k,
    f38: 38 + k,
    f39: 39 + k,
    f40: 40 + k,
    f41: 41 + k,
    f42: 42 + k,
    f43: 43 + k,
    f44: 44 + k,
    f45: 45 + k,
    f46: 46 + k,
    f47: 47 + k,
    f48: 48 + k,
    f49: 49 + k,
    f50: 50 + k,
    f51: 51 + k,
    f52: 52 + k,
    f53: 53 + k,
    f54: 54 + k,
    f55: 55 + k,
    f56: 56 + k,
    f57: 57 + k,
    f58: 58 + k,
    f59: 59 + k,
    f60: 60 + k,
    f61: 61 + k,
    f62: 62 + k,
    f63: 63 + k,
  };
}
function backwards64(k: number): S64 {
  return {
    f63: 63 * k,
    f62: 62 * k,
    f61: 61 * k,
    f60: 60 * k,
    f59: 59 * k,
    f58: 58 * k,
    f57: 57 * k,
    f56: 56 * k,
    f55: 55 * k,
    f54: 54 * k,
    f53: 53 * k,
    f52: 52 * k,
    f51: 51 * k,
    f50: 50 * k,
    f49: 49 * k,
    f48: 48 * k,
    f47: 47 * k,
    f46: 46 * k,
    f45: 45 * k,
    f44: 44 * k,
    f43: 43 * k,
    f42: 42 * k,
    f41: 41 * k,
    f40: 40 * k,
    f39: 39 * k,
    f38: 38 * k,
    f37: 37 * k,
    f36: 36 * k,
    f35: 35 * k,
    f34: 34 * k,
    f33: 33 * k,
    f32: 32 * k,
    f31: 31 * k,
    f30: 30 * k,
    f29: 29 * k,
    f28: 28 * k,
    f27: 27 * k,
    f26: 26 * k,
    f25: 25 * k,
    f24: 24 * k,
    f23: 23 * k,
    f22: 22 * k,
    f21: 21 * k,
    f20: 20 * k,
    f19: 19 * k,
    f18: 18 * k,
    f17: 17 * k,
    f16: 16 * k,
    f15: 15 * k,
    f14: 14 * k,
    f13: 13 * k,
    f12: 12 * k,
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set64(s: S64, v: number): S64 {
  return { ...s, f32: v };
}
function setFirst64(s: S64, v: number): S64 {
  return { f0: v, ...(s as Partial<S64>) } as S64;
}
function wider64(s: S64, v: number): W64 {
  return { ...s, extra: v };
}
function widerInFront64(s: S64, v: number): W64 {
  return { extra: v, ...s };
}
function both64(s: S64, t: S64): S64 {
  return { ...s, ...t };
}
interface S65 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
  f31: number;
  f32: number;
  f33: number;
  f34: number;
  f35: number;
  f36: number;
  f37: number;
  f38: number;
  f39: number;
  f40: number;
  f41: number;
  f42: number;
  f43: number;
  f44: number;
  f45: number;
  f46: number;
  f47: number;
  f48: number;
  f49: number;
  f50: number;
  f51: number;
  f52: number;
  f53: number;
  f54: number;
  f55: number;
  f56: number;
  f57: number;
  f58: number;
  f59: number;
  f60: number;
  f61: number;
  f62: number;
  f63: number;
  f64: number;
}
interface W65 extends S65 {
  extra: number;
}
function make65(k: number): S65 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
    f12: 12 + k,
    f13: 13 + k,
    f14: 14 + k,
    f15: 15 + k,
    f16: 16 + k,
    f17: 17 + k,
    f18: 18 + k,
    f19: 19 + k,
    f20: 20 + k,
    f21: 21 + k,
    f22: 22 + k,
    f23: 23 + k,
    f24: 24 + k,
    f25: 25 + k,
    f26: 26 + k,
    f27: 27 + k,
    f28: 28 + k,
    f29: 29 + k,
    f30: 30 + k,
    f31: 31 + k,
    f32: 32 + k,
    f33: 33 + k,
    f34: 34 + k,
    f35: 35 + k,
    f36: 36 + k,
    f37: 37 + k,
    f38: 38 + k,
    f39: 39 + k,
    f40: 40 + k,
    f41: 41 + k,
    f42: 42 + k,
    f43: 43 + k,
    f44: 44 + k,
    f45: 45 + k,
    f46: 46 + k,
    f47: 47 + k,
    f48: 48 + k,
    f49: 49 + k,
    f50: 50 + k,
    f51: 51 + k,
    f52: 52 + k,
    f53: 53 + k,
    f54: 54 + k,
    f55: 55 + k,
    f56: 56 + k,
    f57: 57 + k,
    f58: 58 + k,
    f59: 59 + k,
    f60: 60 + k,
    f61: 61 + k,
    f62: 62 + k,
    f63: 63 + k,
    f64: 64 + k,
  };
}
function backwards65(k: number): S65 {
  return {
    f64: 64 * k,
    f63: 63 * k,
    f62: 62 * k,
    f61: 61 * k,
    f60: 60 * k,
    f59: 59 * k,
    f58: 58 * k,
    f57: 57 * k,
    f56: 56 * k,
    f55: 55 * k,
    f54: 54 * k,
    f53: 53 * k,
    f52: 52 * k,
    f51: 51 * k,
    f50: 50 * k,
    f49: 49 * k,
    f48: 48 * k,
    f47: 47 * k,
    f46: 46 * k,
    f45: 45 * k,
    f44: 44 * k,
    f43: 43 * k,
    f42: 42 * k,
    f41: 41 * k,
    f40: 40 * k,
    f39: 39 * k,
    f38: 38 * k,
    f37: 37 * k,
    f36: 36 * k,
    f35: 35 * k,
    f34: 34 * k,
    f33: 33 * k,
    f32: 32 * k,
    f31: 31 * k,
    f30: 30 * k,
    f29: 29 * k,
    f28: 28 * k,
    f27: 27 * k,
    f26: 26 * k,
    f25: 25 * k,
    f24: 24 * k,
    f23: 23 * k,
    f22: 22 * k,
    f21: 21 * k,
    f20: 20 * k,
    f19: 19 * k,
    f18: 18 * k,
    f17: 17 * k,
    f16: 16 * k,
    f15: 15 * k,
    f14: 14 * k,
    f13: 13 * k,
    f12: 12 * k,
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set65(s: S65, v: number): S65 {
  return { ...s, f32: v };
}
function setFirst65(s: S65, v: number): S65 {
  return { f0: v, ...(s as Partial<S65>) } as S65;
}
function wider65(s: S65, v: number): W65 {
  return { ...s, extra: v };
}
function widerInFront65(s: S65, v: number): W65 {
  return { extra: v, ...s };
}
function both65(s: S65, t: S65): S65 {
  return { ...s, ...t };
}
interface S200 {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
  f31: number;
  f32: number;
  f33: number;
  f34: number;
  f35: number;
  f36: number;
  f37: number;
  f38: number;
  f39: number;
  f40: number;
  f41: number;
  f42: number;
  f43: number;
  f44: number;
  f45: number;
  f46: number;
  f47: number;
  f48: number;
  f49: number;
  f50: number;
  f51: number;
  f52: number;
  f53: number;
  f54: number;
  f55: number;
  f56: number;
  f57: number;
  f58: number;
  f59: number;
  f60: number;
  f61: number;
  f62: number;
  f63: number;
  f64: number;
  f65: number;
  f66: number;
  f67: number;
  f68: number;
  f69: number;
  f70: number;
  f71: number;
  f72: number;
  f73: number;
  f74: number;
  f75: number;
  f76: number;
  f77: number;
  f78: number;
  f79: number;
  f80: number;
  f81: number;
  f82: number;
  f83: number;
  f84: number;
  f85: number;
  f86: number;
  f87: number;
  f88: number;
  f89: number;
  f90: number;
  f91: number;
  f92: number;
  f93: number;
  f94: number;
  f95: number;
  f96: number;
  f97: number;
  f98: number;
  f99: number;
  f100: number;
  f101: number;
  f102: number;
  f103: number;
  f104: number;
  f105: number;
  f106: number;
  f107: number;
  f108: number;
  f109: number;
  f110: number;
  f111: number;
  f112: number;
  f113: number;
  f114: number;
  f115: number;
  f116: number;
  f117: number;
  f118: number;
  f119: number;
  f120: number;
  f121: number;
  f122: number;
  f123: number;
  f124: number;
  f125: number;
  f126: number;
  f127: number;
  f128: number;
  f129: number;
  f130: number;
  f131: number;
  f132: number;
  f133: number;
  f134: number;
  f135: number;
  f136: number;
  f137: number;
  f138: number;
  f139: number;
  f140: number;
  f141: number;
  f142: number;
  f143: number;
  f144: number;
  f145: number;
  f146: number;
  f147: number;
  f148: number;
  f149: number;
  f150: number;
  f151: number;
  f152: number;
  f153: number;
  f154: number;
  f155: number;
  f156: number;
  f157: number;
  f158: number;
  f159: number;
  f160: number;
  f161: number;
  f162: number;
  f163: number;
  f164: number;
  f165: number;
  f166: number;
  f167: number;
  f168: number;
  f169: number;
  f170: number;
  f171: number;
  f172: number;
  f173: number;
  f174: number;
  f175: number;
  f176: number;
  f177: number;
  f178: number;
  f179: number;
  f180: number;
  f181: number;
  f182: number;
  f183: number;
  f184: number;
  f185: number;
  f186: number;
  f187: number;
  f188: number;
  f189: number;
  f190: number;
  f191: number;
  f192: number;
  f193: number;
  f194: number;
  f195: number;
  f196: number;
  f197: number;
  f198: number;
  f199: number;
}
interface W200 extends S200 {
  extra: number;
}
function make200(k: number): S200 {
  return {
    f0: 0 + k,
    f1: 1 + k,
    f2: 2 + k,
    f3: 3 + k,
    f4: 4 + k,
    f5: 5 + k,
    f6: 6 + k,
    f7: 7 + k,
    f8: 8 + k,
    f9: 9 + k,
    f10: 10 + k,
    f11: 11 + k,
    f12: 12 + k,
    f13: 13 + k,
    f14: 14 + k,
    f15: 15 + k,
    f16: 16 + k,
    f17: 17 + k,
    f18: 18 + k,
    f19: 19 + k,
    f20: 20 + k,
    f21: 21 + k,
    f22: 22 + k,
    f23: 23 + k,
    f24: 24 + k,
    f25: 25 + k,
    f26: 26 + k,
    f27: 27 + k,
    f28: 28 + k,
    f29: 29 + k,
    f30: 30 + k,
    f31: 31 + k,
    f32: 32 + k,
    f33: 33 + k,
    f34: 34 + k,
    f35: 35 + k,
    f36: 36 + k,
    f37: 37 + k,
    f38: 38 + k,
    f39: 39 + k,
    f40: 40 + k,
    f41: 41 + k,
    f42: 42 + k,
    f43: 43 + k,
    f44: 44 + k,
    f45: 45 + k,
    f46: 46 + k,
    f47: 47 + k,
    f48: 48 + k,
    f49: 49 + k,
    f50: 50 + k,
    f51: 51 + k,
    f52: 52 + k,
    f53: 53 + k,
    f54: 54 + k,
    f55: 55 + k,
    f56: 56 + k,
    f57: 57 + k,
    f58: 58 + k,
    f59: 59 + k,
    f60: 60 + k,
    f61: 61 + k,
    f62: 62 + k,
    f63: 63 + k,
    f64: 64 + k,
    f65: 65 + k,
    f66: 66 + k,
    f67: 67 + k,
    f68: 68 + k,
    f69: 69 + k,
    f70: 70 + k,
    f71: 71 + k,
    f72: 72 + k,
    f73: 73 + k,
    f74: 74 + k,
    f75: 75 + k,
    f76: 76 + k,
    f77: 77 + k,
    f78: 78 + k,
    f79: 79 + k,
    f80: 80 + k,
    f81: 81 + k,
    f82: 82 + k,
    f83: 83 + k,
    f84: 84 + k,
    f85: 85 + k,
    f86: 86 + k,
    f87: 87 + k,
    f88: 88 + k,
    f89: 89 + k,
    f90: 90 + k,
    f91: 91 + k,
    f92: 92 + k,
    f93: 93 + k,
    f94: 94 + k,
    f95: 95 + k,
    f96: 96 + k,
    f97: 97 + k,
    f98: 98 + k,
    f99: 99 + k,
    f100: 100 + k,
    f101: 101 + k,
    f102: 102 + k,
    f103: 103 + k,
    f104: 104 + k,
    f105: 105 + k,
    f106: 106 + k,
    f107: 107 + k,
    f108: 108 + k,
    f109: 109 + k,
    f110: 110 + k,
    f111: 111 + k,
    f112: 112 + k,
    f113: 113 + k,
    f114: 114 + k,
    f115: 115 + k,
    f116: 116 + k,
    f117: 117 + k,
    f118: 118 + k,
    f119: 119 + k,
    f120: 120 + k,
    f121: 121 + k,
    f122: 122 + k,
    f123: 123 + k,
    f124: 124 + k,
    f125: 125 + k,
    f126: 126 + k,
    f127: 127 + k,
    f128: 128 + k,
    f129: 129 + k,
    f130: 130 + k,
    f131: 131 + k,
    f132: 132 + k,
    f133: 133 + k,
    f134: 134 + k,
    f135: 135 + k,
    f136: 136 + k,
    f137: 137 + k,
    f138: 138 + k,
    f139: 139 + k,
    f140: 140 + k,
    f141: 141 + k,
    f142: 142 + k,
    f143: 143 + k,
    f144: 144 + k,
    f145: 145 + k,
    f146: 146 + k,
    f147: 147 + k,
    f148: 148 + k,
    f149: 149 + k,
    f150: 150 + k,
    f151: 151 + k,
    f152: 152 + k,
    f153: 153 + k,
    f154: 154 + k,
    f155: 155 + k,
    f156: 156 + k,
    f157: 157 + k,
    f158: 158 + k,
    f159: 159 + k,
    f160: 160 + k,
    f161: 161 + k,
    f162: 162 + k,
    f163: 163 + k,
    f164: 164 + k,
    f165: 165 + k,
    f166: 166 + k,
    f167: 167 + k,
    f168: 168 + k,
    f169: 169 + k,
    f170: 170 + k,
    f171: 171 + k,
    f172: 172 + k,
    f173: 173 + k,
    f174: 174 + k,
    f175: 175 + k,
    f176: 176 + k,
    f177: 177 + k,
    f178: 178 + k,
    f179: 179 + k,
    f180: 180 + k,
    f181: 181 + k,
    f182: 182 + k,
    f183: 183 + k,
    f184: 184 + k,
    f185: 185 + k,
    f186: 186 + k,
    f187: 187 + k,
    f188: 188 + k,
    f189: 189 + k,
    f190: 190 + k,
    f191: 191 + k,
    f192: 192 + k,
    f193: 193 + k,
    f194: 194 + k,
    f195: 195 + k,
    f196: 196 + k,
    f197: 197 + k,
    f198: 198 + k,
    f199: 199 + k,
  };
}
function backwards200(k: number): S200 {
  return {
    f199: 199 * k,
    f198: 198 * k,
    f197: 197 * k,
    f196: 196 * k,
    f195: 195 * k,
    f194: 194 * k,
    f193: 193 * k,
    f192: 192 * k,
    f191: 191 * k,
    f190: 190 * k,
    f189: 189 * k,
    f188: 188 * k,
    f187: 187 * k,
    f186: 186 * k,
    f185: 185 * k,
    f184: 184 * k,
    f183: 183 * k,
    f182: 182 * k,
    f181: 181 * k,
    f180: 180 * k,
    f179: 179 * k,
    f178: 178 * k,
    f177: 177 * k,
    f176: 176 * k,
    f175: 175 * k,
    f174: 174 * k,
    f173: 173 * k,
    f172: 172 * k,
    f171: 171 * k,
    f170: 170 * k,
    f169: 169 * k,
    f168: 168 * k,
    f167: 167 * k,
    f166: 166 * k,
    f165: 165 * k,
    f164: 164 * k,
    f163: 163 * k,
    f162: 162 * k,
    f161: 161 * k,
    f160: 160 * k,
    f159: 159 * k,
    f158: 158 * k,
    f157: 157 * k,
    f156: 156 * k,
    f155: 155 * k,
    f154: 154 * k,
    f153: 153 * k,
    f152: 152 * k,
    f151: 151 * k,
    f150: 150 * k,
    f149: 149 * k,
    f148: 148 * k,
    f147: 147 * k,
    f146: 146 * k,
    f145: 145 * k,
    f144: 144 * k,
    f143: 143 * k,
    f142: 142 * k,
    f141: 141 * k,
    f140: 140 * k,
    f139: 139 * k,
    f138: 138 * k,
    f137: 137 * k,
    f136: 136 * k,
    f135: 135 * k,
    f134: 134 * k,
    f133: 133 * k,
    f132: 132 * k,
    f131: 131 * k,
    f130: 130 * k,
    f129: 129 * k,
    f128: 128 * k,
    f127: 127 * k,
    f126: 126 * k,
    f125: 125 * k,
    f124: 124 * k,
    f123: 123 * k,
    f122: 122 * k,
    f121: 121 * k,
    f120: 120 * k,
    f119: 119 * k,
    f118: 118 * k,
    f117: 117 * k,
    f116: 116 * k,
    f115: 115 * k,
    f114: 114 * k,
    f113: 113 * k,
    f112: 112 * k,
    f111: 111 * k,
    f110: 110 * k,
    f109: 109 * k,
    f108: 108 * k,
    f107: 107 * k,
    f106: 106 * k,
    f105: 105 * k,
    f104: 104 * k,
    f103: 103 * k,
    f102: 102 * k,
    f101: 101 * k,
    f100: 100 * k,
    f99: 99 * k,
    f98: 98 * k,
    f97: 97 * k,
    f96: 96 * k,
    f95: 95 * k,
    f94: 94 * k,
    f93: 93 * k,
    f92: 92 * k,
    f91: 91 * k,
    f90: 90 * k,
    f89: 89 * k,
    f88: 88 * k,
    f87: 87 * k,
    f86: 86 * k,
    f85: 85 * k,
    f84: 84 * k,
    f83: 83 * k,
    f82: 82 * k,
    f81: 81 * k,
    f80: 80 * k,
    f79: 79 * k,
    f78: 78 * k,
    f77: 77 * k,
    f76: 76 * k,
    f75: 75 * k,
    f74: 74 * k,
    f73: 73 * k,
    f72: 72 * k,
    f71: 71 * k,
    f70: 70 * k,
    f69: 69 * k,
    f68: 68 * k,
    f67: 67 * k,
    f66: 66 * k,
    f65: 65 * k,
    f64: 64 * k,
    f63: 63 * k,
    f62: 62 * k,
    f61: 61 * k,
    f60: 60 * k,
    f59: 59 * k,
    f58: 58 * k,
    f57: 57 * k,
    f56: 56 * k,
    f55: 55 * k,
    f54: 54 * k,
    f53: 53 * k,
    f52: 52 * k,
    f51: 51 * k,
    f50: 50 * k,
    f49: 49 * k,
    f48: 48 * k,
    f47: 47 * k,
    f46: 46 * k,
    f45: 45 * k,
    f44: 44 * k,
    f43: 43 * k,
    f42: 42 * k,
    f41: 41 * k,
    f40: 40 * k,
    f39: 39 * k,
    f38: 38 * k,
    f37: 37 * k,
    f36: 36 * k,
    f35: 35 * k,
    f34: 34 * k,
    f33: 33 * k,
    f32: 32 * k,
    f31: 31 * k,
    f30: 30 * k,
    f29: 29 * k,
    f28: 28 * k,
    f27: 27 * k,
    f26: 26 * k,
    f25: 25 * k,
    f24: 24 * k,
    f23: 23 * k,
    f22: 22 * k,
    f21: 21 * k,
    f20: 20 * k,
    f19: 19 * k,
    f18: 18 * k,
    f17: 17 * k,
    f16: 16 * k,
    f15: 15 * k,
    f14: 14 * k,
    f13: 13 * k,
    f12: 12 * k,
    f11: 11 * k,
    f10: 10 * k,
    f9: 9 * k,
    f8: 8 * k,
    f7: 7 * k,
    f6: 6 * k,
    f5: 5 * k,
    f4: 4 * k,
    f3: 3 * k,
    f2: 2 * k,
    f1: 1 * k,
    f0: 0 * k,
  };
}
function set200(s: S200, v: number): S200 {
  return { ...s, f100: v };
}
function setFirst200(s: S200, v: number): S200 {
  return { f0: v, ...(s as Partial<S200>) } as S200;
}
function wider200(s: S200, v: number): W200 {
  return { ...s, extra: v };
}
function widerInFront200(s: S200, v: number): W200 {
  return { extra: v, ...s };
}
function both200(s: S200, t: S200): S200 {
  return { ...s, ...t };
}
function tell(o: object): string {
  return Object.keys(o).join() + " " + JSON.stringify(o);
}
const through: Record<string, Function> = {
  set12,
  setFirst12,
  wider12,
  widerInFront12,
  both12,
  set31,
  setFirst31,
  wider31,
  widerInFront31,
  both31,
  set32,
  setFirst32,
  wider32,
  widerInFront32,
  both32,
  set33,
  setFirst33,
  wider33,
  widerInFront33,
  both33,
  set34,
  setFirst34,
  wider34,
  widerInFront34,
  both34,
  set64,
  setFirst64,
  wider64,
  widerInFront64,
  both64,
  set65,
  setFirst65,
  wider65,
  widerInFront65,
  both65,
  set200,
  setFirst200,
  wider200,
  widerInFront200,
  both200,
};
const names: string[] = JSON.parse(JSON.stringify(Object.keys(through)));
for (let turn = 0; turn < 4; turn++) {
  {
    const s = make12(turn),
      b = backwards12(turn + 1),
      parsed: S12 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S12;
    const frozen = Object.freeze(make12(9)),
      more = Object.assign(make12(3), { beside: 1 }),
      gone = make12(4);
    delete (gone as Partial<S12>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "12") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
  {
    const s = make31(turn),
      b = backwards31(turn + 1),
      parsed: S31 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S31;
    const frozen = Object.freeze(make31(9)),
      more = Object.assign(make31(3), { beside: 1 }),
      gone = make31(4);
    delete (gone as Partial<S31>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "31") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
  {
    const s = make32(turn),
      b = backwards32(turn + 1),
      parsed: S32 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S32;
    const frozen = Object.freeze(make32(9)),
      more = Object.assign(make32(3), { beside: 1 }),
      gone = make32(4);
    delete (gone as Partial<S32>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "32") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
  {
    const s = make33(turn),
      b = backwards33(turn + 1),
      parsed: S33 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S33;
    const frozen = Object.freeze(make33(9)),
      more = Object.assign(make33(3), { beside: 1 }),
      gone = make33(4);
    delete (gone as Partial<S33>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "33") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
  {
    const s = make34(turn),
      b = backwards34(turn + 1),
      parsed: S34 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S34;
    const frozen = Object.freeze(make34(9)),
      more = Object.assign(make34(3), { beside: 1 }),
      gone = make34(4);
    delete (gone as Partial<S34>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "34") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
  {
    const s = make64(turn),
      b = backwards64(turn + 1),
      parsed: S64 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S64;
    const frozen = Object.freeze(make64(9)),
      more = Object.assign(make64(3), { beside: 1 }),
      gone = make64(4);
    delete (gone as Partial<S64>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "64") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
  {
    const s = make65(turn),
      b = backwards65(turn + 1),
      parsed: S65 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S65;
    const frozen = Object.freeze(make65(9)),
      more = Object.assign(make65(3), { beside: 1 }),
      gone = make65(4);
    delete (gone as Partial<S65>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "65") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
  {
    const s = make200(turn),
      b = backwards200(turn + 1),
      parsed: S200 = JSON.parse(JSON.stringify(s)),
      fewer = JSON.parse('{"f1":5,"other":6}') as S200;
    const frozen = Object.freeze(make200(9)),
      more = Object.assign(make200(3), { beside: 1 }),
      gone = make200(4);
    delete (gone as Partial<S200>).f1;
    for (const source of [s, b, parsed, fewer, frozen, more, gone])
      for (const name of names)
        if (name.replace(/^\D+/, "") === "200") {
          const made = name.startsWith("both") ? through[name](source, b) : through[name](source, turn * 10);
          console.log(name, tell(made), Object.isFrozen(made));
          made.f0 = -1;
          console.log(source.f0, made.f0);
        }
  }
}
