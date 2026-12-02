import {parseSimDeck,priceDeck,compareDeckStores} from './deck-price.js';
import {observedTime,priceSourceNote} from './offer-view.js';
import {shopLinks} from './shop-links.js';
import {renderDeckOptions} from './deck-options.js';
import {mountHistory} from './history-view.js';
import {mountDeckHistory} from './deck-history-view.js';
import {historySelections} from './deck-history.js';
import {planDeckStores} from './deck-store-plans.js';
import {renderDeckStorePlans} from './deck-store-view.js';
import {renderShipping,renderShippingRules,renderShippingWinner} from './shipping-view.js';
import {startOptimization} from './deck-optimizer-view.js';
import {renderStaleDeck} from './stale-reference.js';
import {renderDeckRefresh,handleDeckRefreshClick} from './deck-refresh.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const yen=n=>n===null?'算出不可':`¥${n.toLocaleString('ja-JP')}`;

export function renderStoreRecommendation(comparison){
  const {winners,referenceWinners,completeShopCount}=comparison;
  const stores=(rows,mode)=>rows.map(({shop})=>`<button type="button" class="secondary" data-deck-shop="${esc(shop.id)}" data-deck-stock="${mode}">${esc(shop.name)}の内訳を見る</button>`).join('');
  return `<section class="deck-one-shop" aria-label="1店舗で揃える最安店舗"><h2>商品代で比較：1店舗で全枚数を揃える最安店舗</h2>${winners.length?`<p class="deck-one-shop-names">${winners.map(x=>esc(x.shop.name)).join('・')}${winners.length>1?'（同額）':''}</p><strong class="deck-one-shop-total">${yen(winners[0].quote.total)}</strong><p>全 ${winners[0].quote.quantity}枚・税込・送料別。取得時に必要枚数の在庫を確認できた ${completeShopCount}店舗を比較しています。</p><div class="deck-one-shop-actions">${stores(winners,'confirmed')}</div>`:'<p>全枚数分の在庫を確認できた店舗はありません。在庫不足・価格未取得・在庫枚数未確認の店舗は、この最安店舗の対象外です。</p>'}${referenceWinners.length?`<div class="deck-one-shop-reference"><h3>在庫枚数未確認の参考候補</h3><p>${referenceWinners.map(x=>esc(x.shop.name)).join('・')}：<strong>${yen(referenceWinners[0].quote.total)}</strong>（全 ${referenceWinners[0].quote.quantity}枚・送料別）</p><p>全種類の在庫あり価格はありますが、必要枚数を購入できるか確認が必要です。</p><div class="deck-one-shop-actions">${stores(referenceWinners,'all')}</div></div>`:''}<p class="detail-note">売り切れ参考価格は含めません。価格・在庫は取得後に変わるため、購入前に各商品ページをご確認ください。</p></section>`;
}

export function mountDeck(container,getData){
  container.innerHTML=`<div class="deck-input-panel"><h2>OPTCGSimのデッキから価格を計算</h2><p>OPTCGSimでコピーしたデッキを貼り付けてください。リーダーを含め、入力したカードの枚数分を計算します。</p><label for="deckText">デッキテキスト</label><textarea id="deckText" rows="8" maxlength="16000" spellcheck="false" placeholder="1xOP01-001&#10;4xOP01-016&#10;4xST01-012" aria-describedby="deckFormat"></textarea><p id="deckFormat" class="detail-note">1行ごとに「枚数xカード番号」。作成途中のデッキも計算できます。デッキの構築制限は判定しません。</p><div class="deck-actions"><label>購入先<select id="deckShop"><option value="">全店舗から安い順に組み合わせる</option></select></label><label>トレコロの購入区分<select id="deckShippingAccount"><option value="guest">ゲスト購入</option><option value="member">会員ログイン購入</option><option value="ranker">ランカー（対象者のみ）</option></select></label><button id="deckCalculate" class="secondary" type="button">デッキ価格を計算</button><button id="deckSample" class="text-button" type="button">サンプル（9枚）</button></div><p class="detail-note">自動選択では照合済みの日本語通常版・36時間以内の価格を使用。カード別の「他の掲載商品から選ぶ」で使用する商品を指定できます。在庫ありの購入見積もりと、売り切れ価格で不足分を補う参考試算を分けて表示します。商品代は税込です。購入見積もりには各店舗の最安メール便の参考送料も表示します。在庫数がある商品はその枚数まで割り当て、枚数不明は参考計算として表示します。購入時の在庫・購入制限は商品ページでご確認ください。貼り付けた内容は送信せず、保存済み価格だけで計算します。</p></div><p id="deckError" class="error" role="alert" hidden></p><div id="deckResult" aria-live="polite"></div><dialog id="deckHistoryDialog" aria-labelledby="deckHistoryTitle"><div class="dialog-heading"><h2 id="deckHistoryTitle"></h2><button type="button" class="close" data-deck-history-close aria-label="閉じる">×</button></div><div data-deck-history-body></div></dialog>`;
  const input=container.querySelector('#deckText'),shopSelect=container.querySelector('#deckShop'),result=container.querySelector('#deckResult'),error=container.querySelector('#deckError');
  let parsed=null,stockMode='all',stopOptimization=()=>{};const selectedOffers={};
  const historyDialog=container.querySelector('#deckHistoryDialog'),historyBody=container.querySelector('[data-deck-history-body]');
  let historyRequest=null,historySignature='',historySnapshot=null;
  const closeHistory=()=>{historyDialog.close();historyRequest=null;historyBody.replaceChildren();};
  historyDialog.querySelector('[data-deck-history-close]').addEventListener('click',closeHistory);
  historyDialog.addEventListener('close',()=>{historyRequest=null;historyBody.replaceChildren();});
  const showHistory=(request,force=false)=>{
    const {data,catalog,imported=false}=getData();if(!parsed||!data)return;
    if(request!=='deck'&&!parsed.some(e=>e.number===request)){closeHistory();return;}
    const signature=JSON.stringify([request,parsed,shopSelect.value,selectedOffers,imported]);
    if(!force&&historySignature===signature&&historySnapshot===data)return;
    historyRequest=request;historySignature=signature;historySnapshot=data;
    const panel=document.createElement('section');historyBody.replaceChildren(panel);
    const options={shopId:shopSelect.value,selectedOffers,imported};
    if(request==='deck'){
      container.querySelector('#deckHistoryTitle').textContent='デッキ参考合計の推移';
      mountDeckHistory(panel,parsed,data,options);
    }else{
      const selected=selectedOffers[request],offer=data.offers.find(o=>o.number===request&&o.id===selected);
      container.querySelector('#deckHistoryTitle').textContent=request+' '+(catalog[request]?.name||'')+' の価格推移';
      const note=document.createElement('p');note.className='detail-note';
      note.textContent=selected?'手動選択した商品の単価推移：'+(offer?.title||'現在のデータにない商品'):'日本語通常版の単価推移です。デッキ内の枚数は掛けていません。';
      panel.before(note);
      mountHistory(panel,{key:selected?'':request+':normal:ja:standard'},data.shops,data.policy,{...options,productId:selected?historySelections(data,selectedOffers)[request]:''});
    }
    if(!historyDialog.open)historyDialog.showModal();
  };
  const calculate=()=>{
    stopOptimization();
    error.hidden=true;
    try{
      const {data,catalog}=getData();if(!data)throw new Error('価格データの読み込み後に、もう一度計算してください。');
      parsed=parseSimDeck(input.value);
      for(const number of Object.keys(selectedOffers))if(!parsed.some(row=>row.number===number))delete selectedOffers[number];
      const openOptions=new Set([...result.querySelectorAll('[data-options-for][open]')].map(el=>el.dataset.optionsFor));
      const openStorePlans=new Set([...result.querySelectorAll('[data-store-plan][open]')].map(el=>el.dataset.storePlan));
      const quoteData=stockMode==='confirmed'?{...data,offers:data.offers.filter(o=>Number.isSafeInteger(o.stockQuantity)&&o.stockQuantity>=0)}:data;
      const quote=priceDeck(parsed,quoteData,{shopId:shopSelect.value,selectedOffers});
      const name=id=>data.shops.find(s=>s.id===id)?.name||id;
      const comparison=compareDeckStores(parsed,data,{selectedOffers});
      const storePlans=planDeckStores(parsed,data,{selectedOffers,comparison});
      const shippingOptions={torecoloAccount:container.querySelector('#deckShippingAccount').value};
      result.innerHTML=`${renderShippingWinner(storePlans,data.shops,shippingOptions)}${renderStoreRecommendation(comparison)}<section class="deck-summary" aria-label="計算結果"><div><p>${quote.total!==null?'在庫あり全枚数の見積もり':'在庫あり分の小計'}</p><strong>${yen(quote.subtotal)}</strong><span>${esc(shopSelect.value?name(shopSelect.value):'複数店舗の組み合わせ')}・送料別</span></div><div><p>在庫ありで見積もった枚数</p><strong>${quote.pricedQuantity}<small> / ${quote.quantity} 枚</small></strong><span>${parsed.length}種類${quote.missingQuantity?`・未算出 ${quote.missingQuantity}枚`:''}</span></div></section>${renderShipping(quote,data.shops,shippingOptions)}<p class="detail-note">以下のカード別内訳と補充案は商品代が安い順の割り当てです。送料を考慮した購入先・枚数は、上の「送料込みのおすすめ店舗の組み合わせ」をご覧ください。</p>${renderShippingRules(data.shops,shippingOptions)}<div class="deck-history-action"><button type="button" class="secondary" data-deck-history="deck">デッキ参考合計の推移</button><span class="detail-note">保存済みの商品価格の履歴です。送料は含みません。</span></div>${stockMode==='confirmed'?'<p class="detail-note">選択店舗の、在庫枚数を確認できた商品のみで内訳を表示しています。</p>':''}${Object.keys(selectedOffers).length?'<p class="deck-warning">手動選択した商品・店舗を使用しています。1店舗で揃える比較にも同じ選択を適用します。<button type="button" class="text-button" data-reset-deck-offers>すべて通常版の自動選択に戻す</button></p>':''}${quote.referenceQuantity?`<section class="deck-reference"><h3>売り切れ参考価格を含む${quote.referenceTotal===null?'小計':'試算合計'}</h3><strong>${yen(quote.referenceSubtotal)}</strong><p>不足分のうち ${quote.referenceQuantity}枚を売り切れ商品の掲載価格で参考計算しています。購入可能な金額ではありません。${quote.referenceTotal===null?'参考価格も見つからないカードが残っています。':''}</p></section>`:''}${quote.missingQuantity?'<p class="deck-warning">価格未取得や在庫不足のカードがあるため、在庫あり分の小計はデッキ全体の合計ではありません。未算出分を0円として扱っていません。</p>':''}${quote.quantityUnconfirmed?'<p class="deck-warning">在庫枚数が不明の商品を含む参考計算です。必要枚数を購入できることは保証されません。</p>':''}${renderDeckStorePlans(storePlans,data.shops,catalog,shippingOptions)}<h2 class="deck-breakdown-heading">カード別の内訳</h2>${quote.rows.map(row=>`<article class="comparison-card"><header class="comparison-card-heading"><div><div class="card-number">${esc(row.number)} · ${row.quantity}枚</div><h3 class="deck-card-name">${esc(catalog[row.number]?.name||row.number)}</h3><button type="button" class="text-button" data-deck-history="${esc(row.number)}">価格推移</button></div><div class="card-price-summary"><span>${row.missingQuantity?'算出分の小計':'カード小計'}</span><strong>${yen(row.subtotal)}</strong></div></header>${row.selectedOfferId?`<p class="deck-selected-offer">手動選択：${esc(row.selectedOffer?name(row.selectedOffer.shopId)+' / '+row.selectedOffer.title:'選択商品が現在のデータにありません')}</p>`:''}${row.allocations.length?`<table class="offer-table"><thead><tr><th scope="col">店舗</th><th scope="col">単価 × 枚数<span class="offer-unit">小計</span></th><th scope="col">取得日<span class="offer-unit">日本時間</span></th></tr></thead><tbody>${row.allocations.map(a=>`<tr><th scope="row">${esc(name(a.offer.shopId))}<span class="offer-status">${a.quantityUnconfirmed?'在庫枚数未確認':`取得時在庫 ${a.offer.stockQuantity}枚`}</span></th><td><a href="${esc(a.offer.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${yen(a.offer.price)} × ${a.quantity}枚</a><strong class="deck-line-subtotal">${yen(a.subtotal)}</strong></td><td>${observedTime(a.offer.observedAt)}</td></tr>`).join('')}</tbody></table>`:''}${row.reference?`<div class="deck-reference-line"><strong>売り切れ・参考価格（購入不可）</strong><p>${esc(name(row.reference.offer.shopId))}：<a href="${esc(row.reference.offer.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${yen(row.reference.offer.price)} × ${row.reference.quantity}枚</a> = ${yen(row.reference.subtotal)}</p>${observedTime(row.reference.offer.observedAt)}${priceSourceNote(row.reference.offer)}</div>`:''}${renderDeckOptions(row,data,{open:openOptions.has(row.number)})}${shopLinks(data.shops,row.number,data)}${row.missingQuantity?`<p class="deck-missing">未算出 ${row.missingQuantity}枚：${esc(row.reason)}。</p>`:''}</article>`).join('')}`;
      const optimization=document.createElement('section');optimization.className='deck-one-shop deck-optimizer';
      result.prepend(optimization);
      optimization.insertAdjacentHTML('beforebegin',renderDeckRefresh(parsed));
      optimization.insertAdjacentHTML('afterend',renderStaleDeck(quote,data,{shopId:shopSelect.value,selectedOffers}));
      stopOptimization=startOptimization(optimization,parsed,data,catalog,{...shippingOptions,selectedOffers});
      for(const el of result.querySelectorAll('[data-store-plan]'))if(openStorePlans.has(el.dataset.storePlan))el.open=true;
      if(historyDialog.open&&historyRequest)showHistory(historyRequest);
    }catch(e){closeHistory();parsed=null;result.innerHTML='';error.textContent=e.message;error.hidden=false;}
  };
  container.querySelector('#deckCalculate').addEventListener('click',calculate);
  container.querySelector('#deckSample').addEventListener('click',()=>{stockMode='all';for(const key of Object.keys(selectedOffers))delete selectedOffers[key];input.value='1xOP01-001\n4xOP01-016\n4xST01-012';calculate();});
  input.addEventListener('input',()=>{stopOptimization();closeHistory();stockMode='all';parsed=null;error.hidden=true;result.innerHTML='<p class="detail-note">入力を変更しました。「デッキ価格を計算」で再計算してください。</p>';});
  container.querySelector('#deckShippingAccount').addEventListener('change',()=>{if(parsed)calculate();});
  shopSelect.addEventListener('change',()=>{stockMode='all';if(input.value.trim())calculate();});
  result.addEventListener('click',async e=>{if(await handleDeckRefreshClick(e,result))return;const historyButton=e.target.closest('[data-deck-history]');if(historyButton){showHistory(historyButton.dataset.deckHistory,true);return;}if(e.target.closest('[data-reset-deck-offers]')){stockMode='all';for(const key of Object.keys(selectedOffers))delete selectedOffers[key];calculate();return;}const button=e.target.closest('[data-deck-shop]');if(!button)return;shopSelect.value=button.dataset.deckShop;stockMode=button.dataset.deckStock;calculate();});
  result.addEventListener('change',e=>{const radio=e.target.closest('input[data-deck-number]');if(!radio)return;stockMode='all';const number=radio.dataset.deckNumber;if(radio.value)selectedOffers[number]=radio.value;else delete selectedOffers[number];calculate();});
  return {refresh(){
    const {data}=getData();if(!data)return;
    const selected=shopSelect.value;
    shopSelect.innerHTML='<option value="">全店舗から安い順に組み合わせる</option>'+data.shops.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    shopSelect.value=data.shops.some(s=>s.id===selected)?selected:'';
    if(parsed)calculate();
  }};
}
