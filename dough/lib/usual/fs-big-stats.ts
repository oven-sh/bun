import { $bigOfSignedWord, $bigOfWord } from "./bigint.ts";
import { Stats } from "./node-fs.ts";

class BigIntStats {
  dev: bigint;
  ino: bigint;
  mode: bigint;
  nlink: bigint;
  uid: bigint;
  gid: bigint;
  rdev: bigint;
  size: bigint;
  blksize: bigint;
  blocks: bigint;
  atimeMs: bigint;
  mtimeMs: bigint;
  ctimeMs: bigint;
  birthtimeMs: bigint;
  atimeNs: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
  birthtimeNs: bigint;
  private readonly $small: Stats;

  constructor(d: BigInt64Array) {
    const small = new Stats(d), ms = (at: int): bigint => $bigOfSignedWord(d[at] * 1000n + (d[at + 1] & 0xffffffffn) / 1000000n);
    const ns = (at: int): bigint => $bigOfSignedWord(d[at]) * BigInt(1e9) + $bigOfSignedWord(d[at + 1] & 0xffffffffn);
    this.$small = small;
    this.dev = BigInt(small.dev);
    this.ino = $bigOfWord(wrapU64(d[4]));
    this.mode = BigInt(small.mode);
    this.nlink = BigInt(small.nlink);
    this.uid = BigInt(small.uid);
    this.gid = BigInt(small.gid);
    this.rdev = BigInt(small.rdev);
    this.size = $bigOfSignedWord(d[5]);
    this.blksize = BigInt(small.blksize);
    this.blocks = $bigOfSignedWord(d[6]);
    this.atimeMs = ms(8);
    this.mtimeMs = ms(14);
    this.ctimeMs = ms(12);
    this.birthtimeMs = ms(10);
    this.atimeNs = ns(8);
    this.mtimeNs = ns(14);
    this.ctimeNs = ns(12);
    this.birthtimeNs = ns(10);
  }

  get atime() {
    return this.$small.atime;
  }

  get mtime() {
    return this.$small.mtime;
  }

  get ctime() {
    return this.$small.ctime;
  }

  get birthtime() {
    return this.$small.birthtime;
  }

  isBlockDevice(): boolean {
    return this.$small.isBlockDevice();
  }

  isCharacterDevice(): boolean {
    return this.$small.isCharacterDevice();
  }

  isDirectory(): boolean {
    return this.$small.isDirectory();
  }

  isFIFO(): boolean {
    return this.$small.isFIFO();
  }

  isFile(): boolean {
    return this.$small.isFile();
  }

  isSocket(): boolean {
    return this.$small.isSocket();
  }

  isSymbolicLink(): boolean {
    return this.$small.isSymbolicLink();
  }

  $eachOwn(visit): void {
    const { dev, ino, mode, nlink, uid, gid, rdev, size, blksize, blocks, atimeMs, mtimeMs, ctimeMs, birthtimeMs, atimeNs, mtimeNs, ctimeNs, birthtimeNs } = this;
    const all = [dev, ino, mode, nlink, uid, gid, rdev, size, blksize, blocks, atimeMs, mtimeMs, ctimeMs, birthtimeMs, atimeNs, mtimeNs, ctimeNs, birthtimeNs];
    "dev ino mode nlink uid gid rdev size blksize blocks atimeMs mtimeMs ctimeMs birthtimeMs atimeNs mtimeNs ctimeNs birthtimeNs".split(" ").forEach((key, i) => void visit(key, all[i]));
    this.$small.$eachDate(visit);
  }

  $forJson(): never {
    throw new TypeError("JSON.stringify cannot serialize BigInt.");
  }

  $show(p): void {
    this.$small.$showAs(p, this, "BigIntStats");
  }
}

export function $bigStats(d: BigInt64Array): BigIntStats {
  return new BigIntStats(d);
}
