"use on demand";
import { type ItemOf, Vec, pinned } from "../../rust/vec.ts";
import { copyOver } from "dough";
import { LoadMessageLists } from "../ahead.ts";
import { vecPlaceholderss11Default } from "../common/answers.ts";
import type { AsyncHTTP } from "../http/async-http.ts";
import type { HTTPClientResult } from "../http/index.ts";
import { MutexLock } from "../model/threading/mutex.ts";
import type { Reader } from "../sema/driver/host.ts";
import type { Session } from "../sema/session.ts";
import type { Placeholders } from "../sema/util/memory.ts";
import { Mutex } from "./mutex.ts";
import type { State } from "../watcher/watcher.ts";

/**
 * A wrapper around a mutex, and a value protected by the mutex.
 * `M` should have `lock` and `unlock` methods.
 */
export class GuardedBy<Value_, U> implements Value {
  constructor(
    /** The raw value. Don't use this if there might be concurrent accesses. */
    readonly unsynchronizedValue: Inline<Value_>,
    readonly mutex: Inline<Pinned<Mutex>>,
  ) {}

  moved<U extends { moved(): U }>(this: GuardedBy<Pinned<U>, U>): GuardedBy<Pinned<U>, U> {
    return new GuardedBy<Pinned<U>, U>(this.unsynchronizedValue.moved(), this.mutex.moved());
  }

  become<U extends { become(other: U): void }>(this: Pinned<GuardedBy<Pinned<U>, U>>, other: GuardedBy<Pinned<U>, U>): void {
    this.unsynchronizedValue.become(other.unsynchronizedValue);
    this.mutex.become(other.mutex);
  }

  /** Creates a guarded value with a default-initialized mutex. */
  static init<Value_ extends { moved(): Value_ }, U>(value: Value_): Pinned<GuardedBy<Value_, U>> {
    "use inline";
    return new GuardedBy<Value_, U>(value.moved(), Mutex.default2().moved());
  }

  /** Creates a guarded value with a default-initialized mutex. */
  static initVecSession(value: Pinned<Vec<Pinned<Session>>>): Pinned<GuardedBy<Pinned<Vec<Pinned<Session>>>, Vec<Pinned<Session>>>> {
    return new GuardedBy<Pinned<Vec<Pinned<Session>>>, Vec<Pinned<Session>>>(value.moved(), Mutex.default2().moved());
  }

  static default<Value_ extends { moved(): Value_ }, U>(defaultValue_: () => Value_): Pinned<GuardedBy<Value_, U>> {
    return GuardedBy.init<Value_, U>(defaultValue_());
  }

  static default_2<Value_ extends { moved(): Value_ }, U>(defaultValue_: () => Value_): Pinned<GuardedBy<Value_, U>> {
    return GuardedBy.init<Value_, U>(defaultValue_());
  }

  static defaultVecSession(): Pinned<GuardedBy<Pinned<Vec<Pinned<Session>>>, Vec<Pinned<Session>>>> {
    return GuardedBy.initVecSession(pinned(new Vec<Pinned<Session>>()));
  }

  /**
   * `const` constructor for `static` initializers (`Mutex.new()` is `const`;
   * `M.default()` in `init` is not).
   *
   * Parity with `parking_lot::Mutex.new` / `parking_lot::const_mutex`.
   */
  static new<Value_ extends { moved(): Value_ }, U>(value: Value_): Pinned<GuardedBy<Value_, U>> {
    "use inline";
    return new GuardedBy<Value_, U>(value.moved(), Mutex.new().moved());
  }

  /**
   * `const` constructor for `static` initializers (`Mutex.new()` is `const`;
   * `M.default()` in `init` is not).
   *
   * Parity with `parking_lot::Mutex.new` / `parking_lot::const_mutex`.
   */
  static newVecHostReader(value: Pinned<Vec<Pinned<Reader>>>): Pinned<GuardedBy<Pinned<Vec<Pinned<Reader>>>, Vec<Pinned<Reader>>>> {
    return new GuardedBy<Pinned<Vec<Pinned<Reader>>>, Vec<Pinned<Reader>>>(value.moved(), Mutex.new().moved());
  }

  /**
   * `const` constructor for `static` initializers (`Mutex.new()` is `const`;
   * `M.default()` in `init` is not).
   *
   * Parity with `parking_lot::Mutex.new` / `parking_lot::const_mutex`.
   */
  static newState(value: Pinned<State>): Pinned<GuardedBy<Pinned<State>, State>> {
    "use inline";
    return new GuardedBy<Pinned<State>, State>(value.moved(), Mutex.new().moved());
  }

  /**
   * Locks the mutex and returns an RAII guard that dereferences to the protected value and
   * releases the lock on drop.
   */
  lock(this: Pinned<GuardedBy<Value_, U>>): Pinned<GuardedBy<Value_, U>> {
    "use inline";
    MutexLock(this.mutex);
    return this;
  }

  /**
   * Lock-free mutable access when the caller already has `&mut self`
   * (exclusive borrow proves no other thread can be in the critical
   * section). Parity with `parking_lot::Mutex.getMut`.
   */
  getMut(this: Pinned<GuardedBy<Value_, U>>): Value_ {
    return this.unsynchronizedValue;
  }

  drop(this: Pinned<GuardedBy<Value_, U>>): void {
    this.mutex.unlock();
  }

  [Symbol.dispose](this: Pinned<GuardedBy<Value_, U>>): void {
    "use inline";
    this.drop();
  }
}

/**
 * A wrapper around a mutex, and a value protected by the mutex.
 * `M` should have `lock` and `unlock` methods.
 */
export class GuardedBy2<Value_> implements Value {
  constructor(
    /** The raw value. Don't use this if there might be concurrent accesses. */
    public unsynchronizedValue: Value_,
    readonly mutex: Inline<Pinned<Mutex>>,
  ) {}

  moved(): GuardedBy2<Value_> {
    return new GuardedBy2<Value_>(this.unsynchronizedValue, this.mutex.moved());
  }

  become(this: Pinned<GuardedBy2<Value_>>, other: GuardedBy2<Value_>): void {
    this.unsynchronizedValue = other.unsynchronizedValue;
    this.mutex.become(other.mutex);
  }

  /** Creates a guarded value with a default-initialized mutex. */
  static init<Value_>(value: Value_): Pinned<GuardedBy2<Value_>> {
    "use inline";
    return new GuardedBy2<Value_>(value, Mutex.default2().moved());
  }

  static default_2(): Pinned<GuardedBy2<LoadMessageLists>> {
    return GuardedBy2.init(LoadMessageLists.default2());
  }

  static default<U, V extends U>(defaultU: () => V): Pinned<GuardedBy2<U>> {
    return GuardedBy2.init<U>(defaultU());
  }

  static default_3(): Pinned<GuardedBy2<true>> {
    "use inline";
    return GuardedBy2.init<true>(true);
  }

  /**
   * `const` constructor for `static` initializers (`Mutex.new()` is `const`;
   * `M.default()` in `init` is not).
   *
   * Parity with `parking_lot::Mutex.new` / `parking_lot::const_mutex`.
   */
  static new<Value_>(value: Value_): Pinned<GuardedBy2<Value_>> {
    "use inline";
    return new GuardedBy2<Value_>(value, Mutex.new().moved());
  }

  /**
   * `const` constructor for `static` initializers (`Mutex.new()` is `const`;
   * `M.default()` in `init` is not).
   *
   * Parity with `parking_lot::Mutex.new` / `parking_lot::const_mutex`.
   */
  static newMaybeAsyncHTTPAndHTTPClientResult(
    value: [AsyncHTTP, Pinned<HTTPClientResult>] | null,
  ): Pinned<GuardedBy2<[AsyncHTTP, Pinned<HTTPClientResult>] | null>> {
    return new GuardedBy2<[AsyncHTTP, Pinned<HTTPClientResult>] | null>(value, Mutex.new().moved());
  }

  /**
   * `const` constructor for `static` initializers (`Mutex.new()` is `const`;
   * `M.default()` in `init` is not).
   *
   * Parity with `parking_lot::Mutex.new` / `parking_lot::const_mutex`.
   */
  static new_2<Value_>(value: Value_): Pinned<GuardedBy2<Value_>> {
    "use inline";
    return new GuardedBy2<Value_>(value, Mutex.new().moved());
  }

  /**
   * Locks the mutex and returns an RAII guard that dereferences to the protected value and
   * releases the lock on drop.
   */
  lock(this: Pinned<GuardedBy2<Value_>>): Pinned<GuardedBy2<Value_>> {
    "use inline";
    MutexLock(this.mutex);
    return this;
  }

  drop(this: Pinned<GuardedBy2<Value_>>): void {
    this.mutex.unlock();
  }

  [Symbol.dispose](this: Pinned<GuardedBy2<Value_>>): void {
    "use inline";
    this.drop();
  }
}

/**
 * A wrapper around a mutex, and a value protected by the mutex.
 * `M` should have `lock` and `unlock` methods.
 */
export class GuardedBy3<Value_ extends Lasting<ItemOf<Value_>[]>, U extends number> implements Value {
  constructor(
    /** The raw value. Don't use this if there might be concurrent accesses. */
    readonly unsynchronizedValue: Inline<Lasting<ItemOf<Value_>[]>, U>,
    readonly mutex: Inline<Pinned<Mutex>>,
  ) {}

  moved(): GuardedBy3<Value_, U> {
    return new GuardedBy3<Value_, U>(this.unsynchronizedValue.slice(), this.mutex.moved());
  }

  become(this: Pinned<GuardedBy3<Value_, U>>, other: GuardedBy3<Value_, U>): void {
    copyOver(this.unsynchronizedValue, 0, other.unsynchronizedValue);
    this.mutex.become(other.mutex);
  }

  /** Creates a guarded value with a default-initialized mutex. */
  static init(value: Lasting<Pinned<Vec<Placeholders>>[]>): Pinned<GuardedBy3<Lasting<Pinned<Vec<Placeholders>>[]>, 11>> {
    "use inline";
    return new GuardedBy3<Lasting<Pinned<Vec<Placeholders>>[]>, 11>(value.slice(), Mutex.default2().moved());
  }

  static default(): Pinned<GuardedBy3<Lasting<Pinned<Vec<Placeholders>>[]>, 11>> {
    return GuardedBy3.init(vecPlaceholderss11Default());
  }

  /**
   * `const` constructor for `static` initializers (`Mutex.new()` is `const`;
   * `M.default()` in `init` is not).
   *
   * Parity with `parking_lot::Mutex.new` / `parking_lot::const_mutex`.
   */
  static new(value: Lasting<[usize, usize][]>): Pinned<GuardedBy3<Lasting<[usize, usize][]>, 6>> {
    "use inline";
    return new GuardedBy3<Lasting<[usize, usize][]>, 6>(value.slice(), Mutex.new().moved());
  }

  /**
   * Locks the mutex and returns an RAII guard that dereferences to the protected value and
   * releases the lock on drop.
   */
  lock(this: Pinned<GuardedBy3<Value_, U>>): Pinned<GuardedBy3<Value_, U>> {
    "use inline";
    MutexLock(this.mutex);
    return this;
  }

  /**
   * Lock-free mutable access when the caller already has `&mut self`
   * (exclusive borrow proves no other thread can be in the critical
   * section). Parity with `parking_lot::Mutex.getMut`.
   */
  getMut(this: Pinned<GuardedBy3<Lasting<Pinned<Vec<Placeholders>>[]>, U>>): Lasting<Pinned<Vec<Placeholders>>[]> {
    return this.unsynchronizedValue;
  }

  drop(this: Pinned<GuardedBy3<Value_, U>>): void {
    this.mutex.unlock();
  }

  [Symbol.dispose](this: Pinned<GuardedBy3<Value_, U>>): void {
    "use inline";
    this.drop();
  }
}
