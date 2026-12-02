import {canonicalPage} from './crawl-plan.mjs';
import {CARD_NUMBER} from '../../public/shop-search.js';

export function isBulkPage(shop,value){
  try{
    const u=new URL(value);if(u.protocol!=='https:'||u.origin!==shop.origin)return false;
    return !(shop.cardSearch&&u.searchParams.has(shop.cardSearch.parameter));
  }catch{return false;}
}
// Append discoveries. Inserting new links at the front can starve older pages.
export function appendSweep(queue,urls,shop){
  const seen=new Set(queue);
  for(const value of urls){
    try{const u=new URL(value);if(u.protocol!=='https:'||u.origin!==shop.origin)continue;
      const url=canonicalPage(value);if(!seen.has(url)){seen.add(url);queue.push(url);}
    }catch{}
  }
  return queue;
}
export function nextSweepPage(queue,visited,shop,pageState={},now=Date.now(),auxiliary=[],{preferUnvisited=false,priority=null}={}){
  const due=url=>!visited.has(url)&&(!pageState[url]||now-pageState[url].checkedAt>=3*3600000);
  const preferred=auxiliary.find(url=>queue.includes(url)&&due(url));
  const bulk=url=>isBulkPage(shop,url)&&due(url);
  const priorityUnseen=preferUnvisited&&priority?queue.findIndex(url=>bulk(url)&&priority(url)&&!pageState[url]):-1;
  const priorityIndex=priority?queue.findIndex(url=>bulk(url)&&priority(url)):-1;
  const unseen=preferUnvisited?queue.findIndex(url=>bulk(url)&&!pageState[url]):-1;
  const index=preferred?queue.indexOf(preferred):priorityUnseen>=0?priorityUnseen:priorityIndex>=0?priorityIndex:unseen>=0?unseen:queue.findIndex(bulk);
  if(index<0)return null;
  const [url]=queue.splice(index,1);queue.push(url);visited.add(url);return url;
}
export function deferSweepPage(queue,url){
  const index=queue.indexOf(url);if(index>=0)queue.splice(index,1);queue.unshift(url);
}
export function sweepReport({config,catalog,queues,pages,offers,http,now=Date.now()}){
  const numbers=new Set(Object.keys(catalog).filter(n=>CARD_NUMBER.test(n)&&catalog[n].db));
  const fresh=iso=>{const t=Date.parse(iso);return Number.isFinite(t)&&t<=now+60000&&now-t<=config.policy.staleAfterHours*3600000;};
  const shops=config.shops.map(shop=>{
    const urls=[...new Set((queues[shop.id]||[]).filter(u=>isBulkPage(shop,u)))];
    const saved=urls.filter(u=>pages[u]),freshPages=saved.filter(u=>fresh(pages[u].observedAt));
    const rows=offers.filter(o=>o.shopId===shop.id&&numbers.has(o.number));
    const found=new Set(rows.map(o=>o.number)),current=new Set(rows.filter(o=>fresh(o.observedAt)).map(o=>o.number));
    const normal=new Set(rows.filter(o=>o.verified&&fresh(o.observedAt)).map(o=>o.number));
    const host=http.hosts[shop.origin]||{},used=(host.requests||[]).filter(t=>now-t<86400000).length;
    return {shopId:shop.id,enabled:shop.enabled,knownPages:urls.length,savedPages:saved.length,unvisitedPages:urls.length-saved.length,freshPages:freshPages.length,stalePages:saved.length-freshPages.length,
      oldestObservedAt:saved.map(u=>pages[u].observedAt).filter(Boolean).sort()[0]||null,
      catalogCards:numbers.size,foundCards:found.size,freshCards:current.size,freshNormalCards:normal.size,staleCards:found.size-current.size,unseenCards:numbers.size-found.size,
      requestsLast24h:used,requestLimit:Math.min(20,config.policy.maxRequestsPerShopPerDay),cooldownUntil:host.cooldown>now?new Date(host.cooldown).toISOString():null,
      minimumSweepDays:shop.enabled&&urls.length?Math.ceil(urls.length/Math.min(20,config.policy.maxRequestsPerShopPerDay)):null};
  });
  return {generatedAt:new Date(now).toISOString(),catalogCards:numbers.size,shops};
}
