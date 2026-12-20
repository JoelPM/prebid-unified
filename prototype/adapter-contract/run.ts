// PROTOTYPE, throwaway. `node prototype/adapter-contract/run.ts [--verbose] [--only=<adapter>] [--no-browser]`
// (Node 23+, no install). Discovers every `<adapter>/suite.ts`.
// 1. Runs each port's Server part against that bidder's own PBS-Go fixtures, through core-sim.
// 2. Runs each port's Browser part on Prebid.js-shaped input and prints what it sends.
import { readdirSync, existsSync } from 'node:fs';
import { only, runFixtureSuite, type Suite } from './harness.ts';

const here = new URL('./', import.meta.url);
const suites: Suite[] = [];
for (const d of readdirSync(here, { withFileTypes: true })) {
  if (!d.isDirectory() || !existsSync(new URL(`${d.name}/suite.ts`, here))) continue;
  if (only && only !== d.name) continue;
  suites.push((await import(new URL(`${d.name}/suite.ts`, here).href)).suite);
}

console.log('\n== 1. Server parts vs each bidder\'s PBS-Go fixtures ==');
console.log('   pass  = request URI/body/impIDs/headers, bids, type, seat, currency and video JSON-equal');
console.log('   pass* = also expected an error, and one was produced (error text is Core\'s, not PBS-Go\'s)');
console.log('   KD    = a written Known Difference\n');
const totals = suites.map(runFixtureSuite);

if (!process.argv.includes('--no-browser')) {
  console.log('== 2. Browser parts on Prebid.js-shaped input ==\n');
  for (const s of suites) { if (s.browser) { s.browser(); console.log(); } }
}
console.log('== Summary ==\n' + totals.map(t => '  ' + t).join('\n') + '\n');
