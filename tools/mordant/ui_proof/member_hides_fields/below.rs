#[derive(PartialEq, PartialOrd)]
pub struct Port(u16);

impl Port {
    pub const LEAST: Port = Port(1);
}
