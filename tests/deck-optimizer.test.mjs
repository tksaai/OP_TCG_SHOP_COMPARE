import test from 'node:test';
import assert from 'node:assert/strict';
import {optimizeDeck,optimizerOffers,buildPurchaseModel,validatedVector} from '../public/deck-optimizer.js';
import {renderOptimization,startOptimization} from '../public/deck-optimizer-view.js';
import {quoteShipping} from '../public/shipping.js';
const now=Date.parse('2026-12-01T05:00:00Z'),options={now,timeoutMs:2000};
const A='OP18-021',B='EB02-017';
const offer=(number,shopId,price,extra={})=>({number,shopId,price,id:`${shopId}:${number}:${price}`,key:`${number}:normal:ja:standard`,verified:true,variant:'normal',language:'ja',condition:'standard',stock:'in',stockQuantity:4,observedAt:new Date(now-1000).toISOString(),url:`https://example.com/${shopId}`,title:number,...extra});
const data=offers=>({offers,shops:[...new Set(offers.map(o=>o.shopId))].map(id=>({id,name:id})),policy:{staleAfterHours:36}});
const entries=(quantity=1)=>[{number:A,quantity}];

test('consolidates orders even when individual prices are cheaper at different shops',()=>{
  const result=optimizeDeck([...entries(),{number:B,quantity:1}],data([offer(A,'mercard',100),offer(A,'fullahead',90),offer(B,'mercard',100),offer(B,'fullahead',200)]),options);
  assert.equal(result.baselinePlan.shipping.total,630);
  assert.equal(result.best.shipping.total,460);
  assert.deepEqual(result.best.shipping.orders.map(o=>o.shopId),['mercard']);
});

test('chooses a more expensive listing to cross the free-shipping threshold',()=>{
  const result=optimizeDeck(entries(),data([offer(A,'fukufuku',4900),offer(A,'fukufuku',5000)]),options);
  assert.equal(result.baselinePlan.shipping.total,5200);
  assert.equal(result.best.shipping.total,5000);
  assert.equal(result.best.quote.rows[0].allocations[0].offer.price,5000);
});

test('minimum order is mandatory and can justify a more expensive product',()=>{
  const offers=[offer(A,'yuyutei',400),offer(A,'fullahead',600)];
  assert.equal(optimizeDeck(entries(2),data(offers),options).best.shipping.total,1380);
  const result=optimizeDeck(entries(2),data([...offers,offer(A,'yuyutei',500)]),options);
  assert.equal(result.best.shipping.total,1000);
  assert.equal(result.best.shipping.orders[0].shopId,'yuyutei');
});

test('shipping upper range is used for ranking rather than an optimistic minimum',()=>{
  const result=optimizeDeck(entries(),data([offer(A,'cardrush',100),offer(A,'fullahead',200)]),options);
  assert.equal(result.best.shipping.total,380);assert.equal(result.best.shipping.orders[0].shopId,'fullahead');
});

test('quantity tiers, account selection, and mail capacity constrain the allocation',()=>{
  const result=optimizeDeck(entries(61),data([offer(A,'torecolo',5,{stockQuantity:61})]),{...options,torecoloAccount:'member'});
  assert.equal(result.best.shipping.total,605);
  const guest=optimizeDeck(entries(61),data([offer(A,'torecolo',5,{stockQuantity:61})]),options);
  assert.equal(guest.best.shipping.total,655);
  const over=optimizeDeck(entries(31),data([offer(A,'samurai',5,{stockQuantity:31})]),options);
  assert.equal(over.best,null);assert.equal(over.status,'no-plan');
});

test('splits necessary quantities without duplicating stock; stale and sold-out offers are excluded',()=>{
  const o=offer(A,'fullahead',50,{stockQuantity:2});
  const result=optimizeDeck(entries(4),data([o,{...o},offer(A,'mercard',100,{stockQuantity:2}),offer(A,'tierone',1,{stock:'out'}),offer(A,'torecolo',1,{observedAt:new Date(now-37*3600000).toISOString()})]),options);
  assert.equal(result.best.shipping.total,740);
  assert.deepEqual(result.best.quote.rows[0].allocations.map(a=>a.quantity),[2,2]);
});

test('manual selection pins the exact listing and cannot be silently substituted',()=>{
  const selected=offer(A,'mercard',700,{variant:'parallel',stockQuantity:1});
  const snapshot=data([selected,offer(A,'fullahead',10)]),opts={...options,selectedOffers:{[A]:selected.id}};
  const result=optimizeDeck(entries(),snapshot,opts);
  assert.equal(result.best.shipping.total,960);
  assert.equal(optimizeDeck(entries(2),snapshot,opts).status,'missing');
});

test('unknown quantities are an explicit reference mode, never confirmed stock',()=>{
  const snapshot=data([offer(A,'mercard',100,{stockQuantity:null})]);
  assert.equal(optimizeDeck(entries(4),snapshot,options).best,null);
  const result=optimizeDeck(entries(4),snapshot,{...options,allowUnknown:true});
  assert.equal(result.best.quote.quantityUnconfirmed,true);assert.equal(result.best.shipping.total,660);
});

test('missing prices and unknown shipping cannot produce a zero-priced complete deck',()=>{
  assert.equal(optimizeDeck(entries(),data([]),options).status,'missing');
  assert.equal(optimizeDeck(entries(),data([offer(A,'new-shop',100)]),options).best,null);
  const result=optimizeDeck([...entries(),{number:B,quantity:4}],data([offer(A,'mercard',100)]),options);
  assert.equal(result.best,null);assert.equal(result.baseline.missingQuantity,4);
});

test('invalid integer vectors and constraint violations are rejected independently',()=>{
  const offers=[offer(A,'fullahead',100)],{model}=buildPurchaseModel(entries(),offers,options);
  for(const solution of [{feasible:true,result:280,x0:0.5,y0_0:1},{feasible:true,result:280,x0:5,y0_0:1},{feasible:true,result:100,x0:1},{feasible:false,result:280,x0:1,y0_0:1}])assert.equal(validatedVector(model,solution),null);
});

test('matches exhaustive assignment of small decks including threshold and stock boundaries',()=>{
  let seed=78;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  for(let example=0;example<16;example++){
    const es=[{number:A,quantity:2},{number:B,quantity:1}];
    const offers=[A,B].flatMap(number=>['fukufuku','fullahead','yuyutei'].map(shop=>offer(number,shop,300+rand(2800),{stockQuantity:1+rand(2)})));
    let minimum=Infinity;
    const visit=(i,chosen,counts)=>{
      const number=[A,A,B][i];
      if(!number){
        let total=0;
        for(const shop of new Set(chosen.map(o=>o.shopId))){
          const list=chosen.filter(o=>o.shopId===shop),s=quoteShipping(shop,list.reduce((n,o)=>n+o.price,0),list.length,options);
          if(s.upperTotal===null)return;total+=s.upperTotal;
        }
        minimum=Math.min(minimum,total);return;
      }
      for(const o of offers.filter(o=>o.number===number))if((counts[o.id]||0)<o.stockQuantity)visit(i+1,[...chosen,o],{...counts,[o.id]:(counts[o.id]||0)+1});
    };
    visit(0,[],{});
    const actual=optimizeDeck(es,data(offers),options);
    assert.equal(actual.best?.shipping.upperTotal??Infinity,minimum,`fixture ${example}`);
  }
});

test('reference and incomplete UI states keep uncertainty visible and escape product text',()=>{
  const snapshot=data([offer(A,'mercard',100,{stockQuantity:null,title:'<img src=x>'})]);
  const result=optimizeDeck(entries(),snapshot,{...options,allowUnknown:true});
  const html=renderOptimization({...result,reference:true,done:true},snapshot.shops,{},options);
  assert.match(html,/在庫枚数未確認/);assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img/);
  assert.match(html,/最安を保証するものではありません/);
  const missing=renderOptimization({done:true,missing:[{number:A,quantity:2}]},[],{},options);
  assert.match(missing,/OP18-021 × 2枚/);assert.doesNotMatch(missing,/¥0/);
});

test('cancelled workers cannot overwrite a changed deck; errors preserve a usable candidate',()=>{
  const original=globalThis.Worker,instances=[];
  globalThis.Worker=class{constructor(){instances.push(this);}postMessage(){}terminate(){this.terminated=true;}};
  try{
    const snapshot=data([offer(A,'mercard',100)]),element={innerHTML:''};
    const stop=startOptimization(element,entries(),snapshot,{},options),worker=instances[0];
    stop();element.innerHTML='new deck';worker.onmessage({data:{done:true}});
    assert.equal(element.innerHTML,'new deck');assert.equal(worker.terminated,true);
    startOptimization(element,entries(),snapshot,{},options);
    const result=optimizeDeck(entries(),snapshot,options);
    instances[1].onmessage({data:{...result,done:false}});instances[1].onerror();
    assert.match(element.innerHTML,/¥360/);assert.doesNotMatch(element.innerHTML,/探索中/);
    assert.equal(instances[1].terminated,true);
  }finally{globalThis.Worker=original;}
});
