import { rand, start, done } from "../harness.mjs";
class Vec {
  constructor(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  add(o) {
    return new Vec(this.x + o.x, this.y + o.y, this.z + o.z);
  }
  sub(o) {
    return new Vec(this.x - o.x, this.y - o.y, this.z - o.z);
  }
  scale(k) {
    return new Vec(this.x * k, this.y * k, this.z * k);
  }
  dot(o) {
    return this.x * o.x + this.y * o.y + this.z * o.z;
  }
  unit() {
    return this.scale(1 / Math.sqrt(this.dot(this)));
  }
}
class Sphere {
  constructor(center, radius, color) {
    this.center = center;
    this.radius = radius;
    this.color = color;
  }
  hit(ray) {
    const oc = ray.origin.sub(this.center),
      b = oc.dot(ray.dir),
      d = b * b - oc.dot(oc) + this.radius ** 2;
    if (d < 0) return null;
    const t = -b - Math.sqrt(d);
    return t > 1e-4 ? { t, shape: this } : null;
  }
  normal(p) {
    return p.sub(this.center).unit();
  }
}
class Plane {
  constructor(y, color) {
    this.y = y;
    this.color = color;
  }
  hit(ray) {
    const t = (this.y - ray.origin.y) / ray.dir.y;
    return t > 1e-4 ? { t, shape: this } : null;
  }
  normal() {
    return new Vec(0, 1, 0);
  }
}
const scene = [new Plane(-2, new Vec(0.5, 0.5, 0.5))],
  light = new Vec(1, 2, -1).unit();
for (let i = 0; i < 30; i++)
  scene.push(
    new Sphere(
      new Vec(rand(120) / 10 - 6, rand(60) / 10 - 2, 6 + rand(80) / 10),
      0.4 + rand(8) / 10,
      new Vec(rand(10) / 10, rand(10) / 10, 0.7),
    ),
  );
function nearest(ray) {
  let best = null;
  for (const s of scene) {
    const h = s.hit(ray);
    if (h && (!best || h.t < best.t)) best = h;
  }
  return best;
}
function trace(ray, depth) {
  const h = nearest(ray);
  if (!h) return new Vec(0.2, 0.3, 0.5);
  const p = ray.origin.add(ray.dir.scale(h.t)),
    n = h.shape.normal(p);
  let c = h.shape.color.scale(nearest({ origin: p, dir: light }) ? 0.1 : Math.max(0.1, n.dot(light)));
  if (depth < 3) c = c.add(trace({ origin: p, dir: ray.dir.sub(n.scale(2 * n.dot(ray.dir))) }, depth + 1).scale(0.4));
  return c;
}
start();
let sum = 0;
const N = 1100;
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++)
    sum += Math.round(255 * trace({ origin: new Vec(0, 0, 0), dir: new Vec(x / N - 0.5, 0.5 - y / N, 1).unit() }, 0).x);
done(sum);
