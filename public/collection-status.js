import {isFresh} from './compare.js';
export const collectionLabels={fresh_in:'在庫あり価格あり',fresh_out:'売り切れ参考価格',fresh_unknown:'在庫未確認の価格',stale:'期限切れ参考価格',other:'別版・状態違いのみ',not_listed:'型番検索で該当なし',failed:'直近の取得失敗',unmatched:'検索済み・型番未検出',unseen:'未確認',paused:'取得停止中'};
export const normalOffer=o=>o.verified&&o.variant==='normal'&&o.language==='ja'&&o.condition==='standard'&&o.key===`${o.number}:normal:ja:standard`;
export function collectionCell(shop,offers,check,policy,now=Date.now()){
  const fresh=offers.filter(o=>normalOffer(o)&&isFresh(o,policy,now));
  const sorted=rows=>[...rows].sort((a,b)=>a.price-b.price||b.observedAt.localeCompare(a.observedAt));
  let offer=sorted(fresh.filter(o=>o.stock==='in'))[0]||sorted(fresh.filter(o=>o.stock==='out'))[0]||sorted(fresh)[0];
  let state=offer?(offer.stock==='in'?'fresh_in':offer.stock==='out'?'fresh_out':'fresh_unknown'):null;
  if(!offer){offer=[...offers.filter(normalOffer)].sort((a,b)=>b.observedAt.localeCompare(a.observedAt)||a.price-b.price)[0];if(offer)state='stale';}
  if(!offer&&offers.length){offer=[...offers].sort((a,b)=>b.observedAt.localeCompare(a.observedAt)||a.price-b.price)[0];state='other';}
  const newerCheck=check&&(!offer||Date.parse(check.attemptedAt)>Date.parse(offer.observedAt));
  // Search failures never erase a previously observed price. Retain both facts.
  if(!state)state=check?.outcome==='empty'?'not_listed':check?.outcome==='failed'?'failed':check?.outcome==='unmatched'?'unmatched':'unseen';
  return {state:shop.enabled?state:'paused',...(offer?{offerId:offer.id,observedAt:offer.observedAt}:{}),...(check?{lastAttemptAt:check.attemptedAt,checkOutcome:check.outcome,...(newerCheck?{newerCheck:true}:{})}:{}),...(shop.enabled?{}:{savedState:state})};
}
