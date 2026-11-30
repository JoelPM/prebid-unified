import pathlib
d = pathlib.Path(__file__).parent / 'ts'
src = (d / 'auction.ts').read_text().split('\n')
start_post = next(i for i, l in enumerate(src) if l.startswith('function post('))
start_pb = next(i for i, l in enumerate(src) if l.startswith('// Prebid "medium"'))
start_srv = next(i for i, l in enumerate(src) if l.startswith('const server'))
fake = '''import fs from 'node:fs';
const CANNED = fs.readFileSync(new URL('./stub-resp.json', import.meta.url), 'utf8');
// Compute-only stand-in for post(): still JSON-encodes and gzips the outgoing body, but returns the
// stub's 3-bid response bytes instead of doing network I/O.
function post(_uri: string, body: unknown, gzip: boolean, _t: number): Promise<{ status: number; body: string }> {
  let payload: Buffer = Buffer.from(JSON.stringify(body));
  if (gzip) payload = zlib.gzipSync(payload);
  return Promise.resolve({ status: 200, body: CANNED + ' '.repeat(payload.length & 0) });
}
'''
loop = '''const file = process.env.BODY!;
const raw = fs.readFileSync(file, 'utf8');
const N = Number(process.env.N ?? 20000);
for (let i = 0; i < 3000; i++) await auction(raw); // warm-up
const runs: number[] = [];
for (let r = 0; r < 5; r++) {
  const t0 = performance.now();
  for (let i = 0; i < N; i++) await auction(raw);
  runs.push(((performance.now() - t0) * 1000) / N);
}
runs.sort((a, b) => a - b);
console.log(`${file.split('/').pop()}\\tcompute_us_per_auction median=${runs[2].toFixed(1)} min=${runs[0].toFixed(1)} max=${runs[4].toFixed(1)}`);
'''
out = src[:start_post] + [fake] + src[start_pb:start_srv] + [loop]
(d / 'compute.ts').write_text('\n'.join(out))
