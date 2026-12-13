# Runs the programs of found.txt, which once behaved differently. SHOW=name prints the log of one.
import os, re, tempfile, zlib
import target


def replay(part, parts, path=os.path.dirname(os.path.abspath(__file__)) + '/found.txt'):
    with open(path) as file:
        programs = re.findall(r'(?ms)^# (\w+)(.*?)(?=^# \w+|\Z)', file.read())[part::parts]
    with tempfile.TemporaryDirectory() as folder:
        os.chdir(folder)
        target.prepare(sorted({name for _, text in programs for name in re.findall(r'(?m)^ import ([\w.]+)', text)}))
        for name, text in programs:
            reader, writer = os.pipe()
            if not (child := os.fork()):
                os.dup2(writer, 1), os.close(reader), os.close(writer)
                target.run(text)
            os.close(writer)
            with open(reader, 'rb') as file:
                log = re.sub(b'0x[0-9a-f]{5,}', b'0x', file.read())
            print(name, os.waitpid(child, 0)[1], log.decode(errors='replace') if name == os.environ.get('SHOW') else zlib.crc32(log), flush=True)
