const out: string[] = [];
function f_numbers_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_numbers_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_doubles_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_ints_ints(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_holes_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_undef_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f64_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_f32_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_u32_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_mixed_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_numbers(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_doubles(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_holes(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_undef(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_f64(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_f32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_u32(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_mixed(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function f_empty_empty(a: number[], b: number[]): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
function any(a: any, b: any): string {
  let s = 0,
    t = 0;
  for (let i = -1; i < b.length + 2; i++) {
    const x = b[i];
    let k = 0;
    for (; k < a.length; k++) if (a[k] === x) break;
    s = ((s * 7) % 100003) + k;
  }
  return s + "," + t;
}
out.push(
  "numbers numbers " +
    f_numbers_numbers(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "numbers doubles " +
    f_numbers_doubles(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
    ),
);
out.push(
  "numbers holes " +
    f_numbers_holes(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "numbers undef " +
    f_numbers_undef(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "numbers f64 " +
    f_numbers_f64(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "numbers f32 " +
    f_numbers_f32(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "numbers u32 " +
    f_numbers_u32(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "numbers mixed " +
    f_numbers_mixed(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push(
  "numbers empty " +
    f_numbers_empty(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      [] as number[],
    ),
);
out.push(
  "doubles numbers " +
    f_doubles_numbers(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "doubles doubles " +
    f_doubles_doubles([0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[], [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[]),
);
out.push(
  "doubles holes " +
    f_doubles_holes(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "doubles undef " +
    f_doubles_undef(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "doubles f64 " +
    f_doubles_f64(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "doubles f32 " +
    f_doubles_f32(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "doubles u32 " +
    f_doubles_u32(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "doubles mixed " +
    f_doubles_mixed(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push("doubles empty " + f_doubles_empty([0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[], [] as number[]));
out.push("ints ints " + f_ints_ints([0, 1, 2, 3, -4, 5, 7] as number[], [0, 1, 2, 3, -4, 5, 7] as number[]));
out.push(
  "holes numbers " +
    f_holes_numbers(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "holes doubles " +
    f_holes_doubles(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
    ),
);
out.push(
  "holes holes " +
    f_holes_holes(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "holes undef " +
    f_holes_undef(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "holes f64 " +
    f_holes_f64(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "holes f32 " +
    f_holes_f32(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "holes u32 " +
    f_holes_u32(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "holes mixed " +
    f_holes_mixed(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push(
  "holes empty " +
    f_holes_empty(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      [] as number[],
    ),
);
out.push(
  "undef numbers " +
    f_undef_numbers(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "undef doubles " +
    f_undef_doubles(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
    ),
);
out.push(
  "undef holes " +
    f_undef_holes(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "undef undef " +
    f_undef_undef(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "undef f64 " +
    f_undef_f64(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "undef f32 " +
    f_undef_f32(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "undef u32 " +
    f_undef_u32(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "undef mixed " +
    f_undef_mixed(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push("undef empty " + f_undef_empty([1, undefined, 0.5, null, NaN, 2] as any as number[], [] as number[]));
out.push(
  "f64 numbers " +
    f_f64_numbers(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "f64 doubles " +
    f_f64_doubles(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
    ),
);
out.push(
  "f64 holes " +
    f_f64_holes(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "f64 undef " +
    f_f64_undef(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "f64 f64 " +
    f_f64_f64(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "f64 f32 " +
    f_f64_f32(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "f64 u32 " +
    f_f64_u32(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "f64 mixed " +
    f_f64_mixed(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push(
  "f64 empty " +
    f_f64_empty(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [] as number[],
    ),
);
out.push(
  "f32 numbers " +
    f_f32_numbers(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "f32 doubles " +
    f_f32_doubles(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
    ),
);
out.push(
  "f32 holes " +
    f_f32_holes(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "f32 undef " +
    f_f32_undef(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "f32 f64 " +
    f_f32_f64(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "f32 f32 " +
    f_f32_f32(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "f32 u32 " +
    f_f32_u32(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "f32 mixed " +
    f_f32_mixed(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push(
  "f32 empty " +
    f_f32_empty(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [] as number[],
    ),
);
out.push(
  "u32 numbers " +
    f_u32_numbers(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "u32 doubles " +
    f_u32_doubles(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
    ),
);
out.push(
  "u32 holes " +
    f_u32_holes(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "u32 undef " +
    f_u32_undef(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "u32 f64 " +
    f_u32_f64(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "u32 f32 " +
    f_u32_f32(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "u32 u32 " +
    f_u32_u32(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "u32 mixed " +
    f_u32_mixed(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push(
  "u32 empty " + f_u32_empty(Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[], [] as number[]),
);
out.push(
  "mixed numbers " +
    f_mixed_numbers(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "mixed doubles " +
    f_mixed_doubles(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
    ),
);
out.push(
  "mixed holes " +
    f_mixed_holes(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "mixed undef " +
    f_mixed_undef(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
    ),
);
out.push(
  "mixed f64 " +
    f_mixed_f64(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "mixed f32 " +
    f_mixed_f32(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "mixed u32 " +
    f_mixed_u32(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "mixed mixed " +
    f_mixed_mixed(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push("mixed empty " + f_mixed_empty([1, "1", 0.5, {}, NaN, undefined, 7] as any as number[], [] as number[]));
out.push(
  "empty numbers " +
    f_empty_numbers(
      [] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push("empty doubles " + f_empty_doubles([] as number[], [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[]));
out.push(
  "empty holes " +
    f_empty_holes(
      [] as number[],
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push("empty undef " + f_empty_undef([] as number[], [1, undefined, 0.5, null, NaN, 2] as any as number[]));
out.push(
  "empty f64 " +
    f_empty_f64(
      [] as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "empty f32 " +
    f_empty_f32(
      [] as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "empty u32 " + f_empty_u32([] as number[], Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[]),
);
out.push("empty mixed " + f_empty_mixed([] as number[], [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[]));
out.push("empty empty " + f_empty_empty([] as number[], [] as number[]));
out.push(
  "any numbers " +
    any(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any(
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ),
);
out.push(
  "any doubles " +
    any(
      [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any([0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[], [0.5, 1.5, NaN, -0, 0, 2.5, 1e300] as number[]),
);
out.push(
  "any ints " +
    any(
      [0, 1, 2, 3, -4, 5, 7] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any([0, 1, 2, 3, -4, 5, 7] as number[], [0, 1, 2, 3, -4, 5, 7] as number[]),
);
out.push(
  "any holes " +
    any(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any(
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
      (() => {
        const l: number[] = [1, 0.5, 3, 4, NaN];
        delete (l as any)[1];
        delete (l as any)[3];
        return l;
      })(),
    ),
);
out.push(
  "any undef " +
    any(
      [1, undefined, 0.5, null, NaN, 2] as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any([1, undefined, 0.5, null, NaN, 2] as any as number[], [1, undefined, 0.5, null, NaN, 2] as any as number[]),
);
out.push(
  "any f64 " +
    any(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any(
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Float64Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "any f32 " +
    any(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any(
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
      Float32Array.from([
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ]) as any as number[],
    ),
);
out.push(
  "any u32 " +
    any(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any(
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
      Uint32Array.from([0, 1, 4294967295, 7, 2147483648]) as any as number[],
    ),
);
out.push(
  "any mixed " +
    any(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any(
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
      [1, "1", 0.5, {}, NaN, undefined, 7] as any as number[],
    ),
);
out.push(
  "any empty " +
    any(
      [] as number[],
      [
        0,
        -0,
        1,
        -1,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        2147483648,
        4294967295,
        9007199254740992,
        1e300,
        5e-324,
        7,
        7.5,
      ] as number[],
    ) +
    any([] as number[], [] as number[]),
);
console.log(out.join("\n"));
