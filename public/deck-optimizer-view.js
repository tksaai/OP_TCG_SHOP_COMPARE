import {observedTime} from './offer-view.js';
import {renderShipping} from './shipping-view.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const yen=n=>`¥${n.toLocaleString('ja-JP')}`;
const range=(a,b)=>a===b?yen(a):`${yen(a)}〜${yen(b)}`;

export function renderOptimization(message,shops,catalog,options={}){
  const {best,baselinePlan,reference,done,missing=[],confirmedMissing=[]}=message;
  const heading='<h2>送料込みのおすすめ店舗の組み合わせ</h2><p class="detail-note">購入先のプルダウンとは別に全店舗を比較します。カードごとに手動選択した商品は固定します。</p>';
  const limits='<p class="detail-note">保存済みの36時間以内の価格で、送料無料条件・最低注文額・メール便の枚数上限を考慮します。入力枚数だけを購入し、送料に幅がある店舗は表示範囲の上限で比較します。配送先・梱包サイズ・決済手数料などで実際の支払額は変わります。時間を区切った探索で見つかった最安候補であり、すべての購入配分の最安を保証するものではありません。</p>';
  if(!best){
    const shortage=missing.length?`<p>価格・在庫が足りないカード：${missing.map(r=>`${esc(r.number)} × ${r.quantity}枚`).join('、')}</p>`:'';
    return `${heading}<p>${done?'全枚数と送料を計算できる組み合わせは見つかりませんでした。下の不足カード・各店舗の補充案を確認してください。':'店舗をまとめた場合と送料無料条件を比較しています…'}</p>${shortage}${limits}`;
  }
  const {quote,shipping:s}=best,name=id=>shops.find(x=>x.id===id)?.name||id;
  const saving=baselinePlan?baselinePlan.shipping.upperTotal-s.upperTotal:0;
  const shortage=confirmedMissing.length?`在庫数を確認できた商品だけでは ${confirmedMissing.map(r=>`${esc(r.number)} × ${r.quantity}枚`).join('、')} が不足します。`:'';
  return `${heading}<p class="deck-one-shop-names">${s.orders.map(o=>esc(name(o.shopId))).join(' ＋ ')}</p><strong class="deck-one-shop-total">${range(s.total,s.upperTotal)}</strong><p>${s.orders.length}店舗・全 ${quote.quantity}枚${done?'':'・より安い配分を探索中…'}</p>${reference?`<p class="deck-warning">在庫枚数未確認の商品を含む参考候補です。全枚数を購入できることは未確認です。${shortage}</p>`:'<p>取得時に必要枚数の在庫を確認できた商品で組み合わせています。</p>'}${saving>0?`<p class="deck-optimizer-saving">商品単価の安い順に割り当てた場合より ${yen(saving)}安い候補です（送料範囲の上限どうしで比較）。</p>`:''}${renderShipping(quote,shops,options)}<h3>店舗ごとの購入リスト</h3><div class="deck-shopping-list">${s.orders.map(order=>`<details><summary>${esc(name(order.shopId))} · ${order.quantity}枚 · ${range(order.total,order.upperTotal)}</summary><ul>${quote.rows.flatMap(row=>row.allocations.filter(a=>a.offer.shopId===order.shopId).map(a=>`<li><strong>${esc(row.number)} ${esc(catalog[row.number]?.name||'')}</strong><a href="${esc(a.offer.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(a.offer.title||row.number)}</a><span>${yen(a.offer.price)} × ${a.quantity}枚 ＝ ${yen(a.subtotal)}${a.quantityUnconfirmed?' ／ 在庫枚数未確認':''}</span>${observedTime(a.offer.observedAt)}</li>`)).join('')}</ul></details>`).join('')}</div>${limits}`;
}

// Terminate obsolete workers so edits and refreshes cannot overwrite a new deck.
// The hard deadline also handles a solver stuck outside its own MIP timeout.
export function startOptimization(element,entries,snapshot,catalog,options={}){
  let active=true,worker,timer,last=null;
  const draw=message=>{if(active){last=message;element.innerHTML=renderOptimization(message,snapshot.shops,catalog,options);}};
  const stop=()=>{active=false;clearTimeout(timer);worker?.terminate();};
  const failed=()=>{
    if(!active)return;
    if(last?.best)draw({...last,done:true});
    else element.innerHTML='<h2>送料込みのおすすめ店舗の組み合わせ</h2><p>この環境では組み合わせ探索を完了できませんでした。下の店舗別見積もりをご利用ください。</p>';
    stop();
  };
  element.innerHTML='<h2>送料込みのおすすめ店舗の組み合わせ</h2><p>保存済みデータで組み合わせを計算中…</p>';
  try{
    worker=new Worker(new URL('./deck-optimizer-worker.js',import.meta.url),{type:'module'});
    worker.onmessage=({data})=>{draw(data);if(data.done)stop();};
    worker.onerror=failed;
    timer=setTimeout(failed,15000);
    const numbers=new Set(entries.map(e=>e.number));
    worker.postMessage({entries,snapshot:{policy:snapshot.policy,shops:snapshot.shops,offers:snapshot.offers.filter(o=>numbers.has(o.number))},options:{...options,now:Date.now()}});
  }catch{failed();}
  return stop;
}
