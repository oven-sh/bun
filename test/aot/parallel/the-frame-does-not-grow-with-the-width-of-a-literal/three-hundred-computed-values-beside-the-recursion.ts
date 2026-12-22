const deep = +process.argv[2] || 12000;
const base = deep % 97;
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
};
function weigh(seed: number, left: number): number {
  if (left === 0) return 0;
  const made: Row = {
    f0: (seed + 0) | 0,
    f1: (seed + 1) | 0,
    f2: (seed + 2) | 0,
    f3: (seed + 3) | 0,
    f4: (seed + 4) | 0,
    f5: (seed + 5) | 0,
    f6: (seed + 6) | 0,
    f7: (seed + 7) | 0,
    f8: (seed + 8) | 0,
    f9: (seed + 9) | 0,
    f10: (seed + 10) | 0,
    f11: (seed + 11) | 0,
    f12: (seed + 12) | 0,
    f13: (seed + 13) | 0,
    f14: (seed + 14) | 0,
    f15: (seed + 15) | 0,
    f16: (seed + 16) | 0,
    f17: (seed + 17) | 0,
    f18: (seed + 18) | 0,
    f19: (seed + 19) | 0,
    f20: (seed + 20) | 0,
    f21: (seed + 21) | 0,
    f22: (seed + 22) | 0,
    f23: (seed + 23) | 0,
    f24: (seed + 24) | 0,
    f25: (seed + 25) | 0,
    f26: (seed + 26) | 0,
    f27: (seed + 27) | 0,
    f28: (seed + 28) | 0,
    f29: (seed + 29) | 0,
    f30: (seed + 30) | 0,
    f31: (seed + 31) | 0,
    f32: (seed + 32) | 0,
    f33: (seed + 33) | 0,
    f34: (seed + 34) | 0,
    f35: (seed + 35) | 0,
    f36: (seed + 36) | 0,
    f37: (seed + 37) | 0,
    f38: (seed + 38) | 0,
    f39: (seed + 39) | 0,
    f40: (seed + 40) | 0,
    f41: (seed + 41) | 0,
    f42: (seed + 42) | 0,
    f43: (seed + 43) | 0,
    f44: (seed + 44) | 0,
    f45: (seed + 45) | 0,
    f46: (seed + 46) | 0,
    f47: (seed + 47) | 0,
    f48: (seed + 48) | 0,
    f49: (seed + 49) | 0,
    f50: (seed + 50) | 0,
    f51: (seed + 51) | 0,
    f52: (seed + 52) | 0,
    f53: (seed + 53) | 0,
    f54: (seed + 54) | 0,
    f55: (seed + 55) | 0,
    f56: (seed + 56) | 0,
    f57: (seed + 57) | 0,
    f58: (seed + 58) | 0,
    f59: (seed + 59) | 0,
    f60: (seed + 60) | 0,
    f61: (seed + 61) | 0,
    f62: (seed + 62) | 0,
    f63: (seed + 63) | 0,
    f64: (seed + 64) | 0,
    f65: (seed + 65) | 0,
    f66: (seed + 66) | 0,
    f67: (seed + 67) | 0,
    f68: (seed + 68) | 0,
    f69: (seed + 69) | 0,
    f70: (seed + 70) | 0,
    f71: (seed + 71) | 0,
    f72: (seed + 72) | 0,
    f73: (seed + 73) | 0,
    f74: (seed + 74) | 0,
    f75: (seed + 75) | 0,
    f76: (seed + 76) | 0,
    f77: (seed + 77) | 0,
    f78: (seed + 78) | 0,
    f79: (seed + 79) | 0,
    f80: (seed + 80) | 0,
    f81: (seed + 81) | 0,
    f82: (seed + 82) | 0,
    f83: (seed + 83) | 0,
    f84: (seed + 84) | 0,
    f85: (seed + 85) | 0,
    f86: (seed + 86) | 0,
    f87: (seed + 87) | 0,
    f88: (seed + 88) | 0,
    f89: (seed + 89) | 0,
    f90: (seed + 90) | 0,
    f91: (seed + 91) | 0,
    f92: (seed + 92) | 0,
    f93: (seed + 93) | 0,
    f94: (seed + 94) | 0,
    f95: (seed + 95) | 0,
    f96: (seed + 96) | 0,
    f97: (seed + 97) | 0,
    f98: (seed + 98) | 0,
    f99: (seed + 99) | 0,
    f100: (seed + 100) | 0,
    f101: (seed + 101) | 0,
    f102: (seed + 102) | 0,
    f103: (seed + 103) | 0,
    f104: (seed + 104) | 0,
    f105: (seed + 105) | 0,
    f106: (seed + 106) | 0,
    f107: (seed + 107) | 0,
    f108: (seed + 108) | 0,
    f109: (seed + 109) | 0,
    f110: (seed + 110) | 0,
    f111: (seed + 111) | 0,
    f112: (seed + 112) | 0,
    f113: (seed + 113) | 0,
    f114: (seed + 114) | 0,
    f115: (seed + 115) | 0,
    f116: (seed + 116) | 0,
    f117: (seed + 117) | 0,
    f118: (seed + 118) | 0,
    f119: (seed + 119) | 0,
    f120: (seed + 120) | 0,
    f121: (seed + 121) | 0,
    f122: (seed + 122) | 0,
    f123: (seed + 123) | 0,
    f124: (seed + 124) | 0,
    f125: (seed + 125) | 0,
    f126: (seed + 126) | 0,
    f127: (seed + 127) | 0,
    f128: (seed + 128) | 0,
    f129: (seed + 129) | 0,
    f130: (seed + 130) | 0,
    f131: (seed + 131) | 0,
    f132: (seed + 132) | 0,
    f133: (seed + 133) | 0,
    f134: (seed + 134) | 0,
    f135: (seed + 135) | 0,
    f136: (seed + 136) | 0,
    f137: (seed + 137) | 0,
    f138: (seed + 138) | 0,
    f139: (seed + 139) | 0,
    f140: (seed + 140) | 0,
    f141: (seed + 141) | 0,
    f142: (seed + 142) | 0,
    f143: (seed + 143) | 0,
    f144: (seed + 144) | 0,
    f145: (seed + 145) | 0,
    f146: (seed + 146) | 0,
    f147: (seed + 147) | 0,
    f148: (seed + 148) | 0,
    f149: (seed + 149) | 0,
    f150: (seed + 150) | 0,
    f151: (seed + 151) | 0,
    f152: (seed + 152) | 0,
    f153: (seed + 153) | 0,
    f154: (seed + 154) | 0,
    f155: (seed + 155) | 0,
    f156: (seed + 156) | 0,
    f157: (seed + 157) | 0,
    f158: (seed + 158) | 0,
    f159: (seed + 159) | 0,
    f160: (seed + 160) | 0,
    f161: (seed + 161) | 0,
    f162: (seed + 162) | 0,
    f163: (seed + 163) | 0,
    f164: (seed + 164) | 0,
    f165: (seed + 165) | 0,
    f166: (seed + 166) | 0,
    f167: (seed + 167) | 0,
    f168: (seed + 168) | 0,
    f169: (seed + 169) | 0,
    f170: (seed + 170) | 0,
    f171: (seed + 171) | 0,
    f172: (seed + 172) | 0,
    f173: (seed + 173) | 0,
    f174: (seed + 174) | 0,
    f175: (seed + 175) | 0,
    f176: (seed + 176) | 0,
    f177: (seed + 177) | 0,
    f178: (seed + 178) | 0,
    f179: (seed + 179) | 0,
    f180: (seed + 180) | 0,
    f181: (seed + 181) | 0,
    f182: (seed + 182) | 0,
    f183: (seed + 183) | 0,
    f184: (seed + 184) | 0,
    f185: (seed + 185) | 0,
    f186: (seed + 186) | 0,
    f187: (seed + 187) | 0,
    f188: (seed + 188) | 0,
    f189: (seed + 189) | 0,
    f190: (seed + 190) | 0,
    f191: (seed + 191) | 0,
    f192: (seed + 192) | 0,
    f193: (seed + 193) | 0,
    f194: (seed + 194) | 0,
    f195: (seed + 195) | 0,
    f196: (seed + 196) | 0,
    f197: (seed + 197) | 0,
    f198: (seed + 198) | 0,
    f199: (seed + 199) | 0,
    f200: (seed + 200) | 0,
    f201: (seed + 201) | 0,
    f202: (seed + 202) | 0,
    f203: (seed + 203) | 0,
    f204: (seed + 204) | 0,
    f205: (seed + 205) | 0,
    f206: (seed + 206) | 0,
    f207: (seed + 207) | 0,
    f208: (seed + 208) | 0,
    f209: (seed + 209) | 0,
    f210: (seed + 210) | 0,
    f211: (seed + 211) | 0,
    f212: (seed + 212) | 0,
    f213: (seed + 213) | 0,
    f214: (seed + 214) | 0,
    f215: (seed + 215) | 0,
    f216: (seed + 216) | 0,
    f217: (seed + 217) | 0,
    f218: (seed + 218) | 0,
    f219: (seed + 219) | 0,
    f220: (seed + 220) | 0,
    f221: (seed + 221) | 0,
    f222: (seed + 222) | 0,
    f223: (seed + 223) | 0,
    f224: (seed + 224) | 0,
    f225: (seed + 225) | 0,
    f226: (seed + 226) | 0,
    f227: (seed + 227) | 0,
    f228: (seed + 228) | 0,
    f229: (seed + 229) | 0,
    f230: (seed + 230) | 0,
    f231: (seed + 231) | 0,
    f232: (seed + 232) | 0,
    f233: (seed + 233) | 0,
    f234: (seed + 234) | 0,
    f235: (seed + 235) | 0,
    f236: (seed + 236) | 0,
    f237: (seed + 237) | 0,
    f238: (seed + 238) | 0,
    f239: (seed + 239) | 0,
    f240: (seed + 240) | 0,
    f241: (seed + 241) | 0,
    f242: (seed + 242) | 0,
    f243: (seed + 243) | 0,
    f244: (seed + 244) | 0,
    f245: (seed + 245) | 0,
    f246: (seed + 246) | 0,
    f247: (seed + 247) | 0,
    f248: (seed + 248) | 0,
    f249: (seed + 249) | 0,
    f250: (seed + 250) | 0,
    f251: (seed + 251) | 0,
    f252: (seed + 252) | 0,
    f253: (seed + 253) | 0,
    f254: (seed + 254) | 0,
    f255: (seed + 255) | 0,
    f256: (seed + 256) | 0,
    f257: (seed + 257) | 0,
    f258: (seed + 258) | 0,
    f259: (seed + 259) | 0,
    f260: (seed + 260) | 0,
    f261: (seed + 261) | 0,
    f262: (seed + 262) | 0,
    f263: (seed + 263) | 0,
    f264: (seed + 264) | 0,
    f265: (seed + 265) | 0,
    f266: (seed + 266) | 0,
    f267: (seed + 267) | 0,
    f268: (seed + 268) | 0,
    f269: (seed + 269) | 0,
    f270: (seed + 270) | 0,
    f271: (seed + 271) | 0,
    f272: (seed + 272) | 0,
    f273: (seed + 273) | 0,
    f274: (seed + 274) | 0,
    f275: (seed + 275) | 0,
    f276: (seed + 276) | 0,
    f277: (seed + 277) | 0,
    f278: (seed + 278) | 0,
    f279: (seed + 279) | 0,
    f280: (seed + 280) | 0,
    f281: (seed + 281) | 0,
    f282: (seed + 282) | 0,
    f283: (seed + 283) | 0,
    f284: (seed + 284) | 0,
    f285: (seed + 285) | 0,
    f286: (seed + 286) | 0,
    f287: (seed + 287) | 0,
    f288: (seed + 288) | 0,
    f289: (seed + 289) | 0,
    f290: (seed + 290) | 0,
    f291: (seed + 291) | 0,
    f292: (seed + 292) | 0,
    f293: (seed + 293) | 0,
    f294: (seed + 294) | 0,
    f295: (seed + 295) | 0,
    f296: (seed + 296) | 0,
    f297: (seed + 297) | 0,
    f298: (seed + 298) | 0,
    f299: (seed + 299) | 0,
  };
  return (made.f0 + made.f299 + weigh(seed + 1, left - 1)) | 0;
}
console.log("SAID", weigh(base, deep));
