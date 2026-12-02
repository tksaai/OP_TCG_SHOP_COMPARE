import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeFile} from 'node:fs/promises';
import {readJson} from './lib/http.mjs';
import {buildCollectionReport,seedChecks} from './lib/collection-plan.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function writeCollectionReport(){
  const read=(p,f)=>readJson(path.join(ROOT,p),f);
  const [catalog,snapshot,plan,previous,pages]=await Promise.all([read('public/data/catalog.json',{}),read('public/data/prices.json'),read('.cache/collection-plan.json',null),read('public/data/collection-status.json',{}),read('.cache/collected-pages.json',{})]);
  const state=seedChecks(plan||{checks:previous.checks||{}},pages,snapshot.shops);
  const report=buildCollectionReport(catalog,snapshot,state.checks);
  report.pending=state.pending||{};
  await writeFile(path.join(ROOT,'public/data/collection-status.json'),JSON.stringify(report));
  console.log(`Collection status: ${report.cardCount} cards / ${report.pairCount} card-shop pairs`);
  return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await writeCollectionReport();
