import solver from './vendor/lp-solver-1.2.0.js';
import {isFresh} from './compare.js';
import {priceDeck} from './deck-price.js';
import {deckShipping,shippingRule} from './shipping.js';

// All input is an already downloaded snapshot. Never request a shop here.
export function optimizerOffers(entries,snapshot,{now=Date.now(),selectedOffers={},allowUnknown=false}={}){
  const numbers=new Set(entries.map(e=>e.number)),seen=new Set();
  return snapshot.offers.filter(o=>{
    if(!numbers.has(o.number)||seen.has(o.id)||o.stock!=='in'||!Number.isSafeInteger(o.price)||o.price<=0||!isFresh(o,snapshot.policy,now))return false;
    if(selectedOffers[o.number]?o.id!==selectedOffers[o.number]:!o.verified||o.variant!=='normal'||o.language!=='ja'||o.condition!=='standard'||o.key!==`${o.number}:normal:ja:standard`)return false;
    const known=Number.isSafeInteger(o.stockQuantity)&&o.stockQuantity>=0;
    if(known?o.stockQuantity===0:!allowUnknown)return false;
    seen.add(o.id);return true;
  });
}

// Disjoint shipping states encode paid/free shipping, quantity tiers and minimum
// order value. One state per used store; unused stores must receive zero copies.
export function buildPurchaseModel(entries,offers,options={}){
  const model={optimize:'cost',opType:'min',constraints:{},variables:{},ints:{},binaries:{},options:{timeout:options.timeoutMs??4000,tolerance:0,presolve:true}};
  const quantity=entries.reduce((n,e)=>n+e.quantity,0),shops=[...new Set(offers.map(o=>o.shopId))];
  const variables=[];
  for(const [i,e] of entries.entries())model.constraints[`d${i}`]={equal:e.quantity};
  for(const [s,shopId] of shops.entries()){
    const rule=shippingRule(shopId,options);if(!rule)continue;
    const maxQty=Math.min(quantity,rule.maxCards??quantity);
    const maxPrice=entries.reduce((sum,e)=>sum+e.quantity*Math.max(0,...offers.filter(o=>o.shopId===shopId&&o.number===e.number).map(o=>o.price)),0);
    const states=[];let previous=0;
    for(const [limit,fee] of rule.tiers||[[maxQty,rule.fee]]){
      const minQty=previous+1,upperQty=Math.min(limit,maxQty);previous=limit;
      const minPrice=rule.minOrder??0,upperPrice=Math.min(maxPrice,rule.freeAt?rule.freeAt-1:maxPrice);
      if(minQty<=upperQty&&minPrice<=upperPrice)states.push({minQty,maxQty:upperQty,minPrice,maxPrice:upperPrice,fee:rule.upper??fee});
    }
    if(rule.freeAt&&maxPrice>=rule.freeAt)states.push({minQty:1,maxQty,minPrice:Math.max(rule.minOrder??0,rule.freeAt),maxPrice,fee:0});
    model.constraints[`use${s}`]={max:1};
    model.constraints[`qmin${s}`]={min:0};model.constraints[`qmax${s}`]={max:0};
    model.constraints[`pmin${s}`]={min:0};model.constraints[`pmax${s}`]={max:0};
    for(const [t,state] of states.entries()){
      const name=`y${s}_${t}`;model.binaries[name]=1;
      // A fractional tie-break prefers fewer orders without changing yen ranking.
      model.variables[name]={cost:state.fee+1/(shops.length+1),[`use${s}`]:1,[`qmin${s}`]:-state.minQty,[`qmax${s}`]:-state.maxQty,[`pmin${s}`]:-state.minPrice,[`pmax${s}`]:-state.maxPrice};
    }
    for(const o of offers.filter(o=>o.shopId===shopId)){
      const i=entries.findIndex(e=>e.number===o.number),name=`x${variables.length}`;
      const capacity=Math.min(entries[i].quantity,Number.isSafeInteger(o.stockQuantity)&&o.stockQuantity>=0?o.stockQuantity:entries[i].quantity);
      model.constraints[`cap${name}`]={max:capacity};model.ints[name]=1;
      model.variables[name]={cost:o.price,[`d${i}`]:1,[`cap${name}`]:1,[`qmin${s}`]:1,[`qmax${s}`]:1,[`pmin${s}`]:o.price,[`pmax${s}`]:o.price};
      variables.push({name,offer:o,capacity});
    }
  }
  return {model,variables};
}

// Check the returned integer vector and every constraint independently. Timeout
// results and a solver's "feasible" flag alone must never create a purchase quote.
export function validatedVector(model,solution){
  if(!solution?.feasible||solution.bounded===false)return null;
  const vector={},sums={};let cost=0;
  for(const [name,coefficients] of Object.entries(model.variables)){
    const raw=solution[name]??0,value=Math.round(raw);
    if(!Number.isFinite(raw)||Math.abs(raw-value)>1e-5||value<0||(model.binaries[name]&&value>1))return null;
    vector[name]=value;
    for(const [key,coefficient] of Object.entries(coefficients))sums[key]=(sums[key]||0)+coefficient*value;
    cost+=coefficients.cost*value;
  }
  for(const [name,bound] of Object.entries(model.constraints)){
    const value=sums[name]||0;
    if(bound.equal!==undefined&&Math.abs(value-bound.equal)>1e-5||bound.min!==undefined&&value<bound.min-1e-5||bound.max!==undefined&&value>bound.max+1e-5)return null;
  }
  if(!Number.isFinite(solution.result)||Math.abs(cost-solution.result)>0.01)return null;
  return vector;
}

function makeQuote(entries,variables,vector,baseline){
  const rows=entries.map((e,i)=>{
    const allocations=variables.filter(v=>v.offer.number===e.number&&vector[v.name]>0).map(v=>({offer:v.offer,quantity:vector[v.name],subtotal:v.offer.price*vector[v.name],quantityUnconfirmed:!(Number.isSafeInteger(v.offer.stockQuantity)&&v.offer.stockQuantity>=0)}));
    return {...baseline.rows[i],allocations,reference:null,pricedQuantity:e.quantity,missingQuantity:0,subtotal:allocations.reduce((n,a)=>n+a.subtotal,0),reason:''};
  });
  const total=rows.reduce((n,r)=>n+r.subtotal,0);
  return {...baseline,rows,pricedQuantity:baseline.quantity,missingQuantity:0,subtotal:total,total,referenceQuantity:0,referenceSubtotal:total,referenceTotal:total,quantityUnconfirmed:rows.some(r=>r.allocations.some(a=>a.quantityUnconfirmed))};
}

function candidate(quote,options){
  if(quote.total===null||quote.quantity===0)return null;
  const shipping=deckShipping(quote,options);
  return shipping.upperTotal===null?null:{quote,shipping};
}
function cheaper(a,b){
  if(!a)return b;if(!b)return a;
  return b.shipping.upperTotal<a.shipping.upperTotal||b.shipping.upperTotal===a.shipping.upperTotal&&b.shipping.orders.length<a.shipping.orders.length?b:a;
}

// Seed full/single/two-store greedy allocations before the time-bounded MILP.
// Keeping independently valid seeds also provides a result on slow phones.
export function prepareOptimization(entries,snapshot,options={}){
  const offers=optimizerOffers(entries,snapshot,options),data={...snapshot,offers};
  const baseline=priceDeck(entries,data,options),baselinePlan=candidate(baseline,options);
  let best=baselinePlan;
  if(!baseline.missingQuantity){
    const shops=[...new Set(offers.map(o=>o.shopId))];
    for(let a=0;a<shops.length;a++)for(let b=a;b<shops.length;b++){
      const subset={...data,offers:offers.filter(o=>o.shopId===shops[a]||o.shopId===shops[b])};
      best=cheaper(best,candidate(priceDeck(entries,subset,options),options));
    }
  }
  return {offers,baseline,baselinePlan,best};
}

export function optimizePrepared(entries,prepared,options={}){
  if(prepared.baseline.missingQuantity)return {...prepared,status:'missing'};
  const {model,variables}=buildPurchaseModel(entries,prepared.offers,options);
  let best=prepared.best,searchFailed=false;
  try{
    const vector=validatedVector(model,solver.Solve(model));
    if(vector)best=cheaper(best,candidate(makeQuote(entries,variables,vector,prepared.baseline),options));
  }catch{searchFailed=true;}
  // This solver API does not expose a reliable optimality certificate on timeout.
  // Always describe the result as the best feasible candidate found, not a proof.
  return {...prepared,best,status:best?'candidate':'no-plan',searchFailed};
}

export function optimizeDeck(entries,snapshot,options={}){
  const opts={...options,now:options.now??Date.now()};
  return optimizePrepared(entries,prepareOptimization(entries,snapshot,opts),opts);
}
