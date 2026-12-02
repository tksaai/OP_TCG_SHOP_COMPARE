import {CARD_NUMBER,cardLookup} from '../../public/shop-search.js';
import {standardStatus} from '../../public/standard.js';
import {collectionCell,normalOffer} from '../../public/collection-status.js';
import {isFresh} from '../../public/compare.js';
import {canonicalPage,listKey} from './crawl-plan.mjs';
export function searchNumber(shop,url,{includePages=false}={}){
  if(!shop.cardSearch)return null;
  const u=new URL(url),n=u.searchParams.get(shop.cardSearch.parameter);
  const key=includePages?listKey:canonicalPage;
  return n&&CARD_NUMBER.test(n)&&key(cardLookup(shop,n)?.url||shop.origin)===key(url)?n:null;
}
export function settlePending(pending,identified,number,{searchEmpty=false,morePages=false}={}){
  const found=new Set(identified.filter(o=>o.verified).map(o=>o.number));
  return pending.filter(n=>!found.has(n)&&!(n===number&&(searchEmpty||!morePages)));
}
export function seedChecks(plan,pages,shops){
  plan.shops||={};plan.checks||={};
  for(const [url,page] of Object.entries(pages)){
    const shop=shops.find(s=>s.id===page.shopId);if(!shop)continue;
    const number=searchNumber(shop,url);if(!number||!page.searchEmpty)continue;
    const records=plan.checks[shop.id]||={};
    if(!records[number]||records[number].attemptedAt<page.observedAt)records[number]={attemptedAt:page.observedAt,outcome:'empty',url};
  }
  return plan;
}
export function bulkPriority(shop,catalog,pages,now=Date.now()){
  const total={},eligible={};
  for(const [number,c] of Object.entries(catalog))if(c.db)for(const series of c.series||[number.split('-')[0]]){
    total[series]=(total[series]||0)+1;
    if(standardStatus(number,c,now)==='standard')eligible[series]=(eligible[series]||0)+1;
  }
  const roots=new Set(Object.entries(shop.seriesSeeds||{}).filter(([s])=>eligible[s]>0&&eligible[s]/total[s]>=.5).flatMap(([,urls])=>urls.map(u=>listKey(new URL(u,shop.origin).href))));
  return url=>{
    if(roots.has(listKey(url)))return true;
    const page=pages[url];if(!page)return false;
    // Identity is inferred only for choosing a page, never for merging prices.
    const numbers=new Set((page.offers||[]).flatMap(o=>`${o.identityText||''} ${o.title||''} ${o.model||''}`.normalize('NFKC').toUpperCase().match(/(?:OP|EB|ST|PRB)\d{2}-\d{3}|P-\d{3}/g)||[]));
    const known=[...numbers].filter(n=>catalog[n]?.db);
    return known.length>0&&known.filter(n=>standardStatus(n,catalog[n],now)==='standard').length/known.length>=.5;
  };
}
export function lookupDue(number,shop,offers,checks,policy,now){
  if(offers.some(o=>o.shopId===shop.id&&o.number===number&&normalOffer(o)&&isFresh(o,policy,now)))return false;
  const check=checks?.[number];if(!check)return true;
  const hours=check.outcome==='empty'?168:check.outcome==='failed'?6:36;
  return now-Date.parse(check.attemptedAt)>=hours*3600000;
}
export function buildCollectionReport(catalog,snapshot,checks={},now=Date.now()){
  const index=new Map();for(const o of snapshot.offers){const k=o.number+'|'+o.shopId;const list=index.get(k)||[];list.push(o);index.set(k,list);}
  const rows={},counts={},priorities={standard:0,extra:0,banned:0,unknown:0};
  for(const [number,card] of Object.entries(catalog))if(card.db&&CARD_NUMBER.test(number)){
    priorities[standardStatus(number,card,now)]++;rows[number]={};
    for(const shop of snapshot.shops){
      const cell=collectionCell(shop,index.get(number+'|'+shop.id)||[],checks[shop.id]?.[number],snapshot.policy,now);
      rows[number][shop.id]=cell;const count=counts[shop.id]||={};count[cell.state]=(count[cell.state]||0)+1;
    }
  }
  return {schemaVersion:1,generatedAt:new Date(now).toISOString(),sourceGeneratedAt:snapshot.generatedAt,cardCount:Object.keys(rows).length,pairCount:Object.keys(rows).length*snapshot.shops.length,priorities,counts,checks,rows};
}
