// Other crates can write the field.

#[mordant::invariant(self.0 > 0)]
pub struct Positive(pub u8); //~ other crates can write this and break the invariant. Make it private. If the type isn't generic and has no cell, `publish = false` also works
