use crate::*;
use foldhash::HashMap;
use rayon::prelude::*;

fn words_of(text: &[u8]) -> impl Iterator<Item = &[u8]> {
    text.split(|&c| !is_word_part(c))
        .filter(|word| !word.is_empty())
}

fn merge_sort<'a>(from: &mut [&'a [u8]], to: &mut [&'a [u8]]) {
    let (length, middle) = (to.len(), to.len() / 2);
    if length < 2 {
        return;
    }
    let ((left, right), (to_left, to_right)) = (from.split_at_mut(middle), to.split_at_mut(middle));
    if length > 4096 {
        rayon::join(|| merge_sort(to_left, left), || merge_sort(to_right, right));
    } else {
        merge_sort(to_left, left);
        merge_sort(to_right, right);
    }
    let (mut i, mut j) = (0, middle);
    for slot in to {
        if j == length || (i < middle && from[i] <= from[j]) {
            *slot = from[i];
            i += 1;
        } else {
            *slot = from[j];
            j += 1;
        }
    }
}

pub fn sort(size: usize) {
    let all = lines("files.txt")
        .iter()
        .flat_map(|path| read(path).leak().split(|&c| c == b'\n'));
    let mut items = Vec::with_capacity(size);
    items.extend(all.take(size));
    let work = || {
        merge_sort(&mut items.clone(), &mut items);
        items
    };
    measure(work, |items| {
        items.iter().map(|line| hash_of(line)).fold(0, mix).into()
    });
}

pub fn suggest(words: &[&str], index: usize, candidates: usize) -> (usize, i32) {
    let word = words[index].as_bytes();
    let row = &mut [0; 64][..word.len()];
    let mut best = (0, 1000);
    for at in (1..=candidates).map(|k| (index + k) % words.len()) {
        row.iter_mut().zip(1..).for_each(|(cell, j)| *cell = j);
        for (c, i) in words[at].bytes().zip(0..) {
            let (mut diagonal, mut left) = (i, i + 1);
            for (cell, &own) in row.iter_mut().zip(word) {
                left = i32::min(diagonal + i32::from(own != c), i32::min(*cell, left) + 1);
                diagonal = std::mem::replace(cell, left);
            }
        }
        if row[word.len() - 1] < best.1 {
            best = (at, row[word.len() - 1]);
        }
    }
    best
}

pub fn suggestions(size: usize, option: &str) {
    let words = lines("words.txt");
    let candidates = option.trim_end_matches(",pooled").parse().unwrap();
    let task = |i| suggest(words, i * 7919 % words.len(), candidates);
    measure(
        || {
            (0..size)
                .into_par_iter()
                .with_max_len(1)
                .map(task)
                .collect::<Vec<_>>()
        },
        |results| {
            results
                .iter()
                .flat_map(|&(at, distance)| [at as i32, distance])
                .fold(0, mix)
                .into()
        },
    );
}

fn fingerprint(block: &[u8]) -> i32 {
    let (mut least, mut previous) = ([i32::MAX; 16], 0);
    for hash in words_of(block).map(hash_of) {
        let mut pair = mix(previous >> 1, hash);
        previous = hash;
        for value in &mut least {
            pair = mix(pair, pair >> 15);
            *value = pair.min(*value);
        }
    }
    least.into_iter().fold(0, mix)
}

fn keys_of_file(text: &[u8]) -> Vec<i32> {
    let mut start = 0;
    let ends = memchr::memmem::find_iter(text, b"\n\n").chain([text.len()]);
    ends.map(|end| fingerprint(&text[std::mem::replace(&mut start, end + 2)..end]))
        .collect()
}

pub fn pipeline(size: usize) {
    let paths = &lines("files.txt")[..size];
    let work = || {
        let (send_text, texts) = crossbeam_channel::bounded(256);
        let (send_keys, keys) = crossbeam_channel::bounded(256);
        std::thread::spawn(move || {
            paths
                .iter()
                .for_each(|path| send_text.send(read(path)).unwrap())
        });
        for (texts, send_keys) in std::iter::repeat_n((texts, send_keys), cores()) {
            std::thread::spawn(move || {
                texts
                    .iter()
                    .for_each(|text| send_keys.send(keys_of_file(&text)).unwrap())
            });
        }
        let mut copies = HashMap::default();
        keys.iter()
            .flatten()
            .for_each(|key| *copies.entry(key).or_insert(0) += 1);
        copies
    };
    measure(work, |copies| {
        copies
            .iter()
            .map(|(&key, &count)| i64::from(mix(key, count)))
            .sum()
    });
}

pub fn wordcount(size: usize) {
    let paths = lines("files.txt");
    let work = || {
        let parts = on_every_core(size, |files| {
            let mut counts = HashMap::<Box<[u8]>, i32>::default();
            for file in files {
                for word in words_of(&read(paths[file])) {
                    match counts.get_mut(word) {
                        Some(count) => *count += 1,
                        None => _ = counts.insert(word.into(), 1),
                    }
                }
            }
            counts
        });
        let merged = parts.into_par_iter().reduce_with(|mut total, part| {
            part.into_iter()
                .for_each(|(word, count)| *total.entry(word).or_insert(0) += count);
            total
        });
        merged.unwrap()
    };
    measure(work, |total| {
        total
            .iter()
            .map(|(word, &count)| i64::from(mix(hash_of(word), count)))
            .sum()
    });
}

fn analyze(word: &[u8]) -> (Vec<Vec<u8>>, i32) {
    let parts: Vec<_> = word
        .chunk_by(|&a, &b| !(a >= b'a' && b < b'a'))
        .map(<[u8]>::to_ascii_lowercase)
        .collect();
    let score = parts.iter().map(|part| hash_of(part) & 15).sum();
    (parts, score)
}

pub fn cache(size: usize) {
    let paths = lines("files.txt");
    let cache = papaya::HashMap::<Box<[u8]>, _, foldhash::fast::RandomState>::default();
    let score_of_file = |file: usize| -> i64 {
        let cache = cache.pin();
        words_of(&read(paths[file]))
            .map(|word| {
                cache
                    .get(word)
                    .unwrap_or_else(|| cache.get_or_insert(word.into(), analyze(word)))
            })
            .map(|(parts, score)| i64::from(*score) + parts.len() as i64)
            .sum()
    };
    measure(
        || on_every_core(size, |files| files.map(score_of_file).sum::<i64>()),
        |totals| totals.iter().sum(),
    );
}
