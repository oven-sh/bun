/**
 * The geometry of an allotment: plots of several shapes, and how many plants fit on them.
 */
import { SPACING, assert, by, isDefined, unreachable } from "./types";
import type { AbstractClass, Comparator, Dictionary, Family, MemberId, Pair, Span } from "./types";

export enum Soil {
  Sand,
  Loam,
  Clay = 10,
  Chalk,
}

export enum Facing {
  North = "N",
  East = "E",
  South = "S",
  West = "W",
}

export enum Feature {
  None = 0,
  Tap = 1 << 0,
  Shed = 1 << 1,
  Compost = 1 << 2,
  All = Tap | Shed | Compost,
  Unknown = "unknown".length,
}

export const enum Unit {
  Centimetre = 1,
  Metre = 100,
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Measurable {
  readonly area: number;
  perimeter(): number;
}

const DEFAULT_OPTIONS = { soil: Soil.Loam, features: Feature.None } as const;

export interface PlotOptions {
  soil?: Soil;
  facing?: Facing;
  features?: Feature;
}

export abstract class Plot implements Measurable {
  private static nextId = 1;
  static readonly MIN_AREA = 0.5;
  protected static issue(): number {
    return Plot.nextId++;
  }

  readonly id: number;
  tenant?: MemberId;
  protected crops: Family[] = [];
  private label!: string;
  #features: Feature;

  protected constructor(
    public readonly origin: Point,
    private readonly options: PlotOptions = {},
  ) {
    this.id = Plot.issue();
    this.#features = options.features ?? DEFAULT_OPTIONS.features;
    this.rename(`Plot ${this.id}`);
  }

  abstract readonly kind: string;
  abstract get area(): number;
  abstract perimeter(): number;
  protected abstract widthAt(distance: number): number;

  get soil(): Soil {
    return this.options.soil ?? DEFAULT_OPTIONS.soil;
  }

  get features(): Feature {
    return this.#features;
  }

  set features(value: Feature) {
    this.#features = value & Feature.All;
  }

  has(feature: Feature): boolean {
    return (this.#features & feature) === feature;
  }

  rename(label: string): this {
    this.label = label.trim();
    return this;
  }

  plant(family: Family): this;
  plant(families: readonly Family[]): this;
  plant(input: Family | readonly Family[]): this {
    this.crops.push(...(typeof input === "string" ? [input] : input));
    return this;
  }

  /** How many plants of a family fit, row by row, over the given depth in metres. */
  capacity(family: Family, depth: number): number {
    const { row, plant } = SPACING[family];
    let total = 0;
    for (let distance = row / 2; distance < depth * Unit.Metre; distance += row) {
      total += Math.floor((this.widthAt(distance / Unit.Metre) * Unit.Metre) / plant);
    }
    return total;
  }

  isRound(): this is Circle {
    return this instanceof Circle;
  }

  toString(): string {
    const facing = this.options.facing ? ` facing ${this.options.facing}` : "";
    return `${this.label}: ${this.kind}, ${this.area.toFixed(1)} m², ${Soil[this.soil]}${facing}`;
  }
}

export class Rectangle extends Plot {
  readonly kind: string = "rectangle";

  constructor(
    origin: Point,
    public width: number,
    public depth: number,
    options?: PlotOptions,
  ) {
    super(origin, options);
    assert(width * depth >= Plot.MIN_AREA, "The plot is too small");
  }

  get area() {
    return this.width * this.depth;
  }

  perimeter() {
    return 2 * (this.width + this.depth);
  }

  protected widthAt(distance: number) {
    return distance <= this.depth ? this.width : 0;
  }
}

export class Square extends Rectangle {
  declare tenant?: MemberId;
  readonly kind = "square";

  constructor(side: number);
  constructor(side: number, origin: Point);
  constructor(side: number, origin: Point = Geometry.ORIGIN) {
    super(origin, side, side);
  }

  toString(): string {
    return `${super.toString()} [${this.crops.join("+") || "fallow"}]`;
  }
}

export class Circle extends Plot {
  readonly kind = "circle";

  public constructor(
    centre: Point,
    readonly radius: number,
  ) {
    super(centre, { soil: Soil.Sand, facing: Facing.South });
  }

  get area(): number {
    return Math.PI * this.radius ** 2;
  }

  perimeter(): number {
    return 2 * Math.PI * this.radius;
  }

  protected widthAt(distance: number): number {
    const offset = distance - this.radius;
    return 2 * Math.sqrt(Math.max(0, this.radius ** 2 - offset ** 2));
  }
}

export namespace Geometry {
  export const ORIGIN: Point = { x: 0, y: 0 };

  export function distance(a: Point, b: Point = ORIGIN): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  export namespace Compass {
    const opposites: Record<Facing, Facing> = {
      [Facing.North]: Facing.South,
      [Facing.East]: Facing.West,
      [Facing.South]: Facing.North,
      [Facing.West]: Facing.East,
    };
    export const reverse = (facing: Facing) => opposites[facing];
  }
}

import reverseFacing = Geometry.Compass.reverse;

export class Allotment<T extends Plot = Plot> implements Iterable<T> {
  [note: `note-${string}`]: string | undefined;
  private readonly plots = new Map<number, T>();

  constructor(plots: Iterable<T> = []) {
    for (const plot of plots) this.plots.set(plot.id, plot);
  }

  *[Symbol.iterator](): Iterator<T> {
    yield* this.plots.values();
  }

  get(id: number): T {
    return this.plots.get(id)!;
  }

  only<U extends T>(kind: AbstractClass<U>): Allotment<U> {
    return new Allotment([...this].filter((plot): plot is U => plot instanceof kind));
  }

  extremes(order: Comparator<T> = by<T>()): Pair<T | undefined, T> {
    const sorted = [...this].sort(order);
    return sorted.length > 1 ? [sorted[0], sorted[sorted.length - 1]] : [sorted[0]];
  }

  /** Takes plots in their order until the wanted area is reached. */
  enough(area: number, [skip, limit = Infinity]: Span = [0]): T[] {
    const plots = [...this].slice(skip);
    const taken: T[] = [];
    while (area > 0 && taken.length < limit) {
      const plot = plots.shift();
      if (!plot) break;
      if (plot.tenant !== undefined) continue;
      taken.push(plot);
      area -= plot.area;
    }
    return taken;
  }

  tenants(): MemberId[] {
    return Array.from(this, (plot) => plot.tenant).filter(isDefined);
  }
}

export function drainage(soil: Soil): "fast" | "fair" | "slow" {
  switch (soil) {
    case Soil.Sand:
    case Soil.Chalk:
      return "fast";
    case Soil.Loam:
      return "fair";
    case Soil.Clay:
      return "slow";
    default:
      return unreachable(soil);
  }
}

export function parseFacing(text: string): Facing | undefined {
  const names = Facing as Dictionary<Facing>;
  return names[text] ?? (text.startsWith("-") ? reverseFacing(names[text.slice(1)]!) : undefined);
}

export default Allotment;
