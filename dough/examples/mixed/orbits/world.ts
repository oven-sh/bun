"use dough";

export class Body {
  vx: number = 0;
  vy: number = 0;
  hits: i32 = 0;
  nearest: Body | null = null;

  constructor(
    readonly name: string,
    public x: number,
    public y: number,
    public mass: number,
  ) {}

  get speed(): number {
    return Math.sqrt(this.vx * this.vx + this.vy * this.vy);
  }

  push(dx: number, dy: number): void {
    this.vx += dx / this.mass;
    this.vy += dy / this.mass;
  }
}

export class World {
  private bodies: Body[] = [];

  add(body: Body): Body {
    this.bodies.push(body);
    return body;
  }

  *[Symbol.iterator](): Generator<Body> {
    for (let i = 0; i < this.bodies.length; i++) yield this.bodies[i];
  }

  step(dt: number): void {
    for (const a of this.bodies) {
      let ax = 0, ay = 0, least = Infinity;
      for (const b of this.bodies) {
        if (a === b) continue;
        const dx = b.x - a.x, dy = b.y - a.y, square = dx * dx + dy * dy + 0.01, pull = b.mass / (square * Math.sqrt(square));
        ax += dx * pull;
        ay += dy * pull;
        if (square >= least) continue;
        least = square;
        a.nearest = b;
      }
      a.vx += ax * dt;
      a.vy += ay * dt;
    }
    for (const a of this.bodies) {
      a.x += a.vx * dt;
      a.y += a.vy * dt;
    }
  }

  energy(): number {
    return this.bodies.reduce<number>((sum, b) => sum + (b.mass * b.speed * b.speed) / 2, 0);
  }
}
