// `fn.name`, asked again and again: of functions of every kind, of fresh closures of one function, of more functions than anything that remembers names has room for, behind collections, and behind everything that gives a function another name.
// The reader is handed its functions by text that the build has not seen, so it knows nothing of them.
const nameOf = f => f.name;
function declared() {}
const assigned = function () {};
const arrow = () => {};
const named = function inner() {};
async function asynchronous() {}
function* generator() {}
async function* both() {}
class Declared {
  method() {}
  static fixed() {}
  get got() {
    return 1;
  }
  set got(value) {}
  #hidden() {}
  hiddenOne() {
    return this.#hidden;
  }
}
const Anonymous = class {};
const WithStaticName = class {
  static name = "a static name";
};
const WithStaticMethod = class {
  static name() {
    return "called";
  }
};
const key = "comp" + "uted",
  symbol = Symbol("described"),
  bare = Symbol();
const literal = {
  method() {},
  plain: function () {},
  arrow: () => {},
  [key]: function () {},
  [symbol]() {},
  [bare]() {},
  get got() {
    return 1;
  },
  set got(value) {},
  "with spaces"() {},
  7() {},
  async later() {},
  *each() {},
};
const descriptor = Object.getOwnPropertyDescriptor(literal, "got"),
  ofClass = Object.getOwnPropertyDescriptor(Declared.prototype, "got");
const fresh = n =>
  function made() {
    return n;
  };
const freshArrow = n => () => n;
const freshNamed = n => {
  const given = () => n;
  return given;
};
const { defaulted = function () {} } = {};
const [inList = () => {}] = [];
let later;
later = function () {};
const many = {
  m0() {
    return 0;
  },
  m1() {
    return 1;
  },
  m2() {
    return 2;
  },
  m3() {
    return 3;
  },
  m4() {
    return 4;
  },
  m5() {
    return 5;
  },
  m6() {
    return 6;
  },
  m7() {
    return 7;
  },
  m8() {
    return 8;
  },
  m9() {
    return 9;
  },
  m10() {
    return 10;
  },
  m11() {
    return 11;
  },
  m12() {
    return 12;
  },
  m13() {
    return 13;
  },
  m14() {
    return 14;
  },
  m15() {
    return 15;
  },
  m16() {
    return 16;
  },
  m17() {
    return 17;
  },
  m18() {
    return 18;
  },
  m19() {
    return 19;
  },
  m20() {
    return 20;
  },
  m21() {
    return 21;
  },
  m22() {
    return 22;
  },
  m23() {
    return 23;
  },
  m24() {
    return 24;
  },
  m25() {
    return 25;
  },
  m26() {
    return 26;
  },
  m27() {
    return 27;
  },
  m28() {
    return 28;
  },
  m29() {
    return 29;
  },
  m30() {
    return 30;
  },
  m31() {
    return 31;
  },
  m32() {
    return 32;
  },
  m33() {
    return 33;
  },
  m34() {
    return 34;
  },
  m35() {
    return 35;
  },
  m36() {
    return 36;
  },
  m37() {
    return 37;
  },
  m38() {
    return 38;
  },
  m39() {
    return 39;
  },
  m40() {
    return 40;
  },
  m41() {
    return 41;
  },
  m42() {
    return 42;
  },
  m43() {
    return 43;
  },
  m44() {
    return 44;
  },
  m45() {
    return 45;
  },
  m46() {
    return 46;
  },
  m47() {
    return 47;
  },
  m48() {
    return 48;
  },
  m49() {
    return 49;
  },
  m50() {
    return 50;
  },
  m51() {
    return 51;
  },
  m52() {
    return 52;
  },
  m53() {
    return 53;
  },
  m54() {
    return 54;
  },
  m55() {
    return 55;
  },
  m56() {
    return 56;
  },
  m57() {
    return 57;
  },
  m58() {
    return 58;
  },
  m59() {
    return 59;
  },
  m60() {
    return 60;
  },
  m61() {
    return 61;
  },
  m62() {
    return 62;
  },
  m63() {
    return 63;
  },
  m64() {
    return 64;
  },
  m65() {
    return 65;
  },
  m66() {
    return 66;
  },
  m67() {
    return 67;
  },
  m68() {
    return 68;
  },
  m69() {
    return 69;
  },
  m70() {
    return 70;
  },
  m71() {
    return 71;
  },
  m72() {
    return 72;
  },
  m73() {
    return 73;
  },
  m74() {
    return 74;
  },
  m75() {
    return 75;
  },
  m76() {
    return 76;
  },
  m77() {
    return 77;
  },
  m78() {
    return 78;
  },
  m79() {
    return 79;
  },
  m80() {
    return 80;
  },
  m81() {
    return 81;
  },
  m82() {
    return 82;
  },
  m83() {
    return 83;
  },
  m84() {
    return 84;
  },
  m85() {
    return 85;
  },
  m86() {
    return 86;
  },
  m87() {
    return 87;
  },
  m88() {
    return 88;
  },
  m89() {
    return 89;
  },
  m90() {
    return 90;
  },
  m91() {
    return 91;
  },
  m92() {
    return 92;
  },
  m93() {
    return 93;
  },
  m94() {
    return 94;
  },
  m95() {
    return 95;
  },
  m96() {
    return 96;
  },
  m97() {
    return 97;
  },
  m98() {
    return 98;
  },
  m99() {
    return 99;
  },
  m100() {
    return 100;
  },
  m101() {
    return 101;
  },
  m102() {
    return 102;
  },
  m103() {
    return 103;
  },
  m104() {
    return 104;
  },
  m105() {
    return 105;
  },
  m106() {
    return 106;
  },
  m107() {
    return 107;
  },
  m108() {
    return 108;
  },
  m109() {
    return 109;
  },
  m110() {
    return 110;
  },
  m111() {
    return 111;
  },
  m112() {
    return 112;
  },
  m113() {
    return 113;
  },
  m114() {
    return 114;
  },
  m115() {
    return 115;
  },
  m116() {
    return 116;
  },
  m117() {
    return 117;
  },
  m118() {
    return 118;
  },
  m119() {
    return 119;
  },
  m120() {
    return 120;
  },
  m121() {
    return 121;
  },
  m122() {
    return 122;
  },
  m123() {
    return 123;
  },
  m124() {
    return 124;
  },
  m125() {
    return 125;
  },
  m126() {
    return 126;
  },
  m127() {
    return 127;
  },
  m128() {
    return 128;
  },
  m129() {
    return 129;
  },
  m130() {
    return 130;
  },
  m131() {
    return 131;
  },
  m132() {
    return 132;
  },
  m133() {
    return 133;
  },
  m134() {
    return 134;
  },
  m135() {
    return 135;
  },
  m136() {
    return 136;
  },
  m137() {
    return 137;
  },
  m138() {
    return 138;
  },
  m139() {
    return 139;
  },
  m140() {
    return 140;
  },
  m141() {
    return 141;
  },
  m142() {
    return 142;
  },
  m143() {
    return 143;
  },
  m144() {
    return 144;
  },
  m145() {
    return 145;
  },
  m146() {
    return 146;
  },
  m147() {
    return 147;
  },
  m148() {
    return 148;
  },
  m149() {
    return 149;
  },
  m150() {
    return 150;
  },
  m151() {
    return 151;
  },
  m152() {
    return 152;
  },
  m153() {
    return 153;
  },
  m154() {
    return 154;
  },
  m155() {
    return 155;
  },
  m156() {
    return 156;
  },
  m157() {
    return 157;
  },
  m158() {
    return 158;
  },
  m159() {
    return 159;
  },
  m160() {
    return 160;
  },
  m161() {
    return 161;
  },
  m162() {
    return 162;
  },
  m163() {
    return 163;
  },
  m164() {
    return 164;
  },
  m165() {
    return 165;
  },
  m166() {
    return 166;
  },
  m167() {
    return 167;
  },
  m168() {
    return 168;
  },
  m169() {
    return 169;
  },
  m170() {
    return 170;
  },
  m171() {
    return 171;
  },
  m172() {
    return 172;
  },
  m173() {
    return 173;
  },
  m174() {
    return 174;
  },
  m175() {
    return 175;
  },
  m176() {
    return 176;
  },
  m177() {
    return 177;
  },
  m178() {
    return 178;
  },
  m179() {
    return 179;
  },
  m180() {
    return 180;
  },
  m181() {
    return 181;
  },
  m182() {
    return 182;
  },
  m183() {
    return 183;
  },
  m184() {
    return 184;
  },
  m185() {
    return 185;
  },
  m186() {
    return 186;
  },
  m187() {
    return 187;
  },
  m188() {
    return 188;
  },
  m189() {
    return 189;
  },
  m190() {
    return 190;
  },
  m191() {
    return 191;
  },
  m192() {
    return 192;
  },
  m193() {
    return 193;
  },
  m194() {
    return 194;
  },
  m195() {
    return 195;
  },
  m196() {
    return 196;
  },
  m197() {
    return 197;
  },
  m198() {
    return 198;
  },
  m199() {
    return 199;
  },
  m200() {
    return 200;
  },
  m201() {
    return 201;
  },
  m202() {
    return 202;
  },
  m203() {
    return 203;
  },
  m204() {
    return 204;
  },
  m205() {
    return 205;
  },
  m206() {
    return 206;
  },
  m207() {
    return 207;
  },
  m208() {
    return 208;
  },
  m209() {
    return 209;
  },
  m210() {
    return 210;
  },
  m211() {
    return 211;
  },
  m212() {
    return 212;
  },
  m213() {
    return 213;
  },
  m214() {
    return 214;
  },
  m215() {
    return 215;
  },
  m216() {
    return 216;
  },
  m217() {
    return 217;
  },
  m218() {
    return 218;
  },
  m219() {
    return 219;
  },
  m220() {
    return 220;
  },
  m221() {
    return 221;
  },
  m222() {
    return 222;
  },
  m223() {
    return 223;
  },
  m224() {
    return 224;
  },
  m225() {
    return 225;
  },
  m226() {
    return 226;
  },
  m227() {
    return 227;
  },
  m228() {
    return 228;
  },
  m229() {
    return 229;
  },
  m230() {
    return 230;
  },
  m231() {
    return 231;
  },
  m232() {
    return 232;
  },
  m233() {
    return 233;
  },
  m234() {
    return 234;
  },
  m235() {
    return 235;
  },
  m236() {
    return 236;
  },
  m237() {
    return 237;
  },
  m238() {
    return 238;
  },
  m239() {
    return 239;
  },
  m240() {
    return 240;
  },
  m241() {
    return 241;
  },
  m242() {
    return 242;
  },
  m243() {
    return 243;
  },
  m244() {
    return 244;
  },
  m245() {
    return 245;
  },
  m246() {
    return 246;
  },
  m247() {
    return 247;
  },
  m248() {
    return 248;
  },
  m249() {
    return 249;
  },
  m250() {
    return 250;
  },
  m251() {
    return 251;
  },
  m252() {
    return 252;
  },
  m253() {
    return 253;
  },
  m254() {
    return 254;
  },
  m255() {
    return 255;
  },
  m256() {
    return 256;
  },
  m257() {
    return 257;
  },
  m258() {
    return 258;
  },
  m259() {
    return 259;
  },
  m260() {
    return 260;
  },
  m261() {
    return 261;
  },
  m262() {
    return 262;
  },
  m263() {
    return 263;
  },
  m264() {
    return 264;
  },
  m265() {
    return 265;
  },
  m266() {
    return 266;
  },
  m267() {
    return 267;
  },
  m268() {
    return 268;
  },
  m269() {
    return 269;
  },
  m270() {
    return 270;
  },
  m271() {
    return 271;
  },
  m272() {
    return 272;
  },
  m273() {
    return 273;
  },
  m274() {
    return 274;
  },
  m275() {
    return 275;
  },
  m276() {
    return 276;
  },
  m277() {
    return 277;
  },
  m278() {
    return 278;
  },
  m279() {
    return 279;
  },
  m280() {
    return 280;
  },
  m281() {
    return 281;
  },
  m282() {
    return 282;
  },
  m283() {
    return 283;
  },
  m284() {
    return 284;
  },
  m285() {
    return 285;
  },
  m286() {
    return 286;
  },
  m287() {
    return 287;
  },
  m288() {
    return 288;
  },
  m289() {
    return 289;
  },
  m290() {
    return 290;
  },
  m291() {
    return 291;
  },
  m292() {
    return 292;
  },
  m293() {
    return 293;
  },
  m294() {
    return 294;
  },
  m295() {
    return 295;
  },
  m296() {
    return 296;
  },
  m297() {
    return 297;
  },
  m298() {
    return 298;
  },
  m299() {
    return 299;
  },
  m300() {
    return 300;
  },
  m301() {
    return 301;
  },
  m302() {
    return 302;
  },
  m303() {
    return 303;
  },
  m304() {
    return 304;
  },
  m305() {
    return 305;
  },
  m306() {
    return 306;
  },
  m307() {
    return 307;
  },
  m308() {
    return 308;
  },
  m309() {
    return 309;
  },
  m310() {
    return 310;
  },
  m311() {
    return 311;
  },
  m312() {
    return 312;
  },
  m313() {
    return 313;
  },
  m314() {
    return 314;
  },
  m315() {
    return 315;
  },
  m316() {
    return 316;
  },
  m317() {
    return 317;
  },
  m318() {
    return 318;
  },
  m319() {
    return 319;
  },
  m320() {
    return 320;
  },
  m321() {
    return 321;
  },
  m322() {
    return 322;
  },
  m323() {
    return 323;
  },
  m324() {
    return 324;
  },
  m325() {
    return 325;
  },
  m326() {
    return 326;
  },
  m327() {
    return 327;
  },
  m328() {
    return 328;
  },
  m329() {
    return 329;
  },
  m330() {
    return 330;
  },
  m331() {
    return 331;
  },
  m332() {
    return 332;
  },
  m333() {
    return 333;
  },
  m334() {
    return 334;
  },
  m335() {
    return 335;
  },
  m336() {
    return 336;
  },
  m337() {
    return 337;
  },
  m338() {
    return 338;
  },
  m339() {
    return 339;
  },
  m340() {
    return 340;
  },
  m341() {
    return 341;
  },
  m342() {
    return 342;
  },
  m343() {
    return 343;
  },
  m344() {
    return 344;
  },
  m345() {
    return 345;
  },
  m346() {
    return 346;
  },
  m347() {
    return 347;
  },
  m348() {
    return 348;
  },
  m349() {
    return 349;
  },
  m350() {
    return 350;
  },
  m351() {
    return 351;
  },
  m352() {
    return 352;
  },
  m353() {
    return 353;
  },
  m354() {
    return 354;
  },
  m355() {
    return 355;
  },
  m356() {
    return 356;
  },
  m357() {
    return 357;
  },
  m358() {
    return 358;
  },
  m359() {
    return 359;
  },
  m360() {
    return 360;
  },
  m361() {
    return 361;
  },
  m362() {
    return 362;
  },
  m363() {
    return 363;
  },
  m364() {
    return 364;
  },
  m365() {
    return 365;
  },
  m366() {
    return 366;
  },
  m367() {
    return 367;
  },
  m368() {
    return 368;
  },
  m369() {
    return 369;
  },
  m370() {
    return 370;
  },
  m371() {
    return 371;
  },
  m372() {
    return 372;
  },
  m373() {
    return 373;
  },
  m374() {
    return 374;
  },
  m375() {
    return 375;
  },
  m376() {
    return 376;
  },
  m377() {
    return 377;
  },
  m378() {
    return 378;
  },
  m379() {
    return 379;
  },
  m380() {
    return 380;
  },
  m381() {
    return 381;
  },
  m382() {
    return 382;
  },
  m383() {
    return 383;
  },
  m384() {
    return 384;
  },
  m385() {
    return 385;
  },
  m386() {
    return 386;
  },
  m387() {
    return 387;
  },
  m388() {
    return 388;
  },
  m389() {
    return 389;
  },
  m390() {
    return 390;
  },
  m391() {
    return 391;
  },
  m392() {
    return 392;
  },
  m393() {
    return 393;
  },
  m394() {
    return 394;
  },
  m395() {
    return 395;
  },
  m396() {
    return 396;
  },
  m397() {
    return 397;
  },
  m398() {
    return 398;
  },
  m399() {
    return 399;
  },
  m400() {
    return 400;
  },
  m401() {
    return 401;
  },
  m402() {
    return 402;
  },
  m403() {
    return 403;
  },
  m404() {
    return 404;
  },
  m405() {
    return 405;
  },
  m406() {
    return 406;
  },
  m407() {
    return 407;
  },
  m408() {
    return 408;
  },
  m409() {
    return 409;
  },
  m410() {
    return 410;
  },
  m411() {
    return 411;
  },
  m412() {
    return 412;
  },
  m413() {
    return 413;
  },
  m414() {
    return 414;
  },
  m415() {
    return 415;
  },
  m416() {
    return 416;
  },
  m417() {
    return 417;
  },
  m418() {
    return 418;
  },
  m419() {
    return 419;
  },
  m420() {
    return 420;
  },
  m421() {
    return 421;
  },
  m422() {
    return 422;
  },
  m423() {
    return 423;
  },
  m424() {
    return 424;
  },
  m425() {
    return 425;
  },
  m426() {
    return 426;
  },
  m427() {
    return 427;
  },
  m428() {
    return 428;
  },
  m429() {
    return 429;
  },
  m430() {
    return 430;
  },
  m431() {
    return 431;
  },
  m432() {
    return 432;
  },
  m433() {
    return 433;
  },
  m434() {
    return 434;
  },
  m435() {
    return 435;
  },
  m436() {
    return 436;
  },
  m437() {
    return 437;
  },
  m438() {
    return 438;
  },
  m439() {
    return 439;
  },
  m440() {
    return 440;
  },
  m441() {
    return 441;
  },
  m442() {
    return 442;
  },
  m443() {
    return 443;
  },
  m444() {
    return 444;
  },
  m445() {
    return 445;
  },
  m446() {
    return 446;
  },
  m447() {
    return 447;
  },
  m448() {
    return 448;
  },
  m449() {
    return 449;
  },
  m450() {
    return 450;
  },
  m451() {
    return 451;
  },
  m452() {
    return 452;
  },
  m453() {
    return 453;
  },
  m454() {
    return 454;
  },
  m455() {
    return 455;
  },
  m456() {
    return 456;
  },
  m457() {
    return 457;
  },
  m458() {
    return 458;
  },
  m459() {
    return 459;
  },
  m460() {
    return 460;
  },
  m461() {
    return 461;
  },
  m462() {
    return 462;
  },
  m463() {
    return 463;
  },
  m464() {
    return 464;
  },
  m465() {
    return 465;
  },
  m466() {
    return 466;
  },
  m467() {
    return 467;
  },
  m468() {
    return 468;
  },
  m469() {
    return 469;
  },
  m470() {
    return 470;
  },
  m471() {
    return 471;
  },
  m472() {
    return 472;
  },
  m473() {
    return 473;
  },
  m474() {
    return 474;
  },
  m475() {
    return 475;
  },
  m476() {
    return 476;
  },
  m477() {
    return 477;
  },
  m478() {
    return 478;
  },
  m479() {
    return 479;
  },
  m480() {
    return 480;
  },
  m481() {
    return 481;
  },
  m482() {
    return 482;
  },
  m483() {
    return 483;
  },
  m484() {
    return 484;
  },
  m485() {
    return 485;
  },
  m486() {
    return 486;
  },
  m487() {
    return 487;
  },
  m488() {
    return 488;
  },
  m489() {
    return 489;
  },
  m490() {
    return 490;
  },
  m491() {
    return 491;
  },
  m492() {
    return 492;
  },
  m493() {
    return 493;
  },
  m494() {
    return 494;
  },
  m495() {
    return 495;
  },
  m496() {
    return 496;
  },
  m497() {
    return 497;
  },
  m498() {
    return 498;
  },
  m499() {
    return 499;
  },
  m500() {
    return 500;
  },
  m501() {
    return 501;
  },
  m502() {
    return 502;
  },
  m503() {
    return 503;
  },
  m504() {
    return 504;
  },
  m505() {
    return 505;
  },
  m506() {
    return 506;
  },
  m507() {
    return 507;
  },
  m508() {
    return 508;
  },
  m509() {
    return 509;
  },
  m510() {
    return 510;
  },
  m511() {
    return 511;
  },
  m512() {
    return 512;
  },
  m513() {
    return 513;
  },
  m514() {
    return 514;
  },
  m515() {
    return 515;
  },
  m516() {
    return 516;
  },
  m517() {
    return 517;
  },
  m518() {
    return 518;
  },
  m519() {
    return 519;
  },
  m520() {
    return 520;
  },
  m521() {
    return 521;
  },
  m522() {
    return 522;
  },
  m523() {
    return 523;
  },
  m524() {
    return 524;
  },
  m525() {
    return 525;
  },
  m526() {
    return 526;
  },
  m527() {
    return 527;
  },
  m528() {
    return 528;
  },
  m529() {
    return 529;
  },
  m530() {
    return 530;
  },
  m531() {
    return 531;
  },
  m532() {
    return 532;
  },
  m533() {
    return 533;
  },
  m534() {
    return 534;
  },
  m535() {
    return 535;
  },
  m536() {
    return 536;
  },
  m537() {
    return 537;
  },
  m538() {
    return 538;
  },
  m539() {
    return 539;
  },
  m540() {
    return 540;
  },
  m541() {
    return 541;
  },
  m542() {
    return 542;
  },
  m543() {
    return 543;
  },
  m544() {
    return 544;
  },
  m545() {
    return 545;
  },
  m546() {
    return 546;
  },
  m547() {
    return 547;
  },
  m548() {
    return 548;
  },
  m549() {
    return 549;
  },
  m550() {
    return 550;
  },
  m551() {
    return 551;
  },
  m552() {
    return 552;
  },
  m553() {
    return 553;
  },
  m554() {
    return 554;
  },
  m555() {
    return 555;
  },
  m556() {
    return 556;
  },
  m557() {
    return 557;
  },
  m558() {
    return 558;
  },
  m559() {
    return 559;
  },
  m560() {
    return 560;
  },
  m561() {
    return 561;
  },
  m562() {
    return 562;
  },
  m563() {
    return 563;
  },
  m564() {
    return 564;
  },
  m565() {
    return 565;
  },
  m566() {
    return 566;
  },
  m567() {
    return 567;
  },
  m568() {
    return 568;
  },
  m569() {
    return 569;
  },
  m570() {
    return 570;
  },
  m571() {
    return 571;
  },
  m572() {
    return 572;
  },
  m573() {
    return 573;
  },
  m574() {
    return 574;
  },
  m575() {
    return 575;
  },
  m576() {
    return 576;
  },
  m577() {
    return 577;
  },
  m578() {
    return 578;
  },
  m579() {
    return 579;
  },
  m580() {
    return 580;
  },
  m581() {
    return 581;
  },
  m582() {
    return 582;
  },
  m583() {
    return 583;
  },
  m584() {
    return 584;
  },
  m585() {
    return 585;
  },
  m586() {
    return 586;
  },
  m587() {
    return 587;
  },
  m588() {
    return 588;
  },
  m589() {
    return 589;
  },
  m590() {
    return 590;
  },
  m591() {
    return 591;
  },
  m592() {
    return 592;
  },
  m593() {
    return 593;
  },
  m594() {
    return 594;
  },
  m595() {
    return 595;
  },
  m596() {
    return 596;
  },
  m597() {
    return 597;
  },
  m598() {
    return 598;
  },
  m599() {
    return 599;
  },
};
const functions = {
  declared,
  assigned,
  arrow,
  named,
  asynchronous,
  generator,
  both,
  Declared,
  Anonymous,
  WithStaticName,
  WithStaticMethod,
  method: Declared.prototype.method,
  fixed: Declared.fixed,
  hidden: new Declared().hiddenOne(),
  getterOfClass: ofClass.get,
  setterOfClass: ofClass.set,
  literalMethod: literal.method,
  literalPlain: literal.plain,
  literalArrow: literal.arrow,
  computed: literal[key],
  underSymbol: literal[symbol],
  underBareSymbol: literal[bare],
  getter: descriptor.get,
  setter: descriptor.set,
  withSpaces: literal["with spaces"],
  number: literal[7],
  literalAsync: literal.later,
  literalGenerator: literal.each,
  bound: declared.bind(null),
  boundTwice: declared.bind(null).bind(null),
  boundArrow: arrow.bind(null),
  boundAnonymous: function () {}.bind(null),
  boundClass: Declared.bind(null),
  defaulted,
  inList,
  later,
  // prettier-ignore
  immediately: (function () {}),
  // prettier-ignore
  immediatelyArrow: (() => {}),
  ofHost: Math.max,
  ofHostBound: Math.max.bind(null),
  constructor: Function.prototype,
  made: new Function("a", "return a"),
};
console.log(
  new Function(
    "nameOf",
    "functions",
    "fresh",
    "freshArrow",
    "freshNamed",
    "many",
    `
    const lines = [];
    const show = value => typeof value === "string" ? JSON.stringify(value) : typeof value === "function" ? "a function" : typeof value + " " + String(value);
    // Each 200 times, all in turns.
    const first = new Map();
    for (let turn = 0; turn < 200; turn++) {
        for (const label in functions) {
            const now = show(nameOf(functions[label]));
            if (!first.has(label)) { first.set(label, now); lines.push(label + ": " + now); }
            else if (first.get(label) !== now) lines.push("AT TURN " + turn + " " + label + ": " + now);
        }
        if (turn % 64 === 63 && typeof Bun !== "undefined") Bun.gc(true);
    }
    // Fresh closures of one function.
    let seen = new Set();
    for (let turn = 0; turn < 300; turn++) { seen.add(nameOf(fresh(turn))); seen.add(nameOf(freshArrow(turn))); seen.add(nameOf(freshNamed(turn))); }
    lines.push("fresh: " + [...seen].map(show).join(" "));
    // More functions than are remembered, forward, backward, and each beside the one that shares its place with it.
    let wrong = 0;
    const names = Object.keys(many);
    for (let turn = 0; turn < 4; turn++) {
        for (const name of names) if (nameOf(many[name]) !== name) wrong++;
        for (const name of names.toReversed()) if (nameOf(many[name]) !== name) wrong++;
        for (let i = 0; i + 256 < names.length; i++) { if (nameOf(many[names[i]]) !== names[i]) wrong++; if (nameOf(many[names[i + 256]]) !== names[i + 256]) wrong++; if (nameOf(many[names[i]]) !== names[i]) wrong++; }
    }
    lines.push("of " + names.length + " methods " + wrong + " said another name");
    // Whatever gives a function another name, or none.
    const ways = [
        f => Object.defineProperty(f, "name", { value: "renamed" }),
        f => Object.defineProperty(f, "name", { get() { return "by a getter of " + (this === f); } }),
        f => delete f.name,
        f => { delete f.name; Object.setPrototypeOf(f, { name: "from above" }); },
        f => Object.defineProperty(f, "name", { value: 7 }),
        f => { f.name = "a store that is refused"; },
        f => { f.other = 1; },
        f => Object.freeze(f),
        f => { f.prototype; },
    ];
    for (const way of ways) {
        for (const make of [fresh, freshArrow, freshNamed]) {
            const one = make(1), other = make(2);
            for (let turn = 0; turn < 100; turn++) { nameOf(one); nameOf(other); }
            try { way(one); } catch (error) { lines.push("refused: " + error.constructor.name); }
            lines.push(show(nameOf(one)) + " | " + show(nameOf(other)) + " | " + show(nameOf(make(3))) + " | " + Object.getOwnPropertyNames(one).join(" "));
        }
    }
    return lines.join("\\n");
`,
  )(nameOf, functions, fresh, freshArrow, freshNamed, many),
);
