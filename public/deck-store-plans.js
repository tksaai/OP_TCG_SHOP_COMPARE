import {priceDeck,compareDeckStores} from './deck-price.js';

// Buy available copies at the primary store first; quote only the remaining copies.
// Historical prices and unknown inventory quantities cannot complete these plans.
export function planDeckStores(entries,snapshot,{now=Date.now(),selectedOffers={},comparison=null}={}){
  const known={...snapshot,offers:snapshot.offers.filter(o=>Number.isSafeInteger(o.stockQuantity)&&o.stockQuantity>=0)};
  const compared=comparison||compareDeckStores(entries,snapshot,{now,selectedOffers});
  const plans=compared.quotes.map(({shop,quote,confirmedQuote:base})=>{
    const missing=base.rows.filter(r=>r.missingQuantity).map(r=>{
      const full=quote.rows.find(x=>x.number===r.number);
      const reason=full.allocations.some(a=>a.quantityUnconfirmed)?'在庫枚数未確認の掲載あり。店舗で必要枚数を確認してください':full.reference?'不足分は売り切れ参考価格のみ':full.reason||'この店で必要枚数を確認できません';
      return {number:r.number,quantity:r.missingQuantity,reason};
    });
    if(!base.pricedQuantity||!missing.length)return {shop,quote,base,missing,oneStore:[],split:null};
    const otherShops=snapshot.shops.filter(s=>s.id!==shop.id);
    const others={...known,shops:otherShops,offers:known.offers.filter(o=>o.shopId!==shop.id)};
    const finish=q=>({quote:q,total:q.total===null?null:base.subtotal+q.total,subtotal:base.subtotal+(q.subtotal||0),shops:[...new Set(q.rows.flatMap(r=>r.allocations.map(a=>a.offer.shopId)))],missingQuantity:q.missingQuantity});
    const single=otherShops.map(s=>({shop:s,...finish(priceDeck(missing,others,{now,selectedOffers,shopId:s.id}))})).filter(p=>p.total!==null);
    const minimum=Math.min(...single.map(p=>p.total));
    const oneStore=single.filter(p=>p.total===minimum).sort((a,b)=>a.shop.id.localeCompare(b.shop.id));
    const split=finish(priceDeck(missing,others,{now,selectedOffers}));
    return {shop,quote,base,missing,oneStore,split};
  });
  const complete=plans.filter(p=>p.base.quantity>0&&p.base.total!==null).sort((a,b)=>a.base.total-b.base.total||a.shop.id.localeCompare(b.shop.id));
  const partial=plans.filter(p=>p.base.pricedQuantity>0&&p.base.total===null).sort((a,b)=>b.base.pricedQuantity-a.base.pricedQuantity||(a.split.total??Infinity)-(b.split.total??Infinity)||a.base.subtotal-b.base.subtotal||a.shop.id.localeCompare(b.shop.id));
  const unavailable=plans.filter(p=>!p.base.pricedQuantity).sort((a,b)=>b.quote.pricedQuantity-a.quote.pricedQuantity||a.shop.id.localeCompare(b.shop.id));
  return {complete,partial,unavailable};
}
