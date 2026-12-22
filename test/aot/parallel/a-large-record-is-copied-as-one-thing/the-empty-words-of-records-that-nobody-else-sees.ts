export {};
interface R30 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
}
function full30(i: number): R30 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
  };
}
function born30(i: number): R30 {
  return { a: i };
}
function bornWithLast30(i: number): R30 {
  return { a: i, f29: i + 1 };
}
function bornWithMiddle30(i: number): R30 {
  return { f15: i + 2, a: i };
}
function inLoop30(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum30({ a: i, f0: i }) + "|";
  return said;
}
function sum30(o: R30): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  return absent + ":" + sum;
}
interface R31 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
}
function full31(i: number): R31 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
  };
}
function born31(i: number): R31 {
  return { a: i };
}
function bornWithLast31(i: number): R31 {
  return { a: i, f30: i + 1 };
}
function bornWithMiddle31(i: number): R31 {
  return { f15: i + 2, a: i };
}
function inLoop31(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum31({ a: i, f0: i }) + "|";
  return said;
}
function sum31(o: R31): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  return absent + ":" + sum;
}
interface R32 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
}
function full32(i: number): R32 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
  };
}
function born32(i: number): R32 {
  return { a: i };
}
function bornWithLast32(i: number): R32 {
  return { a: i, f31: i + 1 };
}
function bornWithMiddle32(i: number): R32 {
  return { f16: i + 2, a: i };
}
function inLoop32(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum32({ a: i, f0: i }) + "|";
  return said;
}
function sum32(o: R32): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  return absent + ":" + sum;
}
interface R33 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
}
function full33(i: number): R33 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
  };
}
function born33(i: number): R33 {
  return { a: i };
}
function bornWithLast33(i: number): R33 {
  return { a: i, f32: i + 1 };
}
function bornWithMiddle33(i: number): R33 {
  return { f16: i + 2, a: i };
}
function inLoop33(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum33({ a: i, f0: i }) + "|";
  return said;
}
function sum33(o: R33): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  return absent + ":" + sum;
}
interface R34 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
}
function full34(i: number): R34 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
  };
}
function born34(i: number): R34 {
  return { a: i };
}
function bornWithLast34(i: number): R34 {
  return { a: i, f33: i + 1 };
}
function bornWithMiddle34(i: number): R34 {
  return { f17: i + 2, a: i };
}
function inLoop34(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum34({ a: i, f0: i }) + "|";
  return said;
}
function sum34(o: R34): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  return absent + ":" + sum;
}
interface R35 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
}
function full35(i: number): R35 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
  };
}
function born35(i: number): R35 {
  return { a: i };
}
function bornWithLast35(i: number): R35 {
  return { a: i, f34: i + 1 };
}
function bornWithMiddle35(i: number): R35 {
  return { f17: i + 2, a: i };
}
function inLoop35(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum35({ a: i, f0: i }) + "|";
  return said;
}
function sum35(o: R35): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  return absent + ":" + sum;
}
interface R36 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
}
function full36(i: number): R36 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
  };
}
function born36(i: number): R36 {
  return { a: i };
}
function bornWithLast36(i: number): R36 {
  return { a: i, f35: i + 1 };
}
function bornWithMiddle36(i: number): R36 {
  return { f18: i + 2, a: i };
}
function inLoop36(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum36({ a: i, f0: i }) + "|";
  return said;
}
function sum36(o: R36): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  return absent + ":" + sum;
}
interface R39 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
}
function full39(i: number): R39 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
  };
}
function born39(i: number): R39 {
  return { a: i };
}
function bornWithLast39(i: number): R39 {
  return { a: i, f38: i + 1 };
}
function bornWithMiddle39(i: number): R39 {
  return { f19: i + 2, a: i };
}
function inLoop39(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum39({ a: i, f0: i }) + "|";
  return said;
}
function sum39(o: R39): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  return absent + ":" + sum;
}
interface R40 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
}
function full40(i: number): R40 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
  };
}
function born40(i: number): R40 {
  return { a: i };
}
function bornWithLast40(i: number): R40 {
  return { a: i, f39: i + 1 };
}
function bornWithMiddle40(i: number): R40 {
  return { f20: i + 2, a: i };
}
function inLoop40(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum40({ a: i, f0: i }) + "|";
  return said;
}
function sum40(o: R40): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  return absent + ":" + sum;
}
interface R41 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
}
function full41(i: number): R41 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
  };
}
function born41(i: number): R41 {
  return { a: i };
}
function bornWithLast41(i: number): R41 {
  return { a: i, f40: i + 1 };
}
function bornWithMiddle41(i: number): R41 {
  return { f20: i + 2, a: i };
}
function inLoop41(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum41({ a: i, f0: i }) + "|";
  return said;
}
function sum41(o: R41): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  return absent + ":" + sum;
}
interface R47 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
}
function full47(i: number): R47 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
  };
}
function born47(i: number): R47 {
  return { a: i };
}
function bornWithLast47(i: number): R47 {
  return { a: i, f46: i + 1 };
}
function bornWithMiddle47(i: number): R47 {
  return { f23: i + 2, a: i };
}
function inLoop47(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum47({ a: i, f0: i }) + "|";
  return said;
}
function sum47(o: R47): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  return absent + ":" + sum;
}
interface R48 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
}
function full48(i: number): R48 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
  };
}
function born48(i: number): R48 {
  return { a: i };
}
function bornWithLast48(i: number): R48 {
  return { a: i, f47: i + 1 };
}
function bornWithMiddle48(i: number): R48 {
  return { f24: i + 2, a: i };
}
function inLoop48(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum48({ a: i, f0: i }) + "|";
  return said;
}
function sum48(o: R48): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  return absent + ":" + sum;
}
interface R49 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
  f48?: number;
}
function full49(i: number): R49 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
  };
}
function born49(i: number): R49 {
  return { a: i };
}
function bornWithLast49(i: number): R49 {
  return { a: i, f48: i + 1 };
}
function bornWithMiddle49(i: number): R49 {
  return { f24: i + 2, a: i };
}
function inLoop49(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum49({ a: i, f0: i }) + "|";
  return said;
}
function sum49(o: R49): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  if (o.f48 === undefined) absent++;
  else sum += o.f48;
  return absent + ":" + sum;
}
interface R63 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
  f48?: number;
  f49?: number;
  f50?: number;
  f51?: number;
  f52?: number;
  f53?: number;
  f54?: number;
  f55?: number;
  f56?: number;
  f57?: number;
  f58?: number;
  f59?: number;
  f60?: number;
  f61?: number;
  f62?: number;
}
function full63(i: number): R63 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
    f49: i + 49,
    f50: i + 50,
    f51: i + 51,
    f52: i + 52,
    f53: i + 53,
    f54: i + 54,
    f55: i + 55,
    f56: i + 56,
    f57: i + 57,
    f58: i + 58,
    f59: i + 59,
    f60: i + 60,
    f61: i + 61,
    f62: i + 62,
  };
}
function born63(i: number): R63 {
  return { a: i };
}
function bornWithLast63(i: number): R63 {
  return { a: i, f62: i + 1 };
}
function bornWithMiddle63(i: number): R63 {
  return { f31: i + 2, a: i };
}
function inLoop63(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum63({ a: i, f0: i }) + "|";
  return said;
}
function sum63(o: R63): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  if (o.f48 === undefined) absent++;
  else sum += o.f48;
  if (o.f49 === undefined) absent++;
  else sum += o.f49;
  if (o.f50 === undefined) absent++;
  else sum += o.f50;
  if (o.f51 === undefined) absent++;
  else sum += o.f51;
  if (o.f52 === undefined) absent++;
  else sum += o.f52;
  if (o.f53 === undefined) absent++;
  else sum += o.f53;
  if (o.f54 === undefined) absent++;
  else sum += o.f54;
  if (o.f55 === undefined) absent++;
  else sum += o.f55;
  if (o.f56 === undefined) absent++;
  else sum += o.f56;
  if (o.f57 === undefined) absent++;
  else sum += o.f57;
  if (o.f58 === undefined) absent++;
  else sum += o.f58;
  if (o.f59 === undefined) absent++;
  else sum += o.f59;
  if (o.f60 === undefined) absent++;
  else sum += o.f60;
  if (o.f61 === undefined) absent++;
  else sum += o.f61;
  if (o.f62 === undefined) absent++;
  else sum += o.f62;
  return absent + ":" + sum;
}
interface R64 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
  f48?: number;
  f49?: number;
  f50?: number;
  f51?: number;
  f52?: number;
  f53?: number;
  f54?: number;
  f55?: number;
  f56?: number;
  f57?: number;
  f58?: number;
  f59?: number;
  f60?: number;
  f61?: number;
  f62?: number;
  f63?: number;
}
function full64(i: number): R64 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
    f49: i + 49,
    f50: i + 50,
    f51: i + 51,
    f52: i + 52,
    f53: i + 53,
    f54: i + 54,
    f55: i + 55,
    f56: i + 56,
    f57: i + 57,
    f58: i + 58,
    f59: i + 59,
    f60: i + 60,
    f61: i + 61,
    f62: i + 62,
    f63: i + 63,
  };
}
function born64(i: number): R64 {
  return { a: i };
}
function bornWithLast64(i: number): R64 {
  return { a: i, f63: i + 1 };
}
function bornWithMiddle64(i: number): R64 {
  return { f32: i + 2, a: i };
}
function inLoop64(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum64({ a: i, f0: i }) + "|";
  return said;
}
function sum64(o: R64): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  if (o.f48 === undefined) absent++;
  else sum += o.f48;
  if (o.f49 === undefined) absent++;
  else sum += o.f49;
  if (o.f50 === undefined) absent++;
  else sum += o.f50;
  if (o.f51 === undefined) absent++;
  else sum += o.f51;
  if (o.f52 === undefined) absent++;
  else sum += o.f52;
  if (o.f53 === undefined) absent++;
  else sum += o.f53;
  if (o.f54 === undefined) absent++;
  else sum += o.f54;
  if (o.f55 === undefined) absent++;
  else sum += o.f55;
  if (o.f56 === undefined) absent++;
  else sum += o.f56;
  if (o.f57 === undefined) absent++;
  else sum += o.f57;
  if (o.f58 === undefined) absent++;
  else sum += o.f58;
  if (o.f59 === undefined) absent++;
  else sum += o.f59;
  if (o.f60 === undefined) absent++;
  else sum += o.f60;
  if (o.f61 === undefined) absent++;
  else sum += o.f61;
  if (o.f62 === undefined) absent++;
  else sum += o.f62;
  if (o.f63 === undefined) absent++;
  else sum += o.f63;
  return absent + ":" + sum;
}
interface R65 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
  f48?: number;
  f49?: number;
  f50?: number;
  f51?: number;
  f52?: number;
  f53?: number;
  f54?: number;
  f55?: number;
  f56?: number;
  f57?: number;
  f58?: number;
  f59?: number;
  f60?: number;
  f61?: number;
  f62?: number;
  f63?: number;
  f64?: number;
}
function full65(i: number): R65 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
    f49: i + 49,
    f50: i + 50,
    f51: i + 51,
    f52: i + 52,
    f53: i + 53,
    f54: i + 54,
    f55: i + 55,
    f56: i + 56,
    f57: i + 57,
    f58: i + 58,
    f59: i + 59,
    f60: i + 60,
    f61: i + 61,
    f62: i + 62,
    f63: i + 63,
    f64: i + 64,
  };
}
function born65(i: number): R65 {
  return { a: i };
}
function bornWithLast65(i: number): R65 {
  return { a: i, f64: i + 1 };
}
function bornWithMiddle65(i: number): R65 {
  return { f32: i + 2, a: i };
}
function inLoop65(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum65({ a: i, f0: i }) + "|";
  return said;
}
function sum65(o: R65): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  if (o.f48 === undefined) absent++;
  else sum += o.f48;
  if (o.f49 === undefined) absent++;
  else sum += o.f49;
  if (o.f50 === undefined) absent++;
  else sum += o.f50;
  if (o.f51 === undefined) absent++;
  else sum += o.f51;
  if (o.f52 === undefined) absent++;
  else sum += o.f52;
  if (o.f53 === undefined) absent++;
  else sum += o.f53;
  if (o.f54 === undefined) absent++;
  else sum += o.f54;
  if (o.f55 === undefined) absent++;
  else sum += o.f55;
  if (o.f56 === undefined) absent++;
  else sum += o.f56;
  if (o.f57 === undefined) absent++;
  else sum += o.f57;
  if (o.f58 === undefined) absent++;
  else sum += o.f58;
  if (o.f59 === undefined) absent++;
  else sum += o.f59;
  if (o.f60 === undefined) absent++;
  else sum += o.f60;
  if (o.f61 === undefined) absent++;
  else sum += o.f61;
  if (o.f62 === undefined) absent++;
  else sum += o.f62;
  if (o.f63 === undefined) absent++;
  else sum += o.f63;
  if (o.f64 === undefined) absent++;
  else sum += o.f64;
  return absent + ":" + sum;
}
interface R66 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
  f48?: number;
  f49?: number;
  f50?: number;
  f51?: number;
  f52?: number;
  f53?: number;
  f54?: number;
  f55?: number;
  f56?: number;
  f57?: number;
  f58?: number;
  f59?: number;
  f60?: number;
  f61?: number;
  f62?: number;
  f63?: number;
  f64?: number;
  f65?: number;
}
function full66(i: number): R66 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
    f49: i + 49,
    f50: i + 50,
    f51: i + 51,
    f52: i + 52,
    f53: i + 53,
    f54: i + 54,
    f55: i + 55,
    f56: i + 56,
    f57: i + 57,
    f58: i + 58,
    f59: i + 59,
    f60: i + 60,
    f61: i + 61,
    f62: i + 62,
    f63: i + 63,
    f64: i + 64,
    f65: i + 65,
  };
}
function born66(i: number): R66 {
  return { a: i };
}
function bornWithLast66(i: number): R66 {
  return { a: i, f65: i + 1 };
}
function bornWithMiddle66(i: number): R66 {
  return { f33: i + 2, a: i };
}
function inLoop66(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum66({ a: i, f0: i }) + "|";
  return said;
}
function sum66(o: R66): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  if (o.f48 === undefined) absent++;
  else sum += o.f48;
  if (o.f49 === undefined) absent++;
  else sum += o.f49;
  if (o.f50 === undefined) absent++;
  else sum += o.f50;
  if (o.f51 === undefined) absent++;
  else sum += o.f51;
  if (o.f52 === undefined) absent++;
  else sum += o.f52;
  if (o.f53 === undefined) absent++;
  else sum += o.f53;
  if (o.f54 === undefined) absent++;
  else sum += o.f54;
  if (o.f55 === undefined) absent++;
  else sum += o.f55;
  if (o.f56 === undefined) absent++;
  else sum += o.f56;
  if (o.f57 === undefined) absent++;
  else sum += o.f57;
  if (o.f58 === undefined) absent++;
  else sum += o.f58;
  if (o.f59 === undefined) absent++;
  else sum += o.f59;
  if (o.f60 === undefined) absent++;
  else sum += o.f60;
  if (o.f61 === undefined) absent++;
  else sum += o.f61;
  if (o.f62 === undefined) absent++;
  else sum += o.f62;
  if (o.f63 === undefined) absent++;
  else sum += o.f63;
  if (o.f64 === undefined) absent++;
  else sum += o.f64;
  if (o.f65 === undefined) absent++;
  else sum += o.f65;
  return absent + ":" + sum;
}
interface R129 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
  f48?: number;
  f49?: number;
  f50?: number;
  f51?: number;
  f52?: number;
  f53?: number;
  f54?: number;
  f55?: number;
  f56?: number;
  f57?: number;
  f58?: number;
  f59?: number;
  f60?: number;
  f61?: number;
  f62?: number;
  f63?: number;
  f64?: number;
  f65?: number;
  f66?: number;
  f67?: number;
  f68?: number;
  f69?: number;
  f70?: number;
  f71?: number;
  f72?: number;
  f73?: number;
  f74?: number;
  f75?: number;
  f76?: number;
  f77?: number;
  f78?: number;
  f79?: number;
  f80?: number;
  f81?: number;
  f82?: number;
  f83?: number;
  f84?: number;
  f85?: number;
  f86?: number;
  f87?: number;
  f88?: number;
  f89?: number;
  f90?: number;
  f91?: number;
  f92?: number;
  f93?: number;
  f94?: number;
  f95?: number;
  f96?: number;
  f97?: number;
  f98?: number;
  f99?: number;
  f100?: number;
  f101?: number;
  f102?: number;
  f103?: number;
  f104?: number;
  f105?: number;
  f106?: number;
  f107?: number;
  f108?: number;
  f109?: number;
  f110?: number;
  f111?: number;
  f112?: number;
  f113?: number;
  f114?: number;
  f115?: number;
  f116?: number;
  f117?: number;
  f118?: number;
  f119?: number;
  f120?: number;
  f121?: number;
  f122?: number;
  f123?: number;
  f124?: number;
  f125?: number;
  f126?: number;
  f127?: number;
  f128?: number;
}
function full129(i: number): R129 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
    f49: i + 49,
    f50: i + 50,
    f51: i + 51,
    f52: i + 52,
    f53: i + 53,
    f54: i + 54,
    f55: i + 55,
    f56: i + 56,
    f57: i + 57,
    f58: i + 58,
    f59: i + 59,
    f60: i + 60,
    f61: i + 61,
    f62: i + 62,
    f63: i + 63,
    f64: i + 64,
    f65: i + 65,
    f66: i + 66,
    f67: i + 67,
    f68: i + 68,
    f69: i + 69,
    f70: i + 70,
    f71: i + 71,
    f72: i + 72,
    f73: i + 73,
    f74: i + 74,
    f75: i + 75,
    f76: i + 76,
    f77: i + 77,
    f78: i + 78,
    f79: i + 79,
    f80: i + 80,
    f81: i + 81,
    f82: i + 82,
    f83: i + 83,
    f84: i + 84,
    f85: i + 85,
    f86: i + 86,
    f87: i + 87,
    f88: i + 88,
    f89: i + 89,
    f90: i + 90,
    f91: i + 91,
    f92: i + 92,
    f93: i + 93,
    f94: i + 94,
    f95: i + 95,
    f96: i + 96,
    f97: i + 97,
    f98: i + 98,
    f99: i + 99,
    f100: i + 100,
    f101: i + 101,
    f102: i + 102,
    f103: i + 103,
    f104: i + 104,
    f105: i + 105,
    f106: i + 106,
    f107: i + 107,
    f108: i + 108,
    f109: i + 109,
    f110: i + 110,
    f111: i + 111,
    f112: i + 112,
    f113: i + 113,
    f114: i + 114,
    f115: i + 115,
    f116: i + 116,
    f117: i + 117,
    f118: i + 118,
    f119: i + 119,
    f120: i + 120,
    f121: i + 121,
    f122: i + 122,
    f123: i + 123,
    f124: i + 124,
    f125: i + 125,
    f126: i + 126,
    f127: i + 127,
    f128: i + 128,
  };
}
function born129(i: number): R129 {
  return { a: i };
}
function bornWithLast129(i: number): R129 {
  return { a: i, f128: i + 1 };
}
function bornWithMiddle129(i: number): R129 {
  return { f64: i + 2, a: i };
}
function inLoop129(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum129({ a: i, f0: i }) + "|";
  return said;
}
function sum129(o: R129): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  if (o.f48 === undefined) absent++;
  else sum += o.f48;
  if (o.f49 === undefined) absent++;
  else sum += o.f49;
  if (o.f50 === undefined) absent++;
  else sum += o.f50;
  if (o.f51 === undefined) absent++;
  else sum += o.f51;
  if (o.f52 === undefined) absent++;
  else sum += o.f52;
  if (o.f53 === undefined) absent++;
  else sum += o.f53;
  if (o.f54 === undefined) absent++;
  else sum += o.f54;
  if (o.f55 === undefined) absent++;
  else sum += o.f55;
  if (o.f56 === undefined) absent++;
  else sum += o.f56;
  if (o.f57 === undefined) absent++;
  else sum += o.f57;
  if (o.f58 === undefined) absent++;
  else sum += o.f58;
  if (o.f59 === undefined) absent++;
  else sum += o.f59;
  if (o.f60 === undefined) absent++;
  else sum += o.f60;
  if (o.f61 === undefined) absent++;
  else sum += o.f61;
  if (o.f62 === undefined) absent++;
  else sum += o.f62;
  if (o.f63 === undefined) absent++;
  else sum += o.f63;
  if (o.f64 === undefined) absent++;
  else sum += o.f64;
  if (o.f65 === undefined) absent++;
  else sum += o.f65;
  if (o.f66 === undefined) absent++;
  else sum += o.f66;
  if (o.f67 === undefined) absent++;
  else sum += o.f67;
  if (o.f68 === undefined) absent++;
  else sum += o.f68;
  if (o.f69 === undefined) absent++;
  else sum += o.f69;
  if (o.f70 === undefined) absent++;
  else sum += o.f70;
  if (o.f71 === undefined) absent++;
  else sum += o.f71;
  if (o.f72 === undefined) absent++;
  else sum += o.f72;
  if (o.f73 === undefined) absent++;
  else sum += o.f73;
  if (o.f74 === undefined) absent++;
  else sum += o.f74;
  if (o.f75 === undefined) absent++;
  else sum += o.f75;
  if (o.f76 === undefined) absent++;
  else sum += o.f76;
  if (o.f77 === undefined) absent++;
  else sum += o.f77;
  if (o.f78 === undefined) absent++;
  else sum += o.f78;
  if (o.f79 === undefined) absent++;
  else sum += o.f79;
  if (o.f80 === undefined) absent++;
  else sum += o.f80;
  if (o.f81 === undefined) absent++;
  else sum += o.f81;
  if (o.f82 === undefined) absent++;
  else sum += o.f82;
  if (o.f83 === undefined) absent++;
  else sum += o.f83;
  if (o.f84 === undefined) absent++;
  else sum += o.f84;
  if (o.f85 === undefined) absent++;
  else sum += o.f85;
  if (o.f86 === undefined) absent++;
  else sum += o.f86;
  if (o.f87 === undefined) absent++;
  else sum += o.f87;
  if (o.f88 === undefined) absent++;
  else sum += o.f88;
  if (o.f89 === undefined) absent++;
  else sum += o.f89;
  if (o.f90 === undefined) absent++;
  else sum += o.f90;
  if (o.f91 === undefined) absent++;
  else sum += o.f91;
  if (o.f92 === undefined) absent++;
  else sum += o.f92;
  if (o.f93 === undefined) absent++;
  else sum += o.f93;
  if (o.f94 === undefined) absent++;
  else sum += o.f94;
  if (o.f95 === undefined) absent++;
  else sum += o.f95;
  if (o.f96 === undefined) absent++;
  else sum += o.f96;
  if (o.f97 === undefined) absent++;
  else sum += o.f97;
  if (o.f98 === undefined) absent++;
  else sum += o.f98;
  if (o.f99 === undefined) absent++;
  else sum += o.f99;
  if (o.f100 === undefined) absent++;
  else sum += o.f100;
  if (o.f101 === undefined) absent++;
  else sum += o.f101;
  if (o.f102 === undefined) absent++;
  else sum += o.f102;
  if (o.f103 === undefined) absent++;
  else sum += o.f103;
  if (o.f104 === undefined) absent++;
  else sum += o.f104;
  if (o.f105 === undefined) absent++;
  else sum += o.f105;
  if (o.f106 === undefined) absent++;
  else sum += o.f106;
  if (o.f107 === undefined) absent++;
  else sum += o.f107;
  if (o.f108 === undefined) absent++;
  else sum += o.f108;
  if (o.f109 === undefined) absent++;
  else sum += o.f109;
  if (o.f110 === undefined) absent++;
  else sum += o.f110;
  if (o.f111 === undefined) absent++;
  else sum += o.f111;
  if (o.f112 === undefined) absent++;
  else sum += o.f112;
  if (o.f113 === undefined) absent++;
  else sum += o.f113;
  if (o.f114 === undefined) absent++;
  else sum += o.f114;
  if (o.f115 === undefined) absent++;
  else sum += o.f115;
  if (o.f116 === undefined) absent++;
  else sum += o.f116;
  if (o.f117 === undefined) absent++;
  else sum += o.f117;
  if (o.f118 === undefined) absent++;
  else sum += o.f118;
  if (o.f119 === undefined) absent++;
  else sum += o.f119;
  if (o.f120 === undefined) absent++;
  else sum += o.f120;
  if (o.f121 === undefined) absent++;
  else sum += o.f121;
  if (o.f122 === undefined) absent++;
  else sum += o.f122;
  if (o.f123 === undefined) absent++;
  else sum += o.f123;
  if (o.f124 === undefined) absent++;
  else sum += o.f124;
  if (o.f125 === undefined) absent++;
  else sum += o.f125;
  if (o.f126 === undefined) absent++;
  else sum += o.f126;
  if (o.f127 === undefined) absent++;
  else sum += o.f127;
  if (o.f128 === undefined) absent++;
  else sum += o.f128;
  return absent + ":" + sum;
}
interface R300 {
  a: number;
  f0?: number;
  f1?: number;
  f2?: number;
  f3?: number;
  f4?: number;
  f5?: number;
  f6?: number;
  f7?: number;
  f8?: number;
  f9?: number;
  f10?: number;
  f11?: number;
  f12?: number;
  f13?: number;
  f14?: number;
  f15?: number;
  f16?: number;
  f17?: number;
  f18?: number;
  f19?: number;
  f20?: number;
  f21?: number;
  f22?: number;
  f23?: number;
  f24?: number;
  f25?: number;
  f26?: number;
  f27?: number;
  f28?: number;
  f29?: number;
  f30?: number;
  f31?: number;
  f32?: number;
  f33?: number;
  f34?: number;
  f35?: number;
  f36?: number;
  f37?: number;
  f38?: number;
  f39?: number;
  f40?: number;
  f41?: number;
  f42?: number;
  f43?: number;
  f44?: number;
  f45?: number;
  f46?: number;
  f47?: number;
  f48?: number;
  f49?: number;
  f50?: number;
  f51?: number;
  f52?: number;
  f53?: number;
  f54?: number;
  f55?: number;
  f56?: number;
  f57?: number;
  f58?: number;
  f59?: number;
  f60?: number;
  f61?: number;
  f62?: number;
  f63?: number;
  f64?: number;
  f65?: number;
  f66?: number;
  f67?: number;
  f68?: number;
  f69?: number;
  f70?: number;
  f71?: number;
  f72?: number;
  f73?: number;
  f74?: number;
  f75?: number;
  f76?: number;
  f77?: number;
  f78?: number;
  f79?: number;
  f80?: number;
  f81?: number;
  f82?: number;
  f83?: number;
  f84?: number;
  f85?: number;
  f86?: number;
  f87?: number;
  f88?: number;
  f89?: number;
  f90?: number;
  f91?: number;
  f92?: number;
  f93?: number;
  f94?: number;
  f95?: number;
  f96?: number;
  f97?: number;
  f98?: number;
  f99?: number;
  f100?: number;
  f101?: number;
  f102?: number;
  f103?: number;
  f104?: number;
  f105?: number;
  f106?: number;
  f107?: number;
  f108?: number;
  f109?: number;
  f110?: number;
  f111?: number;
  f112?: number;
  f113?: number;
  f114?: number;
  f115?: number;
  f116?: number;
  f117?: number;
  f118?: number;
  f119?: number;
  f120?: number;
  f121?: number;
  f122?: number;
  f123?: number;
  f124?: number;
  f125?: number;
  f126?: number;
  f127?: number;
  f128?: number;
  f129?: number;
  f130?: number;
  f131?: number;
  f132?: number;
  f133?: number;
  f134?: number;
  f135?: number;
  f136?: number;
  f137?: number;
  f138?: number;
  f139?: number;
  f140?: number;
  f141?: number;
  f142?: number;
  f143?: number;
  f144?: number;
  f145?: number;
  f146?: number;
  f147?: number;
  f148?: number;
  f149?: number;
  f150?: number;
  f151?: number;
  f152?: number;
  f153?: number;
  f154?: number;
  f155?: number;
  f156?: number;
  f157?: number;
  f158?: number;
  f159?: number;
  f160?: number;
  f161?: number;
  f162?: number;
  f163?: number;
  f164?: number;
  f165?: number;
  f166?: number;
  f167?: number;
  f168?: number;
  f169?: number;
  f170?: number;
  f171?: number;
  f172?: number;
  f173?: number;
  f174?: number;
  f175?: number;
  f176?: number;
  f177?: number;
  f178?: number;
  f179?: number;
  f180?: number;
  f181?: number;
  f182?: number;
  f183?: number;
  f184?: number;
  f185?: number;
  f186?: number;
  f187?: number;
  f188?: number;
  f189?: number;
  f190?: number;
  f191?: number;
  f192?: number;
  f193?: number;
  f194?: number;
  f195?: number;
  f196?: number;
  f197?: number;
  f198?: number;
  f199?: number;
  f200?: number;
  f201?: number;
  f202?: number;
  f203?: number;
  f204?: number;
  f205?: number;
  f206?: number;
  f207?: number;
  f208?: number;
  f209?: number;
  f210?: number;
  f211?: number;
  f212?: number;
  f213?: number;
  f214?: number;
  f215?: number;
  f216?: number;
  f217?: number;
  f218?: number;
  f219?: number;
  f220?: number;
  f221?: number;
  f222?: number;
  f223?: number;
  f224?: number;
  f225?: number;
  f226?: number;
  f227?: number;
  f228?: number;
  f229?: number;
  f230?: number;
  f231?: number;
  f232?: number;
  f233?: number;
  f234?: number;
  f235?: number;
  f236?: number;
  f237?: number;
  f238?: number;
  f239?: number;
  f240?: number;
  f241?: number;
  f242?: number;
  f243?: number;
  f244?: number;
  f245?: number;
  f246?: number;
  f247?: number;
  f248?: number;
  f249?: number;
  f250?: number;
  f251?: number;
  f252?: number;
  f253?: number;
  f254?: number;
  f255?: number;
  f256?: number;
  f257?: number;
  f258?: number;
  f259?: number;
  f260?: number;
  f261?: number;
  f262?: number;
  f263?: number;
  f264?: number;
  f265?: number;
  f266?: number;
  f267?: number;
  f268?: number;
  f269?: number;
  f270?: number;
  f271?: number;
  f272?: number;
  f273?: number;
  f274?: number;
  f275?: number;
  f276?: number;
  f277?: number;
  f278?: number;
  f279?: number;
  f280?: number;
  f281?: number;
  f282?: number;
  f283?: number;
  f284?: number;
  f285?: number;
  f286?: number;
  f287?: number;
  f288?: number;
  f289?: number;
  f290?: number;
  f291?: number;
  f292?: number;
  f293?: number;
  f294?: number;
  f295?: number;
  f296?: number;
  f297?: number;
  f298?: number;
  f299?: number;
}
function full300(i: number): R300 {
  return {
    a: i,
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
    f49: i + 49,
    f50: i + 50,
    f51: i + 51,
    f52: i + 52,
    f53: i + 53,
    f54: i + 54,
    f55: i + 55,
    f56: i + 56,
    f57: i + 57,
    f58: i + 58,
    f59: i + 59,
    f60: i + 60,
    f61: i + 61,
    f62: i + 62,
    f63: i + 63,
    f64: i + 64,
    f65: i + 65,
    f66: i + 66,
    f67: i + 67,
    f68: i + 68,
    f69: i + 69,
    f70: i + 70,
    f71: i + 71,
    f72: i + 72,
    f73: i + 73,
    f74: i + 74,
    f75: i + 75,
    f76: i + 76,
    f77: i + 77,
    f78: i + 78,
    f79: i + 79,
    f80: i + 80,
    f81: i + 81,
    f82: i + 82,
    f83: i + 83,
    f84: i + 84,
    f85: i + 85,
    f86: i + 86,
    f87: i + 87,
    f88: i + 88,
    f89: i + 89,
    f90: i + 90,
    f91: i + 91,
    f92: i + 92,
    f93: i + 93,
    f94: i + 94,
    f95: i + 95,
    f96: i + 96,
    f97: i + 97,
    f98: i + 98,
    f99: i + 99,
    f100: i + 100,
    f101: i + 101,
    f102: i + 102,
    f103: i + 103,
    f104: i + 104,
    f105: i + 105,
    f106: i + 106,
    f107: i + 107,
    f108: i + 108,
    f109: i + 109,
    f110: i + 110,
    f111: i + 111,
    f112: i + 112,
    f113: i + 113,
    f114: i + 114,
    f115: i + 115,
    f116: i + 116,
    f117: i + 117,
    f118: i + 118,
    f119: i + 119,
    f120: i + 120,
    f121: i + 121,
    f122: i + 122,
    f123: i + 123,
    f124: i + 124,
    f125: i + 125,
    f126: i + 126,
    f127: i + 127,
    f128: i + 128,
    f129: i + 129,
    f130: i + 130,
    f131: i + 131,
    f132: i + 132,
    f133: i + 133,
    f134: i + 134,
    f135: i + 135,
    f136: i + 136,
    f137: i + 137,
    f138: i + 138,
    f139: i + 139,
    f140: i + 140,
    f141: i + 141,
    f142: i + 142,
    f143: i + 143,
    f144: i + 144,
    f145: i + 145,
    f146: i + 146,
    f147: i + 147,
    f148: i + 148,
    f149: i + 149,
    f150: i + 150,
    f151: i + 151,
    f152: i + 152,
    f153: i + 153,
    f154: i + 154,
    f155: i + 155,
    f156: i + 156,
    f157: i + 157,
    f158: i + 158,
    f159: i + 159,
    f160: i + 160,
    f161: i + 161,
    f162: i + 162,
    f163: i + 163,
    f164: i + 164,
    f165: i + 165,
    f166: i + 166,
    f167: i + 167,
    f168: i + 168,
    f169: i + 169,
    f170: i + 170,
    f171: i + 171,
    f172: i + 172,
    f173: i + 173,
    f174: i + 174,
    f175: i + 175,
    f176: i + 176,
    f177: i + 177,
    f178: i + 178,
    f179: i + 179,
    f180: i + 180,
    f181: i + 181,
    f182: i + 182,
    f183: i + 183,
    f184: i + 184,
    f185: i + 185,
    f186: i + 186,
    f187: i + 187,
    f188: i + 188,
    f189: i + 189,
    f190: i + 190,
    f191: i + 191,
    f192: i + 192,
    f193: i + 193,
    f194: i + 194,
    f195: i + 195,
    f196: i + 196,
    f197: i + 197,
    f198: i + 198,
    f199: i + 199,
    f200: i + 200,
    f201: i + 201,
    f202: i + 202,
    f203: i + 203,
    f204: i + 204,
    f205: i + 205,
    f206: i + 206,
    f207: i + 207,
    f208: i + 208,
    f209: i + 209,
    f210: i + 210,
    f211: i + 211,
    f212: i + 212,
    f213: i + 213,
    f214: i + 214,
    f215: i + 215,
    f216: i + 216,
    f217: i + 217,
    f218: i + 218,
    f219: i + 219,
    f220: i + 220,
    f221: i + 221,
    f222: i + 222,
    f223: i + 223,
    f224: i + 224,
    f225: i + 225,
    f226: i + 226,
    f227: i + 227,
    f228: i + 228,
    f229: i + 229,
    f230: i + 230,
    f231: i + 231,
    f232: i + 232,
    f233: i + 233,
    f234: i + 234,
    f235: i + 235,
    f236: i + 236,
    f237: i + 237,
    f238: i + 238,
    f239: i + 239,
    f240: i + 240,
    f241: i + 241,
    f242: i + 242,
    f243: i + 243,
    f244: i + 244,
    f245: i + 245,
    f246: i + 246,
    f247: i + 247,
    f248: i + 248,
    f249: i + 249,
    f250: i + 250,
    f251: i + 251,
    f252: i + 252,
    f253: i + 253,
    f254: i + 254,
    f255: i + 255,
    f256: i + 256,
    f257: i + 257,
    f258: i + 258,
    f259: i + 259,
    f260: i + 260,
    f261: i + 261,
    f262: i + 262,
    f263: i + 263,
    f264: i + 264,
    f265: i + 265,
    f266: i + 266,
    f267: i + 267,
    f268: i + 268,
    f269: i + 269,
    f270: i + 270,
    f271: i + 271,
    f272: i + 272,
    f273: i + 273,
    f274: i + 274,
    f275: i + 275,
    f276: i + 276,
    f277: i + 277,
    f278: i + 278,
    f279: i + 279,
    f280: i + 280,
    f281: i + 281,
    f282: i + 282,
    f283: i + 283,
    f284: i + 284,
    f285: i + 285,
    f286: i + 286,
    f287: i + 287,
    f288: i + 288,
    f289: i + 289,
    f290: i + 290,
    f291: i + 291,
    f292: i + 292,
    f293: i + 293,
    f294: i + 294,
    f295: i + 295,
    f296: i + 296,
    f297: i + 297,
    f298: i + 298,
    f299: i + 299,
  };
}
function born300(i: number): R300 {
  return { a: i };
}
function bornWithLast300(i: number): R300 {
  return { a: i, f299: i + 1 };
}
function bornWithMiddle300(i: number): R300 {
  return { f150: i + 2, a: i };
}
function inLoop300(turns: number): string {
  let said = "";
  for (let i = 0; i < turns; i++) said += sum300({ a: i, f0: i }) + "|";
  return said;
}
function sum300(o: R300): string {
  let absent = 0,
    sum = o.a;
  if (o.f0 === undefined) absent++;
  else sum += o.f0;
  if (o.f1 === undefined) absent++;
  else sum += o.f1;
  if (o.f2 === undefined) absent++;
  else sum += o.f2;
  if (o.f3 === undefined) absent++;
  else sum += o.f3;
  if (o.f4 === undefined) absent++;
  else sum += o.f4;
  if (o.f5 === undefined) absent++;
  else sum += o.f5;
  if (o.f6 === undefined) absent++;
  else sum += o.f6;
  if (o.f7 === undefined) absent++;
  else sum += o.f7;
  if (o.f8 === undefined) absent++;
  else sum += o.f8;
  if (o.f9 === undefined) absent++;
  else sum += o.f9;
  if (o.f10 === undefined) absent++;
  else sum += o.f10;
  if (o.f11 === undefined) absent++;
  else sum += o.f11;
  if (o.f12 === undefined) absent++;
  else sum += o.f12;
  if (o.f13 === undefined) absent++;
  else sum += o.f13;
  if (o.f14 === undefined) absent++;
  else sum += o.f14;
  if (o.f15 === undefined) absent++;
  else sum += o.f15;
  if (o.f16 === undefined) absent++;
  else sum += o.f16;
  if (o.f17 === undefined) absent++;
  else sum += o.f17;
  if (o.f18 === undefined) absent++;
  else sum += o.f18;
  if (o.f19 === undefined) absent++;
  else sum += o.f19;
  if (o.f20 === undefined) absent++;
  else sum += o.f20;
  if (o.f21 === undefined) absent++;
  else sum += o.f21;
  if (o.f22 === undefined) absent++;
  else sum += o.f22;
  if (o.f23 === undefined) absent++;
  else sum += o.f23;
  if (o.f24 === undefined) absent++;
  else sum += o.f24;
  if (o.f25 === undefined) absent++;
  else sum += o.f25;
  if (o.f26 === undefined) absent++;
  else sum += o.f26;
  if (o.f27 === undefined) absent++;
  else sum += o.f27;
  if (o.f28 === undefined) absent++;
  else sum += o.f28;
  if (o.f29 === undefined) absent++;
  else sum += o.f29;
  if (o.f30 === undefined) absent++;
  else sum += o.f30;
  if (o.f31 === undefined) absent++;
  else sum += o.f31;
  if (o.f32 === undefined) absent++;
  else sum += o.f32;
  if (o.f33 === undefined) absent++;
  else sum += o.f33;
  if (o.f34 === undefined) absent++;
  else sum += o.f34;
  if (o.f35 === undefined) absent++;
  else sum += o.f35;
  if (o.f36 === undefined) absent++;
  else sum += o.f36;
  if (o.f37 === undefined) absent++;
  else sum += o.f37;
  if (o.f38 === undefined) absent++;
  else sum += o.f38;
  if (o.f39 === undefined) absent++;
  else sum += o.f39;
  if (o.f40 === undefined) absent++;
  else sum += o.f40;
  if (o.f41 === undefined) absent++;
  else sum += o.f41;
  if (o.f42 === undefined) absent++;
  else sum += o.f42;
  if (o.f43 === undefined) absent++;
  else sum += o.f43;
  if (o.f44 === undefined) absent++;
  else sum += o.f44;
  if (o.f45 === undefined) absent++;
  else sum += o.f45;
  if (o.f46 === undefined) absent++;
  else sum += o.f46;
  if (o.f47 === undefined) absent++;
  else sum += o.f47;
  if (o.f48 === undefined) absent++;
  else sum += o.f48;
  if (o.f49 === undefined) absent++;
  else sum += o.f49;
  if (o.f50 === undefined) absent++;
  else sum += o.f50;
  if (o.f51 === undefined) absent++;
  else sum += o.f51;
  if (o.f52 === undefined) absent++;
  else sum += o.f52;
  if (o.f53 === undefined) absent++;
  else sum += o.f53;
  if (o.f54 === undefined) absent++;
  else sum += o.f54;
  if (o.f55 === undefined) absent++;
  else sum += o.f55;
  if (o.f56 === undefined) absent++;
  else sum += o.f56;
  if (o.f57 === undefined) absent++;
  else sum += o.f57;
  if (o.f58 === undefined) absent++;
  else sum += o.f58;
  if (o.f59 === undefined) absent++;
  else sum += o.f59;
  if (o.f60 === undefined) absent++;
  else sum += o.f60;
  if (o.f61 === undefined) absent++;
  else sum += o.f61;
  if (o.f62 === undefined) absent++;
  else sum += o.f62;
  if (o.f63 === undefined) absent++;
  else sum += o.f63;
  if (o.f64 === undefined) absent++;
  else sum += o.f64;
  if (o.f65 === undefined) absent++;
  else sum += o.f65;
  if (o.f66 === undefined) absent++;
  else sum += o.f66;
  if (o.f67 === undefined) absent++;
  else sum += o.f67;
  if (o.f68 === undefined) absent++;
  else sum += o.f68;
  if (o.f69 === undefined) absent++;
  else sum += o.f69;
  if (o.f70 === undefined) absent++;
  else sum += o.f70;
  if (o.f71 === undefined) absent++;
  else sum += o.f71;
  if (o.f72 === undefined) absent++;
  else sum += o.f72;
  if (o.f73 === undefined) absent++;
  else sum += o.f73;
  if (o.f74 === undefined) absent++;
  else sum += o.f74;
  if (o.f75 === undefined) absent++;
  else sum += o.f75;
  if (o.f76 === undefined) absent++;
  else sum += o.f76;
  if (o.f77 === undefined) absent++;
  else sum += o.f77;
  if (o.f78 === undefined) absent++;
  else sum += o.f78;
  if (o.f79 === undefined) absent++;
  else sum += o.f79;
  if (o.f80 === undefined) absent++;
  else sum += o.f80;
  if (o.f81 === undefined) absent++;
  else sum += o.f81;
  if (o.f82 === undefined) absent++;
  else sum += o.f82;
  if (o.f83 === undefined) absent++;
  else sum += o.f83;
  if (o.f84 === undefined) absent++;
  else sum += o.f84;
  if (o.f85 === undefined) absent++;
  else sum += o.f85;
  if (o.f86 === undefined) absent++;
  else sum += o.f86;
  if (o.f87 === undefined) absent++;
  else sum += o.f87;
  if (o.f88 === undefined) absent++;
  else sum += o.f88;
  if (o.f89 === undefined) absent++;
  else sum += o.f89;
  if (o.f90 === undefined) absent++;
  else sum += o.f90;
  if (o.f91 === undefined) absent++;
  else sum += o.f91;
  if (o.f92 === undefined) absent++;
  else sum += o.f92;
  if (o.f93 === undefined) absent++;
  else sum += o.f93;
  if (o.f94 === undefined) absent++;
  else sum += o.f94;
  if (o.f95 === undefined) absent++;
  else sum += o.f95;
  if (o.f96 === undefined) absent++;
  else sum += o.f96;
  if (o.f97 === undefined) absent++;
  else sum += o.f97;
  if (o.f98 === undefined) absent++;
  else sum += o.f98;
  if (o.f99 === undefined) absent++;
  else sum += o.f99;
  if (o.f100 === undefined) absent++;
  else sum += o.f100;
  if (o.f101 === undefined) absent++;
  else sum += o.f101;
  if (o.f102 === undefined) absent++;
  else sum += o.f102;
  if (o.f103 === undefined) absent++;
  else sum += o.f103;
  if (o.f104 === undefined) absent++;
  else sum += o.f104;
  if (o.f105 === undefined) absent++;
  else sum += o.f105;
  if (o.f106 === undefined) absent++;
  else sum += o.f106;
  if (o.f107 === undefined) absent++;
  else sum += o.f107;
  if (o.f108 === undefined) absent++;
  else sum += o.f108;
  if (o.f109 === undefined) absent++;
  else sum += o.f109;
  if (o.f110 === undefined) absent++;
  else sum += o.f110;
  if (o.f111 === undefined) absent++;
  else sum += o.f111;
  if (o.f112 === undefined) absent++;
  else sum += o.f112;
  if (o.f113 === undefined) absent++;
  else sum += o.f113;
  if (o.f114 === undefined) absent++;
  else sum += o.f114;
  if (o.f115 === undefined) absent++;
  else sum += o.f115;
  if (o.f116 === undefined) absent++;
  else sum += o.f116;
  if (o.f117 === undefined) absent++;
  else sum += o.f117;
  if (o.f118 === undefined) absent++;
  else sum += o.f118;
  if (o.f119 === undefined) absent++;
  else sum += o.f119;
  if (o.f120 === undefined) absent++;
  else sum += o.f120;
  if (o.f121 === undefined) absent++;
  else sum += o.f121;
  if (o.f122 === undefined) absent++;
  else sum += o.f122;
  if (o.f123 === undefined) absent++;
  else sum += o.f123;
  if (o.f124 === undefined) absent++;
  else sum += o.f124;
  if (o.f125 === undefined) absent++;
  else sum += o.f125;
  if (o.f126 === undefined) absent++;
  else sum += o.f126;
  if (o.f127 === undefined) absent++;
  else sum += o.f127;
  if (o.f128 === undefined) absent++;
  else sum += o.f128;
  if (o.f129 === undefined) absent++;
  else sum += o.f129;
  if (o.f130 === undefined) absent++;
  else sum += o.f130;
  if (o.f131 === undefined) absent++;
  else sum += o.f131;
  if (o.f132 === undefined) absent++;
  else sum += o.f132;
  if (o.f133 === undefined) absent++;
  else sum += o.f133;
  if (o.f134 === undefined) absent++;
  else sum += o.f134;
  if (o.f135 === undefined) absent++;
  else sum += o.f135;
  if (o.f136 === undefined) absent++;
  else sum += o.f136;
  if (o.f137 === undefined) absent++;
  else sum += o.f137;
  if (o.f138 === undefined) absent++;
  else sum += o.f138;
  if (o.f139 === undefined) absent++;
  else sum += o.f139;
  if (o.f140 === undefined) absent++;
  else sum += o.f140;
  if (o.f141 === undefined) absent++;
  else sum += o.f141;
  if (o.f142 === undefined) absent++;
  else sum += o.f142;
  if (o.f143 === undefined) absent++;
  else sum += o.f143;
  if (o.f144 === undefined) absent++;
  else sum += o.f144;
  if (o.f145 === undefined) absent++;
  else sum += o.f145;
  if (o.f146 === undefined) absent++;
  else sum += o.f146;
  if (o.f147 === undefined) absent++;
  else sum += o.f147;
  if (o.f148 === undefined) absent++;
  else sum += o.f148;
  if (o.f149 === undefined) absent++;
  else sum += o.f149;
  if (o.f150 === undefined) absent++;
  else sum += o.f150;
  if (o.f151 === undefined) absent++;
  else sum += o.f151;
  if (o.f152 === undefined) absent++;
  else sum += o.f152;
  if (o.f153 === undefined) absent++;
  else sum += o.f153;
  if (o.f154 === undefined) absent++;
  else sum += o.f154;
  if (o.f155 === undefined) absent++;
  else sum += o.f155;
  if (o.f156 === undefined) absent++;
  else sum += o.f156;
  if (o.f157 === undefined) absent++;
  else sum += o.f157;
  if (o.f158 === undefined) absent++;
  else sum += o.f158;
  if (o.f159 === undefined) absent++;
  else sum += o.f159;
  if (o.f160 === undefined) absent++;
  else sum += o.f160;
  if (o.f161 === undefined) absent++;
  else sum += o.f161;
  if (o.f162 === undefined) absent++;
  else sum += o.f162;
  if (o.f163 === undefined) absent++;
  else sum += o.f163;
  if (o.f164 === undefined) absent++;
  else sum += o.f164;
  if (o.f165 === undefined) absent++;
  else sum += o.f165;
  if (o.f166 === undefined) absent++;
  else sum += o.f166;
  if (o.f167 === undefined) absent++;
  else sum += o.f167;
  if (o.f168 === undefined) absent++;
  else sum += o.f168;
  if (o.f169 === undefined) absent++;
  else sum += o.f169;
  if (o.f170 === undefined) absent++;
  else sum += o.f170;
  if (o.f171 === undefined) absent++;
  else sum += o.f171;
  if (o.f172 === undefined) absent++;
  else sum += o.f172;
  if (o.f173 === undefined) absent++;
  else sum += o.f173;
  if (o.f174 === undefined) absent++;
  else sum += o.f174;
  if (o.f175 === undefined) absent++;
  else sum += o.f175;
  if (o.f176 === undefined) absent++;
  else sum += o.f176;
  if (o.f177 === undefined) absent++;
  else sum += o.f177;
  if (o.f178 === undefined) absent++;
  else sum += o.f178;
  if (o.f179 === undefined) absent++;
  else sum += o.f179;
  if (o.f180 === undefined) absent++;
  else sum += o.f180;
  if (o.f181 === undefined) absent++;
  else sum += o.f181;
  if (o.f182 === undefined) absent++;
  else sum += o.f182;
  if (o.f183 === undefined) absent++;
  else sum += o.f183;
  if (o.f184 === undefined) absent++;
  else sum += o.f184;
  if (o.f185 === undefined) absent++;
  else sum += o.f185;
  if (o.f186 === undefined) absent++;
  else sum += o.f186;
  if (o.f187 === undefined) absent++;
  else sum += o.f187;
  if (o.f188 === undefined) absent++;
  else sum += o.f188;
  if (o.f189 === undefined) absent++;
  else sum += o.f189;
  if (o.f190 === undefined) absent++;
  else sum += o.f190;
  if (o.f191 === undefined) absent++;
  else sum += o.f191;
  if (o.f192 === undefined) absent++;
  else sum += o.f192;
  if (o.f193 === undefined) absent++;
  else sum += o.f193;
  if (o.f194 === undefined) absent++;
  else sum += o.f194;
  if (o.f195 === undefined) absent++;
  else sum += o.f195;
  if (o.f196 === undefined) absent++;
  else sum += o.f196;
  if (o.f197 === undefined) absent++;
  else sum += o.f197;
  if (o.f198 === undefined) absent++;
  else sum += o.f198;
  if (o.f199 === undefined) absent++;
  else sum += o.f199;
  if (o.f200 === undefined) absent++;
  else sum += o.f200;
  if (o.f201 === undefined) absent++;
  else sum += o.f201;
  if (o.f202 === undefined) absent++;
  else sum += o.f202;
  if (o.f203 === undefined) absent++;
  else sum += o.f203;
  if (o.f204 === undefined) absent++;
  else sum += o.f204;
  if (o.f205 === undefined) absent++;
  else sum += o.f205;
  if (o.f206 === undefined) absent++;
  else sum += o.f206;
  if (o.f207 === undefined) absent++;
  else sum += o.f207;
  if (o.f208 === undefined) absent++;
  else sum += o.f208;
  if (o.f209 === undefined) absent++;
  else sum += o.f209;
  if (o.f210 === undefined) absent++;
  else sum += o.f210;
  if (o.f211 === undefined) absent++;
  else sum += o.f211;
  if (o.f212 === undefined) absent++;
  else sum += o.f212;
  if (o.f213 === undefined) absent++;
  else sum += o.f213;
  if (o.f214 === undefined) absent++;
  else sum += o.f214;
  if (o.f215 === undefined) absent++;
  else sum += o.f215;
  if (o.f216 === undefined) absent++;
  else sum += o.f216;
  if (o.f217 === undefined) absent++;
  else sum += o.f217;
  if (o.f218 === undefined) absent++;
  else sum += o.f218;
  if (o.f219 === undefined) absent++;
  else sum += o.f219;
  if (o.f220 === undefined) absent++;
  else sum += o.f220;
  if (o.f221 === undefined) absent++;
  else sum += o.f221;
  if (o.f222 === undefined) absent++;
  else sum += o.f222;
  if (o.f223 === undefined) absent++;
  else sum += o.f223;
  if (o.f224 === undefined) absent++;
  else sum += o.f224;
  if (o.f225 === undefined) absent++;
  else sum += o.f225;
  if (o.f226 === undefined) absent++;
  else sum += o.f226;
  if (o.f227 === undefined) absent++;
  else sum += o.f227;
  if (o.f228 === undefined) absent++;
  else sum += o.f228;
  if (o.f229 === undefined) absent++;
  else sum += o.f229;
  if (o.f230 === undefined) absent++;
  else sum += o.f230;
  if (o.f231 === undefined) absent++;
  else sum += o.f231;
  if (o.f232 === undefined) absent++;
  else sum += o.f232;
  if (o.f233 === undefined) absent++;
  else sum += o.f233;
  if (o.f234 === undefined) absent++;
  else sum += o.f234;
  if (o.f235 === undefined) absent++;
  else sum += o.f235;
  if (o.f236 === undefined) absent++;
  else sum += o.f236;
  if (o.f237 === undefined) absent++;
  else sum += o.f237;
  if (o.f238 === undefined) absent++;
  else sum += o.f238;
  if (o.f239 === undefined) absent++;
  else sum += o.f239;
  if (o.f240 === undefined) absent++;
  else sum += o.f240;
  if (o.f241 === undefined) absent++;
  else sum += o.f241;
  if (o.f242 === undefined) absent++;
  else sum += o.f242;
  if (o.f243 === undefined) absent++;
  else sum += o.f243;
  if (o.f244 === undefined) absent++;
  else sum += o.f244;
  if (o.f245 === undefined) absent++;
  else sum += o.f245;
  if (o.f246 === undefined) absent++;
  else sum += o.f246;
  if (o.f247 === undefined) absent++;
  else sum += o.f247;
  if (o.f248 === undefined) absent++;
  else sum += o.f248;
  if (o.f249 === undefined) absent++;
  else sum += o.f249;
  if (o.f250 === undefined) absent++;
  else sum += o.f250;
  if (o.f251 === undefined) absent++;
  else sum += o.f251;
  if (o.f252 === undefined) absent++;
  else sum += o.f252;
  if (o.f253 === undefined) absent++;
  else sum += o.f253;
  if (o.f254 === undefined) absent++;
  else sum += o.f254;
  if (o.f255 === undefined) absent++;
  else sum += o.f255;
  if (o.f256 === undefined) absent++;
  else sum += o.f256;
  if (o.f257 === undefined) absent++;
  else sum += o.f257;
  if (o.f258 === undefined) absent++;
  else sum += o.f258;
  if (o.f259 === undefined) absent++;
  else sum += o.f259;
  if (o.f260 === undefined) absent++;
  else sum += o.f260;
  if (o.f261 === undefined) absent++;
  else sum += o.f261;
  if (o.f262 === undefined) absent++;
  else sum += o.f262;
  if (o.f263 === undefined) absent++;
  else sum += o.f263;
  if (o.f264 === undefined) absent++;
  else sum += o.f264;
  if (o.f265 === undefined) absent++;
  else sum += o.f265;
  if (o.f266 === undefined) absent++;
  else sum += o.f266;
  if (o.f267 === undefined) absent++;
  else sum += o.f267;
  if (o.f268 === undefined) absent++;
  else sum += o.f268;
  if (o.f269 === undefined) absent++;
  else sum += o.f269;
  if (o.f270 === undefined) absent++;
  else sum += o.f270;
  if (o.f271 === undefined) absent++;
  else sum += o.f271;
  if (o.f272 === undefined) absent++;
  else sum += o.f272;
  if (o.f273 === undefined) absent++;
  else sum += o.f273;
  if (o.f274 === undefined) absent++;
  else sum += o.f274;
  if (o.f275 === undefined) absent++;
  else sum += o.f275;
  if (o.f276 === undefined) absent++;
  else sum += o.f276;
  if (o.f277 === undefined) absent++;
  else sum += o.f277;
  if (o.f278 === undefined) absent++;
  else sum += o.f278;
  if (o.f279 === undefined) absent++;
  else sum += o.f279;
  if (o.f280 === undefined) absent++;
  else sum += o.f280;
  if (o.f281 === undefined) absent++;
  else sum += o.f281;
  if (o.f282 === undefined) absent++;
  else sum += o.f282;
  if (o.f283 === undefined) absent++;
  else sum += o.f283;
  if (o.f284 === undefined) absent++;
  else sum += o.f284;
  if (o.f285 === undefined) absent++;
  else sum += o.f285;
  if (o.f286 === undefined) absent++;
  else sum += o.f286;
  if (o.f287 === undefined) absent++;
  else sum += o.f287;
  if (o.f288 === undefined) absent++;
  else sum += o.f288;
  if (o.f289 === undefined) absent++;
  else sum += o.f289;
  if (o.f290 === undefined) absent++;
  else sum += o.f290;
  if (o.f291 === undefined) absent++;
  else sum += o.f291;
  if (o.f292 === undefined) absent++;
  else sum += o.f292;
  if (o.f293 === undefined) absent++;
  else sum += o.f293;
  if (o.f294 === undefined) absent++;
  else sum += o.f294;
  if (o.f295 === undefined) absent++;
  else sum += o.f295;
  if (o.f296 === undefined) absent++;
  else sum += o.f296;
  if (o.f297 === undefined) absent++;
  else sum += o.f297;
  if (o.f298 === undefined) absent++;
  else sum += o.f298;
  if (o.f299 === undefined) absent++;
  else sum += o.f299;
  return absent + ":" + sum;
}
function churn(): number {
  let kept = 0;
  for (let i = 0; i < 400; i++)
    kept +=
      full30(i + 1).a +
      full31(i + 1).a +
      full32(i + 1).a +
      full33(i + 1).a +
      full34(i + 1).a +
      full35(i + 1).a +
      full36(i + 1).a +
      full39(i + 1).a +
      full40(i + 1).a +
      full41(i + 1).a +
      full47(i + 1).a +
      full48(i + 1).a +
      full49(i + 1).a +
      full63(i + 1).a +
      full64(i + 1).a +
      full65(i + 1).a +
      full66(i + 1).a +
      full129(i + 1).a +
      full300(i + 1).a;
  return kept;
}
function round(turn: number): void {
  console.log(churn());
  (globalThis as unknown as { Bun: { gc(force: boolean): void } }).Bun.gc(true);
  console.log(
    30,
    sum30(full30(turn)),
    sum30(born30(turn)),
    sum30(bornWithLast30(turn)),
    sum30(bornWithMiddle30(turn)),
    inLoop30(3),
  );
  {
    const late = born30(turn);
    late.f29 = 7;
    late.f0 = 8;
    late.f15 = 9;
    console.log(sum30(late), late.f1 === undefined, late.f0);
  }
  console.log(
    31,
    sum31(full31(turn)),
    sum31(born31(turn)),
    sum31(bornWithLast31(turn)),
    sum31(bornWithMiddle31(turn)),
    inLoop31(3),
  );
  {
    const late = born31(turn);
    late.f30 = 7;
    late.f0 = 8;
    late.f15 = 9;
    console.log(sum31(late), late.f1 === undefined, late.f0);
  }
  console.log(
    32,
    sum32(full32(turn)),
    sum32(born32(turn)),
    sum32(bornWithLast32(turn)),
    sum32(bornWithMiddle32(turn)),
    inLoop32(3),
  );
  {
    const late = born32(turn);
    late.f31 = 7;
    late.f0 = 8;
    late.f16 = 9;
    console.log(sum32(late), late.f1 === undefined, late.f0);
  }
  console.log(
    33,
    sum33(full33(turn)),
    sum33(born33(turn)),
    sum33(bornWithLast33(turn)),
    sum33(bornWithMiddle33(turn)),
    inLoop33(3),
  );
  {
    const late = born33(turn);
    late.f32 = 7;
    late.f0 = 8;
    late.f16 = 9;
    console.log(sum33(late), late.f1 === undefined, late.f0);
  }
  console.log(
    34,
    sum34(full34(turn)),
    sum34(born34(turn)),
    sum34(bornWithLast34(turn)),
    sum34(bornWithMiddle34(turn)),
    inLoop34(3),
  );
  {
    const late = born34(turn);
    late.f33 = 7;
    late.f0 = 8;
    late.f17 = 9;
    console.log(sum34(late), late.f1 === undefined, late.f0);
  }
  console.log(
    35,
    sum35(full35(turn)),
    sum35(born35(turn)),
    sum35(bornWithLast35(turn)),
    sum35(bornWithMiddle35(turn)),
    inLoop35(3),
  );
  {
    const late = born35(turn);
    late.f34 = 7;
    late.f0 = 8;
    late.f17 = 9;
    console.log(sum35(late), late.f1 === undefined, late.f0);
  }
  console.log(
    36,
    sum36(full36(turn)),
    sum36(born36(turn)),
    sum36(bornWithLast36(turn)),
    sum36(bornWithMiddle36(turn)),
    inLoop36(3),
  );
  {
    const late = born36(turn);
    late.f35 = 7;
    late.f0 = 8;
    late.f18 = 9;
    console.log(sum36(late), late.f1 === undefined, late.f0);
  }
  console.log(
    39,
    sum39(full39(turn)),
    sum39(born39(turn)),
    sum39(bornWithLast39(turn)),
    sum39(bornWithMiddle39(turn)),
    inLoop39(3),
  );
  {
    const late = born39(turn);
    late.f38 = 7;
    late.f0 = 8;
    late.f19 = 9;
    console.log(sum39(late), late.f1 === undefined, late.f0);
  }
  console.log(
    40,
    sum40(full40(turn)),
    sum40(born40(turn)),
    sum40(bornWithLast40(turn)),
    sum40(bornWithMiddle40(turn)),
    inLoop40(3),
  );
  {
    const late = born40(turn);
    late.f39 = 7;
    late.f0 = 8;
    late.f20 = 9;
    console.log(sum40(late), late.f1 === undefined, late.f0);
  }
  console.log(
    41,
    sum41(full41(turn)),
    sum41(born41(turn)),
    sum41(bornWithLast41(turn)),
    sum41(bornWithMiddle41(turn)),
    inLoop41(3),
  );
  {
    const late = born41(turn);
    late.f40 = 7;
    late.f0 = 8;
    late.f20 = 9;
    console.log(sum41(late), late.f1 === undefined, late.f0);
  }
  console.log(
    47,
    sum47(full47(turn)),
    sum47(born47(turn)),
    sum47(bornWithLast47(turn)),
    sum47(bornWithMiddle47(turn)),
    inLoop47(3),
  );
  {
    const late = born47(turn);
    late.f46 = 7;
    late.f0 = 8;
    late.f23 = 9;
    console.log(sum47(late), late.f1 === undefined, late.f0);
  }
  console.log(
    48,
    sum48(full48(turn)),
    sum48(born48(turn)),
    sum48(bornWithLast48(turn)),
    sum48(bornWithMiddle48(turn)),
    inLoop48(3),
  );
  {
    const late = born48(turn);
    late.f47 = 7;
    late.f0 = 8;
    late.f24 = 9;
    console.log(sum48(late), late.f1 === undefined, late.f0);
  }
  console.log(
    49,
    sum49(full49(turn)),
    sum49(born49(turn)),
    sum49(bornWithLast49(turn)),
    sum49(bornWithMiddle49(turn)),
    inLoop49(3),
  );
  {
    const late = born49(turn);
    late.f48 = 7;
    late.f0 = 8;
    late.f24 = 9;
    console.log(sum49(late), late.f1 === undefined, late.f0);
  }
  console.log(
    63,
    sum63(full63(turn)),
    sum63(born63(turn)),
    sum63(bornWithLast63(turn)),
    sum63(bornWithMiddle63(turn)),
    inLoop63(3),
  );
  {
    const late = born63(turn);
    late.f62 = 7;
    late.f0 = 8;
    late.f31 = 9;
    console.log(sum63(late), late.f1 === undefined, late.f0);
  }
  console.log(
    64,
    sum64(full64(turn)),
    sum64(born64(turn)),
    sum64(bornWithLast64(turn)),
    sum64(bornWithMiddle64(turn)),
    inLoop64(3),
  );
  {
    const late = born64(turn);
    late.f63 = 7;
    late.f0 = 8;
    late.f32 = 9;
    console.log(sum64(late), late.f1 === undefined, late.f0);
  }
  console.log(
    65,
    sum65(full65(turn)),
    sum65(born65(turn)),
    sum65(bornWithLast65(turn)),
    sum65(bornWithMiddle65(turn)),
    inLoop65(3),
  );
  {
    const late = born65(turn);
    late.f64 = 7;
    late.f0 = 8;
    late.f32 = 9;
    console.log(sum65(late), late.f1 === undefined, late.f0);
  }
  console.log(
    66,
    sum66(full66(turn)),
    sum66(born66(turn)),
    sum66(bornWithLast66(turn)),
    sum66(bornWithMiddle66(turn)),
    inLoop66(3),
  );
  {
    const late = born66(turn);
    late.f65 = 7;
    late.f0 = 8;
    late.f33 = 9;
    console.log(sum66(late), late.f1 === undefined, late.f0);
  }
  console.log(
    129,
    sum129(full129(turn)),
    sum129(born129(turn)),
    sum129(bornWithLast129(turn)),
    sum129(bornWithMiddle129(turn)),
    inLoop129(3),
  );
  {
    const late = born129(turn);
    late.f128 = 7;
    late.f0 = 8;
    late.f64 = 9;
    console.log(sum129(late), late.f1 === undefined, late.f0);
  }
  console.log(
    300,
    sum300(full300(turn)),
    sum300(born300(turn)),
    sum300(bornWithLast300(turn)),
    sum300(bornWithMiddle300(turn)),
    inLoop300(3),
  );
  {
    const late = born300(turn);
    late.f299 = 7;
    late.f0 = 8;
    late.f150 = 9;
    console.log(sum300(late), late.f1 === undefined, late.f0);
  }
}
round(0);
round(1);
round(2);
for (let turn = 3; turn < 5; turn++) round(turn);
