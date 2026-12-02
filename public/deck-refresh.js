export const COLLECT_WORKFLOW='https://github.com/tksaai/OP_TCG_SHOP_COMPARE/actions/workflows/collect.yml';
export function deckRefreshText(entries){return [...new Set(entries.map(e=>e.number))].join(',');}
export function renderDeckRefresh(entries){
  const cards=deckRefreshText(entries);
  return `<details class="deck-refresh"><summary>このデッキのカードを優先更新する</summary><p>GitHubにログインし、実行権限のあるアカウントで操作してください。</p><ol><li>下の型番をコピーします。</li><li>GitHub Actionsで「Run workflow」を開き、型番の欄に貼り付けて実行します。</li><li>「Collect prices and deploy」の完了後、下の再読込ボタンで価格を反映します。</li></ol><label>更新対象の型番<textarea data-refresh-cards readonly rows="3">${cards}</textarea></label><div class="deck-actions"><button type="button" class="secondary" data-copy-deck-refresh>型番をコピー</button><a class="secondary" href="${COLLECT_WORKFLOW}" target="_blank" rel="noopener noreferrer">GitHub Actionsを開く</a><button type="button" class="secondary" data-reload-deck-prices>更新後の価格を再読込</button></div><p data-refresh-message role="status"></p><p class="detail-note">手動実行で型番を指定した場合は、ツールの日次20要求制限の対象外です。指定カードに限定し、1店につき今回最大20ページ・10秒以上の間隔で確認します。直近10分の取得結果は再利用します。店舗の拒否・休止・robotsルールは維持します。全店・全カードの即時更新は保証できません。残った型番は通常の上限内で次回以降も優先します。ブラウザから店舗へ直接アクセスせず、認証情報も保存しません。</p></details>`;
}
export async function handleDeckRefreshClick(event,result){
  if(event.target.closest('[data-reload-deck-prices]')){document.querySelector('#reloadButton')?.click();return true;}
  if(!event.target.closest('[data-copy-deck-refresh]'))return false;
  const field=result.querySelector('[data-refresh-cards]'),message=result.querySelector('[data-refresh-message]');
  try{await navigator.clipboard.writeText(field.value);message.textContent='コピーしました。GitHub Actionsの型番欄に貼り付けてください。';}
  catch{field.focus();field.select();message.textContent='型番を選択しました。端末のコピー操作を使ってください。';}
  return true;
}
