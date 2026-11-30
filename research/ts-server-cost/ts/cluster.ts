// Runs auction.ts in WORKERS processes behind node:cluster (the primary round-robins connections),
// the usual way to use more than one core with a single-threaded JS server.
import cluster from 'node:cluster';

if (cluster.isPrimary) {
  const n = Number(process.env.WORKERS ?? 4);
  for (let i = 0; i < n; i++) cluster.fork();
  console.error(`cluster primary ${process.pid} forked ${n} workers`);
} else {
  await import('./auction.ts');
}
