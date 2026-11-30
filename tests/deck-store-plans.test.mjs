import test from 'node:test';
import assert from 'node:assert/strict';
import {planDeckStores} from '../public/deck-store-plans.js';
import {renderDeckStorePlans} from '../public/deck-store-view.js';
const now=Date.parse('2026-11-30T00:00:00Z'),one='OP18-021',two='ST01-012';
const entry=(number,quantity)=>({number,quantity});
const offer=(shopId,number,price,stockQuantity,extra={})=>({id:`${shopId}:${number}`,shopId,number,price,stockQuantity,stock:'in',verified:true,variant:'normal',language:'ja',condition:'standard',key:`${number}:normal:ja:standard`,observedAt:new Date(now-1000).toISOString(),title:number,url:`https://${shopId}.example/product/1`,...extra});
const snapshot=offers=>({policy:{staleAfterHours:36},shops:[...new Set(offers.map(o=>o.shopId))].map(id=>({id,name:id,enabled:true,origin:`https://${id}.example`})),offers});

test('complete one-store rankings use confirmed quantities, show ties and exclude partial or unknown quantities',()=>{
 const data=snapshot([offer('a',one,100,4),offer('b',one,90,4),offer('c',one,90,4),offer('partial',one,1,3),offer('unknown',one,1,null)]);
 const plans=planDeckStores([entry(one,4)],data,{now});
 assert.deepEqual(plans.complete.map(p=>[p.shop.id,p.base.total]),[['b',360],['c',360],['a',400]]);
 assert.deepEqual(plans.partial.map(p=>p.shop.id),['partial']);assert.deepEqual(plans.unavailable.map(p=>p.shop.id),['unknown']);
 const html=renderDeckStorePlans(plans,data.shops);assert.equal((html.match(/deck-store-rank">1位/g)||[]).length,2);
 assert.match(html,/送料込み参考合計/);assert.match(html,/在庫枚数未確認/);assert.match(html,/参考合計 ¥4/);
});
test('primary stock is preserved and only missing copies are bought elsewhere without reusing the primary inventory',()=>{
 const data=snapshot([offer('a',one,100,2),offer('b',one,30,4)]),plans=planDeckStores([entry(one,4)],data,{now});
 const p=plans.partial.find(p=>p.shop.id==='a');
 assert.equal(p.base.subtotal,200);assert.deepEqual(p.missing.map(r=>[r.number,r.quantity]),[[one,2]]);
 assert.equal(p.oneStore[0].quote.total,60);assert.equal(p.oneStore[0].total,260);assert.equal(p.split.total,260);
 assert.equal(p.split.quote.rows[0].allocations[0].quantity,2);assert.equal(p.split.quote.rows[0].allocations[0].offer.shopId,'b');
 assert.equal(p.base.pricedQuantity+p.split.quote.pricedQuantity,4);
});
test('compare a two-store completion with a cheaper multi-store completion and retain equal single-store supplements',()=>{
 const data=snapshot([offer('a',one,10,4),offer('b',two,90,1),offer('c',two,5,1),offer('d',two,60,2),offer('e',two,60,2)]);
 const p=planDeckStores([entry(one,4),entry(two,2)],data,{now}).partial.find(p=>p.shop.id==='a');
 assert.deepEqual(p.oneStore.map(x=>x.shop.id),['d','e']);assert.equal(p.oneStore[0].total,160);
 assert.equal(p.split.total,105);assert.equal(p.split.shops.length,2);
 assert.deepEqual(p.split.quote.rows[0].allocations.map(a=>[a.offer.shopId,a.quantity]),[['c',1],['d',1]]);
});
test('missing cards never turn into a full total, and sold-out/stale/unknown listings cannot complete a supplement',()=>{
 const data=snapshot([offer('a',one,10,2),offer('b',one,20,1),offer('out',one,1,100,{stock:'out'}),offer('old',one,1,100,{observedAt:new Date(now-37*3600000).toISOString()}),offer('unknown',one,1,null),offer('state',one,1,100,{stock:'unknown'})]);
 const plans=planDeckStores([entry(one,4),entry(two,1)],data,{now}),p=plans.partial.find(p=>p.shop.id==='a');
 assert.equal(plans.complete.length,0);assert.equal(p.oneStore.length,0);assert.equal(p.split.total,null);assert.equal(p.split.missingQuantity,2);assert.equal(p.split.subtotal,40);
 assert.deepEqual(p.split.quote.rows.filter(r=>r.missingQuantity).map(r=>[r.number,r.missingQuantity]),[[one,1],[two,1]]);
 const html=renderDeckStorePlans(plans,data.shops);assert.match(html,/全体の合計は出せません/);assert.match(html,/補充後も 2枚が未算出/);
});
test('explicit selections are respected across the primary and supplement, including alternative prints and missing selection IDs',()=>{
 const data=snapshot([offer('a',one,10,4),offer('b',two,50,2,{id:'chosen',variant:'parallel',verified:false,key:'alternative'}),offer('c',two,1,2)]);
 const entries=[entry(one,4),entry(two,2)],selectedOffers={[two]:'chosen'};
 const p=planDeckStores(entries,data,{now,selectedOffers}).partial.find(p=>p.shop.id==='a');
 assert.deepEqual(p.oneStore.map(x=>x.shop.id),['b']);assert.equal(p.split.total,140);assert.equal(p.split.quote.rows[0].allocations[0].offer.id,'chosen');
 const missing=planDeckStores(entries,data,{now,selectedOffers:{[two]:'gone'}}).partial.find(p=>p.shop.id==='a');assert.equal(missing.split.total,null);assert.equal(missing.oneStore.length,0);
 const limited=planDeckStores([entry(two,3)],data,{now,selectedOffers}).partial.find(p=>p.shop.id==='b');assert.equal(limited.split.total,null);assert.equal(limited.split.quote.pricedQuantity,0);
});
test('partial stores rank by verified coverage; an empty primary cannot masquerade as a completion plan',()=>{
 const data=snapshot([offer('a',one,1,1),offer('b',one,100,3),offer('zero',one,1,0)]);
 const plans=planDeckStores([entry(one,4)],data,{now});assert.deepEqual(plans.partial.map(p=>p.shop.id),['b','a']);
 assert.equal(plans.unavailable[0].split,null);assert.equal(plans.unavailable[0].oneStore.length,0);
 const empty=planDeckStores([],data,{now});assert.equal(empty.complete.length,0);assert.equal(empty.partial.length,0);
});
test('store names, card names and product link markup are escaped and supplementation includes observation dates',()=>{
 const data=snapshot([offer('a',one,1,2),offer('b',one,10,2)]);data.shops[0].name='<img onerror="bad">';
 const html=renderDeckStorePlans(planDeckStores([entry(one,4)],data,{now}),data.shops,{[one]:{name:'<script>bad</script>'}});
 assert.match(html,/&lt;img/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>|<img /);
 assert.match(html,/datetime="2026-11-29T23:59:59.000Z"/);assert.match(html,/計2店舗/);assert.match(html,/data-deck-stock="confirmed"/);
});
