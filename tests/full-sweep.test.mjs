import test from 'node:test';
import assert from 'node:assert/strict';
import {appendSweep,nextSweepPage,deferSweepPage,sweepReport,isBulkPage} from '../scripts/lib/full-sweep.mjs';
import {discoverSeries,withDiscoveredSeries,auditCoverage} from '../scripts/lib/coverage.mjs';
import {parsePage} from '../scripts/lib/adapters.mjs';
import {identify} from '../scripts/lib/identity.mjs';
import {renderSweep} from '../public/sweep-view.js';
const shop={id:'s',name:'Test',origin:'https://example.com',adapter:'cart',enabled:true,seeds:['/product-list'],cardSearch:{path:'/product-list',parameter:'keyword'},seriesSeeds:{}};
const url=n=>shop.origin+'/product-group/'+n;
const policy={staleAfterHours:36,maxRequestsPerShopPerDay:20};
const now=Date.parse('2026-12-01T00:00:00Z');

test('bulk sweep rotates all pages despite continual discovery, auxiliary searches, and process restarts',()=>{
 let queue=appendSweep([],Array.from({length:12},(_,i)=>url(i)),shop),state={},seen=new Set();
 const search=shop.origin+'/product-list?keyword=EB02-061';appendSweep(queue,[search],shop);
 for(let run=0;run<4;run++){
  queue=JSON.parse(JSON.stringify(queue));const visited=new Set();
  for(let i=0;i<5;i++){
   const page=nextSweepPage(queue,visited,shop,state,now+run*3*3600000,i===4?[search]:[]);
   if(page){seen.add(page);state[page]={checkedAt:now+run*3*3600000};}
   appendSweep(queue,[url(100+run*5+i)],shop);
  }
 }
 for(let i=0;i<12;i++)assert.ok(seen.has(url(i)),`starved ${i}`);
 assert.ok(seen.has(search));assert.equal(isBulkPage(shop,search),false);
});
test('recent cached pages do not consume the limited bulk slots and foreign URLs are rejected',()=>{
 const queue=appendSweep([],[url(1),url(2),'https://evil.example/product-list',url(2)],shop);
 const visited=new Set(),state={[url(1)]:{checkedAt:now-1000}};
 assert.equal(queue.length,2);assert.equal(nextSweepPage(queue,visited,shop,state,now),url(2));
 assert.equal(nextSweepPage(queue,visited,shop,state,now),null);
 assert.equal(nextSweepPage(queue,new Set(),shop,state,now+3*3600000),url(1));
});
test('budget exhaustion carries the unrequested page forward instead of silently skipping it',()=>{
 const queue=[url(1),url(2),url(3)];
 for(let run=0;run<4;run++){
  const selected=nextSweepPage(queue,new Set(),shop,{},now);assert.equal(selected,url(1));
  deferSweepPage(queue,selected);assert.equal(queue.length,3);
 }
 const visited=new Set();assert.equal(nextSweepPage(queue,visited,shop,{},now),url(1));
 assert.equal(nextSweepPage(queue,visited,shop,{},now),url(2));
});
test('discovery slots avoid repeating every old page before discovering the next page, while refresh slots stay fair',()=>{
 const queue=[url(1),url(2),url(3)],state={[url(1)]:{checkedAt:now-86400000},[url(2)]:{checkedAt:now-86400000}},visited=new Set();
 assert.equal(nextSweepPage(queue,visited,shop,state,now,[],{preferUnvisited:true}),url(3));
 appendSweep(queue,[url(4)],shop);
 assert.equal(nextSweepPage(queue,visited,shop,state,now,[],{preferUnvisited:true}),url(4));
 appendSweep(queue,[url(5)],shop);
 assert.equal(nextSweepPage(queue,visited,shop,state,now),url(1));
 assert.equal(nextSweepPage(queue,visited,shop,state,now),url(2));
});
test('discovered series survive checkpoint metadata and reprints cannot enter original normal-price groups',()=>{
 const html='<a href="/product-group/23">PRB01 再録</a><a href="https://evil.example/product-group/1">ST01</a>';
 const seriesLinks=discoverSeries(shop,[html]);
 const runtime=withDiscoveredSeries(shop,{[url(0)]:{shopId:'s',seriesLinks}});
 assert.deepEqual(runtime.seriesSeeds.PRB01,[url(23)]);assert.equal(runtime.seriesSeeds.ST01,undefined);
 const product='<li class="list_item_cell"><a href="/product/1"><span class="goods_name">ナミ OP01-016</span><p class="selling_price">100円</p></a></li>';
 const offer=parsePage(runtime,product,url(23)).offers[0];
 assert.equal(offer.sourceSeries,'PRB01');assert.equal(identify(offer,shop,url(23)).verified,false);
 const pages={[url(0)]:{shopId:'s',seriesLinks,offers:[]}};
 const report=auditCoverage({config:{shops:[shop],policy},catalog:{series:[{id:'PRB01'}]},pages,htmlByUrl:{},snapshot:{offers:[]},queues:{s:[url(23)]}});
 assert.equal(report.rows[0].status,'not_collected');
});
test('progress separates unvisited, stale, fresh and unlisted DB cards, and never promises a complete refresh',()=>{
 const pages={[url(1)]:{shopId:'s',observedAt:new Date(now-1000).toISOString()},[url(2)]:{shopId:'s',observedAt:new Date(now-40*3600000).toISOString()}};
 const catalog={'EB02-061':{db:true},'OP18-066':{db:true},'ST01-001':{db:true}};
 const offers=[{shopId:'s',number:'EB02-061',verified:true,observedAt:pages[url(1)].observedAt},{shopId:'s',number:'OP18-066',verified:false,observedAt:pages[url(2)].observedAt}];
 const report=sweepReport({config:{shops:[shop,{...shop,id:'off',enabled:false}],policy},catalog,queues:{s:[url(1),url(2),url(3)]},pages,offers,http:{hosts:{[shop.origin]:{requests:[now-1],cooldown:now+60000}}},now});
 const row=report.shops[0];assert.deepEqual([row.savedPages,row.unvisitedPages,row.freshPages,row.stalePages],[2,1,1,1]);
 assert.deepEqual([row.foundCards,row.freshCards,row.staleCards,row.unseenCards],[2,1,1,1]);assert.equal(row.minimumSweepDays,1);
 const html=renderSweep(report,[{...shop,name:'<script>alert(1)</script>'}]);assert.doesNotMatch(html,/<script>/);assert.match(html,/全カードの更新間隔ではありません/);assert.match(html,/取得停止中/);
});
