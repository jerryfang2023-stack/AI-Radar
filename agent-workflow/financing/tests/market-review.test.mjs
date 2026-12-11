import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyReviewedFundingMarkets, inheritConfirmedCompanyMarkets } from '../../../01-SiteV2/site/scripts/build-funding-insights-frontstage.mjs';
import { publicationHold } from '../catalog.mjs';

const review = JSON.parse(fs.readFileSync(new URL('../../../01-SiteV2/content/12-applications/funding-insights/publication-review.json', import.meta.url)));
const iambic = {
  triggered_by_event_id: 'EV-65154e5eb49c218b',
  company: { name: 'Iambic', entity_id: 'EN-44ec15e31baddfe9', canonical_entity_consistent: true },
  market_scope: { market_region: 'CN', china_market_match: true, china_market_basis: ['event_market'] },
};

test('reviewed US headquarters overrides an erroneous repeated China event projection', () => {
  const unrelated = { ...iambic, triggered_by_event_id: 'EV-other', company: { name: 'Other' } };
  const [fixed, unchanged] = applyReviewedFundingMarkets(inheritConfirmedCompanyMarkets([iambic, unrelated]), review);
  assert.equal(fixed.market_scope.market_region, 'GLOBAL');
  assert.equal(fixed.market_scope.china_market_match, false);
  assert.deepEqual(fixed.market_scope.china_market_basis, []);
  assert.equal(unchanged, unrelated);
  assert.equal(iambic.market_scope.market_region, 'CN');
  const aggregated = { ...iambic, triggered_by_event_id: 'EV-new', source_event_ids: [iambic.triggered_by_event_id] };
  assert.equal(applyReviewedFundingMarkets([aggregated], review)[0].market_scope.market_region, 'GLOBAL');
});

test('market correction fails closed if the event changes company or review evidence is incomplete', () => {
  assert.throws(() => applyReviewedFundingMarkets([{ ...iambic, company: { name: 'Different company' } }], review), /binding_conflict/);
  const incomplete = { ...review, market_corrections: [{ ...review.market_corrections[0], source_quote: '' }] };
  assert.throws(() => applyReviewedFundingMarkets([iambic], incomplete), /invalid_financing_market_review/);
});

test('MOSI Pre-A evidence cannot publish as Zhipu; correct MOSI and separate Zhipu round remain eligible', () => {
  assert.ok(publicationHold({ triggered_by_event_id: 'EV-745ef35fd5483754' }, review));
  assert.equal(publicationHold({ triggered_by_event_id: 'EV-64d88a6be3258064' }, review), null);
  assert.equal(publicationHold({ triggered_by_event_id: 'EV-7eead74c2baae511' }, review), null);
});

test('a held financing candidate cannot reclassify earlier rounds of the same company', () => {
  const held = { ...iambic, funding_insight_id: 'FI-held', triggered_by_event_id: 'EV-held' };
  const prior = { ...iambic, funding_insight_id: 'FI-prior', triggered_by_event_id: 'EV-prior',
    market_scope: { market_region: 'GLOBAL', china_market_match: false, china_market_basis: [] } };
  const review = { holds: [{ event_id: 'EV-held', status: 'pending' }] };
  assert.equal(inheritConfirmedCompanyMarkets([held, prior], review)[1], prior);
  const aggregate = { ...held, triggered_by_event_id: 'EV-other', source_event_ids: ['EV-held', 'EV-other'] };
  assert.equal(inheritConfirmedCompanyMarkets([aggregate, prior], review)[1], prior);
  assert.equal(inheritConfirmedCompanyMarkets([held, prior], { holds: [] })[1].market_scope.market_region, 'CN');
  assert.equal(inheritConfirmedCompanyMarkets([held, prior],
    { holds: [{ event_id: 'EV-held', status: 'resolved' }] })[1].market_scope.market_region, 'CN');
});

test('late research cannot republish the legacy World Mechanics pronoun candidate', () => {
  const legacyResearch = JSON.parse(fs.readFileSync(new URL('../../../01-SiteV2/content/12-applications/funding-insights/2026-12-11.json', import.meta.url)));
  const legacy = legacyResearch.cards.find(card => card.triggered_by_event_id === 'EV-f76b6b538d73590c');
  assert.ok(legacy, 'retain the original research as provenance');
  const hold = publicationHold(legacy, review);
  assert.equal(hold?.canonical_event_id, 'EV-cf9db2fb3b102aad');
  assert.equal(hold?.fact_approval, false, 'do not approve an entity merge');
  const catalog = JSON.parse(fs.readFileSync(new URL('../../../01-SiteV2/site/data/financing-catalog-v1.json', import.meta.url)));
  const sameDisclosure = catalog.event_cards.filter(card => card.company.name === 'World Mechanics'
    && card.financing.announced_at === '2026-12-09' && card.financing.amount_normalized.value === 30_000_000);
  assert.equal(sameDisclosure.length, 1);
  assert.equal(sameDisclosure[0].triggered_by_event_id, hold.canonical_event_id);
  assert.equal(sameDisclosure[0].company.application_entity_id || sameDisclosure[0].company.entity_id, 'EN-26cb2c8fc68d615a');
  assert.ok(!catalog.cards.some(card => card.triggered_by_event_id === legacy.triggered_by_event_id));
});
