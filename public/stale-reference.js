import {isFresh} from './compare.js';
import {normalOffer} from './collection-status.js';
import {observedTime} from './offer-view.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function staleDeckRows(quote,snapshot,{shopId='',selectedOffers={},now=Date.now()}={}){
  return quote.rows.filter(r=>r.missingQuantity).map(row=>{
    const byShop=new Map();
    for(const o of snapshot.offers){
      if(o.number!==row.number||shopId&&o.shopId!==shopId||isFresh(o,snapshot.policy,now)||Date.parse(o.observedAt)>now)continue;
      if(selectedOffers[row.number]?o.id!==selectedOffers[row.number]:!normalOffer(o))continue;
      const old=byShop.get(o.shopId);if(!old||o.observedAt>old.observedAt||o.observedAt===old.observedAt&&o.price<old.price)byShop.set(o.shopId,o);
    }
    return {...row,offers:[...byShop.values()].sort((a,b)=>b.observedAt.localeCompare(a.observedAt)||a.price-b.price)};
  }).filter(r=>r.offers.length);
}
export function renderStaleDeck(quote,snapshot,options={}){
  const rows=staleDeckRows(quote,snapshot,options);if(!rows.length)return '';
  return `<details class="deck-stale-reference"><summary>不足カードの過去の参考価格（${rows.length}種類）</summary><p>期限切れのため、購入見積もり・送料込みの組み合わせには含めていません。現在の価格・在庫は未確認です。各店舗の最新の保存価格を表示します。</p>${rows.map(r=>`<article><h3>${esc(r.number)} · 未算出 ${r.missingQuantity}枚</h3><ul>${r.offers.map(o=>`<li><strong>${esc(snapshot.shops.find(s=>s.id===o.shopId)?.name||o.shopId)}</strong><a href="${esc(o.url)}" target="_blank" rel="noopener noreferrer">¥${o.price.toLocaleString('ja-JP')} / 枚</a><span>取得時：${o.stock==='out'?'売り切れ':o.stock==='in'?'在庫あり':'在庫未確認'}・現在は未確認</span>${observedTime(o.observedAt)}</li>`).join('')}</ul></article>`).join('')}</details>`;
}
