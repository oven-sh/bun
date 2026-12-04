# runner.py MODULE RESULTS [PATTERN]: appends one line per event; tests already in RESULTS are skipped
import gc, sys, os, unittest, traceback, re
if __name__ == '__main__': # multiprocessing imports this again
    name, path = sys.argv[1:3]
    pattern = sys.argv[3] if len(sys.argv) > 3 else ''
    done = {l.split()[1] for l in open(path, encoding='utf-8', errors='replace') if l.startswith('@@START ')}
    fd = os.open(path, os.O_WRONLY | os.O_APPEND)
    pid = os.getpid()
    def emit(kind, test, text=''):
        if os.getpid() == pid:
            os.write(fd, ('@@%s %s\n%s' % (kind, (test if isinstance(test, str) else type(test).id(test)).replace(' ', '_'), text)).encode('utf-8', 'backslashreplace'))
    class Result(unittest.TestResult):
        def startTest(self, t): emit('START', t); super().startTest(t)
        def addSuccess(self, t): gc.get_freeze_count(); emit('OK', t)
        def addSkip(self, t, why): emit('SKIP', t, str(why) + '\n')
        def addExpectedFailure(self, t, e): emit('OK', t)
        def addUnexpectedSuccess(self, t): emit('OK', t)
        def addFailure(self, t, e): emit('FAIL', t, self._exc_info_to_string(e, t))
        addError = addFailure
        def addSubTest(self, t, s, e):
            if e: emit('FAIL', t, s._subDescription()[:300] + '\n' + self._exc_info_to_string(e, t))
    if os.environ.pop('GARBAGE', None): # what only the collector frees, by type
        import collections
        inner = [0]
        def count(phase, info): inner[0] += info['collected'] if phase == 'stop' else 0
        class Result(Result):
            def startTest(self, t):
                gc.collect(); gc.collect(); gc.disable(); inner[0] = 0; gc.callbacks[:] = [count]; super().startTest(t)
            def addSuccess(self, t):
                gc.callbacks.clear(); gc.garbage.clear(); gc.set_debug(gc.DEBUG_SAVEALL); gc.collect(); gc.set_debug(0)
                found = collections.Counter(type.__dict__['__name__'].__get__(type(o)) for o in gc.garbage); gc.garbage.clear()
                emit('OK', t, repr(dict(found, inner=inner[0])) + '\n')
    def prune(suite):
        suite._tests = [t for t in suite._tests if (prune(t) if isinstance(t, unittest.TestSuite) else t.id().replace(' ', '_') not in done and re.search(pattern, t.id()))]
        return True
    sys.argv[1:] = []
    del sys.path[0]
    try:
        from test import support
        support.use_resources = {}
        support.verbose = 0
        support.check_impl_detail = lambda **guards: support._parse_guards(guards)[0].get('cpython', support._parse_guards(guards)[1])
        suite = unittest.defaultTestLoader.loadTestsFromName(name)
    except unittest.SkipTest as e:
        emit('SKIP', name, str(e) + '\n')
    except BaseException:
        emit('FAIL', name, traceback.format_exc())
    else:
        prune(suite)
        suite.run(Result())
    emit('END', name)
    os._exit(0)
