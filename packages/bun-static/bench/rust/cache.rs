include!("common.rs");

struct Entry {
    previous: Option<u32>,
    next: Option<u32>,
    key: String,
    name: String,
    scores: [u32; 4],
}

#[derive(Default)]
struct Lru {
    slab: Vec<Entry>,
    entries: Map<String, u32>,
    newest: Option<u32>,
    oldest: Option<u32>,
}

impl Lru {
    fn at(&mut self, i: u32) -> &mut Entry {
        &mut self.slab[i as usize]
    }
    fn unlink(&mut self, i: u32) {
        let Entry { previous, next, .. } = *self.at(i);
        match previous {
            Some(p) => self.at(p).next = next,
            None => self.newest = next,
        }
        match next {
            Some(n) => self.at(n).previous = previous,
            None => self.oldest = previous,
        }
    }
    fn push_front(&mut self, i: u32) -> &Entry {
        self.at(i).previous = None;
        self.at(i).next = self.newest;
        match self.newest.replace(i) {
            Some(n) => self.at(n).previous = Some(i),
            None => self.oldest = Some(i),
        }
        self.at(i)
    }
    fn get(&mut self, id: u32) -> &Entry {
        let key = format!("session:{id}");
        if let Some(&i) = self.entries.get(&key) {
            self.unlink(i);
            return self.push_front(i);
        }
        let entry = Entry {
            previous: None,
            next: None,
            key: key.clone(),
            name: format!("user-{id}@example.com"),
            scores: [id % 7, id % 11, id % 13, id % 17],
        };
        let mut i = self.slab.len() as u32;
        if i == 200000 {
            i = self.oldest.unwrap();
            self.unlink(i);
            let victim = std::mem::replace(self.at(i), entry);
            self.entries.remove(&victim.key);
        } else {
            self.slab.push(entry);
        }
        self.entries.insert(key, i);
        self.push_front(i)
    }
}

fn main() {
    let mut cache = Lru::default();
    let (mut seed, mut total) = (1u32, 0);
    for i in 0..argument() as usize {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        let e = cache.get((seed >> 8) % 600000);
        total += e.name.len() + e.scores[i & 3] as usize;
    }
    println!("{total} {}", cache.entries.len());
}
