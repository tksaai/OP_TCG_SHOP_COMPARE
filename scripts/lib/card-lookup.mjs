import {CARD_NUMBER,cardLookup} from '../../public/shop-search.js';
import {canonicalPage,listKey} from './crawl-plan.mjs';
export function parseRequestedCards(value){
  const cards=[...new Set(String(value||'').toUpperCase().split(/[\s,、]+/).filter(Boolean))];
  if(cards.length>200 || cards.some(n=>!CARD_NUMBER.test(n)))throw new Error('優先カードは正しい型番を200種類以下で指定してください');
  return cards;
}
export function lookupTargets(shop,cards){return [...new Set(cards.map(n=>cardLookup(shop,n)?.url).filter(Boolean).map(canonicalPage))];}
// Series-only shops must revisit the observed page containing the wanted card,
// rather than repeatedly fetching page one. Search URLs keep their exact query.
export function orderedLookupTargets(shop,cards,pages={},queue=[],pageState={}){
  const targets=new Set();
  for(const number of cards){
    const lookup=cardLookup(shop,number);if(!lookup)continue;
    const root=canonicalPage(lookup.url);
    if(lookup.kind==='search'){targets.add(root);for(const url of queue)if(listKey(url)===listKey(root))targets.add(url);continue;}
    const matches=Object.entries(pages).filter(([url,page])=>page.shopId===shop.id&&listKey(url)===listKey(root)&&page.offers.some(o=>{
      const text=`${o.identityText||''} ${o.title||''} ${o.model||''}`.normalize('NFKC').toUpperCase();
      return new RegExp(`\\b${number}\\b`).test(text);
    })).map(([url])=>canonicalPage(url));
    if(matches.length)for(const url of matches)targets.add(url);
    else {
      targets.add(root);
      // Already discovered, unvisited pagination can reveal an uncollected card.
      for(const url of queue)if(listKey(url)===listKey(root)&&!pages[canonicalPage(url)])targets.add(canonicalPage(url));
    }
  }
  return [...targets].sort((a,b)=>(pageState[a]?.checkedAt||0)-(pageState[b]?.checkedAt||0));
}
export function promoteLookups(queue,targets){
  // Keep the existing rotation, but visit each bounded watch-list search first.
  return [...new Set([...targets,...queue])];
}
export function lookupReport(config,cards,pages,offers){
  return cards.flatMap(number=>config.shops.map(shop=>{
    const target=cardLookup(shop,number),page=target&&pages[canonicalPage(target.url)];
    const found=offers.filter(o=>o.shopId===shop.id&&o.number===number);
    return {number,shopId:shop.id,url:target?.url||null,kind:target?.kind||null,
      status:!shop.enabled?'paused':found.length?'found':page?.searchEmpty?'not_found':page?.observedAt?'not_in_saved_pages':'pending',
      count:found.length,soldOutCount:found.filter(o=>o.stock==='out').length,observedAt:page?.observedAt||null};
  }));
}
