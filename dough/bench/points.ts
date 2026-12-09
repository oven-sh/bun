import { measure } from "./harness.ts";

class Vec {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
  ) {}
  plus(o: Vec): Vec {
    return new Vec(this.x + o.x, this.y + o.y, this.z + o.z);
  }
  times(k: number): Vec {
    return new Vec(this.x * k, this.y * k, this.z * k);
  }
  cross(o: Vec): Vec {
    return new Vec(this.y * o.z - this.z * o.y, this.z * o.x - this.x * o.z, this.x * o.y - this.y * o.x);
  }
  dot(o: Vec): number {
    return this.x * o.x + this.y * o.y + this.z * o.z;
  }
}

measure(8, () => {
  let at = new Vec(1, 0, 0), speed = new Vec(0, 1, 0.5), energy: number = 0;
  const field = new Vec(0, 0.1, 1);
  for (let i = 0; i < 10000000; i++) {
    const pull = speed.cross(field).plus(at.times(-0.5));
    speed = speed.plus(pull.times(0.0001));
    at = at.plus(speed.times(0.0001));
    energy += speed.dot(speed);
  }
  return Math.floor(energy);
});
