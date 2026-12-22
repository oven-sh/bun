declare const console: any;
declare function memoryUsageStatistics(): any;
declare function fullGC(): void;
const holders: any[] = [];
const kinds = ["Function", "NativeExecutable", "Structure", "PropertyTable", "GetterSetter", "Object"];
function count(): number[] {
  fullGC();
  fullGC();
  const counts = memoryUsageStatistics().objectTypeCounts;
  return kinds.map(kind => counts[kind] || 0);
}
let before = count();
function census(label: string): void {
  const now = count();
  let line = label + ": ";
  for (let i = 0; i < kinds.length; i++)
    line += (i ? ", " : "") + kinds[i] + " " + Math.round((now[i] - before[i]) / 10) * 10;
  if (label) console.log(line);
  before = now;
}
class C0 {
  x = 0;
  m0_of0(a: number): number {
    return a + this.x + 0;
  }
  m1_of0(a: number): number {
    return a + this.x + 1;
  }
  m2_of0(a: number): number {
    return a + this.x + 2;
  }
  m3_of0(a: number): number {
    return a + this.x + 3;
  }
  m4_of0(a: number): number {
    return a + this.x + 4;
  }
  m5_of0(a: number): number {
    return a + this.x + 5;
  }
  get g_of0(): number {
    return this.x;
  }
  static s_of0(): number {
    return 0;
  }
}
class C1 {
  x = 1;
  m0_of1(a: number): number {
    return a + this.x + 0;
  }
  m1_of1(a: number): number {
    return a + this.x + 1;
  }
  m2_of1(a: number): number {
    return a + this.x + 2;
  }
  m3_of1(a: number): number {
    return a + this.x + 3;
  }
  m4_of1(a: number): number {
    return a + this.x + 4;
  }
  m5_of1(a: number): number {
    return a + this.x + 5;
  }
  get g_of1(): number {
    return this.x;
  }
  static s_of1(): number {
    return 1;
  }
}
class C2 {
  x = 2;
  m0_of2(a: number): number {
    return a + this.x + 0;
  }
  m1_of2(a: number): number {
    return a + this.x + 1;
  }
  m2_of2(a: number): number {
    return a + this.x + 2;
  }
  m3_of2(a: number): number {
    return a + this.x + 3;
  }
  m4_of2(a: number): number {
    return a + this.x + 4;
  }
  m5_of2(a: number): number {
    return a + this.x + 5;
  }
  get g_of2(): number {
    return this.x;
  }
  static s_of2(): number {
    return 2;
  }
}
class C3 {
  x = 3;
  m0_of3(a: number): number {
    return a + this.x + 0;
  }
  m1_of3(a: number): number {
    return a + this.x + 1;
  }
  m2_of3(a: number): number {
    return a + this.x + 2;
  }
  m3_of3(a: number): number {
    return a + this.x + 3;
  }
  m4_of3(a: number): number {
    return a + this.x + 4;
  }
  m5_of3(a: number): number {
    return a + this.x + 5;
  }
  get g_of3(): number {
    return this.x;
  }
  static s_of3(): number {
    return 3;
  }
}
class C4 {
  x = 4;
  m0_of4(a: number): number {
    return a + this.x + 0;
  }
  m1_of4(a: number): number {
    return a + this.x + 1;
  }
  m2_of4(a: number): number {
    return a + this.x + 2;
  }
  m3_of4(a: number): number {
    return a + this.x + 3;
  }
  m4_of4(a: number): number {
    return a + this.x + 4;
  }
  m5_of4(a: number): number {
    return a + this.x + 5;
  }
  get g_of4(): number {
    return this.x;
  }
  static s_of4(): number {
    return 4;
  }
}
class C5 {
  x = 5;
  m0_of5(a: number): number {
    return a + this.x + 0;
  }
  m1_of5(a: number): number {
    return a + this.x + 1;
  }
  m2_of5(a: number): number {
    return a + this.x + 2;
  }
  m3_of5(a: number): number {
    return a + this.x + 3;
  }
  m4_of5(a: number): number {
    return a + this.x + 4;
  }
  m5_of5(a: number): number {
    return a + this.x + 5;
  }
  get g_of5(): number {
    return this.x;
  }
  static s_of5(): number {
    return 5;
  }
}
class C6 {
  x = 6;
  m0_of6(a: number): number {
    return a + this.x + 0;
  }
  m1_of6(a: number): number {
    return a + this.x + 1;
  }
  m2_of6(a: number): number {
    return a + this.x + 2;
  }
  m3_of6(a: number): number {
    return a + this.x + 3;
  }
  m4_of6(a: number): number {
    return a + this.x + 4;
  }
  m5_of6(a: number): number {
    return a + this.x + 5;
  }
  get g_of6(): number {
    return this.x;
  }
  static s_of6(): number {
    return 6;
  }
}
class C7 {
  x = 7;
  m0_of7(a: number): number {
    return a + this.x + 0;
  }
  m1_of7(a: number): number {
    return a + this.x + 1;
  }
  m2_of7(a: number): number {
    return a + this.x + 2;
  }
  m3_of7(a: number): number {
    return a + this.x + 3;
  }
  m4_of7(a: number): number {
    return a + this.x + 4;
  }
  m5_of7(a: number): number {
    return a + this.x + 5;
  }
  get g_of7(): number {
    return this.x;
  }
  static s_of7(): number {
    return 7;
  }
}
class C8 {
  x = 8;
  m0_of8(a: number): number {
    return a + this.x + 0;
  }
  m1_of8(a: number): number {
    return a + this.x + 1;
  }
  m2_of8(a: number): number {
    return a + this.x + 2;
  }
  m3_of8(a: number): number {
    return a + this.x + 3;
  }
  m4_of8(a: number): number {
    return a + this.x + 4;
  }
  m5_of8(a: number): number {
    return a + this.x + 5;
  }
  get g_of8(): number {
    return this.x;
  }
  static s_of8(): number {
    return 8;
  }
}
class C9 {
  x = 9;
  m0_of9(a: number): number {
    return a + this.x + 0;
  }
  m1_of9(a: number): number {
    return a + this.x + 1;
  }
  m2_of9(a: number): number {
    return a + this.x + 2;
  }
  m3_of9(a: number): number {
    return a + this.x + 3;
  }
  m4_of9(a: number): number {
    return a + this.x + 4;
  }
  m5_of9(a: number): number {
    return a + this.x + 5;
  }
  get g_of9(): number {
    return this.x;
  }
  static s_of9(): number {
    return 9;
  }
}
class C10 {
  x = 10;
  m0_of10(a: number): number {
    return a + this.x + 0;
  }
  m1_of10(a: number): number {
    return a + this.x + 1;
  }
  m2_of10(a: number): number {
    return a + this.x + 2;
  }
  m3_of10(a: number): number {
    return a + this.x + 3;
  }
  m4_of10(a: number): number {
    return a + this.x + 4;
  }
  m5_of10(a: number): number {
    return a + this.x + 5;
  }
  get g_of10(): number {
    return this.x;
  }
  static s_of10(): number {
    return 10;
  }
}
class C11 {
  x = 11;
  m0_of11(a: number): number {
    return a + this.x + 0;
  }
  m1_of11(a: number): number {
    return a + this.x + 1;
  }
  m2_of11(a: number): number {
    return a + this.x + 2;
  }
  m3_of11(a: number): number {
    return a + this.x + 3;
  }
  m4_of11(a: number): number {
    return a + this.x + 4;
  }
  m5_of11(a: number): number {
    return a + this.x + 5;
  }
  get g_of11(): number {
    return this.x;
  }
  static s_of11(): number {
    return 11;
  }
}
class C12 {
  x = 12;
  m0_of12(a: number): number {
    return a + this.x + 0;
  }
  m1_of12(a: number): number {
    return a + this.x + 1;
  }
  m2_of12(a: number): number {
    return a + this.x + 2;
  }
  m3_of12(a: number): number {
    return a + this.x + 3;
  }
  m4_of12(a: number): number {
    return a + this.x + 4;
  }
  m5_of12(a: number): number {
    return a + this.x + 5;
  }
  get g_of12(): number {
    return this.x;
  }
  static s_of12(): number {
    return 12;
  }
}
class C13 {
  x = 13;
  m0_of13(a: number): number {
    return a + this.x + 0;
  }
  m1_of13(a: number): number {
    return a + this.x + 1;
  }
  m2_of13(a: number): number {
    return a + this.x + 2;
  }
  m3_of13(a: number): number {
    return a + this.x + 3;
  }
  m4_of13(a: number): number {
    return a + this.x + 4;
  }
  m5_of13(a: number): number {
    return a + this.x + 5;
  }
  get g_of13(): number {
    return this.x;
  }
  static s_of13(): number {
    return 13;
  }
}
class C14 {
  x = 14;
  m0_of14(a: number): number {
    return a + this.x + 0;
  }
  m1_of14(a: number): number {
    return a + this.x + 1;
  }
  m2_of14(a: number): number {
    return a + this.x + 2;
  }
  m3_of14(a: number): number {
    return a + this.x + 3;
  }
  m4_of14(a: number): number {
    return a + this.x + 4;
  }
  m5_of14(a: number): number {
    return a + this.x + 5;
  }
  get g_of14(): number {
    return this.x;
  }
  static s_of14(): number {
    return 14;
  }
}
class C15 {
  x = 15;
  m0_of15(a: number): number {
    return a + this.x + 0;
  }
  m1_of15(a: number): number {
    return a + this.x + 1;
  }
  m2_of15(a: number): number {
    return a + this.x + 2;
  }
  m3_of15(a: number): number {
    return a + this.x + 3;
  }
  m4_of15(a: number): number {
    return a + this.x + 4;
  }
  m5_of15(a: number): number {
    return a + this.x + 5;
  }
  get g_of15(): number {
    return this.x;
  }
  static s_of15(): number {
    return 15;
  }
}
class C16 {
  x = 16;
  m0_of16(a: number): number {
    return a + this.x + 0;
  }
  m1_of16(a: number): number {
    return a + this.x + 1;
  }
  m2_of16(a: number): number {
    return a + this.x + 2;
  }
  m3_of16(a: number): number {
    return a + this.x + 3;
  }
  m4_of16(a: number): number {
    return a + this.x + 4;
  }
  m5_of16(a: number): number {
    return a + this.x + 5;
  }
  get g_of16(): number {
    return this.x;
  }
  static s_of16(): number {
    return 16;
  }
}
class C17 {
  x = 17;
  m0_of17(a: number): number {
    return a + this.x + 0;
  }
  m1_of17(a: number): number {
    return a + this.x + 1;
  }
  m2_of17(a: number): number {
    return a + this.x + 2;
  }
  m3_of17(a: number): number {
    return a + this.x + 3;
  }
  m4_of17(a: number): number {
    return a + this.x + 4;
  }
  m5_of17(a: number): number {
    return a + this.x + 5;
  }
  get g_of17(): number {
    return this.x;
  }
  static s_of17(): number {
    return 17;
  }
}
class C18 {
  x = 18;
  m0_of18(a: number): number {
    return a + this.x + 0;
  }
  m1_of18(a: number): number {
    return a + this.x + 1;
  }
  m2_of18(a: number): number {
    return a + this.x + 2;
  }
  m3_of18(a: number): number {
    return a + this.x + 3;
  }
  m4_of18(a: number): number {
    return a + this.x + 4;
  }
  m5_of18(a: number): number {
    return a + this.x + 5;
  }
  get g_of18(): number {
    return this.x;
  }
  static s_of18(): number {
    return 18;
  }
}
class C19 {
  x = 19;
  m0_of19(a: number): number {
    return a + this.x + 0;
  }
  m1_of19(a: number): number {
    return a + this.x + 1;
  }
  m2_of19(a: number): number {
    return a + this.x + 2;
  }
  m3_of19(a: number): number {
    return a + this.x + 3;
  }
  m4_of19(a: number): number {
    return a + this.x + 4;
  }
  m5_of19(a: number): number {
    return a + this.x + 5;
  }
  get g_of19(): number {
    return this.x;
  }
  static s_of19(): number {
    return 19;
  }
}
class C20 {
  x = 20;
  m0_of20(a: number): number {
    return a + this.x + 0;
  }
  m1_of20(a: number): number {
    return a + this.x + 1;
  }
  m2_of20(a: number): number {
    return a + this.x + 2;
  }
  m3_of20(a: number): number {
    return a + this.x + 3;
  }
  m4_of20(a: number): number {
    return a + this.x + 4;
  }
  m5_of20(a: number): number {
    return a + this.x + 5;
  }
  get g_of20(): number {
    return this.x;
  }
  static s_of20(): number {
    return 20;
  }
}
class C21 {
  x = 21;
  m0_of21(a: number): number {
    return a + this.x + 0;
  }
  m1_of21(a: number): number {
    return a + this.x + 1;
  }
  m2_of21(a: number): number {
    return a + this.x + 2;
  }
  m3_of21(a: number): number {
    return a + this.x + 3;
  }
  m4_of21(a: number): number {
    return a + this.x + 4;
  }
  m5_of21(a: number): number {
    return a + this.x + 5;
  }
  get g_of21(): number {
    return this.x;
  }
  static s_of21(): number {
    return 21;
  }
}
class C22 {
  x = 22;
  m0_of22(a: number): number {
    return a + this.x + 0;
  }
  m1_of22(a: number): number {
    return a + this.x + 1;
  }
  m2_of22(a: number): number {
    return a + this.x + 2;
  }
  m3_of22(a: number): number {
    return a + this.x + 3;
  }
  m4_of22(a: number): number {
    return a + this.x + 4;
  }
  m5_of22(a: number): number {
    return a + this.x + 5;
  }
  get g_of22(): number {
    return this.x;
  }
  static s_of22(): number {
    return 22;
  }
}
class C23 {
  x = 23;
  m0_of23(a: number): number {
    return a + this.x + 0;
  }
  m1_of23(a: number): number {
    return a + this.x + 1;
  }
  m2_of23(a: number): number {
    return a + this.x + 2;
  }
  m3_of23(a: number): number {
    return a + this.x + 3;
  }
  m4_of23(a: number): number {
    return a + this.x + 4;
  }
  m5_of23(a: number): number {
    return a + this.x + 5;
  }
  get g_of23(): number {
    return this.x;
  }
  static s_of23(): number {
    return 23;
  }
}
class C24 {
  x = 24;
  m0_of24(a: number): number {
    return a + this.x + 0;
  }
  m1_of24(a: number): number {
    return a + this.x + 1;
  }
  m2_of24(a: number): number {
    return a + this.x + 2;
  }
  m3_of24(a: number): number {
    return a + this.x + 3;
  }
  m4_of24(a: number): number {
    return a + this.x + 4;
  }
  m5_of24(a: number): number {
    return a + this.x + 5;
  }
  get g_of24(): number {
    return this.x;
  }
  static s_of24(): number {
    return 24;
  }
}
class C25 {
  x = 25;
  m0_of25(a: number): number {
    return a + this.x + 0;
  }
  m1_of25(a: number): number {
    return a + this.x + 1;
  }
  m2_of25(a: number): number {
    return a + this.x + 2;
  }
  m3_of25(a: number): number {
    return a + this.x + 3;
  }
  m4_of25(a: number): number {
    return a + this.x + 4;
  }
  m5_of25(a: number): number {
    return a + this.x + 5;
  }
  get g_of25(): number {
    return this.x;
  }
  static s_of25(): number {
    return 25;
  }
}
class C26 {
  x = 26;
  m0_of26(a: number): number {
    return a + this.x + 0;
  }
  m1_of26(a: number): number {
    return a + this.x + 1;
  }
  m2_of26(a: number): number {
    return a + this.x + 2;
  }
  m3_of26(a: number): number {
    return a + this.x + 3;
  }
  m4_of26(a: number): number {
    return a + this.x + 4;
  }
  m5_of26(a: number): number {
    return a + this.x + 5;
  }
  get g_of26(): number {
    return this.x;
  }
  static s_of26(): number {
    return 26;
  }
}
class C27 {
  x = 27;
  m0_of27(a: number): number {
    return a + this.x + 0;
  }
  m1_of27(a: number): number {
    return a + this.x + 1;
  }
  m2_of27(a: number): number {
    return a + this.x + 2;
  }
  m3_of27(a: number): number {
    return a + this.x + 3;
  }
  m4_of27(a: number): number {
    return a + this.x + 4;
  }
  m5_of27(a: number): number {
    return a + this.x + 5;
  }
  get g_of27(): number {
    return this.x;
  }
  static s_of27(): number {
    return 27;
  }
}
class C28 {
  x = 28;
  m0_of28(a: number): number {
    return a + this.x + 0;
  }
  m1_of28(a: number): number {
    return a + this.x + 1;
  }
  m2_of28(a: number): number {
    return a + this.x + 2;
  }
  m3_of28(a: number): number {
    return a + this.x + 3;
  }
  m4_of28(a: number): number {
    return a + this.x + 4;
  }
  m5_of28(a: number): number {
    return a + this.x + 5;
  }
  get g_of28(): number {
    return this.x;
  }
  static s_of28(): number {
    return 28;
  }
}
class C29 {
  x = 29;
  m0_of29(a: number): number {
    return a + this.x + 0;
  }
  m1_of29(a: number): number {
    return a + this.x + 1;
  }
  m2_of29(a: number): number {
    return a + this.x + 2;
  }
  m3_of29(a: number): number {
    return a + this.x + 3;
  }
  m4_of29(a: number): number {
    return a + this.x + 4;
  }
  m5_of29(a: number): number {
    return a + this.x + 5;
  }
  get g_of29(): number {
    return this.x;
  }
  static s_of29(): number {
    return 29;
  }
}
class C30 {
  x = 30;
  m0_of30(a: number): number {
    return a + this.x + 0;
  }
  m1_of30(a: number): number {
    return a + this.x + 1;
  }
  m2_of30(a: number): number {
    return a + this.x + 2;
  }
  m3_of30(a: number): number {
    return a + this.x + 3;
  }
  m4_of30(a: number): number {
    return a + this.x + 4;
  }
  m5_of30(a: number): number {
    return a + this.x + 5;
  }
  get g_of30(): number {
    return this.x;
  }
  static s_of30(): number {
    return 30;
  }
}
class C31 {
  x = 31;
  m0_of31(a: number): number {
    return a + this.x + 0;
  }
  m1_of31(a: number): number {
    return a + this.x + 1;
  }
  m2_of31(a: number): number {
    return a + this.x + 2;
  }
  m3_of31(a: number): number {
    return a + this.x + 3;
  }
  m4_of31(a: number): number {
    return a + this.x + 4;
  }
  m5_of31(a: number): number {
    return a + this.x + 5;
  }
  get g_of31(): number {
    return this.x;
  }
  static s_of31(): number {
    return 31;
  }
}
class C32 {
  x = 32;
  m0_of32(a: number): number {
    return a + this.x + 0;
  }
  m1_of32(a: number): number {
    return a + this.x + 1;
  }
  m2_of32(a: number): number {
    return a + this.x + 2;
  }
  m3_of32(a: number): number {
    return a + this.x + 3;
  }
  m4_of32(a: number): number {
    return a + this.x + 4;
  }
  m5_of32(a: number): number {
    return a + this.x + 5;
  }
  get g_of32(): number {
    return this.x;
  }
  static s_of32(): number {
    return 32;
  }
}
class C33 {
  x = 33;
  m0_of33(a: number): number {
    return a + this.x + 0;
  }
  m1_of33(a: number): number {
    return a + this.x + 1;
  }
  m2_of33(a: number): number {
    return a + this.x + 2;
  }
  m3_of33(a: number): number {
    return a + this.x + 3;
  }
  m4_of33(a: number): number {
    return a + this.x + 4;
  }
  m5_of33(a: number): number {
    return a + this.x + 5;
  }
  get g_of33(): number {
    return this.x;
  }
  static s_of33(): number {
    return 33;
  }
}
class C34 {
  x = 34;
  m0_of34(a: number): number {
    return a + this.x + 0;
  }
  m1_of34(a: number): number {
    return a + this.x + 1;
  }
  m2_of34(a: number): number {
    return a + this.x + 2;
  }
  m3_of34(a: number): number {
    return a + this.x + 3;
  }
  m4_of34(a: number): number {
    return a + this.x + 4;
  }
  m5_of34(a: number): number {
    return a + this.x + 5;
  }
  get g_of34(): number {
    return this.x;
  }
  static s_of34(): number {
    return 34;
  }
}
class C35 {
  x = 35;
  m0_of35(a: number): number {
    return a + this.x + 0;
  }
  m1_of35(a: number): number {
    return a + this.x + 1;
  }
  m2_of35(a: number): number {
    return a + this.x + 2;
  }
  m3_of35(a: number): number {
    return a + this.x + 3;
  }
  m4_of35(a: number): number {
    return a + this.x + 4;
  }
  m5_of35(a: number): number {
    return a + this.x + 5;
  }
  get g_of35(): number {
    return this.x;
  }
  static s_of35(): number {
    return 35;
  }
}
class C36 {
  x = 36;
  m0_of36(a: number): number {
    return a + this.x + 0;
  }
  m1_of36(a: number): number {
    return a + this.x + 1;
  }
  m2_of36(a: number): number {
    return a + this.x + 2;
  }
  m3_of36(a: number): number {
    return a + this.x + 3;
  }
  m4_of36(a: number): number {
    return a + this.x + 4;
  }
  m5_of36(a: number): number {
    return a + this.x + 5;
  }
  get g_of36(): number {
    return this.x;
  }
  static s_of36(): number {
    return 36;
  }
}
class C37 {
  x = 37;
  m0_of37(a: number): number {
    return a + this.x + 0;
  }
  m1_of37(a: number): number {
    return a + this.x + 1;
  }
  m2_of37(a: number): number {
    return a + this.x + 2;
  }
  m3_of37(a: number): number {
    return a + this.x + 3;
  }
  m4_of37(a: number): number {
    return a + this.x + 4;
  }
  m5_of37(a: number): number {
    return a + this.x + 5;
  }
  get g_of37(): number {
    return this.x;
  }
  static s_of37(): number {
    return 37;
  }
}
class C38 {
  x = 38;
  m0_of38(a: number): number {
    return a + this.x + 0;
  }
  m1_of38(a: number): number {
    return a + this.x + 1;
  }
  m2_of38(a: number): number {
    return a + this.x + 2;
  }
  m3_of38(a: number): number {
    return a + this.x + 3;
  }
  m4_of38(a: number): number {
    return a + this.x + 4;
  }
  m5_of38(a: number): number {
    return a + this.x + 5;
  }
  get g_of38(): number {
    return this.x;
  }
  static s_of38(): number {
    return 38;
  }
}
class C39 {
  x = 39;
  m0_of39(a: number): number {
    return a + this.x + 0;
  }
  m1_of39(a: number): number {
    return a + this.x + 1;
  }
  m2_of39(a: number): number {
    return a + this.x + 2;
  }
  m3_of39(a: number): number {
    return a + this.x + 3;
  }
  m4_of39(a: number): number {
    return a + this.x + 4;
  }
  m5_of39(a: number): number {
    return a + this.x + 5;
  }
  get g_of39(): number {
    return this.x;
  }
  static s_of39(): number {
    return 39;
  }
}
class C40 {
  x = 40;
  m0_of40(a: number): number {
    return a + this.x + 0;
  }
  m1_of40(a: number): number {
    return a + this.x + 1;
  }
  m2_of40(a: number): number {
    return a + this.x + 2;
  }
  m3_of40(a: number): number {
    return a + this.x + 3;
  }
  m4_of40(a: number): number {
    return a + this.x + 4;
  }
  m5_of40(a: number): number {
    return a + this.x + 5;
  }
  get g_of40(): number {
    return this.x;
  }
  static s_of40(): number {
    return 40;
  }
}
class C41 {
  x = 41;
  m0_of41(a: number): number {
    return a + this.x + 0;
  }
  m1_of41(a: number): number {
    return a + this.x + 1;
  }
  m2_of41(a: number): number {
    return a + this.x + 2;
  }
  m3_of41(a: number): number {
    return a + this.x + 3;
  }
  m4_of41(a: number): number {
    return a + this.x + 4;
  }
  m5_of41(a: number): number {
    return a + this.x + 5;
  }
  get g_of41(): number {
    return this.x;
  }
  static s_of41(): number {
    return 41;
  }
}
class C42 {
  x = 42;
  m0_of42(a: number): number {
    return a + this.x + 0;
  }
  m1_of42(a: number): number {
    return a + this.x + 1;
  }
  m2_of42(a: number): number {
    return a + this.x + 2;
  }
  m3_of42(a: number): number {
    return a + this.x + 3;
  }
  m4_of42(a: number): number {
    return a + this.x + 4;
  }
  m5_of42(a: number): number {
    return a + this.x + 5;
  }
  get g_of42(): number {
    return this.x;
  }
  static s_of42(): number {
    return 42;
  }
}
class C43 {
  x = 43;
  m0_of43(a: number): number {
    return a + this.x + 0;
  }
  m1_of43(a: number): number {
    return a + this.x + 1;
  }
  m2_of43(a: number): number {
    return a + this.x + 2;
  }
  m3_of43(a: number): number {
    return a + this.x + 3;
  }
  m4_of43(a: number): number {
    return a + this.x + 4;
  }
  m5_of43(a: number): number {
    return a + this.x + 5;
  }
  get g_of43(): number {
    return this.x;
  }
  static s_of43(): number {
    return 43;
  }
}
class C44 {
  x = 44;
  m0_of44(a: number): number {
    return a + this.x + 0;
  }
  m1_of44(a: number): number {
    return a + this.x + 1;
  }
  m2_of44(a: number): number {
    return a + this.x + 2;
  }
  m3_of44(a: number): number {
    return a + this.x + 3;
  }
  m4_of44(a: number): number {
    return a + this.x + 4;
  }
  m5_of44(a: number): number {
    return a + this.x + 5;
  }
  get g_of44(): number {
    return this.x;
  }
  static s_of44(): number {
    return 44;
  }
}
class C45 {
  x = 45;
  m0_of45(a: number): number {
    return a + this.x + 0;
  }
  m1_of45(a: number): number {
    return a + this.x + 1;
  }
  m2_of45(a: number): number {
    return a + this.x + 2;
  }
  m3_of45(a: number): number {
    return a + this.x + 3;
  }
  m4_of45(a: number): number {
    return a + this.x + 4;
  }
  m5_of45(a: number): number {
    return a + this.x + 5;
  }
  get g_of45(): number {
    return this.x;
  }
  static s_of45(): number {
    return 45;
  }
}
class C46 {
  x = 46;
  m0_of46(a: number): number {
    return a + this.x + 0;
  }
  m1_of46(a: number): number {
    return a + this.x + 1;
  }
  m2_of46(a: number): number {
    return a + this.x + 2;
  }
  m3_of46(a: number): number {
    return a + this.x + 3;
  }
  m4_of46(a: number): number {
    return a + this.x + 4;
  }
  m5_of46(a: number): number {
    return a + this.x + 5;
  }
  get g_of46(): number {
    return this.x;
  }
  static s_of46(): number {
    return 46;
  }
}
class C47 {
  x = 47;
  m0_of47(a: number): number {
    return a + this.x + 0;
  }
  m1_of47(a: number): number {
    return a + this.x + 1;
  }
  m2_of47(a: number): number {
    return a + this.x + 2;
  }
  m3_of47(a: number): number {
    return a + this.x + 3;
  }
  m4_of47(a: number): number {
    return a + this.x + 4;
  }
  m5_of47(a: number): number {
    return a + this.x + 5;
  }
  get g_of47(): number {
    return this.x;
  }
  static s_of47(): number {
    return 47;
  }
}
class C48 {
  x = 48;
  m0_of48(a: number): number {
    return a + this.x + 0;
  }
  m1_of48(a: number): number {
    return a + this.x + 1;
  }
  m2_of48(a: number): number {
    return a + this.x + 2;
  }
  m3_of48(a: number): number {
    return a + this.x + 3;
  }
  m4_of48(a: number): number {
    return a + this.x + 4;
  }
  m5_of48(a: number): number {
    return a + this.x + 5;
  }
  get g_of48(): number {
    return this.x;
  }
  static s_of48(): number {
    return 48;
  }
}
class C49 {
  x = 49;
  m0_of49(a: number): number {
    return a + this.x + 0;
  }
  m1_of49(a: number): number {
    return a + this.x + 1;
  }
  m2_of49(a: number): number {
    return a + this.x + 2;
  }
  m3_of49(a: number): number {
    return a + this.x + 3;
  }
  m4_of49(a: number): number {
    return a + this.x + 4;
  }
  m5_of49(a: number): number {
    return a + this.x + 5;
  }
  get g_of49(): number {
    return this.x;
  }
  static s_of49(): number {
    return 49;
  }
}
class C50 {
  x = 50;
  m0_of50(a: number): number {
    return a + this.x + 0;
  }
  m1_of50(a: number): number {
    return a + this.x + 1;
  }
  m2_of50(a: number): number {
    return a + this.x + 2;
  }
  m3_of50(a: number): number {
    return a + this.x + 3;
  }
  m4_of50(a: number): number {
    return a + this.x + 4;
  }
  m5_of50(a: number): number {
    return a + this.x + 5;
  }
  get g_of50(): number {
    return this.x;
  }
  static s_of50(): number {
    return 50;
  }
}
class C51 {
  x = 51;
  m0_of51(a: number): number {
    return a + this.x + 0;
  }
  m1_of51(a: number): number {
    return a + this.x + 1;
  }
  m2_of51(a: number): number {
    return a + this.x + 2;
  }
  m3_of51(a: number): number {
    return a + this.x + 3;
  }
  m4_of51(a: number): number {
    return a + this.x + 4;
  }
  m5_of51(a: number): number {
    return a + this.x + 5;
  }
  get g_of51(): number {
    return this.x;
  }
  static s_of51(): number {
    return 51;
  }
}
class C52 {
  x = 52;
  m0_of52(a: number): number {
    return a + this.x + 0;
  }
  m1_of52(a: number): number {
    return a + this.x + 1;
  }
  m2_of52(a: number): number {
    return a + this.x + 2;
  }
  m3_of52(a: number): number {
    return a + this.x + 3;
  }
  m4_of52(a: number): number {
    return a + this.x + 4;
  }
  m5_of52(a: number): number {
    return a + this.x + 5;
  }
  get g_of52(): number {
    return this.x;
  }
  static s_of52(): number {
    return 52;
  }
}
class C53 {
  x = 53;
  m0_of53(a: number): number {
    return a + this.x + 0;
  }
  m1_of53(a: number): number {
    return a + this.x + 1;
  }
  m2_of53(a: number): number {
    return a + this.x + 2;
  }
  m3_of53(a: number): number {
    return a + this.x + 3;
  }
  m4_of53(a: number): number {
    return a + this.x + 4;
  }
  m5_of53(a: number): number {
    return a + this.x + 5;
  }
  get g_of53(): number {
    return this.x;
  }
  static s_of53(): number {
    return 53;
  }
}
class C54 {
  x = 54;
  m0_of54(a: number): number {
    return a + this.x + 0;
  }
  m1_of54(a: number): number {
    return a + this.x + 1;
  }
  m2_of54(a: number): number {
    return a + this.x + 2;
  }
  m3_of54(a: number): number {
    return a + this.x + 3;
  }
  m4_of54(a: number): number {
    return a + this.x + 4;
  }
  m5_of54(a: number): number {
    return a + this.x + 5;
  }
  get g_of54(): number {
    return this.x;
  }
  static s_of54(): number {
    return 54;
  }
}
class C55 {
  x = 55;
  m0_of55(a: number): number {
    return a + this.x + 0;
  }
  m1_of55(a: number): number {
    return a + this.x + 1;
  }
  m2_of55(a: number): number {
    return a + this.x + 2;
  }
  m3_of55(a: number): number {
    return a + this.x + 3;
  }
  m4_of55(a: number): number {
    return a + this.x + 4;
  }
  m5_of55(a: number): number {
    return a + this.x + 5;
  }
  get g_of55(): number {
    return this.x;
  }
  static s_of55(): number {
    return 55;
  }
}
class C56 {
  x = 56;
  m0_of56(a: number): number {
    return a + this.x + 0;
  }
  m1_of56(a: number): number {
    return a + this.x + 1;
  }
  m2_of56(a: number): number {
    return a + this.x + 2;
  }
  m3_of56(a: number): number {
    return a + this.x + 3;
  }
  m4_of56(a: number): number {
    return a + this.x + 4;
  }
  m5_of56(a: number): number {
    return a + this.x + 5;
  }
  get g_of56(): number {
    return this.x;
  }
  static s_of56(): number {
    return 56;
  }
}
class C57 {
  x = 57;
  m0_of57(a: number): number {
    return a + this.x + 0;
  }
  m1_of57(a: number): number {
    return a + this.x + 1;
  }
  m2_of57(a: number): number {
    return a + this.x + 2;
  }
  m3_of57(a: number): number {
    return a + this.x + 3;
  }
  m4_of57(a: number): number {
    return a + this.x + 4;
  }
  m5_of57(a: number): number {
    return a + this.x + 5;
  }
  get g_of57(): number {
    return this.x;
  }
  static s_of57(): number {
    return 57;
  }
}
class C58 {
  x = 58;
  m0_of58(a: number): number {
    return a + this.x + 0;
  }
  m1_of58(a: number): number {
    return a + this.x + 1;
  }
  m2_of58(a: number): number {
    return a + this.x + 2;
  }
  m3_of58(a: number): number {
    return a + this.x + 3;
  }
  m4_of58(a: number): number {
    return a + this.x + 4;
  }
  m5_of58(a: number): number {
    return a + this.x + 5;
  }
  get g_of58(): number {
    return this.x;
  }
  static s_of58(): number {
    return 58;
  }
}
class C59 {
  x = 59;
  m0_of59(a: number): number {
    return a + this.x + 0;
  }
  m1_of59(a: number): number {
    return a + this.x + 1;
  }
  m2_of59(a: number): number {
    return a + this.x + 2;
  }
  m3_of59(a: number): number {
    return a + this.x + 3;
  }
  m4_of59(a: number): number {
    return a + this.x + 4;
  }
  m5_of59(a: number): number {
    return a + this.x + 5;
  }
  get g_of59(): number {
    return this.x;
  }
  static s_of59(): number {
    return 59;
  }
}
console.log("heap cells of six kinds, more than at the line before, to the nearest ten");
holders.push(0);
holders.pop();
census("");
census("");
census("");
census("declared");
holders.push(C0);
holders.push(C1);
holders.push(C2);
holders.push(C3);
holders.push(C4);
holders.push(C5);
holders.push(C6);
holders.push(C7);
holders.push(C8);
holders.push(C9);
holders.push(C10);
holders.push(C11);
holders.push(C12);
holders.push(C13);
holders.push(C14);
holders.push(C15);
holders.push(C16);
holders.push(C17);
holders.push(C18);
holders.push(C19);
holders.push(C20);
holders.push(C21);
holders.push(C22);
holders.push(C23);
holders.push(C24);
holders.push(C25);
holders.push(C26);
holders.push(C27);
holders.push(C28);
holders.push(C29);
holders.push(C30);
holders.push(C31);
holders.push(C32);
holders.push(C33);
holders.push(C34);
holders.push(C35);
holders.push(C36);
holders.push(C37);
holders.push(C38);
holders.push(C39);
holders.push(C40);
holders.push(C41);
holders.push(C42);
holders.push(C43);
holders.push(C44);
holders.push(C45);
holders.push(C46);
holders.push(C47);
holders.push(C48);
holders.push(C49);
holders.push(C50);
holders.push(C51);
holders.push(C52);
holders.push(C53);
holders.push(C54);
holders.push(C55);
holders.push(C56);
holders.push(C57);
holders.push(C58);
holders.push(C59);
census("60 classes as values");
let n = 0;
for (const C of holders) n += typeof C.prototype === "object" ? 1 : 0;
census("C.prototype as a value");
const objects: any[] = holders.map(C => new C());
for (let i = 0; i < 60; i++) n += objects[i] instanceof holders[i] ? 1 : 0;
census("new C through the value, instanceof");
for (let i = 0; i < 30; i++) n += objects[i]["m0_of" + i](1);
census("30 of them looked at");
for (let i = 0; i < 60; i++) n += objects[i]["m1_of" + i](1);
census("all looked at");
console.log(n);
export {};
