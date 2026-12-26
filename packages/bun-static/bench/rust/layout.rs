include!("common.rs");

struct Node {
    parent: Option<u32>,
    children: Vec<u32>,
    top: u32,
    height: u32,
}

fn build(nodes: &mut Vec<Node>, parent: Option<u32>, depth: u32, seed: u32) {
    let id = nodes.len() as u32;
    nodes.push(Node {
        parent,
        children: Vec::new(),
        top: 0,
        height: seed % 5,
    });
    if let Some(parent) = parent {
        nodes[parent as usize].children.push(id);
    }
    if depth > 0 {
        for i in 0..2 + seed % 3 {
            build(nodes, Some(id), depth - 1, (seed * 31 + i) % 1009);
        }
    }
}

fn measure(nodes: &mut [Node], id: usize) -> u32 {
    for i in 0..nodes[id].children.len() {
        let child = nodes[id].children[i] as usize;
        nodes[child].top = nodes[id].height;
        nodes[id].height += measure(nodes, child);
    }
    nodes[id].height
}

fn checksum(nodes: &[Node], id: u32) -> u64 {
    let node = &nodes[id as usize];
    let ancestors = std::iter::successors(Some(node), |n| n.parent.map(|p| &nodes[p as usize]));
    ancestors.map(|n| n.top as u64).sum::<u64>()
        + node
            .children
            .iter()
            .map(|&c| checksum(nodes, c))
            .sum::<u64>()
}

fn main() {
    let mut total = 0;
    let mut nodes = Vec::new();
    for n in 0..argument() {
        nodes.clear();
        build(&mut nodes, None, 8, n % 1009);
        measure(&mut nodes, 0);
        total += checksum(&nodes, 0);
    }
    println!("{total}");
}
