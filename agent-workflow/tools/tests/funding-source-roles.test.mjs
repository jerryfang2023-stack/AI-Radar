import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeFundingAmount,canonicalFundingEventAmount,fundingEventCardConsistencyProblems,subjectCompanyForEvent} from '../funding-insight-v1-utils.mjs';
const event={event_id:'EV-role',event_type:'funding',event_status:'completed',publication_status:'verified',display_title_zh:'示例AI完成融资',action:'完成',object:'1000亿元融资',metrics:['1000亿元'],claim_refs:['CL-role']};
const claim={claim_id:'CL-role',claim_type:'funding',verification_status:'accepted',subject:'示例AI',object:'1000亿元融资',source_quote:'示例AI本轮融资募资规模区间在1000亿元至1055亿元，投后估值6155亿元。'};
const card=amount=>({company:{entity_id:'EN-role',name:'示例AI'},financing:{amount,round:'轮次未披露'}});
test('explicit CNY bounds preserve both endpoints without a point value',()=>{const a=normalizeFundingAmount('1000亿元至1055亿元');assert.equal(a.status,'range');assert.equal(a.value,null);assert.equal(a.min_value,100000000000);assert.equal(a.max_value,105500000000);});
test('CNY ranges allow shared or different units',()=>{assert.equal(normalizeFundingAmount('5–6亿元').min_value,500000000);assert.equal(normalizeFundingAmount('5000万元到1亿元').min_value,50000000);assert.equal(normalizeFundingAmount('6亿元至5亿元').status,'unparsed');});
test('original current round range beats an endpoint-only headline',()=>{assert.equal(canonicalFundingEventAmount(event,[claim]),'1000亿元至1055亿元');assert.ok(fundingEventCardConsistencyProblems(card('1000亿元'),event,[claim],[]).includes('funding_current_round_amount_mismatch'));assert.deepEqual(fundingEventCardConsistencyProblems(card('1000亿元至1055亿元'),event,[claim],[]),[]);});
test('a market forecast is not financing for a company named by a model',()=>{const c={...claim,source_quote:'机构把2027年全球AI项目融资规模预期从3000亿美元上调至5450亿美元。'};assert.deepEqual(fundingEventCardConsistencyProblems(card('5450亿美元'),event,[c],[]),['funding_event_is_market_forecast']);});
test('a forecast beside an explicit completed company round does not reject the real round',()=>{const e={...event,object:'5000万元融资',metrics:['5000万元']},c={...claim,source_quote:'机构预计全球AI市场融资增长。示例AI完成5000万元融资。'};assert.deepEqual(fundingEventCardConsistencyProblems(card('5000万元'),e,[c],[]),[]);});

test('raised a company amount remains valid beside a separate market forecast',()=>{const e={...event,object:'$5 million',metrics:['$5 million']},c={...claim,source_quote:'Acme raised $5 million. Analysts forecast global AI funding will grow.'};assert.deepEqual(fundingEventCardConsistencyProblems(card('$5 million'),e,[c],[]),[]);});
test('raising a market forecast is not a completed company raise',()=>{const c={...claim,source_quote:'Analysts raised their forecast for global AI funding to $545 billion.'};assert.deepEqual(fundingEventCardConsistencyProblems(card('$545 billion'),event,[c],[]),['funding_event_is_market_forecast']);});

test('a recovered card cannot give the investor ID to a differently named issuer', () => {
  const c = card('$5 million');
  c.company.name = 'Example Labs';
  c.financing.investors = [{ name: 'Example Ventures' }];
  const entities = [{entity_id:c.company.entity_id, canonical_name:'Example Ventures'}];
  assert.deepEqual(fundingEventCardConsistencyProblems(c, event, [claim], entities), ['subject_company_unresolved']);
  c.company.application_entity_id = 'FICO-reviewed';
  assert.deepEqual(fundingEventCardConsistencyProblems(c, event, [claim], entities), []);
});

test('unverified investor-first legacy claims cannot drive provider searches for the backer', () => {
  const composite = { ...claim, subject: 'Backed by Alpha and Beta, Horizon AI', source_quote: 'raised $5 million in a round co-led by Alpha and Beta' };
  const e = { ...event, entities:['EN-beta'], object:'$5 million', metrics:['$5 million'] };
  const entities = [{entity_id:'EN-beta', canonical_name:'Beta', entity_type:'organization_candidate'}];
  assert.equal(subjectCompanyForEvent(e, entities, {}, [composite]), null);
});
