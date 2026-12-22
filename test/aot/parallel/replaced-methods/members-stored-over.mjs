// Env: BUN_JSC_slowPathAllocsBetweenGCs=5
// Members of large classes that stores replace again and again, with and without members under computed names: what a store asks does not hang on how many members the class has.
const key = "computed" + (Math.max(1, 0) + 1);
class Small {
  m0() {
    return 0;
  }
  m1() {
    return 1;
  }
  m2() {
    return 2;
  }
  m3() {
    return 3;
  }
  m4() {
    return 4;
  }
  m5() {
    return 5;
  }
  m6() {
    return 6;
  }
  m7() {
    return 7;
  }
  m8() {
    return 8;
  }
  m9() {
    return 9;
  }
  m10() {
    return 10;
  }
  m11() {
    return 11;
  }
}
class SmallComputed {
  m0() {
    return 0;
  }
  m1() {
    return 1;
  }
  m2() {
    return 2;
  }
  m3() {
    return 3;
  }
  m4() {
    return 4;
  }
  m5() {
    return 5;
  }
  m6() {
    return 6;
  }
  m7() {
    return 7;
  }
  m8() {
    return 8;
  }
  m9() {
    return 9;
  }
  m10() {
    return 10;
  }
  m11() {
    return 11;
  }
  [key]() {
    return -1;
  }
  static [key]() {
    return -2;
  }
}
class Large {
  m0() {
    return 0;
  }
  m1() {
    return 1;
  }
  m2() {
    return 2;
  }
  m3() {
    return 3;
  }
  m4() {
    return 4;
  }
  m5() {
    return 5;
  }
  m6() {
    return 6;
  }
  m7() {
    return 7;
  }
  m8() {
    return 8;
  }
  m9() {
    return 9;
  }
  m10() {
    return 10;
  }
  m11() {
    return 11;
  }
  m12() {
    return 12;
  }
  m13() {
    return 13;
  }
  m14() {
    return 14;
  }
  m15() {
    return 15;
  }
  m16() {
    return 16;
  }
  m17() {
    return 17;
  }
  m18() {
    return 18;
  }
  m19() {
    return 19;
  }
  m20() {
    return 20;
  }
  m21() {
    return 21;
  }
  m22() {
    return 22;
  }
  m23() {
    return 23;
  }
  m24() {
    return 24;
  }
  m25() {
    return 25;
  }
  m26() {
    return 26;
  }
  m27() {
    return 27;
  }
  m28() {
    return 28;
  }
  m29() {
    return 29;
  }
  m30() {
    return 30;
  }
  m31() {
    return 31;
  }
  m32() {
    return 32;
  }
  m33() {
    return 33;
  }
  m34() {
    return 34;
  }
  m35() {
    return 35;
  }
  m36() {
    return 36;
  }
  m37() {
    return 37;
  }
  m38() {
    return 38;
  }
  m39() {
    return 39;
  }
  m40() {
    return 40;
  }
  m41() {
    return 41;
  }
  m42() {
    return 42;
  }
  m43() {
    return 43;
  }
  m44() {
    return 44;
  }
  m45() {
    return 45;
  }
  m46() {
    return 46;
  }
  m47() {
    return 47;
  }
  m48() {
    return 48;
  }
  m49() {
    return 49;
  }
  m50() {
    return 50;
  }
  m51() {
    return 51;
  }
  m52() {
    return 52;
  }
  m53() {
    return 53;
  }
  m54() {
    return 54;
  }
  m55() {
    return 55;
  }
  m56() {
    return 56;
  }
  m57() {
    return 57;
  }
  m58() {
    return 58;
  }
  m59() {
    return 59;
  }
  m60() {
    return 60;
  }
  m61() {
    return 61;
  }
  m62() {
    return 62;
  }
  m63() {
    return 63;
  }
  m64() {
    return 64;
  }
  m65() {
    return 65;
  }
  m66() {
    return 66;
  }
  m67() {
    return 67;
  }
  m68() {
    return 68;
  }
  m69() {
    return 69;
  }
  m70() {
    return 70;
  }
  m71() {
    return 71;
  }
  m72() {
    return 72;
  }
  m73() {
    return 73;
  }
  m74() {
    return 74;
  }
  m75() {
    return 75;
  }
  m76() {
    return 76;
  }
  m77() {
    return 77;
  }
  m78() {
    return 78;
  }
  m79() {
    return 79;
  }
  m80() {
    return 80;
  }
  m81() {
    return 81;
  }
  m82() {
    return 82;
  }
  m83() {
    return 83;
  }
  m84() {
    return 84;
  }
  m85() {
    return 85;
  }
  m86() {
    return 86;
  }
  m87() {
    return 87;
  }
  m88() {
    return 88;
  }
  m89() {
    return 89;
  }
  m90() {
    return 90;
  }
  m91() {
    return 91;
  }
  m92() {
    return 92;
  }
  m93() {
    return 93;
  }
  m94() {
    return 94;
  }
  m95() {
    return 95;
  }
  m96() {
    return 96;
  }
  m97() {
    return 97;
  }
  m98() {
    return 98;
  }
  m99() {
    return 99;
  }
  m100() {
    return 100;
  }
  m101() {
    return 101;
  }
  m102() {
    return 102;
  }
  m103() {
    return 103;
  }
  m104() {
    return 104;
  }
  m105() {
    return 105;
  }
  m106() {
    return 106;
  }
  m107() {
    return 107;
  }
  m108() {
    return 108;
  }
  m109() {
    return 109;
  }
  m110() {
    return 110;
  }
  m111() {
    return 111;
  }
  m112() {
    return 112;
  }
  m113() {
    return 113;
  }
  m114() {
    return 114;
  }
  m115() {
    return 115;
  }
  m116() {
    return 116;
  }
  m117() {
    return 117;
  }
  m118() {
    return 118;
  }
  m119() {
    return 119;
  }
  m120() {
    return 120;
  }
  m121() {
    return 121;
  }
  m122() {
    return 122;
  }
  m123() {
    return 123;
  }
  m124() {
    return 124;
  }
  m125() {
    return 125;
  }
  m126() {
    return 126;
  }
  m127() {
    return 127;
  }
  m128() {
    return 128;
  }
  m129() {
    return 129;
  }
  m130() {
    return 130;
  }
  m131() {
    return 131;
  }
  m132() {
    return 132;
  }
  m133() {
    return 133;
  }
  m134() {
    return 134;
  }
  m135() {
    return 135;
  }
  m136() {
    return 136;
  }
  m137() {
    return 137;
  }
  m138() {
    return 138;
  }
  m139() {
    return 139;
  }
  m140() {
    return 140;
  }
  m141() {
    return 141;
  }
  m142() {
    return 142;
  }
  m143() {
    return 143;
  }
  m144() {
    return 144;
  }
  m145() {
    return 145;
  }
  m146() {
    return 146;
  }
  m147() {
    return 147;
  }
  m148() {
    return 148;
  }
  m149() {
    return 149;
  }
  m150() {
    return 150;
  }
  m151() {
    return 151;
  }
  m152() {
    return 152;
  }
  m153() {
    return 153;
  }
  m154() {
    return 154;
  }
  m155() {
    return 155;
  }
  m156() {
    return 156;
  }
  m157() {
    return 157;
  }
  m158() {
    return 158;
  }
  m159() {
    return 159;
  }
  m160() {
    return 160;
  }
  m161() {
    return 161;
  }
  m162() {
    return 162;
  }
  m163() {
    return 163;
  }
  m164() {
    return 164;
  }
  m165() {
    return 165;
  }
  m166() {
    return 166;
  }
  m167() {
    return 167;
  }
  m168() {
    return 168;
  }
  m169() {
    return 169;
  }
  m170() {
    return 170;
  }
  m171() {
    return 171;
  }
  m172() {
    return 172;
  }
  m173() {
    return 173;
  }
  m174() {
    return 174;
  }
  m175() {
    return 175;
  }
  m176() {
    return 176;
  }
  m177() {
    return 177;
  }
  m178() {
    return 178;
  }
  m179() {
    return 179;
  }
  m180() {
    return 180;
  }
  m181() {
    return 181;
  }
  m182() {
    return 182;
  }
  m183() {
    return 183;
  }
  m184() {
    return 184;
  }
  m185() {
    return 185;
  }
  m186() {
    return 186;
  }
  m187() {
    return 187;
  }
  m188() {
    return 188;
  }
  m189() {
    return 189;
  }
  m190() {
    return 190;
  }
  m191() {
    return 191;
  }
  m192() {
    return 192;
  }
  m193() {
    return 193;
  }
  m194() {
    return 194;
  }
  m195() {
    return 195;
  }
  m196() {
    return 196;
  }
  m197() {
    return 197;
  }
  m198() {
    return 198;
  }
  m199() {
    return 199;
  }
}
class LargeComputed {
  m0() {
    return 0;
  }
  m1() {
    return 1;
  }
  m2() {
    return 2;
  }
  m3() {
    return 3;
  }
  m4() {
    return 4;
  }
  m5() {
    return 5;
  }
  m6() {
    return 6;
  }
  m7() {
    return 7;
  }
  m8() {
    return 8;
  }
  m9() {
    return 9;
  }
  m10() {
    return 10;
  }
  m11() {
    return 11;
  }
  m12() {
    return 12;
  }
  m13() {
    return 13;
  }
  m14() {
    return 14;
  }
  m15() {
    return 15;
  }
  m16() {
    return 16;
  }
  m17() {
    return 17;
  }
  m18() {
    return 18;
  }
  m19() {
    return 19;
  }
  m20() {
    return 20;
  }
  m21() {
    return 21;
  }
  m22() {
    return 22;
  }
  m23() {
    return 23;
  }
  m24() {
    return 24;
  }
  m25() {
    return 25;
  }
  m26() {
    return 26;
  }
  m27() {
    return 27;
  }
  m28() {
    return 28;
  }
  m29() {
    return 29;
  }
  m30() {
    return 30;
  }
  m31() {
    return 31;
  }
  m32() {
    return 32;
  }
  m33() {
    return 33;
  }
  m34() {
    return 34;
  }
  m35() {
    return 35;
  }
  m36() {
    return 36;
  }
  m37() {
    return 37;
  }
  m38() {
    return 38;
  }
  m39() {
    return 39;
  }
  m40() {
    return 40;
  }
  m41() {
    return 41;
  }
  m42() {
    return 42;
  }
  m43() {
    return 43;
  }
  m44() {
    return 44;
  }
  m45() {
    return 45;
  }
  m46() {
    return 46;
  }
  m47() {
    return 47;
  }
  m48() {
    return 48;
  }
  m49() {
    return 49;
  }
  m50() {
    return 50;
  }
  m51() {
    return 51;
  }
  m52() {
    return 52;
  }
  m53() {
    return 53;
  }
  m54() {
    return 54;
  }
  m55() {
    return 55;
  }
  m56() {
    return 56;
  }
  m57() {
    return 57;
  }
  m58() {
    return 58;
  }
  m59() {
    return 59;
  }
  m60() {
    return 60;
  }
  m61() {
    return 61;
  }
  m62() {
    return 62;
  }
  m63() {
    return 63;
  }
  m64() {
    return 64;
  }
  m65() {
    return 65;
  }
  m66() {
    return 66;
  }
  m67() {
    return 67;
  }
  m68() {
    return 68;
  }
  m69() {
    return 69;
  }
  m70() {
    return 70;
  }
  m71() {
    return 71;
  }
  m72() {
    return 72;
  }
  m73() {
    return 73;
  }
  m74() {
    return 74;
  }
  m75() {
    return 75;
  }
  m76() {
    return 76;
  }
  m77() {
    return 77;
  }
  m78() {
    return 78;
  }
  m79() {
    return 79;
  }
  m80() {
    return 80;
  }
  m81() {
    return 81;
  }
  m82() {
    return 82;
  }
  m83() {
    return 83;
  }
  m84() {
    return 84;
  }
  m85() {
    return 85;
  }
  m86() {
    return 86;
  }
  m87() {
    return 87;
  }
  m88() {
    return 88;
  }
  m89() {
    return 89;
  }
  m90() {
    return 90;
  }
  m91() {
    return 91;
  }
  m92() {
    return 92;
  }
  m93() {
    return 93;
  }
  m94() {
    return 94;
  }
  m95() {
    return 95;
  }
  m96() {
    return 96;
  }
  m97() {
    return 97;
  }
  m98() {
    return 98;
  }
  m99() {
    return 99;
  }
  m100() {
    return 100;
  }
  m101() {
    return 101;
  }
  m102() {
    return 102;
  }
  m103() {
    return 103;
  }
  m104() {
    return 104;
  }
  m105() {
    return 105;
  }
  m106() {
    return 106;
  }
  m107() {
    return 107;
  }
  m108() {
    return 108;
  }
  m109() {
    return 109;
  }
  m110() {
    return 110;
  }
  m111() {
    return 111;
  }
  m112() {
    return 112;
  }
  m113() {
    return 113;
  }
  m114() {
    return 114;
  }
  m115() {
    return 115;
  }
  m116() {
    return 116;
  }
  m117() {
    return 117;
  }
  m118() {
    return 118;
  }
  m119() {
    return 119;
  }
  m120() {
    return 120;
  }
  m121() {
    return 121;
  }
  m122() {
    return 122;
  }
  m123() {
    return 123;
  }
  m124() {
    return 124;
  }
  m125() {
    return 125;
  }
  m126() {
    return 126;
  }
  m127() {
    return 127;
  }
  m128() {
    return 128;
  }
  m129() {
    return 129;
  }
  m130() {
    return 130;
  }
  m131() {
    return 131;
  }
  m132() {
    return 132;
  }
  m133() {
    return 133;
  }
  m134() {
    return 134;
  }
  m135() {
    return 135;
  }
  m136() {
    return 136;
  }
  m137() {
    return 137;
  }
  m138() {
    return 138;
  }
  m139() {
    return 139;
  }
  m140() {
    return 140;
  }
  m141() {
    return 141;
  }
  m142() {
    return 142;
  }
  m143() {
    return 143;
  }
  m144() {
    return 144;
  }
  m145() {
    return 145;
  }
  m146() {
    return 146;
  }
  m147() {
    return 147;
  }
  m148() {
    return 148;
  }
  m149() {
    return 149;
  }
  m150() {
    return 150;
  }
  m151() {
    return 151;
  }
  m152() {
    return 152;
  }
  m153() {
    return 153;
  }
  m154() {
    return 154;
  }
  m155() {
    return 155;
  }
  m156() {
    return 156;
  }
  m157() {
    return 157;
  }
  m158() {
    return 158;
  }
  m159() {
    return 159;
  }
  m160() {
    return 160;
  }
  m161() {
    return 161;
  }
  m162() {
    return 162;
  }
  m163() {
    return 163;
  }
  m164() {
    return 164;
  }
  m165() {
    return 165;
  }
  m166() {
    return 166;
  }
  m167() {
    return 167;
  }
  m168() {
    return 168;
  }
  m169() {
    return 169;
  }
  m170() {
    return 170;
  }
  m171() {
    return 171;
  }
  m172() {
    return 172;
  }
  m173() {
    return 173;
  }
  m174() {
    return 174;
  }
  m175() {
    return 175;
  }
  m176() {
    return 176;
  }
  m177() {
    return 177;
  }
  m178() {
    return 178;
  }
  m179() {
    return 179;
  }
  m180() {
    return 180;
  }
  m181() {
    return 181;
  }
  m182() {
    return 182;
  }
  m183() {
    return 183;
  }
  m184() {
    return 184;
  }
  m185() {
    return 185;
  }
  m186() {
    return 186;
  }
  m187() {
    return 187;
  }
  m188() {
    return 188;
  }
  m189() {
    return 189;
  }
  m190() {
    return 190;
  }
  m191() {
    return 191;
  }
  m192() {
    return 192;
  }
  m193() {
    return 193;
  }
  m194() {
    return 194;
  }
  m195() {
    return 195;
  }
  m196() {
    return 196;
  }
  m197() {
    return 197;
  }
  m198() {
    return 198;
  }
  m199() {
    return 199;
  }
  [key]() {
    return -1;
  }
  static [key]() {
    return -2;
  }
}
class Below extends LargeComputed {
  m1() {
    return "below" + super.m1();
  }
  [key]() {
    return "below" + super[key]();
  }
}
const ask = question => {
  try {
    return question();
  } catch (error) {
    return error.name;
  }
};
function stores(C, turns, size) {
  const names = Object.getOwnPropertyNames(C.prototype).filter(name => name[0] === "m"),
    o = new C();
  let sum = 0;
  for (let t = 0; t < turns; t++) {
    for (let i = 0; i < size; i++) C.prototype[names[i]] = t & 1 ? odd : even;
    sum = (sum * 31 + o.m0() + o.m1() + o[names[size - 1]]()) | 0;
  }
  return sum;
}
const odd = function () {
    return 1;
  },
  even = () => 2;
const lines = [];
for (const C of [Small, SmallComputed, Large, LargeComputed, Below]) {
  const size = C === Below ? 1 : C.name.startsWith("Small") ? 12 : 200;
  lines.push(
    ask(() => stores(C, 7, size)),
    ask(() => new C().m0()),
    ask(() => new C()[key]?.()),
    C[key]?.(),
  );
  C.prototype[key] = () => "laid";
  lines.push(
    ask(() => new C()[key]()),
    ask(() => new Below()[key]()),
  );
  C.prototype[key] = odd;
  C.prototype[key] = even;
  lines.push(
    ask(() => new C()[key]()),
    ask(() => new Below()[key]()),
    Object.hasOwn(C.prototype, key),
  );
  delete C.prototype[key];
  lines.push(typeof new C()[key]);
  C.prototype.late = odd;
  C.prototype.late = even;
  C.prototype.late = odd;
  lines.push(new C().late());
  Object.defineProperty(C.prototype, "m0", {
    get() {
      return () => "got";
    },
    configurable: true,
  });
  lines.push(new C().m0());
}
console.log(lines.join());
