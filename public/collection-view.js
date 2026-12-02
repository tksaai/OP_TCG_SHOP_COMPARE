import {standardStatus,standardLabels,STANDARD_RULES} from './standard.js';
import {collectionCell,collectionLabels} from './collection-status.js';
import {observedTime} from './offer-view.js';
import {normalise} from './compare.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function renderCollectionCard(number,card,cells,shops,offers){
  return `<details class="collection-card"><summary><strong>${esc(number)} ${esc(card.name)}</strong><span>${esc(standardLabels[standardStatus(number,card)])} · ${cells.filter(c=>c.cell.offerId).length}店で掲載価格を保存</span></summary><ul>${cells.map(({shop,cell})=>{
    const offer=offers.get(cell.offerId);
    return `<li><strong>${esc(shop.name)}</strong><span>${esc(collectionLabels[cell.state])}</span>${offer?`<a href="${esc(offer.url)}" target="_blank" rel="noopener noreferrer">¥${offer.price.toLocaleString('ja-JP')}${cell.state==='stale'||cell.state==='paused'?'（参考）':''}</a>${cell.state==='other'?'<span>通常版と同一条件では比較できません</span>':''}${observedTime(offer.observedAt)}`:''}${cell.lastAttemptAt?`<span>型番確認：${esc(new Date(cell.lastAttemptAt).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}))} JST${cell.newerCheck?` · ${esc({failed:'取得失敗',empty:'検索結果なし',unmatched:'型番未検出',found:'商品検出'}[cell.checkOutcome]||'')}`:''}</span>`:''}</li>`;
  }).join('')}</ul></details>`;
}
export async function mountCollection(container,snapshot,catalog,{imported=false}={}){
  const request={};container.collectionRequest=request;
  container.innerHTML='<h3>DB全カード × 店舗の確認状況</h3><p>確認履歴を読み込んでいます…</p>';
  let checks={},pending={},reportMismatch=false;
  if(!imported)try{const response=await fetch('data/collection-status.json',{cache:'no-cache'});if(!response.ok)throw Error();const report=await response.json();if(report.sourceGeneratedAt===snapshot.generatedAt){checks=report.checks||{};pending=report.pending||{};}else reportMismatch=true;}catch{reportMismatch=true;}
  if(container.collectionRequest!==request||!container.isConnected)return;
  const index=new Map(),offers=new Map(snapshot.offers.map(o=>[o.id,o]));
  for(const o of snapshot.offers){const key=o.number+'|'+o.shopId,list=index.get(key)||[];list.push(o);index.set(key,list);}
  const db=Object.entries(catalog).filter(([,c])=>c.db),standard=db.filter(([n,c])=>standardStatus(n,c)==='standard').length;
  container.innerHTML=`<h3>DB全カード × 店舗の確認状況</h3><p>${db.length.toLocaleString()}型番 × ${snapshot.shops.length}店舗。スタンダード優先 ${standard.toLocaleString()}型番。未確認や掲載なしを0円・売り切れとは扱いません。</p><p class="detail-note">スタンダードを中心に巡回し、対象外・判定不明のカードにも巡回枠を残します。再録やX指定をDBから反映。禁止ペアなどのデッキ適法性判定ではありません。ルール確認日 ${STANDARD_RULES.checkedAt}。<a href="${STANDARD_RULES.source}" target="_blank" rel="noopener noreferrer">公式ルール</a> · <a href="${STANDARD_RULES.bansSource}" target="_blank" rel="noopener noreferrer">禁止・制限</a></p>${reportMismatch?'<p class="detail-note">確認履歴と価格データの同期待ちです。価格から分かる状態のみ表示します。</p>':''}${imported?'<p class="detail-note">取込データを表示しています。公開サイトの検索履歴は混ぜません。</p>':''}<p class="detail-note">型番検索で該当なしは7日後、取得失敗は最短6時間後に再確認します。検索結果なしはその時点・その検索条件の結果です。期限切れの価格は現在の在庫を示しません。</p>${Object.values(pending).some(a=>a.length)?`<details><summary>デッキ優先更新の残り</summary><ul>${snapshot.shops.filter(s=>pending[s.id]?.length).map(s=>`<li>${esc(s.name)}：${pending[s.id].length}型番</li>`).join('')}</ul></details>`:''}<div class="collection-filters"><label>型番・カード名<input data-collection-search type="search" placeholder="OP18-021、カード名など"></label><label>店舗<select data-collection-shop><option value="">全店舗</option>${snapshot.shops.map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></label><label>優先区分<select data-collection-priority><option value="standard">スタンダード優先</option><option value="">すべてのカード</option><option value="extra">対象ブロック外</option><option value="banned">禁止カード</option><option value="unknown">判定未確認</option></select></label><label>確認状況<select data-collection-state><option value="">すべての状態</option>${Object.entries(collectionLabels).map(([id,label])=>`<option value="${id}">${label}</option>`).join('')}</select></label></div><p data-collection-count></p><div data-collection-rows></div><div class="collection-pages"><button type="button" class="secondary" data-collection-prev>前の20件</button><span data-collection-page></span><button type="button" class="secondary" data-collection-next>次の20件</button></div><p class="detail-note"><a href="data/collection-status.json" download>公開時の全カード・全店舗の確認状況JSON</a></p>`;
  let page=0;
  const render=()=>{
    const q=normalise(container.querySelector('[data-collection-search]').value),shopId=container.querySelector('[data-collection-shop]').value,priority=container.querySelector('[data-collection-priority]').value,status=container.querySelector('[data-collection-state]').value;
    const shops=snapshot.shops.filter(s=>!shopId||s.id===shopId),now=Date.now();
    const rows=db.filter(([n,c])=>(!priority||standardStatus(n,c,now)===priority)&&(!q||normalise(n+' '+c.name+' '+c.furigana).includes(q))).map(([number,card])=>({number,card,cells:shops.map(shop=>({shop,cell:collectionCell(shop,index.get(number+'|'+shop.id)||[],checks[shop.id]?.[number],snapshot.policy,now)})).filter(({cell})=>!status||cell.state===status)})).filter(r=>r.cells.length).sort((a,b)=>a.number.localeCompare(b.number));
    const pages=Math.max(1,Math.ceil(rows.length/20));page=Math.min(page,pages-1);
    container.querySelector('[data-collection-count]').textContent=`${rows.length.toLocaleString()}型番。カードを開くと店舗別の価格・取得日・確認結果を表示します。`;
    container.querySelector('[data-collection-rows]').innerHTML=rows.slice(page*20,page*20+20).map(r=>renderCollectionCard(r.number,r.card,r.cells,shops,offers)).join('')||'<p>該当するカードはありません。</p>';
    container.querySelector('[data-collection-page]').textContent=`${page+1} / ${pages}`;
    container.querySelector('[data-collection-prev]').disabled=page===0;container.querySelector('[data-collection-next]').disabled=page===pages-1;
  };
  container.querySelector('.collection-filters').addEventListener('input',()=>{page=0;render();});
  container.querySelector('[data-collection-prev]').addEventListener('click',()=>{page--;render();});container.querySelector('[data-collection-next]').addEventListener('click',()=>{page++;render();});render();
}
