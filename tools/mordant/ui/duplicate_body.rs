// Large functions that differ in a few constants, fields or callees are one
// function with parameters.

#[derive(Clone, Copy, PartialEq, PartialOrd)]
pub enum Level {
    Sum,
    Product,
}

pub enum Op {
    Add,
    Sub,
    Mul,
}

pub struct Parser {
    position: usize,
    nodes: Vec<(Op, usize, usize)>,
    opened: Vec<usize>,
    closed: Vec<usize>,
}
#[allow(error_never_returned)]
impl Parser {
    fn advance(&mut self) -> Result<(), u8> {
        self.position += 1;
        Ok(())
    }

    fn operand(&mut self, level: Level) -> Result<usize, u8> {
        Ok(self.position + level as usize)
    }

    // Flagged once, with the two below as notes.
    pub fn plus(&mut self, level: Level, left: &mut usize) -> Result<bool, u8> {
        if level >= Level::Sum {
            return Ok(false);
        }
        self.advance()?;
        let right = self.operand(Level::Sum)?;
        self.nodes.push((Op::Add, *left, right));
        *left = self.nodes.len() - 1;
        Ok(true)
    }

    pub fn minus(&mut self, level: Level, left: &mut usize) -> Result<bool, u8> {
        if level >= Level::Sum {
            return Ok(false);
        }
        self.advance()?;
        let right = self.operand(Level::Sum)?;
        self.nodes.push((Op::Sub, *left, right));
        *left = self.nodes.len() - 1;
        Ok(true)
    }

    pub fn times(&mut self, level: Level, left: &mut usize) -> Result<bool, u8> {
        if level >= Level::Product {
            return Ok(false);
        }
        self.advance()?;
        let right = self.operand(Level::Product)?;
        self.nodes.push((Op::Mul, *left, right));
        *left = self.nodes.len() - 1;
        Ok(true)
    }

    // Fine: the comparison is another one.
    pub fn power(&mut self, level: Level, left: &mut usize) -> Result<bool, u8> {
        if level > Level::Product {
            return Ok(false);
        }
        self.advance()?;
        let right = self.operand(Level::Product)?;
        self.nodes.push((Op::Mul, *left, right));
        *left = self.nodes.len() - 1;
        Ok(true)
    }

    // Fine: two copies of this size add too little.
    pub fn last_opened_before(&self, position: usize) -> Option<usize> {
        let after = self.opened.partition_point(|it| *it < position);
        let found = self.opened.get(after.checked_sub(1)?)?;
        let distance = position.checked_sub(*found)?;
        (distance < self.nodes.len()).then_some(*found)
    }

    pub fn last_closed_before(&self, position: usize) -> Option<usize> {
        let after = self.closed.partition_point(|it| *it < position);
        let found = self.closed.get(after.checked_sub(1)?)?;
        let distance = position.checked_sub(*found)?;
        (distance < self.nodes.len()).then_some(*found)
    }
}

// Fine: tables differ in every row.
pub fn english_name_of_the_digit(digit: u8, capitalized: bool) -> Option<String> {
    let name = match digit {
        0 => "zero",
        1 => "one",
        2 => "two",
        3 => "three",
        4 => "four",
        5 => "five",
        _ => return None,
    };
    Some(if capitalized { name.to_uppercase() } else { name.to_string() })
}

pub fn german_name_of_the_digit(digit: u8, capitalized: bool) -> Option<String> {
    let name = match digit {
        0 => "null",
        1 => "eins",
        2 => "zwei",
        3 => "drei",
        4 => "vier",
        5 => "fuenf",
        _ => return None,
    };
    Some(if capitalized { name.to_uppercase() } else { name.to_string() })
}

pub fn french_name_of_the_digit(digit: u8, capitalized: bool) -> Option<String> {
    let name = match digit {
        0 => "rien",
        1 => "un",
        2 => "deux",
        3 => "trois",
        4 => "quatre",
        5 => "cinq",
        _ => return None,
    };
    Some(if capitalized { name.to_uppercase() } else { name.to_string() })
}

fn record(source: &str, start: usize, end: usize, severity: u8, text: &str) -> usize {
    source.len() + start + end + severity as usize + text.len()
}

// Fine: wrappers have a common function already.
pub fn record_an_error_with_a_very_long_name_and_many_parameters(
    source_text_of_the_file: &str,
    start_of_the_range_in_bytes: usize,
    end_of_the_range_in_bytes: usize,
) -> usize {
    record(source_text_of_the_file, start_of_the_range_in_bytes, end_of_the_range_in_bytes, 2, "error")
}

pub fn record_a_warning_with_a_very_long_name_and_many_parameters(
    source_text_of_the_file: &str,
    start_of_the_range_in_bytes: usize,
    end_of_the_range_in_bytes: usize,
) -> usize {
    record(source_text_of_the_file, start_of_the_range_in_bytes, end_of_the_range_in_bytes, 1, "warning")
}

pub fn record_a_remark_with_a_very_long_name_and_many_parameters(
    source_text_of_the_file: &str,
    start_of_the_range_in_bytes: usize,
    end_of_the_range_in_bytes: usize,
) -> usize {
    record(source_text_of_the_file, start_of_the_range_in_bytes, end_of_the_range_in_bytes, 0, "remark")
}

fn main() {}

// Fine: the same with long texts.
pub fn help_for_reading(digit: u16, capitalized: bool) -> Option<String> {
    let help = match digit {
        0 => "read 0: a text that is longer than the sixty-four bytes that are recorded",
        1 => "read 1: a text that is longer than the sixty-four bytes that are recorded",
        2 => "read 2: a text that is longer than the sixty-four bytes that are recorded",
        3 => "read 3: a text that is longer than the sixty-four bytes that are recorded",
        4 => "read 4: a text that is longer than the sixty-four bytes that are recorded",
        5 => "read 5: a text that is longer than the sixty-four bytes that are recorded",
        _ => return None,
    };
    Some(if capitalized { help.to_uppercase() } else { help.to_string() })
}

pub fn help_for_writing(digit: u16, capitalized: bool) -> Option<String> {
    let help = match digit {
        0 => "write 0: a text that is longer than the sixty-four bytes that are recorded",
        1 => "write 1: a text that is longer than the sixty-four bytes that are recorded",
        2 => "write 2: a text that is longer than the sixty-four bytes that are recorded",
        3 => "write 3: a text that is longer than the sixty-four bytes that are recorded",
        4 => "write 4: a text that is longer than the sixty-four bytes that are recorded",
        5 => "write 5: a text that is longer than the sixty-four bytes that are recorded",
        _ => return None,
    };
    Some(if capitalized { help.to_uppercase() } else { help.to_string() })
}
