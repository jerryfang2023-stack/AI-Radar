import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeFundingAmount,canonicalFundingEventAmount} from '../funding-insight-v1-utils.mjs';
test('Canadian dollar symbols, currency codes and adjacent qualifiers retain CAD',()=>{
 for(const value of ['C$8 million','CA$8M','CAD 8 million','8 million CAD','8 million Canadian dollars','800万加元','$8 million (CAD)']){
  const actual=normalizeFundingAmount(value);
  assert.equal(actual.currency,'CAD',value);assert.equal(actual.value,8000000,value);assert.equal(actual.display_zh,'800 万加元',value);
 }
 const primary=normalizeFundingAmount('C$8 million (approximately US$5.7 million)');
 assert.equal(primary.currency,'CAD');assert.equal(primary.value,8000000);
});
test('USD and Australian dollar amounts retain their own currencies',()=>{
 assert.equal(normalizeFundingAmount('$8 million').currency,'USD');
 assert.equal(normalizeFundingAmount('US$5.7 million').value,5700000);
 assert.equal(normalizeFundingAmount('A$8 million').currency,'AUD');
 assert.equal(normalizeFundingAmount('AUD 8 million').currency,'AUD');
 assert.equal(normalizeFundingAmount('C$8.5 million').value,8500000);
});

test('accepted original currency outranks an ambiguous dollar event summary',()=>{
 for(const quote of [
  'Acme has raised C$8 million (approximately US$5.7 million) in pre-seed funding.',
  'Acme has raised CAD 8 million in Series A funding.',
  'Acme announced it has closed an $8 million (CAD) Series A round.',
 ]){
  const event={event_type:'funding',action:'funding',object:'$8 million funding',metrics:['$8 million'],claim_refs:['CL-1']};
  const claim={claim_id:'CL-1',claim_type:'funding',verification_status:'accepted',subject:'Acme',object:event.object,source_quote:quote};
  const actual=normalizeFundingAmount(canonicalFundingEventAmount(event,[claim]));
  assert.equal(actual.currency,'CAD',quote);assert.equal(actual.value,8000000,quote);
 }
});
