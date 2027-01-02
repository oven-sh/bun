include!("common.rs");

struct Tree {
    left: Option<Box<Tree>>,
    right: Option<Box<Tree>>,
}

fn build(depth: u32) -> Box<Tree> {
    let child = || (depth > 0).then(|| build(depth - 1));
    Box::new(Tree {
        left: child(),
        right: child(),
    })
}

fn count(tree: &Tree) -> u32 {
    match (&tree.left, &tree.right) {
        (Some(left), Some(right)) => 1 + count(left) + count(right),
        _ => 1,
    }
}

fn main() {
    let max = argument();
    println!("{}", count(&build(max + 1)));
    let long_lived = build(max);
    for depth in (4..=max).step_by(4) {
        let total: u32 = (0..1 << (max - depth + 4))
            .map(|_| count(&build(depth)))
            .sum();
        println!("{depth} {total}");
    }
    println!("{}", count(&long_lived));
}
