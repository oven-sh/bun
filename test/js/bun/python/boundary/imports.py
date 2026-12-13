"""Imports of modules that use top-level await, while the event loop is running."""
import asyncio, builtins, contextvars, gc, importlib, importlib.machinery, importlib.util, os, sys, tempfile, textwrap, threading, traceback, unittest, warnings

PAUSE = 'import asyncio\nawait asyncio.sleep(0)\n'
GATE = 'import shared\nshared.log("start", __name__)\nawait shared.gate\n'


class Imports(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.events = []
        self.shared = sys.modules['shared'] = type(sys)('shared')
        self.shared.gate, self.shared.log = asyncio.Future(), lambda *event: self.events.append(event)
        sys.path.insert(0, self.directory)
        self.addCleanup(sys.path.remove, self.directory)
        self.addCleanup(lambda before=set(sys.modules): [sys.modules.pop(name) for name in set(sys.modules) - before if name[0] in 'abcp' and name[1:2] in '.'])

    def write(self, **modules):
        for name, source in modules.items():
            path = os.path.join(self.directory, *name.replace('_mjs', '.mjs').replace('_init', '_\0').split('_')).replace('\0', '__init__')
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path + '.py' * ('.' not in os.path.basename(path)), 'w') as file:
                file.write(textwrap.dedent(source))
        importlib.invalidate_caches()

    def importer(self, statement):
        exec(f'async def run():\n {statement}\n return locals()', space := {})
        return space['run']()

    async def started(self, statement):
        task = asyncio.create_task(self.importer(statement))
        await asyncio.sleep(0)
        return task

    def assertGone(self, *names):
        for name in names:
            self.assertNotIn(name, sys.modules)
            self.assertIsNone(importlib._bootstrap._get_module_lock(name).owner)

    async def test_through_modules_that_do_not_await(self):
        self.write(a='from b import x\ny = x + 1', b='from c import *', c=PAUSE + 'x = 1')
        import a
        self.assertEqual(a.y, 2)
        self.assertEqual([name for name in sys.modules if name in [*'abc']], ['c', 'b', 'a'])
        self.assertFalse(a.__spec__._initializing)

    async def test_the_loop_does_not_run_beneath_the_module(self):
        self.write(a='import b', b=GATE)
        asyncio.get_running_loop().call_soon(lambda: self.shared.gate.set_result([frame.filename for frame in traceback.extract_stack()]))
        import a
        self.assertEqual([name for name in self.shared.gate.result() if name.startswith(self.directory)], [])

    async def test_task_context_and_handled_exception_are_those_of_the_importer(self):
        self.shared.var = contextvars.ContextVar('var')
        look = 'shared.log(asyncio.current_task(), sys.exception(), shared.var.get())\n'
        self.write(a=f'import asyncio, shared, sys\n{look}import b\n{look}shared.var.set(3)', b=f'import asyncio, shared, sys\n{look}await asyncio.sleep(0)\n{look}')
        self.shared.var.set(1)
        try:
            raise (error := KeyError())
        except KeyError:
            import a
        self.assertEqual(self.events, [(asyncio.current_task(), error, 1)] * 4)
        self.assertEqual(self.shared.var.get(), 3)

    async def test_frames(self):
        self.write(a='import sys, warnings\nbefore = sys._getframe()\nimport b\nafter = sys._getframe()\nwarnings.warn("old", stacklevel=2)', b=PAUSE)
        with self.assertWarns(UserWarning) as caught:
            import a
        self.assertIs(a.before, a.after)
        self.assertEqual(caught.filename, __file__)

    async def test_call_graph(self):
        self.write(a='\n\nimport b', b=GATE)
        task = await self.started('import a')
        self.assertEqual([(os.path.basename(entry.frame.f_code.co_filename), entry.frame.f_lineno) for entry in asyncio.capture_call_graph(task).call_stack], [('b.py', 3), ('a.py', 3), ('<string>', 2)])
        self.shared.gate.set_result(0)
        await task

    async def test_tracing(self):
        self.write(a='x = 1\nimport b\nx = 2', b=PAUSE)
        def trace(frame, event, arg):
            if frame.f_code.co_filename.endswith('/a.py'):
                self.events.append((event, frame.f_lineno))
                return trace
        sys.settrace(trace)
        try:
            import a
        finally:
            sys.settrace(None)
        self.assertEqual(self.events, [('call', 0), ('line', 1), ('line', 2), ('return', 2), ('call', 2), ('line', 3), ('return', 3)])

    async def test_other_tasks_wait(self):
        self.write(a=GATE + 'x = 1', p_init=GATE + 'x = 2', p_a='from . import x', p_b_init='', p_b_a='from .. import x')
        tasks = [await self.started(f'from {name} import x') for name in ('a', 'a', 'p', 'p.a', 'p.b.a', 'p')]
        self.assertFalse(any(task.done() for task in tasks))
        self.shared.gate.set_result(0)
        self.assertEqual([names['x'] for names in await asyncio.gather(*tasks)], [1, 1, 2, 2, 2, 2])
        self.assertEqual(self.events, [('start', 'a'), ('start', 'p')])

    async def test_tasks_of_the_module_do_not_wait(self):
        self.write(p_init='''
            import asyncio
            async def later():
                await asyncio.sleep(0)
                from . import a
                import p
                return a.x, hasattr(p, 'end')
            early = asyncio.create_task(later())
            from . import b
            end = 1''', p_a='x = 1', p_b='''
            import asyncio, p
            results = await asyncio.gather(p.early, p.later())''')
        import p
        self.assertEqual(p.b.results, [(1, False)] * 2)

    async def test_cycle_between_tasks(self):
        self.write(a=GATE + 'import b\nsaw = hasattr(b, "saw")', b=GATE + 'import c\nsaw = hasattr(c, "saw")', c=GATE + 'import asyncio\nasync def f():\n import a\n return hasattr(a, "saw")\nsaw = await asyncio.create_task(f())')
        tasks = [await self.started(f'from {name} import saw') for name in 'abc']
        self.shared.gate.set_result(0)
        self.assertEqual([names['saw'] for names in await asyncio.gather(*tasks)], [True, True, False])

    async def test_functions_that_cannot_wait_take_what_is_there(self):
        self.write(a='x = 1\n' + GATE + 'y = 2')
        task = await self.started('import a')
        def run():
            from a import x
            with self.assertRaisesRegex(ImportError, 'partially initialized'):
                from a import y
            return x
        self.assertEqual((run(), importlib.import_module('a').x), (1, 1))
        self.shared.gate.set_result(0)
        await task

    async def test_functions_that_cannot_wait_for_the_start(self):
        self.write(a='import b', b='import shared\ntry:\n import c\nfinally:\n shared.log("b")\nawait None', c='import shared\ntry:\n await shared.gate\nfinally:\n shared.log("c")')
        def statement(): import a
        def generator(): import a; yield
        def body():
            class A: import a
        for run in statement, body, lambda: next(generator()), lambda: importlib.import_module('a'), lambda: __import__('a'), lambda: exec('import a', {}), lambda: exec(compile('import a', '', 'exec'), {}):
            with self.assertRaisesRegex(RuntimeError, "cannot wait for 'b'"):
                run()
            self.assertGone('a', 'b', 'c')
        self.assertEqual(self.events, [('c',), ('b',)] * 7)
        asyncio.get_running_loop().call_soon(self.shared.gate.set_result, 1)
        self.assertEqual(await self.shared.gate, 1)

    async def test_await_that_is_not_reached_or_has_nothing_to_wait_for(self):
        self.write(a='async def f(): return 1\nx = await f()\nif __name__ == "__main__":\n await None')
        self.assertEqual(importlib.reload(importlib.import_module('a')).x, 1)

    async def test_failures(self):
        for name in 'ValueError', 'KeyError', 'ImportError', 'SystemExit', 'KeyboardInterrupt', 'GeneratorExit', 'StopAsyncIteration', 'StopIteration':
            self.write(p_init='', p_a=f'import b\nraise {name}("p.a")', b=PAUSE, c='try:\n import p.a\nexcept BaseException as e:\n error = e')
            import c, p
            self.assertIs(type(c.error), getattr(builtins, name))
            self.assertEqual([(os.path.basename(frame.filename), frame.lineno) for frame in traceback.extract_tb(c.error.__traceback__)], [('c.py', 2), ('a.py', 2)])
            self.assertIsNone(c.error.__context__)
            self.assertFalse(hasattr(p, 'a'))
            self.assertEqual(p.__spec__._uninitialized_submodules, [])
            self.assertGone('p.a')
            del sys.modules['b'], sys.modules['c']

    async def test_the_next_importer_tries_again(self):
        self.write(a='import b', b=GATE)
        first, second, third = [await self.started('import a') for _ in range(3)]
        third.cancel()
        first.cancel()
        self.shared.gate = asyncio.sleep(0)
        await second
        self.assertEqual((first.cancelled(), third.cancelled(), self.events), (True, True, [('start', 'b')] * 2))

    async def test_timeouts(self):
        self.write(a='import b', b=GATE, c='import asyncio\ntry:\n async with asyncio.timeout(0):\n  import a\nexcept TimeoutError:\n await asyncio.sleep(0)\n x = 1')
        import c
        self.assertEqual(c.x, 1)
        self.assertGone('a', 'b')

    async def test_module_that_ends_on_cancellation(self):
        self.write(a='from b import x', b='import shared\ntry:\n await shared.gate\nexcept BaseException:\n x = 1')
        task = await self.started('from a import x')
        task.cancel()
        self.assertEqual(await task, {'x': 1})

    async def test_importer_that_is_given_up(self):
        self.write(a='import shared\ntry:\n import b\nfinally:\n shared.log("a")', b='import shared\ntry:\n await shared.gate\nfinally:\n shared.log("b")')
        for give_up in lambda box: box.pop().close(), list.clear, lambda box: box[0].cr_frame.f_locals.update({'a': box.pop()}):
            self.shared.gate = asyncio.Future()
            box = [self.importer('import a')]
            self.assertIs(box[0].send(None), self.shared.gate)
            give_up(box), gc.collect()
            self.assertGone('a', 'b')
        self.assertEqual(self.events, [('b',), ('a',)] * 3)

    async def test_module_that_ignores_that(self):
        self.write(a='import asyncio\ntry:\n await asyncio.sleep(0)\nfinally:\n await asyncio.sleep(0)')
        importer = self.importer('import a')
        importer.send(None)
        with self.assertRaisesRegex(RuntimeError, 'ignored GeneratorExit'):
            importer.close()
        self.assertGone('a')

    async def test_body_that_somebody_else_finishes(self):
        self.write(a='import b', b=PAUSE)
        importer = self.importer('import a')
        importer.send(None)
        self.assertRaises(StopIteration, importer.cr_await.send, None)
        self.assertRaisesRegex(RuntimeError, 'cannot reuse', importer.send, None)
        self.assertGone('a')

    async def test_replaced_and_removed_modules(self):
        self.write(p_init='a = 0', p_a='import sys, p\nsys.modules[__name__] = 1\n' + PAUSE + 'assert p.a == 0', p_b=PAUSE + 'import sys\nsys.modules[__name__] = 2', b='import sys\ndel sys.modules["b"]\n' + PAUSE)
        import p.a, p.b
        self.assertEqual((p.a, p.b), (1, 2))
        with self.assertRaises(KeyError):
            import b
        self.assertGone('b')

    async def test_threads_wait(self):
        self.write(a=GATE + 'x = 1')
        task = await self.started('import a')
        lock = importlib._bootstrap._get_module_lock('a')
        thread = asyncio.create_task(asyncio.to_thread(lambda: importlib.import_module('a').x))
        while not lock.waiters:
            await asyncio.sleep(0)
        self.shared.gate.set_result(0)
        self.assertEqual(await thread, 1)
        await task

    async def test_thread_without_loop(self):
        self.write(a='from b import x', b=PAUSE + 'import js\nx = await js.Bun.sleep(0).then(lambda _: 1)')
        self.assertEqual(await asyncio.to_thread(lambda: importlib.import_module('a').x), 1)

    async def test_replaced_import_function(self):
        self.write(p_init=PAUSE, p_a=PAUSE + 'x = 1')
        original = builtins.__import__
        self.addCleanup(setattr, builtins, '__import__', original)
        for builtins.__import__ in importlib.__import__, lambda *args: original(*args):
            from p.a import x
            del sys.modules['p'], sys.modules['p.a']
        def swallow(name, *args):
            try: return original(name, *args)
            except KeyError: return 5
        builtins.__import__ = swallow
        from p.a import x
        del sys.modules['p'], sys.modules['p.a']
        def fail(name, *args):
            try: return original(name, *args)
            finally: name != 'p' or 1 / 0
        builtins.__import__ = fail
        with self.assertRaises(ZeroDivisionError):
            import p
        self.assertGone('p')

    async def test_loaders(self):
        self.write(a='from b import x', b=PAUSE + 'x = 1', p_init='import importlib\ndef __getattr__(name): return importlib.import_module("b").x')
        class Wrapping(importlib.machinery.SourceFileLoader):
            def exec_module(self, module): super().exec_module(module)
        class Executing(importlib.machinery.SourceFileLoader):
            def exec_module(self, module): exec(self.get_code(self.name), vars(module))
        class Storing(importlib.machinery.SourceFileLoader):
            def exec_module(self, module):
                super().exec_module(module)
                sys.modules[self.name] = module
                import p
        class Finder:
            def find_spec(name, path, target=None):
                return {'a': importlib.util.spec_from_loader('a', loader('a', self.directory + '/a.py')), 'c': importlib.machinery.PathFinder.find_spec('b')}.get(name)
        sys.meta_path.insert(0, Finder)
        self.addCleanup(sys.meta_path.remove, Finder)
        for loader in Wrapping, Executing, Storing:
            from a import x
            del sys.modules['a'], sys.modules['b']
        with self.assertRaisesRegex(RuntimeError, 'cannot wait'):
            import c
        from p import anything
        self.assertEqual(anything, 1)

    async def test_async_generator(self):
        self.write(a=PAUSE + 'x = 1')
        async def numbers():
            yield 0
            from a import x
            yield x
        self.assertEqual([number async for number in numbers()], [0, 1])

    async def test_javascript(self):
        self.write(a='from b import y', b_mjs='import { x } from "./c.py"; import * as a from "./a.py"; await Bun.sleep(0); export const y = x + 1', c=PAUSE + 'import a\nx = 1', p=GATE + 'x = 3')
        from a import y
        import js
        self.assertEqual(y, 2)
        with self.assertRaisesRegex(RuntimeError, 'cannot wait'):
            js.require(self.directory + '/p.py')
        promise = js.import_module(self.directory + '/p.py')
        task = await self.started('from p import x')
        self.shared.gate.set_result(0)
        self.assertEqual(((await promise).x, await task), (3, {'x': 3}))
        self.assertEqual(len(self.events), 2)


unittest.main()
