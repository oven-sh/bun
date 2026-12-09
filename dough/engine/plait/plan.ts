"use dough";
// The list of stitches, and where values are while they run.
import { K, SHIFT_OF_HELD, Type } from "./cases.ts";
import { Term, terms } from "./draft.ts";
import { fits, g, isCalm, isClean, isSpread, isStaged, isTold, join, keptForm, long, N, Pool, quickForm, Rep, roomIn, TOLD, Unfit } from "./graph.ts";
import { FAR, Life } from "./life.ts";

export const enum Word {
  Place = 4,
  Next,
  Target,
  Again,
  Count,
}
export const ASIDE = 1 << 30;
export const ROW = 0xffff;
// Places: eight registers for words, eight for floats, and the frame.
export const FLOATS = 8;
export const FRAME = 16;
export const PLACES = 128;
export const MOST_SLOTS = 110;
export const NOWHERE = -1;

/** By so many nodes, if another is to make way. */
const SOONER = 4;

/** By value: its register, and its place in the frame. */
const registers = new Int8Array(g.MOST);
const homes = new Int8Array(g.MOST);
const preferences = new Int8Array(g.MOST);
const sewnAt = new Int32Array(2 * g.MOST);

export class Plan {
  words: Gc<Uint32Array> = new Uint32Array(1 << 12);
  /** By stitch: the block to which it belongs. */
  readonly keys = new Pool();
  count: u32 = 0;
  key: i32 = 0;
  isAside = false;
  /** One more than the number of the state that the next stitch declares, or 0. */
  declares: u32 = 0;
  /** The first of a list of words that lead to the next stitch. */
  loose: i32 = 0;
  private readonly ends = new Pool();
  readonly life = new Life();
  /** By place: what is there, and what it is known to be. */
  readonly holds: Inline<Int32Array, 128> = new Int32Array(PLACES);
  readonly types: Inline<Uint16Array, 128> = new Uint16Array(PLACES);
  private readonly takenUntil: Gc<i32[]> = [];
  private readonly spares: Gc<int[]> = [NOWHERE, NOWHERE];
  /** `holds` and `types` as they are to be somewhere else: how many places, and a word for each. */
  private readonly saved = new Pool();
  /** The one that says what is so now, or 0. */
  private current: i32 = 0;
  /** Of the current node. */
  at: i32 = 0;
  locked = 0;
  /** A bit for each register in which a loop wants something. */
  isPromised = 0;

  /** See `Sewn`. By such a number: one more than its place among the constants. */
  readonly wanted = new Pool();

  get register(): View<Int8Array> {
    return registers;
  }

  get home(): View<Int8Array> {
    return homes;
  }

  get preferred(): View<Int8Array> {
    return preferences;
  }

  sewIn(v: i32, isReal: boolean): int {
    const it = 2 * v + (isReal ? 1 : 0);
    sewnAt[it] ||= terms.all[Term.Sewn] + this.wanted.push(it) + 1;
    if (sewnAt[it] > 1 << SHIFT_OF_HELD) throw new Unfit("too many constants");
    return sewnAt[it] - 1;
  }

  begin(): void {
    sewnAt.fill(0, 0, g.count * 2);
    this.wanted.size = 0;
    this.register.fill(NOWHERE, 0, g.count);
    this.home.fill(NOWHERE, 0, g.count);
    this.preferred.fill(NOWHERE, 0, g.count);
    this.spares.fill(NOWHERE);
    this.holds.fill(0);
    this.types.fill(0);
    this.takenUntil.length = this.count = this.declares = this.locked = this.loose = this.key = this.at = this.current = 0;
    this.saved.size = this.ends.size = 1;
    this.keys.size = 0;
    this.isAside = this.mindsSpread = this.mindsTold = false;
    this.life.find();
  }

  get slots(): int {
    return this.takenUntil.length;
  }

  /** `form`: one more than the number of the stencil. */
  stitch(form: int, a: int = 0, b: int = 0, c: int = 0, d: int = 0, x: int = 0, y: int = 0, z: int = 0): u32 {
    if (form === 0) throw new Unfit("no stencil");
    if (this.mindsSpread && isCalm.at(form - 1) === 0) this.needsNoSpread();
    const at = this.count * Word.Count;
    if (at + Word.Count > this.words.length) {
      const more: Gc<Uint32Array> = new Uint32Array(at * 2);
      more.set(this.words);
      this.words = more;
    }
    const words = this.words;
    words[at] = ((form - 1) | (a << 16)) >>> 0;
    words[at + 1] = (b | (c << 16)) >>> 0;
    words[at + 2] = (d | (x << 16)) >>> 0;
    words[at + 3] = (y | (z << 16)) >>> 0;
    words[at + Word.Place] = (this.declares | (this.isAside ? ASIDE : 0)) >>> 0;
    words[at + Word.Next] = words[at + Word.Target] = words[at + Word.Again] = 0;
    this.declares = 0;
    this.keys.push(this.key);
    this.tie(this.count);
    this.loose = this.end(this.count, Word.Next);
    return this.count++;
  }

  /** Not where it does not come back. */
  mindsSpread = false;

  private needsNoSpread(): void {
    for (let p = 0; p < FRAME + this.slots; p++) if (isSpread(this.types[p]) && this.isNeeded(p, this.at)) throw new Unfit("what is spread is lost");
  }

  plain(which: K, a: int = 0, b: int = 0): u32 {
    return this.stitch(quickForm(which, 0, false), a, b);
  }

  /** In front of `others`. */
  end(from: u32, how: Word, others: i32 = 0): i32 {
    const at = this.ends.take(2);
    this.ends.all[at] = (from * Word.Count + how) | 0;
    this.ends.all[at + 1] = others;
    return at;
  }

  both(some: i32, others: i32): i32 {
    if (some === 0) return others;
    let last = some;
    while (this.ends.all[last + 1] !== 0) last = this.ends.all[last + 1];
    this.ends.all[last + 1] = others;
    return some;
  }

  tie(to: u32): void {
    for (let at = this.loose; at !== 0; at = this.ends.all[at + 1]) this.words[this.ends.all[at]] = to;
    this.loose = 0;
  }

  // ── places ──

  put(place: int, v: i32, type: int): void {
    if (place < FRAME && this.holds[place] !== 0 && this.register[this.holds[place]] === place) this.register[this.holds[place]] = NOWHERE;
    this.holds[place] = v;
    this.types[place] = place >= FRAME && g.isShort(v) ? Type.Raw : type;
    this.current = 0;
    if (place < FRAME && v !== 0) this.register[v] = place;
  }

  private newSlot(until: i32): int {
    let slot = this.takenUntil.findIndex(it => it < this.at);
    if (slot < 0) slot = this.takenUntil.push(0) - 1;
    if (slot >= MOST_SLOTS) throw new Unfit("too many values");
    this.takenUntil[slot] = until;
    return FRAME + slot;
  }

  /** It is only used while values change places. */
  private spare(which: int): int {
    if (this.spares[which] === NOWHERE) this.spares[which] = FRAME + this.takenUntil.push(FAR) - 1;
    if (this.slots > MOST_SLOTS) throw new Unfit("too many values");
    return this.spares[which];
  }

  homeOf(v: i32): int {
    if (this.home[v] === NOWHERE) this.home[v] = this.newSlot(Math.max(this.life.end[v], this.at));
    return this.home[v];
  }

  isAtHome(v: i32): boolean {
    return this.home[v] !== NOWHERE && this.holds[this.home[v]] === v;
  }

  /** Where it is, and best known. */
  find(v: i32): int {
    if (this.register[v] !== NOWHERE) return this.register[v];
    if (!this.isAtHome(v)) throw new Unfit(`a value is lost: v${v} at ${this.at}`);
    return this.home[v];
  }

  copy(to: int, from: int): void {
    if (to >= FRAME) this.plain(from >= FRAME ? K.Copy : from >= FLOATS ? K.KeepFloat : K.Keep, to - FRAME, from >= FRAME ? from - FRAME : from & 7);
    else if (from >= FRAME) this.plain(to >= FLOATS ? K.FetchFloat : K.Fetch, to & 7, from - FRAME);
    else this.plain(to >= FLOATS ? K.MoveFloat : K.Move, to & 7, from & 7);
  }

  /** Returns the type that it has there. */
  carry(v: i32, to: int, from: int): int {
    if (to >= FLOATS || !g.isShort(v)) return this.copy(to, from), this.types[from];
    if (from < FRAME) this.stitch(quickForm(K.Clean, to === from ? 2 : 0, false), to, from);
    else this.stitch(keptForm(K.Clean, 0, false, false, 2), to, from - FRAME);
    return Type.Int;
  }

  /** So that the register can be done without. */
  keep(r: int): void {
    const v = this.holds[r];
    if (this.isAtHome(v) && (g.isShort(v) || ((this.types[this.home[v]] ^ this.types[r]) & 63) === 0)) return;
    this.copy(this.homeOf(v), r);
    this.put(this.home[v], v, this.types[r]);
  }

  isNeeded(r: int, after: i32): boolean {
    return this.holds[r] !== 0 && !g.isConstant(this.holds[r]) && this.life.isNeededAfter(this.holds[r], after);
  }

  /** Beyond the current node, which needs so many more. */
  isWorthARegister(v: i32, others: int): boolean {
    const [first, next] = [g.isFloat(v) ? FLOATS : 0, this.life.nextWanted(v, this.at + 1)];
    if (next > this.life.end[v] || this.life.isBusyUntil(next, this.at, g.isFloat(v))) return false;
    let free = 0;
    for (let r = first; r < first + 8; r++) {
      if (((this.locked >> r) & 1) !== 0) continue;
      if (!this.isNeeded(r, this.at - 1) || (this.isAtHome(this.holds[r]) && this.life.nextWanted(this.holds[r], this.at) > next + SOONER)) free++;
    }
    return free > others;
  }

  /** An empty register. */
  take(isFloat: boolean, preferred: int): int {
    const first = isFloat ? FLOATS : 0;
    const isFree = (r: int): boolean => ((this.locked >> r) & 1) === 0 && !this.isNeeded(r, this.at - 1);
    let [best, most] = [NOWHERE, -1];
    if (preferred !== NOWHERE && preferred >> 3 === first >> 3 && isFree(preferred) && !g.isConstant(this.holds[preferred])) best = preferred;
    for (let r = first + 7; r >= first && best === NOWHERE; r--) if (((this.isPromised >> r) & 1) === 0 && isFree(r) && !g.isConstant(this.holds[r])) best = r;
    for (let r = first + 7; r >= first && best === NOWHERE; r--) if (isFree(r) && !g.isConstant(this.holds[r])) best = r;
    if (best === NOWHERE) {
      for (let r = first; r < first + 8; r++) {
        const v = this.holds[r];
        const distance = ((this.locked >> r) & 1) !== 0 ? -1 : (this.life.nextWanted(v, this.at) - this.at + 1) * (g.isConstant(v) ? 3 : this.isAtHome(v) ? 4 : 1);
        if (distance > most) [best, most] = [r, distance];
      }
      if (!g.isConstant(this.holds[best])) this.keep(best);
    }
    this.put(best, 0, Type.Raw);
    return best;
  }

  /** Returns its type. */
  materialize(v: i32, r: int): int {
    const rep = g.rep[v];
    const sewn = (which: K, number: int): void => void this.stitch(quickForm(which, 0, false), r & 7, 0, 0, 0, number);
    if (g.unit[8 * v] === K.ZeroReal) this.plain(K.ZeroReal, r & 7);
    else if (rep === Rep.Real) sewn(K.Real, this.sewIn(v, true));
    else if (rep === Rep.Part) this.stitch(quickForm(K.Settled, 0, false), r, 0, 0, 0, g.unit[8 * v + 5], g.unit[8 * v + 6], g.unit[8 * v + 7]);
    else if (rep !== Rep.Value) {
      this.stitch(quickForm(K.Int, 0, false), r, 0, 0, 0, 0, g.unit[8 * v + 1], g.unit[8 * v + 2]);
      if (rep === Rep.Long) this.stitch(quickForm(g.unit[8 * v + 3] !== 0 ? K.IntToLong : K.UintToLong, 2, false), r, r);
    } else if (g.unit[8 * v] !== 0) this.plain(g.unit[8 * v] as K, r);
    else {
      const which = [Type.Loose, Type.Array, Type.Closure, Type.Text, Type.Scope, Type.Block, Type.Typed, Type.Plain, Type.Doubles].indexOf(g.type[v]);
      sewn(which < 0 ? K.Value : K.ThisLoose + which, this.sewIn(v, false));
    }
    return g.typeOfConstant(v);
  }

  /** In a register that stays as it is for the current node. */
  load(v: i32): int {
    let r: int = this.register[v];
    if (r === NOWHERE) {
      r = this.take(g.isFloat(v), this.preferred[v]);
      if (g.isConstant(v)) this.put(r, v, this.materialize(v, r));
      else this.put(r, v, this.carry(v, r, this.find(v)));
    }
    this.locked |= 1 << r;
    return r;
  }

  /** `to`: a free register to which it may move. Processors do that by renaming, unlike a move in place. */
  loadAs(v: i32, type: int, to: int = NOWHERE): int {
    const r = this.load(v);
    if (type !== Type.Int || isClean(this.types[r]) || !g.isShort(v)) return r;
    if (to === NOWHERE) return this.isKnownAs(r, this.carry(v, r, r)), r;
    const its = this.carry(v, to, r);
    this.put(r, 0, Type.Raw);
    this.put(to, v, its);
    this.locked = (this.locked & ~(1 << r)) | (1 << to);
    return to;
  }

  // ── from one arrangement to another ──

  /** With nothing anywhere. */
  blank(): i32 {
    const at = this.saved.take(1 + PLACES);
    this.saved.all.fill(0, at, at + 1 + PLACES);
    this.saved.all[at] = PLACES;
    return at;
  }

  want(state: i32, place: int, v: i32, type: int): void {
    this.saved.all[state + 1 + place] = (v << 14) | (place >= FRAME && g.isShort(v) ? Type.Raw : type);
  }

  valueIn(state: i32, place: int): i32 {
    return place < this.saved.all[state] ? this.saved.all[state + 1 + place] >> 14 : 0;
  }

  typeIn(state: i32, place: int): int {
    return place < this.saved.all[state] ? this.saved.all[state + 1 + place] & 0x3fff : Type.Raw;
  }

  save(): i32 {
    if (this.current !== 0) return this.current;
    const size = FRAME + this.slots;
    const at = this.saved.take(1 + size);
    this.saved.all[at] = size;
    for (let p = 0; p < size; p++) this.want(at, p, this.holds[p], this.types[p]);
    return (this.current = at);
  }

  restore(at: i32): void {
    if (at === this.current) return;
    for (let r = 0; r < FRAME; r++) this.register[this.holds[r]] = NOWHERE;
    for (let p = 0; p < FRAME + this.slots; p++) [this.holds[p], this.types[p]] = [this.valueIn(at, p), this.typeIn(at, p)];
    for (let r = 0; r < FRAME; r++) if (this.holds[r] !== 0) this.register[this.holds[r]] = r;
    this.current = at;
  }

  isKnownAs(r: int, type: int): void {
    this.types[r] = type;
    this.current = 0;
  }

  empty(from: int, to: int): void {
    for (let p = from; p < to; p++) this.put(p, 0, Type.Raw);
  }

  /** So that it asks for no more than can be had here. */
  weaken(state: i32, mayStore: boolean): void {
    for (let p = 0; p < FRAME + this.slots; p++) {
      const v = this.valueIn(state, p);
      if (v !== 0 && this.meant(v) !== v && !g.isShort(v)) this.want(state, p, v, this.commonTo(v, this.typeIn(state, p)));
      else if (v !== 0 && this.meant(v) !== v && this.holds[p] === this.meant(v) && !isClean(this.types[p])) this.want(state, p, v, Type.Raw);
      if (v === 0 || this.meant(v) !== v || g.isConstant(v)) continue;
      let isSpare = false;
      for (let r = 0; r < FRAME && p >= FRAME; r++) isSpare ||= this.valueIn(state, r) === v;
      if (isSpare && this.holds[p] !== v && !mayStore) this.want(state, p, 0, Type.Raw);
      else if (g.isShort(v) && this.holds[p] !== v) this.want(state, p, v, join(this.typeIn(state, p), Type.Int));
      else {
        const [was, common] = [this.typeIn(state, p), join(this.typeIn(state, p), this.types[isSpare && this.holds[p] === v ? p : this.find(v)])];
        this.want(state, p, v, mayStore && p < FRAME && isTold(was) && ((was ^ common) & 63) === 0 ? common | TOLD : common);
      }
    }
  }

  /** What `known` and what the phi gets on this way have in common */
  commonTo(phi: i32, known: int): int {
    const v = this.meant(phi);
    if (g.type[phi] !== Type.Plain || g.isConstant(v)) return g.type[phi];
    const common = join(known, this.types[this.find(v)]);
    return fits(common, Type.Plain) ? common : Type.Plain;
  }

  /** By phi: what it gets on the way that is being followed. */
  private readonly gets = new Map<i32, i32>();

  follow(from: i32, to: i32): void {
    if (this.gets.size > 0) this.gets.clear();
    this.life.eachGiven(from, to, (phi, v) => void this.gets.set(phi, v));
  }

  meant(v: i32): i32 {
    return g.op[v] === N.Phi ? (this.gets.get(v) ?? v) : v;
  }

  // What is still to be moved. What comes from nowhere is a constant.
  private readonly to: Gc<int[]> = [];
  private readonly from: Gc<int[]> = [];
  private readonly what: Gc<i32[]> = [];

  forgetMoves(): void {
    this.to.length = this.from.length = this.what.length = 0;
  }

  /** Returns the type that it has. */
  bring(v: i32, to: int): int {
    const from = g.isConstant(v) && this.register[v] === NOWHERE ? NOWHERE : this.find(v);
    if (from !== to) {
      this.to.push(to);
      this.from.push(from);
      this.what.push(v);
    }
    return from === NOWHERE ? g.typeOfConstant(v) : this.types[from];
  }

  /** A bit for each register whose upper half is still to become 0 */
  private unclean = 0;

  /** Gets to that arrangement. */
  reach(state: i32): void {
    let [isTaken, lacking, untold] = [0, 0, 0];
    this.forgetMoves();
    this.unclean = 0;
    for (let p = 0; p < FRAME + this.slots; p++) {
      if (this.valueIn(state, p) === 0) continue;
      const [v, type] = [this.meant(this.valueIn(state, p)), this.typeIn(state, p)];
      if (p < FRAME) isTaken |= 1 << p;
      if (this.holds[p] === v && fits(this.types[p], type)) continue;
      const has = this.bring(v, p);
      if (g.isShort(v) && !isClean(has) && type === Type.Int) this.unclean |= 1 << p;
      if (g.isShort(v) && !fits(type, Type.Value)) continue;
      if (!fits(has, p < FRAME && !isStaged(type) ? type & 63 : type)) throw new Unfit("a type does not fit");
      if (isStaged(has) && !isStaged(type) && (type & ~63) !== 0) throw new Unfit("a type does not fit");
      if (roomIn(has) < roomIn(type)) lacking |= 1 << p;
      if (isTold(type) && !isTold(has)) untold |= 1 << p;
    }
    this.move(isTaken);
    for (let r = 0; this.unclean >> r !== 0; r++) if (((this.unclean >> r) & 1) !== 0) this.stitch(quickForm(K.Clean, 2, false), r, r);
    for (let r = 0; lacking >> r !== 0; r++) if (((lacking >> r) & 1) !== 0) this.showRoom(r, this.typeIn(state, r));
    for (let r = 0; untold >> r !== 0; r++) if (((untold >> r) & 1) !== 0) this.tell(r, this.typeIn(state, r));
  }

  /** Something may be known to be told. */
  mindsTold = false;

  tell(r: int, known: int): void {
    const which = fits(known, Type.Plain) ? K.Tell : K.TellOfScope;
    const quick = this.stitch(quickForm(which, 0, false), r);
    const [after, wasAside] = [this.loose, this.isAside];
    this.isAside = this.mindsTold = true;
    this.loose = this.end(quick, Word.Again);
    this.stitch(long[which], r);
    [this.loose, this.isAside] = [this.both(this.loose, after), wasAside];
  }

  forgetTold(): void {
    for (let p = 0; this.mindsTold && p < FRAME + this.slots; p++) if (isTold(this.types[p])) this.isKnownAs(p, this.types[p] & ~TOLD);
  }

  /** `known`: what is then known of it. */
  showRoom(r: int, known: int): void {
    const which = fits(known, Type.Plain) ? K.RoomWithin : fits(known, Type.Scope) ? K.RoomOfScope : fits(known, Type.Slots) ? K.RoomOfSlots : K.RoomOfSaved;
    this.stitch(quickForm(which, 0, false), r, 0, 0, 0, roomIn(known) - 1);
  }

  /** All at once. `isTaken`: a bit for each register that has what is wanted afterwards. */
  move(isTaken: int): void {
    const [to, from, what] = [this.to, this.from, this.what];
    while (to.length > 0) {
      const i = to.findIndex(place => !from.includes(place));
      if (i < 0) {
        const k = from.findIndex(place => place !== NOWHERE);
        const [there, here] = [to[k], from[k]];
        const isSwap = there < FRAME && here < FRAME;
        const aside = isSwap ? here : this.spare(0);
        if (isSwap) this.plain(there >= FLOATS ? K.SwapFloats : K.Swap, there & 7, here & 7);
        else this.copy(aside, there);
        for (let n = 0; n < from.length; n++) from[n] = from[n] === there ? aside : isSwap && from[n] === here ? there : from[n];
        for (let n = to.length - 1; n >= 0; n--) if (to[n] === from[n]) for (const it of [to, from, what]) it.splice(n, 1);
        continue;
      }
      if (from[i] !== NOWHERE && to[i] < FLOATS) this.unclean &= ~(1 << to[i]);
      if (from[i] !== NOWHERE) this.carry(what[i], to[i], from[i]);
      else if (to[i] < FRAME) this.materialize(what[i], to[i]);
      else this.store(what[i], to[i], isTaken);
      for (const it of [to, from, what]) it.splice(i, 1);
    }
  }

  private store(constant: i32, to: int, isTaken: int): void {
    const first = g.isFloat(constant) ? FLOATS : 0;
    let r = first;
    while (r < first + 8 && (this.from.includes(r) || (((isTaken >> r) & 1) !== 0 && !this.to.includes(r)))) r++;
    const aside = r === first + 8 ? this.spare(1) : NOWHERE;
    if (aside !== NOWHERE) this.copy(aside, (r = first));
    this.materialize(constant, r);
    this.copy(to, r);
    if (aside !== NOWHERE) this.copy(r, aside);
  }
}
