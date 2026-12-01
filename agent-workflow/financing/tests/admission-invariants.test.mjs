import test from 'node:test';
import assert from 'node:assert/strict';
import {publicationAdmissionProblems} from '../admission-invariants.mjs';
const card=(id,entity,date)=>({funding_insight_id:id,triggered_by_event_id:'EV-'+id,
 company:{name:'Isomorphic Labs',full_name:'Isomorphic Labs',application_entity_id:entity},
 financing:{round_code:'series_c',round:'C轮',announced_at:date,amount_normalized:{currency:'USD',value:5000000000,status:'exact'},
 investors:[{name:'Greenoaks',role:'本轮联合领投'},{name:'Sequoia Capital',role:'本轮领投'}]},
 market_scope:{market_region:'GLOBAL'}});
const base=card('FI-old','EN-old','2026-11-17'),fresh=card('FI-copy','EN-copy','2026-11-27');
const catalog=rows=>({cards:rows,event_cards:rows});
test('later commentary cannot admit an identical named round under another entity ID',()=>{
 const copy=structuredClone(fresh);copy.company.name='IsomorphicLabs';
 const p=publicationAdmissionProblems(catalog([base]),catalog([base,copy]));
 assert.deepEqual(p.map(x=>x.code),['possible_duplicate_published_round']);
 assert.equal(p[0].historical_card_id,'FI-old');assert.equal(p[0].added_card_id,'FI-copy');
});
test('distinct amount, currency, round, recipient, leaders and distant dates do not trigger same-round guard',()=>{
 for(const change of [
 c=>c.financing.amount_normalized.value=2100000000,c=>c.financing.amount_normalized.currency='EUR',
 c=>c.financing.round_code='series_b',c=>c.company.name=c.company.full_name='Another company',
 c=>c.financing.investors=[{name:'Other lead',role:'本轮领投'}],
 c=>c.financing.announced_at='2026-01-01',c=>c.financing.round_code='undisclosed'
 ]){const c=structuredClone(fresh);change(c);assert.deepEqual(publicationAdmissionProblems(catalog([base]),catalog([base,c])),[]);}
});
test('previously accepted history is not reclassified by an incremental admission guard',()=>{
 assert.deepEqual(publicationAdmissionProblems(catalog([base,fresh]),catalog([base,fresh])),[]);
});
test('reviewed duplicate with retained provenance and old-link alias is not a new public event',()=>{
 const canonical=structuredClone(base);canonical.source_event_ids=[base.triggered_by_event_id,fresh.triggered_by_event_id];
 const after=catalog([canonical]);after.card_aliases={'FI-copy':'FI-old'};
 assert.deepEqual(publicationAdmissionProblems(catalog([base,fresh]),after),[]);
});
test('China funding admission requires company evidence, not only event-market context',()=>{
 const c=card('FI-cn','EN-cn','2026-11-27');c.company.name=c.company.full_name='Local company';
 c.market_scope={market_region:'CN',china_market_basis:['event_market']};
 assert.deepEqual(publicationAdmissionProblems(catalog([]),catalog([c])).map(x=>x.code),['unbound_china_funding_market']);
 for(const basis of ['actor_origin','funding_company_evidence:china_legal_entity:本地有限公司','reviewed_company_market:EV-cn']){
 c.market_scope.china_market_basis=[basis];assert.deepEqual(publicationAdmissionProblems(catalog([]),catalog([c])),[]);
 }
});

test('incremental admission blocks business-only consumer-device classification without rewriting history',()=>{
 const c=card('FI-industrial','EN-industrial','2026-11-30');
 c.financing_tags={product_form:{id:'consumer-device'},customers:[{id:'business'}]};
 assert.deepEqual(publicationAdmissionProblems(catalog([]),catalog([c])).map(p=>p.code),['consumer_device_business_only']);
 assert.deepEqual(publicationAdmissionProblems(catalog([c]),catalog([c])),[]);
 const fixed=structuredClone(c);fixed.financing_tags.product_form=null;
 assert.deepEqual(publicationAdmissionProblems(catalog([]),catalog([fixed])),[]);
});
