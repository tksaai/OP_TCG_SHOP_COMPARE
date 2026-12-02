import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,cp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL,fileURLToPath} from 'node:url';
const repository=fileURLToPath(new URL('../',import.meta.url));

test('manual deck collection stays on requested searches, exceeds the daily cap and persists results/checks',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'op-collect-integration-'));
  const write=async(file,value)=>{await mkdir(path.dirname(path.join(root,file)),{recursive:true});await writeFile(path.join(root,file),JSON.stringify(value));};
  const savedFetch=globalThis.fetch,savedNow=Date.now;
  const env=Object.fromEntries(['GITHUB_ACTIONS','GITHUB_EVENT_NAME','LOOKUP_CARDS'].map(k=>[k,process.env[k]]));
  try{
    await cp(path.join(repository,'scripts'),path.join(root,'scripts'),{recursive:true});
    await cp(path.join(repository,'public'),path.join(root,'public'),{recursive:true,filter:src=>!['data','images','vendor'].includes(path.basename(src))});
    await write('package.json',{type:'module'});
    const policy={staleAfterHours:36,cacheTtlHours:3,minIntervalMs:10000,maxRequestsPerShopPerDay:20,maxPagesPerShopPerRun:5,timeoutMs:1000};
    const shop={id:'testshop',name:'Fixture',enabled:true,origin:'https://fixture.invalid',adapter:'cart',seeds:['/unrelated'],seriesSeeds:{OP18:['/bulk']},cardSearch:{path:'/product-list',parameter:'keyword'}};
    await write('config/automation.json',{collector:'github-actions'});await write('config/shops.json',{policy,shops:[shop],watchCards:[]});
    await write('config/series-catalog.json',{series:[{id:'OP18'}]});
    await write('public/data/catalog.json',{'OP18-021':{db:true,name:'test',blocks:['5']},'OP18-022':{db:true,name:'missing',blocks:['5']}});
    await write('public/data/prices.json',{schemaVersion:1,generatedAt:new Date().toISOString(),policy,shops:[shop],offers:[]});
    let clock=savedNow();Date.now=()=>clock;
    await write('.cache/http/http.json',{hosts:{[shop.origin]:{requests:Array(20).fill(clock-60000),last:clock-60000,count:20,cooldown:0}},pages:{}});
    const calls=[];
    globalThis.fetch=async url=>{
      calls.push(String(url));clock+=11000;
      const u=new URL(url);
      if(u.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /');
      assert.equal(u.pathname,'/product-list');
      if(u.searchParams.get('keyword')==='OP18-022')return new Response('検索結果 0件');
      assert.equal(u.searchParams.get('keyword'),'OP18-021');
      return new Response('<li class="list_item_cell"><a href="https://fixture.invalid/product/1"><span class="goods_name">ルフィ OP18-021</span><p class="selling_price"><span class="figure">100<span>円</span></span>(税込)</p><p class="stock">在庫数 4枚</p></a></li>');
    };
    process.env.GITHUB_ACTIONS='true';process.env.GITHUB_EVENT_NAME='workflow_dispatch';process.env.LOOKUP_CARDS='OP18-021,OP18-022';
    const {collect}=await import(pathToFileURL(path.join(root,'scripts/collect.mjs')).href);
    const snapshot=await collect();
    assert.equal(snapshot.offers.length,1);assert.equal(snapshot.offers[0].price,100);
    assert.equal(calls.length,3);assert.ok(calls.every(url=>!url.includes('unrelated')&&!url.includes('/bulk')));
    const plan=JSON.parse(await readFile(path.join(root,'.cache/collection-plan.json'),'utf8'));
    assert.deepEqual(plan.pending.testshop,[]);assert.equal(plan.checks.testshop['OP18-022'].outcome,'empty');assert.equal(plan.shops.testshop.slot,2);
    const report=JSON.parse(await readFile(path.join(root,'public/data/collection-status.json'),'utf8'));
    assert.equal(report.rows['OP18-022'].testshop.state,'not_listed');
    const http=JSON.parse(await readFile(path.join(root,'.cache/http/http.json'),'utf8'));assert.equal(http.hosts[shop.origin].requests.length,23);
    process.env.GITHUB_EVENT_NAME='schedule';process.env.LOOKUP_CARDS='';
    const automatic=await collect();assert.equal(calls.length,3);assert.equal(automatic.offers.length,1);
    assert.match(automatic.shops[0].message,/アクセス上限/);
  }finally{
    globalThis.fetch=savedFetch;Date.now=savedNow;for(const [k,v] of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
    const resolved=path.resolve(root);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(root).startsWith('op-collect-integration-'));
    await rm(resolved,{recursive:true,force:true});
  }
});
