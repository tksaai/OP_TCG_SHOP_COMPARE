import {prepareOptimization,optimizePrepared} from './deck-optimizer.js';

self.onmessage=({data:{entries,snapshot,options}})=>{
  let confirmed;
  for(const allowUnknown of [false,true]){
    const opts={...options,allowUnknown,timeoutMs:4000};
    const prepared=prepareOptimization(entries,snapshot,opts);
    const pack=(result,done)=>({done,reference:allowUnknown&&!!result.best?.quote.quantityUnconfirmed,best:result.best,baselinePlan:result.baselinePlan,missing:result.baseline.rows.filter(r=>r.missingQuantity).map(r=>({number:r.number,quantity:r.missingQuantity})),confirmedMissing:confirmed?.missing||[],status:result.status||'searching'});
    // Show a usable candidate while the worker continues searching.
    self.postMessage(pack(prepared,false));
    const result=optimizePrepared(entries,prepared,opts),message=pack(result,!!result.best||allowUnknown);
    if(!allowUnknown)confirmed=message;
    self.postMessage(message);
    if(message.done)break;
  }
};
