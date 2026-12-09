// Made by tools/from-rust/bun.sh.
"use on demand";
import { u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import { listed } from "../../rust/buf.ts";
import { CodeKind } from "./records.ts";
import { Strategy } from "./records-2.ts";

export function GUESS_COUNTS_TABLE(): Lasting<CodeKind[]> {
  "use inline";
  return madeGUESS_COUNTS_TABLE ?? makeGUESS_COUNTS_TABLE();
}

let madeGUESS_COUNTS_TABLE: ForAll<Lasting<CodeKind[]> | null> = null;
function makeGUESS_COUNTS_TABLE(): Lasting<CodeKind[]> {
  "use cold";
  return (madeGUESS_COUNTS_TABLE = [CodeKind.LiteralLength, CodeKind.MatchLength, CodeKind.Offset]);
}

export function HASTY_STAGES_TABLE(): Bytes {
  "use inline";
  return madeHASTY_STAGES_TABLE ?? makeHASTY_STAGES_TABLE();
}

let madeHASTY_STAGES_TABLE: ForAll<Bytes | null> = null;
function makeHASTY_STAGES_TABLE(): Bytes {
  "use cold";
  return (madeHASTY_STAGES_TABLE = listed([4, 4]));
}

export function HASTY_STAGES_TABLE_2(): Bytes {
  "use inline";
  return madeHASTY_STAGES_TABLE_2 ?? makeHASTY_STAGES_TABLE_2();
}

let madeHASTY_STAGES_TABLE_2: ForAll<Bytes | null> = null;
function makeHASTY_STAGES_TABLE_2(): Bytes {
  "use cold";
  return (madeHASTY_STAGES_TABLE_2 = listed([4, 5]));
}

export function HASTY_STAGES_TABLE_3(): Bytes {
  "use inline";
  return madeHASTY_STAGES_TABLE_3 ?? makeHASTY_STAGES_TABLE_3();
}

let madeHASTY_STAGES_TABLE_3: ForAll<Bytes | null> = null;
function makeHASTY_STAGES_TABLE_3(): Bytes {
  "use cold";
  return (madeHASTY_STAGES_TABLE_3 = listed([6, 6]));
}

export function HASTY_STAGES_TABLE_4(): Bytes {
  "use inline";
  return madeHASTY_STAGES_TABLE_4 ?? makeHASTY_STAGES_TABLE_4();
}

let madeHASTY_STAGES_TABLE_4: ForAll<Bytes | null> = null;
function makeHASTY_STAGES_TABLE_4(): Bytes {
  "use cold";
  return (madeHASTY_STAGES_TABLE_4 = listed([6, 7]));
}

export function HASTY_STAGES_TABLE_5(): Bytes {
  "use inline";
  return madeHASTY_STAGES_TABLE_5 ?? makeHASTY_STAGES_TABLE_5();
}

let madeHASTY_STAGES_TABLE_5: ForAll<Bytes | null> = null;
function makeHASTY_STAGES_TABLE_5(): Bytes {
  "use cold";
  return (madeHASTY_STAGES_TABLE_5 = listed([4, 6]));
}

export function LITERAL_LENGTH_BITS_TABLE(): Bytes {
  "use inline";
  return madeLITERAL_LENGTH_BITS_TABLE ?? makeLITERAL_LENGTH_BITS_TABLE();
}

let madeLITERAL_LENGTH_BITS_TABLE: ForAll<Bytes | null> = null;
function makeLITERAL_LENGTH_BITS_TABLE(): Bytes {
  "use cold";
  return (madeLITERAL_LENGTH_BITS_TABLE = listed([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
  ]));
}

export function MATCH_LENGTH_BITS_TABLE(): Bytes {
  "use inline";
  return madeMATCH_LENGTH_BITS_TABLE ?? makeMATCH_LENGTH_BITS_TABLE();
}

let madeMATCH_LENGTH_BITS_TABLE: ForAll<Bytes | null> = null;
function makeMATCH_LENGTH_BITS_TABLE(): Bytes {
  "use cold";
  return (madeMATCH_LENGTH_BITS_TABLE = listed([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8,
    9, 10, 11, 12, 13, 14, 15, 16,
  ]));
}

export function OFFSET_BITS_TABLE(): Bytes {
  "use inline";
  return madeOFFSET_BITS_TABLE ?? makeOFFSET_BITS_TABLE();
}

let madeOFFSET_BITS_TABLE: ForAll<Bytes | null> = null;
function makeOFFSET_BITS_TABLE(): Bytes {
  "use cold";
  return (madeOFFSET_BITS_TABLE = listed([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
  ]));
}

export function START_FRAME_TABLE(): Bytes {
  "use inline";
  return madeSTART_FRAME_TABLE ?? makeSTART_FRAME_TABLE();
}

let madeSTART_FRAME_TABLE: ForAll<Bytes | null> = null;
function makeSTART_FRAME_TABLE(): Bytes {
  "use cold";
  return (madeSTART_FRAME_TABLE = listed([]));
}

export function GEAR_TABLE(): Lasting<u64[]> {
  "use inline";
  return madeGEAR_TABLE ?? makeGEAR_TABLE();
}

let madeGEAR_TABLE: ForAll<Lasting<u64[]> | null> = null;
function makeGEAR_TABLE(): Lasting<u64[]> {
  "use cold";
  return (madeGEAR_TABLE = [
    0xf5b8f72c5f77775cn,
    0x84935f266b7ac412n,
    0xb647ada9ca730cccn,
    0xb065bb4b114fb1den,
    0x34584e7e8c3a9fd0n,
    0x4e97e17c6ae26b05n,
    0x3a03d743bc99a604n,
    0xcecd042422c4044fn,
    0x76de76c58524259en,
    0x9c8528f65badeacan,
    0x86563706e2097529n,
    0x2902475fa375d889n,
    0xafb32a9739a5ebe6n,
    0xce2714da3883e639n,
    0x21eaf821722e69en,
    0x37b628620b628n,
    0x49a8d455d88caf5n,
    0x8556d711e6958140n,
    0x4f7ae74fc605c1fn,
    0x829f0c3468bd3a20n,
    0x4ffdc885c625179en,
    0x8473de048a3daf1bn,
    0x51008822b05646b2n,
    0x69d75d12b2d1cc5fn,
    0x8c9d4a19159154bcn,
    0xc3cc10f4abbd4003n,
    0xd06ddc1cecb97391n,
    0xbe48e6e7ed80302en,
    0x3481db31cee03547n,
    0xacc3f67cdaa1d210n,
    0x65cb771d8c7f96ccn,
    0x8eb27177055723ddn,
    0xc789950d44cd94ben,
    0x934feadc3700b12bn,
    0x5e485f11edbdf182n,
    0x1e2e2a46fd64767an,
    0x2969ca71d82efa7cn,
    0x9d46e9935ebbba2en,
    0xe056b67e05e6822bn,
    0x94d73f55739d03a0n,
    0xcd7010bdb69b5a03n,
    0x455ef9fcd79b82f4n,
    0x869cb54a8749c161n,
    0x38d1a4fa6185d225n,
    0xb475166f94bbe9bbn,
    0xa4143548720959f1n,
    0x7aed4780ba6b26ban,
    0xd0ce264439e02312n,
    0x84366d746078d508n,
    0xa8ce973c72ed17ben,
    0x21c323a29a430b01n,
    0x9962d617e3af80een,
    0xab0ce91d9c8cf75bn,
    0x530e8ee6d19a4dbcn,
    0x2ef68c0cf53f5d72n,
    0xc03a681640a85506n,
    0x496e4e9f9c310967n,
    0x78580472b59b14a0n,
    0x273824c23b388577n,
    0x66bf923ad45cb553n,
    0x47ae1a5a2492ba86n,
    0x35e304569e229659n,
    0x4765182a46870b6fn,
    0x6cbab625e9099412n,
    0xddac9a2e598522c1n,
    0x7172086e666624f2n,
    0xdf5003ca503b7837n,
    0x88c0c1db78563d09n,
    0x58d51865acfc289dn,
    0x177671aec65224f1n,
    0xfb79d8a241e967d7n,
    0x2be1e101cad9a49an,
    0x6625682f6e29186bn,
    0x399553457ac06e50n,
    0x35dffb4c23abb74n,
    0x429db2591f54aaden,
    0xc52802a8037d1009n,
    0x6acb27381f0b25f3n,
    0xf45e2551ee4f823bn,
    0x8b0ea2d99580c2f7n,
    0x3bed519cbcb4e1e1n,
    0xff452823dbb010an,
    0x9d42ed614f3dd267n,
    0x5b9313c06257c57bn,
    0xa114b8008b5e1442n,
    0xc1fe311c11c13d4bn,
    0x66e8763ea34c5568n,
    0x8b982af1c262f05dn,
    0xee8876faaa75fbb7n,
    0x8a62a4d0d172bb2an,
    0xc13d94a3b7449a97n,
    0x6dbbba9dc15d037cn,
    0xc786101f1d92e0f1n,
    0xd78681a907a0b79bn,
    0xf61aaf2962c9abb9n,
    0x2cfd16fcd3cb7ad9n,
    0x868c5b6744624d21n,
    0x25e650899c74ddd7n,
    0xba042af4a7c37463n,
    0x4eb1a539465a3ecan,
    0xbe09dbf03b05d5can,
    0x774e5a362b5472ban,
    0x47a1221229d183cdn,
    0x504b0ca18ef5a2dfn,
    0xdffbdfbde2456eb9n,
    0x46cd2b2fbee34634n,
    0xf2aef8fe819d98c3n,
    0x357f5276d4599d61n,
    0x24a5483879c453e3n,
    0x88026889192b4b9n,
    0x28da96671782dbecn,
    0x4ef37c40588e9aaan,
    0x8837b90651bc9fb3n,
    0xc164f741d3f0e5d6n,
    0xbc135a0a704b70ban,
    0x69cd868f7622adan,
    0xbc37ba89e0b9c0abn,
    0x47c14a01323552f6n,
    0x4f00794bacee98bbn,
    0x7107de7d637a69d5n,
    0x88af793bb6f2255en,
    0xf3c6466b8799b598n,
    0xc288c616aa7f3b59n,
    0x81ca63cf42fca3fdn,
    0x88d85ace36a2674bn,
    0xd056bd3792389e7n,
    0xe55c396c4e9dd32dn,
    0xbefb504571e6c0a6n,
    0x96ab32115e91e8ccn,
    0xbf8acb18de8f38d1n,
    0x66dae58801672606n,
    0x833b6017872317fbn,
    0xb87c16f2d1c92864n,
    0xdb766a74e58b669cn,
    0x89659f85c61417ben,
    0xc8daad856011ea0cn,
    0x76a4b565b6fe7eaen,
    0xa469d085f6237312n,
    0xaaf0365683a3e96cn,
    0x4dbb746f8424f7b8n,
    0x638755af4e4acc1n,
    0x3d7807f5bde64486n,
    0x17be6d8f5bbb7639n,
    0x903f0cd44dc35dcn,
    0x67b672eafdf1196cn,
    0xa676ff93ed4c82f1n,
    0x521d1004c5053d9dn,
    0x37ba9ad09ccc9202n,
    0x84e54d297aacfb51n,
    0xa0b4b776a143445n,
    0x820d471e20b348en,
    0x1874383cb83d46dcn,
    0x97edeec7a1efe11cn,
    0xb330e50b1bdc42aan,
    0x1dd91955ce70e032n,
    0xa514cdb88f2939d5n,
    0x2791233fd90db9d3n,
    0x7b670a4cc50f7a9bn,
    0x77c07d2a05c6dfa5n,
    0xe3778b6646d0a6fan,
    0xb39c8eda47b56749n,
    0x933ed448addbef28n,
    0xaf846af6ab7d0bf4n,
    0xe5af208eb666e49n,
    0x5e6622f73534cd6an,
    0x297daeca42ef5b6en,
    0x862daef3d35539a6n,
    0xe68722498f8e1ea9n,
    0x981c53093dc0d572n,
    0xfa09b0bfbf86fbf5n,
    0x30b1e96166219f15n,
    0x70e7d466bdc4fb83n,
    0x5a66736e35f2a8e9n,
    0xcddb59d2b7c1baefn,
    0xd6c7d247d26d8996n,
    0xea4e39eac8de1ba3n,
    0x539c8bb19fa3aff2n,
    0x9f90e4c5fd508d8n,
    0xa34e5956fbaf3385n,
    0x2e2f8e151d3ef375n,
    0x173691e9b83faec1n,
    0xb85a8d56bf016379n,
    0x8382381267408ae3n,
    0xb90f901bbdc0096dn,
    0x7c6ad32933bcec65n,
    0x76bb5e2f2c8ad595n,
    0x390f851a6cf46d28n,
    0xc3e6064da1c2da72n,
    0xc52a0c101cfa5389n,
    0xd78eaf84a3fbc530n,
    0x3781b9e2288b997en,
    0x73c2f6dea83d05c4n,
    0x4228e364c5b5ed7n,
    0x9d7a3edf0da43911n,
    0x8edcfeda24686756n,
    0x5e7667a7b7a9b3a1n,
    0x4c4f389fa143791dn,
    0xb08bc1023da7cddcn,
    0x7ab4be3ae529b1ccn,
    0x754e6132dbe74ff9n,
    0x71635442a839df45n,
    0x2f6fb1643fbe52den,
    0x961e0a42cf7a8177n,
    0xf3b45d83d89ef2ean,
    0xee3de4cf4a6e3e9bn,
    0xcd6848542c3295e7n,
    0xe4cee1664c78662fn,
    0x9947548b474c68c4n,
    0x25d73777a5ed8b0bn,
    0xc915b1d636b7fcn,
    0x21c2ba75d9b0d2dan,
    0x5f6b5dcf608a64a1n,
    0xdcf333255ff9570cn,
    0x633b922418ced4een,
    0xc136dde0b004b34an,
    0x58cc83b05d4b2f5an,
    0x5eb424dda28e42d2n,
    0x62df47369739cd98n,
    0xb4e0b42485e4ce17n,
    0x16e1f0c1f9a8d1e7n,
    0x8ec3916707560ebfn,
    0x62ba6e2df2cc9db3n,
    0xcbf9f4ff77d83a16n,
    0x78d9d7d07d2bbcc4n,
    0xef554ce1e02c41f4n,
    0x8d7581127eccf94dn,
    0xa9b53336cb3c8a05n,
    0x38c42c0bf45c4f91n,
    0x640893cdf4488863n,
    0x80ec34bc575ea568n,
    0x39f324f5b48eaa40n,
    0xe9d9ed1f8eff527fn,
    0x9224fc058cc5a214n,
    0xbaba00b04cfe7741n,
    0x309a9f120fcf52afn,
    0xa558f3ec65626212n,
    0x424bec8b7adabe2fn,
    0x41622513a6aea433n,
    0xb88da2d5324ca798n,
    0xd287733b245528a4n,
    0x9a44697e6d68aec3n,
    0x7b1093be2f49bb28n,
    0x50bbec632e3d8aadn,
    0x6cd90723e1ea8283n,
    0x897b9e7431b02bf3n,
    0x219efdcb338a7047n,
    0x3b0311f0a27c0656n,
    0xdb17bf91c0db96e7n,
    0x8cd4fd6b4e85a5b2n,
    0xfab071054ba6409dn,
    0x40d6fe831fa9dfd9n,
    0xaf358debad7d791en,
    0xeb8d0e25a65e3e58n,
    0xbbcbd3df14e08580n,
    0xcf751f27ecdab2bn,
    0x2b4da14f2613d8f4n,
  ]);
}

/** The logs of window, chain, hash and search, the minimum match and the target length. Row 0 is for negative levels. */
export const LEVELS: [
  Lasting<[Lasting<u16[]>, Strategy][]>,
  Lasting<[Lasting<u16[]>, Strategy][]>,
  Lasting<[Lasting<u16[]>, Strategy][]>,
  Lasting<[Lasting<u16[]>, Strategy][]>,
] = [
  [
    [[19, 12, 13, 1, 6, 1], Strategy.Fast],
    [[19, 13, 14, 1, 7, 0], Strategy.Fast],
    [[20, 15, 16, 1, 6, 0], Strategy.Fast],
    [[21, 16, 17, 1, 5, 0], Strategy.DoubleFast],
    [[21, 18, 18, 1, 5, 0], Strategy.DoubleFast],
    [[21, 19, 18, 1, 4, 2], Strategy.Greedy],
    [[21, 19, 18, 1, 4, 4], Strategy.Lazy],
    [[21, 19, 18, 2, 4, 8], Strategy.Lazy],
    [[21, 20, 18, 2, 4, 16], Strategy.Lazy],
    [[22, 20, 19, 2, 4, 16], Strategy.Lazy],
    [[22, 21, 20, 2, 4, 16], Strategy.Lazy2],
    [[22, 21, 20, 4, 4, 16], Strategy.Lazy2],
    [[22, 21, 21, 4, 4, 32], Strategy.Lazy2],
    [[22, 21, 21, 5, 4, 32], Strategy.TreeLazy2],
    [[22, 21, 21, 6, 4, 32], Strategy.TreeLazy2],
    [[22, 22, 21, 7, 4, 32], Strategy.TreeLazy2],
    [[22, 21, 20, 6, 4, 48], Strategy.Ultra],
    [[23, 22, 21, 6, 4, 64], Strategy.Ultra2],
    [[23, 22, 21, 8, 3, 64], Strategy.Ultra2],
    [[23, 22, 22, 8, 3, 0x100], Strategy.Ultra2],
    [[25, 23, 22, 8, 3, 0x200], Strategy.Ultra2],
    [[26, 24, 23, 9, 3, 0x200], Strategy.Ultra2],
    [[27, 25, 24, 9, 3, 999], Strategy.Ultra2],
  ],
  [
    [[18, 12, 13, 1, 5, 1], Strategy.Fast],
    [[18, 13, 14, 1, 6, 0], Strategy.Fast],
    [[18, 14, 14, 1, 5, 0], Strategy.DoubleFast],
    [[18, 16, 16, 1, 4, 0], Strategy.DoubleFast],
    [[18, 18, 17, 1, 4, 2], Strategy.Greedy],
    [[18, 18, 17, 1, 4, 2], Strategy.Greedy],
    [[18, 18, 17, 1, 4, 4], Strategy.Lazy],
    [[18, 18, 17, 2, 4, 4], Strategy.Lazy],
    [[18, 18, 18, 2, 4, 8], Strategy.Lazy],
    [[18, 18, 18, 3, 4, 8], Strategy.Lazy],
    [[18, 18, 18, 3, 4, 8], Strategy.Lazy2],
    [[18, 18, 18, 6, 4, 12], Strategy.Lazy2],
    [[18, 18, 18, 6, 4, 12], Strategy.TreeLazy2],
    [[18, 18, 18, 5, 3, 16], Strategy.TreeLazy2],
    [[18, 18, 18, 4, 3, 16], Strategy.Ultra],
    [[18, 18, 18, 4, 3, 64], Strategy.Ultra],
    [[18, 18, 18, 5, 3, 64], Strategy.Ultra2],
    [[18, 18, 18, 5, 3, 0x100], Strategy.Ultra2],
    [[18, 18, 18, 7, 3, 128], Strategy.Ultra2],
    [[18, 18, 18, 7, 3, 0x100], Strategy.Ultra2],
    [[18, 18, 18, 9, 3, 0x100], Strategy.Ultra2],
    [[18, 18, 18, 9, 3, 0x200], Strategy.Ultra2],
    [[18, 18, 18, 9, 3, 999], Strategy.Ultra2],
  ],
  [
    [[17, 12, 12, 1, 5, 1], Strategy.Fast],
    [[17, 12, 13, 1, 6, 0], Strategy.Fast],
    [[17, 13, 15, 1, 5, 0], Strategy.Fast],
    [[17, 15, 16, 2, 5, 0], Strategy.DoubleFast],
    [[17, 17, 17, 2, 4, 0], Strategy.DoubleFast],
    [[17, 17, 17, 1, 4, 2], Strategy.Greedy],
    [[17, 17, 17, 1, 4, 4], Strategy.Lazy],
    [[17, 17, 17, 1, 4, 8], Strategy.Lazy],
    [[17, 17, 17, 1, 4, 8], Strategy.Lazy],
    [[17, 17, 17, 2, 4, 8], Strategy.Lazy],
    [[17, 17, 17, 3, 4, 8], Strategy.Lazy],
    [[17, 17, 17, 3, 4, 8], Strategy.Lazy2],
    [[17, 17, 17, 6, 4, 12], Strategy.Lazy2],
    [[17, 17, 17, 4, 3, 12], Strategy.TreeLazy2],
    [[17, 17, 17, 4, 3, 16], Strategy.Ultra],
    [[17, 17, 17, 4, 3, 32], Strategy.Ultra],
    [[17, 17, 17, 5, 3, 64], Strategy.Ultra],
    [[17, 17, 17, 5, 3, 128], Strategy.Ultra],
    [[17, 17, 17, 5, 3, 128], Strategy.Ultra2],
    [[17, 17, 17, 7, 3, 0x100], Strategy.Ultra2],
    [[17, 17, 17, 7, 3, 0x100], Strategy.Ultra2],
    [[17, 17, 17, 8, 3, 0x200], Strategy.Ultra2],
    [[17, 17, 17, 8, 3, 999], Strategy.Ultra2],
  ],
  [
    [[14, 12, 13, 1, 5, 1], Strategy.Fast],
    [[14, 14, 15, 1, 5, 0], Strategy.Fast],
    [[14, 14, 15, 1, 4, 0], Strategy.Fast],
    [[14, 14, 15, 2, 4, 0], Strategy.DoubleFast],
    [[14, 14, 14, 1, 4, 2], Strategy.Greedy],
    [[14, 14, 14, 1, 4, 4], Strategy.Lazy],
    [[14, 14, 14, 1, 4, 8], Strategy.Lazy],
    [[14, 14, 14, 1, 4, 8], Strategy.Lazy],
    [[14, 14, 14, 1, 4, 8], Strategy.Lazy],
    [[14, 14, 14, 1, 4, 8], Strategy.Lazy],
    [[14, 14, 14, 3, 4, 8], Strategy.Lazy],
    [[14, 14, 14, 5, 4, 12], Strategy.Lazy2],
    [[14, 14, 14, 4, 3, 24], Strategy.TreeLazy2],
    [[14, 14, 14, 3, 3, 32], Strategy.Optimal],
    [[14, 14, 14, 2, 3, 32], Strategy.Ultra],
    [[14, 14, 14, 3, 3, 64], Strategy.Ultra],
    [[14, 14, 14, 4, 3, 64], Strategy.Ultra],
    [[14, 14, 14, 5, 3, 128], Strategy.Ultra],
    [[14, 14, 14, 5, 3, 0x100], Strategy.Ultra],
    [[14, 14, 14, 5, 3, 0x100], Strategy.Ultra2],
    [[14, 14, 14, 5, 3, 0x200], Strategy.Ultra2],
    [[14, 14, 14, 5, 3, 0x200], Strategy.Ultra2],
    [[14, 14, 14, 5, 3, 999], Strategy.Ultra2],
  ],
];

export const SHORTEST: [u8, u8] = [3, 0];

/** `-log2(index / 256) * 256` */
export function INVERSE_PROBABILITY_LOG(): Lasting<u16[]> {
  "use inline";
  return madeINVERSE_PROBABILITY_LOG ?? makeINVERSE_PROBABILITY_LOG();
}

let madeINVERSE_PROBABILITY_LOG: ForAll<Lasting<u16[]> | null> = null;
function makeINVERSE_PROBABILITY_LOG(): Lasting<u16[]> {
  "use cold";
  return (madeINVERSE_PROBABILITY_LOG = [
    0, 0x800, 1792, 1642, 0x600, 1453, 1386, 1329, 0x500, 1236, 1197, 1162, 1130, 1100, 1073, 1047, 0x400, 1001, 980, 960, 941, 923, 906,
    889, 874, 859, 844, 830, 817, 804, 791, 779, 0x300, 756, 745, 734, 724, 714, 704, 694, 685, 676, 667, 658, 650, 642, 633, 626, 618, 610,
    603, 595, 588, 581, 574, 567, 561, 554, 548, 542, 535, 529, 523, 517, 0x200, 506, 500, 495, 489, 484, 478, 473, 468, 463, 458, 453, 448,
    443, 438, 434, 429, 424, 420, 415, 411, 407, 402, 398, 394, 390, 386, 382, 377, 373, 370, 366, 362, 358, 354, 350, 347, 343, 339, 336,
    332, 329, 325, 322, 318, 315, 311, 308, 305, 302, 298, 295, 292, 289, 286, 282, 279, 276, 273, 270, 267, 0x108, 261, 0x102, 0x100, 253,
    250, 247, 244, 241, 239, 236, 233, 230, 228, 225, 222, 220, 217, 215, 212, 209, 207, 204, 202, 199, 197, 194, 192, 190, 187, 185, 182,
    180, 178, 175, 173, 171, 168, 166, 164, 162, 159, 157, 155, 153, 151, 149, 146, 144, 142, 140, 138, 136, 134, 132, 130, 128, 126, 123,
    121, 119, 117, 115, 114, 112, 110, 108, 106, 104, 102, 100, 98, 96, 94, 93, 91, 89, 87, 85, 83, 82, 80, 78, 76, 74, 73, 71, 69, 67, 66,
    64, 62, 61, 59, 57, 55, 54, 52, 50, 49, 47, 46, 44, 42, 41, 39, 37, 36, 34, 33, 31, 30, 28, 26, 25, 23, 22, 20, 19, 17, 16, 14, 13, 11,
    10, 8, 7, 5, 4, 2, 1,
  ]);
}

/** What is above the first rung for the optimal parsers, by the log of the search from 1 on. */
export function ABOVE_FIXED(): Lasting<Lasting<[u8, u8][]>[]> {
  "use inline";
  return madeABOVE_FIXED ?? makeABOVE_FIXED();
}

let madeABOVE_FIXED: ForAll<Lasting<Lasting<[u8, u8][]>[]> | null> = null;
function makeABOVE_FIXED(): Lasting<Lasting<[u8, u8][]>[]> {
  "use cold";
  return (madeABOVE_FIXED = [
    [[16, 2]],
    [[8, 1]],
    [
      [8, 1],
      [16, 2],
    ],
    [
      [6, 1],
      [9, 1],
      [16, 2],
    ],
    [
      [7, 0],
      [12, 1],
      [24, 2],
    ],
    [
      [8, 0],
      [11, 1],
      [16, 1],
      [32, 2],
    ],
    [
      [7, 0],
      [11, 0],
      [16, 1],
      [32, 2],
    ],
    [
      [7, 0],
      [11, 0],
      [16, 1],
      [22, 1],
      [32, 2],
      [48, 2],
      [64, 3],
      [96, 3],
    ],
    [
      [6, 0],
      [8, 0],
      [11, 0],
      [15, 1],
      [20, 1],
      [28, 2],
      [40, 2],
      [60, 2],
      [96, 3],
    ],
  ]);
}
