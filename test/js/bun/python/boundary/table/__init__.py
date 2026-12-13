"""Lines of `code ~ result`. Code after `js` is JavaScript. Both see the globals of the caller. Statements end with a semicolon and a space."""
import js, re, sys, unittest

J = js.eval


def outcome(function):
    try:
        return re.sub(' at 0x\\w+', '', repr(function()))
    except Exception as error:
        return f'!{type(error).__name__}: {error}'


def function_of(code, names):
    *statements, last = code.removeprefix('js ').split('; ')
    if code.startswith('js '):
        used = [name for name in names if re.search(f'\\b{name}\\b', code)]
        return J(f'"use strict"; ({", ".join(used)}) => () => {{ {"; ".join([*statements, "return " + last])} }}')(*map(names.get, used))
    exec('def function():\n' + ''.join(f'    {line}\n' for line in [*statements, 'return ' + last]), names, result := {})
    return result['function']


def check(**tables):
    names = sys._getframe(1).f_globals
    def test_of(table):
        def test(self):
            for code, expected in (line.rsplit(' ~ ', 1) for line in table.strip().split('\n')):
                with self.subTest(code):
                    function = function_of(code, names)
                    self.assertEqual({outcome(function) for _ in range(40)}, {expected})
        return test
    names['Tables'] = type('Tables', (unittest.TestCase,), {'test_' + name: test_of(table) for name, table in tables.items()})
    unittest.main()
