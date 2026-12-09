"use dough";
// Jumps and tables of a braid.
import { ctz64 } from "dough";
import { ends, HALF, In, Is, NO_STENCIL_AT_ALL, Op, Spools, To, wideAt } from "./index.ts";

/** So many rows of a table are tried one after the other. */
const FEW_ROWS = 2;
/** In rows that have to be looked at once more, and so many for each time */
const MOST_REPEATED = 1 << 18;
const FOR_A_REPETITION = 64;
/** Instructions between the head of a loop and its table, a constant and the jump, or on the way back */
const NEAR = 12;

/** The jump that is taken if that one is not, with two registers the other way round. Or the same. */
function opposite(op: int): int {
  if (op >= Op.JEq32 && op <= Op.JLeU64) return op + [1, -1, 2, 2, -2, -2][(op - Op.JEq32) % 6];
  if (op >= Op.JEq32I && op <= Op.JGeU64I) return op + [1, -1, 6, 6, 2, 2, -2, -2, -6, -6][(op - Op.JEq32I) % 10];
  return op === Op.JAnd32I || op === Op.JZero ? op + 1 : op === Op.JNotAnd32I || op === Op.JNotZero ? op - 1 : op;
}

export abstract class Jumps extends Spools {
  /** By unit of the instruction at hand: the register that it names */
  protected readonly names = new Uint16Array(5);
  /** A jump on a condition that has been turned round: the next instruction is what it jumps to. */
  protected turned = -1;

  protected abstract instruction(i: int, pc: u32, op: int): void;
  /** As the instruction `i`, but another */
  protected abstract jumpIf(i: int, op: int, to: int): void;

  protected table(i: int, pc: u32): void {
    const flow = this.flow, s = flow.takes[i] === 0n ? -1 : this.spools[ctz64(flow.takes[i])], isHeld = s >= 0 && s < HALF;
    if (s >= HALF) this.storeAll(flow.takes[i]);
    const ways = new Map<int, int>(), count = flow.rows(pc), usual = flow.row(pc, count - 1), others: int[] = [];
    const wayBy = (k: int): int => {
      if (!ways.has(flow.row(pc, k))) ways.set(flow.row(pc, k), this.wayTo(flow.row(pc, k), i));
      return ways.get(flow.row(pc, k))!;
    };
    const look = (op: Op, k: int, way: int, again: int): void => {
      this.units.set([isHeld ? s : this.code[pc + 1], k & 0xffff, k >>> 16], 1);
      this.stitch(this.forms.stencil(op, isHeld ? In.Word : In.Window), pc, way, again);
    };
    for (let k = 0; k < count && others.length <= FEW_ROWS; k++) if (flow.row(pc, k) !== usual) others.push(k);
    if (others.length <= FEW_ROWS) {
      for (const k of others) look(Op.JEq32I, k, wayBy(k), 0);
      return this.goTo(usual, i);
    }
    for (let k = 0; k < count; k++) wayBy(k);
    look(Op.ByRow, 0, this.here + 4, wayBy(count - 1));
    this.rowsAt.set(i, this.main.length);
    for (let k = 0; k < count - 1; k++) this.main.push(NO_STENCIL_AT_ALL, 0, 0, 0, 0, wayBy(k) >>> 0, 0, 0);
  }

  protected jump(i: int): void {
    const flow = this.flow, head = flow.targets[i];
    if (head > i) return this.jumpAhead(i, head);
    const table = this.tableBehind(head), row = table < 0 || this.repeated >= MOST_REPEATED ? -1 : this.rowChosen(i, table);
    if (row < 0) return this.canRepeat(head) ? this.repeat(head) : this.goTo(head, i);
    const again = this.apart(() => {
      for (let s = 0; s < HALF; s++) if (this.now.held[s] >= 0) this.keepSmall(s, this.now.held[s]);
      this.goTo(head, i);
    }, this.structsKept);
    this.repeated += FOR_A_REPETITION;
    this.plain(Op.Look, flow.places[head], 0, again);
    for (let k = head + 1; k < table; k++) this.instruction(k, flow.places[k], this.code[flow.places[k]]);
    this.goTo(row, i);
  }

  /** By table: where its rows begin */
  private readonly rowsAt = new Map<int, int>();
  private repeated = 0;
  /** The first of the instructions that are taken out of turn, or 0 */
  private early = 0;

  private canRepeat(head: int): boolean {
    return this.repeated < MOST_REPEATED && this.rowsAt.has(this.tableBehind(head));
  }

  /** What the loop begins with is there once more. */
  private repeat(head: int): void {
    const table = this.tableBehind(head);
    this.conform(this.states[head]!, this.flow.live[head]);
    this.repeated += FOR_A_REPETITION + this.flow.rows(this.flow.places[table]);
    for (let at = (this.starts[head] >> 2) * 8; at < this.rowsAt.get(table)!; at++) this.main.push(this.main[at]);
  }

  /** The little that is done there on the way back to a table is done here. */
  private jumpAhead(i: int, to: int): void {
    const { code, flow } = this;
    let last = to;
    const isOnTheWay = (k: int): boolean => flow.kinds[k] === Is.Plain && flow.loopEnds[k + 1] === 0 && !ends(code[flow.places[k]]);
    while (last < to + NEAR && isOnTheWay(last) && (flow.targets[last] < 0 || flow.targets[last] > last)) last++;
    const [head, op] = [flow.targets[last], code[flow.places[last]]];
    if (head < 0 || head > i || !this.canRepeat(head) || (op !== Op.Jump && opposite(op) === op)) return this.goTo(to, i);
    this.early = to;
    for (let k = to; k <= last; k++) this.instruction(k, flow.places[k], code[flow.places[k]]);
    if (op !== Op.Jump && this.turned !== last) this.goTo(last + 1, last);
    this.early = 0;
  }

  /** Whether it has been */
  protected turnRound(i: int, op: int): boolean {
    const head = this.flow.targets[i], names = this.names;
    if (head < 0 || head > i || opposite(op) === op || !this.canRepeat(head)) return false;
    if (op <= Op.JLeU64) [names[1], names[2]] = [names[2], names[1]];
    this.jumpIf(i, opposite(op), i + 1);
    this.repeat(head);
    this.turned = i;
    return true;
  }

  protected goesOn(i: int): boolean {
    const op = this.code[this.flow.places[i]];
    return this.flow.kinds[i] === Is.Plain && this.flow.targets[i] < 0 && !ends(op) && this.states[i + 1] === null;
  }

  /** The table with which the loop begins, or -1 */
  private tableBehind(head: int): int {
    for (let k = head + 1; k <= head + NEAR; k++) {
      if (this.code[this.flow.places[k]] === Op.BrTable) return this.states[head + 1] === null ? k : -1;
      if (!this.goesOn(k)) return -1;
    }
    return -1;
  }

  /** Where the table leads who comes from `i`, if that is known, or -1 */
  private rowChosen(i: int, table: int): int {
    const { code, flow } = this, pc = flow.places[table];
    for (let k = flow.targets[i] + 1; k < table; k++) if ((flow.defs[k] & flow.takes[table]) !== 0n) return -1;
    for (let k = i - 1; k > table && k >= Math.max(i - NEAR, this.early) && this.goesOn(k); k--) {
      if ((flow.defs[k] & flow.takes[table]) === 0n) continue;
      if (code[flow.places[k]] !== Op.Const32) return -1;
      const row = flow.row(pc, Math.min(wideAt(code, flow.places[k] + 2) >>> 0, flow.rows(pc) - 1));
      return this.states[row] === null ? -1 : row;
    }
    return -1;
  }

  private goTo(to: int, i: int): void {
    this.conform(this.stateAt(to, i), this.flow.live[to]);
    let next = i + 1;
    while (next < to && this.states[next] === null && this.flow.loopEnds[next] === 0) next++;
    if (next !== to || this.early > 0) this.plain(Op.Jump, 0, to * 4 + To.Instruction);
  }
}
