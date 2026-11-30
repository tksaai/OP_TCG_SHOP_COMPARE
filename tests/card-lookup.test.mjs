import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {cardLookup} from '../public/shop-search.js';
import {lookupTargets,orderedLookupTargets,promoteLookups,parseRequestedCards,lookupReport} from '../scripts/lib/card-lookup.mjs';
import {nextPage,addDiscovered} from '../scripts/lib/crawl-plan.mjs';
import {parsePage} from '../scripts/lib/adapters.mjs';
test('all enabled stores have observed search or series routes for both reported cards',async()=>{
  const config=JSON.parse(await readFile(new URL('../config/shops.json',import.meta.url),'utf8'));
  for(const shop of config.shops.filter(s=>s.enabled))for(const number of ['EB02-017','OP09-078']){
    const target=cardLookup(shop,number);assert.ok(target,`${shop.id}: ${number}`);assert.equal(new URL(target.url).origin,shop.origin);
    if(target.kind==='search')assert.ok(target.url.includes(number));
  }
});
test('lookup never constructs external or malformed-card URLs',()=>{
  const s={origin:'https://example.com',cardSearch:{path:'https://evil.example/search',parameter:'q'}};
  assert.equal(cardLookup(s,'EB02-017'),null);
  assert.equal(cardLookup({...s,cardSearch:{path:'/search',parameter:'q'}},'../secret'),null);
  assert.throws(()=>parseRequestedCards('EB02-017,$(whoami)'));
  assert.deepEqual(parseRequestedCards('eb02-017, OP09-078 EB02-017'),['EB02-017','OP09-078']);
});
test('a long general queue and first-search pagination cannot starve the second target',()=>{
  const shop={origin:'https://example.com',cardSearch:{path:'/product-list',parameter:'keyword'}};
  const targets=lookupTargets(shop,['EB02-017','OP09-078']),queue=promoteLookups(['https://example.com/old?page=99'],targets),visited=new Set();
  assert.equal(nextPage(queue,visited,[targets[0]]),targets[0]);
  addDiscovered(queue,[targets[0]+'&page=2']);
  assert.equal(nextPage(queue,visited,[targets[1]]),targets[1]);
  assert.ok(queue.includes('https://example.com/old?page=99'));
});
test('sold-out cart listings retain the published sale price and zero stock',()=>{
  const html='<li class="list_item_cell"><a href="/product/42"><span class="goods_name">ナミ【R】{EB02-017}</span></a><p class="selling_price">180円</p><p class="stock">在庫 0枚 SOLD OUT</p></li>';
  const offers=parsePage({adapter:'cardrush'},html,'https://example.com/product-list?keyword=EB02-017').offers;
  assert.equal(offers.length,1);assert.equal(offers[0].price,180);assert.equal(offers[0].stock,'out');assert.equal(offers[0].stockQuantity,0);
});
test('report distinguishes paused, pending, empty and found sold-out products',()=>{
  const shop={id:'a',enabled:true,origin:'https://example.com',cardSearch:{path:'/search',parameter:'q'}};
  const url=cardLookup(shop,'EB02-017').url;
  const report=(pages,offers,enabled=true)=>lookupReport({shops:[{...shop,enabled}]},['EB02-017'],pages,offers)[0];
  assert.equal(report({},[]).status,'pending');assert.equal(report({},[],false).status,'paused');
  assert.equal(report({[url]:{observedAt:'2026-11-23T00:00:00Z',searchEmpty:true}},[]).status,'not_found');
  assert.equal(report({},[{shopId:'a',number:'EB02-017',stock:'out'}]).soldOutCount,1);
});

test('nine requested search cards rotate within five-page runs instead of repeating the first two',()=>{
 const shop={id:'a',origin:'https://example.com',cardSearch:{path:'/search',parameter:'q'}};
 const cards=['EB02-017','EB02-041','EB02-061','OP18-061','OP18-066','OP18-072','OP18-075','OP18-077','OP18-078'];
 const state={},seen=new Set();
 for(let run=0;run<2;run++){
  const targets=orderedLookupTargets(shop,cards,{},[],state),queue=promoteLookups([],targets),visited=new Set();
  for(let i=0;i<5;i++){
   const url=nextPage(queue,visited,[targets[i]],{exact:true});seen.add(new URL(url).searchParams.get('q'));state[url]={checkedAt:run+1};
   addDiscovered(queue,[url+'&page=2']);
  }
 }
 assert.equal(seen.size,9);
});
test('series-only stores refresh the saved later page with the wanted card; unrelated editions are not fetched',()=>{
 const shop={id:'a',origin:'https://example.com',seriesSeeds:{EB02:['/shop/c/c1/']}};
 const root=shop.origin+'/shop/c/c1/',later=shop.origin+'/shop/c/c1_p2/',third=shop.origin+'/shop/c/c1_p3/';
 const pages={[root]:{shopId:'a',offers:[{title:'ナミ EB02-017'}]},[later]:{shopId:'a',offers:[{model:'EB02-061'}]},'https://other.example/shop/c/c1_p2/':{shopId:'a',offers:[{title:'EB02-061'}]}};
 const targets=orderedLookupTargets(shop,['EB02-017','EB02-061'],pages,[],{[root]:{checkedAt:200},[later]:{checkedAt:100}});
 assert.deepEqual(targets,[later,root]);
 const queue=promoteLookups([third],targets),visited=new Set();
 addDiscovered(queue,[shop.origin+'/shop/c/c1_p4/']);
 assert.equal(nextPage(queue,visited,[later],{exact:true}),later);
 assert.equal(nextPage(queue,visited,[root],{exact:true}),root);
 const missing=orderedLookupTargets(shop,['EB02-041'],pages,[third],{});
 assert.ok(missing.includes(root));assert.ok(missing.includes(third));
});
test('the reported deck remains in the bounded automatic watch list for subsequent updates',async()=>{
 const config=JSON.parse(await readFile(new URL('../config/shops.json',import.meta.url),'utf8'));
 for(const number of ['EB02-017','EB02-041','EB02-061','OP18-061','OP18-066','OP18-072','OP18-075','OP18-077','OP18-078'])assert.ok(config.watchCards.includes(number));
 assert.equal(config.policy.maxPagesPerShopPerRun,5);assert.equal(config.policy.maxRequestsPerShopPerDay,20);
});
