import zlib, hashlib, ssl, sqlite3, ctypes, xml.etree.ElementTree as E, pickle
print(zlib.crc32(b'a'), hashlib.sha3_256(b'a').hexdigest()[:8], sqlite3.connect(':memory:').execute('select 1+1').fetchone(), ctypes.CDLL(None).abs(-3), E.fromstring('<a b="1"/>').attrib, '漢'.encode('shift_jis'), pickle.loads(pickle.dumps({1: [2]})))
