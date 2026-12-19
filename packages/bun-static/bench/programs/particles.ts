// Small immutable vectors, stored in long-lived objects.
class Vec {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
  ) {}
  add(o: Vec) {
    return new Vec(this.x + o.x, this.y + o.y, this.z + o.z);
  }
  scale(k: number) {
    return new Vec(this.x * k, this.y * k, this.z * k);
  }
  dot(o: Vec) {
    return this.x * o.x + this.y * o.y + this.z * o.z;
  }
}

interface Particle {
  position: Vec;
  velocity: Vec;
}

function step(particles: Particle[]) {
  for (const p of particles) {
    const r2 = p.position.dot(p.position) + 0.5;
    p.velocity = p.velocity.add(p.position.scale(-0.01 / (r2 * Math.sqrt(r2))));
    p.position = p.position.add(p.velocity.scale(0.01));
  }
}

function main(steps: number) {
  const particles: Particle[] = [];
  for (let i = 0; i < 500000; i++)
    particles.push({
      position: new Vec((i % 97) / 50, (i % 89) / 40, (i % 83) / 30),
      velocity: new Vec(0.1, -0.2, 0.05),
    });
  for (let i = 0; i < steps; i++) step(particles);
  console.log(particles.reduce((sum, p) => sum + p.velocity.dot(p.velocity), 0).toFixed(4));
}

main(Number(process.argv[2]));
