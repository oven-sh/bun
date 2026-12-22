// 120 classes below one class, 120 methods on it, each class calls one of them behind the guard of its name, and code that nobody sees stores over all 120.
// A store over a member went to every class below to look for guards of the one name: 120 stores x 121 classes. The image lists, by name, the classes below another class that have a guard of the name: here one a name.
// The store looks at the changed class, then goes down the classes and up from the entries in step, a class each a turn: one class down, one up from the one entry, which ends it: three looks a store.
// COUNTER: ClassGuardBitsInvalidated = 120
// COUNTER: ClassesVisitedForGuardInvalidation = 360
const replaceAll = (0, eval)('(Base, count) => { for (let k = 0; k < count; k++) Base.prototype["m" + k] = () => 2; }');
class Base {
  m0() {
    return 1;
  }
  m1() {
    return 1;
  }
  m2() {
    return 1;
  }
  m3() {
    return 1;
  }
  m4() {
    return 1;
  }
  m5() {
    return 1;
  }
  m6() {
    return 1;
  }
  m7() {
    return 1;
  }
  m8() {
    return 1;
  }
  m9() {
    return 1;
  }
  m10() {
    return 1;
  }
  m11() {
    return 1;
  }
  m12() {
    return 1;
  }
  m13() {
    return 1;
  }
  m14() {
    return 1;
  }
  m15() {
    return 1;
  }
  m16() {
    return 1;
  }
  m17() {
    return 1;
  }
  m18() {
    return 1;
  }
  m19() {
    return 1;
  }
  m20() {
    return 1;
  }
  m21() {
    return 1;
  }
  m22() {
    return 1;
  }
  m23() {
    return 1;
  }
  m24() {
    return 1;
  }
  m25() {
    return 1;
  }
  m26() {
    return 1;
  }
  m27() {
    return 1;
  }
  m28() {
    return 1;
  }
  m29() {
    return 1;
  }
  m30() {
    return 1;
  }
  m31() {
    return 1;
  }
  m32() {
    return 1;
  }
  m33() {
    return 1;
  }
  m34() {
    return 1;
  }
  m35() {
    return 1;
  }
  m36() {
    return 1;
  }
  m37() {
    return 1;
  }
  m38() {
    return 1;
  }
  m39() {
    return 1;
  }
  m40() {
    return 1;
  }
  m41() {
    return 1;
  }
  m42() {
    return 1;
  }
  m43() {
    return 1;
  }
  m44() {
    return 1;
  }
  m45() {
    return 1;
  }
  m46() {
    return 1;
  }
  m47() {
    return 1;
  }
  m48() {
    return 1;
  }
  m49() {
    return 1;
  }
  m50() {
    return 1;
  }
  m51() {
    return 1;
  }
  m52() {
    return 1;
  }
  m53() {
    return 1;
  }
  m54() {
    return 1;
  }
  m55() {
    return 1;
  }
  m56() {
    return 1;
  }
  m57() {
    return 1;
  }
  m58() {
    return 1;
  }
  m59() {
    return 1;
  }
  m60() {
    return 1;
  }
  m61() {
    return 1;
  }
  m62() {
    return 1;
  }
  m63() {
    return 1;
  }
  m64() {
    return 1;
  }
  m65() {
    return 1;
  }
  m66() {
    return 1;
  }
  m67() {
    return 1;
  }
  m68() {
    return 1;
  }
  m69() {
    return 1;
  }
  m70() {
    return 1;
  }
  m71() {
    return 1;
  }
  m72() {
    return 1;
  }
  m73() {
    return 1;
  }
  m74() {
    return 1;
  }
  m75() {
    return 1;
  }
  m76() {
    return 1;
  }
  m77() {
    return 1;
  }
  m78() {
    return 1;
  }
  m79() {
    return 1;
  }
  m80() {
    return 1;
  }
  m81() {
    return 1;
  }
  m82() {
    return 1;
  }
  m83() {
    return 1;
  }
  m84() {
    return 1;
  }
  m85() {
    return 1;
  }
  m86() {
    return 1;
  }
  m87() {
    return 1;
  }
  m88() {
    return 1;
  }
  m89() {
    return 1;
  }
  m90() {
    return 1;
  }
  m91() {
    return 1;
  }
  m92() {
    return 1;
  }
  m93() {
    return 1;
  }
  m94() {
    return 1;
  }
  m95() {
    return 1;
  }
  m96() {
    return 1;
  }
  m97() {
    return 1;
  }
  m98() {
    return 1;
  }
  m99() {
    return 1;
  }
  m100() {
    return 1;
  }
  m101() {
    return 1;
  }
  m102() {
    return 1;
  }
  m103() {
    return 1;
  }
  m104() {
    return 1;
  }
  m105() {
    return 1;
  }
  m106() {
    return 1;
  }
  m107() {
    return 1;
  }
  m108() {
    return 1;
  }
  m109() {
    return 1;
  }
  m110() {
    return 1;
  }
  m111() {
    return 1;
  }
  m112() {
    return 1;
  }
  m113() {
    return 1;
  }
  m114() {
    return 1;
  }
  m115() {
    return 1;
  }
  m116() {
    return 1;
  }
  m117() {
    return 1;
  }
  m118() {
    return 1;
  }
  m119() {
    return 1;
  }
}
class C0 extends Base {}
function r0(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m0();
  return t;
}
const o0 = new C0();
class C1 extends Base {}
function r1(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m1();
  return t;
}
const o1 = new C1();
class C2 extends Base {}
function r2(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m2();
  return t;
}
const o2 = new C2();
class C3 extends Base {}
function r3(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m3();
  return t;
}
const o3 = new C3();
class C4 extends Base {}
function r4(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m4();
  return t;
}
const o4 = new C4();
class C5 extends Base {}
function r5(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m5();
  return t;
}
const o5 = new C5();
class C6 extends Base {}
function r6(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m6();
  return t;
}
const o6 = new C6();
class C7 extends Base {}
function r7(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m7();
  return t;
}
const o7 = new C7();
class C8 extends Base {}
function r8(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m8();
  return t;
}
const o8 = new C8();
class C9 extends Base {}
function r9(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m9();
  return t;
}
const o9 = new C9();
class C10 extends Base {}
function r10(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m10();
  return t;
}
const o10 = new C10();
class C11 extends Base {}
function r11(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m11();
  return t;
}
const o11 = new C11();
class C12 extends Base {}
function r12(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m12();
  return t;
}
const o12 = new C12();
class C13 extends Base {}
function r13(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m13();
  return t;
}
const o13 = new C13();
class C14 extends Base {}
function r14(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m14();
  return t;
}
const o14 = new C14();
class C15 extends Base {}
function r15(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m15();
  return t;
}
const o15 = new C15();
class C16 extends Base {}
function r16(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m16();
  return t;
}
const o16 = new C16();
class C17 extends Base {}
function r17(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m17();
  return t;
}
const o17 = new C17();
class C18 extends Base {}
function r18(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m18();
  return t;
}
const o18 = new C18();
class C19 extends Base {}
function r19(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m19();
  return t;
}
const o19 = new C19();
class C20 extends Base {}
function r20(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m20();
  return t;
}
const o20 = new C20();
class C21 extends Base {}
function r21(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m21();
  return t;
}
const o21 = new C21();
class C22 extends Base {}
function r22(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m22();
  return t;
}
const o22 = new C22();
class C23 extends Base {}
function r23(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m23();
  return t;
}
const o23 = new C23();
class C24 extends Base {}
function r24(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m24();
  return t;
}
const o24 = new C24();
class C25 extends Base {}
function r25(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m25();
  return t;
}
const o25 = new C25();
class C26 extends Base {}
function r26(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m26();
  return t;
}
const o26 = new C26();
class C27 extends Base {}
function r27(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m27();
  return t;
}
const o27 = new C27();
class C28 extends Base {}
function r28(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m28();
  return t;
}
const o28 = new C28();
class C29 extends Base {}
function r29(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m29();
  return t;
}
const o29 = new C29();
class C30 extends Base {}
function r30(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m30();
  return t;
}
const o30 = new C30();
class C31 extends Base {}
function r31(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m31();
  return t;
}
const o31 = new C31();
class C32 extends Base {}
function r32(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m32();
  return t;
}
const o32 = new C32();
class C33 extends Base {}
function r33(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m33();
  return t;
}
const o33 = new C33();
class C34 extends Base {}
function r34(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m34();
  return t;
}
const o34 = new C34();
class C35 extends Base {}
function r35(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m35();
  return t;
}
const o35 = new C35();
class C36 extends Base {}
function r36(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m36();
  return t;
}
const o36 = new C36();
class C37 extends Base {}
function r37(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m37();
  return t;
}
const o37 = new C37();
class C38 extends Base {}
function r38(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m38();
  return t;
}
const o38 = new C38();
class C39 extends Base {}
function r39(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m39();
  return t;
}
const o39 = new C39();
class C40 extends Base {}
function r40(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m40();
  return t;
}
const o40 = new C40();
class C41 extends Base {}
function r41(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m41();
  return t;
}
const o41 = new C41();
class C42 extends Base {}
function r42(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m42();
  return t;
}
const o42 = new C42();
class C43 extends Base {}
function r43(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m43();
  return t;
}
const o43 = new C43();
class C44 extends Base {}
function r44(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m44();
  return t;
}
const o44 = new C44();
class C45 extends Base {}
function r45(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m45();
  return t;
}
const o45 = new C45();
class C46 extends Base {}
function r46(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m46();
  return t;
}
const o46 = new C46();
class C47 extends Base {}
function r47(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m47();
  return t;
}
const o47 = new C47();
class C48 extends Base {}
function r48(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m48();
  return t;
}
const o48 = new C48();
class C49 extends Base {}
function r49(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m49();
  return t;
}
const o49 = new C49();
class C50 extends Base {}
function r50(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m50();
  return t;
}
const o50 = new C50();
class C51 extends Base {}
function r51(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m51();
  return t;
}
const o51 = new C51();
class C52 extends Base {}
function r52(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m52();
  return t;
}
const o52 = new C52();
class C53 extends Base {}
function r53(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m53();
  return t;
}
const o53 = new C53();
class C54 extends Base {}
function r54(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m54();
  return t;
}
const o54 = new C54();
class C55 extends Base {}
function r55(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m55();
  return t;
}
const o55 = new C55();
class C56 extends Base {}
function r56(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m56();
  return t;
}
const o56 = new C56();
class C57 extends Base {}
function r57(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m57();
  return t;
}
const o57 = new C57();
class C58 extends Base {}
function r58(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m58();
  return t;
}
const o58 = new C58();
class C59 extends Base {}
function r59(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m59();
  return t;
}
const o59 = new C59();
class C60 extends Base {}
function r60(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m60();
  return t;
}
const o60 = new C60();
class C61 extends Base {}
function r61(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m61();
  return t;
}
const o61 = new C61();
class C62 extends Base {}
function r62(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m62();
  return t;
}
const o62 = new C62();
class C63 extends Base {}
function r63(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m63();
  return t;
}
const o63 = new C63();
class C64 extends Base {}
function r64(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m64();
  return t;
}
const o64 = new C64();
class C65 extends Base {}
function r65(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m65();
  return t;
}
const o65 = new C65();
class C66 extends Base {}
function r66(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m66();
  return t;
}
const o66 = new C66();
class C67 extends Base {}
function r67(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m67();
  return t;
}
const o67 = new C67();
class C68 extends Base {}
function r68(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m68();
  return t;
}
const o68 = new C68();
class C69 extends Base {}
function r69(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m69();
  return t;
}
const o69 = new C69();
class C70 extends Base {}
function r70(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m70();
  return t;
}
const o70 = new C70();
class C71 extends Base {}
function r71(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m71();
  return t;
}
const o71 = new C71();
class C72 extends Base {}
function r72(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m72();
  return t;
}
const o72 = new C72();
class C73 extends Base {}
function r73(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m73();
  return t;
}
const o73 = new C73();
class C74 extends Base {}
function r74(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m74();
  return t;
}
const o74 = new C74();
class C75 extends Base {}
function r75(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m75();
  return t;
}
const o75 = new C75();
class C76 extends Base {}
function r76(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m76();
  return t;
}
const o76 = new C76();
class C77 extends Base {}
function r77(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m77();
  return t;
}
const o77 = new C77();
class C78 extends Base {}
function r78(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m78();
  return t;
}
const o78 = new C78();
class C79 extends Base {}
function r79(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m79();
  return t;
}
const o79 = new C79();
class C80 extends Base {}
function r80(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m80();
  return t;
}
const o80 = new C80();
class C81 extends Base {}
function r81(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m81();
  return t;
}
const o81 = new C81();
class C82 extends Base {}
function r82(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m82();
  return t;
}
const o82 = new C82();
class C83 extends Base {}
function r83(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m83();
  return t;
}
const o83 = new C83();
class C84 extends Base {}
function r84(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m84();
  return t;
}
const o84 = new C84();
class C85 extends Base {}
function r85(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m85();
  return t;
}
const o85 = new C85();
class C86 extends Base {}
function r86(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m86();
  return t;
}
const o86 = new C86();
class C87 extends Base {}
function r87(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m87();
  return t;
}
const o87 = new C87();
class C88 extends Base {}
function r88(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m88();
  return t;
}
const o88 = new C88();
class C89 extends Base {}
function r89(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m89();
  return t;
}
const o89 = new C89();
class C90 extends Base {}
function r90(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m90();
  return t;
}
const o90 = new C90();
class C91 extends Base {}
function r91(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m91();
  return t;
}
const o91 = new C91();
class C92 extends Base {}
function r92(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m92();
  return t;
}
const o92 = new C92();
class C93 extends Base {}
function r93(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m93();
  return t;
}
const o93 = new C93();
class C94 extends Base {}
function r94(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m94();
  return t;
}
const o94 = new C94();
class C95 extends Base {}
function r95(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m95();
  return t;
}
const o95 = new C95();
class C96 extends Base {}
function r96(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m96();
  return t;
}
const o96 = new C96();
class C97 extends Base {}
function r97(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m97();
  return t;
}
const o97 = new C97();
class C98 extends Base {}
function r98(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m98();
  return t;
}
const o98 = new C98();
class C99 extends Base {}
function r99(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m99();
  return t;
}
const o99 = new C99();
class C100 extends Base {}
function r100(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m100();
  return t;
}
const o100 = new C100();
class C101 extends Base {}
function r101(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m101();
  return t;
}
const o101 = new C101();
class C102 extends Base {}
function r102(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m102();
  return t;
}
const o102 = new C102();
class C103 extends Base {}
function r103(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m103();
  return t;
}
const o103 = new C103();
class C104 extends Base {}
function r104(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m104();
  return t;
}
const o104 = new C104();
class C105 extends Base {}
function r105(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m105();
  return t;
}
const o105 = new C105();
class C106 extends Base {}
function r106(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m106();
  return t;
}
const o106 = new C106();
class C107 extends Base {}
function r107(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m107();
  return t;
}
const o107 = new C107();
class C108 extends Base {}
function r108(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m108();
  return t;
}
const o108 = new C108();
class C109 extends Base {}
function r109(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m109();
  return t;
}
const o109 = new C109();
class C110 extends Base {}
function r110(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m110();
  return t;
}
const o110 = new C110();
class C111 extends Base {}
function r111(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m111();
  return t;
}
const o111 = new C111();
class C112 extends Base {}
function r112(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m112();
  return t;
}
const o112 = new C112();
class C113 extends Base {}
function r113(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m113();
  return t;
}
const o113 = new C113();
class C114 extends Base {}
function r114(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m114();
  return t;
}
const o114 = new C114();
class C115 extends Base {}
function r115(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m115();
  return t;
}
const o115 = new C115();
class C116 extends Base {}
function r116(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m116();
  return t;
}
const o116 = new C116();
class C117 extends Base {}
function r117(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m117();
  return t;
}
const o117 = new C117();
class C118 extends Base {}
function r118(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m118();
  return t;
}
const o118 = new C118();
class C119 extends Base {}
function r119(o) {
  let t = 0;
  for (let i = 0; i < 2; i++) t += o.m119();
  return t;
}
const o119 = new C119();
function all() {
  return (
    r0(o0) +
    r1(o1) +
    r2(o2) +
    r3(o3) +
    r4(o4) +
    r5(o5) +
    r6(o6) +
    r7(o7) +
    r8(o8) +
    r9(o9) +
    r10(o10) +
    r11(o11) +
    r12(o12) +
    r13(o13) +
    r14(o14) +
    r15(o15) +
    r16(o16) +
    r17(o17) +
    r18(o18) +
    r19(o19) +
    r20(o20) +
    r21(o21) +
    r22(o22) +
    r23(o23) +
    r24(o24) +
    r25(o25) +
    r26(o26) +
    r27(o27) +
    r28(o28) +
    r29(o29) +
    r30(o30) +
    r31(o31) +
    r32(o32) +
    r33(o33) +
    r34(o34) +
    r35(o35) +
    r36(o36) +
    r37(o37) +
    r38(o38) +
    r39(o39) +
    r40(o40) +
    r41(o41) +
    r42(o42) +
    r43(o43) +
    r44(o44) +
    r45(o45) +
    r46(o46) +
    r47(o47) +
    r48(o48) +
    r49(o49) +
    r50(o50) +
    r51(o51) +
    r52(o52) +
    r53(o53) +
    r54(o54) +
    r55(o55) +
    r56(o56) +
    r57(o57) +
    r58(o58) +
    r59(o59) +
    r60(o60) +
    r61(o61) +
    r62(o62) +
    r63(o63) +
    r64(o64) +
    r65(o65) +
    r66(o66) +
    r67(o67) +
    r68(o68) +
    r69(o69) +
    r70(o70) +
    r71(o71) +
    r72(o72) +
    r73(o73) +
    r74(o74) +
    r75(o75) +
    r76(o76) +
    r77(o77) +
    r78(o78) +
    r79(o79) +
    r80(o80) +
    r81(o81) +
    r82(o82) +
    r83(o83) +
    r84(o84) +
    r85(o85) +
    r86(o86) +
    r87(o87) +
    r88(o88) +
    r89(o89) +
    r90(o90) +
    r91(o91) +
    r92(o92) +
    r93(o93) +
    r94(o94) +
    r95(o95) +
    r96(o96) +
    r97(o97) +
    r98(o98) +
    r99(o99) +
    r100(o100) +
    r101(o101) +
    r102(o102) +
    r103(o103) +
    r104(o104) +
    r105(o105) +
    r106(o106) +
    r107(o107) +
    r108(o108) +
    r109(o109) +
    r110(o110) +
    r111(o111) +
    r112(o112) +
    r113(o113) +
    r114(o114) +
    r115(o115) +
    r116(o116) +
    r117(o117) +
    r118(o118) +
    r119(o119)
  );
}
console.log(all());
replaceAll(Base, 120);
console.log(all());
