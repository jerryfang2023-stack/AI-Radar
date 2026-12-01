import {classificationAudienceProblems} from './taxonomy.mjs';
// Incremental checks raise review blockers; they never approve or merge facts.
const normalized=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const namedRound=card=>String(card.financing?.round_code||'');
const leaders=card=>[...new Set((card.financing?.investors||[]).filter(row=>/领投|lead/iu.test(row.role||'')).map(row=>normalized(row.name)).filter(Boolean))].sort();
export function publicationAdmissionProblems(before,after) {
 const prior=before.event_cards||[],oldIds=new Set(prior.map(row=>row.funding_insight_id)),problems=[];
 for(const card of after.event_cards||[]) {
  if(oldIds.has(card.funding_insight_id))continue;
  for(const code of classificationAudienceProblems({product_form_id:card.financing_tags?.product_form?.id,customer_ids:(card.financing_tags?.customers||[]).map(row=>row.id)}))
   problems.push({code,added_card_id:card.funding_insight_id,event_id:card.triggered_by_event_id});
  const scope=card.market_scope||{},basis=scope.china_market_basis||[];
  if(scope.market_region==='CN'&&!basis.some(row=>/^(?:actor_origin$|china_entity_alias:|funding_company_evidence:|reviewed_company_market:|confirmed_company_market:)/u.test(row)))
   problems.push({code:'unbound_china_funding_market',added_card_id:card.funding_insight_id,event_id:card.triggered_by_event_id});
  const round=namedRound(card),amount=card.financing?.amount_normalized,lead=leaders(card);
  if(!round||/undisclosed|unknown|multi_round/u.test(round)||amount?.status!=='exact'||!Number.isFinite(amount.value)||lead.length<2)continue;
  for(const old of prior) {
   const other=old.financing?.amount_normalized,oldLead=leaders(old);
   const sameName=normalized(card.company?.name)===normalized(old.company?.name);
   const gap=Math.abs(Date.parse(card.financing?.announced_at)-Date.parse(old.financing?.announced_at))/86400000;
   if(!sameName||!normalized(card.company?.name)||namedRound(old)!==round||other?.status!=='exact'
    ||amount.currency!==other.currency||amount.value!==other.value||!Number.isFinite(gap)||gap>31
    ||lead.length!==oldLead.length||lead.some((value,i)=>value!==oldLead[i]))continue;
   // Retained source-event identity can legitimately change a derived card ID.
   if((card.source_event_ids||[]).includes(old.triggered_by_event_id))continue;
   problems.push({code:'possible_duplicate_published_round',added_card_id:card.funding_insight_id,
    historical_card_id:old.funding_insight_id,event_id:card.triggered_by_event_id});
  }
 }
 return problems;
}
