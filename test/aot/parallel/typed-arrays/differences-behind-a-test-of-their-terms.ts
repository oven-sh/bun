// Where the turn has asked whether i lies from d up, i - d and at + i - d lie from zero up, and only the length is asked; behind other tests the sign is asked too.
// STATISTIC: DifferencesProvenNonNegative >= 4
const view = new Uint8Array(32);
for (let i = 0; i < 32; i++) view[i] = i * 7 + 1;
function f0(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f1(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[at + i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f2(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[at + (i - d)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f3(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[at - d + i]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f4(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[i - d + e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f5(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[i + e - d - 1]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f6(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[2 * i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f7(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[i - e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f8(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[e + i - (d + 1)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f9(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d ? v[at + e - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f10(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f11(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[at + i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f12(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[at + (i - d)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f13(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[at - d + i]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f14(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[i - d + e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f15(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[i + e - d - 1]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f16(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[2 * i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f17(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[i - e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f18(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[e + i - (d + 1)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f19(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d <= i ? v[at + e - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f20(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f21(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[at + i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f22(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[at + (i - d)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f23(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[at - d + i]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f24(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[i - d + e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f25(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[i + e - d - 1]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f26(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[2 * i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f27(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[i - e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f28(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[e + i - (d + 1)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f29(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i > d ? v[at + e - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f30(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f31(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[at + i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f32(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[at + (i - d)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f33(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[at - d + i]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f34(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[i - d + e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f35(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[i + e - d - 1]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f36(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[2 * i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f37(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[i - e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f38(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[e + i - (d + 1)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f39(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(i < d) ? v[at + e - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f42(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(d > i) ? v[at + (i - d)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f45(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(d > i) ? v[i + e - d - 1]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f48(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = !(d > i) ? v[e + i - (d + 1)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f51(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d && e >= 0 ? v[at + i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f54(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d && e >= 0 ? v[i - d + e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f57(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d && e >= 0 ? v[i - e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f60(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i + 1 > d ? v[i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f63(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i + 1 > d ? v[at - d + i]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f66(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i + 1 > d ? v[2 * i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f69(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i + 1 > d ? v[at + e - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f72(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= e ? v[at + (i - d)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f75(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= e ? v[i + e - d - 1]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f78(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= e ? v[e + i - (d + 1)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f81(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = e >= d ? v[at + i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f84(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = e >= d ? v[i - d + e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f87(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = e >= d ? v[i - e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f90(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d >= i ? v[i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f93(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d >= i ? v[at - d + i]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f96(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d >= i ? v[2 * i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f99(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = d >= i ? v[at + e - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f102(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i !== d ? v[at + (i - d)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f105(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i !== d ? v[i + e - d - 1]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f108(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i !== d ? v[e + i - (d + 1)]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f111(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i - d >= 0 ? v[at + i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f114(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i - d >= 0 ? v[i - d + e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f117(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i - d >= 0 ? v[i - e]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f120(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d || e > 3 ? v[i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f123(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d || e > 3 ? v[at - d + i]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f126(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d || e > 3 ? v[2 * i - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
function f129(v: Uint8Array, n: number, at: number, d: number, e: number): number {
  n |= 0;
  at |= 0;
  d |= 0;
  e |= 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x = v[(i + 1) & 7]!,
      a = i >= d || e > 3 ? v[at + e - d]! : 7;
    s = (s * 3 + (a - 1) * 2 + x) % 100003;
  }
  return s;
}
const all = [
  f0,
  f1,
  f2,
  f3,
  f4,
  f5,
  f6,
  f7,
  f8,
  f9,
  f10,
  f11,
  f12,
  f13,
  f14,
  f15,
  f16,
  f17,
  f18,
  f19,
  f20,
  f21,
  f22,
  f23,
  f24,
  f25,
  f26,
  f27,
  f28,
  f29,
  f30,
  f31,
  f32,
  f33,
  f34,
  f35,
  f36,
  f37,
  f38,
  f39,
  f42,
  f45,
  f48,
  f51,
  f54,
  f57,
  f60,
  f63,
  f66,
  f69,
  f72,
  f75,
  f78,
  f81,
  f84,
  f87,
  f90,
  f93,
  f96,
  f99,
  f102,
  f105,
  f108,
  f111,
  f114,
  f117,
  f120,
  f123,
  f126,
  f129,
];
for (const f of all)
  console.log(
    f(view, 20, 4, 3, 2),
    f(view, 20, 0, -3, 1),
    f(view, 24, 8, 30, -2),
    f(view, 12, -4, 2, 5),
    f(view.subarray(4, 12), 16, 1, 2, 0),
    f(view, 5, 2147483000, 1, 2147483647),
    f(view, 5, -2147483648, -2147483648, -5),
  );
export {};
