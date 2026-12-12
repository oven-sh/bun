use crate::*;
use foldhash::{HashMap, HashMapExt};
use std::sync::Arc;
use tokio::sync::SetOnce;

type Records = Vec<(i32, Arc<str>)>;

async fn build(words: &[&str], i: usize, results: &[SetOnce<Records>]) {
    let mut inputs = vec![];
    if i >= 64 {
        for k in [1, 8, 29] {
            inputs.push(results[(i & !63) - 64 + ((i + k) & 63)].wait().await);
        }
    }
    let name = |k: usize| [words[(i * 7919 + k * 31) % words.len()], ".o"].concat();
    let own: Vec<_> = (0..500).map(name).map(Arc::from).collect();
    let mut scores = HashMap::<&Arc<str>, i32>::with_capacity((inputs.len() + 1) * own.len());
    for (score, name) in inputs.into_iter().flatten() {
        *scores.entry(name).or_insert(0) += score;
    }
    scores.extend(own.iter().zip(0..));
    let mut all: Vec<_> = scores
        .into_iter()
        .map(|(name, score)| (tasks::churn(score ^ i as i32, 4) >> 8 & 65535, name))
        .collect();
    all.sort_unstable();
    let kept = all[..500]
        .iter()
        .map(|&(score, name)| (score, name.clone()));
    results[i].set(kept.collect()).unwrap();
}

pub fn run(size: usize) {
    let words = lines("words.txt");
    let runtime = tasks::runtime();
    let work = async move {
        let results = &*vec![SetOnce::new(); size].leak();
        for i in 0..size {
            tokio::spawn(build(words, i, results));
        }
        for result in results {
            result.wait().await;
        }
        results
    };
    measure(
        || runtime.block_on(runtime.spawn(work)).unwrap(),
        |results| {
            results
                .iter()
                .flat_map(|result| result.get().unwrap())
                .flat_map(|(score, name)| [hash_of(name.as_bytes()), *score])
                .fold(0, mix)
                .into()
        },
    );
}
