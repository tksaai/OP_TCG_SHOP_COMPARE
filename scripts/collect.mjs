import { mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {PoliteClient,readJson,atomicJson} from './lib/http.mjs';
import {parsePage} from './lib/adapters.mjs';
import {identify} from './lib/identity.mjs';
import {mergeQueue,nextPage,listKey} from './lib/crawl-plan.mjs';
import {mergeHistory} from './lib/price-history.mjs';
import {audit} from './audit-coverage.mjs';
import {orderedLookupTargets,promoteLookups,parseRequestedCards,lookupReport} from './lib/card-lookup.mjs';
import {nextCatalogLookup} from './lib/catalog-lookup.mjs';
import {discoverSeries,withDiscoveredSeries} from './lib/coverage.mjs';
import {appendSweep,nextSweepPage,deferSweepPage,sweepReport} from './lib/full-sweep.mjs';
import {seedChecks,bulkPriority,searchNumber,lookupDue,settlePending} from './lib/collection-plan.mjs';
import {writeCollectionReport} from './collection-report.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function collect({only=null,maxPages=null,series=null,reparseOnly=false}={}) {
  const automation=await readJson(path.join(ROOT,'config/automation.json'),{});
  if(automation.collector==='github-actions' && process.env.GITHUB_ACTIONS!=='true' && !reparseOnly)throw new Error('収集元はGitHub Actionsに移行しました。update-prices.bat またはActionsのRun workflowで実行してください（複数環境からの重複収集を防止）');
  const dir=path.join(ROOT,'.cache');await mkdir(dir,{recursive:true});
  let lock;
  try {lock=await open(path.join(dir,'collect.lock'),'wx');await lock.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));}
  catch(e) {if(e.code==='EEXIST') throw new Error('収集処理はすでに実行中です。異常終了時はREADMEのロック解除手順を参照してください。');throw e;}
  try {
    const config=await readJson(path.join(ROOT,'config/shops.json'),null);
    const requested=parseRequestedCards(process.env.LOOKUP_CARDS);
    const manualDeckRefresh=requested.length>0&&process.env.GITHUB_EVENT_NAME==='workflow_dispatch';
    const deadline=Date.now()+30*60*1000;
    const watchCards=requested.length?requested:(config.watchCards||[]);
    const catalog=await readJson(path.join(ROOT,'public/data/catalog.json'),{});
    if(series && !config.shops.some(s=>s.seriesSeeds?.[series]?.length))throw new Error(`未登録の収録シリーズ: ${series}`);
    const overrides=await readJson(path.join(ROOT,'config/identity-overrides.json'),{});
    const pages=await readJson(path.join(dir,'collected-pages.json'),{});
    const queues=await readJson(path.join(dir,'queues.json'),{});
    const plan=seedChecks(await readJson(path.join(dir,'collection-plan.json'),{}),pages,config.shops);
    plan.pending||={};
    for(const shop of config.shops)if(shop.enabled&&requested.length)plan.pending[shop.id]=[...new Set([...(plan.pending[shop.id]||[]),...requested])];
    await atomicJson(path.join(dir,'collection-plan.json'),plan);
    const previous=await readJson(path.join(ROOT,'public/data/prices.json'),{offers:[],shops:[]});
    if(manualDeckRefresh)for(const shop of config.shops){
      const recent=new Set(previous.offers.filter(o=>o.shopId===shop.id&&o.verified&&Date.now()-Date.parse(o.observedAt)<10*60000).map(o=>o.number));
      plan.pending[shop.id]=(plan.pending[shop.id]||[]).filter(n=>!recent.has(n)&&!(plan.checks[shop.id]?.[n]?.outcome==='empty'&&Date.now()-Date.parse(plan.checks[shop.id][n].attemptedAt)<10*60000));
    }
    await atomicJson(path.join(dir,'collection-plan.json'),plan);
    const client=await new PoliteClient(path.join(dir,'http'),config.policy,{manualDeckRefresh}).init();
    const statuses=new Map(previous.shops.map(s=>[s.id,s]));
    if(reparseOnly){
      for(const [url,page] of Object.entries(pages)){
        const shop=config.shops.find(s=>s.id===page.shopId);if(!shop?.enabled)continue;
        const cached=await readJson(path.join(dir,'http',`${createHash('sha256').update(url).digest('hex')}.json`),null);
        if(!cached)throw new Error(`再解析用HTMLがありません: ${url}`);
        const runtimeShop=withDiscoveredSeries(shop,pages);
        runtimeShop.seriesSeeds=discoverSeries(runtimeShop,[cached.body]);
        const parsed=parsePage(runtimeShop,cached.body,url);
        if(!parsed.offers.length)throw new Error(`再解析で商品が0件になりました: ${url}`);
        page.offers=parsed.offers; // Retain original observedAt, including failures/stale pages.
      }
      await atomicJson(path.join(dir,'collected-pages.json'),pages);
    }
    for(const shop of config.shops) {
      if(reparseOnly)continue;
      if(only && shop.id!==only) continue;
      if(!shop.enabled) {statuses.set(shop.id,{...shop,status:'paused',message:shop.note});continue;}
      if(series && !shop.seriesSeeds?.[series]?.length)continue;
      const runtimeShop=withDiscoveredSeries(shop,pages);
      // Reuse a few recent cached navigation menus to seed all series at no HTTP cost.
      for(const [url,page]of Object.entries(pages).filter(([,p])=>p.shopId===shop.id).sort((a,b)=>b[1].observedAt.localeCompare(a[1].observedAt)).slice(0,3)){
        const cached=await readJson(path.join(dir,'http',`${createHash('sha256').update(url).digest('hex')}.json`),null);
        if(cached?.body){runtimeShop.seriesSeeds=discoverSeries(runtimeShop,[cached.body]);page.seriesLinks=runtimeShop.seriesSeeds;}
      }
      const cursor=plan.shops[shop.id]||={slot:0,lookup:0};
      const pending=plan.pending[shop.id]||=[];
      const targets=orderedLookupTargets(runtimeShop,watchCards,pages,queues[shop.id]||[],client.state.pages).filter(url=>{
        const n=searchNumber(runtimeShop,url);return requested.length||!n||lookupDue(n,runtimeShop,previous.offers,plan.checks[shop.id],config.policy,Date.now());
      });
      const pendingTargets=orderedLookupTargets(runtimeShop,pending,pages,queues[shop.id]||[],client.state.pages);
      const catalogTarget=!series&&!requested.length?nextCatalogLookup(runtimeShop,catalog,client.state.pages,targets,{preferStandard:cursor.lookup%4!==3,offers:previous.offers,checks:plan.checks[shop.id],policy:config.policy,now:Date.now()}):null;
      if(catalogTarget){targets.push(catalogTarget.url);console.log(`${shop.name}: DB補完候補 ${catalogTarget.number}`);}
      const seeds=[...shop.seeds.map(s=>new URL(s,shop.origin).href),...Object.values(runtimeShop.seriesSeeds).flat().map(s=>new URL(s,shop.origin).href),...targets,...pendingTargets];
      const automatic=!requested.length&&!series;
      const queue=queues[shop.id]=automatic?appendSweep(queues[shop.id]||[],seeds,shop):promoteLookups(mergeQueue(queues[shop.id]||[],seeds),targets);
      const roots=series?shop.seriesSeeds[series].map(s=>new URL(s,shop.origin).href):null;
      const visited=new Set();
      let read=0,errors=[],freshest=null;
      const limit=manualDeckRefresh?20:Math.min(maxPages || config.policy.maxPagesPerShopPerRun,config.policy.maxPagesPerShopPerRun);
      const prefer=bulkPriority(runtimeShop,catalog,pages);
      for(let i=0;i<limit;i++) {
        if(Date.now()>=deadline)break;
        const priority=!roots&&i<Math.min(requested.length?limit:catalogTarget?4:3,targets.length);
        // Persist the slot across jobs: 3 standard-priority / 1 general / 1 lookup.
        // Manual requests use targeted pages only and never start a full sweep.
        const slot=cursor.slot%5;
        const pendingNumbers=(plan.pending[shop.id]||[]).filter(n=>!manualDeckRefresh||requested.includes(n));
        const waiting=orderedLookupTargets(runtimeShop,pendingNumbers,pages,queue,client.state.pages).filter(url=>{
          const n=searchNumber(runtimeShop,url);return manualDeckRefresh||!n||lookupDue(n,runtimeShop,previous.offers,plan.checks[shop.id],config.policy,Date.now());
        });
        const due=u=>!visited.has(u)&&Date.now()-(client.state.pages[u]?.checkedAt||0)>=(manualDeckRefresh?10*60000:3*3600000);
        const pendingUrl=(manualDeckRefresh||slot<2)?waiting.find(due):null;
        const extra=slot===4?(catalogTarget?[catalogTarget.url]:targets):[];
        const url=pendingUrl|| (manualDeckRefresh?null:automatic?(nextSweepPage(queue,visited,shop,client.state.pages,Date.now(),extra,{preferUnvisited:slot===0||slot===2,priority:slot<3?prefer:null})||nextSweepPage(queue,visited,shop,client.state.pages,Date.now(),targets)):nextPage(queue,visited,roots||(priority?[targets[i]]:null),{exact:priority}));if(!url)break;
        visited.add(url);
        if(new URL(url).origin!==shop.origin) {errors.push('設定外のドメインを拒否');continue;}
        const beforeRequests=client.requests,number=searchNumber(runtimeShop,url,{includePages:true});let fetchedAt=null;
        const note=(outcome,attemptedAt)=>{if(number)(plan.checks[shop.id]||={})[number]={outcome,attemptedAt,url};};
        try {
          const result=await client.page(url);
          fetchedAt=result.checkedAt;
          if(process.env.CAPTURE_LOOKUP==='true' && targets.includes(url))await atomicJson(path.join(dir,'lookup-debug',`${shop.id}-${createHash('sha256').update(url).digest('hex').slice(0,12)}.json`),result);
          runtimeShop.seriesSeeds=discoverSeries(runtimeShop,[result.body]);
          const parsed=parsePage(runtimeShop,result.body,url);
          const searchEmpty=Boolean(number)&&!parsed.offers.length&&/該当する商品(?:は|が)(?:見つかりません|ありません)|検索結果[\s\S]{0,80}(?:0件|0 件)|商品が見つかりません/.test(result.body);
          if(!parsed.offers.length&&!searchEmpty) throw new Error('商品を検出できないため前回データを保持');
          if(!searchEmpty && pages[url]?.offers.length>=20 && parsed.offers.length<pages[url].offers.length*0.5) throw new Error('取得件数が半分未満になったため前回データを保持');
          pages[url]={shopId:shop.id,observedAt:new Date(result.checkedAt).toISOString(),offers:parsed.offers,seriesLinks:runtimeShop.seriesSeeds,...(searchEmpty?{searchEmpty:true}:{})};read++;
          const identified=parsed.offers.map(raw=>identify(raw,runtimeShop,url,overrides)).filter(Boolean);
          note(searchEmpty&&searchNumber(runtimeShop,url)?'empty':identified.some(o=>o.number===number)?'found':'unmatched',new Date(result.checkedAt).toISOString());
          plan.pending[shop.id]=settlePending(plan.pending[shop.id]||[],identified,number,{searchEmpty,morePages:parsed.nextPages.some(u=>listKey(u)===listKey(url))});
          cursor.slot++;if(slot===4)cursor.lookup++;
          freshest=Math.max(freshest||0,result.checkedAt);
          // Navigation is already in this response: discover series without extra requests.
          const seriesLinks=Object.values(runtimeShop.seriesSeeds).flat();
          appendSweep(queue,[...parsed.nextPages,...seriesLinks],shop);
          // Save observations before persisting completion of a requested card.
          // An interrupted long manual run must not lose prices already collected.
          if(pendingNumbers.length){await atomicJson(path.join(dir,'collected-pages.json'),pages);await atomicJson(path.join(dir,'queues.json'),queues);}
          console.log(`${shop.name}: ${parsed.offers.length}件 ${result.cacheHit?'キャッシュ':'取得'} ${url}`);
        } catch(e) {
          if(client.requests>beforeRequests||fetchedAt){note('failed',new Date(fetchedAt||Date.now()).toISOString());cursor.slot++;if(slot===4)cursor.lookup++;}
          errors.push(e.message);console.warn(`${shop.name}: ${e.message}`);
          const host=client.state.hosts[shop.origin];
          if(host?.cooldown>Date.now() || /アクセス上限/.test(e.message)){
            // Do not skip a sweep page just because the shared budget is exhausted.
            if(automatic)deferSweepPage(queue,url);
            break;
          }
          // A malformed/empty listing must not prevent checking the other card.
        }
        await atomicJson(path.join(dir,'collection-plan.json'),plan);
      }
      shop.seriesSeeds=runtimeShop.seriesSeeds;
      statuses.set(shop.id,{...shop,status:errors.length?'partial':'active',message:errors.join(' / ') || shop.note,lastCheckedAt:freshest?new Date(freshest).toISOString():statuses.get(shop.id)?.lastCheckedAt||null,pagesRead:read,queuedPages:queue.length});
      await atomicJson(path.join(dir,'collected-pages.json'),pages);await atomicJson(path.join(dir,'queues.json'),queues);
      await atomicJson(path.join(dir,'collection-plan.json'),plan);
    }
    const offers=new Map();
    for(const [pageUrl,page] of Object.entries(pages)) {
      const shop=config.shops.find(s=>s.id===page.shopId);if(!shop?.enabled) continue;
      for(const raw of page.offers) {
        const identity=identify(raw,shop,pageUrl,overrides);if(!identity)continue;
        const id=`${shop.id}:${raw.productId||new URL(raw.url).pathname}`;
        const offer={...raw,...identity,id,shopId:shop.id,pageUrl,observedAt:page.observedAt};
        if(!offers.has(id)||offers.get(id).observedAt<offer.observedAt)offers.set(id,offer);
      }
    }
    // Explicit manual files use the same schema. No untrusted arbitrary URL is fetched.
    const manual=await readJson(path.join(ROOT,'config/manual-offers.json'),[]);
    for(const raw of manual){const shop=config.shops.find(s=>s.id===raw.shopId);if(!shop || !Number.isInteger(raw.price)||raw.price<=0||!['in','out','unknown'].includes(raw.stock)||!Number.isFinite(Date.parse(raw.observedAt))||Date.parse(raw.observedAt)>Date.now()+60000||new URL(raw.url).origin!==shop.origin)throw new Error('手動価格データが不正です');const idn=identify(raw,shop,raw.url,overrides);if(idn)offers.set(`manual:${shop.id}:${raw.url}`,{...raw,...idn,id:`manual:${shop.id}:${raw.url}`,manual:true});}
    const snapshot={schemaVersion:1,generatedAt:new Date().toISOString(),policy:config.policy,scope:'型番検索・収録弾別・総合一覧の取得済み価格を比較。売り切れも保存。全在庫の網羅ではありません。',watchCards,lookupStatus:lookupReport(config,watchCards,pages,[...offers.values()]),shops:config.shops.map(s=>({...statuses.get(s.id),...s,count:[...offers.values()].filter(o=>o.shopId===s.id).length})),offers:[...offers.values()]};
    snapshot.sweep=sweepReport({config,catalog,queues,pages,offers:snapshot.offers,http:client.state});
    const historyPath=path.join(ROOT,'public/data/history.json');
    let history=await readJson(historyPath,null);
    history=mergeHistory(history,previous,config,overrides);
    history=mergeHistory(history,snapshot,config,overrides);
    await atomicJson(historyPath,history);
    await atomicJson(path.join(ROOT,'public/data/prices.json'),snapshot);
    await writeCollectionReport();
    await audit({quiet:true});
    console.log(`保存: ${snapshot.offers.length}商品 / 今回のHTTP要求 ${client.requests}回`);
    return snapshot;
  } finally {await lock.close();await unlink(path.join(dir,'collect.lock'));}
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const arg=(key)=>process.argv.find(v=>v.startsWith(`--${key}=`))?.split('=')[1];
  collect({only:arg('shop'),maxPages:Number(arg('pages'))||null,series:arg('series')?.toUpperCase()||null,reparseOnly:process.argv.includes('--reparse')}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
