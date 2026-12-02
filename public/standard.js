// Japanese official rules checked 2026-12-01. This is a collection priority,
// not deck legality validation (pairs, event restrictions and release dates vary).
export const STANDARD_RULES={checkedAt:'2026-12-01',source:'https://www.onepiece-cardgame.com/topics/085.php',blocksSource:'https://www.onepiece-cardgame.com/news/blockicon-card.html',bansSource:'https://www.onepiece-cardgame.com/news/restriction.html',
  periods:[{from:'2026-04-01T00:00:00+09:00',until:'2027-04-01T00:00:00+09:00',blocks:['2','3','4','5','X']},{from:'2027-04-01T00:00:00+09:00',until:'2028-04-01T00:00:00+09:00',blocks:['3','4','5','6','X']}],
  bannedFrom:'2026-11-28T00:00:00+09:00',banned:['OP06-047','OP03-040','OP06-086','ST10-001','OP06-116','OP14-020']};
export const normalizeBlock=value=>{const s=String(value??'').normalize('NFKC').trim().toUpperCase();return /^(?:[1-9]|X)$/.test(s)?s:null;};
export function standardStatus(number,card,now=Date.now()){
  const period=STANDARD_RULES.periods.find(p=>now>=Date.parse(p.from)&&now<Date.parse(p.until));
  if(!period||!card?.blocks?.length)return 'unknown';
  if(now>=Date.parse(STANDARD_RULES.bannedFrom)&&STANDARD_RULES.banned.includes(number))return 'banned';
  return card.blocks.some(b=>period.blocks.includes(b))?'standard':'extra';
}
export const standardLabels={standard:'スタンダード優先',extra:'対象ブロック外',banned:'禁止カード・通常巡回',unknown:'ブロック判定未確認'};
