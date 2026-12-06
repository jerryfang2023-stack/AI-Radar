import test from 'node:test';
import assert from 'node:assert/strict';
import {fundingInvestorLeadershipProblems,subjectCompanyForEvent} from '../funding-insight-v1-utils.mjs';

test('explicit plural lead investors establishes the quoted round role',()=>{
 const quote='Sands Capital and Altimeter Capital were the lead investors.';
 for(const name of ['Sands Capital','Altimeter Capital'])assert.deepEqual(fundingInvestorLeadershipProblems([{name,role:'本轮联合领投',evidence_refs:[{quote}]}]),[]);
});
test('backing and participation still cannot establish a lead role',()=>{
 for(const quote of ['Backed by Example Capital.','Example Capital participated in the round.','Example Capital announced a lead investorship programme.','Example Capital is among the leading investors in AI.'])assert.deepEqual(fundingInvestorLeadershipProblems([{name:'Example Capital',role:'本轮领投',evidence_refs:[{quote}]}]),['funding_investor_lead_role_unsubstantiated']);
});
function fixture(){const event={event_id:'EV-example',event_type:'funding',entities:['EN-the','EN-civic'],claim_refs:['CL-example'],display_title_zh:'CivicAI融资',object:'$10 million Series A',metrics:['$10 million']};const entities=[{entity_id:'EN-the',entity_type:'organization_candidate',canonical_name:'The',aliases:[]},{entity_id:'EN-civic',entity_type:'organization_candidate',canonical_name:'CivicAI',aliases:[]}];const claims=[{claim_id:'CL-example',claim_type:'funding',verification_status:'accepted',subject:'CivicAI',object:'$10 million Series A',source_quote:'The raise includes a $10 million Series A financing.'}];return{event,entities,claims};}
test('a funding-clause article cannot outrank the accepted company subject',()=>{const{event,entities,claims}=fixture();const result=subjectCompanyForEvent(event,entities,{},claims,['CivicAI is an AI work platform for municipalities.']);assert.equal(result?.canonical_name,'CivicAI');});
test('the same generic article is rejected from the global company index',()=>{const{event,entities,claims}=fixture();const result=subjectCompanyForEvent({...event,entities:['EN-civic']},entities.filter(x=>x.entity_id!=='EN-the'),{companies:[{id:'EN-the',name:'The',sourceType:'organization_candidate'}]},claims);assert.equal(result?.canonical_name,'CivicAI');});
test('a generic article alone does not manufacture a recipient',()=>{const{event,entities,claims}=fixture();assert.equal(subjectCompanyForEvent({...event,entities:['EN-the']},entities.filter(x=>x.entity_id==='EN-the'),{},claims),null);});

test('multiword company names beginning with The remain eligible',()=>{const{event,claims}=fixture();const name='The Trade Desk';const recipient={entity_id:'EN-ttd',entity_type:'organization_candidate',canonical_name:name,aliases:[]};const claim={...claims[0],subject:name,source_quote:'The Trade Desk raised $10 million in a financing round.'};assert.equal(subjectCompanyForEvent({...event,entities:[recipient.entity_id]},[recipient],{},[claim])?.canonical_name,name);});
