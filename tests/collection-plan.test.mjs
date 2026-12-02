import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {standardStatus} from '../public/standard.js';
import {buildDbCatalog} from '../scripts/lib/db-catalog.mjs';
import {buildCollectionReport,seedChecks,bulkPriority,lookupDue,searchNumber,settlePending} from '../scripts/lib/collection-plan.mjs';
import {orderedLookupTargets} from '../scripts/lib/card-lookup.mjs';
import {nextCatalogLookup} from '../scripts/lib/catalog-lookup.mjs';
import {nextSweepPage} from '../scripts/lib/full-sweep.mjs';
import {PoliteClient} from '../scripts/lib/http.mjs';
import {priceDeck} from '../public/deck-price.js';
import {staleDeckRows,renderStaleDeck} from '../public/stale-reference.js';
import {deckRefreshText,renderDeckRefresh} from '../public/deck-refresh.js';
import {parseRequestedCards} from '../scripts/lib/card-lookup.mjs';
import {collectionCell} from '../public/collection-status.js';
const now=Date.parse('2026-12-02T00:00:00Z'),policy={staleAfterHours:36,cacheTtlHours:3,minIntervalMs:10000,maxRequestsPerShopPerDay:20,timeoutMs:1000};
const shop={id:'s',name:'店',enabled:true,origin:'https://example.com',cardSearch:{path:'/product-list',parameter:'keyword'},seriesSeeds:{OP01:['/old'],OP18:['/new']}};
const offer=(number,extra={})=>({id:number,shopId:'s',number,key:`${number}:normal:ja:standard`,verified:true,variant:'normal',language:'ja',condition:'standard',price:100,stock:'in',stockQuantity:4,observedAt:new Date(now-1000).toISOString(),url:'https://example.com/item',...extra});
const old='OP01-001',fresh='OP18-021';
const catalog={[old]:{db:true,name:'old',blocks:['1'],series:['OP01']},[fresh]:{db:true,name:'new',blocks:['5'],series:['OP18']}};

test('DB imports block updates, reprints and X; bans are not prioritized; JST season transition',()=>{
  const cards=[{cardNumber:old,cardName:'old',block:'①'},{cardNumber:'ST01-011',cardName:'reprint',block:'1'},{cardNumber:'OP01-016',cardName:'X',block:'1'},{cardNumber:'OP06-047',cardName:'ban',block:'2'}];
  const result=buildDbCatalog(cards,{cards:{'ST01-011':[{block:'4'}]}},{entries:{}},{},{superParallelXCardNumbers:['OP01-016'],blockIconOverrides:{}}).catalog;
  assert.equal(standardStatus(old,result[old],now),'extra');
  assert.equal(standardStatus('ST01-011',result['ST01-011'],now),'standard');
  assert.deepEqual(result['OP01-016'].blocks,['X']);assert.equal(standardStatus('OP06-047',result['OP06-047'],now),'banned');
  assert.equal(standardStatus('OP05-001',{blocks:['2']},Date.parse('2027-03-31T14:59:59Z')),'standard');
  assert.equal(standardStatus('OP05-001',{blocks:['2']},Date.parse('2027-03-31T15:00:00Z')),'extra');
  assert.equal(standardStatus(fresh,{},now),'unknown');assert.equal(standardStatus(fresh,catalog[fresh],Date.parse('2030-01-01')),'unknown');
});

test('priority bulk slots and a general slot retain old cards instead of starving them',()=>{
  const queue=['https://example.com/old','https://example.com/new','https://example.com/new?page=2'];
  const predicate=bulkPriority(shop,catalog,{},now),visited=new Set();
  assert.equal(nextSweepPage(queue,visited,shop,{},now,[],{priority:predicate}),queue.at(-1));
  assert.match(queue.at(-1),/\/new$/);
  assert.match(nextSweepPage(queue,visited,shop,{},now,[],{priority:predicate}),/page=2/);
  assert.match(nextSweepPage(queue,visited,shop,{},now),/\/old$/);
});

test('standard lookup first, general lookup still covers old cards and negative cache expires',()=>{
  assert.equal(nextCatalogLookup(shop,catalog,{},[],{preferStandard:true,now}).number,fresh);
  assert.equal(nextCatalogLookup(shop,catalog,{},[],{preferStandard:false,now}).number,old);
  const checks={[fresh]:{outcome:'empty',attemptedAt:new Date(now-86400000).toISOString()}};
  assert.equal(lookupDue(fresh,shop,[],checks,policy,now),false);
  assert.equal(lookupDue(fresh,shop,[],checks,policy,now+7*86400000),true);
  assert.equal(nextCatalogLookup(shop,catalog,{},[],{preferStandard:true,now,checks,policy}).number,old);
  assert.equal(lookupDue(fresh,shop,[offer(fresh)],{},policy,now),false);
});

test('only explicit empty exact-number searches seed no-result evidence, not empty category pages',()=>{
  const query=`https://example.com/product-list?keyword=${fresh}`;
  const plan=seedChecks({}, {[query]:{shopId:'s',searchEmpty:true,observedAt:new Date(now).toISOString()},'https://example.com/new':{shopId:'s',searchEmpty:true,observedAt:new Date(now).toISOString()}},[shop]);
  assert.deepEqual(Object.keys(plan.checks.s),[fresh]);assert.equal(plan.checks.s[fresh].outcome,'empty');
  assert.equal(searchNumber(shop,query+'&page=2'),null);
  assert.equal(searchNumber(shop,`https://evil.example/product-list?keyword=${fresh}`),null);
});

test('full Cartesian report separates stale, sold-out, unvisited, alternate and failed states',()=>{
  const numbers=[old,fresh,'OP18-022','OP18-023','OP18-024','OP18-025'];
  const cat=Object.fromEntries(numbers.map(n=>[n,{db:true,blocks:['5']}]));
  const snapshot={generatedAt:new Date(now).toISOString(),policy,shops:[shop,{...shop,id:'paused',enabled:false}],offers:[offer(old,{observedAt:new Date(now-40*3600000).toISOString()}),offer(fresh,{stock:'out'}),offer('OP18-024',{variant:'parallel'})]};
  const checks={s:{'OP18-023':{attemptedAt:new Date(now).toISOString(),outcome:'empty'},'OP18-025':{attemptedAt:new Date(now).toISOString(),outcome:'failed'}}};
  const report=buildCollectionReport(cat,snapshot,checks,now);
  assert.equal(report.pairCount,12);assert.deepEqual(numbers.map(n=>report.rows[n].s.state),['stale','fresh_out','unseen','not_listed','other','failed']);
  assert.ok(numbers.every(n=>report.rows[n].paused.state==='paused'));
  const retained=collectionCell(shop,[offer(old,{observedAt:new Date(now-40*3600000).toISOString()})],checks.s['OP18-025'],policy,now);
  assert.equal(retained.state,'stale');assert.equal(retained.newerCheck,true);
});

test('stale deck references retain dates and manual selections but cannot fill a purchase quote',()=>{
  const entry=[{number:old,quantity:4}],stale=offer(old,{observedAt:new Date(now-40*3600000).toISOString()}),snapshot={shops:[shop],policy,offers:[stale]};
  const quote=priceDeck(entry,snapshot,{now});assert.equal(quote.total,null);
  assert.equal(staleDeckRows(quote,snapshot,{now})[0].offers[0].id,old);
  assert.equal(staleDeckRows(quote,snapshot,{now,selectedOffers:{[old]:'different'}}).length,0);
  const html=renderStaleDeck(quote,snapshot,{now});assert.match(html,/購入見積もり・送料込みの組み合わせには含めていません/);assert.match(html,/現在は未確認/);
  assert.equal(quote.total,null);
});

test('deck workflow handoff preserves all unique card numbers with no tokens or automatic trigger',()=>{
  const entries=Array.from({length:51},(_,i)=>({number:`OP18-${String(i+1).padStart(3,'0')}`,quantity:1}));
  const text=deckRefreshText([...entries,entries[0]]);assert.equal(parseRequestedCards(text).length,51);
  assert.match(renderDeckRefresh(entries),/actions\/workflows\/collect.yml/);assert.match(renderDeckRefresh(entries),/日次20要求制限の対象外/);
  assert.throws(()=>parseRequestedCards('OP18-001,invalid'));assert.throws(()=>parseRequestedCards(Array.from({length:201},(_,i)=>`P-${String(i).padStart(3,'0')}`).join(',')));
});
test('pending deck requests follow observed search pagination and survive non-normal first pages',()=>{
  const root=`https://example.com/product-list?keyword=${fresh}`,next=root+'&page=2';
  const targets=orderedLookupTargets(shop,[fresh],{},[next]);assert.deepEqual(targets,[root,next]);
  assert.equal(searchNumber(shop,next,{includePages:true}),fresh);
  assert.deepEqual(settlePending([fresh],[{number:fresh,verified:false}],fresh,{morePages:true}),[fresh]);
  assert.deepEqual(settlePending([fresh],[{number:fresh,verified:true}],fresh,{morePages:true}),[]);
  assert.deepEqual(settlePending([fresh],[],fresh,{searchEmpty:true}),[]);
});

test('manual runs can exceed the automatic daily cap, keep spacing, and reserve all requests durably',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'op-manual-'));let clock=now,calls=0;const waits=[];
  const c=await new PoliteClient(dir,policy,{manualDeckRefresh:true,now:()=>clock,sleep:async ms=>{waits.push(ms);clock+=ms;},fetch:async()=>{calls++;return new Response('content');}}).init();
  c.state.hosts[shop.origin]={requests:Array(20).fill(now-1000),last:now-1000,count:20,cooldown:0};
  await c.get(shop.origin+'/a');await c.get(shop.origin+'/b');assert.equal(calls,2);assert.ok(waits.every(ms=>ms>=9000));
  const automatic=await new PoliteClient(dir,policy,{now:()=>clock,fetch:()=>assert.fail('automatic budget must remain capped')}).init();
  await assert.rejects(automatic.get(shop.origin+'/c'),/24時間/);
  const saved=JSON.parse(await readFile(path.join(dir,'http.json'),'utf8'));assert.equal(saved.hosts[shop.origin].requests.length,22);
  assert.equal((await c.get(shop.origin+'/a')).cacheHit,true);assert.equal(calls,2);
  for(let i=2;i<24;i++)await c.get(shop.origin+'/manual-'+i);
  await assert.rejects(c.get(shop.origin+'/overflow'),/今回アクセス上限/);assert.equal(calls,24);
});

test('manual runs still honor robots, 429 and existing cooldowns',async()=>{
  for(const kind of ['robots','429','cooldown']){
    const dir=await mkdtemp(path.join(os.tmpdir(),'op-manual-'));let calls=0;
    const c=await new PoliteClient(dir,policy,{manualDeckRefresh:true,now:()=>now,sleep:async()=>{},fetch:async url=>{calls++;return kind==='robots'?new Response('User-agent: *\nDisallow: /'):new Response('',{status:429});}}).init();
    if(kind==='cooldown')c.state.hosts[shop.origin]={requests:[],last:0,cooldown:now+86400000};
    await assert.rejects(kind==='robots'?c.page(shop.origin+'/list'):c.get(shop.origin+'/list'),kind==='robots'?/robots/:kind==='429'?/429/:/取得休止/);
    assert.equal(calls,kind==='cooldown'?0:1);
  }
});
