import test from 'node:test';
import assert from 'node:assert/strict';
import {isPendingFundingTitle,isWithdrawnFundingTitle} from '../lib/funding-transaction-status.mjs';

test('proposed financing headlines remain pending until closed',()=>{
 for(const title of [
  'Exclusive: Simplismart set to raise $42 Mn led by Peak XV at $243 Mn valuation',
  'AI company is poised to raise $42 million in Series C',
  'Acme preparing to close a funding round',
  'Acme plans to raise $42 million',
 ]) assert.equal(isPendingFundingTitle(title),true,title);
});
test('completed financing and planned product actions remain independent',()=>{
 for(const title of [
  'Simplismart raised $14 million in Series B',
  'Acme closes $42 million round and is set to hire engineers',
  'Acme is set to launch a model after raising $42 million',
  'Acme is set to expand after closing $42 million in funding',
 ]) assert.equal(isPendingFundingTitle(title),false,title);
 assert.equal(isWithdrawnFundingTitle('Acme closes $42 million round'),false);
});
