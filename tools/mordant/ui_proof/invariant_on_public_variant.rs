// Other crates can construct any variant.

#[mordant::invariant(matches!(self, Sign::Plus))]
pub enum Sign {
    Plus, //~ other crates can write this and break the invariant. Make it private. If the type isn't generic and has no cell, `publish = false` also works
    Minus,
}
