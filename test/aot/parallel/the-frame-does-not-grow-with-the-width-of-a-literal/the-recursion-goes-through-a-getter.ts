// Under ASAN plain Bun gets that deep only if its JIT is through with the getter in time.
const deep = +process.argv[2] || 4000;
const base = deep % 97;
class Chain {
  left: number;
  constructor(left: number) {
    this.left = left;
  }
  get deeper(): Row | null {
    return this.left === 0 ? null : copy(new Chain(this.left - 1));
  }
}
type Row = {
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
  f200: number;
  f201: number;
  f202: number;
  f203: number;
  f204: number;
  f205: number;
  f206: number;
  f207: number;
  f208: number;
  f209: number;
  f210: number;
  f211: number;
  f212: number;
  f213: number;
  f214: number;
  f215: number;
  f216: number;
  f217: number;
  f218: number;
  f219: number;
  f220: number;
  f221: number;
  f222: number;
  f223: number;
  f224: number;
  f225: number;
  f226: number;
  f227: number;
  f228: number;
  f229: number;
  f230: number;
  f231: number;
  f232: number;
  f233: number;
  f234: number;
  f235: number;
  f236: number;
  f237: number;
  f238: number;
  f239: number;
  f240: number;
  f241: number;
  f242: number;
  f243: number;
  f244: number;
  f245: number;
  f246: number;
  f247: number;
  f248: number;
  f249: number;
  f250: number;
  f251: number;
  f252: number;
  f253: number;
  f254: number;
  f255: number;
  f256: number;
  f257: number;
  f258: number;
  f259: number;
  f260: number;
  f261: number;
  f262: number;
  f263: number;
  f264: number;
  f265: number;
  f266: number;
  f267: number;
  f268: number;
  f269: number;
  f270: number;
  f271: number;
  f272: number;
  f273: number;
  f274: number;
  f275: number;
  f276: number;
  f277: number;
  f278: number;
  f279: number;
  f280: number;
  f281: number;
  f282: number;
  f283: number;
  f284: number;
  f285: number;
  f286: number;
  f287: number;
  f288: number;
  f289: number;
  f290: number;
  f291: number;
  f292: number;
  f293: number;
  f294: number;
  f295: number;
  f296: number;
  f297: number;
  f298: number;
  f299: number;
  next: Row | null;
};
function copy(c: Chain): Row | null {
  return {
    f0: (c.left + 0) | 0,
    f1: (c.left + 1) | 0,
    f2: (c.left + 2) | 0,
    f3: (c.left + 3) | 0,
    f4: (c.left + 4) | 0,
    f5: (c.left + 5) | 0,
    f6: (c.left + 6) | 0,
    f7: (c.left + 7) | 0,
    f8: (c.left + 8) | 0,
    f9: (c.left + 9) | 0,
    f10: (c.left + 10) | 0,
    f11: (c.left + 11) | 0,
    f12: (c.left + 12) | 0,
    f13: (c.left + 13) | 0,
    f14: (c.left + 14) | 0,
    f15: (c.left + 15) | 0,
    f16: (c.left + 16) | 0,
    f17: (c.left + 17) | 0,
    f18: (c.left + 18) | 0,
    f19: (c.left + 19) | 0,
    f20: (c.left + 20) | 0,
    f21: (c.left + 21) | 0,
    f22: (c.left + 22) | 0,
    f23: (c.left + 23) | 0,
    f24: (c.left + 24) | 0,
    f25: (c.left + 25) | 0,
    f26: (c.left + 26) | 0,
    f27: (c.left + 27) | 0,
    f28: (c.left + 28) | 0,
    f29: (c.left + 29) | 0,
    f30: (c.left + 30) | 0,
    f31: (c.left + 31) | 0,
    f32: (c.left + 32) | 0,
    f33: (c.left + 33) | 0,
    f34: (c.left + 34) | 0,
    f35: (c.left + 35) | 0,
    f36: (c.left + 36) | 0,
    f37: (c.left + 37) | 0,
    f38: (c.left + 38) | 0,
    f39: (c.left + 39) | 0,
    f40: (c.left + 40) | 0,
    f41: (c.left + 41) | 0,
    f42: (c.left + 42) | 0,
    f43: (c.left + 43) | 0,
    f44: (c.left + 44) | 0,
    f45: (c.left + 45) | 0,
    f46: (c.left + 46) | 0,
    f47: (c.left + 47) | 0,
    f48: (c.left + 48) | 0,
    f49: (c.left + 49) | 0,
    f50: (c.left + 50) | 0,
    f51: (c.left + 51) | 0,
    f52: (c.left + 52) | 0,
    f53: (c.left + 53) | 0,
    f54: (c.left + 54) | 0,
    f55: (c.left + 55) | 0,
    f56: (c.left + 56) | 0,
    f57: (c.left + 57) | 0,
    f58: (c.left + 58) | 0,
    f59: (c.left + 59) | 0,
    f60: (c.left + 60) | 0,
    f61: (c.left + 61) | 0,
    f62: (c.left + 62) | 0,
    f63: (c.left + 63) | 0,
    f64: (c.left + 64) | 0,
    f65: (c.left + 65) | 0,
    f66: (c.left + 66) | 0,
    f67: (c.left + 67) | 0,
    f68: (c.left + 68) | 0,
    f69: (c.left + 69) | 0,
    f70: (c.left + 70) | 0,
    f71: (c.left + 71) | 0,
    f72: (c.left + 72) | 0,
    f73: (c.left + 73) | 0,
    f74: (c.left + 74) | 0,
    f75: (c.left + 75) | 0,
    f76: (c.left + 76) | 0,
    f77: (c.left + 77) | 0,
    f78: (c.left + 78) | 0,
    f79: (c.left + 79) | 0,
    f80: (c.left + 80) | 0,
    f81: (c.left + 81) | 0,
    f82: (c.left + 82) | 0,
    f83: (c.left + 83) | 0,
    f84: (c.left + 84) | 0,
    f85: (c.left + 85) | 0,
    f86: (c.left + 86) | 0,
    f87: (c.left + 87) | 0,
    f88: (c.left + 88) | 0,
    f89: (c.left + 89) | 0,
    f90: (c.left + 90) | 0,
    f91: (c.left + 91) | 0,
    f92: (c.left + 92) | 0,
    f93: (c.left + 93) | 0,
    f94: (c.left + 94) | 0,
    f95: (c.left + 95) | 0,
    f96: (c.left + 96) | 0,
    f97: (c.left + 97) | 0,
    f98: (c.left + 98) | 0,
    f99: (c.left + 99) | 0,
    f100: (c.left + 100) | 0,
    f101: (c.left + 101) | 0,
    f102: (c.left + 102) | 0,
    f103: (c.left + 103) | 0,
    f104: (c.left + 104) | 0,
    f105: (c.left + 105) | 0,
    f106: (c.left + 106) | 0,
    f107: (c.left + 107) | 0,
    f108: (c.left + 108) | 0,
    f109: (c.left + 109) | 0,
    f110: (c.left + 110) | 0,
    f111: (c.left + 111) | 0,
    f112: (c.left + 112) | 0,
    f113: (c.left + 113) | 0,
    f114: (c.left + 114) | 0,
    f115: (c.left + 115) | 0,
    f116: (c.left + 116) | 0,
    f117: (c.left + 117) | 0,
    f118: (c.left + 118) | 0,
    f119: (c.left + 119) | 0,
    f120: (c.left + 120) | 0,
    f121: (c.left + 121) | 0,
    f122: (c.left + 122) | 0,
    f123: (c.left + 123) | 0,
    f124: (c.left + 124) | 0,
    f125: (c.left + 125) | 0,
    f126: (c.left + 126) | 0,
    f127: (c.left + 127) | 0,
    f128: (c.left + 128) | 0,
    f129: (c.left + 129) | 0,
    f130: (c.left + 130) | 0,
    f131: (c.left + 131) | 0,
    f132: (c.left + 132) | 0,
    f133: (c.left + 133) | 0,
    f134: (c.left + 134) | 0,
    f135: (c.left + 135) | 0,
    f136: (c.left + 136) | 0,
    f137: (c.left + 137) | 0,
    f138: (c.left + 138) | 0,
    f139: (c.left + 139) | 0,
    f140: (c.left + 140) | 0,
    f141: (c.left + 141) | 0,
    f142: (c.left + 142) | 0,
    f143: (c.left + 143) | 0,
    f144: (c.left + 144) | 0,
    f145: (c.left + 145) | 0,
    f146: (c.left + 146) | 0,
    f147: (c.left + 147) | 0,
    f148: (c.left + 148) | 0,
    f149: (c.left + 149) | 0,
    f150: (c.left + 150) | 0,
    f151: (c.left + 151) | 0,
    f152: (c.left + 152) | 0,
    f153: (c.left + 153) | 0,
    f154: (c.left + 154) | 0,
    f155: (c.left + 155) | 0,
    f156: (c.left + 156) | 0,
    f157: (c.left + 157) | 0,
    f158: (c.left + 158) | 0,
    f159: (c.left + 159) | 0,
    f160: (c.left + 160) | 0,
    f161: (c.left + 161) | 0,
    f162: (c.left + 162) | 0,
    f163: (c.left + 163) | 0,
    f164: (c.left + 164) | 0,
    f165: (c.left + 165) | 0,
    f166: (c.left + 166) | 0,
    f167: (c.left + 167) | 0,
    f168: (c.left + 168) | 0,
    f169: (c.left + 169) | 0,
    f170: (c.left + 170) | 0,
    f171: (c.left + 171) | 0,
    f172: (c.left + 172) | 0,
    f173: (c.left + 173) | 0,
    f174: (c.left + 174) | 0,
    f175: (c.left + 175) | 0,
    f176: (c.left + 176) | 0,
    f177: (c.left + 177) | 0,
    f178: (c.left + 178) | 0,
    f179: (c.left + 179) | 0,
    f180: (c.left + 180) | 0,
    f181: (c.left + 181) | 0,
    f182: (c.left + 182) | 0,
    f183: (c.left + 183) | 0,
    f184: (c.left + 184) | 0,
    f185: (c.left + 185) | 0,
    f186: (c.left + 186) | 0,
    f187: (c.left + 187) | 0,
    f188: (c.left + 188) | 0,
    f189: (c.left + 189) | 0,
    f190: (c.left + 190) | 0,
    f191: (c.left + 191) | 0,
    f192: (c.left + 192) | 0,
    f193: (c.left + 193) | 0,
    f194: (c.left + 194) | 0,
    f195: (c.left + 195) | 0,
    f196: (c.left + 196) | 0,
    f197: (c.left + 197) | 0,
    f198: (c.left + 198) | 0,
    f199: (c.left + 199) | 0,
    f200: (c.left + 200) | 0,
    f201: (c.left + 201) | 0,
    f202: (c.left + 202) | 0,
    f203: (c.left + 203) | 0,
    f204: (c.left + 204) | 0,
    f205: (c.left + 205) | 0,
    f206: (c.left + 206) | 0,
    f207: (c.left + 207) | 0,
    f208: (c.left + 208) | 0,
    f209: (c.left + 209) | 0,
    f210: (c.left + 210) | 0,
    f211: (c.left + 211) | 0,
    f212: (c.left + 212) | 0,
    f213: (c.left + 213) | 0,
    f214: (c.left + 214) | 0,
    f215: (c.left + 215) | 0,
    f216: (c.left + 216) | 0,
    f217: (c.left + 217) | 0,
    f218: (c.left + 218) | 0,
    f219: (c.left + 219) | 0,
    f220: (c.left + 220) | 0,
    f221: (c.left + 221) | 0,
    f222: (c.left + 222) | 0,
    f223: (c.left + 223) | 0,
    f224: (c.left + 224) | 0,
    f225: (c.left + 225) | 0,
    f226: (c.left + 226) | 0,
    f227: (c.left + 227) | 0,
    f228: (c.left + 228) | 0,
    f229: (c.left + 229) | 0,
    f230: (c.left + 230) | 0,
    f231: (c.left + 231) | 0,
    f232: (c.left + 232) | 0,
    f233: (c.left + 233) | 0,
    f234: (c.left + 234) | 0,
    f235: (c.left + 235) | 0,
    f236: (c.left + 236) | 0,
    f237: (c.left + 237) | 0,
    f238: (c.left + 238) | 0,
    f239: (c.left + 239) | 0,
    f240: (c.left + 240) | 0,
    f241: (c.left + 241) | 0,
    f242: (c.left + 242) | 0,
    f243: (c.left + 243) | 0,
    f244: (c.left + 244) | 0,
    f245: (c.left + 245) | 0,
    f246: (c.left + 246) | 0,
    f247: (c.left + 247) | 0,
    f248: (c.left + 248) | 0,
    f249: (c.left + 249) | 0,
    f250: (c.left + 250) | 0,
    f251: (c.left + 251) | 0,
    f252: (c.left + 252) | 0,
    f253: (c.left + 253) | 0,
    f254: (c.left + 254) | 0,
    f255: (c.left + 255) | 0,
    f256: (c.left + 256) | 0,
    f257: (c.left + 257) | 0,
    f258: (c.left + 258) | 0,
    f259: (c.left + 259) | 0,
    f260: (c.left + 260) | 0,
    f261: (c.left + 261) | 0,
    f262: (c.left + 262) | 0,
    f263: (c.left + 263) | 0,
    f264: (c.left + 264) | 0,
    f265: (c.left + 265) | 0,
    f266: (c.left + 266) | 0,
    f267: (c.left + 267) | 0,
    f268: (c.left + 268) | 0,
    f269: (c.left + 269) | 0,
    f270: (c.left + 270) | 0,
    f271: (c.left + 271) | 0,
    f272: (c.left + 272) | 0,
    f273: (c.left + 273) | 0,
    f274: (c.left + 274) | 0,
    f275: (c.left + 275) | 0,
    f276: (c.left + 276) | 0,
    f277: (c.left + 277) | 0,
    f278: (c.left + 278) | 0,
    f279: (c.left + 279) | 0,
    f280: (c.left + 280) | 0,
    f281: (c.left + 281) | 0,
    f282: (c.left + 282) | 0,
    f283: (c.left + 283) | 0,
    f284: (c.left + 284) | 0,
    f285: (c.left + 285) | 0,
    f286: (c.left + 286) | 0,
    f287: (c.left + 287) | 0,
    f288: (c.left + 288) | 0,
    f289: (c.left + 289) | 0,
    f290: (c.left + 290) | 0,
    f291: (c.left + 291) | 0,
    f292: (c.left + 292) | 0,
    f293: (c.left + 293) | 0,
    f294: (c.left + 294) | 0,
    f295: (c.left + 295) | 0,
    f296: (c.left + 296) | 0,
    f297: (c.left + 297) | 0,
    f298: (c.left + 298) | 0,
    f299: (c.left + 299) | 0,
    next: c.deeper,
  };
}
const made = copy(new Chain(deep));
let count = 0,
  sum = 0;
for (let at = made; at; at = at.next) {
  count++;
  sum += at.f0 + at.f299;
}
console.log("SAID", count, sum);
/* Output under ASAN:
SAID 4001 17200299
*/
