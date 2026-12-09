"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, u64, wrapU64 } from "dough";
import { PostgresSQLQuery } from "../../ahead.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { Iter } from "../../model/alloc/collections/vec-deque/iter.ts";
import {
  AliasableBox,
  OfRefPtrPipelineStatementPostgresSqlStatementE,
  RefPtr,
  cellRefCountedDestroy_PipelineStatementPostgresSqlStatementErrorJsd0r0ym2,
  deref,
  newJsCell,
  refPtrFromAliasableBoxFn_PipelineStatementPostgresSqlStatementErrorJsd0r0ym,
} from "../../ptr/index.ts";
import type { Columns, PostgresSqlStatementError } from "../../sql-jsc/postgres/postgres-sqlstatement.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "./any-postgres-error.ts";

class ToRefCountOfStatement extends Ptr<u32> {
  constructor(private readonly it: Pinned<Statement>) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

export const MAX_PIPELINE_SIZE: usize = 0xffff;

const enum StateKind {
  /** `stored`: the server can have a statement of that name. */
  Unparsed,
  Parsing,
  Prepared,
  Failed,
}
type State =
  | { readonly kind: StateKind.Unparsed; readonly stored: boolean }
  | { readonly kind: StateKind.Parsing; readonly stored: boolean }
  | { readonly kind: StateKind.Prepared }
  | { readonly kind: StateKind.Failed; readonly value: PostgresSqlStatementError };

/** `E`: what it failed with. `C`: what the host makes of its columns. */
export class Statement implements Value {
  constructor(
    public refCount: u32,
    /** Empty: the unnamed statement, which no other request runs. */
    readonly name: Bytes,
    /** The type Parse declares for each parameter. 0 leaves it to the server. */
    readonly declared: Lasting<u32[]>,
    public described: Lasting<u32[]>,
    public state: State,
    readonly columns: Inline<Pinned<Columns>>,
  ) {}

  cellRefCountedRefCount(this: Pinned<Statement>): Aim<u32> {
    return new ToRefCountOfStatement(this);
  }

  static refCountRaw(self: Pinned<Statement> | null): Aim<u32> {
    return new ToRefCountOfStatement(self!);
  }

  static rcDeref(this_: Pinned<Statement> | null): void {
    "use inline";
    deref<Pinned<Statement>, typeof Statement>(this_, Statement, cellRefCountedDestroy_PipelineStatementPostgresSqlStatementErrorJsd0r0ym2);
  }

  static rcRef(this_: Pinned<Statement> | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  /** `id`: `null` is the unnamed statement. */
  static new(id: u64 | null, declared: Lasting<u32[]>, columns: Pinned<Columns>): Pinned<RefPtr<Pinned<Statement>>> {
    let name: Bytes | null;
    if (id !== null) {
      const buffer = pinned(Buf.ofText(`P${id}`));
      name = buffer.bytes();
    } else {
      name = null;
    }
    return RefPtr.new<Pinned<Statement>, typeof OfRefPtrPipelineStatementPostgresSqlStatementE, Pinned<AliasableBox<Pinned<Statement>>>>(
      new Statement(
        /* refCount */ 1,
        name ?? NOTHING,
        declared,
        /* described */ [],
        newJsCell<State>({ kind: StateKind.Unparsed, stored: false }),
        columns.moved(),
      ),
      OfRefPtrPipelineStatementPostgresSqlStatementE,
      AliasableBox.from,
      refPtrFromAliasableBoxFn_PipelineStatementPostgresSqlStatementErrorJsd0r0ym,
    );
  }

  isNamed(this: Pinned<Statement>): boolean {
    return this.name.length !== 0;
  }

  isUnparsed(this: Pinned<Statement>): boolean {
    "use inline";
    if (this.state.kind === StateKind.Unparsed) return true;
    return false;
  }

  failure(this: Pinned<Statement>): PostgresSqlStatementError | null {
    "use inline";
    const state = this.state;
    if (state.kind === StateKind.Failed) return state.value;
    return null;
  }

  /** The requests that wait for the statement get the same answer. */
  fail(this: Pinned<Statement>, error: PostgresSqlStatementError): void {
    "use inline";
    const state: State = { kind: StateKind.Failed, value: error };
    this.state = state;
  }

  /** Each type is the one Parse declared, or the one the server chose where Parse declared none. */
  accepts(this: Pinned<Statement>, types: Lasting<(u32 | null)[]>): boolean {
    if (types.length !== this.declared.length) return false;
    const all = this.declared;
    const count = Math.min(types.length, all.length);
    let found: boolean = true;
    for (let item = 0; item < count; item++) {
      const wanted = types[item];
      const declared = all[item];
      if (wanted !== null) {
        let holds = wanted === declared;
        if (!holds) {
          holds = declared === 0;
          if (holds) {
            const described = this.getDescribed();
            holds = item < described.length && described[item] === wanted;
          }
        }
        if (!holds) {
          found = false;
          break;
        }
      }
    }
    return found;
  }

  getDescribed(this: Pinned<Statement>): Lasting<u32[]> {
    return this.described;
  }

  takeDescribed(this: Pinned<Statement>): Lasting<u32[]> {
    "use inline";
    const described: Lasting<u32[]> = [];
    const old = this.described;
    this.described = described;
    return old;
  }

  /** The server's types once it has described the statement, until then the declared ones. */
  parameterTypes(this: Pinned<Statement>): Lasting<u32[]> {
    "use inline";
    const described = this.getDescribed();
    if (described.length === 0) return this.declared;
    return described;
  }
}

export const enum ProtocolKind {
  Simple,
  Extended,
}
export type Protocol = { readonly kind: ProtocolKind.Simple } | { readonly kind: ProtocolKind.Extended; readonly describeFirst: boolean };

/** `describing`: the batch has a Describe that is not answered yet. */
const enum StageKind {
  Queued,
  /** Its Bind goes out after the next ReadyForQuery. */
  Preparing,
  /** Nothing of the statement has run. */
  Binding,
  Running,
  /** It has a result, and the next ReadyForQuery ends it. */
  Answered,
}
type Stage =
  | { readonly kind: StageKind.Queued }
  | { readonly kind: StageKind.Preparing; readonly describing: boolean }
  | { readonly kind: StageKind.Binding; readonly describing: boolean }
  | { readonly kind: StageKind.Running }
  | { readonly kind: StageKind.Answered };

const enum ReplyKind {
  Deliver,
  /** A CancelRequest is on its way: the server's answer settles it. */
  Cancelling,
  /** `cancel()` was called and no CancelRequest could be sent for it so far. */
  OwesCancel,
  /** The host keeps the server's error: user code hears of it as it hears of a result. */
  FailAtReady,
  /** User code has seen it rejected. */
  Skip,
}
type Reply =
  | { readonly kind: ReplyKind.Deliver }
  | { readonly kind: ReplyKind.Cancelling }
  | { readonly kind: ReplyKind.OwesCancel; readonly rejected: boolean }
  | { readonly kind: ReplyKind.FailAtReady }
  | { readonly kind: ReplyKind.Skip };

/** Names a request of a `Pipeline`. Only `push` makes one, each greater than the last, so the queue is sorted. */
export type Turn = u64;

export class Entry implements Value {
  constructor(
    readonly turn: Turn,
    readonly request: Inline<Pinned<RefPtr<PostgresSQLQuery>>>,
    readonly statement: Inline<Pinned<RefPtr<Pinned<Statement>>>>,
    readonly protocol: Protocol,
    public stage: Stage,
    public reply: Reply,
    /** The server refused its Bind because the named statement was lost or stale. */
    public retried: boolean,
  ) {}

  keepsError(this: Pinned<Entry>): boolean {
    "use inline";
    if (this.reply.kind === ReplyKind.FailAtReady) return true;
    return false;
  }

  isCancelling(this: Pinned<Entry>): boolean {
    "use inline";
    if (this.reply.kind === ReplyKind.Cancelling) return true;
    return false;
  }

  isSimple(this: Pinned<Entry>): boolean {
    "use inline";
    if (this.protocol.kind === ProtocolKind.Simple) return true;
    return false;
  }

  /** Its response is skipped until ReadyForQuery. */
  isRejected(this: Pinned<Entry>): boolean {
    "use inline";
    const reply = this.reply;
    if ((reply.kind === ReplyKind.OwesCancel && reply.rejected) || reply.kind === ReplyKind.FailAtReady || reply.kind === ReplyKind.Skip)
      return true;
    return false;
  }

  /** Lets go of the statement, which the host's cache evicts only when nothing holds it. */
  intoRequest(this: Pinned<Entry>): Pinned<RefPtr<PostgresSQLQuery>> {
    "use inline";
    let pipelineEntryPartLives = true;
    try {
      pipelineEntryPartLives = false;
      return this.request;
    } finally {
      if (pipelineEntryPartLives) this.request.drop(PostgresSQLQuery);
      this.statement.drop(Statement);
    }
  }

  owesCancel(this: Pinned<Entry>): boolean {
    "use inline";
    if (this.reply.kind === ReplyKind.OwesCancel) return true;
    return false;
  }
}

export const enum StepKind {
  Query,
  /** `close`: the name is taken. `bind`: in the same batch. */
  Parse,
  Bind,
}
export type Step =
  | { readonly kind: StepKind.Query }
  | { readonly kind: StepKind.Parse; readonly close: boolean; readonly bind: boolean }
  | { readonly kind: StepKind.Bind };

export const enum ErrorKind {
  Canceled,
  StaleStatement,
  Other,
}

export const enum OnErrorKind {
  /** The head keeps its place: nothing is written until its ReadyForQuery, then it. */
  Retry,
  Fail,
}
export type OnError =
  | { readonly kind: OnErrorKind.Retry; readonly cancelled: boolean }
  | { readonly kind: OnErrorKind.Fail; readonly keepError: boolean; readonly cached: Cached };

/** What becomes of a statement in the host's cache. */
export const enum Cached {
  Keep,
  Forget,
  /** The server has it. */
  Close,
}

export const enum OnCancelKind {
  Unqueued,
  /** `mayRun`: its Bind or its Query is written. */
  InFlight,
}
export type OnCancel =
  | { readonly kind: OnCancelKind.Unqueued; readonly value: Pinned<Entry> }
  | { readonly kind: OnCancelKind.InFlight; readonly mayRun: boolean };

export class Pipeline implements Value {
  constructor(
    readonly queue: Inline<Pinned<VecDeque<Pinned<Entry>>>>,
    public pushed: u64,
    /** How many have their Bind or their Query written: the front of `queue`. */
    public written: usize,
    readonly pipelining: boolean,
    /** From a Parse to its answer. After an error, to the ReadyForQuery. */
    public parsing: boolean,
    /** A CancelRequest can still arrive, so nothing it could stop is written. */
    public cancelInFlight: boolean,
    /** Of the last ReadyForQuery. */
    public transactionStatus: u8,
  ) {}

  moved(): Pipeline {
    return new Pipeline(
      this.queue.moved(),
      this.pushed,
      this.written,
      this.pipelining,
      this.parsing,
      this.cancelInFlight,
      this.transactionStatus,
    );
  }

  static new(pipelining: boolean): Pinned<Pipeline> {
    "use inline";
    return new Pipeline(
      /* queue */ VecDeque.default(),
      /* pushed */ 0n,
      /* written */ 0,
      pipelining,
      /* parsing */ false,
      /* cancelInFlight */ false,
      /* transactionStatus */ ch("I"),
    );
  }

  push(
    this: Pinned<Pipeline>,
    request: Pinned<RefPtr<PostgresSQLQuery>>,
    statement: Pinned<RefPtr<Pinned<Statement>>>,
    protocol: Protocol,
  ): Turn {
    let requestLives = true;
    try {
      let statementLives = true;
      try {
        if (protocol.kind === ProtocolKind.Simple) {
          // The Query message stands for its Parse.
          const state: State = { kind: StateKind.Parsing, stored: false };
          statement.value.state = state;
        }
        const turn = this.pushed;
        this.pushed = wrapU64(this.pushed + 1n);
        requestLives = false;
        statementLives = false;
        this.queue.pushBack(
          new Entry(
            turn,
            request.moved(),
            statement.moved(),
            protocol,
            { kind: StageKind.Queued },
            { kind: ReplyKind.Deliver },
            /* retried */ false,
          ),
        );
        return turn;
      } finally {
        if (statementLives) statement.drop(Statement);
      }
    } finally {
      if (requestLives) request.drop(PostgresSQLQuery);
    }
  }

  pop(this: Pinned<Pipeline>): Pinned<Entry> | null {
    "use inline";
    this.written = Math.max(this.written - 1, 0);
    return this.queue.popFrontEntry();
  }

  head(this: Pinned<Pipeline>): Pinned<Entry> {
    "use inline";
    const at = this.queue.head;
    if (at >= this.queue.all.length) throw new ThrownAnyPostgresError(AnyPostgresError.ExpectedRequest);
    return this.queue.all.room[at];
  }

  headMut(this: Pinned<Pipeline>): Pinned<Entry> {
    const at = this.queue.head;
    const head = at < this.queue.all.length ? this.queue.all.room[at] : null;
    if (head === null) throw new ThrownAnyPostgresError(AnyPostgresError.ExpectedRequest);
    return head;
  }

  isEmpty(this: Pinned<Pipeline>): boolean {
    return this.queue.all.length === this.queue.head;
  }

  isBusy(this: Pinned<Pipeline>): boolean {
    return !this.isEmpty() || this.cancelInFlight;
  }

  hasWritten(this: Pinned<Pipeline>): boolean {
    return this.written !== 0;
  }

  /** Also while a request that user code has seen rejected can still change it. */
  inTransaction(this: Pinned<Pipeline>): boolean {
    if (this.transactionStatus !== ch("I")) return true;
    const result = caught(() => this.head(), ThrownAnyPostgresError);
    return !(result instanceof ThrownAnyPostgresError) && result.isRejected();
  }

  /** `null`: it has left the queue. */
  find(this: Pinned<Pipeline>, turn: Turn): [usize, Pinned<Entry>] | null {
    const from = this.queue.head;
    const position = partitionPoint(this.queue.all.room, from, this.queue.all.length, it => it.turn < turn);
    const at = this.queue.head + position;
    if (!(at < this.queue.all.length && this.queue.all.room[at].turn === turn)) return null;
    const entry = this.queue.all.room[at];
    return [position, entry];
  }

  /** `null`: it has left the queue, or user code has seen it rejected. */
  live(this: Pinned<Pipeline>, turn: Turn): Pinned<RefPtr<PostgresSQLQuery>> | null {
    const entry2 = this.find(turn);
    if (entry2 === null) return null;
    const entry = entry2[1];
    return !entry.isRejected() ? entry.request : null;
  }

  /** What the backend is at work on. */
  running(this: Pinned<Pipeline>, turn: Turn): Pinned<Entry> | null {
    const at = this.queue.head;
    const head = at < this.queue.all.length ? this.queue.all.room[at] : null;
    const entry = head !== null ? (head.turn === turn && head.stage.kind !== StageKind.Queued ? head : null) : null;
    return entry;
  }

  /** `null` too while a CancelRequest that is owed or on its way could stop it by mistake. */
  unwritten(this: Pinned<Pipeline>): Pinned<Entry> | null {
    const last: usize | null = this.written >= 1 ? this.written - 1 : null;
    let last2: Pinned<Entry> | null;
    if (last !== null) {
      const at = this.queue.head + last;
      last2 = at < this.queue.all.length ? this.queue.all.room[at] : null;
    } else {
      last2 = null;
    }
    if (this.cancelInFlight || (last2 !== null && last2.owesCancel())) return null;
    const at = this.written;
    const at2 = this.queue.head + at;
    if (at2 >= this.queue.all.length) return null;
    const next = this.queue.all.room[at2];
    return next.stage.kind === StageKind.Queued ? next : null;
  }

  /** `null`: the first unwritten request has to wait, and nothing is written past it. No step: it is never written. */
  next(this: Pinned<Pipeline>, buffered: usize): [Pinned<Entry>, Step | null] | null {
    const nextUnwritten = this.unwritten();
    if (nextUnwritten === null) return null;
    const idle = this.written === 0;
    const protocol = nextUnwritten.protocol;
    const state = nextUnwritten.statement.value.state;
    if (nextUnwritten.isRejected()) return [nextUnwritten, null];
    if (state.kind === StateKind.Failed) return [nextUnwritten, null];
    let step: Step;
    if (protocol.kind === ProtocolKind.Simple) {
      if (!idle) return null;
      step = { kind: StepKind.Query };
    } else {
      if (state.kind === StateKind.Parsing) return null;
      if (state.kind === StateKind.Prepared) {
        const step2: Step | null = idle || this.hasRoom(buffered) ? { kind: StepKind.Bind } : null;
        if (step2 === null) return null;
        step = step2;
      } else {
        if (!(protocol.kind === ProtocolKind.Extended && state.kind === StateKind.Unparsed)) unreachable();
        const describeFirst = protocol.describeFirst;
        const stored = state.stored;
        if (!idle) return null;
        step = { kind: StepKind.Parse, close: stored, bind: !describeFirst };
      }
    }
    return [nextUnwritten, step];
  }

  hasRoom(this: Pinned<Pipeline>, buffered: usize): boolean {
    if (!(this.pipelining && !this.parsing && buffered < MAX_PIPELINE_SIZE)) return false;
    const result = caught(() => this.head(), ThrownAnyPostgresError);
    return !(!(result instanceof ThrownAnyPostgresError) && result.isSimple());
  }

  /** `false`: user code ran meanwhile and it is not its turn any more. What was written has to go. */
  wrote(this: Pinned<Pipeline>, turn: Turn, step: Step): boolean {
    const unwritten = this.unwritten();
    const itsTurn = unwritten !== null && unwritten.turn === turn;
    const at = this.written;
    const at2 = this.queue.head + at;
    if (!(at2 < this.queue.all.length && itsTurn)) return false;
    const entry = this.queue.all.room[at2];
    if (step.kind === StepKind.Parse) {
      const stored = step.close;
      const state: State = { kind: StateKind.Parsing, stored };
      entry.statement.value.state = state;
      this.parsing = true;
    }
    let stage: Stage;
    switch (step.kind) {
      case StepKind.Query:
        stage = { kind: StageKind.Running };
        break;
      case StepKind.Bind:
        stage = { kind: StageKind.Binding, describing: false };
        break;
      case StepKind.Parse:
        if (step.bind) {
          stage = { kind: StageKind.Binding, describing: true };
          break;
        }
        if (!(step.bind as boolean)) {
          stage = { kind: StageKind.Preparing, describing: true };
          break;
        }
        unreachable();
    }
    entry.stage = stage as Stage;
    const entryStage = entry.stage;
    this.written += bitOf(entryStage.kind !== StageKind.Preparing);
    return true;
  }

  unqueue(this: Pinned<Pipeline>, turn: Turn): Pinned<Entry> | null {
    const written = this.written;
    const entry = this.find(turn);
    const entry2 = entry !== null ? (entry[0] >= written ? entry : null) : null;
    if (entry2 === null) return null;
    const position = entry2[0];
    return position < this.queue.all.length - this.queue.head ? this.queue.all.remove(this.queue.head + position) : null;
  }

  /** `Some`: the host rejects it now. It keeps its place until its ReadyForQuery. */
  reject(this: Pinned<Pipeline>, turn: Turn): Pinned<RefPtr<PostgresSQLQuery>> | null {
    const entry2 = this.find(turn);
    if (entry2 === null) return null;
    const entry = entry2[1];
    const reply = entry.reply;
    let reply2: Reply;
    switch (reply.kind) {
      case ReplyKind.Deliver:
      case ReplyKind.Cancelling:
        reply2 = { kind: ReplyKind.Skip };
        break;
      case ReplyKind.OwesCancel:
        if (!reply.rejected) {
          reply2 = { kind: ReplyKind.OwesCancel, rejected: true };
          break;
        }
        if (reply.rejected as boolean) return null;
        unreachable();
      case ReplyKind.FailAtReady:
      case ReplyKind.Skip:
        return null;
    }
    entry.reply = reply2 as Reply;
    return entry.request;
  }

  /** The request that a result belongs to. `null`: nobody waits for it. */
  executed(this: Pinned<Pipeline>): Pinned<Entry> | null {
    const head = this.head();
    if (this.written === 0) throw new ThrownAnyPostgresError(AnyPostgresError.UnexpectedMessage);
    return !head.isRejected() ? head : null;
  }

  onResult(this: Pinned<Pipeline>): Pinned<RefPtr<PostgresSQLQuery>> {
    "use inline";
    const head = this.headMut();
    head.stage = { kind: StageKind.Answered } as Stage;
    return head.request;
  }

  onParseComplete(this: Pinned<Pipeline>): void {
    const statement = this.head().statement;
    if (statement.value.state.kind === StateKind.Parsing) {
      if (statement.value.declared.length !== 0) {
        const state: State = { kind: StateKind.Parsing, stored: true };
        statement.value.state = state;
      } else {
        const state: State = { kind: StateKind.Prepared };
        statement.value.state = state;
        this.parsing = false;
      }
    }
  }

  onParameterDescription(this: Pinned<Pipeline>, types: Lasting<u32[]>): void {
    const statement = this.head().statement;
    statement.value.described = types;
    if (statement.value.state.kind === StateKind.Parsing) {
      const state: State = { kind: StateKind.Prepared };
      statement.value.state = state;
      this.parsing = false;
    }
  }

  onRowDescription(this: Pinned<Pipeline>): void {
    "use inline";
    const entry = this.headMut();
    const stage = entry.stage;
    if (stage.kind === StageKind.Preparing || stage.kind === StageKind.Binding) {
      entry.stage = { kind: StageKind.Preparing, describing: false } as Stage;
    }
  }

  /** And NoData. */
  onBindComplete(this: Pinned<Pipeline>): void {
    "use inline";
    const head = this.headMut();
    const stage = head.stage;
    head.stage =
      stage.kind === StageKind.Preparing
        ? { kind: StageKind.Preparing, describing: false }
        : stage.kind === StageKind.Binding
          ? { kind: StageKind.Running }
          : stage;
  }

  /** The request that it ends. */
  onReadyForQuery(this: Pinned<Pipeline>, transactionStatus: u8): Pinned<Entry> | null {
    this.transactionStatus = transactionStatus;
    this.parsing = false;
    const at = this.queue.head;
    if (at >= this.queue.all.length) return null;
    const head = this.queue.all.room[at];
    const stage = head.stage;
    if (head.isRejected()) return this.pop();
    switch (stage.kind) {
      case StageKind.Answered:
        return this.pop();
      case StageKind.Preparing:
        head.stage = { kind: StageKind.Queued } as Stage;
        // A pooler can send one that answers nothing.
        return null;
      case StageKind.Queued:
      case StageKind.Binding:
      case StageKind.Running:
        return null;
    }
  }

  /** With the request that it belongs to. `replace`: gives the statement of a retry. */
  onError(
    this: Pinned<Pipeline>,
    kind: ErrorKind,
    error: PostgresSqlStatementError,
    replace: (a: Pinned<Entry>) => Pinned<RefPtr<Pinned<Statement>>>,
  ): [Pinned<Entry>, OnError] | null {
    const at = this.queue.head;
    if (at >= this.queue.all.length) return null;
    const head = this.queue.all.room[at];
    const statement = head.statement.value;
    const lost = (stored: boolean): Cached => {
      if (kind === ErrorKind.Canceled) {
        // It says nothing about the statement: the next request parses it again.
        const state: State = { kind: StateKind.Unparsed, stored };
        statement.state = state;
        return Cached.Keep;
      }
      statement.fail(error);
      const isNamed = statement.isNamed();
      if (!isNamed) return Cached.Keep;
      if (isNamed && !stored) return Cached.Forget;
      return Cached.Close;
    };
    const state = statement.state;
    const stage = head.stage;
    let cached: Cached;
    if (state.kind === StateKind.Parsing) {
      cached = lost(state.stored);
    } else if (
      state.kind === StateKind.Prepared &&
      stage.kind === StageKind.Binding &&
      kind === ErrorKind.StaleStatement &&
      statement.isNamed()
    ) {
      // After BindComplete the same code comes from the query itself.
      // A retry would run after what is written behind it, or get 25P02 in a transaction block.
      if (this.written === 1 && this.transactionStatus === ch("I") && !head.retried) {
        const next = replace(head);
        head.statement.drop(Statement);
        head.statement.become(next);
        head.stage = { kind: StageKind.Preparing, describing: false } as Stage;
        head.retried = true;
        this.written = 0;
        const cancelled = head.isCancelling();
        return [head, { kind: OnErrorKind.Retry, cancelled }];
      }
      cached = Cached.Close;
    } else if (
      state.kind === StateKind.Prepared &&
      ((stage.kind === StageKind.Preparing && stage.describing) || (stage.kind === StageKind.Binding && stage.describing))
    ) {
      cached = lost(true);
    } else {
      cached = Cached.Keep;
    }
    const keepError = !head.isRejected();
    if (keepError) head.reply = { kind: ReplyKind.FailAtReady } as Reply;
    return [head, { kind: OnErrorKind.Fail, keepError, cached }];
  }

  cancel(this: Pinned<Pipeline>, turn: Turn): OnCancel | null {
    const entry2 = this.find(turn);
    if (entry2 === null) return null;
    const [position, entry] = entry2;
    const reply = entry.reply;
    let rejected: boolean;
    switch (reply.kind) {
      case ReplyKind.Deliver:
      case ReplyKind.Cancelling:
        rejected = false;
        break;
      case ReplyKind.OwesCancel:
        rejected = reply.rejected;
        break;
      case ReplyKind.FailAtReady:
        return null;
      case ReplyKind.Skip:
        // The host rejects a COPY TO STDOUT first.
        rejected = true;
        break;
    }
    if (entry.stage.kind === StageKind.Queued) {
      const entry2 = position < this.queue.all.length - this.queue.head ? this.queue.all.remove(this.queue.head + position) : null;
      return entry2 !== null ? { kind: OnCancelKind.Unqueued, value: entry2 } : null;
    }
    entry.reply = { kind: ReplyKind.OwesCancel, rejected } as Reply;
    const mayRun = position < this.written;
    return { kind: OnCancelKind.InFlight, mayRun };
  }

  /** A CancelRequest stops whatever the backend is at work on: none goes out while somebody waits for a written request. */
  toStop(this: Pinned<Pipeline>): Turn | null {
    const at = this.queue.head;
    if (at >= this.queue.all.length) return null;
    const head = this.queue.all.room[at];
    let iterator: Iter<Pinned<Entry>> = new Iter<Pinned<Entry>>(this.queue.all.all(), this.queue.head);
    const most = this.written;
    let holds: boolean = head.owesCancel() && !this.cancelInFlight;
    if (holds) {
      let found: boolean = true;
      let count = 0;
      while (count < most) {
        iterator = iterator.withAt(iterator.at + 1);
        const at = iterator.at - 1;
        if (at >= iterator.all.length) break;
        count++;
        if (!iterator.all[at].owesCancel()) {
          found = false;
          break;
        }
      }
      holds = found;
    }
    return holds ? head.turn : null;
  }

  onCancelDialed(this: Pinned<Pipeline>): void {
    this.cancelInFlight = true;
    const at = this.queue.head;
    if (at < this.queue.all.length) {
      const head = this.queue.all.room[at];
      head.reply = head.isRejected() ? { kind: ReplyKind.Skip } : { kind: ReplyKind.Cancelling };
    }
  }

  onCancelEnded(this: Pinned<Pipeline>): void {
    this.cancelInFlight = false;
  }
}
