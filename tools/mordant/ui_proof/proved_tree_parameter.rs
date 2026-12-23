pub enum Tree {
    Leaf(u8),
    Not(Box<Tree>),
    Maybe(Box<Tree>),
    Many(Box<Tree>),
    Some(Box<Tree>),
    Ahead(Box<Tree>),
    Behind(Box<Tree>),
    Both(Box<Tree>, Box<Tree>),
    Either(Box<Tree>, Box<Tree>),
}

#[mordant::ensures(result < 2)]
pub fn is_inner(tree: &Tree) -> u8 {
    if let Tree::Leaf(_) = tree { 0 } else { 1 }
}
//~ note: `proved_tree_parameter`: proved 1 function(s), and checked 0 caller(s)
