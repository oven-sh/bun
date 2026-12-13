use crate::compile::testing::{lower_program_replacing, lower_test_run};
use crate::ir::generated::visit_value_fields;
use crate::ir::{FieldWord, Opcode, ValueId};
use crate::lower::LoweredFile;

/// The arguments object of the first function that makes one, and what its first call takes.
fn find_arguments_object_and_operands<F>(lowered: &[(F, LoweredFile)]) -> (ValueId, Vec<ValueId>) {
    let files = lowered.iter().map(|(_, file)| file);
    let mut functions = files.flat_map(|file| file.fragment.functions.iter());
    let found = functions.find_map(|(_, function)| {
        let values = || function.body.blocks().flat_map(|block| block.values());
        let made = values().find(|value| value.opcode == Opcode::CreateUnmappedArguments)?;
        let call = values().find(|value| value.opcode == Opcode::Call)?;
        let mut operands = Vec::new();
        visit_value_fields(call.opcode, call.fields, 0, &mut |field, at| {
            if matches!(field, FieldWord::Operand) {
                operands.push(ValueId::from_word(call.fields[at]));
            }
        });
        Some((made.id, operands))
    });
    found.expect("a function calls `slice` on its arguments object")
}

#[test]
fn slice_of_the_arguments_takes_the_arguments_object_in_a_test_run() {
    for write in ["", "Function.prototype.call = Function.prototype.bind;"] {
        let text = format!(
            "import {{ test }} from 'bun:test';
{write}
export function rest(first) {{ return Array.prototype.slice.call(arguments, 1); }}
test('a', () => {{}});
"
        );
        let lowered = lower_test_run(&[("a.test.js", &text)]);
        let (object, operands) = find_arguments_object_and_operands(&lowered);
        assert!(operands.contains(&object), "{write}");
    }
}

#[test]
fn slice_of_the_arguments_takes_one_value_for_each_written_argument() {
    let declarations = "declare module \"bun\" {
  type int32 = number & { readonly \"bun.int32\"?: true };
}
";
    for (written, count) in [("arguments", 3), ("arguments, 0", 4)] {
        let main = format!(
            "/// <reference path=\"./bun-declarations.d.ts\" />
import type {{ int32 }} from \"bun\";
export const zero: int32 = 0;
export function all() {{ return Array.prototype.slice.call({written}); }}
"
        );
        let files = [("main.ts", &*main), ("bun-declarations.d.ts", declarations)];
        let lowered = lower_program_replacing(&files, &[]);
        let (object, operands) = find_arguments_object_and_operands(&lowered);
        assert!(!operands.contains(&object), "{written}");
        assert_eq!(operands.len(), count, "{written}");
    }
}
