"""Integrity check for a Bedrock world folder written by core.js (unzipped .mcworld).
Usage: python3 tools/bedrock/check_world.py <world_dir>
Checks: SST footer magic, block CRC32C, index keys, key sort order, MANIFEST record CRC,
and decodes every SubChunk (0x2f) palette; prints the block names used."""
import sys, os, struct, zlib, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ldb import varint, entries_of
import lenbt
T = [0] * 256
for n in range(256):
    c = n
    for _ in range(8): c = (0x82F63B78 ^ (c >> 1)) if c & 1 else c >> 1
    T[n] = c
def crc32c(b):
    c = 0xFFFFFFFF
    for x in b: c = T[(c ^ x) & 255] ^ (c >> 8)
    return c ^ 0xFFFFFFFF
def mask(c): return ((((c >> 15) | (c << 17)) & 0xFFFFFFFF) + 0xa282ead8) & 0xFFFFFFFF
def read_table(path):
    b = open(path, 'rb').read(); f = b[-48:]; assert f[40:] == bytes.fromhex('57fb808b247547db'), 'bad footer magic'
    p = 0; mo, p = varint(f, p); ms, p = varint(f, p); io_, p = varint(f, p); is_, p = varint(f, p); bad = 0
    def rb(off, sz):
        nonlocal bad
        raw = b[off:off + sz]; t = b[off + sz]; stored = struct.unpack_from('<I', b, off + sz + 1)[0]
        if mask(crc32c(raw + bytes([t]))) != stored: bad += 1
        return raw if t == 0 else zlib.decompress(raw) if t == 2 else zlib.decompress(raw, -15)
    idx, _ = entries_of(rb(io_, is_)); out = []
    for k, v in idx:
        o, q = varint(v, 0); s, q = varint(v, q); ents, _ = entries_of(rb(o, s))
        assert ents[-1][0] == k, 'index key != last key of block'
        out.extend(ents)
    return out, bad
def decode_sub(v):
    assert v[0] == 9 and v[1] == 1; o = 3; bits = v[o] >> 1; o += 1
    if bits == 0:
        npal = struct.unpack_from('<i', v, o)[0]; o += 4; d, o = lenbt.parse(v, o); return [d['name'][1]]
    per = 32 // bits; words = (4096 + per - 1) // per; o += words * 4
    npal = struct.unpack_from('<i', v, o)[0]; o += 4; names = []
    for _ in range(npal): d, o = lenbt.parse(v, o); names.append(d['name'][1])
    assert o == len(v), 'trailing bytes in subchunk'
    return names
w = sys.argv[1]; db = os.path.join(w, 'db')
ldbs = sorted(f for f in os.listdir(db) if f.endswith('.ldb'))
ents, bad, sorted_ok = [], 0, True
for f in ldbs:  # a world written by core.js has one table; Minecraft or Chunker may compact it into several
    e, b = read_table(os.path.join(db, f)); ks = [k[:-8] for k, _ in e]
    sorted_ok = sorted_ok and all(ks[i] <= ks[i + 1] for i in range(len(ks) - 1)); ents += e; bad += b
man = sorted(f for f in os.listdir(db) if f.startswith('MANIFEST-'))[-1]
m = open(os.path.join(db, man), 'rb').read(); ln = struct.unpack_from('<H', m, 4)[0]
names = collections.Counter(); subs = 0
for k, v in ents:
    uk = k[:-8]
    if len(uk) in (10, 14) and uk[-2] == 0x2f:
        subs += 1
        for n in set(decode_sub(v)): names[n] += 1
print('entries', len(ents), '| crc failures', bad, '| keys sorted', sorted_ok,
      '| manifest', man, 'crc ok', mask(crc32c(m[6:7] + m[7:7 + ln])) == struct.unpack_from('<I', m, 0)[0], '| subchunks', subs)
print('block types:', ', '.join(f'{n.replace("minecraft:", "")}({c})' for n, c in names.most_common()))
ok = bad == 0 and subs > 0
sys.exit(0 if ok else 1)
