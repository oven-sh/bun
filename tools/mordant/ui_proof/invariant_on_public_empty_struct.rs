#[mordant::invariant(false)]
pub struct Never {} //~ other crates can write this and break the invariant. Make it private. If the type isn't generic and has no cell, `publish = false` also works

#[mordant::ensures(result)]
pub fn read(it: Option<&Never>) -> bool {
    it.is_none()
}
