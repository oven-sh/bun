/// <reference lib="es2022" />
// The domain model of a ferry line, and the generic helpers it is built from.
import type { Context, MaybePromise, Params, schema } from './api'

declare const console: { log(...data: any[]): void }
export declare const BUILD: string | undefined
export declare function nativeHash(input: string | Uint8Array, seed?: number): bigint
export declare class NativeClock { static now(): number; private constructor() }

// ---- Type-level helpers ---------------------------------------------------

type Simplify<T> = { [K in keyof T]: T[K] } & {}
type IsNever<T> = [T] extends [never] ? true : false
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Expect<T extends true> = T
type UnionToIntersection<U> = (U extends unknown ? (arg: U) => void : never) extends (arg: infer I) => void ? I : never
type Tuple<T, N extends number, R extends T[] = []> = R['length'] extends N ? R : Tuple<T, N, [...R, T]>
type Add<A extends number, B extends number> = [...Tuple<0, A>, ...Tuple<0, B>]['length']
type Boxed<T> = { readonly [K in keyof T]: { value: T[K] } }
type Paths<T> = T extends object
  ? { [K in keyof T & (string | number)]: T[K] extends Date | Function ? `${K}` : `${K}` | `${K}.${Paths<T[K]>}` }[keyof T & (string | number)]
  : never
type At<T, P extends string> = P extends `${infer K}.${infer R}` ? (K extends keyof T ? At<T[K], R> : never) : P extends keyof T ? T[P] : never
type Camel<S extends string> = S extends `${infer A}_${infer B}` ? `${Lowercase<A>}${Capitalize<Camel<B>>}` : Lowercase<S>
type CamelKeys<T> = { [K in keyof T as K extends string ? Camel<K> : K]: T[K] }
type OneOf<A, B> = (A & { [K in Exclude<keyof B, keyof A>]?: never }) | (B & { [K in Exclude<keyof A, keyof B>]?: never })
type FirstString<T> = T extends [infer H extends string, ...unknown[]] ? H : never

export type Checks = [
  Expect<Equal<Add<2, 3>, 5>>,
  Expect<IsNever<Extract<'a' | 1, boolean>>>,
  Expect<Equal<Camel<'DEPARTS_AT_UTC'>, 'departsAtUtc'>>,
  Expect<Equal<Boxed<[1, 'x']>, readonly [{ value: 1 }, { value: 'x' }]>>,
  Expect<Equal<FirstString<['a', 2]>, 'a'>>,
  Expect<Equal<Awaited<MaybePromise<Promise<7>>>, 7>>,
  Expect<Equal<Simplify<Params<'/ports/:from/to/:to?'>>, { from: string; to?: string }>>,
  Expect<Equal<schema.Infer<ReturnType<typeof schema.string>>, string>>,
]

// ---- Domain ---------------------------------------------------------------

export type PortId = `${Uppercase<string>}-${number}`
export enum Deck { Car = 'car', Cabin = 'cabin', Sun = 'sun' }
export enum Deck { Crew = 'crew' }
export namespace Deck {
  export const isPublic = (deck: Deck): deck is Exclude<Deck, Deck.Crew> => deck !== Deck.Crew
}
enum Mixed { No, Yes = 'YES', Maybe = 1 << 3, Twice = Maybe * 2, 'by-hand' = ~Twice, Later = Math.max(40, 2) }

export interface Sailing {
  readonly id: number
  route: readonly [from: PortId, ...via: PortId[], to: PortId]
  departs: Date
  vessel: { name: string; decks: Partial<Record<Deck, number>>; master?: { licence: string } | null }
}
export interface Registry { ports: Map<PortId, string> }

type Vehicle =
  | { kind: 'car'; length: number; electric?: boolean }
  | { kind: 'bike' }
  | { kind: 'lorry'; length: number; axles: 2 | 3 | 5; cargo: 'dry' | 'cold' | 'hazard' }
type Payment = OneOf<{ card: string; cvc: number }, { voucher: string }>
type Command =
  | [verb: 'board', deck: Deck, count?: number]
  | [verb: 'delay', minutes: number]
  | [verb: 'cancel']

function laneMetres(vehicle: Vehicle): number {
  const { kind } = vehicle
  const heavy = vehicle.kind === 'lorry'
  if (heavy) return vehicle.length + vehicle.axles * (vehicle.cargo === 'hazard' ? 2 : 0.5)
  if (kind === 'bike') return 0.4
  return 'electric' in vehicle && vehicle.electric ? vehicle.length + 1 : vehicle.length
}

function apply(...[verb, arg]: Command): string {
  switch (verb) {
    case 'board': return arg.toUpperCase()
    case 'delay': return arg.toFixed(0)
    case 'cancel': return String(arg)
  }
}

function measure(x: unknown): number {
  if (x == null) return 0
  if (typeof x === 'string' || Array.isArray(x)) return x.length
  if (typeof x === 'number') return x
  else if (typeof x === 'bigint') return Number(x % 100n)
  if (x instanceof Map || x instanceof Set) return x.size
  if (typeof x === 'object' && 'size' in x && typeof x.size === 'number') return x.size
  if (typeof x !== 'function') return Object.keys(x).length
  return x.length
}

function pay(p: Payment, ctx?: Pick<Context<{ user?: string }, '/pay/:ref'>, 'params' | 'state'>) {
  const who = ctx?.state.user?.trim() ?? ctx?.params['ref'] ?? 'guest'
  return p.voucher !== undefined ? `${who}:${p.voucher}` : `${who}:${p.card.slice(-4)}/${p.cvc}`
}

// ---- Functions ------------------------------------------------------------

function get<T extends object, P extends Paths<T> & string>(source: T, path: P): At<T, P> {
  let current: any = source
  for (const key of path.split('.')) current = current[key]
  return current
}

function pipe<A>(a: A): A
function pipe<A, B>(a: A, ab: (a: A) => B): B
function pipe<A, B, C>(a: A, ab: (a: A) => B, bc: (b: B) => C): C
function pipe(a: unknown, ...fns: Array<(x: unknown) => unknown>): unknown {
  return fns.reduce((acc, fn) => fn(acc), a)
}

const partial = <A extends unknown[], B extends unknown[], R>(fn: (...args: [...A, ...B]) => R, ...a: A) =>
  (...b: B): R => fn(...a, ...b)
const tuple = <const T extends readonly unknown[]>(...items: T): T => items
const wrap = <T>(value: T) => ({ value, map: <U>(fn: (value: T) => U) => wrap(fn(value)) })
function merge<T extends object[]>(...parts: T) {
  return Object.assign({}, ...parts) as Simplify<UnionToIntersection<T[number]>>
}
function camelKeys<T extends Record<string, unknown>>(row: T): CamelKeys<T> {
  const out: Record<string, unknown> = {}
  for (const key in row) out[key.toLowerCase().replace(/_(.)/g, (_, c: string) => c.toUpperCase())] = row[key]
  return <CamelKeys<T>>out
}
function counter(step = 1) { return (counter.total += step) }
counter.total = 0
counter.reset = function () { this.total = 0 }

function defineView<D, M extends object>(view: { data(): D; methods: M & ThisType<D & M> }): D & M {
  return { ...view.data(), ...view.methods }
}

function* ids(prefix: string): Generator<string, number, boolean | undefined> {
  let n = 0
  while (!(yield `${prefix}${n++}`));
  return n
}

async function* batches<T>(source: AsyncIterable<T> | Iterable<T>, size: number) {
  let batch = []
  for await (const item of source) {
    batch.push(item)
    if (batch.length >= size) { yield batch; batch = [] }
  }
  if (batch.length) yield batch
}

// ---- Classes --------------------------------------------------------------

type Mixin<T = {}> = abstract new (...args: any[]) => T
function Stamped<Base extends Mixin<{ id: number }>>(base: Base) {
  abstract class Stamped extends base {
    at = new Date(0)
    get stamp() { return `${this.id}@${this.at.getTime()}` }
    abstract touch(): void
  }
  return Stamped
}

abstract class Entity<Id = number> {
  static [key: `hook:${string}`]: (() => void) | undefined
  static create<T extends Entity<any>, A extends unknown[]>(this: new (...args: A) => T, ...args: A): T {
    return new this(...args)
  }
  constructor(public readonly id: Id, protected dirty = false) {}
  equals(other: this): boolean { return this.id === other.id }
  assertClean(): asserts this is this & { saved: true } {
    if (this.dirty) throw new Error('dirty')
  }
  protected abstract validate?(): string[]
}

class Ticket extends Stamped(Entity<number>) implements Iterable<Vehicle> {
  static #sold = 0
  private vehicles: Vehicle[] = []
  private _seats = 1
  protected validate = () => (this.vehicles.length > 4 ? ['too many'] : [])
  snapshot?: typeof this.vehicles

  constructor(id: number)
  constructor(id: number, seats: number | `${number}`)
  constructor(id: number, seats?: number | string) {
    super(id)
    if (seats) this.seats = seats
    Ticket.#sold++
  }
  get seats(): number { return this._seats }
  set seats(value: number | string) { this._seats = +value }
  override touch() { this.dirty = true }
  add<V extends Vehicle>(vehicle: V): this & { last: V } {
    this.vehicles.push(vehicle)
    return Object.assign(this, { last: vehicle })
  }
  [Symbol.iterator]() { return this.vehicles[Symbol.iterator]() }
  static isTicket(x: object): x is Ticket { return x instanceof Ticket && Ticket.#sold > 0 }
}
interface Ticket { barcode?: string }

class Query<Row extends object, Out = Row> {
  private constructor(private readonly rows: readonly Row[], private readonly project: (row: Row) => Out) {}
  static from<R extends object>(rows: Iterable<R>) { return new Query([...rows], (row: R) => row) }
  where<K extends keyof Row>(key: K, test: Row[K] | ((value: Row[K]) => boolean)): Query<Row, Out> {
    const matches = typeof test === 'function' ? (test as (value: Row[K]) => boolean) : (value: Row[K]) => value === test
    return new Query(this.rows.filter((row) => matches(row[key])), this.project)
  }
  select<const K extends readonly (keyof Row)[]>(...keys: K) {
    return new Query(this.rows, (row) => Object.fromEntries(keys.map((k) => [k, row[k]])) as Pick<Row, K[number]>)
  }
  all() { return this.rows.map(this.project) }
}

interface Token<in out T> { readonly key: symbol; readonly make: (c: Container) => T }
class Container {
  private cache = new Map<symbol, unknown>()
  get<T>(token: Token<T>): T
  get<T extends readonly Token<any>[]>(...tokens: T): { [I in keyof T]: T[I] extends Token<infer V> ? V : never }
  get(...tokens: Token<unknown>[]) {
    const values = tokens.map(({ key, make }) => (this.cache.has(key) || this.cache.set(key, make(this)), this.cache.get(key)))
    return values.length === 1 ? values[0] : values
  }
}

const Machine = class<S extends string, E extends string> {
  constructor(private table: { [From in S]: { [On in E]?: S } }, public state: S) {}
  send(event: E): boolean {
    const next = this.table[this.state][event]
    return next !== undefined && ((this.state = next), true)
  }
}

type Parser<T> = (input: string) => readonly [value: T, rest: string] | undefined
const text = <S extends string>(s: S): Parser<S> => (input) => (input.startsWith(s) ? [s, input.slice(s.length)] : undefined)
const digits: Parser<number> = (input) => {
  const match = /^\d+/.exec(input)
  return match ? ([Number(match[0]), input.slice(match[0].length)] as const) : undefined
}
function seq<P extends Parser<unknown>[]>(...parsers: [...P]): Parser<{ [I in keyof P]: P[I] extends Parser<infer T> ? T : never }> {
  return (input) => {
    const values: unknown[] = []
    for (const parse of parsers) {
      const step = parse(input)
      if (!step) return
      ;[values[values.length], input] = step
    }
    return [values as never, input]
  }
}

// ---- Putting it together ----------------------------------------------------

const ROUTES = {
  north: { from: 'NH-1', to: 'IB-2', fares: [11, 14.5] },
  south: { from: 'IB-2', to: 'AK-3', fares: [9] },
} as const satisfies Record<string, { from: PortId; to: PortId; fares: readonly number[] }>
export type RouteName = keyof typeof ROUTES
const kind: unique symbol = Symbol('kind')
const TicketMap = Map<number, Ticket>

export async function main(log = console.log): Promise<void> {
  let sailing!: Sailing
  Object.values(ROUTES).forEach(({ from, to }, id) => {
    sailing = { id, route: [from, to], departs: new Date(0), vessel: { name: 'Kittiwake', decks: { [Deck.Car]: 40, sun: 90 } } }
  })
  const ticket: Ticket = Ticket.create(7, '2')
  const { last } = ticket.add({ kind: 'lorry', length: 16, axles: 5, cargo: 'cold' })
  ticket.assertClean()
  const tickets = new TicketMap([[ticket.id, ticket]])
  const view = defineView({
    data: () => ({ open: 3 }),
    methods: { close(n: number): string { this.open -= n; return this.label() }, label() { return `${this.open} open` } },
  })
  const clock: Token<Date> = { key: Symbol(), make: () => new Date(0) }
  const [date, year] = new Container().get(clock, { key: Symbol(), make: (c: Container) => c.get(clock).getUTCFullYear() })
  const gate = new Machine({ shut: { open: 'ajar' }, ajar: { close: 'shut', open: 'ajar' } }, 'shut')
  const [[hour, , minute]] = seq(digits, text(':'), digits)('18:45h') ?? [[0, ':', 0]]
  const tagged = { [kind]: 'x' as const, 0: true, 'a-b': null, ...(year > 1999 && { modern: 1 }) }

  let found
  outer: for (const id of ids('t')) {
    for (const vehicle of tickets.get(7)!) if (laneMetres(vehicle) > id.length) { found = id; break outer }
  }
  try {
    // @ts-expect-error there is no such path
    get(sailing, 'vessel.captain')
    // @ts-ignore
    sailing.id = -1
    throw Object.assign(new RangeError('late'), { code: 7 })
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    log(error.message, (error as unknown as { code: number }).code)
  }
  for await (const batch of batches(tuple(1, 'two', 3n), 2)) log(batch.map(measure))
  log(get(sailing, 'vessel.name').at(0), sailing!.vessel.decks![Deck.Car]!.toFixed(), sailing.vessel.master?.licence!, last.axles, ticket.saved, ticket.stamp, found)
  log(pipe(ROUTES.north.fares, (f) => f[1] * 2, String), partial(pay, { voucher: 'V1' })(), wrap(2).map((n) => [n]).value, apply('board', Deck.Sun))
  log(merge({ a: 1 }, { b: 'x' }).b, camelKeys({ SHIP_NAME: 'x' }).shipName, counter(2), view.close(1), date.getTime(), hour + minute)
  log(Query.from([sailing]).where('id', (n) => n > 0).select('id', 'departs').all()[0]?.id, gate.send('open'), tagged[kind], tagged.modern)
  log(Deck.isPublic(Deck.Crew), Mixed[8], Mixed['by-hand'], Ticket.isTicket(ticket), typeof globalThis.Math, void 0)
}

export { Entity, Ticket, Query, ROUTES as routes, laneMetres, type Vehicle, type Paths }
export type { Method as Verb, Status } from './api'
export default main

void main()
