//! Finds matches and writes blocks.

mod block;
mod codes;
mod grams;
mod parser;
mod scratch;
mod window;

pub use block::{AllowedCodes, Block, Plan};
pub use bun_highway::deflate::Bits;
pub use parser::{Effort, InputEnd, Method, Parser};
pub use scratch::Scratch;
pub use window::Window;
