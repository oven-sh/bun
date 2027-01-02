include!("common.rs");
use std::fmt::Write;

fn generate(mut seed: u32) -> String {
    let mut text = String::new();
    for _ in 0..20000 {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let r = seed >> 8;
        let method = ["GET", "POST", "PUT", "DELETE"][r as usize & 3];
        let status = if r % 11 == 0 { 500 } else { 200 };
        writeln!(
            text,
            "{method} /api/items/{} {status} {}",
            r % 5003,
            r % 997
        )
        .unwrap();
    }
    text
}

fn main() {
    let mut totals = Map::<String, (u32, u32)>::default();
    for n in 0..argument() {
        for line in generate(n).lines() {
            let mut words = line.split(' ');
            let [method, path, status, time] = std::array::from_fn(|_| words.next().unwrap());
            if status.parse() == Ok(200) {
                let total = totals.entry([method, path].join(" ")).or_default();
                total.0 += 1;
                total.1 += time.parse::<u32>().unwrap();
            }
        }
    }
    let mut slowest: Vec<_> = totals.iter().collect();
    slowest.sort_by_key(|(route, total)| (std::cmp::Reverse(total.1), *route));
    for (route, (count, time)) in &slowest[..3] {
        println!("{route} {count} {time}");
    }
}
