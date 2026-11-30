import {deckShipping,shippingRule,SHIPPING_CHECKED_AT} from './shipping.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const yen=n=>n===null?'算出不可':`¥${n.toLocaleString('ja-JP')}`;
const range=(a,b)=>a===null?'算出不可':a===b?yen(a):`${yen(a)}〜${yen(b)}`;
export function renderShipping(quotes,shops,options={}){
  const s=deckShipping(quotes,options);
  if(!s.orders.length)return '<p class="detail-note">送料込み：購入分がないため算出できません。</p>';
  const total=s.missingQuantity?s.subtotalWithShipping:s.total;
  const upper=total===null?null:s.subtotal+(s.upperFee??0);
  return `<div class="deck-shipping"><p><strong>${s.missingQuantity?'算出済み商品の送料込み小計':'送料込み参考合計'}：${range(total,upper)}</strong></p><p>商品代 ${yen(s.subtotal)} ＋ 送料 ${range(s.fee,s.upperFee)}</p>${s.missingQuantity?`<p class="deck-warning">不足 ${s.missingQuantity}枚の代金・追加送料は含みません。</p>`:''}<details><summary>店舗ごとの送料内訳・条件</summary><ul>${s.orders.map(o=>`<li><strong>${esc(shops.find(x=>x.id===o.shopId)?.name||o.shopId)}</strong>（${o.quantity}枚）<br>商品代 ${yen(o.subtotal)} ＋ 送料 ${range(o.fee,o.upperFee)} ＝ ${range(o.total,o.upperTotal)}<br>${o.reason?`<span class="deck-warning">${esc(o.reason)}</span>`:esc(o.rule.method)}${o.rule?`<p class="detail-note">${esc(o.rule.note)}${o.rule.freeAt?` 商品代${yen(o.rule.freeAt)}以上でメール便送料無料。`:''} <a href="${esc(o.rule.source)}" target="_blank" rel="noopener noreferrer">公式送料</a></p>`:''}</li>`).join('')}</ul></details></div>`;
}
export function renderShippingRules(shops,options={}){
  return `<details class="deck-shipping-rules"><summary>各店舗の最安メール便・送料無料条件（確認日 ${SHIPPING_CHECKED_AT}）</summary><p class="detail-note">国内・シングルカード・1店舗につき1注文、梱包がメール便規格内の場合の参考額です。決済手数料、ポイント、クーポンは含みません。未確認の送料は0円にしません。送料条件は手動確認で、3時間ごとの価格更新とは別です。</p><ul>${shops.map(shop=>{const r=shippingRule(shop.id,options);return `<li><strong>${esc(shop.name)}</strong>：${r?`${esc(r.method)} ${range(r.fee,r.upper??r.fee)}${r.tiers?'〜（枚数で変動）':''}${r.freeAt?`／商品代${yen(r.freeAt)}以上で無料`:''}<p>${esc(r.note)} <a href="${esc(r.source)}" target="_blank" rel="noopener noreferrer">公式送料</a>${r.extraSource?` ・ <a href="${esc(r.extraSource)}" target="_blank" rel="noopener noreferrer">追加条件</a>`:''}</p>`:'送料未確認'}</li>`;}).join('')}</ul></details>`;
}
export function renderShippingWinner(plans,shops,options={}){
  const eligible=plans.complete.map(p=>({p,s:deckShipping(p.base,options)})).filter(x=>x.s.total!==null&&x.s.total===x.s.upperTotal&&!x.s.orders.some(o=>o.rule?.regionUnconfirmed));
  const minimum=Math.min(...eligible.map(x=>x.s.total)),winners=eligible.filter(x=>x.s.total===minimum);
  return `<section class="deck-one-shop"><h2>送料込みの参考最安店舗</h2>${winners.length?`<p class="deck-one-shop-names">${winners.map(x=>esc(x.p.shop.name)).join('・')}</p><strong class="deck-one-shop-total">${yen(minimum)}</strong><p>全枚数の在庫と送料額を計算できた ${eligible.length}店舗で比較（メール便規格内の前提）。</p>${winners.map(x=>`<button type="button" class="secondary" data-deck-shop="${esc(x.p.shop.id)}" data-deck-stock="confirmed">${esc(x.p.shop.name)}の内訳を見る</button>`).join('')}`:'<p>全枚数の在庫と送料額が揃う店舗はありません。</p>'}<p class="detail-note">サイズで送料が変動する店舗、最低注文額未満、メール便上限超過は対象外です。商品代が最安の組み合わせに送料を加算した比較で、送料無料に届くよう購入商品を変える計算は行いません。</p></section>`;
}
