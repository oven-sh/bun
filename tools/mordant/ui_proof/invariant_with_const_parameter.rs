#[mordant::invariant(true)]
pub struct Items<const N: usize>(<[u8; N] as IntoIterator>::Item); //~ `prove` doesn't support invariants on types that may contain a cell or a `&mut` yet
