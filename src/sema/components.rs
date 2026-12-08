//! The strongly connected components of the import graph, and their levels. Computed once, at the end of loading.
//!
//! The link step resolves exports and aliases one component at a time, each after the components it imports. Everything
//! here depends only on the graph and on program order.

use crate::program::FileId;
use crate::session::Arena;
use bun_sort_by_number::SortByNumber;

pub struct Component<'s> {
    /// In program order.
    pub files: &'s [FileId],
    /// 0 if it imports nothing outside itself. Otherwise one more than the highest level of a component it imports.
    pub level: u32,
    /// Indices in `Components::all` of the other components that its files import, without duplicates.
    pub imports: &'s [u32],
    /// The first file in program order that leads here. An importer can come before this component if it's in an import cycle:
    /// what the last file of a cycle imports can come after the first one.
    pub first_importer: FileId,
}

pub struct Components<'s> {
    /// In program order of their first files.
    pub all: &'s [Component<'s>],
    /// For each `FileId`, the index of its component in `all`, or `u32::MAX` if the file isn't in the program.
    pub of_file: &'s [u32],
}

impl<'s> Components<'s> {
    /// The components of an empty program.
    pub const EMPTY: Components<'static> = Components {
        all: &[],
        of_file: &[],
    };

    /// True if `file` imports a file that comes after it in program order, directly or through other files. Only files that
    /// import each other do.
    pub fn imports_later_file(&self, file: FileId) -> bool {
        let component = self.of_file.get(file.idx());
        let component = component.and_then(|&at| self.all.get(at as usize));
        component.is_some_and(|component| component.files.last() != Some(&file))
    }

    /// `order`: the program's files in program order. `imports(file)`: the files that `file` refers to, in any order,
    /// possibly with duplicates.
    pub fn new(
        order: &[FileId],
        imports: &dyn Fn(FileId) -> Vec<FileId>,
        arena: &'s Arena,
    ) -> Components<'s> {
        // A node is a position in `order`.
        let files = order.iter().map(|file| file.idx() + 1).max().unwrap_or(0);
        let mut node_of = vec![u32::MAX; files];
        for (node, file) in order.iter().enumerate() {
            node_of[file.idx()] = node as u32;
        }
        let edges_of = |&file: &FileId| {
            let imports = imports(file).into_iter();
            let nodes = imports.filter_map(|imported| node_of.get(imported.idx()).copied());
            let mut edges: Vec<u32> = nodes.filter(|&node| node != u32::MAX).collect();
            edges.sort_unstable();
            edges.dedup();
            edges
        };
        let edges: Vec<Vec<u32>> = order.iter().map(edges_of).collect();
        // Numbered by the traversal, so a component has a higher number than every component it imports.
        let (number_of, numbered) = strongly_connected_components(&edges);
        let mut levels = vec![0u32; numbered.len()];
        let mut imports: Vec<Vec<usize>> = vec![Vec::new(); numbered.len()];
        // For each component, the last component found to import it. Used to skip duplicates in `imports`.
        let mut last_importer = vec![usize::MAX; numbered.len()];
        for (number, nodes) in numbered.iter().enumerate() {
            for &imported in nodes.iter().flat_map(|&node| &edges[node]) {
                let imported = number_of[imported as usize] as usize;
                if imported != number {
                    levels[number] = levels[number].max(levels[imported] + 1);
                    if std::mem::replace(&mut last_importer[imported], number) != number {
                        imports[number].push(imported);
                    }
                }
            }
        }
        let mut first_importers: Vec<usize> = numbered.iter().map(|nodes| nodes[0]).collect();
        for number in (0..numbered.len()).rev() {
            for &imported in &imports[number] {
                first_importers[imported] = first_importers[imported].min(first_importers[number]);
            }
        }
        let mut in_program_order: Vec<usize> = (0..numbered.len()).collect();
        in_program_order.sort_by_u64(|&number| numbered[number][0] as u64);
        let mut index_of = vec![0u32; numbered.len()];
        for (index, &number) in in_program_order.iter().enumerate() {
            index_of[number] = index as u32;
        }
        let component = |&number: &usize| Component {
            files: arena.alloc_slice_fill_iter(numbered[number].iter().map(|&node| order[node])),
            level: levels[number],
            imports: arena.alloc_slice_fill_iter(imports[number].iter().map(|&it| index_of[it])),
            first_importer: order[first_importers[number]],
        };
        let index_of_node = |&node: &u32| match number_of.get(node as usize) {
            Some(&number) => index_of[number as usize],
            None => u32::MAX,
        };
        Components {
            all: arena.alloc_slice_fill_iter(in_program_order.iter().map(component)),
            of_file: arena.alloc_slice_fill_iter(node_of.iter().map(index_of_node)),
        }
    }
}

/// Tarjan's algorithm, without recursion. Returns each node's component number, and each component's nodes in ascending
/// order. A component has a higher number than every component it has an edge to.
pub fn strongly_connected_components(edges: &[Vec<u32>]) -> (Vec<u32>, Vec<Vec<usize>>) {
    strongly_connected_components_of(edges.len(), |node| edges[node].as_slice(), None)
}

/// `strongly_connected_components` of `count` nodes whose edges lie where `edges_of` finds them. `no_edge`: an entry that stands for no edge.
pub fn strongly_connected_components_of<'e>(
    count: usize,
    edges_of: impl Fn(usize) -> &'e [u32],
    no_edge: Option<u32>,
) -> (Vec<u32>, Vec<Vec<usize>>) {
    const NOT_VISITED: u32 = u32::MAX;
    #[derive(Clone)]
    struct Node {
        index: u32,
        lowlink: u32,
        is_on_stack: bool,
    }
    let not_visited = Node {
        index: NOT_VISITED,
        lowlink: 0,
        is_on_stack: false,
    };
    let mut nodes = vec![not_visited; count];
    let mut component_of = vec![0u32; count];
    let mut components: Vec<Vec<usize>> = Vec::new();
    let (mut stack, mut visited) = (Vec::new(), 0u32);
    // A node in progress, and how many of its edges have been followed.
    let mut in_progress: Vec<(usize, usize)> = Vec::new();
    for root in 0..count {
        if nodes[root].index != NOT_VISITED {
            continue;
        }
        in_progress.push((root, 0));
        while let Some(&(node, followed)) = in_progress.last() {
            if followed == 0 {
                (nodes[node].index, nodes[node].lowlink) = (visited, visited);
                nodes[node].is_on_stack = true;
                visited += 1;
                stack.push(node);
            }
            if let Some(&next) = edges_of(node).get(followed) {
                in_progress.last_mut().unwrap().1 += 1;
                if Some(next) == no_edge {
                    continue;
                }
                let next = next as usize;
                if nodes[next].index == NOT_VISITED {
                    in_progress.push((next, 0));
                } else if nodes[next].is_on_stack {
                    nodes[node].lowlink = nodes[node].lowlink.min(nodes[next].index);
                }
                continue;
            }
            in_progress.pop();
            if let Some(&(parent, _)) = in_progress.last() {
                nodes[parent].lowlink = nodes[parent].lowlink.min(nodes[node].lowlink);
            }
            if nodes[node].lowlink == nodes[node].index {
                let from = stack.iter().rposition(|&it| it == node).unwrap();
                let mut component = stack.split_off(from);
                for &member in &component {
                    nodes[member].is_on_stack = false;
                    component_of[member] = components.len() as u32;
                }
                component.sort_unstable();
                components.push(component);
            }
        }
    }
    (component_of, components)
}
