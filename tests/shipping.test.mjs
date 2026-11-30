import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteShipping,deckShipping,shippingRule,SHIPPING_RULES} from '../public/shipping.js';
import {renderShipping,renderShippingRules,renderShippingWinner} from '../public/shipping-view.js';
import {planDeckStores} from '../public/deck-store-plans.js';
import {renderDeckStorePlans} from '../public/deck-store-view.js';
const now=Date.parse('2026-11-30T00:00:00Z');
const basket=(id,subtotal,quantity=1,missingQuantity=0)=>({rows:[{allocations:[{offer:{shopId:id},subtotal,quantity}]}],missingQuantity});

test('all supported stores have official sources and free shipping thresholds are per order',()=>{
 assert.equal(Object.keys(SHIPPING_RULES).length,12);
 for(const rule of Object.values(SHIPPING_RULES))assert.match(rule.source,/^https:\/\//);
 for(const [id,threshold,fee]of [['fullahead',5500,180],['mercard',5000,260],['raftel',15000,250],['onehappy',30000,320],['tierone',5000,250],['fukufuku',5000,300]]){
  assert.equal(quoteShipping(id,threshold-1,10).fee,fee);
  assert.equal(quoteShipping(id,threshold,10).fee,0);
 }
});
test('size ranges, unknown shops, approximate capacity and minimum order are never mistaken for free shipping',()=>{
 assert.deepEqual([quoteShipping('cardrush',1000,51).fee,quoteShipping('cardrush',1000,51).upperFee],[180,320]);
 assert.equal(quoteShipping('unknown',1000,1).total,null);
 assert.equal(quoteShipping('dorasuta',1000,81).total,null);
 assert.equal(quoteShipping('samurai',1000,31).total,null);
 assert.equal(quoteShipping('samurai',1000,30).fee,220);
 assert.equal(quoteShipping('yuyutei',999,1).total,null);
 assert.equal(quoteShipping('yuyutei',1000,1).total,1000);
 assert.match(quoteShipping('yuyutei',999,1).reason,/あと1円/);
 assert.equal(quoteShipping('mercard',0,0).total,null);
});
test('Torecolo account and quantity tiers switch exactly at Japanese midnight on December 1',()=>{
 const before={now:Date.parse('2026-11-30T14:59:59.999Z')},after={now:Date.parse('2026-11-30T15:00:00Z')};
 assert.equal(quoteShipping('torecolo',2000,51,before).fee,250);
 assert.equal(quoteShipping('torecolo',2000,51,after).fee,350);
 for(const [qty,fee]of [[60,250],[61,300],[120,300],[121,350],[180,350]])assert.equal(quoteShipping('torecolo',2000,qty,{...after,torecoloAccount:'member'}).fee,fee);
 assert.equal(quoteShipping('torecolo',2000,51,{...before,torecoloAccount:'member'}).fee,150);
 assert.equal(quoteShipping('torecolo',2000,51,{...after,torecoloAccount:'ranker'}).fee,200);
 assert.equal(quoteShipping('torecolo',3000,51,{...after,torecoloAccount:'member'}).fee,0);
 assert.equal(quoteShipping('torecolo',3000,51,after).fee,350);
 assert.equal(quoteShipping('torecolo',5000,51,after).fee,0);
 assert.equal(quoteShipping('torecolo',1000,181,after).total,null);
 assert.match(shippingRule('torecolo',after).note,/改定/);
});
test('aggregate allocations once per store and never combine free-shipping thresholds across stores',()=>{
 const combined=deckShipping([basket('mercard',3000,3),basket('mercard',2000,2)]);
 assert.equal(combined.orders.length,1);assert.equal(combined.fee,0);assert.equal(combined.total,5000);
 const separate=deckShipping([basket('mercard',3000,3),basket('tierone',2000,2)]);
 assert.equal(separate.fee,510);assert.equal(separate.total,5510);
 assert.equal(deckShipping([basket('mercard',5000),basket('unknown',2000)]).total,null);
 assert.equal(deckShipping([basket('mercard',5000),basket('yuyutei',999)]).total,null);
 const ranged=deckShipping([basket('cardrush',1000),basket('mercard',500)]);
 assert.equal(ranged.total,1940);assert.equal(ranged.upperTotal,2080);
});
test('partial quotes retain subtotal but never display a full deck total; supplements include both baskets',()=>{
 const partial=basket('mercard',1000,2,2);
 assert.equal(deckShipping(partial).total,null);assert.equal(deckShipping(partial).subtotalWithShipping,1260);
 const complete=deckShipping([partial,basket('tierone',500,2)]);
 assert.equal(complete.total,2010);assert.equal(complete.missingQuantity,0);
 const stillMissing=deckShipping([partial,basket('tierone',250,1,1)]);
 assert.equal(stillMissing.total,null);assert.equal(stillMissing.subtotalWithShipping,1760);
 assert.equal(deckShipping({rows:[],missingQuantity:4}).total,null);
});
test('render shipping totals and reasons without injecting store names, and choose a shipping winner independently of item price',()=>{
 const shops=[{id:'mercard',name:'<img src=x onerror=alert(1)>'},{id:'fullahead',name:'フルアヘッド'}];
 const html=renderShipping(basket('mercard',1000,2),shops);
 assert.match(html,/¥1,260/);assert.match(html,/公式送料/);assert.doesNotMatch(html,/<img/);
 assert.match(renderShipping(basket('yuyutei',999),shops),/最低注文額/);
 assert.match(renderShipping(basket('mercard',1000,2,2),shops),/不足 2枚/);
 const plans={complete:[{shop:shops[0],base:basket('mercard',1000)},{shop:shops[1],base:basket('fullahead',1050)}]};
 const winner=renderShippingWinner(plans,shops);
 assert.match(winner,/フルアヘッド/);assert.match(winner,/¥1,230/);assert.doesNotMatch(winner,/&lt;img/);
 assert.match(renderShippingRules(shops),/2026-11-30/);
 const uncertain={complete:[{shop:{id:'cardrush',name:'厚さ未確認'},base:basket('cardrush',100)},{shop:{id:'raftel',name:'配送先未確認'},base:basket('raftel',15000)}]};
 assert.match(renderShippingWinner(uncertain,shops),/全枚数の在庫と送料額が揃う店舗はありません/);
});
test('real planner integration shows shipping for complete stores, partial stocks and supplemental purchases',()=>{
 const offer=(shopId,number,price,stockQuantity)=>({id:shopId+number,shopId,number,price,stockQuantity,stock:'in',verified:true,variant:'normal',language:'ja',condition:'standard',key:`${number}:normal:ja:standard`,observedAt:new Date(now).toISOString(),url:'https://example.com/card',title:number});
 const data={policy:{staleAfterHours:36},shops:['mercard','tierone','fullahead'].map(id=>({id,name:id})),offers:[offer('mercard','OP18-021',100,2),offer('tierone','OP18-021',200,4),offer('fullahead','OP18-021',300,4)]};
 const plans=planDeckStores([{number:'OP18-021',quantity:4}],data,{now});
 const html=renderDeckStorePlans(plans,data.shops,{}, {now});
 assert.match(html,/¥1,050/); // Tierone full deck 800 + 250.
 assert.match(html,/¥460/); // Mercard partial 200 + 260.
 assert.match(html,/¥1,110/); // Mercard + Tierone: 200 + 400 + 260 + 250.
 assert.match(html,/送料込み参考合計/);
});
