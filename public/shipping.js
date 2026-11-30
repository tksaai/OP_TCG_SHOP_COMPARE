// Official single-card delivery guides, manually checked 2026-11-30.
// No shop requests are made while calculating a deck.
export const SHIPPING_CHECKED_AT='2026-11-30';
export const SHIPPING_RULES={
  cardrush:{method:'ゆうパケット',fee:180,upper:320,note:'厚さ1cm 180円・2cm 230円・3cm 320円。梱包後の厚さは未確認。',source:'https://www.cardrush-op.jp/phone/info'},
  yuyutei:{method:'おまかせ便（配送指定なし）',fee:0,minOrder:1000,note:'配送方法は店舗が指定。メール便とは限りません。商品代1,000円以上から注文可能。',source:'https://img.yuyu-tei.jp/sp/info/delivery.php',extraSource:'https://img.yuyu-tei.jp/faq/answer.php?faq_id=38'},
  fullahead:{method:'ゆうパケット',fee:180,freeAt:5500,note:'A4・厚さ2cm・1kg以内に収まる場合。',source:'https://fullahead-onepiece-cardgame.com/html/info.html'},
  dorasuta:{method:'ゆうパケット',fee:250,upper:350,maxCards:80,note:'約80枚まで・梱包サイズで250〜350円。超過時はゆうパック。',source:'https://dorasuta.jp/commerce'},
  raftel:{method:'ゆうパケット',fee:250,upper:350,freeAt:15000,regionUnconfirmed:true,note:'1cm 250円・2cm 300円・3cm 350円。東京都向け料金を確認。配送先・梱包サイズは注文画面で確認。',source:'https://www.tcg-raftel.com/help'},
  mercard:{method:'ゆうパケット',fee:260,freeAt:5000,note:'同じ注文・送り先で判定。',source:'https://www.mercardop.jp/page/paypay'},
  hobby:{method:'ネコポス',fee:220,note:'サイズ・重量超過時は宅配便。',source:'https://www.hobbystation-single.jp/shipping_guide'},
  samurai:{method:'ゆうパケット',fee:220,maxCards:30,note:'約30枚が目安。超過時は配送方法の確認が必要（ネコポス250円の掲載もありますが対応枚数は未確認）。',source:'https://www.torezamunet.com/help'},
  onehappy:{method:'ゆうパケット',fee:320,freeAt:30000,note:'メール便の梱包に収まる場合。',source:'https://www.onehappy.co.jp/view/guide'},
  tierone:{method:'ネコポス',fee:250,freeAt:5000,note:'メール便の梱包に収まる場合。',source:'https://tier-one-onepiece.jp/view/guide'},
  fukufuku:{method:'ゆうパケット',fee:300,freeAt:5000,note:'サイズ超過時はゆうパックに変更される場合があります。',source:'https://onepiece.fukufukutoreka.com/help/tradelaw'},
  torecolo:{method:'ゆうパケット',source:'https://www.torecolo.jp/shop/t/t1066/',extraSource:'https://www.torecolo.jp/shop/t/t20002/'}
};

export function shippingRule(shopId,{now=Date.now(),torecoloAccount='guest'}={}){
  const rule=SHIPPING_RULES[shopId];if(!rule)return null;
  if(shopId!=='torecolo')return {...rule};
  const revised=Number(new Date(now))>=Date.parse('2026-12-01T00:00:00+09:00');
  const member=torecoloAccount==='member',ranker=torecoloAccount==='ranker';
  const increase=revised?100:0;
  return {...rule,fee:(ranker?100:member?150:250)+increase,freeAt:member||ranker?3000:5000,maxCards:180,
    tiers:member?[[60,150+increase],[120,200+increase],[180,250+increase]]:null,
    note:`${ranker?'ランカー（前月購入額上位250位）':member?'会員ログイン購入':'ゲスト購入'}。${revised?'2026/12/1改定料金':'2026/11/30までの料金'}。会員は60枚・120枚・180枚で料金が変わります。181枚以上は宅急便、3万円以上は無料で宅急便へ変更。`};
}

export function quoteShipping(shopId,subtotal,quantity,options={}){
  const rule=shippingRule(shopId,options);
  const result={shopId,subtotal,quantity,rule,fee:null,upperFee:null,total:null,upperTotal:null,reason:''};
  if(!quantity)return {...result,reason:'購入するカードがありません'};
  if(!rule)return {...result,reason:'送料未確認'};
  if(rule.minOrder&&subtotal<rule.minOrder)return {...result,reason:`最低注文額${rule.minOrder.toLocaleString('ja-JP')}円まで商品代があと${(rule.minOrder-subtotal).toLocaleString('ja-JP')}円必要`};
  if(rule.maxCards&&quantity>rule.maxCards)return {...result,reason:`メール便の目安${rule.maxCards}枚を超えています。店舗で配送方法・送料を確認してください`};
  const fee=rule.freeAt&&subtotal>=rule.freeAt?0:rule.tiers?.find(([limit])=>quantity<=limit)?.[1]??rule.fee;
  const upperFee=fee===0?0:rule.upper??fee;
  return {...result,fee,upperFee,total:subtotal+fee,upperTotal:subtotal+upperFee};
}

// Combine actual allocations before applying a shop's free-shipping threshold.
// Missing and sold-out copies never become zero-priced purchases.
// An array is a primary quote followed by quotes for its remaining missing copies;
// only the final quote's missingQuantity remains unfilled.
export function deckShipping(quotes,options={}){
  const list=Array.isArray(quotes)?quotes:[quotes],baskets=new Map();
  for(const quote of list)for(const row of quote.rows)for(const a of row.allocations){
    const b=baskets.get(a.offer.shopId)||{subtotal:0,quantity:0};
    b.subtotal+=a.subtotal;b.quantity+=a.quantity;baskets.set(a.offer.shopId,b);
  }
  const orders=[...baskets].map(([id,b])=>quoteShipping(id,b.subtotal,b.quantity,options));
  const missingQuantity=list.at(-1)?.missingQuantity??0;
  const subtotal=orders.reduce((sum,o)=>sum+o.subtotal,0);
  const calculable=orders.length>0&&orders.every(o=>o.fee!==null);
  const fee=calculable?orders.reduce((sum,o)=>sum+o.fee,0):null;
  const upperFee=calculable?orders.reduce((sum,o)=>sum+o.upperFee,0):null;
  return {orders,subtotal,missingQuantity,fee,upperFee,subtotalWithShipping:fee===null?null:subtotal+fee,total:fee===null||missingQuantity?null:subtotal+fee,upperTotal:upperFee===null||missingQuantity?null:subtotal+upperFee};
}
