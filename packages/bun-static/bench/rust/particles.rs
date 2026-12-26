include!("common.rs");

#[derive(Clone, Copy)]
struct V(f64, f64, f64);
impl V {
    fn add(self, o: V) -> V {
        V(self.0 + o.0, self.1 + o.1, self.2 + o.2)
    }
    fn scale(self, k: f64) -> V {
        V(self.0 * k, self.1 * k, self.2 * k)
    }
    fn dot(self, o: V) -> f64 {
        self.0 * o.0 + self.1 * o.1 + self.2 * o.2
    }
}
struct Particle {
    position: V,
    velocity: V,
}

fn main() {
    let mut particles: Vec<_> = (0..500000)
        .map(|i| Particle {
            position: V(
                (i % 97) as f64 / 50.,
                (i % 89) as f64 / 40.,
                (i % 83) as f64 / 30.,
            ),
            velocity: V(0.1, -0.2, 0.05),
        })
        .collect();
    for _ in 0..argument() {
        for p in &mut particles {
            let r2 = p.position.dot(p.position) + 0.5;
            p.velocity = p.velocity.add(p.position.scale(-0.01 / (r2 * r2.sqrt())));
            p.position = p.position.add(p.velocity.scale(0.01));
        }
    }
    println!(
        "{:.4}",
        particles
            .iter()
            .map(|p| p.velocity.dot(p.velocity))
            .sum::<f64>()
    );
}
