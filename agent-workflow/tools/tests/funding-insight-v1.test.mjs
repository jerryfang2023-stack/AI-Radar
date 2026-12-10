import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { taxonomyConsistencyProblems } from "../assert-taxonomy-consistency-v4-1.mjs";
import { classificationInput } from "../../financing/taxonomy.mjs";
import {
  FUNDING_INDUSTRY_IDS,
  FUNDING_INSIGHT_VERSION,
  FUNDING_TARGET_USER_IDS,
  FUNDING_USE_CASE_IDS,
  acceptedFundingCompanyIdentityForCard,
  acceptedFundingCompanyIdentityDecisions,
  buildFundingEntityReviewQueue,
  canonicalFundingEventAmount,
  canonicalFundingEventRound,
  ensureCanonicalFundingEvidence,
  ensureNamedCompanyEvidence,
  entityResolver,
  fundingEvidenceProofProblems,
  fundingEventCardConsistencyProblems,
  fundingDisclosureStatus,
  fundingInsightProblems,
  isEligibleFundingInsightEvent,
  normalizeFundingAmount,
  normalizeFounderRole,
  normalizeFundingRound,
  normalizeFundingInsightCard,
  partitionRoundInvestors,
  researchPayloadProblems,
  sanitizeResearchPayload,
  subjectCompanyForEvent,
  verifiedFundingEventCardCoverageProblems,
} from "../funding-insight-v1-utils.mjs";
import {
  canonicalSourceQuoteBodies,
  checkpointCardMatchesSelection,
  canonicalSources,
  fundingHistory,
  recoveryCardsFromGit,
  fundingResearchNameMatches,
  modelCorrectionProblem,
} from "../generate-funding-insights-deepseek.mjs";

test("organization formation partners cannot enter funding founder links", () => {
  const quote = "由长江北斗数字产业有限公司牵头，联合浙江百应科技组建，创始人林川负责运营。";
  const evidence_refs = [{ source_id: "src", quote }];
  const payload = { company: { name: "长江词元", founders: [
    { name: "长江北斗数字产业有限公司", role: "联合创始人", evidence_refs },
    { name: "浙江百应科技", role: "联合组建方", evidence_refs },
    { name: "林川", role: "创始人", evidence_refs },
  ] } };
  assert.deepEqual(sanitizeResearchPayload(payload, [{ source_id: "src", body_clean: quote }]).company.founders.map(row => row.name), ["林川"]);
  const card = normalizeFundingInsightCard(payload);
  assert.deepEqual(card.company.founders.map(row => row.name), ["林川"]);
  assert.deepEqual(buildFundingEntityReviewQueue([card]).candidates.map(row => row.research_name), ["林川"]);
});

test("research hierarchy retries distinguish industry IDs from market subcategories", () => {
  for (const issue of ["market_subcategory_id_unknown", "market_subcategory_parent_mismatch"]) {
    const guidance = modelCorrectionProblem(issue);
    assert.ok(guidance.startsWith(issue));
    assert.ok(guidance.includes('"legal":"industry_applications"'));
    assert.ok(guidance.includes("Do not copy industry_ids"));
  }
  assert.equal(modelCorrectionProblem("investors_missing"), "investors_missing");
});

test("ambiguous recipient name retries require canonical original evidence", () => {
  const issue = "ambiguous_company_full_name_not_in_canonical_source";
  const guidance = modelCorrectionProblem(issue);
  assert.ok(guidance.startsWith(issue));
  assert.ok(guidance.includes("copied verbatim from SOURCE_CLASS=canonical_event_source"));
  assert.ok(guidance.includes("Do not add a legal suffix"));
  assert.ok(guidance.includes("unrelated evidence must be removed"));
});

test("late financing rounds retain their letters without reading prose as a round", () => {
  assert.equal(normalizeFundingRound("Series H").code, "series_h");
  assert.equal(normalizeFundingRound("L轮").code, "series_l");
  assert.equal(normalizeFundingRound("Series H extension").code, "series_h_extension");
  assert.notEqual(normalizeFundingRound("series investments").code, "series_i");
  assert.notEqual(normalizeFundingRound("series funding").code, "series_f");
});

test("angel investor names do not disclose a financing round", () => {
  const event = { claim_refs: ["C"], object: "完成新一轮融资" };
  const claim = { claim_id: "C", claim_type: "funding", verification_status: "accepted", source_quote: "美酷瑞完成新一轮融资，本轮由上海天使会联合投资。" };
  assert.equal(canonicalFundingEventRound(event, [claim]).code, "undisclosed");
  assert.equal(normalizeFundingRound("天使").code, "angel");
  assert.equal(normalizeFundingRound("公司完成数千万元天使轮融资，由上海天使会投资").code, "angel");
  assert.equal(normalizeFundingRound("完成天使++轮融资").code, "angel_plus_plus");
  assert.equal(normalizeFundingRound("完成数千万元天使融资").code, "angel");
  assert.notEqual(normalizeFundingRound("公司获天使投资人投资").code, "angel");
});

test("angel investor is a participant role independent of the financing round", () => {
  const participant = { name: "Jane", role: "天使投资人" };
  const prior = { name: "John", role: "此前天使投资人" };
  for (const round of ["A轮", "多轮融资", "轮次未披露"]) {
    const partition = partitionRoundInvestors([participant, prior], round);
    assert.deepEqual(partition.current.map(x => x.name), ["Jane"]);
    assert.deepEqual(partition.other.map(x => x.name), ["John"]);
  }
});

test("targeted funding research does not restore unrelated event cards from stale checkpoints", () => {
  const selected = new Set(["EV-current-a", "EV-current-b"]);
  assert.equal(checkpointCardMatchesSelection("EV-current-a", selected), true);
  assert.equal(checkpointCardMatchesSelection("EV-stale", selected), false);
  assert.equal(checkpointCardMatchesSelection("EV-any", new Set()), true);
});

test("financing taxonomy gate retains active checks without depending on frozen applications", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "financing-taxonomy-scope-"));
  const write = (file, value) => { const target = path.join(root, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, JSON.stringify(value)); };
  try {
    fs.mkdirSync(path.join(root, "01-SiteV2/content/11-databases/data-center-v4"), { recursive: true });
    fs.mkdirSync(path.join(root, "01-SiteV2/content/12-applications/funding-insights"), { recursive: true });
    write("agent-workflow/product/tag-taxonomy-v4.json", { tags: [], facets: [] });
    write("01-SiteV2/site/data/data-center-v4-frontstage.json", { meta: { taxonomyVersion: "TAG-V4.1" } });
    write("01-SiteV2/site/data/funding-insights-v1.json", { meta: { taxonomy_version: "TAG-V4.1" } });
    assert.deepEqual(taxonomyConsistencyProblems(root), []);
    assert.ok(taxonomyConsistencyProblems(root, { includeArchivedApplications: true }).some(issue => issue.includes("trend application")));
    write("01-SiteV2/site/data/funding-insights-v1.json", { meta: { taxonomy_version: "stale" } });
    assert.ok(taxonomyConsistencyProblems(root).includes("funding application taxonomy version drift"));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("accepted financing round takes precedence over infrastructure product descriptions", () => {
  const event = { claim_refs: ["CL-C"], object: "软硬一体基础设施支撑具身智能产业落地", display_title_zh: "地瓜机器人完成4亿美元C轮融资" };
  const claim = { claim_id: "CL-C", claim_type: "funding", verification_status: "accepted", source_quote: "9月17日，地瓜机器人宣布完成4亿美元C轮融资。" };
  assert.equal(canonicalFundingEventRound(event, [claim]).code, "series_c");
  assert.equal(canonicalFundingEventRound(event, [{ ...claim, verification_status: "pending" }]).code, "series_c");
  assert.equal(canonicalFundingEventRound(event, [{ ...claim, claim_id: "UNRELATED" }]).code, "series_c");
  assert.equal(canonicalFundingEventRound({ object: "基础设施投资" }).code, "infrastructure");
});

test("current English round is not combined with a historical seed in the next sentence", () => {
  const event = { claim_refs: ["CL-A"], object: "$25 million Series A" };
  const claim = { claim_id: "CL-A", claim_type: "funding", verification_status: "accepted", source_quote: "Cymphony raised $25 million in Series A funding. The round follows a previously undisclosed seed investment of $5 million." };
  assert.equal(canonicalFundingEventRound(event, [claim]).code, "series_a");
  assert.equal(canonicalFundingEventRound(event, [{ ...claim, source_quote: "Acme raised $12.55 million in Series A funding. Previously it raised seed funding." }]).code, "series_a");
});

test('Indian funding retains crore/lakh units and does not select another company dollar amount', () => {
  for (const amount of ['Rs 9 crore','₹9 crore','INR 90 million','Rs. 900 lakh']) {
    const parsed=normalizeFundingAmount(amount);
    assert.equal(parsed.currency,'INR');assert.equal(parsed.value,90000000);assert.equal(parsed.status,'exact');
  }
  assert.equal(normalizeFundingAmount('over ₹2 crore').status,'lower_bound');
  const event={event_id:'EV-INR',event_type:'funding',object:'Rs 9 crore',metrics:['Rs 9 crore','$2.7 million'],claim_refs:['CL-INR']};
  const claims=[{claim_id:'CL-INR',claim_type:'funding',verification_status:'accepted',subject:'Vytalyou',object:'Rs 9 crore',source_quote:'Vytalyou has raised Rs 9 crore in a pre-Series A round. Biopeak raised $2.7 million in January.'}];
  assert.equal(normalizeFundingAmount(canonicalFundingEventAmount(event,claims)).currency,'INR');
  assert.equal(normalizeFundingAmount(canonicalFundingEventAmount(event,claims)).value,90000000);
});

test("qualified foreign Chinese amounts retain currency instead of a truncated CNY metric", () => {
  const event = { event_id: "EV-USD", event_type: "funding", metrics: ["超千万"], claim_refs: ["CL-USD"] };
  const claims = [{ claim_id: "CL-USD", claim_type: "funding", verification_status: "accepted", source_quote: "星路科技宣布，已于今年早些时候完成超千万美元A+轮战略融资，获汇丰参与。" }];
  assert.equal(canonicalFundingEventAmount(event, claims), "超千万美元");
  const amount = normalizeFundingAmount(canonicalFundingEventAmount(event, claims));
  assert.equal(amount.currency, "USD");
  assert.equal(amount.min_value, 10000000);
  assert.equal(amount.status, "lower_bound");
  assert.equal(normalizeFundingAmount("近亿美元").currency, "USD");
  assert.equal(normalizeFundingAmount("近亿美元").status, "approximate");
  assert.equal(normalizeFundingAmount("超千万元").currency, "CNY");
});

test("research discovery accepts source-bound bilingual Chinese short names without inventing identities", () => {
  const company = "深度内核（DeepKernel）";
  assert.equal(fundingResearchNameMatches("深度内核完成数千万元种子轮融资", company), true);
  assert.equal(fundingResearchNameMatches("深度内核 (DeepKernel) 完成融资", company), true);
  assert.equal(fundingResearchNameMatches("DeepKernel software in Europe", company), false);
  assert.equal(fundingResearchNameMatches("顺为资本投资另一家公司", company), false);
  assert.equal(fundingResearchNameMatches("上海完成融资", "上海科技有限公司"), false);
  assert.equal(fundingResearchNameMatches("任何公司", ""), false);
});
import {
  preserveFundingSourceChannels,
  verifiedFundingEventCount,
  verifiedFundingSourceUrls,
} from "../build-funding-source-health-v1.mjs";
import { resolveReviewedCompany } from "../project-funding-taxonomy-to-events-v4-1.mjs";
import { fundingCompanyChinaEvidence, inheritConfirmedCompanyMarkets } from "../../../01-SiteV2/site/scripts/build-funding-insights-frontstage.mjs";
import { classificationEntityAggregationProblems, sourceTitleQuarantinesProjection, fundingCardsByTrigger } from "../assert-taxonomy-consistency-v4-1.mjs";

test("confirmed company market is shared across rounds without guessing from names or unreviewed IDs", () => {
  const card = (id, entity, confirmed, region) => ({ funding_insight_id:id, company:{name:'Same name',entity_id:entity,canonical_entity_consistent:confirmed}, market_scope:{market_region:region,china_market_basis:[]} });
  const rows = inheritConfirmedCompanyMarkets([card('old','E1',true,'CN'),card('new','E1',true,'GLOBAL'),card('other','E2',true,'GLOBAL'),card('unreviewed','E1',false,'GLOBAL')]);
  assert.deepEqual(rows.map(c=>c.market_scope.market_region), ['CN','CN','GLOBAL','GLOBAL']);
  assert.deepEqual(rows[1].market_scope.china_market_basis,['confirmed_company_market:old']);
});

test("taxonomy validates the event's own card before a repost's cross-reference", () => {
  const repost = { triggered_by_event_id: "SEPT", source_event_ids: ["JAN", "SEPT"] };
  const original = { triggered_by_event_id: "JAN" };
  const cards = fundingCardsByTrigger([repost, original]);
  assert.equal(cards.get("JAN"), original);
  assert.equal(cards.get("SEPT"), repost);
});

test("implicit near-100-million-yuan wording retains its approximate qualifier during canonical reuse", () => {
  const event = { display_title_zh: "大鱼智行完成近亿元Pre-B轮融资，加速构建AI智能轻出行平台", metrics: [], claim_refs: [] };
  assert.equal(canonicalFundingEventAmount(event), "近亿元");
  assert.deepEqual(normalizeFundingAmount("近亿元"), {
    currency: "CNY", value: 100000000, min_value: null, max_value: null,
    unit: "base", status: "approximate", display_zh: "约 1 亿元",
  });
  const payload = { financing: { amount: "亿元", evidence_refs: [] } };
  ensureCanonicalFundingEvidence(payload, { claims: [] }, event, []);
  assert.equal(payload.financing.amount, "近亿元");
  assert.equal(canonicalFundingEventAmount({ display_title_zh: "公司估值近亿元", metrics: ["亿元"] }), "");
});

test("China application scope uses funded-company evidence, not publisher, headquarters text or an investor", () => {
  const card = {
    company: { name: "九章智电", full_name: "北京九章智电科技有限公司", headquarters: "北京", evidence_refs: [
      { source_id: "S", source_content_hash: "hash", quote_hash: "quote", quote: "北京九章智电科技有限公司（以下简称：九章智电）是一家专注AI+电力交易领域的科技公司。" },
    ] }, research_sources: [{ source_id: "S", publisher: "投资界" }],
  };
  assert.equal(fundingCompanyChinaEvidence(card).matched, true);
  assert.equal(fundingCompanyChinaEvidence({ ...card, company: { ...card.company, name: "Foreign AI", full_name: "Foreign AI" } }).matched, false);
  assert.equal(fundingCompanyChinaEvidence({ ...card, research_sources: [] }).matched, false);
  assert.equal(fundingCompanyChinaEvidence({ ...card, company: { ...card.company, evidence_refs: [] } }).matched, false);
  const provincial = { ...card, company: { name: "浙江无问智行科技有限公司", evidence_refs: [{ ...card.company.evidence_refs[0], quote: "无问智科成立于2022年，总部位于浙江省湖州市德清县，是一家物理AI数据基础设施企业" }] } };
  assert.equal(fundingCompanyChinaEvidence(provincial).matched, false);
  assert.equal(fundingCompanyChinaEvidence(provincial, ["无问智科"]).matched, true);
});

test("only an explicitly quarantined source title excludes the catalog projection", () => {
  const event = { event_id: "E", display_title_zh: "智能体AI能否让美国制造业回归？" };
  const frontstage = { meta: { quarantinedEventIds: ["E"] }, events: [] };
  assert.equal(sourceTitleQuarantinesProjection(event, frontstage), true);
  assert.equal(sourceTitleQuarantinesProjection(event, { events: [] }), false);
  assert.equal(sourceTitleQuarantinesProjection(event, { ...frontstage, events: [{ id: "E" }] }), false);
  assert.equal(sourceTitleQuarantinesProjection({ ...event, display_title_zh: "公司完成融资" }, frontstage), false);
  assert.equal(sourceTitleQuarantinesProjection(null, frontstage), false);
});

test("taxonomy gates require canonical aggregation but forbid application identity promotion", () => {
  const row = { reviewed_classification_id: "REC-1", entity_id: "FICO-50b2676afbe30c83", dimension_id: "industry", value_id: "manufacturing" };
  const profile = { classificationRefs: ["TX-industry-manufacturing"] };
  assert.deepEqual(classificationEntityAggregationProblems(row), []);
  assert.ok(classificationEntityAggregationProblems(row, profile)[0].includes("leaked into canonical"));
  const canonical = { ...row, entity_id: "EN-50b2676afbe30c83" };
  assert.ok(classificationEntityAggregationProblems(canonical)[0].includes("aggregation missing"));
  assert.deepEqual(classificationEntityAggregationProblems(canonical, profile), []);
});

test("source health counts a verified event whose existing card is reused by deduplication", () => {
  assert.equal(verifiedFundingEventCount({
    meta: { counts: { funding_events: 1, auto_published: 0, deduplicated: 1 } },
    cards: [],
    queue: [{ event_id: "EV-existing", status: "deduplicated" }],
  }), 1);
  assert.equal(verifiedFundingEventCount({
    meta: { counts: { funding_events: 1, auto_published: 0, blocked: 1, deduplicated: 0 } },
    cards: [],
    queue: [{ event_id: "EV-blocked", status: "blocked" }],
  }), 0);
  assert.deepEqual([...verifiedFundingSourceUrls({
    cards: [],
    queue: [{ event_id: "EV-existing", status: "deduplicated" }],
  }, {
    cards: [{
      triggered_by_event_id: "EV-existing",
      source_event_ids: ["EV-existing", "EV-secondary"],
      research_sources: [{ source_url: "https://wonderful.ai/news?utm_source=test" }],
    }],
  }, [{
    event_id: "EV-existing",
    source_artifact_id: "SA-existing",
  }], [{
    source_artifact_id: "SA-existing",
    source_url: "https://www.wonderful.ai/news?scLang=en",
    canonical_url: "https://wonderful.ai/news?scLang=en",
  }])], [
    "https://wonderful.ai/news",
    "https://www.wonderful.ai/news",
  ]);
});

test("downstream funding projection cannot replace same-day source health with an empty cloud snapshot", () => {
  const previousChannels = [{ id: "keyword", fetched_count: 137, verified_event_count: 1 }];
  assert.deepEqual(preserveFundingSourceChannels([], {
    date: "2026-09-04",
    channels: previousChannels,
  }, "2026-09-04"), previousChannels);
  assert.deepEqual(preserveFundingSourceChannels([], {
    date: "2026-09-03",
    channels: previousChannels,
  }, "2026-09-04"), []);
  assert.deepEqual(preserveFundingSourceChannels([{ id: "rss" }], {
    date: "2026-09-04",
    channels: previousChannels,
  }, "2026-09-04"), [{ id: "rss" }]);
});

test("multi-company canonical funding events cannot publish a mismatched company amount", () => {
  const card = {
    company: { entity_id: "EN-SAMBA", name: "SambaNova Systems" },
    financing: { amount: "$312 million" },
    triggered_by_event_id: "EV-MULTI",
  };
  const event = {
    event_id: "EV-MULTI",
    entities: ["EN-OLIX", "EN-SAMBA"],
    claim_refs: ["CL-OLIX", "CL-SAMBA"],
  };
  const claims = [
    { claim_id: "CL-OLIX", subject: "OLIX", object: "$312 million" },
    { claim_id: "CL-SAMBA", subject: "SambaNova", object: "$1 billion" },
  ];
  const entities = [{ entity_id: "EN-SAMBA", canonical_name: "SambaNova" }];
  assert.deepEqual(
    fundingEventCardConsistencyProblems(card, event, claims, entities),
    ["funding_event_company_amount_mismatch"],
  );
});

test("funding cards reject an unnamed founder role as a named investor", () => {
  const card = {
    company: { entity_id: "EN-CLEAR-MORPH", name: "清醒异构", canonical_entity_consistent: true },
    financing: { investors: [{ name: "泾东集团创始人", role: "本轮参投" }] },
    triggered_by_event_id: "EV-CLEAR-MORPH",
  };
  assert.deepEqual(
    fundingEventCardConsistencyProblems(card, { event_id: "EV-CLEAR-MORPH" }),
    ["funding_investor_identity_unidentified"],
  );
});

test("multi-company funding cards can use the exact source quote when claim object is truncated", () => {
  const card = {
    company: { entity_id: "EN-LUMILENS", name: "Lumilens" },
    financing: { amount: "$700 million" },
    triggered_by_event_id: "EV-LUMILENS",
  };
  const event = {
    event_id: "EV-LUMILENS",
    entities: ["EN-LUMILENS", "EN-FOUNDER-ENTITY"],
    claim_refs: ["CL-LUMILENS"],
  };
  const claims = [{
    claim_id: "CL-LUMILENS",
    subject: "Optical networking startup Lumilens",
    object: "00M in funding - SiliconANGLE",
    source_quote: "The company raised the bulk of the capital, $700 million, through a Series C round.",
  }];
  const entities = [{ entity_id: "EN-LUMILENS", canonical_name: "Lumilens" }];
  assert.deepEqual(
    fundingEventCardConsistencyProblems(card, event, claims, entities),
    [],
  );
});

test("funding claim source quotes recover the funded company when a headline becomes the claim subject", () => {
  const card = {
    company: { entity_id: "EN-NEXUS", name: "奇点逃逸" },
    financing: { amount: "千万级" },
    triggered_by_event_id: "EV-NEXUS",
  };
  const event = {
    event_id: "EV-NEXUS",
    entities: ["EN-NEXUS", "EN-INVESTOR"],
    claim_refs: ["CL-NEXUS"],
  };
  const claims = [{
    claim_id: "CL-NEXUS",
    subject: "让Agent在协作中自进化，清华00后博士获千万元",
    object: "| 36氪首发",
    source_quote: "36氪获悉，近日奇点逃逸完成千万级种子轮融资。",
  }];
  const entities = [{ entity_id: "EN-NEXUS", canonical_name: "奇点逃逸" }];
  assert.deepEqual(fundingEventCardConsistencyProblems(card, event, claims, entities), []);
});
import { selectHistoricalFundingEvents } from "../backfill-funding-insights-history.mjs";
import { promptFor, selectFundingEventsForGeneration, sameFundingDisclosureForReuse } from "../generate-funding-insights-deepseek.mjs";
import { assertFundingFounderReview, collectFundingFounderCandidates } from "../build-funding-founder-review.mjs";
import { inspectFundingInsightWork } from "../inspect-funding-insight-work.mjs";
import {
  aggregateFundingRoundCards,
  buildFundingInsightsFrontstage,
  dedupeFundingRounds,
  fundingMarketCategoryDecision,
  fundingProductFormDecision,
  fundingProductFormId,
  enrichFundingHistory,
} from "../../../01-SiteV2/site/scripts/build-funding-insights-frontstage.mjs";
import {
  buildInvestmentInstitutionRegistry,
  investmentInstitutionId,
} from "../../product/investment-institution-v1.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("investment institution schema accepts public profile identity status", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(root,
    "agent-workflow/product/investment-institution-v1.schema.json"), "utf8"));
  const data = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/11-databases/investment-institutions-v1.json"), "utf8"));
  const institution = data.institutions.find((item) => item.public_profile);
  assert.ok(institution, "expected a public investment institution profile fixture");
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const fixture = {
    ...data,
    institutions: [{
      ...institution,
      public_profile: { ...institution.public_profile, identity_status: "verified" },
    }],
  };
  assert.equal(validate(fixture), true, ajv.errorsText(validate.errors));
});

test("canonical funding amount repairs a truncated K metric from the complete event metric", () => {
  assert.equal(canonicalFundingEventAmount({ metrics: ["$800", "$800,000"] }), "$800,000");
  assert.equal(canonicalFundingEventAmount({ metrics: ["$800K", "$800,000"] }), "$800K");
});

test("an implicit Chinese lower bound wins over an unrelated nearby financing teaser", () => {
  const claims = [
    {
      claim_id: "CL-BEILIAN",
      claim_type: "funding",
      verification_status: "accepted",
      source_quote: "近日，贝联珠贯完成超亿元A轮融资。",
    },
    {
      claim_id: "CL-UNRELATED",
      claim_type: "funding",
      verification_status: "accepted",
      source_quote: "Millennium Management拟创纪录募资200亿美元。",
    },
  ];
  const event = {
    claim_refs: claims.map((claim) => claim.claim_id),
    display_title_zh: "贝联珠贯完成超亿元A轮融资",
    metrics: ["超亿元", "200亿美元"],
  };

  assert.equal(canonicalFundingEventAmount(event, claims), "超亿元");
  assert.deepEqual(normalizeFundingAmount("超亿元"), {
    currency: "CNY",
    value: 100000000,
    min_value: 100000000,
    max_value: null,
    unit: "base",
    status: "lower_bound",
    display_zh: "超过 1 亿元",
  });
  const payload = { financing: { amount: "200亿美元", evidence_refs: [] } };
  ensureCanonicalFundingEvidence(payload, { claims }, event, []);
  assert.equal(payload.financing.amount, "超亿元");
});

test("withdrawn financing fails eligibility and persisted-card consistency", () => {
  const card = { company: { entity_id: "EN-listen", name: "Listen Labs" }, financing: { amount: "$1.5B" } };
  const base = { event_id: "EV-withdrawn", event_type: "funding", event_status: "announced",
    publication_status: "verified", metrics: ["$1.5B"], object: "$1.5B funding round" };
  for (const title of [
    "Listen Labs scrubbed a $1.5B funding round for Salesforce talks",
    "Listen Labs shelved its $1.5B funding round",
    "Listen Labs 取消15亿美元融资轮，转向收购谈判",
    "Listen Labs funding round never closed",
    "OpenAI又要融资了：1.2万亿美元估值，谁还敢接下一棒？",
    "人工智能公司寻求新一轮融资",
    "Acme AI in talks to raise $1.5B",
    "Modal Labs closing in on $750M round at $15.75B valuation",
    "Modal Labs is nearing a $750 million funding round",
    "推理提供商 Modal Labs 即将完成 7.5 亿美元融资，估值达 157.5 亿美元",
  ]) {
    const event = { ...base, display_title_zh: title };
    assert.equal(isEligibleFundingInsightEvent(event), false, title);
    assert.ok(fundingEventCardConsistencyProblems(card, event).includes("funding_event_not_completed"), title);
    assert.deepEqual(verifiedFundingEventCardCoverageProblems([event], [], [], []), []);
  }
  for (const event_status of ["withdrawn", "planned", "in_progress", "rumored", "disputed"]) {
    const event = { ...base, event_status, display_title_zh: "Listen Labs raises $1.5B" };
    assert.ok(fundingEventCardConsistencyProblems(card, event).includes("funding_event_not_completed"));
  }
  const valid = { ...base, event_status: "completed", display_title_zh: "Acme AI raises $1.5B for data scrubbing" };
  assert.equal(isEligibleFundingInsightEvent(valid), true);
  assert.deepEqual(fundingEventCardConsistencyProblems(card, valid), []);
});

test("valuation-only fundraising talks cannot become a financing amount", () => {
  const event = {
    event_type: "funding",
    event_status: "announced",
    publication_status: "verified",
    display_title_zh: "Valor、Point72投资General Intuition，估值达60亿美元",
    object: "$6 billion pre-money valuation",
    metrics: ["$6 billion", "$320 million", "$2.3 billion"],
  };

  const claims = [{
    claim_id: "CL-GENERAL-INTUITION",
    claim_type: "funding",
    verification_status: "accepted",
    object: "$6 billion pre-money valuation",
    source_quote: "is in talks to raise funding at a $6 billion pre-money valuation",
  }];
  event.claim_refs = [claims[0].claim_id];

  assert.equal(canonicalFundingEventAmount(event, claims), "");
  assert.equal(isEligibleFundingInsightEvent(event, claims), false);
  assert.deepEqual(
    verifiedFundingEventCardCoverageProblems([event], [], [], claims),
    [],
    "a valuation-only event must not create a missing-card alert",
  );
});

test("a financing verb cannot turn its valuation into round proceeds", () => {
  const event = {
    event_type: "funding",
    event_status: "announced",
    publication_status: "verified",
    display_title_zh: "Acme 融资估值达60亿美元",
    object: "$6 billion pre-money valuation",
    metrics: ["$6 billion"],
  };

  assert.equal(canonicalFundingEventAmount(event), "");
  assert.equal(isEligibleFundingInsightEvent(event), false);
});

test("valuation-of and valued-at wording cannot become round proceeds", () => {
  for (const object of ["valuation of $6 billion", "valued at $6 billion"]) {
    const event = {
      event_type: "funding",
      event_status: "announced",
      publication_status: "verified",
      display_title_zh: `Acme funding ${object}`,
      object,
      metrics: ["$6 billion"],
    };
    assert.equal(canonicalFundingEventAmount(event), "");
    assert.equal(isEligibleFundingInsightEvent(event), false);
  }
});

test("a historical valuation before current proceeds does not become the new round amount", () => {
  const event = { object:'$1B Series C at a $10B valuation', metrics:['$2.5 billion','$1 billion','$10 billion'], claim_refs:['CL-CURRENT'] };
  const claims = [{ claim_id:'CL-CURRENT', claim_type:'funding', verification_status:'accepted', source_quote:'Instinct announced a fundraise that valued it at $2.5 billion, and now the company has already raised another $1 billion from investors, valuing the company at $10 billion.' }];
  assert.equal(canonicalFundingEventAmount(event, claims), '$1 billion');
  assert.equal(canonicalFundingEventAmount({object:'fundraise valuing the startup at $10 billion',metrics:['$10 billion']}), '');
});

test("fundraising talks remain ineligible even when described as a funding round", () => {
  const event = {
    event_type: "funding",
    event_status: "announced",
    publication_status: "verified",
    display_title_zh: "Acme is in talks for a $6 billion funding round",
    object: "$6 billion funding round",
    metrics: ["$6 billion"],
  };

  assert.equal(canonicalFundingEventAmount(event), "");
  assert.equal(isEligibleFundingInsightEvent(event), false);
});

test("a round that is close to raising remains outside completed-financing cards", () => {
  const event = {
    event_id: "EV-DEEPSEEK-TALKS",
    event_type: "funding",
    event_status: "announced",
    publication_status: "verified",
    display_title_zh: "宁德时代和腾讯支持Deepseek不断扩大的融资轮，该AI初创公司瞄准2027年IPO",
    object: "as the AI startup eyes a 2027 IPO",
    metrics: ["$12 billion", "$7.5 billion", "$75 billion"],
    claim_refs: ["CL-DEEPSEEK-TALKS"],
  };
  const claims = [{
    claim_id: "CL-DEEPSEEK-TALKS",
    claim_type: "funding",
    verification_status: "accepted",
    source_quote: "Deepseek is close to raising at least $12 billion in a new funding round, Bloomberg reports.",
  }];

  assert.equal(canonicalFundingEventAmount(event, claims), "");
  assert.equal(isEligibleFundingInsightEvent(event, claims), false);
  assert.ok(fundingEventCardConsistencyProblems({ company: { entity_id: "EN-DEEPSEEK" } }, event, claims)
    .includes("funding_event_not_completed"));
});

test("current-round object wins over an article summary that names prior and current rounds", () => {
  const event = {
    event_type: "funding",
    event_status: "announced",
    publication_status: "verified",
    display_title_zh: "Melius完成2000万美元A轮融资",
    object: "$20 million Series A",
    metrics: ["$25 million", "$20 million", "$5 million"],
    claim_refs: ["CL-MELIUS-CURRENT-ROUND"],
  };
  const claims = [{
    claim_id: "CL-MELIUS-CURRENT-ROUND",
    claim_type: "funding",
    verification_status: "accepted",
    source_quote: "Melius raised a total of $25 million in funding, including a $20 million Series A led by CRV and a $5 million seed round led by General Catalyst.",
  }];

  assert.equal(canonicalFundingEventAmount(event, claims), "$20 million");
  assert.equal(canonicalFundingEventRound(event, claims).code, "series_a");
});

test("common Chinese valuation continuations cannot become round proceeds", () => {
  for (const phrase of ["估值达到60亿美元", "估值超过60亿美元", "估值高达60亿美元"]) {
    const event = {
      event_type: "funding",
      event_status: "announced",
      publication_status: "verified",
      display_title_zh: `Acme 融资谈判${phrase}`,
      object: phrase,
      metrics: ["60亿美元"],
    };
    assert.equal(canonicalFundingEventAmount(event), "");
    assert.equal(isEligibleFundingInsightEvent(event), false);
  }
});

test("a disclosed financing amount remains eligible when valuation is also reported", () => {
  const event = {
    event_type: "funding",
    event_status: "announced",
    publication_status: "verified",
    display_title_zh: "Higgsfield 融资 4 亿美元，估值达 54 亿美元",
    object: "4 亿美元，估值达 54 亿美元",
    metrics: ["4 亿美元", "54 亿美元"],
  };

  assert.equal(canonicalFundingEventAmount(event), "4 亿美元");
  assert.equal(isEligibleFundingInsightEvent(event), true);
});

test("round amount selection does not depend on metric order", () => {
  const event = {
    event_type: "funding",
    event_status: "completed",
    publication_status: "verified",
    display_title_zh: "Acme raised $100M at a $1B valuation",
    object: "$100M at a $1B valuation",
    metrics: ["$1B", "$100M"],
  };

  assert.equal(canonicalFundingEventAmount(event), "$100M");
  assert.equal(isEligibleFundingInsightEvent(event), true);
});

test("Chinese post-amount financing wording identifies proceeds without a Latin word boundary", () => {
  for (const phrase of ["获得1.5亿美元融资", "获得1.5亿美元的Pre-B轮融资"]) {
    assert.equal(canonicalFundingEventAmount({ display_title_zh: phrase }), "1.5亿美元");
  }
});

test("financing that pushes valuation higher does not disclose round proceeds", () => {
  const event = {
    event_type: "funding", event_status: "completed", publication_status: "verified",
    display_title_zh: "这笔融资将公司估值推高至10亿美元。", metrics: ["10亿美元"],
    claim_refs: ["CL-VALUATION"],
  };
  const claims = [{ claim_id: "CL-VALUATION", claim_type: "funding", verification_status: "accepted",
    source_quote: event.display_title_zh }];
  assert.equal(canonicalFundingEventAmount(event, claims), "");
  assert.equal(isEligibleFundingInsightEvent(event, claims), false);
  const payload = ensureCanonicalFundingEvidence({ financing: { amount: "未披露" } }, { claims }, event);
  assert.equal(payload.financing.amount, "未披露");
});

test("spaced Chinese round labels and valuation clauses keep proceeds distinct", () => {
  const quotes = [
    "Mistral AI 完成 30 亿欧元 D 轮融资：投后估值超 210 亿欧元，三星电子领投",
    "宣布完成 D 轮融资，以超 210 亿欧元 （现汇率约合 1,640.75 亿元人民币） 的投后估值筹集了 30 亿欧元。",
  ];
  const claims = quotes.map((source_quote, index) => ({ claim_id: `CL-SPACED-${index}`,
    claim_type: "funding", verification_status: "accepted", source_quote }));
  const event = { event_id: "EV-SPACED", display_title_zh: quotes[0],
    metrics: ["30 亿", "210 亿"], claim_refs: claims.map((claim) => claim.claim_id) };
  assert.equal(canonicalFundingEventAmount(event, claims), "30 亿欧元");
  assert.equal(canonicalFundingEventAmount({ display_title_zh: quotes[1] }), "30 亿欧元");
  const card = { company: { entity_id: "EN-MISTRAL" },
    financing: { amount: "210 亿欧元", evidence_refs: quotes.map((quote) => ({ quote })) } };
  assert.ok(fundingEventCardConsistencyProblems(card, event, claims).includes("funding_amount_is_valuation"));
  assert.ok(fundingEvidenceProofProblems(card).includes("funding_amount_is_valuation"));
  assert.equal(ensureCanonicalFundingEvidence(card, { claims }, event).financing.amount, "30 亿欧元");
  for (const round of ["D 轮", "Pre-B 轮", "A+ 轮"]) {
    assert.equal(canonicalFundingEventAmount({ display_title_zh: `完成 30 亿欧元 ${round}融资，估值达 210 亿欧元` }), "30 亿欧元");
  }
});

test("qualified English post-money valuations cannot become proceeds", () => {
  for (const qualifier of ["above", "over", "of more than", "at least", "approximately", "about"]) {
    const quote = `its June 2026 funding round set a post-money valuation ${qualifier} $52 billion`;
    const event = { event_type: "funding", event_status: "announced", publication_status: "verified",
      display_title_zh: quote, metrics: ["$52 billion"] };
    assert.equal(canonicalFundingEventAmount(event), "");
    assert.equal(isEligibleFundingInsightEvent(event), false);
    assert.ok(fundingEvidenceProofProblems({ financing: { amount: "$52 billion", evidence_refs: [{ quote }] } })
      .includes("funding_amount_is_valuation"));
  }
});

test("funding history excludes investor mentions, valuation-only and planned rounds", () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "funding-history-"));
  try {
    const daily = path.join(fixture, "01-SiteV2/content/11-databases/data-center-v4/2026-09-09");
    fs.mkdirSync(daily, { recursive: true });
    const entities = ["Acme", "Other"].map((name) => ({ entity_id: `EN-${name}`,
      canonical_name: name, entity_type: "organization_candidate" }));
    const quotes = ["Acme raised $30 million", "Other raised $5 million with Acme participating",
      "Acme plans to raise $10 million", "Acme funding round set a valuation above $52 billion",
      "Backed by Acme founders, NewCo secures $6M pre-seed"];
    const claims = quotes.map((source_quote, index) => ({ claim_id: `CL-${index}`, subject: index === 1 ? "Other" : "Acme",
      source_quote, claim_type: "funding", verification_status: "accepted" }));
    claims[4].subject = "Backed by Acme founders, NewCo";
    const events = quotes.map((display_title_zh, index) => ({ event_id: `EV-${index}`, event_type: "funding",
      event_status: "completed", publication_status: "verified", display_title_zh,
      event_time: "2026-09-09", entities: entities.map((entity) => entity.entity_id), claim_refs: [`CL-${index}`] }));
    for (const [name, value] of Object.entries({ "canonical-events": events, claims, entities })) {
      fs.writeFileSync(path.join(daily, `${name}.json`), JSON.stringify(value));
    }
    const previous = path.join(path.dirname(daily), "2026-09-08");
    fs.mkdirSync(previous);
    for (const [name, value] of Object.entries({ "canonical-events": [{ ...events[0], display_title_zh: "Acme raised $1 million" }],
      claims: [{ ...claims[0], source_quote: "Acme raised $1 million" }], entities })) {
      fs.writeFileSync(path.join(previous, `${name}.json`), JSON.stringify(value));
    }
    assert.deepEqual(fundingHistory("EN-Acme", fixture).map(({ event_id, amount }) => ({ event_id, amount })),
      [{ event_id: "EV-0", amount: "$30 million" }]);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test("Even Realities accepted evidence cannot overwrite proceeds with its unicorn valuation", () => {
  const claims = [
    "前苹果工程师的AI眼镜获得1.5亿美元融资",
    "Even Realities获得1.5亿美元融资，估值达10亿美元，用于AI扩张。",
    "Even Realities Technology，在获得包括美团和腾讯在内的投资者1.5亿美元的Pre-B轮融资后，正式成为独角兽企业。",
    "据 CNBC 报道，这笔融资将公司估值推高至10亿美元。",
  ].map((source_quote, index) => ({ claim_id: `CL-EVEN-${index}`, claim_type: "funding",
    verification_status: "accepted", subject: "Even Realities Technology", source_quote }));
  const event = { event_id: "EV-EVEN", display_title_zh: claims[0].source_quote,
    object: "- IDN Financials", metrics: ["1.5亿", "10亿"],
    claim_refs: claims.map((claim) => claim.claim_id) };
  assert.equal(canonicalFundingEventAmount(event, claims), "1.5亿美元");
  const payload = ensureCanonicalFundingEvidence({ financing: { amount: "1.5亿美元" } }, { claims }, event);
  assert.equal(payload.financing.amount, "1.5亿美元");
  for (const entities of [["EN-EVEN"], ["EN-EVEN", "EN-TENCENT"]]) {
    const card = { company: { entity_id: "EN-EVEN", name: "Even Realities Technology" },
      financing: { amount: "10亿美元" } };
    assert.ok(fundingEventCardConsistencyProblems(card, { ...event, entities }, claims)
      .includes("funding_amount_is_valuation"));
    card.financing.amount = "1.5亿美元";
    assert.deepEqual(fundingEventCardConsistencyProblems(card, { ...event, entities }, claims), []);
  }
  const evidenceCard = { financing: { amount: "10亿美元", evidence_refs: claims.map((claim) => ({ quote: claim.source_quote })) } };
  assert.ok(fundingEvidenceProofProblems(evidenceCard).includes("funding_amount_is_valuation"));
  evidenceCard.financing.amount = "1.5亿美元";
  assert.deepEqual(fundingEvidenceProofProblems(evidenceCard), []);
});

test("accepted Chinese proceeds quote supplies an English company name instead of a headline fragment", () => {
  const fragment = "前苹果工程师的AI眼镜获得1.5亿美元";
  const entity = { entity_id: "EN-EVEN", entity_type: "organization_candidate", canonical_name: fragment };
  const event = { event_id: "EV-EVEN", entities: [entity.entity_id], claim_refs: ["CL-EVEN"],
    display_title_zh: `${fragment}融资 - IDN Financials` };
  const claim = { claim_id: "CL-EVEN", subject: fragment, claim_type: "funding", verification_status: "accepted",
    source_quote: "Even Realities获得1.5亿美元融资，估值达10亿美元，用于AI扩张。" };
  assert.equal(subjectCompanyForEvent(event, [entity], {}, [claim]).canonical_name, "Even Realities");
  assert.equal(subjectCompanyForEvent(event, [entity], {}, [{ ...claim, verification_status: "pending" }])?.canonical_name === "Even Realities", false);
  for (const quote of ["Meituan完成对Even Realities的1.5亿美元融资领投。", "Tencent宣布完成对Even Realities的1.5亿美元融资。"] ) {
    const namedEntity = { ...entity, canonical_name: "Even Realities" };
    assert.equal(subjectCompanyForEvent(event, [namedEntity], {}, [{ ...claim,
      subject: namedEntity.canonical_name, source_quote: quote }]).canonical_name, "Even Realities");
    assert.equal(subjectCompanyForEvent(event, [entity], {}, [{ ...claim, source_quote: quote }]).canonical_name, fragment);
  }
});

test("funding research prompt enumerates every governed taxonomy list ID", () => {
  const prompt = promptFor(
    { event_id: "EV-1", display_title_zh: "示例融资", event_time: "2026-08-01", action: "融资", object: "A 轮", metrics: ["$10M"] },
    { entity_id: "EN-1", canonical_name: "Acme" },
    [{ source_id: "SRC-1", source_url: "https://example.test", source_class: "canonical_event_source", title: "Acme funding", body_clean: "Acme raised $10 million." }],
    [],
  );
  for (const id of [...FUNDING_USE_CASE_IDS, ...FUNDING_INDUSTRY_IDS, ...FUNDING_TARGET_USER_IDS]) {
    assert.match(prompt, new RegExp(`\\b${id}\\b`, "u"));
  }
  assert.match(prompt, /采购预算或建设投入，不得改写为被提及供应商的合同金额、收入、订单或保底现金流/u);
  assert.match(prompt, /媒体推断必须标成媒体分析/u);
});

test("Articul8 valuation-only disclosure is withdrawn from funding, not from canonical evidence", () => {
  const bundle = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/12-applications/funding-insights/2026-08-20.json"), "utf8"));
  assert.ok(!bundle.cards.some((item) => item.funding_insight_id === "FI-168dcf41bf120176"));
  const queue = bundle.queue.find((item) => item.event_id === "EV-a81c5dc2e9abff3a");
  assert.equal(queue.status, "blocked");
  assert.ok(queue.problems.some((item) => item.startsWith("valuation_is_not_round_proceeds")));
  const events = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/11-databases/data-center-v4/2026-08-20/canonical-events.json"), "utf8"));
  assert.ok(events.some((item) => item.event_id === "EV-a81c5dc2e9abff3a"));
});

test("funding generation skips event IDs already published in another date bundle", () => {
  const selection = selectFundingEventsForGeneration([
    { event_id: "EV-NEW" },
    { event_id: "EV-CURRENT" },
    { event_id: "EV-HISTORICAL-DUPLICATE" },
    { event_id: "EV-COMPANY-ROUND-DUPLICATE", aggregation_key: "EN-HARK|series_a" },
  ], {
    currentCards: [{ triggered_by_event_id: "EV-CURRENT" }],
    publishedCards: [
      { triggered_by_event_id: "EV-CURRENT" },
      { triggered_by_event_id: "EV-HISTORICAL-DUPLICATE" },
      { triggered_by_event_id: "EV-HARK-ORIGINAL", aggregation: { key: "EN-HARK|series_a" } },
    ],
    eventAggregationKey: (event) => event.aggregation_key || "",
  });

  assert.deepEqual(selection.pending.map((event) => event.event_id), ["EV-NEW"]);
  assert.deepEqual(selection.reused.map((event) => event.event_id), ["EV-CURRENT"]);
  assert.deepEqual(selection.deduplicated.map((event) => event.event_id), [
    "EV-HISTORICAL-DUPLICATE",
    "EV-COMPANY-ROUND-DUPLICATE",
  ]);
});

test("write-mode taxonomy maintenance removes decisions for withdrawn cards", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "funding-taxonomy-prune-"));
  const fundingRoot = path.join(tempRoot, "01-SiteV2/content/12-applications/funding-insights");
  const productRoot = path.join(tempRoot, "agent-workflow/product");
  fs.mkdirSync(fundingRoot, { recursive: true });
  fs.mkdirSync(productRoot, { recursive: true });
  fs.copyFileSync(
    path.join(root, "agent-workflow/product/tag-taxonomy-v4.json"),
    path.join(productRoot, "tag-taxonomy-v4.json"),
  );
  fs.writeFileSync(
    path.join(fundingRoot, "2026-08-25.json"),
    `${JSON.stringify({ cards: [] }, null, 2)}\n`,
  );
  fs.writeFileSync(
    path.join(fundingRoot, "taxonomy-decisions-v4-1.json"),
    `${JSON.stringify({
      meta: { schema_version: "FUNDING-TAXONOMY-DECISION-V1.0" },
      decisions: [{ event_id: "EV-WITHDRAWN" }],
    }, null, 2)}\n`,
  );

  childProcess.execFileSync(process.execPath, [
    path.join(root, "agent-workflow/tools/classify-funding-taxonomy-v4-1.mjs"),
    "--write=true",
  ], { cwd: tempRoot, stdio: "pipe" });

  const ledger = JSON.parse(fs.readFileSync(
    path.join(fundingRoot, "taxonomy-decisions-v4-1.json"),
    "utf8",
  ));
  assert.deepEqual(ledger.decisions, []);
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test("the withdrawn valuation-only card is absent from every funding projection", () => {
  for (const relativePath of [
    "01-SiteV2/content/12-applications/funding-insights/taxonomy-decisions-v4-1.json",
    "01-SiteV2/site/data/funding-insights-v1.json",
    "01-SiteV2/content/11-databases/investment-institutions-v1.json",
  ]) {
    assert.doesNotMatch(
      fs.readFileSync(path.join(root, relativePath), "utf8"),
      /EV-4a3fa2b57b7ce64a|EV-a81c5dc2e9abff3a/u,
      `${relativePath} must not retain the withdrawn valuation-only funding card`,
    );
  }
});

test("announced verified funding events remain eligible for card generation", () => {
  assert.equal(isEligibleFundingInsightEvent({
    event_type: "funding",
    event_status: "announced",
    publication_status: "verified",
    display_title_zh: "Acme 宣布完成 B 轮融资",
    object: "$10 million",
    metrics: ["$10 million"],
  }), true);
  assert.equal(isEligibleFundingInsightEvent({
    event_type: "funding",
    event_status: "planned",
    publication_status: "verified",
    display_title_zh: "Acme 计划融资",
  }), false);
});

test("subject company matching does not treat an organization prefix as an exact name", () => {
  const event = {
    event_id: "EV-INTELLIGENCE",
    display_title_zh: "Intelligence raises $7.9 million for DesignArena",
    action: "raises",
    object: "$7.9 million",
    metrics: ["$7.9 million"],
    entities: [],
    claim_refs: [],
  };
  const entityIndex = {
    companies: [{ id: "EN-INTEL", name: "Intel", aliases: [] }],
  };

  assert.equal(subjectCompanyForEvent(event, [], entityIndex), null);
});

test("canonical funding facts override same-name secondary research drift", () => {
  const payload = {
    company: { full_name: "June Health" },
    financing: {
      amount: "$2.4 million",
      round: "Seed",
      announced_at: "2026-06-20",
      evidence_refs: [{ source_id: "SRC-WRONG", quote: "June Health raised $2.4 million." }],
    },
  };
  const event = {
    event_id: "EV-JUNE",
    event_time: "2026-08-03T00:00:00.000Z",
    display_title_zh: "June 获得 2000 万美元 pre-seed 融资",
    object: "$20 million pre-seed funding",
    metrics: ["$20 million"],
    claim_refs: ["CL-JUNE"],
  };
  const bundle = {
    claims: [{
      claim_id: "CL-JUNE",
      raw_id: "RAW-JUNE",
      claim_type: "funding",
      verification_status: "accepted",
      source_quote: "the company raised $20 million in pre-seed funding",
    }],
  };
  const sources = [{
    source_id: "SRC-CANONICAL",
    raw_id: "RAW-JUNE",
    body_clean: "June emerged from stealth and the company raised $20 million in pre-seed funding.",
  }];

  ensureCanonicalFundingEvidence(payload, bundle, event, sources);
  assert.equal(payload.financing.amount, "$20 million");
  assert.equal(payload.financing.announced_at, "2026-08-03");
  assert.equal(normalizeFundingRound(payload.financing.round).code, "pre_seed");
  assert.equal(payload.financing.evidence_refs[0].source_id, "SRC-CANONICAL");
});

test("canonical funding evidence tolerates deterministic source whitespace normalization", () => {
  const payload = { financing: { evidence_refs: [] } };
  ensureCanonicalFundingEvidence(payload, {
    claims: [{
      claim_id: "CL-WHITESPACE",
      raw_id: "RAW-WHITESPACE",
      claim_type: "funding",
      source_quote: "Acme raised $20 million in Series A funding.",
      verification_status: "accepted",
    }],
  }, { claim_refs: ["CL-WHITESPACE"] }, [{
    source_id: "FISRC-WHITESPACE",
    raw_id: "RAW-WHITESPACE",
    body_clean: "Acme raised $20 million\n in Series A funding.",
  }]);
  assert.deepEqual(payload.financing.evidence_refs, [{
    source_id: "FISRC-WHITESPACE",
    quote: "Acme raised $20 million in Series A funding.",
  }]);
});

test("a current seed round stays separate from a previously undisclosed pre-seed", () => {
  const quote = "The company said it has closed a $15 million seed round led by Acme Ventures, along with a previously undisclosed $2.5 million pre-seed.";
  const claims = [{ claim_id: "CL-ROUNDS", raw_id: "RAW-ROUNDS", claim_type: "funding",
    subject: "Acme", object: "$17.5 million", verification_status: "accepted", source_quote: quote }];
  const event = { event_id: "EV-ROUNDS", display_title_zh: "Acme 融资1750万美元",
    metrics: ["$17.5 million", "$15 million", "$2.5 million"], claim_refs: ["CL-ROUNDS"], entities: ["EN-ACME", "EN-VC"] };
  assert.equal(canonicalFundingEventAmount(event, claims), "$15 million");
  const payload = { company: { entity_id: "EN-ACME", name: "Acme" }, financing: {
    amount: "$17.5 million", total_raised: "$17.5 million", round: "预种子轮",
  } };
  assert.ok(fundingEventCardConsistencyProblems(payload, event, claims)
    .includes("funding_current_round_amount_mismatch"));
  ensureCanonicalFundingEvidence(payload, { claims }, event, [{ source_id: "SRC-ROUNDS", raw_id: "RAW-ROUNDS" }]);
  assert.equal(payload.financing.amount, "$15 million");
  assert.equal(payload.financing.total_raised, "$17.5 million");
  assert.equal(payload.financing.round, "种子轮");
  assert.deepEqual(fundingEventCardConsistencyProblems(payload, event, claims), []);
  payload.financing.round = "预种子轮";
  assert.ok(fundingEventCardConsistencyProblems(payload, event, claims)
    .includes("funding_current_round_label_mismatch"));
  assert.equal(canonicalFundingEventAmount(event, [{ ...claims[0], verification_status: "disputed" }]), "$17.5 million");
  assert.equal(canonicalFundingEventAmount(event, [{ ...claims[0], source_quote: quote.replace("The company said it has", "Competitor Beta has") }]), "$17.5 million");
  assert.equal(normalizeFundingRound("seed and pre-seed").code, "multi_round");
  assert.equal(normalizeFundingRound("预种子轮").code, "pre_seed");
});

test("an announced Series A amount outranks the previous seed and total funding", () => {
  const claims = [
    { claim_id: "CL-A", claim_type: "funding", verification_status: "accepted", object: "$40 million Series A", source_quote: "On Tuesday, AIUC announced a $40 million Series A led by Ribbit Capital." },
    { claim_id: "CL-SEED", claim_type: "funding", verification_status: "accepted", source_quote: "It previously closed a $15 million seed round, bringing its total funding to $55 million." },
  ];
  const event = { object: "$40 million Series A", metrics: ["$40 million", "$15 million", "$55 million"], claim_refs: ["CL-A", "CL-SEED"] };
  assert.equal(canonicalFundingEventAmount(event, claims), "$40 million");
});

test("canonical source remains citable when private evidence body is unavailable", () => {
  const sources = canonicalSources({
    sourceArtifacts: [{
      source_artifact_id: "SA-BLACKSMITH",
      source_url: "https://techcrunch.com/blacksmith",
      publisher: "TechCrunch",
      captured_at: "2026-08-13T00:00:00.000Z",
      content_hash: "hash",
    }],
    rawDocuments: [{
      source_artifact_id: "SA-BLACKSMITH",
      raw_id: "RAW-BLACKSMITH",
      title_original: "Blacksmith raises $45 million",
    }],
    claims: [{
      claim_id: "CL-BLACKSMITH",
      raw_id: "RAW-BLACKSMITH",
      claim_type: "funding",
      verification_status: "accepted",
      source_quote: "Blacksmith has raised a new $45 million round.",
    }],
  }, {
    source_refs: ["SA-BLACKSMITH"],
    claim_refs: ["CL-BLACKSMITH"],
  });
  assert.equal(sources.length, 1);
  assert.equal(sources[0].source_class, "canonical_event_source");
  assert.match(sources[0].body_clean, /Blacksmith has raised a new \$45 million round/u);
});

function evidence(sourceId = "SRC-1", quote = "Acme raised $20 million led by Northstar Ventures.") {
  return [{ source_id: sourceId, quote }];
}

test("founder profile candidates require explicit founder evidence, company support, and complete source locators", () => {
  const candidates = collectFundingFounderCandidates([{
    funding_insight_id: "FI-FOUNDER",
    triggered_by_event_id: "EV-FOUNDER",
    as_of_date: "2026-07-30",
    company: {
      entity_id: "EN-COMPANY",
      name: "Acme",
      founders: [
        { name: "Ada Founder", role: "Co-founder and CEO", evidence_refs: [{ source_id: "SRC-FOUNDER", quote: "Ada Founder, co-founder and CEO of Acme.", source_content_hash: "source-hash", quote_hash: "quote-hash" }] },
        { name: "Team Member", role: "Chief Scientist", evidence_refs: [{ source_id: "SRC-MEMBER", quote: "Team Member is Chief Scientist.", source_content_hash: "member-source", quote_hash: "member-quote" }] }
      ]
    },
    research_sources: [
      { source_id: "SRC-FOUNDER", source_url: "https://example.com/founder" },
      { source_id: "SRC-MEMBER", source_url: "https://example.com/member" }
    ]
  }, {
    funding_insight_id: "FI-MISLINKED",
    triggered_by_event_id: "EV-MISLINKED",
    as_of_date: "2026-07-30",
    company: {
      entity_id: "EN-AMD",
      name: "AMD",
      full_name: "Featherless.ai",
      founders: [{
        name: "Mislinked Founder",
        role: "Co-founder",
        evidence_refs: [{ source_id: "SRC-MISLINKED", quote: "Mislinked Founder, co-founder of Featherless.ai.", source_content_hash: "mislinked-source", quote_hash: "mislinked-quote" }]
      }]
    },
    research_sources: [{ source_id: "SRC-MISLINKED", source_url: "https://example.com/mislinked" }]
  }]);

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].name, "Ada Founder");
  assert.equal(candidates[0].profiles[0].evidence_refs[0].source_url, "https://example.com/founder");
});

test("stored founder review cannot replace an approved name while preserving the accepted count", () => {
  const review = JSON.parse(fs.readFileSync(
    path.join(root, "01-SiteV2/content/11-databases/entity-history-v1/funding-founder-review-decisions.json"),
    "utf8"
  ));
  const tampered = structuredClone(review);
  tampered.decisions[0].canonical.name = "Unreviewed Founder";
  const mislinked = structuredClone(review);
  mislinked.decisions[0].canonical.funding_profiles[0].company_name = "Unrelated Company";

  assert.ok(assertFundingFounderReview(tampered).includes("reviewed_name_allowlist_mismatch"));
  assert.ok(assertFundingFounderReview(mislinked).some((problem) => problem.endsWith(":profile_company_evidence_mismatch")));
});

function validCard() {
  return normalizeFundingInsightCard({
    schema_version: FUNDING_INSIGHT_VERSION,
    funding_insight_id: "FI-1",
    triggered_by_event_id: "EV-1",
    as_of_date: "2026-07-26",
    company: {
      entity_id: "EN-1",
      name: "Acme",
      full_name: "Acme, Inc.",
      website: "https://acme.example",
      summary: "企业智能代理平台",
      headquarters: "旧金山",
      founders: [],
      team_size: {},
      evidence_refs: evidence(),
    },
    financing: {
      round: "A 轮",
      amount: "$20M",
      total_raised: "$25M",
      announced_at: "2026-07-26",
      investors: [{ name: "Northstar Ventures", role: "本轮领投", entity_id: null, evidence_refs: evidence() }],
      evidence_refs: evidence(),
    },
    products: [{ name: "Acme Agent", description: "企业智能代理", evidence_refs: evidence("SRC-2", "Acme Agent automates enterprise workflows.") }],
    customers: [],
    comparisons: [],
    metrics: [],
    quotes: [],
    analysis: {
      taxonomy_version: "TAG-V4.1",
      sector: "企业 AI",
      product_form_id: "enterprise_software_platform",
      market_category_id: "enterprise_applications",
      market_subcategory_id: "productivity_enterprise_workflows",
      market_application_id: "",
      use_case_ids: ["productivity_enterprise_workflows"],
      industry_ids: [],
      target_user_ids: ["business_user"],
      investment_rationale: [],
      capital_judgment: "资本押注的是可重复交付，而不是通用聊天入口。",
      validated_signals: ["已经形成企业工作流产品"],
      risks: ["客户部署周期仍然较长"],
      related_direction_id: "DIR-1",
    },
    entity_links: [],
    funding_history: [],
    research_sources: [
      { source_id: "SRC-1", title: "Funding", publisher: "Example", source_url: "https://example.com/funding", source_class: "canonical_event_source", content_hash: "source-one-hash" },
      { source_id: "SRC-2", title: "Product", publisher: "Acme", source_url: "https://acme.example/product", source_class: "official_candidate", content_hash: "source-two-hash" },
    ],
    model_provenance: {},
    auto_publish_gate: { passed: true, problems: [], gate_version: "FUNDING-INSIGHT-AUTO-PUBLISH-GATE-V1.1" },
    publication_status: "auto_published",
    published_at: "2026-07-26T08:00:00.000Z",
  });
}

function writeDailyFundingFixture(projectRoot, events) {
  const dir = path.join(projectRoot, "01-SiteV2/content/11-databases/data-center-v4/2026-07-26");
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, value] of [
    ["canonical-events.json", events],
    ["claims.json", []],
    ["entities.json", []],
    ["raw-documents.json", []],
    ["source-artifacts.json", []],
  ]) {
    fs.writeFileSync(path.join(dir, file), `${JSON.stringify(value)}\n`, "utf8");
  }
}

test("自动发布门禁要求明确投资方及产品证据", () => {
  const card = validCard();
  assert.deepEqual(fundingInsightProblems(card), []);
  card.analysis.related_direction_id = "";
  assert.deepEqual(fundingInsightProblems(card), [], "a funding event may publish without a matching Direction Card");
  card.financing.investors = [];
  assert.ok(fundingInsightProblems(card).includes("investors_missing"));
});

test("已确认融资但具体投资方未披露时保留风险标记并允许发布", () => {
  const card = validCard();
  card.financing.investors = [];
  card.financing.investor_disclosure_status = "not_disclosed";
  const normalized = normalizeFundingInsightCard(card);
  assert.equal(normalized.financing.investor_disclosure_status, "not_disclosed");
  assert.ok(normalized.financing.risk_markers.includes("investors_missing"));
  assert.ok(normalized.analysis.risks.some((risk) => risk.includes("具体投资方未披露")));
  assert.deepEqual(fundingInsightProblems(normalized), []);
});

test("融资轮次统一为稳定代码和中文展示名，同时保留原始写法", () => {
  assert.deepEqual(normalizeFundingRound("Series A"), {
    code: "series_a",
    label: "A轮",
    original: "Series A",
  });
  assert.deepEqual(normalizeFundingRound("A 轮"), {
    code: "series_a",
    label: "A轮",
    original: "A 轮",
  });
  assert.deepEqual(normalizeFundingRound("pre-seed"), {
    code: "pre_seed",
    label: "预种子轮",
    original: "pre-seed",
  });
  assert.deepEqual(normalizeFundingRound("Series B extension"), {
    code: "series_b_extension",
    label: "B轮扩展",
    original: "Series B extension",
  });
  assert.deepEqual(normalizeFundingRound("Seed and Series A"), {
    code: "multi_round",
    label: "多轮融资",
    original: "Seed and Series A",
  });
});

test("a duration after a Series letter is not a numbered financing round", () => {
  for (const duration of ["7 months", "12 months", "2 weeks", "3 days", "1 year"]) {
    assert.equal(normalizeFundingRound(`Profound raises $180M Series D ${duration} after last round`).code, "series_d");
  }
  for (const round of ["Series C-1", "Series C1", "Series C 1", "C1轮"]) {
    assert.equal(normalizeFundingRound(round).code, "series_c1");
  }
  assert.equal(normalizeFundingRound("Series D+" ).code, "series_d_plus");
  const event = { event_id: "EV-D", claim_refs: ["CL-D"] };
  const claims = [{ claim_id: "CL-D", claim_type: "funding", verification_status: "accepted", source_quote: "Profound raises $180M Series D 7 months after last round" }];
  assert.deepEqual(fundingEventCardConsistencyProblems({ company: { entity_id: "EN-D" }, financing: { round: "D7轮" } }, event, claims), ["funding_current_round_label_mismatch"]);
});

test("capped multi-tranche announcements stay review-only without changing factual events", () => {
  const event = { event_id: "EV-T", event_type: "funding", publication_status: "verified", event_status: "completed", display_title_zh: "Acme 融资 8.75 亿美元", metrics: ["$875 million"], claim_refs: ["CL-T"] };
  const claims = [{ claim_id: "CL-T", claim_type: "funding", verification_status: "accepted", source_quote: "The financing was raised in two tranches. The Series C, $375 million, was co-led by A. The Series C-1, up to $500 million, was led by B." }];
  const original = structuredClone(event);
  assert.equal(isEligibleFundingInsightEvent(event, claims), false);
  assert.deepEqual(fundingEventCardConsistencyProblems({ company: { entity_id: "EN-T" } }, event, claims), ["funding_capped_tranche_requires_review"]);
  assert.deepEqual(event, original);
  assert.equal(isEligibleFundingInsightEvent(event, [{ ...claims[0], verification_status: "rejected" }]), true);
  assert.equal(isEligibleFundingInsightEvent(event, [{ ...claims[0], source_quote: claims[0].source_quote.replace("up to ", "") }]), true);
});

test("combined angel rounds with cumulative amount remain review-only", () => {
  const event = { event_id: "EV-C", event_type: "funding", publication_status: "verified", event_status: "completed", display_title_zh: "公司融资近4亿元", metrics: ["近4亿元"], claim_refs: ["CL-C"] };
  const claims = [{ claim_id: "CL-C", claim_type: "funding", verification_status: "accepted", source_quote: "公司完成天使轮及天使+轮融资，累计融资金额近4亿人民币。" }];
  const original = structuredClone(event);
  assert.equal(isEligibleFundingInsightEvent(event, claims), false);
  assert.deepEqual(fundingEventCardConsistencyProblems({ company: { entity_id: "EN-C" } }, event, claims), ["funding_combined_rounds_requires_review"]);
  assert.deepEqual(event, original);
  assert.equal(isEligibleFundingInsightEvent(event, [{ ...claims[0], verification_status: "rejected" }]), true);
  assert.equal(isEligibleFundingInsightEvent(event, [{ ...claims[0], source_quote: "公司完成天使+轮融资近4亿元。" }]), true);
});

test("named English funding rounds with one aggregate remain review-only", () => {
  const event = { event_id: "EV-NAMED", event_type: "funding", publication_status: "verified", event_status: "announced", display_title_zh: "Acme融资7500万美元", object: "$75M", metrics: ["$75M"], claim_refs: ["CL-NAMED"] };
  const original = structuredClone(event);
  for (const join of ["across", "spanning"]) {
    const claim = { claim_id: "CL-NAMED", claim_type: "funding", verification_status: "accepted", object: "$75M", source_quote: `Acme raised $75M in funding ${join} a seed round led by First VC and a Series A led by Second VC.` };
    assert.equal(isEligibleFundingInsightEvent(event, [claim]), false);
    assert.deepEqual(fundingEventCardConsistencyProblems({ company: { entity_id: "EN-NAMED" } }, event, [claim]), ["funding_combined_rounds_requires_review"]);
    assert.equal(isEligibleFundingInsightEvent(event, [{ ...claim, qualifiers: { funding_amount_scope: "combined_rounds" } }]), false);
    assert.deepEqual(fundingEventCardConsistencyProblems({ company: { entity_id: "EN-NAMED" } }, event, [{ ...claim, qualifiers: { funding_amount_scope: "combined_rounds" } }]), ["funding_combined_rounds_requires_review"]);
    assert.equal(isEligibleFundingInsightEvent(event, [{ ...claim, claim_id: "UNRELATED" }]), true);
    assert.equal(isEligibleFundingInsightEvent(event, [{ ...claim, verification_status: "rejected" }]), true);
  }
  assert.deepEqual(event, original);
});

test("historical named-round summary does not override current proceeds", () => {
  const event = { event_id: "EV-CURRENT", event_type: "funding", publication_status: "verified", event_status: "completed", display_title_zh: "Acme完成2500万美元B轮融资", object: "$25 million Series B", metrics: ["$25 million"], claim_refs: ["CL-CURRENT"] };
  const claim = { claim_id: "CL-CURRENT", claim_type: "funding", verification_status: "accepted", object: "$25 million Series B", source_quote: "Acme raised $25 million in Series B funding. It previously secured $75M in funding across a seed round led by First VC and a Series A led by Second VC." };
  assert.equal(isEligibleFundingInsightEvent(event, [claim]), true);
  assert.equal(canonicalFundingEventAmount(event, [claim]), "$25 million");
});

test("创始人常见英文职位统一为中文公开展示", () => {
  assert.equal(normalizeFounderRole("Founder"), "创始人");
  assert.equal(normalizeFounderRole("Co-Founder"), "联合创始人");
  assert.equal(normalizeFounderRole("Co-Founder & CEO"), "联合创始人兼 CEO");
  assert.equal(normalizeFounderRole("董事长"), "董事长");
});

test("创始人中间名变体合并为证据更完整的公开身份", () => {
  const card = validCard();
  card.company.founders = [
    { name: "Siddharth Tripathi", role: "Co-founder", evidence_refs: evidence("SRC-SHORT", "co-founder Siddharth Tripathi") },
    { name: "Siddharth Shankar Tripathi", role: "Founder, CEO", evidence_refs: evidence("SRC-FULL", "Siddharth Shankar Tripathi Founder, CEO") },
  ];
  const normalized = normalizeFundingInsightCard(card);
  assert.equal(normalized.company.founders.length, 1);
  assert.equal(normalized.company.founders[0].name, "Siddharth Shankar Tripathi");
  assert.equal(normalized.company.founders[0].evidence_refs.length, 2);
});

test("融资金额同时保留原文并生成可计算的币种、基准值和中文标准展示", () => {
  assert.deepEqual(normalizeFundingAmount("$312 million"), {
    currency: "USD",
    value: 312000000,
    min_value: null,
    max_value: null,
    unit: "base",
    status: "exact",
    display_zh: "3.12 亿美元",
  });
  assert.deepEqual(normalizeFundingAmount("近5亿元"), {
    currency: "CNY",
    value: 500000000,
    min_value: null,
    max_value: null,
    unit: "base",
    status: "approximate",
    display_zh: "约 5 亿元",
  });
  const lowerBound = normalizeFundingAmount("超过 €70 million");
  assert.equal(lowerBound.currency, "EUR");
  assert.equal(lowerBound.value, 70000000);
  assert.equal(lowerBound.min_value, 70000000);
  assert.equal(lowerBound.status, "lower_bound");
});

test("融资金额量级表达标准化为有边界的人民币区间且公开文案只显示元", () => {
  assert.deepEqual(normalizeFundingAmount("数亿元"), {
    currency: "CNY",
    value: null,
    min_value: 200000000,
    max_value: 900000000,
    unit: "base",
    status: "range",
    display_zh: "2 亿元–9 亿元",
  });
  assert.equal(normalizeFundingAmount("千万级").min_value, 10000000);
  assert.equal(normalizeFundingAmount("千万级").max_value, 100000000);
});

test("融资卡补齐金额原文、标准金额与融资披露状态", () => {
  const card = validCard();
  assert.equal(card.financing.amount_original, "$20M");
  assert.equal(card.financing.amount_normalized.value, 20000000);
  assert.equal(card.financing.total_raised_original, "$25M");
  assert.equal(card.financing.disclosure_status, "disclosed");
  card.financing.investors = [];
  card.financing.investor_disclosure_status = "not_disclosed";
  assert.equal(fundingDisclosureStatus(card.financing), "partially_disclosed");
});

test("融资历史按规范轮次形成稳定字段并计算已知轮次累计金额", () => {
  const seed = validCard();
  seed.funding_insight_id = "FI-SEED";
  seed.triggered_by_event_id = "EV-SEED";
  seed.source_event_ids = ["EV-SEED"];
  seed.financing.round = "种子轮";
  seed.financing.round_original = "Seed";
  seed.financing.amount = "$5M";
  seed.financing.amount_original = "$5M";
  const roundA = validCard();
  const cards = enrichFundingHistory([normalizeFundingInsightCard(seed), roundA]);
  assert.equal(cards[0].historical_rounds.length, 2);
  assert.equal(cards[0].financing.cumulative_amount.known_round_totals[0].value, 25000000);
});

test("融资卡只链接到实体索引中已发布的投资机构", () => {
  const card = normalizeFundingInsightCard(validCard());
  const institutionId = investmentInstitutionId(card.financing.investors[0].name);
  const [linked] = enrichFundingHistory([card], { investors: [{ id: institutionId }] });
  assert.equal(linked.financing.investors[0].institution_id, institutionId);

  const [unlinked] = enrichFundingHistory([card], { investors: [] });
  assert.equal(Object.hasOwn(unlinked.financing.investors[0], "institution_id"), false);
});

test("已知轮次累计金额保留模糊金额区间而不是显示未披露", () => {
  const card = validCard();
  card.financing.amount = "数亿元";
  card.financing.total_raised = "";
  const [result] = enrichFundingHistory([normalizeFundingInsightCard(card)]);
  const cumulative = result.financing.cumulative_amount.known_round_totals[0];
  assert.equal(cumulative.status, "range");
  assert.equal(cumulative.min_value, 200000000);
  assert.equal(cumulative.max_value, 900000000);
  assert.equal(cumulative.display_zh, "2 亿元–9 亿元");
});

test("投资机构库只从融资卡精确投资方证据生成可追溯活动", () => {
  const card = validCard();
  card.market_scope = { market_region: "CN", china_market_match: true };
  card.financing.investors[0].institution_id = "ignored";
  const registry = buildInvestmentInstitutionRegistry([card], {}, card.published_at);
  assert.equal(registry.meta.institution_count, 1);
  assert.equal(registry.meta.current_round_activity_count, 1);
  assert.equal(registry.institutions[0].name, "Northstar Ventures");
  assert.equal(registry.institutions[0].investor_kind, "investment_institution");
  assert.equal(registry.institutions[0].activities[0].role_code, "lead");
  assert.equal(registry.institutions[0].activities[0].market_region, "CN");
  assert.equal(registry.institutions[0].china_market_activity_count, 1);
  assert.equal(registry.institutions[0].china_market_company_count, 1);
  assert.deepEqual(registry.institutions[0].market_regions, ["CN"]);
  assert.equal(registry.institutions[0].activities[0].evidence[0].quote, evidence()[0].quote);
});

test("historical institution activity does not inherit the current round amount, date, or round", () => {
  const first = validCard();
  first.financing.other_round_investors = [{
    name: "Two Bear Capital",
    role: "2022年7月融资领投方",
    evidence_refs: evidence("SRC-ARCH-2022", "Arch Systems announced $15M in funding led by Two Bear Capital."),
  }];
  const laterDisclosure = structuredClone(first);
  laterDisclosure.funding_insight_id = "FI-LATER-DISCLOSURE";
  laterDisclosure.triggered_by_event_id = "EV-LATER-DISCLOSURE";
  laterDisclosure.source_event_ids = ["EV-LATER-DISCLOSURE"];
  laterDisclosure.financing.round = "成长轮";
  laterDisclosure.financing.round_code = "growth";
  laterDisclosure.financing.amount = "$30 Million";
  laterDisclosure.financing.amount_original = "$30 Million";
  laterDisclosure.financing.amount_normalized = { currency: "USD", value: 30000000, min_value: null, max_value: null, unit: "base", status: "exact", display_zh: "3000 万美元" };
  laterDisclosure.financing.announced_at = "2026-09-15";

  const registry = buildInvestmentInstitutionRegistry([first, laterDisclosure], {}, first.published_at);
  const investor = registry.institutions.find((item) => item.name === "Two Bear Capital");
  assert.ok(investor);
  assert.equal(investor.current_round_count, 0);
  assert.equal(investor.historical_or_ambiguous_count, 1);
  assert.equal(investor.activities.length, 1);
  assert.equal(investor.activities[0].announced_at, "2022-07");
  assert.equal(investor.activities[0].round, "历史轮次未披露");
  assert.equal(investor.activities[0].round_code, "undisclosed");
  assert.equal(investor.activities[0].amount_original, "");
  assert.equal(investor.activities[0].amount_normalized, null);
  assert.deepEqual(investor.activities[0].event_ids.sort(), ["EV-1", "EV-LATER-DISCLOSURE"]);
});

test("投资机构活动按同轮次金额和精确引文去重并保留全部事件", () => {
  const first = validCard();
  const duplicate = validCard();
  duplicate.funding_insight_id = "FI-DUPLICATE";
  duplicate.triggered_by_event_id = "EV-DUPLICATE";
  duplicate.source_event_ids = ["EV-DUPLICATE"];
  duplicate.company.name = "Acme AI Labs Inc.";
  duplicate.financing.amount = "$20 million";
  const registry = buildInvestmentInstitutionRegistry([
    normalizeFundingInsightCard(first),
    normalizeFundingInsightCard(duplicate),
  ], {}, first.published_at);
  assert.equal(registry.meta.current_round_activity_count, 1);
  assert.deepEqual(registry.institutions[0].activities[0].event_ids.sort(), ["EV-1", "EV-DUPLICATE"]);
});

test("相同投资方引文和金额不能合并名称无关的被投公司", () => {
  const first = validCard();
  const other = validCard();
  other.funding_insight_id = "FI-OTHER-COMPANY";
  other.triggered_by_event_id = "EV-OTHER-COMPANY";
  other.company.entity_id = "EN-OTHER";
  other.company.application_entity_id = "EN-OTHER";
  other.company.name = "Different Robotics";
  const registry = buildInvestmentInstitutionRegistry([first, other], {}, first.published_at);
  assert.equal(registry.meta.current_round_activity_count, 2);
  assert.equal(new Set(registry.institutions[0].activities.map((item) => item.activity_id)).size, 2);
});

test("本轮投资方与历史或轮次不明投资方必须分开", () => {
  const result = partitionRoundInvestors([
    { name: "Northstar", role: "本轮领投", evidence_refs: evidence() },
    { name: "Seed Fund", role: "种子轮领投", evidence_refs: evidence() },
    { name: "Legacy Capital", role: "既有投资方", evidence_refs: evidence() },
    { name: "Growth Partner", role: "A轮参投", evidence_refs: evidence() },
  ], "Series A");
  assert.deepEqual(result.current.map((item) => item.name), ["Northstar", "Growth Partner"]);
  assert.deepEqual(result.other.map((item) => item.name), ["Seed Fund", "Legacy Capital"]);
  assert.equal(result.other[0].round_context.code, "seed");
  assert.equal(result.other[1].round_context.code, "undisclosed");
});

test("带历史披露月份的同名轮次投资方不能污染当前轮", () => {
  const result = partitionRoundInvestors([
    { name: "Nvidia", role: "本轮参投", evidence_refs: evidence() },
    { name: "FirstMark Capital", role: "种子轮参投（2025年12月首次披露）", evidence_refs: evidence() },
  ], "Seed", "2026-07-09");
  assert.deepEqual(result.current.map((item) => item.name), ["Nvidia"]);
  assert.deepEqual(result.other.map((item) => item.name), ["FirstMark Capital"]);
  assert.equal(result.other[0].classification_reason, "historical_disclosure_date");
});

test("投资机构别名使用稳定主体键合并且类型判断不受整句其他机构词污染", () => {
  const first = validCard();
  first.financing.investors = [{ ...first.financing.investors[0], name: "a16z" }];
  const duplicate = structuredClone(first);
  duplicate.funding_insight_id = "FI-ALIAS";
  duplicate.triggered_by_event_id = "EV-ALIAS";
  duplicate.financing.investors[0].name = "Andreessen Horowitz";
  const corporate = structuredClone(first);
  corporate.funding_insight_id = "FI-CORPORATE";
  corporate.triggered_by_event_id = "EV-CORPORATE";
  corporate.company.entity_id = "EN-OTHER";
  corporate.company.name = "Other Co";
  corporate.financing.investors = [{
    name: "Cisco",
    entity_id: "EN-CISCO",
    role: "本轮参投",
    evidence_refs: evidence("SRC-CISCO", "Cisco participated alongside Sequoia Capital and Founders Fund."),
  }];
  const registry = buildInvestmentInstitutionRegistry([first, duplicate, corporate], {
    companies: [{ id: "EN-CISCO", name: "Cisco", type: "公司/机构" }],
  }, first.published_at);
  const a16z = registry.institutions.find((item) => item.name === "Andreessen Horowitz");
  const cisco = registry.institutions.find((item) => item.name === "Cisco");
  assert.ok(a16z);
  assert.deepEqual(a16z.aliases, ["a16z"]);
  assert.equal(a16z.investor_kind, "investment_institution");
  assert.equal(cisco.investor_kind, "corporate_investor");
  assert.equal(
    investmentInstitutionId("a16z", "EN-OLD"),
    investmentInstitutionId("Andreessen Horowitz", "EN-NEW"),
  );
});

test("Y Combinator 保持稳定公开 ID 并明确归类为投资机构", () => {
  const card = validCard();
  card.financing.investors = [{
    name: "Y Combinator",
    entity_id: "EN-YC",
    role: "本轮参投",
    evidence_refs: evidence("SRC-YC", "Y Combinator participated in the round."),
  }];
  const abbreviated = structuredClone(card);
  abbreviated.funding_insight_id = "FI-YC-ABBREVIATED";
  abbreviated.triggered_by_event_id = "EV-YC-ABBREVIATED";
  abbreviated.financing.investors[0].name = "YC";
  const registry = buildInvestmentInstitutionRegistry([card, abbreviated], {
    companies: [{ id: "EN-YC", name: "Y Combinator", type: "公司/机构" }],
  }, card.published_at);
  assert.equal(investmentInstitutionId("Y Combinator", "EN-YC"), "INV-7a5c599caeb7de");
  assert.equal(investmentInstitutionId("YC", "EN-YC"), "INV-7a5c599caeb7de");
  assert.equal(registry.institutions.length, 1);
  assert.deepEqual(registry.institutions[0].aliases, ["YC"]);
  assert.equal(registry.institutions[0].investor_kind, "investment_institution");
  assert.equal(registry.institutions[0].investor_kind_label, "投资机构");
});

test("有官网核验的机构名称保持既有 ID 并从待核验分类提升为投资机构", () => {
  const names = ["DST Global", "GIC", "襄禾资本", "云启资本", "普华资本", "孚腾资本", "国中资本", "BoxGroup", "Blackstone", "华业天成", "顺禧基金", "L2F光源创业者基金", "复星创富", "复星锐正", "元璟资本", "360 ONE Asset", "博裕资本", "博将资本", "中信建投资本", "Benchmark", "Greycroft", "Jane Street", "Tiger Global", "Headline"];
  const expectedIds = [
    "INV-8f3811e8a6b13c",
    "INV-517883c02d5d50",
    "INV-f310a64a471b49",
    "INV-a1e018abd40842",
    "INV-1ca8e15d91cea9",
    "INV-a34b5d6c82951d",
    "INV-ef4fa21fa3cb12",
    "INV-bcb98dcb1568ed",
    "INV-1493e20e99083e",
    "INV-2a6fc2d76ca211",
    "INV-31b30415e63c71",
    "INV-92654338f57932",
    "INV-cd8857f54a42ce",
    "INV-40ff3cc9cefa0c",
    "INV-0281640da2df9b",
    "INV-166f5b2b31cae2",
    "INV-33f1eff797e7b1",
    "INV-3ef3147899c8f7",
    "INV-724d32d633006c",
    "INV-1996308273c587",
    "INV-ac2ec77dd2b7a9",
    "INV-cbf3e624e55b8f",
    "INV-732d47e1616ac5",
    "INV-cac108c8c0b62f",
  ];
  const card = validCard();
  card.financing.investors = names.map((name, index) => ({
    name,
    entity_id: "",
    role: "本轮参投",
    evidence_refs: evidence(`SRC-VERIFIED-${index}`, `${name} participated in the round.`),
  }));
  const registry = buildInvestmentInstitutionRegistry([card], { companies: [] }, card.published_at);
  assert.deepEqual(names.map((name) => investmentInstitutionId(name)), expectedIds);
  assert.deepEqual(registry.institutions.map((item) => item.id).sort(), [...expectedIds].sort());
  assert.ok(registry.institutions.every((item) => item.investor_kind === "investment_institution"));
});

test("实体链接只做可解释的规范精确匹配并容忍商标与人物角色后缀", () => {
  const resolve = entityResolver({
    products: [{ id: "EN-PRODUCT", type: "产品/服务", name: "Acme Agent", aliases: [] }],
    people: [{ id: "EN-PERSON", type: "人物", name: "Thomas Dohmke", aliases: [] }],
  });
  assert.equal(resolve("Acme Agent™", ["产品/服务"])?.id, "EN-PRODUCT");
  assert.equal(resolve("Thomas Dohmke (CEO)", ["人物"])?.id, "EN-PERSON");
  assert.equal(resolve("Acme", ["产品/服务"]), null, "substring matching remains forbidden");
});

test("融资卡规范化同时修复轮次、本轮投资方、研究覆盖和实体链接状态", () => {
  const card = validCard();
  card.financing.round = "Series A";
  card.financing.investors.push({
    name: "Seed Fund",
    role: "种子轮领投",
    entity_id: null,
    evidence_refs: evidence(),
  });
  card.company.founders = [{
    name: "Ada Lee",
    role: "联合创始人",
    entity_id: null,
    evidence_refs: evidence(),
  }];
  const normalized = normalizeFundingInsightCard(card, {
    products: [{ id: "EN-PRODUCT", type: "产品/服务", name: "Acme Agent", aliases: [] }],
    people: [],
  });
  assert.equal(normalized.financing.round, "A轮");
  assert.equal(normalized.financing.round_code, "series_a");
  assert.equal(normalized.financing.round_original, "Series A");
  assert.deepEqual(normalized.financing.investors.map((item) => item.name), ["Northstar Ventures"]);
  assert.deepEqual(normalized.financing.other_round_investors.map((item) => item.name), ["Seed Fund"]);
  assert.equal(normalized.products[0].entity_id, "EN-PRODUCT");
  assert.deepEqual(normalized.entity_link_coverage.products, {
    linked: 1,
    total: 1,
    unresolved_names: [],
  });
  assert.deepEqual(normalized.entity_link_coverage.founders.unresolved_names, ["Ada Lee"]);
  assert.equal(normalized.customer_research.status, "no_verified_customer_found");
  assert.equal(normalized.analysis.investment_thesis.institutional_rationale_status, "not_disclosed");
});

test("融资证据将来源内容哈希与引文哈希绑定，任一漂移都会被门禁识别", () => {
  const card = validCard();
  assert.deepEqual(fundingEvidenceProofProblems(card), []);
  card.company.evidence_refs[0].quote = "tampered quote";
  assert.ok(fundingEvidenceProofProblems(card).some((item) => item.includes("evidence_quote_hash_mismatch")));
  const restored = validCard();
  restored.company.evidence_refs[0].source_content_hash = "wrong-source-hash";
  assert.ok(fundingEvidenceProofProblems(restored).some((item) => item.includes("evidence_source_hash_mismatch")));
});

test("已审核实体决策只回写到现有同类型规范实体", () => {
  const card = validCard();
  card.products[0].name = "Trace 工作流编排平台";
  const decisions = {
    decisions: [{
      candidate_kind: "product",
      research_name: "Trace 工作流编排平台",
      status: "accepted",
      canonical_entity_id: "EN-TRACE",
    }],
  };
  const normalized = normalizeFundingInsightCard(card, {
    products: [{ id: "EN-TRACE", type: "产品/服务", name: "TRACE", aliases: [] }],
  }, decisions);
  assert.equal(normalized.products[0].entity_id, "EN-TRACE");
  const wrongType = normalizeFundingInsightCard(card, {
    people: [{ id: "EN-TRACE", type: "人物", name: "TRACE", aliases: [] }],
  }, decisions);
  assert.equal(wrongType.products[0].entity_id, null);
});

test("未链接产品与创始人进入证据化待审队列，已链接实体不重复排队", () => {
  const card = validCard();
  card.market_scope = { market_region: "CN", china_market_match: true };
  card.products[0].entity_id = "EN-PRODUCT";
  card.company.founders = [{
    name: "Ada Lee",
    role: "联合创始人",
    entity_id: null,
    evidence_refs: evidence(),
  }];
  const queue = buildFundingEntityReviewQueue([card]);
  assert.equal(queue.meta.candidate_count, 1);
  assert.equal(queue.meta.product_candidates, 0);
  assert.equal(queue.meta.person_candidates, 1);
  assert.equal(queue.meta.china_market_candidates, 1);
  assert.equal(queue.meta.china_market_person_candidates, 1);
  assert.equal(queue.candidates[0].research_name, "Ada Lee");
  assert.deepEqual(queue.candidates[0].market_regions, ["CN"]);
  assert.equal(queue.candidates[0].china_market_match, true);
  assert.ok(queue.candidates[0].evidence_refs.length);
});

test("融资卡工作检查器只调度尚未发布的已验证融资事件", () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesight-funding-work-"));
  try {
    writeDailyFundingFixture(projectRoot, [{
      event_id: "EV-1",
      event_type: "funding",
      publication_status: "verified",
      display_title_zh: "Acme 完成 A 轮融资",
      object: "$20 million",
      metrics: ["$20 million"],
    }]);
    const pending = inspectFundingInsightWork(projectRoot, "2026-07-26");
    assert.equal(pending.needs_generation, true);
    assert.deepEqual(pending.pending_event_ids, ["EV-1"]);

    const output = path.join(projectRoot, "01-SiteV2/content/12-applications/funding-insights/2026-07-26.json");
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const priorOutput = path.join(path.dirname(output), "2026-07-25.json");
    fs.writeFileSync(priorOutput, `${JSON.stringify({ cards: [validCard()], queue: [] })}\n`, "utf8");
    const publishedPreviously = inspectFundingInsightWork(projectRoot, "2026-07-26");
    assert.equal(publishedPreviously.output_exists, false);
    assert.equal(publishedPreviously.needs_generation, false);
    assert.equal(publishedPreviously.auto_published, 1);
    fs.unlinkSync(priorOutput);

    fs.writeFileSync(output, `${JSON.stringify({ cards: [validCard()], queue: [] })}\n`, "utf8");
    const current = inspectFundingInsightWork(projectRoot, "2026-07-26");
    assert.equal(current.needs_generation, false);
    assert.equal(current.auto_published, 1);
    assert.deepEqual(current.pending_event_ids, []);

    const invalid = validCard();
    invalid.financing.investors = [];
    fs.writeFileSync(output, `${JSON.stringify({ cards: [invalid], queue: [] })}\n`, "utf8");
    const repair = inspectFundingInsightWork(projectRoot, "2026-07-26");
    assert.equal(repair.needs_generation, true);
    assert.deepEqual(repair.pending_event_ids, ["EV-1"]);

    fs.writeFileSync(output, `${JSON.stringify({
      cards: [],
      queue: [{ event_id: "EV-1", status: "deduplicated" }],
    })}\n`, "utf8");
    const deduplicated = inspectFundingInsightWork(projectRoot, "2026-07-26");
    assert.equal(deduplicated.needs_generation, false);
    assert.equal(deduplicated.auto_published, 1);
    assert.deepEqual(deduplicated.pending_event_ids, []);
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("每个已验证融资商业事件都必须被一张有效融资卡覆盖", () => {
  const verified = {
    event_id: "EV-1",
    event_type: "funding",
    publication_status: "verified",
    display_title_zh: "Acme 完成 A 轮融资",
    object: "$20 million",
    metrics: ["$20 million"],
  };
  const disputed = {
    event_id: "EV-DISPUTED",
    event_type: "funding",
    publication_status: "disputed",
    display_title_zh: "待核验融资事件",
  };
  assert.deepEqual(
    verifiedFundingEventCardCoverageProblems([verified, disputed], []),
    ["EV-1:verified_funding_event_without_valid_card"],
  );
  assert.deepEqual(
    verifiedFundingEventCardCoverageProblems([verified, disputed], [validCard()]),
    [],
  );
  assert.deepEqual(
    verifiedFundingEventCardCoverageProblems([verified], [], [{ event_id: "EV-1", status: "deduplicated" }]),
    [],
  );
  const invalid = validCard();
  invalid.financing.investors = [];
  assert.deepEqual(
    verifiedFundingEventCardCoverageProblems([verified], [invalid]),
    ["EV-1:verified_funding_event_without_valid_card"],
  );
  const evidenceTampered = validCard();
  evidenceTampered.company.evidence_refs[0].quote = "tampered quote";
  assert.deepEqual(
    verifiedFundingEventCardCoverageProblems([verified], [evidenceTampered]),
    ["EV-1:verified_funding_event_without_valid_card"],
    "coverage must reject cards whose evidence hashes no longer match",
  );
});

test("融资卡聚合的全部来源事件都视为已完成，不重复调度", () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesight-funding-aggregate-work-"));
  try {
    writeDailyFundingFixture(projectRoot, [
      { event_id: "EV-1", event_type: "funding", publication_status: "verified", display_title_zh: "Acme 完成 A 轮融资", object: "$20 million", metrics: ["$20 million"] },
      { event_id: "EV-2", event_type: "funding", publication_status: "verified", display_title_zh: "Acme A 轮融资补充披露", object: "$20 million", metrics: ["$20 million"] },
    ]);
    const output = path.join(
      projectRoot,
      "01-SiteV2/content/12-applications/funding-insights/2026-07-26.json",
    );
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const aggregated = validCard();
    aggregated.source_event_ids = ["EV-1", "EV-2"];
    fs.writeFileSync(output, `${JSON.stringify({ cards: [aggregated], queue: [] })}\n`, "utf8");

    const result = inspectFundingInsightWork(projectRoot, "2026-07-26");
    assert.equal(result.needs_generation, false);
    assert.deepEqual(result.pending_event_ids, []);
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("单事件增量生成不会删除同日已经发布的其他融资卡", () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesight-funding-selected-"));
  try {
    writeDailyFundingFixture(projectRoot, [
      { event_id: "EV-1", event_type: "funding", event_status: "completed", publication_status: "verified", display_title_zh: "Acme 完成 A 轮融资", object: "$20 million", metrics: ["$20 million"] },
      { event_id: "EV-2", event_type: "funding", event_status: "completed", publication_status: "verified", display_title_zh: "Beta 完成种子轮融资", object: "$20 million", metrics: ["$20 million"] },
    ]);
    const output = path.join(projectRoot, "01-SiteV2/content/12-applications/funding-insights/2026-07-26.json");
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const secondCard = structuredClone(validCard());
    secondCard.funding_insight_id = "FI-2";
    secondCard.triggered_by_event_id = "EV-2";
    secondCard.company.entity_id = "EN-2";
    secondCard.company.name = "Beta";
    fs.writeFileSync(output, `${JSON.stringify({ cards: [validCard(), secondCard], queue: [] })}\n`, "utf8");
    childProcess.execFileSync(process.execPath, [
      path.join(root, "agent-workflow/tools/generate-funding-insights-deepseek.mjs"),
      "--date=2026-07-26",
      "--event-id=EV-1",
      "--selected-only=true",
      "--write=true",
    ], {
      cwd: projectRoot,
      env: { ...process.env, DEEPSEEK_API_KEY: "", TAVILY_API_KEY: "", EXA_API_KEY: "" },
      stdio: "pipe",
    });
    const result = JSON.parse(fs.readFileSync(output, "utf8"));
    assert.equal(result.meta.counts.funding_events, 2);
    assert.deepEqual(result.cards.map((card) => card.triggered_by_event_id).sort(), ["EV-1", "EV-2"]);
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("withdrawal recovery removes the old card and retains its blocked reason on repeated runs", () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesight-funding-withdrawn-"));
  try {
    writeDailyFundingFixture(projectRoot, [{ event_id: "EV-1", event_type: "funding",
      event_status: "withdrawn", publication_status: "withdrawn",
      display_title_zh: "Acme 取消2000万美元融资", metrics: ["$20 million"] }]);
    const output = path.join(projectRoot, "01-SiteV2/content/12-applications/funding-insights/2026-07-26.json");
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify({ cards: [validCard()],
      queue: [{ event_id: "EV-1", status: "auto_published", problems: [] }] }));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      childProcess.execFileSync(process.execPath, [
        path.join(root, "agent-workflow/tools/generate-funding-insights-deepseek.mjs"),
        "--date=2026-07-26", "--write=true",
      ], { cwd: projectRoot, env: { ...process.env, DEEPSEEK_API_KEY: "", TAVILY_API_KEY: "", EXA_API_KEY: "" }, stdio: "pipe" });
      const result = JSON.parse(fs.readFileSync(output, "utf8"));
      assert.deepEqual(result.cards, []);
      assert.equal(result.meta.counts.funding_events, 1);
      assert.equal(result.meta.counts.blocked, 1);
      assert.deepEqual(result.queue, [{ event_id: "EV-1", status: "blocked", problems: ["funding_event_not_completed"] }]);
    }
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("Git card recovery allows a first daily file but fails closed on invalid refs and corrupt bundles", () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "funding-git-recovery-"));
  const git = (...args) => childProcess.execFileSync("git", args, { cwd: projectRoot, stdio: "pipe", encoding: "utf8" });
  const output = path.join(projectRoot, "daily.json");
  try {
    git("init");
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "initial");
    assert.deepEqual(recoveryCardsFromGit("HEAD", output, projectRoot), []);
    assert.throws(() => recoveryCardsFromGit("missing-ref", output, projectRoot), /funding_recovery_ref_unavailable/);
    assert.throws(() => recoveryCardsFromGit("HEAD", path.join(projectRoot, "../outside.json"), projectRoot), /outside_repository/);
    fs.writeFileSync(output, JSON.stringify({ cards: [{ triggered_by_event_id: "EV-existing" }] }));
    git("add", "daily.json");
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "accepted");
    assert.deepEqual(recoveryCardsFromGit("HEAD", output, projectRoot), [{ triggered_by_event_id: "EV-existing" }]);
    for (const invalid of ["{broken", '{"cards":{}}']) {
      fs.writeFileSync(output, invalid);
      git("add", "daily.json");
      git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "invalid");
      assert.throws(() => recoveryCardsFromGit("HEAD", output, projectRoot), /funding_recovery_ref_unavailable/);
    }
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("没有融资事件时生成器无需搜索或模型密钥也会写出可验证空包", () => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesight-funding-empty-"));
  try {
    writeDailyFundingFixture(projectRoot, []);
    const generator = path.join(root, "agent-workflow/tools/generate-funding-insights-deepseek.mjs");
    childProcess.execFileSync(process.execPath, [
      generator,
      "--date=2026-07-26",
      "--write=true",
    ], {
      cwd: projectRoot,
      env: {
        ...process.env,
        DEEPSEEK_API_KEY: "",
        TAVILY_API_KEY: "",
        EXA_API_KEY: "",
      },
      stdio: "pipe",
    });
    const output = JSON.parse(fs.readFileSync(
      path.join(projectRoot, "01-SiteV2/content/12-applications/funding-insights/2026-07-26.json"),
      "utf8",
    ));
    assert.deepEqual(output.meta.counts, {
      funding_events: 0,
      auto_published: 0,
      blocked: 0,
      pending: 0,
      deduplicated: 0,
      deferred_for_evidence: 0,
    });
    assert.deepEqual(output.cards, []);
    assert.deepEqual(output.queue, []);
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("融资事实、原文证明与历史分类台账门禁保留", () => {
  const pagesWorkflow = fs.readFileSync(path.join(root, ".github/workflows/github-pages.yml"), "utf8");
  const fullGate = fs.readFileSync(
    path.join(root, "agent-workflow/tools/assert-funding-insights-v1.mjs"),
    "utf8",
  );
  const taxonomyClassifier = fs.readFileSync(
    path.join(root, "agent-workflow/tools/classify-funding-taxonomy-v4-1.mjs"),
    "utf8",
  );
  const taxonomyConsistencyGate = fs.readFileSync(
    path.join(root, "agent-workflow/tools/assert-taxonomy-consistency-v4-1.mjs"),
    "utf8",
  );
  assert.match(pagesWorkflow, /run-name: Deploy Frontstage to GitHub Pages \$\{\{ inputs\.source_sha \|\| github\.sha \}\}/u);
  assert.match(
    fullGate,
    /function validateFrontstage\(\)[\s\S]*fundingEvidenceProofProblems\(card\)/u,
    "the full gate must reject evidence-proof drift in the persisted frontstage projection",
  );
  assert.match(
    fullGate,
    /verifiedFundingEventCardCoverageProblems/u,
    "the publication gate must reject a verified funding event without a valid funding card",
  );
  assert.match(
    taxonomyClassifier,
    /write && incrementalInputs\.length[\s\S]*const incremental = args\.get\("refresh"\) !== "true"[\s\S]*const existingOrder = existing\.map[\s\S]*const orderedEventIds = \[[\s\S]*const decisions = orderedEventIds\.map\(\(eventId\) => accumulated\.get\(eventId\)\)/u,
    "the taxonomy classifier must rebuild the ledger without reclassifying history or reordering accepted decisions",
  );
  assert.match(
    taxonomyClassifier,
    /staleLedgerDecisions[\s\S]*write && staleLedgerDecisions\.length[\s\S]*existingOrder = existing\.map[\s\S]*inputEventIds\.has/u,
    "write mode must prune taxonomy decisions whose source cards were withdrawn",
  );
  assert.match(
    taxonomyClassifier,
    /canonicalEventId = clean\(decision\.canonical_event_id\)[\s\S]*normalized\.canonical_event_id = canonicalEventId/u,
    "incremental taxonomy normalization must preserve reviewed canonical-event mappings",
  );
  assert.match(taxonomyConsistencyGate, /reviewedByDecisionEvent\.size !== decisionEventIds\.size/u);
  assert.doesNotMatch(taxonomyConsistencyGate, /reviewed funding coverage must be \d+/u);
});


test("融资主体解析优先选择被投公司而不是投资方", () => {
  const entities = [
    { entity_id: "EN-OPENAI", entity_type: "organization_candidate", canonical_name: "OpenAI" },
    { entity_id: "EN-POETIC", entity_type: "organization_candidate", canonical_name: "Poetic" },
  ];
  const event = {
    display_title_zh: "OpenAI 投资 AI 初创公司 Poetic，布局合规与承保任务",
    action: "投资",
    object: "$50 million",
    entities: ["EN-OPENAI", "EN-POETIC"],
  };
  assert.equal(subjectCompanyForEvent(event, entities)?.entity_id, "EN-POETIC");
});

test("融资主体可按事件标题精确链接稳定公司实体", () => {
  const event = {
    display_title_zh: "Runlayer 完成 3000 万美元 A 轮融资",
    action: "完成融资",
    object: "$30 million",
    entities: [],
  };
  const entityIndex = {
    companies: [{
      id: "EN-RUNLAYER",
      name: "Runlayer",
      sourceType: "organization_candidate",
      aliases: [],
    }],
  };
  assert.equal(subjectCompanyForEvent(event, [], entityIndex)?.entity_id, "EN-RUNLAYER");
});

test("融资主体可从事件 Claim 证据解析，避免在二次搜索前误阻塞", () => {
  const entities = [{
    entity_id: "EN-P1",
    entity_type: "organization_candidate",
    canonical_name: "P-1 AI, Inc.",
  }];
  const claims = [{
    claim_id: "CL-P1",
    subject: "P-1 AI, Inc.",
    source_quote: "P-1 AI, Inc. announced the initial closing of its $50 million Series A financing round.",
  }];
  const event = {
    display_title_zh: "智能体 AI 能否让美国制造业回归？",
    action: "funding",
    object: "$50 million Series A financing round",
    metrics: ["$50 million"],
    entities: ["EN-P1"],
    claim_refs: ["CL-P1"],
  };

  assert.equal(subjectCompanyForEvent(event, entities, {}, claims)?.entity_id, "EN-P1");
});

test("accepted funding claim subject takes precedence over investor names in the title", () => {
  const entities = [
    {
      entity_id: "EN-VOLTA",
      entity_type: "organization_candidate",
      canonical_name: "Volta Infra Holdings Ltd.",
    },
    {
      entity_id: "EN-NVIDIA",
      entity_type: "organization_candidate",
      canonical_name: "NVIDIA",
      aliases: ["Nvidia"],
      verification_status: "verified",
    },
  ];
  const claims = [{
    claim_id: "CL-VOLTA",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "Volta Infra Holdings Ltd.",
    source_quote: "Volta Infra Holdings Ltd., a new artificial intelligence cloud company, has raised $300 million in venture funding",
  }];
  const event = {
    display_title_zh: "Nvidia, Dell Back AI Cloud Startup Volta at $2.4 Billion Value",
    action: "funding",
    object: "$300 million in venture funding",
    metrics: ["$300 million"],
    entities: ["EN-VOLTA", "EN-NVIDIA"],
    claim_refs: ["CL-VOLTA"],
  };

  assert.equal(subjectCompanyForEvent(event, entities, {}, claims)?.entity_id, "EN-VOLTA");
});

test("accepted funding claim quote can correct a descriptive founder-group subject to the funded startup", () => {
  const entities = [{
    entity_id: "EN-FOUNDERS",
    entity_type: "organization_candidate",
    canonical_name: "Ex-Spotify employees",
  }];
  const claims = [{
    claim_id: "CL-MALACHYTE",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "Ex-Spotify employees",
    source_quote: "Now, the three are bringing a similar system to e-commerce with their new startup, Malachyte . The company on Thursday said it had raised $10 million in seed funding to scale distribution and hire more product and commercial leaders.",
  }];
  const event = {
    display_title_zh: "前 Spotify 员工筹集 1000 万美元，将推荐背后的 AI 引入电商",
    action: "funding",
    object: "$10 million in seed funding",
    metrics: ["$10 million"],
    entities: ["EN-FOUNDERS"],
    claim_refs: ["CL-MALACHYTE"],
  };

  const company = subjectCompanyForEvent(event, entities, {}, claims);
  assert.equal(company?.entity_id, "EN-FOUNDERS");
  assert.equal(company?.canonical_name, "Malachyte");
  assert.ok(company?.aliases?.includes("Ex-Spotify employees"));
});

test("accepted Chinese funding Claim corrects a descriptive subject to the legal company name", () => {
  const entities = [{
    entity_id: "EN-ETHERHEART",
    entity_type: "organization_candidate",
    canonical_name: "AI智能体基础设施公司“以太之心”",
  }];
  const claims = [{
    claim_id: "CL-ETHERHEART",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "AI智能体基础设施公司“以太之心”",
    source_quote: "近日，国内AI智能体全栈技术研发企业——上海以太之心科技有限公司（以下简称“以太之心”）宣布完成数千万种子轮融资。",
  }];
  const event = {
    display_title_zh: "AI智能体基础设施公司“以太之心”完成数千万种子轮融资",
    action: "完成数千万种子轮融资",
    object: "",
    metrics: ["数千万"],
    entities: ["EN-ETHERHEART"],
    claim_refs: ["CL-ETHERHEART"],
  };

  const company = subjectCompanyForEvent(event, entities, {}, claims);
  assert.equal(company?.entity_id, "EN-ETHERHEART");
  assert.equal(company?.canonical_name, "上海以太之心科技有限公司");
  assert.ok(company?.aliases?.includes("AI智能体基础设施公司“以太之心”"));
});

test("accepted funding subject must be anchored in its source quote", () => {
  const entities = [
    { entity_id: "EN-BAOYANG-HEADLINE", entity_type: "organization_candidate", canonical_name: "包养式" },
    { entity_id: "EN-FLUIDSTACK", entity_type: "organization_candidate", canonical_name: "Fluidstack", verification_status: "verified" },
    { entity_id: "EN-JANE-STREET", entity_type: "organization_candidate", canonical_name: "Jane Street", verification_status: "verified" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-20260928",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "包养式",
    source_quote: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元（约1200亿人民币），领投方是今年频登媒体头条的量化交易巨头Jane Street。",
  };
  const event = {
    display_title_zh: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍",
    action: "完成融资",
    object: "15亿美元融资",
    metrics: ["15亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
  };

  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim])?.entity_id, "EN-FLUIDSTACK");
});

test("headline-only Claims resolve through their event's full canonical source body", () => {
  const entities = [
    { entity_id: "EN-BAOYANG-HEADLINE", entity_type: "organization_candidate", canonical_name: "包养式" },
    { entity_id: "EN-JANE-STREET", entity_type: "organization_candidate", canonical_name: "Jane Street", verification_status: "verified" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-TITLE-ONLY",
    claim_type: "funding",
    verification_status: "accepted",
    raw_id: "RAW-FLUIDSTACK",
    subject: "包养式",
    object: "15亿美元融资",
    source_quote: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-TITLE-ONLY",
    display_title_zh: claim.source_quote,
    action: "完成融资",
    object: "15亿美元融资",
    metrics: ["15亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: [],
  };
  const sourceBody = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元（约1200亿人民币），领投方是今年频登媒体头条的量化交易巨头Jane Street。";
  const bundle = {
    claims: [claim],
    sourceArtifacts: [],
    rawDocuments: [
      { raw_id: "RAW-FLUIDSTACK", source_artifact_id: "SA-FLUIDSTACK", body_clean: sourceBody },
      { raw_id: "RAW-OTHER", body_clean: "近日，外媒爆出Unrelated Labs完成15亿美元融资。" },
    ],
  };
  const sourceQuotes = canonicalSourceQuoteBodies(bundle, event);
  const company = subjectCompanyForEvent(event, entities, {}, [claim], sourceQuotes);

  assert.ok(sourceQuotes.includes(sourceBody));
  assert.equal(company?.canonical_name, "Fluidstack");
  assert.notEqual(company?.entity_id, "EN-BAOYANG-HEADLINE");
  assert.notEqual(company?.entity_id, "EN-JANE-STREET");

  const excerptOnlyQuotes = canonicalSourceQuoteBodies({
    ...bundle,
    rawDocuments: [{
      raw_id: "RAW-FLUIDSTACK",
      intake_diagnostics: { key_excerpts: [{ type: "funding", text: sourceBody }] },
    }],
  }, event);
  assert.ok(excerptOnlyQuotes.includes(sourceBody));
  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], excerptOnlyQuotes)?.canonical_name, "Fluidstack");

  const intakeEvent = { ...event, source_refs: ["SA-CHINAVENTURE"] };
  const intakeQuotes = canonicalSourceQuoteBodies({
    ...bundle,
    sourceArtifacts: [{
      source_artifact_id: "SA-CHINAVENTURE",
      source_url: "https://chinaventure.com.cn/news/80-20260927-393454.html",
    }],
    rawDocuments: [],
  }, intakeEvent, [{
    raw_id: "RAW-INTAKE-VERSION",
    canonical_url: "https://www.chinaventure.com.cn/news/80-20260927-393454.html?utm_source=daily",
    intake_diagnostics: { key_excerpts: [{ type: "funding", text: sourceBody }] },
  }]);
  assert.ok(intakeQuotes.includes(sourceBody));
  assert.equal(subjectCompanyForEvent(intakeEvent, entities, {}, [claim], intakeQuotes)?.canonical_name, "Fluidstack");
});

test("accepted intake excerpts bind a uniquely cited teaser claim to its funding article", () => {
  const entities = [
    { entity_id: "EN-BAOYANG-HEADLINE", entity_type: "organization_candidate", canonical_name: "包养式" },
    { entity_id: "EN-JANE-STREET", entity_type: "organization_candidate", canonical_name: "Jane Street", verification_status: "verified" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-TEASER",
    claim_type: "funding",
    verification_status: "accepted",
    raw_id: "RAW-V4-CLAIM",
    subject: "包养式",
    object: "15亿美元融资",
    source_quote: "一则低调的融资消息让AI行业炸开了锅。",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-TEASER",
    display_title_zh: claim.source_quote,
    action: "完成融资",
    object: "15亿美元融资",
    metrics: ["15亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: [],
  };
  const fundingExcerpt = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元（约1200亿人民币），领投方是Jane Street。";
  const intakeDocument = {
    raw_id: "RAW-ACCEPTED-ARTICLE",
    title_original: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。 投中网 · 12小时前",
    intake_diagnostics: { key_excerpts: [
      { type: "funding", text: claim.source_quote },
      { type: "funding", text: fundingExcerpt },
    ] },
  };
  const quotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [intakeDocument]);

  assert.ok(quotes.includes(fundingExcerpt));
  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], quotes)?.canonical_name, "Fluidstack");

  const ambiguousQuotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [
    intakeDocument,
    { ...intakeDocument, raw_id: "RAW-SECOND-ARTICLE", title_original: "另一篇报道", source_url: "https://example.com/second" },
  ]);
  assert.notEqual(subjectCompanyForEvent(event, entities, {}, [claim], ambiguousQuotes)?.canonical_name, "Fluidstack");
});

test("short event headline binds one accepted intake article without a shared source reference", () => {
  const entities = [
    { entity_id: "EN-BAOYANG-HEADLINE", entity_type: "organization_candidate", canonical_name: "包养式" },
    { entity_id: "EN-FLUIDSTACK", entity_type: "organization_candidate", canonical_name: "Fluidstack" },
    { entity_id: "EN-JANE-STREET", entity_type: "organization_candidate", canonical_name: "Jane Street" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-SHORT-TITLE",
    claim_type: "funding",
    verification_status: "accepted",
    raw_id: "RAW-V4-CLAIM-WITHOUT-INTAKE-LINK",
    subject: "包养式",
    object: "融资事件",
    source_quote: "融资消息",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-SHORT-TITLE",
    display_title_zh: "包养式融资",
    action: "完成融资",
    object: "估值180亿美元",
    metrics: ["15亿美元", "180亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: [],
  };
  const fundingExcerpt = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元（约1200亿人民币），领投方是今年频登媒体头条的量化交易巨头Jane Street。";
  const intakeDocument = {
    raw_id: "RAW-19462904768975cb",
    title_original: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。 投中网 · 12小时前",
    intake_diagnostics: { key_excerpts: [{ type: "funding", text: fundingExcerpt }] },
  };
  const quotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [intakeDocument]);

  assert.ok(quotes.includes(fundingExcerpt));
  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], quotes)?.canonical_name, "Fluidstack");

  const ambiguousQuotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [
    intakeDocument,
    { ...intakeDocument, raw_id: "RAW-SECOND-ARTICLE", title_original: "包养式融资：行业回顾", source_url: "https://example.com/second" },
  ]);
  assert.notEqual(subjectCompanyForEvent(event, entities, {}, [claim], ambiguousQuotes)?.canonical_name, "Fluidstack");
});

test("an exact event source artifact reference binds its accepted intake article", () => {
  const entities = [
    { entity_id: "EN-HEADLINE", entity_type: "organization_candidate", canonical_name: "标题片段" },
    { entity_id: "EN-FLUIDSTACK", entity_type: "organization_candidate", canonical_name: "Fluidstack" },
    { entity_id: "EN-JANE-STREET", entity_type: "organization_candidate", canonical_name: "Jane Street" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-ARTIFACT-REF",
    claim_type: "funding",
    verification_status: "accepted",
    raw_id: "RAW-V4-CLAIM-WITHOUT-INTAKE-LINK",
    subject: "标题片段",
    object: "融资事件",
    source_quote: "融资消息",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-ARTIFACT-REF",
    display_title_zh: "行业动态",
    action: "完成融资",
    object: "估值180亿美元",
    metrics: ["15亿美元", "180亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: ["SA-FLUIDSTACK-ARTICLE"],
  };
  const fundingExcerpt = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元，领投方是Jane Street。";
  const intakeDocument = {
    raw_id: "RAW-19462904768975cb",
    source_artifact_id: "SA-FLUIDSTACK-ARTICLE",
    title_original: "行业融资盘点",
    intake_diagnostics: { key_excerpts: [{ type: "funding", text: fundingExcerpt }] },
  };
  const quotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [intakeDocument]);

  assert.ok(quotes.includes(fundingExcerpt));
  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], quotes)?.canonical_name, "Fluidstack");
});

test("an unqualified event amount resolves its recipient only from an exact same-sentence proceeds amount", () => {
  const entities = [
    { entity_id: "EN-HEADLINE", entity_type: "organization_candidate", canonical_name: "“包养式" },
    { entity_id: "EN-FLUIDSTACK-PHRASE", entity_type: "organization_candidate", canonical_name: "外媒爆出AI基础设施公司Fluidstack" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-UNQUALIFIED-METRIC",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "“包养式",
    object: "”，估值1200亿 60天内，这家公司的估值翻了2.4倍。",
    source_quote: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-UNQUALIFIED-METRIC",
    display_title_zh: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。",
    action: "完成融资",
    object: "”，估值1200亿 60天内，这家公司的估值翻了2.4倍。",
    metrics: ["15亿", "180亿", "1200亿", "7.5亿", "75亿"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: ["SA-FLUIDSTACK-ARTICLE"],
  };
  const fundingExcerpt = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元（约1200亿人民币），领投方是Jane Street。";

  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], [fundingExcerpt])?.canonical_name, "Fluidstack");
  assert.notEqual(subjectCompanyForEvent(event, entities, {}, [claim], [
    "近日，外媒爆出AI基础设施公司Fluidstack完成7.5亿美元融资，本轮投后估值15亿美元，领投方是Jane Street。",
  ])?.canonical_name, "Fluidstack");
  assert.notEqual(subjectCompanyForEvent(event, entities, {}, [claim], [
    "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，同时还完成15亿人民币融资。",
  ])?.canonical_name, "Fluidstack");
});

test("event proceeds metric anchors a recipient when objects only carry valuation or a generic label", () => {
  const entities = [
    { entity_id: "EN-BAOYANG-HEADLINE", entity_type: "organization_candidate", canonical_name: "包养式" },
    { entity_id: "EN-FLUIDSTACK", entity_type: "organization_candidate", canonical_name: "Fluidstack" },
    { entity_id: "EN-JANE-STREET", entity_type: "organization_candidate", canonical_name: "Jane Street" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-ROUND",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "包养式",
    object: "融资事件",
    source_quote: "一则低调的融资消息让AI行业炸开了锅。",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-VALUATION-TITLE",
    display_title_zh: "包养式融资，估值180亿美元",
    action: "完成融资",
    object: "估值180亿美元",
    metrics: ["15亿美元", "180亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: [],
  };
  const fundingExcerpt = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元，领投方是Jane Street。";

  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], [fundingExcerpt])?.canonical_name, "Fluidstack");
});

test("normalization restores previously unsupported plus rounds from stored original evidence", () => {
  const card = validCard();
  card.financing.round = "其他融资";
  card.financing.round_code = "other";
  card.financing.round_original = "A++轮";
  assert.equal(normalizeFundingInsightCard(card).financing.round, "A++轮");
  card.financing.round = "B轮";
  card.financing.round_code = "series_b";
  assert.equal(normalizeFundingInsightCard(card).financing.round, "B轮");
});

test("accepted intake article excerpts bind to a headline-only funding claim when V4 source links are missing", () => {
  const entities = [
    { entity_id: "EN-BAOYANG-HEADLINE", entity_type: "organization_candidate", canonical_name: "包养式" },
    { entity_id: "EN-JANE-STREET", entity_type: "organization_candidate", canonical_name: "Jane Street", verification_status: "verified" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-INTAKE-TITLE",
    claim_type: "funding",
    verification_status: "accepted",
    raw_id: "RAW-V4-CLAIM-WITHOUT-INTAKE-LINK",
    subject: "包养式",
    object: "15亿美元融资",
    source_quote: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-INTAKE-TITLE",
    display_title_zh: claim.source_quote,
    action: "完成融资",
    object: "15亿美元融资",
    metrics: ["15亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: [],
  };
  const sourceQuote = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元（约1200亿人民币），领投方是Jane Street。";
  const acceptedIntakeDocument = {
    raw_id: "RAW-ACCEPTED-INTAKE-ARTICLE",
    source_artifact_id: "SA-ACCEPTED-INTAKE-ARTICLE",
    canonical_url: "https://chinaventure.com.cn/news/80-20260927-393454.html",
    title_original: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。 投中网 · 12小时前",
    intake_diagnostics: { key_excerpts: [{ type: "funding", text: sourceQuote }] },
  };

  const quotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [acceptedIntakeDocument]);
  assert.ok(quotes.includes(sourceQuote));
  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], quotes)?.canonical_name, "Fluidstack");

  const ambiguousQuotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [
    acceptedIntakeDocument,
    { ...acceptedIntakeDocument, raw_id: "RAW-SECOND-ACCEPTED-ARTICLE", canonical_url: "https://example.com/second" },
  ]);
  assert.ok(!ambiguousQuotes.includes(sourceQuote));
});

test("accepted intake article can bind through a full event headline when the funding Claim quote is short", () => {
  const entities = [
    { entity_id: "EN-BAOYANG-HEADLINE", entity_type: "organization_candidate", canonical_name: "包养式" },
  ];
  const claim = {
    claim_id: "CL-FLUIDSTACK-SHORT-QUOTE",
    claim_type: "funding",
    verification_status: "accepted",
    raw_id: "RAW-V4-CLAIM-WITHOUT-INTAKE-LINK",
    subject: "包养式",
    object: "15亿美元融资",
    source_quote: "包养式融资，估值1200亿。",
  };
  const event = {
    event_id: "EV-FLUIDSTACK-SHORT-QUOTE",
    display_title_zh: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。",
    action: "完成融资",
    object: "15亿美元融资",
    metrics: ["15亿美元"],
    entities: entities.map((entity) => entity.entity_id),
    claim_refs: [claim.claim_id],
    source_refs: [],
  };
  const sourceQuote = "近日，外媒爆出AI基础设施公司Fluidstack完成15亿美元融资，投后估值180亿美元（约1200亿人民币），领投方是Jane Street。";
  const acceptedIntakeDocument = {
    raw_id: "RAW-ACCEPTED-INTAKE-ARTICLE",
    source_artifact_id: "SA-ACCEPTED-INTAKE-ARTICLE",
    canonical_url: "https://chinaventure.com.cn/news/80-20260927-393454.html",
    title_original: "“包养式融资”，估值1200亿 60天内，这家公司的估值翻了2.4倍。 投中网 · 12小时前",
    intake_diagnostics: { key_excerpts: [{ type: "funding", text: sourceQuote }] },
  };

  const quotes = canonicalSourceQuoteBodies({ claims: [claim], sourceArtifacts: [], rawDocuments: [] }, event, [acceptedIntakeDocument]);
  assert.ok(quotes.includes(sourceQuote));
  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim], quotes)?.canonical_name, "Fluidstack");
});

test("a descriptive founder headline resolves only a uniquely named accepted recipient", () => {
  const entity = { entity_id: "EN-founder", entity_type: "organization_candidate", canonical_name: "哈工程教授创业，天使轮" };
  const claim = { claim_id: "CL-founder", claim_type: "funding", verification_status: "accepted", subject: entity.canonical_name,
    source_quote: "哈工程教授创业，天使轮融资亿元，做水下机器人｜2024年郭春雨创办工至海洋，造仿生水下机器人。" };
  const event = { entities: [entity.entity_id], claim_refs: [claim.claim_id], display_title_zh: claim.source_quote };
  assert.equal(subjectCompanyForEvent(event, [entity], {}, [claim]).canonical_name, "工至海洋");
  for (const update of [{ verification_status: "pending" }, { source_quote: `${claim.source_quote}他也创办另一公司，曾获投资。` }, { source_quote: `${claim.source_quote}投资方领投本轮。` }]) {
    assert.notEqual(subjectCompanyForEvent(event, [entity], {}, [{ ...claim, ...update }])?.canonical_name, "工至海洋");
  }
});

test('accepted same-amount startup appositive resolves Persona across a comma without adopting the founder employer', () => {
  const entity={entity_id:'EN-bad-title',entity_type:'organization_candidate',canonical_name:'calai联合'};
  const quote='品玩10月9日讯，据 TechCrunch 报道，Cal AI的少年联合创始人Zach Yadegari已推出新的AI智能体创业公司Persona，并完成1000万美元融资。';
  const claim={claim_id:'CL-persona',claim_type:'funding',verification_status:'accepted',subject:'calai联合创始人zachyadegari推出ai智能体新公司persona',object:'_大风号',source_quote:quote};
  const event={entities:[entity.entity_id],claim_refs:[claim.claim_id],object:'_大风号',metrics:['1000万']};
  const index={companies:[{id:'EN-persona',name:'Persona',sourceType:'organization_candidate'}]};
  assert.equal(subjectCompanyForEvent(event,[entity],index,[claim],[quote])?.entity_id,'EN-persona');
  // Resolving a company candidate does not approve a financing transaction.
  // Amount/date equivalence remains a separate condition for reusing a card.
  assert.equal(subjectCompanyForEvent(event,[entity],index,[claim],[quote])?.canonical_name,'Persona');
});

test("Chinese funding titles resolve the company entity instead of a headline fragment", () => {
  const cases = [
    {
      title: "字节、阿里、美团罕见会师：自变量机器人获10亿元融资",
      expected: "EN-ZIBIANLIANG",
      entities: [
        { entity_id: "EN-FRAGMENT", entity_type: "organization_candidate", canonical_name: "字节、阿里、美团罕见会师：自变量机器人获10亿元" },
        { entity_id: "EN-ZIBIANLIANG", entity_type: "organization_candidate", canonical_name: "自变量机器人" },
      ],
    },
    {
      title: "开年最大融资诞生！银河通用再融25亿",
      expected: "EN-GALBOT",
      entities: [
        { entity_id: "EN-GENERIC", entity_type: "organization_candidate", canonical_name: "开年最大", verification_status: "candidate" },
        { entity_id: "EN-FRAGMENT", entity_type: "organization_candidate", canonical_name: "加上本次融资银河通用累计已斩", verification_status: "candidate" },
        { entity_id: "EN-GALBOT", entity_type: "organization_candidate", canonical_name: "银河通用", verification_status: "verified" },
      ],
    },
    {
      title: "灵初智能已完成20亿融资",
      expected: "EN-LINGCHU",
      entities: [
        { entity_id: "EN-FRAGMENT", entity_type: "organization_candidate", canonical_name: "灵初智能已" },
        { entity_id: "EN-LINGCHU", entity_type: "organization_candidate", canonical_name: "灵初智能" },
      ],
    },
    {
      title: "穹彻智能完成新一轮融资，锡创投加码人工智能大脑赛道",
      expected: "EN-NOEMATRIX",
      entities: [
        { entity_id: "EN-FRAGMENT", entity_type: "organization_candidate", canonical_name: "锡创动态 | 穹彻智能", verification_status: "candidate" },
        { entity_id: "EN-NOEMATRIX", entity_type: "organization_candidate", canonical_name: "穹彻智能", verification_status: "verified" },
      ],
    },
    {
      title: "让Agent在协作中自进化，清华00后博士获千万元融资",
      expected: "EN-SINGULARITY",
      entities: [
        { entity_id: "EN-FRAGMENT", entity_type: "organization_candidate", canonical_name: "让Agent在协作中自进化", verification_status: "candidate" },
        { entity_id: "EN-SINGULARITY", entity_type: "organization_candidate", canonical_name: "奇点逃逸", verification_status: "verified" },
      ],
      claims: [{
        claim_id: "CL-SINGULARITY",
        subject: "让Agent在协作中自进化",
        source_quote: "近日奇点逃逸完成千万级种子轮融资。",
      }],
    },
  ];
  for (const item of cases) {
    const event = {
      display_title_zh: item.title,
      action: "完成融资",
      object: "本轮融资",
      metrics: ["10亿元"],
      entities: item.entities.map((entity) => entity.entity_id),
      claim_refs: (item.claims || []).map((claim) => claim.claim_id),
    };
    assert.equal(subjectCompanyForEvent(event, item.entities, {}, item.claims || [])?.entity_id, item.expected);
  }
});

test("融资主体可从带英文描述前缀的规范实体名中恢复公司名", () => {
  const entities = [{
    entity_id: "EN-PATHWORK",
    entity_type: "organization_candidate",
    canonical_name: "AI-driven insurtech company Pathwork",
  }];
  const event = {
    display_title_zh: "AI驱动的保险科技公司Pathwork获350万美元种子轮融资",
    action: "获种子轮融资",
    object: "$3.5 million",
    metrics: ["$3.5 million"],
    entities: ["EN-PATHWORK"],
  };
  const company = subjectCompanyForEvent(event, entities);
  assert.equal(company?.entity_id, "EN-PATHWORK");
  assert.equal(company?.canonical_name, "Pathwork");
});

test("descriptive startup prefixes never leak into the Funding Insight company name", () => {
  const company = subjectCompanyForEvent({
    display_title_zh: "Inference startup Infinity raises $15M",
    action: "raises",
    object: "$15M",
    metrics: ["$15M"],
    entities: ["EN-INFINITY"],
  }, [{
    entity_id: "EN-INFINITY",
    entity_type: "organization_candidate",
    canonical_name: "Inference startup Infinity",
  }]);

  assert.equal(company?.canonical_name, "Infinity");
  const normalized = normalizeFundingInsightCard({
    ...validCard(),
    company: {
      ...validCard().company,
      name: "Inference startup Infinity",
      full_name: "Infinity",
    },
  });
  assert.equal(normalized.company.name, "Infinity");
});

test("accepted Chinese descriptive funding subjects recover an application company without a canonical entity", () => {
  const claims = [{
    claim_id: "CL-HIGGSFIELD",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "AI 视频生成平台 Higgsfield",
    object: "4 亿美元，估值达 54 亿美元",
    source_quote: "AI 视频生成平台 Higgsfield 已从投资者手中筹集 4 亿美元，估值达 54 亿美元。",
  }];
  const company = subjectCompanyForEvent({
    display_title_zh: "AI 视频生成平台 Higgsfield 融资 4 亿美元，估值达 54 亿美元",
    action: "融资",
    object: "4 亿美元，估值达 54 亿美元",
    metrics: ["4 亿美元"],
    entities: [],
    claim_refs: ["CL-HIGGSFIELD"],
  }, [], {}, claims);

  assert.equal(company?.canonical_name, "Higgsfield");
  assert.match(company?.entity_id || "", /^FICO-/u);
});

test("funding taxonomy projection preserves an existing application company id", () => {
  for (const names of [new Map(), new Map([["higgsfield", "EN-UNREVIEWED-RAW"]])]) {
    assert.deepEqual(resolveReviewedCompany({
      company: {
        entity_id: "FICO-50b2676afbe30c83",
        name: "Higgsfield Inc.",
        full_name: "Higgsfield Inc.",
      },
    }, new Map(), names), {
      entity_id: "FICO-50b2676afbe30c83",
      company_name: "Higgsfield Inc.",
      resolution: "funding_application_entity",
    });
  }
});

test("company normalization relinks a descriptive entity to the exact full-name entity", () => {
  const normalized = normalizeFundingInsightCard({
    ...validCard(),
    company: {
      ...validCard().company,
      entity_id: "EN-DESCRIPTIVE",
      name: "European AI chip startup Axelera",
      full_name: "Axelera AI",
    },
  }, {
    companies: [{
      id: "EN-AXELERA",
      name: "Axelera AI",
      aliases: [],
      type: "公司/机构",
    }],
  });

  assert.equal(normalized.company.entity_id, "EN-AXELERA");
  assert.equal(normalized.company.name, "Axelera AI");
});

test("融资主体没有强主语信号时保持阻断", () => {
  const entities = [
    { entity_id: "EN-ANTHROPIC", entity_type: "organization_candidate", canonical_name: "Anthropic" },
    { entity_id: "EN-META", entity_type: "organization_candidate", canonical_name: "Meta" },
  ];
  const event = {
    display_title_zh: "获 Anthropic、OpenAI 及 Meta 内部人士支持，Bespoke Labs 融资 4000 万美元",
    action: "获支持",
    object: "$40 million",
    entities: ["EN-ANTHROPIC", "EN-META"],
  };
  assert.equal(subjectCompanyForEvent(event, entities), null);
});

test("DeepSeek 研究结果必须逐项引用已抓取来源原文", () => {
  const source = {
    source_id: "SRC-1",
    body_clean: "Acme raised $20 million led by Northstar Ventures. Acme Agent automates enterprise workflows.",
  };
  const productSource = {
    source_id: "SRC-2",
    body_clean: "Acme Agent automates enterprise workflows.",
  };
  const payload = {
    company: { full_name: "Acme, Inc.", summary: "企业智能代理平台", evidence_refs: evidence() },
    financing: {
      round: "A 轮",
      amount: "$20M",
      evidence_refs: evidence(),
      investors: [{ name: "Northstar Ventures", role: "本轮领投", evidence_refs: evidence() }],
    },
    products: [{ name: "Acme Agent", description: "企业智能代理", evidence_refs: evidence("SRC-2", "Acme Agent automates enterprise workflows.") }],
    customers: [],
    comparisons: [],
    metrics: [],
    analysis: {
      investment_rationale: [],
      capital_judgment: "资金用于扩大企业交付。",
      validated_signals: ["已经形成企业工作流产品"],
      risks: ["交付周期"],
      related_direction_id: "DIR-1",
      taxonomy_version: "TAG-V4.1",
      product_form_id: "enterprise_software_platform",
      market_category_id: "enterprise_applications",
      market_subcategory_id: "productivity_enterprise_workflows",
      market_application_id: "",
      use_case_ids: ["productivity_enterprise_workflows"],
      industry_ids: [],
      target_user_ids: ["business_user"],
      sector: "企业人工智能",
    },
  };
  assert.deepEqual(researchPayloadProblems(payload, [source, productSource], ["DIR-1"]), []);
  payload.financing.investors[0].evidence_refs[0].quote = "source does not contain this";
  assert.ok(researchPayloadProblems(payload, [source, productSource], ["DIR-1"]).includes("investor_1_evidence_1_quote_mismatch"));
});

test("named investors recover an exact financing sentence when the model quote is not verbatim", () => {
  const body = "昆仑元AI宣布完成战略轮融资。本轮融资由长沙景美集成电路设计有限公司独家领投，投资金额人民币5000万元。";
  const payload = {
    financing: {
      evidence_refs: [],
      investors: [{
        name: "长沙景美集成电路设计有限公司",
        role: "本轮独家领投",
        evidence_refs: [{ source_id: "SRC-1", quote: "景美独家领投5000万元" }],
      }],
      other_round_investors: [],
    },
    products: [], customers: [], comparisons: [], metrics: [], quotes: [],
  };
  const sanitized = sanitizeResearchPayload(payload, [{ source_id: "SRC-1", body_clean: body }]);
  assert.deepEqual(sanitized.financing.investors[0].evidence_refs, [{
    source_id: "SRC-1",
    quote: "本轮融资由长沙景美集成电路设计有限公司独家领投，投资金额人民币5000万元。",
  }]);
});

test("company evidence recovers an exact source sentence from the canonical company name", () => {
  const payload = { company: { full_name: "穹彻智能科技有限公司", evidence_refs: [] } };
  ensureNamedCompanyEvidence(payload, { canonical_name: "穹彻智能" }, [{
    source_id: "SRC-1",
    body_clean: "锡创动态。穹彻智能完成新一轮融资，专注具身智能大脑研发。",
  }]);
  assert.deepEqual(payload.company.evidence_refs, [{
    source_id: "SRC-1",
    quote: "穹彻智能完成新一轮融资，专注具身智能大脑研发。",
  }]);
});

test("optional controlled taxonomy arrays discard unknown model values", () => {
  const payload = {
    financing: { investors: [], other_round_investors: [] },
    products: [], customers: [], comparisons: [], metrics: [], quotes: [],
    analysis: {
      use_case_ids: ["physical_automation", "invented_use_case"],
      industry_ids: ["retail_ecommerce", "robotics"],
      target_user_ids: ["consumer", "home_owner"],
      investment_rationale: [],
    },
  };
  const sanitized = sanitizeResearchPayload(payload, []);
  assert.deepEqual(sanitized.analysis.use_case_ids, ["physical_automation"]);
  assert.deepEqual(sanitized.analysis.industry_ids, ["retail_ecommerce"]);
  assert.deepEqual(sanitized.analysis.target_user_ids, ["consumer"]);
});

test("infrastructure application IDs restore their unique parent subcategory", () => {
  const payload = {
    financing: { investors: [], other_round_investors: [] },
    products: [], customers: [], comparisons: [], metrics: [], quotes: [],
    analysis: {
      market_category_id: "infrastructure_compute",
      market_subcategory_id: "hardware_computing",
      market_application_id: "models",
      use_case_ids: [], industry_ids: [], target_user_ids: [], investment_rationale: [],
    },
  };
  const sanitized = sanitizeResearchPayload(payload, []);
  assert.equal(sanitized.analysis.market_subcategory_id, "development_deployment");
  assert.equal(sanitized.analysis.market_application_id, "models");
});

test("DeepSeek 可用未披露状态表达只有泛称、没有具体名称的投资方", () => {
  const fundingSource = {
    source_id: "SRC-1",
    body_clean: "丘脑智能已完成数千万元种子轮融资，投资方包括深圳一线基金和产业资本。",
  };
  const productSource = {
    source_id: "SRC-2",
    body_clean: "丘脑智能研发面向工业场景的人工智能产品。",
  };
  const payload = {
    company: { full_name: "丘脑智能", summary: "面向工业场景的人工智能公司", evidence_refs: evidence("SRC-2", productSource.body_clean) },
    financing: {
      round: "种子轮",
      amount: "数千万元",
      investor_disclosure_status: "not_disclosed",
      evidence_refs: evidence("SRC-1", fundingSource.body_clean),
      investors: [],
    },
    products: [{ name: "丘脑智能工业 AI", description: "面向工业场景的人工智能产品", evidence_refs: evidence("SRC-2", productSource.body_clean) }],
    customers: [], comparisons: [], metrics: [],
    analysis: {
      investment_rationale: [],
      capital_judgment: "资本押注工业人工智能产品的研发与交付能力。",
      validated_signals: ["已完成种子轮融资"],
      risks: ["具体投资机构未披露"],
      related_direction_id: "",
      taxonomy_version: "TAG-V4.1",
      product_form_id: "end_user_application",
      market_category_id: "industry_applications",
      market_subcategory_id: "industrials",
      market_application_id: "",
      use_case_ids: ["physical_automation"],
      industry_ids: ["manufacturing"],
      target_user_ids: ["business_user"],
      sector: "工业人工智能",
    },
  };
  assert.deepEqual(researchPayloadProblems(payload, [fundingSource, productSource], []), []);
});

test("机构投资理由必须来自本轮投资方并保留原文证据", () => {
  const source = {
    source_id: "SRC-1",
    body_clean: "The round was led by Northstar Ventures. Northstar partner Ada Lee said: The team has turned a difficult workflow into measurable customer outcomes.",
  };
  const productSource = {
    source_id: "SRC-2",
    body_clean: "Acme Agent automates enterprise workflows.",
  };
  const payload = {
    company: { full_name: "Acme, Inc.", summary: "企业智能代理平台", evidence_refs: evidence("SRC-1", source.body_clean) },
    financing: {
      round: "A 轮",
      amount: "$20M",
      evidence_refs: evidence("SRC-1", source.body_clean),
      investors: [{ name: "Northstar Ventures", role: "本轮领投", evidence_refs: evidence("SRC-1", source.body_clean) }],
    },
    products: [{ name: "Acme Agent", description: "企业智能代理", evidence_refs: evidence("SRC-2", productSource.body_clean) }],
    customers: [],
    comparisons: [],
    metrics: [],
    analysis: {
      investment_rationale: [{
        institution: "Northstar Ventures",
        speaker: "Ada Lee",
        speaker_role: "合伙人",
        rationale: "团队已把复杂工作流转化为可量化客户结果。",
        quote: "The team has turned a difficult workflow into measurable customer outcomes.",
        evidence_refs: evidence("SRC-1", source.body_clean),
      }],
      capital_judgment: "资金押注可量化的企业交付结果。",
      validated_signals: ["已有工作流产品"],
      risks: ["交付周期仍待规模化验证"],
      related_direction_id: "DIR-1",
      taxonomy_version: "TAG-V4.1",
      product_form_id: "enterprise_software_platform",
      market_category_id: "enterprise_applications",
      market_subcategory_id: "productivity_enterprise_workflows",
      market_application_id: "",
      use_case_ids: ["productivity_enterprise_workflows"],
      industry_ids: [],
      target_user_ids: ["business_user"],
      sector: "企业人工智能",
    },
  };
  assert.deepEqual(researchPayloadProblems(payload, [source, productSource], ["DIR-1"]), []);
  payload.analysis.investment_rationale[0].institution = "Unknown Fund";
  assert.ok(researchPayloadProblems(payload, [source, productSource], ["DIR-1"])
    .includes("investment_rationale_1_institution_not_in_round"));
});

test("机构投资理由缺少可核验的公开发言人归属时不得保留或通过", () => {
  const source = {
    source_id: "SRC-1",
    body_clean: "A media analyst said: The team has turned a difficult workflow into measurable customer outcomes.",
  };
  const payload = {
    financing: {
      investors: [{ name: "Northstar Ventures", role: "本轮领投", evidence_refs: evidence("SRC-1", source.body_clean) }],
    },
    analysis: {
      investment_rationale: [{
        institution: "Northstar Ventures",
        speaker: "",
        speaker_role: "",
        rationale: "团队已把复杂工作流转化为可量化客户结果。",
        quote: "The team has turned a difficult workflow into measurable customer outcomes.",
        evidence_refs: evidence("SRC-1", source.body_clean),
      }],
    },
  };
  assert.deepEqual(sanitizeResearchPayload(payload, [source]).analysis.investment_rationale, []);
  assert.ok(researchPayloadProblems(payload, [source], []).includes("investment_rationale_1_speaker_missing"));
  assert.ok(researchPayloadProblems(payload, [source], []).includes("investment_rationale_1_speaker_role_missing"));
  payload.analysis.investment_rationale[0].speaker = "Jane Street";
  payload.analysis.investment_rationale[0].speaker_role = "投资机构";
  assert.ok(researchPayloadProblems(payload, [source], []).includes("investment_rationale_1_speaker_not_attributed"));
});

test("可选研究数组中的不完整条目在硬门禁前被删除", () => {
  const source = {
    source_id: "SRC-1",
    body_clean: "Northstar invested in Acme. Acme Agent automates enterprise workflows. Peer serves developers. Revenue grew 50%.",
  };
  const payload = sanitizeResearchPayload({
    company: {
      founders: [{ name: "", role: "", evidence_refs: evidence("SRC-1", "Northstar invested in Acme.") }],
    },
    financing: {
      investors: [{
        name: "Northstar",
        role: "本轮领投",
        evidence_refs: evidence("SRC-1", "Northstar invested in Acme."),
      }],
    },
    customers: [
      { name: "", evidence_refs: evidence("SRC-1", "Acme Agent automates enterprise workflows.") },
      { name: "Customer", use_case: "Automates enterprise workflows", evidence_refs: evidence("SRC-1", "Acme Agent automates enterprise workflows.") },
    ],
    comparisons: [
      { name: "Peer", product: "", scenario: "", evidence_refs: evidence("SRC-1", "Acme Agent automates enterprise workflows.") },
      { name: "Peer", product: "Developer platform", scenario: "Coding", evidence_refs: evidence("SRC-1", "Peer serves developers.") },
    ],
    metrics: [
      { label: "", evidence_refs: evidence("SRC-1", "Acme Agent automates enterprise workflows.") },
      { label: "Revenue growth", value: "50%", evidence_refs: evidence("SRC-1", "Revenue grew 50%.") },
    ],
    quotes: [{ speaker: "", quote: "", evidence_refs: evidence("SRC-1", "Northstar invested in Acme.") }],
    analysis: {
      investment_rationale: [{
        institution: "Not In Round",
        rationale: "不属于本轮投资方",
        quote: "Northstar invested in Acme.",
        evidence_refs: evidence("SRC-1", "Northstar invested in Acme."),
      }],
    },
  }, [source]);
  assert.deepEqual(payload.company.founders, []);
  assert.deepEqual(payload.customers, []);
  assert.deepEqual(payload.comparisons, []);
  assert.deepEqual(payload.metrics, []);
  assert.deepEqual(payload.quotes, []);
  assert.deepEqual(payload.analysis.investment_rationale, []);
});

test("同一公司同轮次同金额的重复融资事件只投影为一张前台卡", () => {
  const older = validCard();
  older.triggered_by_event_id = "EV-PAPER-OLD";
  older.financing.round = "Series A";
  older.financing.amount = "$34 million";
  older.financing.announced_at = "2026-07-23";
  older.published_at = "2026-07-25T08:00:00.000Z";
  const newer = structuredClone(older);
  newer.triggered_by_event_id = "EV-PAPER-NEW";
  newer.financing.round = "A 轮";
  newer.financing.amount = "3400 万美元";
  newer.financing.announced_at = "2026-07-24";
  newer.published_at = "2026-07-26T08:00:00.000Z";
  assert.deepEqual(
    dedupeFundingRounds([older, newer]).map((card) => card.triggered_by_event_id),
    ["EV-PAPER-NEW"],
  );
});

test("同一公司相隔较久的同名同额轮次保持为不同融资事件", () => {
  const first = validCard();
  first.financing.announced_at = "2026-01-10";
  const later = structuredClone(first);
  later.triggered_by_event_id = "EV-LATER";
  later.financing.announced_at = "2026-07-10";
  assert.equal(aggregateFundingRoundCards([first, later]).length, 2);
});

test("错误共用规范实体 ID 的不同融资公司在应用层被隔离", () => {
  const gradium = validCard();
  gradium.company = { ...gradium.company, entity_id: "EN-NVIDIA", name: "NVIDIA", full_name: "Gradium" };
  gradium.funding_history = [
    { event_id: gradium.triggered_by_event_id },
    { event_id: "EV-UNRELATED-NVIDIA" },
  ];
  const upscale = structuredClone(gradium);
  upscale.triggered_by_event_id = "EV-UPSCALE";
  upscale.company.full_name = "Upscale AI";
  upscale.funding_history = [
    { event_id: upscale.triggered_by_event_id },
    { event_id: "EV-UNRELATED-NVIDIA" },
  ];
  const cards = enrichFundingHistory(aggregateFundingRoundCards([gradium, upscale], {
    companies: [{ id: "EN-NVIDIA", name: "NVIDIA", type: "公司/机构" }],
  }));
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((card) => card.company.name).sort(), ["Gradium", "Upscale AI"]);
  assert.equal(new Set(cards.map((card) => card.company.application_entity_id)).size, 2);
  assert.ok(cards.every((card) => card.company.entity_id === "EN-NVIDIA"));
  assert.ok(cards.every((card) => card.company.canonical_entity_consistent === false));
  assert.ok(cards.every((card) => card.historical_rounds.length === 1));
  assert.deepEqual(
    cards.map((card) => card.funding_history.map((item) => item.event_id)),
    [[gradium.triggered_by_event_id], ["EV-UPSCALE"]],
  );
});

test("重复披露冲突时累计融资保留同币种较完整的最高来源披露", () => {
  const complete = validCard();
  complete.financing.total_raised = "$800M";
  complete.published_at = "2026-07-01T00:00:00Z";
  const newer = structuredClone(complete);
  newer.triggered_by_event_id = "EV-NEWER";
  newer.financing.total_raised = "$700M";
  newer.published_at = "2026-08-01T00:00:00Z";
  const [card] = enrichFundingHistory(aggregateFundingRoundCards([complete, newer]));
  assert.equal(card.financing.cumulative_amount.normalized.value, 800000000);
  assert.equal(card.financing.cumulative_amount.original, "$800M");
});

test("同一公司与规范轮次聚合为一张卡并保留全部事件和研究信息", () => {
  const older = validCard();
  older.triggered_by_event_id = "EV-OLD";
  older.financing.round = "Series A";
  older.customers = [{
    name: "Customer One",
    industry: "金融",
    use_case: "用于客户支持",
    evidence_refs: evidence(),
  }];
  const newer = structuredClone(older);
  newer.triggered_by_event_id = "EV-NEW";
  newer.financing.round = "A 轮";
  newer.published_at = "2026-07-27T08:00:00.000Z";
  newer.customers = [];
  newer.products.push({
    name: "Acme Studio",
    description: "企业工作流设计工具",
    evidence_refs: evidence("SRC-2", "Acme Agent automates enterprise workflows."),
  });
  const cards = aggregateFundingRoundCards([older, newer]);
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].source_event_ids, ["EV-NEW", "EV-OLD"]);
  assert.equal(cards[0].aggregation.event_count, 2);
  assert.deepEqual(cards[0].customers.map((item) => item.name), ["Customer One"]);
  assert.deepEqual(cards[0].products.map((item) => item.name).sort(), ["Acme Agent", "Acme Studio"]);
});

test("经审核的公司别名合并会让同一融资轮次跨实体 ID 聚合", () => {
  const branded = validCard();
  branded.company.entity_id = "EN-aligned-brand";
  branded.company.name = "Aligned";
  branded.triggered_by_event_id = "EV-aligned-brand";
  const legal = validCard();
  legal.funding_insight_id = "FI-aligned-legal";
  legal.company.entity_id = "EN-aligned-legal";
  legal.company.name = "Team Aligned Inc.";
  legal.triggered_by_event_id = "EV-aligned-legal";
  const identityReview = {
    decisions: [
      {
        entity_id: "EN-aligned-brand",
        current: { name: "Aligned", catalog_type: "company" },
        canonical: { catalog_type: "company", name: "Aligned" },
        action: "correct",
        merge_into_entity_id: "",
        review_status: "accepted",
        evidence: { source_url: "https://aligned.example/terms", quote: "Team Aligned, Inc. (Aligned)" },
        rationale: "瀹樻柟鏉℃纭鍝佺墝涓庢硶寰嬪疄浣撱€?",
      },
      {
        entity_id: "EN-aligned-legal",
        current: { name: "Team Aligned Inc.", catalog_type: "company" },
        canonical: { catalog_type: "company", name: "Aligned" },
        action: "merge",
        merge_into_entity_id: "EN-aligned-brand",
        review_status: "accepted",
        evidence: { source_url: "https://aligned.example/terms", quote: "Team Aligned, Inc. (Aligned)" },
        rationale: "瀹樻柟鏉℃纭涓轰竴瀹跺叕鍙搞€?",
      },
    ],
  };
  const cards = aggregateFundingRoundCards([branded, legal], {}, {}, identityReview);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].company.entity_id, "EN-aligned-brand");
  assert.equal(cards[0].company.name, "Aligned");
  assert.deepEqual(cards[0].source_event_ids.sort(), ["EV-aligned-brand", "EV-aligned-legal"]);
});

test("经审核的公司名称可将历史应用身份对齐到新出现的规范实体", () => {
  const card = validCard();
  card.company.entity_id = "FICO-higgsfield";
  card.company.name = "Higgsfield Inc.";
  card.company.full_name = "Higgsfield Inc.";
  const identityReview = {
    decisions: [{
      decision_id: "FICID-HIGGSFIELD",
      entity_id: "FICO-higgsfield",
      application_entity_id: "EN-higgsfield",
      current: { name: "Higgsfield Inc.", catalog_type: "company" },
      match_names: ["Higgsfield", "Higgsfield Inc."],
      action: "correct",
      merge_into_entity_id: "",
      canonical: { name: "Higgsfield", catalog_type: "company" },
      review_status: "accepted",
      evidence: { source_url: "https://example.com/higgsfield", quote: "Higgsfield Inc. is a company" },
      rationale: "reviewed exact company identity",
    }],
  };
  const normalized = normalizeFundingInsightCard(card, {}, {}, identityReview);
  assert.equal(normalized.company.entity_id, "EN-higgsfield");
  assert.equal(normalized.company.application_entity_id, "EN-higgsfield");
  assert.equal(normalized.company.canonical_entity_consistent, true);
  assert.equal(acceptedFundingCompanyIdentityDecisions(identityReview).get("FICO-higgsfield"), undefined);
  assert.equal(acceptedFundingCompanyIdentityForCard(identityReview, card.company).id, "EN-higgsfield");
});

test("company identity decisions require evidence and an accepted merge target", () => {
  const invalidEvidence = {
    decisions: [{
      entity_id: "EN-aligned-brand",
      current: { name: "Aligned", catalog_type: "company" },
      canonical: { name: "Aligned", catalog_type: "company" },
      action: "correct",
      merge_into_entity_id: "",
      review_status: "accepted",
      evidence: {},
      rationale: "",
    }],
  };
  assert.throws(
    () => aggregateFundingRoundCards([validCard()], {}, {}, invalidEvidence),
    /missing evidence or rationale/u,
  );

  const missingTarget = structuredClone(invalidEvidence);
  missingTarget.decisions[0] = {
    ...missingTarget.decisions[0],
    entity_id: "EN-aligned-legal",
    current: { name: "Team Aligned Inc.", catalog_type: "company" },
    canonical: { name: "Aligned", catalog_type: "company" },
    action: "merge",
    merge_into_entity_id: "EN-aligned-brand",
    evidence: { source_url: "https://aligned.example/terms", quote: "Team Aligned, Inc. (Aligned)" },
    rationale: "瀹樻柟鏉℃纭涓轰竴瀹跺叕鍙搞€?",
  };
  assert.throws(
    () => aggregateFundingRoundCards([validCard()], {}, {}, missingTarget),
    /merge target is not accepted/u,
  );
});

test("未披露和多轮融资也严格按公司与规范轮次聚合", () => {
  for (const round of ["未披露", "Seed and Series A"]) {
    const older = validCard();
    older.triggered_by_event_id = `EV-OLD-${round}`;
    older.financing.round = round;
    const newer = structuredClone(older);
    newer.triggered_by_event_id = `EV-NEW-${round}`;
    newer.published_at = "2026-07-27T08:00:00.000Z";
    const cards = aggregateFundingRoundCards([older, newer]);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].source_event_ids.length, 2);
  }
});

test("模型漏填融资引用时只允许回填已验收的规范 Claim 原文", () => {
  const payload = { financing: { evidence_refs: [] } };
  const source = {
    source_id: "FISRC-1",
    raw_id: "RAW-1",
    body_clean: "Acme raises $20M in Series A funding.",
  };
  ensureCanonicalFundingEvidence(payload, {
    claims: [{
      claim_id: "CL-1",
      raw_id: "RAW-1",
      claim_type: "funding",
      source_quote: "Acme raises $20M in Series A funding.",
      verification_status: "accepted",
    }],
  }, { claim_refs: ["CL-1"] }, [source]);
  assert.deepEqual(payload.financing.evidence_refs, [{
    source_id: "FISRC-1",
    quote: "Acme raises $20M in Series A funding.",
  }]);
});

test("历史融资回填为重复 CanonicalEvent 选择证据最完整的唯一归属批次", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesight-funding-history-"));
  try {
    const dataRoot = path.join(tempRoot, "01-SiteV2/content/11-databases/data-center-v4");
    const event = {
      event_id: "EV-DUPLICATE",
      event_type: "funding",
      publication_status: "verified",
      display_title_zh: "Acme 完成 A 轮融资",
      source_refs: ["SA-1"],
      claim_refs: ["CL-1"],
      missing_fields: ["investors"],
    };
    fs.mkdirSync(path.join(dataRoot, "2026-07-01"), { recursive: true });
    fs.mkdirSync(path.join(dataRoot, "2026-07-02"), { recursive: true });
    fs.writeFileSync(
      path.join(dataRoot, "2026-07-01/canonical-events.json"),
      JSON.stringify([event]),
    );
    fs.writeFileSync(
      path.join(dataRoot, "2026-07-02/canonical-events.json"),
      JSON.stringify([{
        ...event,
        source_refs: ["SA-1", "SA-2"],
        claim_refs: ["CL-1", "CL-2"],
        missing_fields: [],
      }]),
    );
    const selection = selectHistoricalFundingEvents(tempRoot, {
      from: "2026-07-01",
      to: "2026-07-02",
    });
    assert.equal(selection.occurrence_count, 2);
    assert.equal(selection.unique_event_count, 1);
    assert.equal(selection.duplicate_occurrences_removed, 1);
    assert.equal(selection.owners[0].owner_date, "2026-07-02");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("前台构建只发布通过门禁的卡片并生成双向链接", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesight-funding-insight-"));
  try {
    const bundleDir = path.join(tempRoot, "01-SiteV2/content/12-applications/funding-insights");
    const dataDir = path.join(tempRoot, "01-SiteV2/site/data");
    const entityIndexDir = path.join(dataDir, "data-center-v4/indexes");
    const productDir = path.join(tempRoot, "agent-workflow/product");
    fs.mkdirSync(bundleDir, { recursive: true });
    fs.mkdirSync(entityIndexDir, { recursive: true });
    fs.mkdirSync(productDir, { recursive: true });
    const blocked = validCard();
    const publicCandidate = validCard();
    publicCandidate.as_of_date = "2026-10-03";
    blocked.funding_insight_id = "FI-2";
    blocked.triggered_by_event_id = "EV-2";
    blocked.financing.investors = [];
    fs.writeFileSync(path.join(bundleDir, "2026-07-26.json"), JSON.stringify({
      meta: { date: "2026-07-26", generated_at: "2026-07-26T09:00:00.000Z" },
      cards: [publicCandidate, blocked],
      queue: [],
    }));
    fs.writeFileSync(path.join(dataDir, "opportunity-evidence-v2.json"), JSON.stringify({
      directionCards: [{ id: "DIR-1", title: "企业智能代理的可重复交付" }],
    }));
    fs.writeFileSync(path.join(entityIndexDir, "entities.json"), JSON.stringify({
      companies: [{ id: "EN-1" }],
      products: [],
      people: [],
    }));
    fs.writeFileSync(path.join(productDir, "tag-taxonomy-v4.json"), JSON.stringify({
      facets: [
        {
          id: "product_form",
          values: [{ id: "enterprise_software_platform", name: "企业软件平台", status: "active" }],
        },
        {
          id: "ai_market_category",
          values: [{ id: "enterprise_applications", name: "企业级应用", status: "active" }],
        },
        {
          id: "ai_market_subcategory",
          values: [{ id: "productivity_enterprise_workflows", name: "生产力与企业工作流", status: "active" }],
        },
        {
          id: "ai_market_application",
          values: [{ id: "models", name: "模型", status: "active" }],
        },
      ],
    }));
    const data = buildFundingInsightsFrontstage(tempRoot);
    const rebuilt = buildFundingInsightsFrontstage(tempRoot);
    assert.equal(data.cards.length, 1);
    assert.equal(data.meta.site_version, "SITE-V4.6.1-research-retirement");
    assert.equal(data.meta.generated_at, "2026-07-26T09:00:00.000Z");
    assert.equal(rebuilt.meta.generated_at, data.meta.generated_at);
    assert.equal(data.cards[0].financing.investors[0].name, "Northstar Ventures");
    assert.deepEqual(data.cards[0].product_form, {
      dimension: "product_form",
      id: "enterprise_software_platform",
      name: "企业软件平台",
      method: "card_explicit",
      decision_id: "",
    });
    assert.deepEqual(data.cards[0].market_category, {
      dimension: "ai_market_category",
      id: "enterprise_applications",
      name: "企业级应用",
      method: "card_explicit",
      decision_id: "",
    });
    assert.deepEqual(data.filters.market_categories, [{
      dimension: "ai_market_category",
      id: "enterprise_applications",
      name: "企业级应用",
    }]);
    assert.deepEqual(data.filters.product_forms, [{
      dimension: "product_form",
      id: "enterprise_software_platform",
      name: "企业软件平台",
    }]);
    assert.match(data.cards[0].links.company, /detail=entity&id=EN-1/u);
    assert.match(data.cards[0].links.relation_map, /view=relations&entity=EN-1/u);
    assert.equal(data.cards[0].analysis.related_direction.title, "企业智能代理的可重复交付");
    const decisionsFile = path.join(tempRoot, "01-SiteV2/content/12-applications/financing-taxonomy/decisions.json");
    fs.mkdirSync(path.dirname(decisionsFile), { recursive: true });
    const input = classificationInput(publicCandidate);
    fs.writeFileSync(decisionsFile, JSON.stringify({ decisions: { [input.id]: { scope: "review", input_hash: input.input_hash } } }));
    assert.equal(buildFundingInsightsFrontstage(tempRoot, { publicScope: true }).cards.length, 0);
    fs.writeFileSync(decisionsFile, JSON.stringify({ decisions: { [input.id]: { scope: "included", input_hash: "stale" } } }));
    assert.equal(buildFundingInsightsFrontstage(tempRoot, { publicScope: true }).cards.length, 0);
    fs.writeFileSync(decisionsFile, JSON.stringify({ decisions: { [input.id]: { scope: "included", input_hash: input.input_hash } } }));
    assert.equal(buildFundingInsightsFrontstage(tempRoot, { publicScope: true }).cards.length, 1);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("旧融资透视页面跳转到独立融资站且保留旧前台资产的回归覆盖", () => {
  const html = fs.readFileSync(path.join(root, "01-SiteV2/site/funding-insights.html"), "utf8");
  const script = fs.readFileSync(path.join(root, "01-SiteV2/site/assets/funding-insights.js"), "utf8");
  const styles = fs.readFileSync(path.join(root, "01-SiteV2/site/assets/funding-insights.css"), "utf8");
  assert.match(html, /url=https:\/\/www\.zkdlj\.vip\/#home/u);
  assert.match(html, /location\.replace\("https:\/\/www\.zkdlj\.vip\/#home"\)/u);
  assert.doesNotMatch(html, /dc-sidebar|fi-controls|funding-insights\.js/u);
  assert.match(script, /fillSelect\("market_category", data\.filters\?\.market_categories \|\| \[\]\)/u);
  assert.match(script, /card\.market_category\?\.id === marketCategory/u);
  assert.match(script, /收录于 \$\{escapeHtml\(card\.as_of_date/u);
  assert.match(script, /融资 \$\{escapeHtml\(card\.financing\?\.announced_at[\s\S]*· 收录/u);
  const cardTemplate = script.slice(
    script.indexOf('<article class="fi-card">'),
    script.indexOf('list.querySelectorAll("[data-open-id]")'),
  );
  assert.match(cardTemplate, /card\.company\?\.name[\s\S]*fi-card-round[\s\S]*<span>产品<\/span>[\s\S]*本轮融资[\s\S]*投资方[\s\S]*查看完整融资透视/u);
  const detailTemplate = script.slice(
    script.indexOf('<div class="fi-detail">'),
    script.indexOf("function openDetail"),
  );
  assert.match(detailTemplate, /fi-detail-hero[\s\S]*创始团队[\s\S]*本轮融资[\s\S]*投资逻辑[\s\S]*机构公开理由/u);
  assert.match(script, /other_round_investors/u);
  assert.match(detailTemplate, /历史或轮次未明[\s\S]*不计入本轮/u);
  assert.match(script, /investment_thesis[\s\S]*evidence_signals[\s\S]*institutional_rationale_status/u);
  assert.match(script, /customer_research[\s\S]*searched_source_count/u);
  assert.match(script, /amount_normalized\?\.currency !== "CNY"[\s\S]*amount_original/u);
  assert.match(detailTemplate, /<h3>产品<\/h3>[\s\S]*<h3>目标客户<\/h3>[\s\S]*<h3>客户案例<\/h3>[\s\S]*<h3>关键数据<\/h3>/u);
  assert.match(detailTemplate, /产品 \/ 方案[\s\S]*应用场景[\s\S]*目标客户[\s\S]*融资[\s\S]*已证实差异/u);
  assert.doesNotMatch(detailTemplate, /尚待验证问题|产品与买方|客户与关键数据/u);
  assert.match(styles, /\.fi-list\s*\{[\s\S]*grid-template-columns:\s*repeat\(2,/u);
  assert.match(styles, /\.fi-detail-hero\s*\{[\s\S]*grid-template-columns:/u);
  assert.doesNotMatch(styles, /\.fi-fact-grid/u);
  const detailStyles = styles.slice(styles.indexOf(".fi-dialog {"));
  assert.match(detailStyles, /\.fi-detail h2\s*\{[\s\S]*--gl-type-detail-title-size[\s\S]*--gl-type-detail-title-line/u);
  assert.match(detailStyles, /\.fi-detail-deck\s*\{[\s\S]*--gl-type-detail-deck-size[\s\S]*--gl-type-detail-deck-line/u);
  assert.match(detailStyles, /\.fi-section h3\s*\{[\s\S]*--gl-type-detail-h2-size[\s\S]*--gl-type-detail-h2-line/u);
  assert.match(detailStyles, /\.fi-product p\s*\{[\s\S]*--gl-type-detail-body-size[\s\S]*--gl-type-detail-body-line/u);
  assert.doesNotMatch(detailStyles, /font-size:\s*(?:10|11)px|font-weight:\s*(?:650|700)/u);
});

test("融资透视产品方向使用受控应用层分类，不把自由文本赛道当作 TAG-V4 标签", () => {
  const chip = validCard();
  chip.analysis.product_form_id = "chip_accelerator";
  chip.analysis.sector = "AI 推理芯片 / 半导体硬件";
  assert.equal(fundingProductFormId(chip), "chip_accelerator");
  delete chip.analysis.product_form_id;
  assert.throws(() => fundingProductFormId(chip), /missing explicit product_form_id/u);
});

test("融资透视主产品形态必须来自源卡显式判断，缺失时前台失败关闭", () => {
  const card = validCard();
  card.analysis.product_form_id = "ai_infrastructure_software";
  assert.deepEqual(fundingProductFormDecision(card), {
    id: "ai_infrastructure_software",
    method: "card_explicit",
    decision_id: "",
  });

  delete card.analysis.product_form_id;
  assert.throws(() => fundingProductFormDecision(card), /missing explicit product_form_id/u);
});

test("融资透视市场母分类必须来自源卡显式判断，缺失时前台失败关闭", () => {
  const card = validCard();
  assert.deepEqual(fundingMarketCategoryDecision(card), {
    id: "enterprise_applications",
    method: "card_explicit",
    decision_id: "",
  });
  delete card.analysis.market_category_id;
  assert.throws(() => fundingMarketCategoryDecision(card), /missing explicit market_category_id/u);
});

test("全部历史融资事件都有 CB 2026 层级与产品形态复核决定", () => {
  const ledger = JSON.parse(fs.readFileSync(
    path.join(root, "01-SiteV2/content/12-applications/funding-insights/taxonomy-decisions-v4-1.json"),
    "utf8",
  ));
  const decisions = new Map(ledger.decisions.map((decision) => [decision.event_id, decision]));
  assert.equal(ledger.meta.taxonomy_version, "TAG-V4.1");
  assert.equal(ledger.decisions.length, ledger.meta.decision_count);
  assert.ok(ledger.decisions.length >= 220);
  assert.equal(decisions.get("EV-20d762872664fddb").market_category_id, "infrastructure_compute");
  assert.equal(decisions.get("EV-cded77b1de2db61a").product_form_id, "model");
  assert.equal(decisions.get("EV-6e516b6e68def9cf").product_form_id, "compute_cloud_service");
  assert.equal(decisions.get("EV-bffc68e7bb4d598b").market_category_id, "industry_applications");
});

test("reviewed repost links merge a later publication into the original financing date", async () => {
  const { aggregateFundingRoundCards } = await import("../../../01-SiteV2/site/scripts/build-funding-insights-frontstage.mjs");
  const first = validCard();
  first.triggered_by_event_id = "EV-january";
  first.source_event_ids = ["EV-january"];
  first.financing.announced_at = "2026-01-12";
  const repost = structuredClone(first);
  repost.triggered_by_event_id = "EV-september";
  repost.source_event_ids = ["EV-september", "EV-january"];
  repost.financing.announced_at = "2026-09-12";
  const grouped = aggregateFundingRoundCards([first, repost]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].financing.announced_at, "2026-01-12");
  assert.deepEqual(new Set(grouped[0].source_event_ids), new Set(["EV-january", "EV-september"]));
  assert.equal(repost.financing.announced_at, "2026-09-12");
});

test("explicit same-disclosure links join legal-name and rounded-amount variants only after review", async () => {
  const { aggregateFundingRoundCards } = await import("../../../01-SiteV2/site/scripts/build-funding-insights-frontstage.mjs");
  const first = validCard();
  first.triggered_by_event_id = "EV-brand";
  first.source_event_ids = ["EV-brand"];
  first.financing.announced_at = "2026-04-16";
  first.financing.amount = "4.55亿美元";
  const variant = structuredClone(first);
  variant.triggered_by_event_id = "EV-legal";
  variant.source_event_ids = ["EV-legal"];
  variant.company.name = "测试融资有限公司";
  variant.company.entity_id = "EN-other";
  variant.financing.amount = "超4.5亿美元";
  variant.financing.announced_at = "2026-04-17";
  assert.equal(aggregateFundingRoundCards([first, variant]).length, 2);
  variant.source_event_ids.push("EV-brand");
  const sameDate = structuredClone(first);
  sameDate.triggered_by_event_id = "EV-same-date";
  sameDate.source_event_ids = ["EV-same-date"];
  const result = aggregateFundingRoundCards([first, variant, sameDate]);
  assert.equal(result.length, 1);
  assert.equal(result[0].financing.disclosures.length, 3);
  assert.equal(result[0].financing.announced_at, "2026-04-16");
  assert.equal(first.financing.amount, "4.55亿美元");
});

test("canonical funding proceeds preserve source qualifiers instead of metric precision", () => {
  for (const [quote, expected] of [
    ["讯兔科技正式完成超3亿元人民币B轮融资。", "lower_bound"],
    ["公司完成近3亿元人民币B轮融资。", "approximate"],
    ["公司完成3亿元人民币B轮融资。", "exact"],
  ]) {
    const event = { claim_refs: ["CL-amount"], metrics: ["3亿元人民币"] };
    const claims = [{ claim_id: "CL-amount", claim_type: "funding", verification_status: "accepted", source_quote: quote }];
    const amount = normalizeFundingAmount(canonicalFundingEventAmount(event, claims));
    assert.equal(amount.value, 300000000);
    assert.equal(amount.status, expected);
  }
});

test("incremental funding reuse does not swallow an additional investment with the same company and round", () => {
  const folder = path.join(root, "01-SiteV2/content/11-databases/data-center-v4/2026-09-18");
  const realEvent = JSON.parse(fs.readFileSync(path.join(folder, "canonical-events.json"), "utf8"))
    .find((item) => item.event_id === "EV-ed8323204ab69697");
  const claims = JSON.parse(fs.readFileSync(path.join(folder, "claims.json"), "utf8"));
  assert.equal(normalizeFundingAmount(canonicalFundingEventAmount(realEvent, claims)).value, 53000000,
    "current incremental proceeds must not come from the founder's previous startup's $50M seed round");
  const event = { event_id: "EV-new", object: "$53 million", metrics: ["$53 million"], disclosed_at: "2026-09-16" };
  const old = { triggered_by_event_id: "EV-old", aggregation: { key: "EN-HANG|seed" },
    financing: { amount: "$32 million", announced_at: "2026-06-24" } };
  const select = (card) => selectFundingEventsForGeneration([event], { publishedCards: [card],
    eventAggregationKey: () => "EN-HANG|seed", publishedCardMatchesEvent: sameFundingDisclosureForReuse });
  assert.equal(select(old).pending.length, 1);
  assert.equal(select({ ...old, financing: { amount: "$53M", announced_at: "2026-09-17" } }).deduplicated.length, 1);
  assert.equal(select({ ...old, financing: { amount: "$53M", announced_at: "2026-06-24" } }).pending.length, 1);
  assert.equal(select({ ...old, financing: { amount: "$53M", announced_at: "" } }).pending.length, 1);
  assert.equal(select({ ...old, source_event_ids: [event.event_id] }).deduplicated.length, 1);
});

test("accepted appositive funding sentence resolves the recipient, not the founder's previous employer", () => {
  const entities = [
    { entity_id: "EN-HANG", entity_type: "organization_candidate", canonical_name: "Hang Ten Systems" },
    { entity_id: "EN-SOFTBANK", entity_type: "organization_candidate", canonical_name: "SoftBank", verification_status: "verified" },
  ];
  const claim = { claim_id: "CL-HANG", claim_type: "funding", verification_status: "accepted",
    subject: "Former Infosys chief's AI startup", object: "another $53M",
    source_quote: "Hang Ten Systems , an AI startup founded by former Infosys CEO Vishal Sikka just four months ago, has expanded its seed funding by another $53 million." };
  const event = { event_type: "funding", entities: entities.map((entity) => entity.entity_id), claim_refs: [claim.claim_id],
    action: "nabs", object: "another $53M", metrics: ["$53M"], display_title_zh: "前印孚瑟斯首席执行官的AI初创公司再获5300万美元" };
  assert.equal(subjectCompanyForEvent(event, entities, {}, [claim])?.entity_id, "EN-HANG");
  assert.notEqual(subjectCompanyForEvent(event, entities, {}, [{ ...claim, verification_status: "pending" }])?.entity_id, "EN-HANG");
  assert.notEqual(subjectCompanyForEvent(event, entities, {}, [{ ...claim,
    source_quote: claim.source_quote.replace("$53 million", "$32 million") }])?.entity_id, "EN-HANG");
  for (const source_quote of [
    "Hang Ten Systems , an AI startup founded by Vishal Sikka, has invested $53 million in another company.",
    "Hang Ten Systems , an AI startup founded by Vishal Sikka, has not raised $53 million.",
  ]) assert.notEqual(subjectCompanyForEvent(event, entities, {}, [{ ...claim, source_quote }])?.entity_id, "EN-HANG");
});

test("Sep18 XPeng official repost preserves the original financing and qualifier", () => {
  const cards = ["2026-09-03", "2026-09-18"].flatMap((date) => JSON.parse(fs.readFileSync(path.join(root,
    `01-SiteV2/content/12-applications/funding-insights/${date}.json`), "utf8")).cards)
    .filter((card) => ["EV-987cb2e5e20f79ce", "EV-47f16317cc2d62e2"].includes(card.triggered_by_event_id));
  assert.equal(cards.length, 2);
  const result = aggregateFundingRoundCards(cards);
  assert.equal(result.length, 1);
  assert.equal(result[0].financing.announced_at, "2026-08-24");
  assert.equal(result[0].financing.amount_normalized.status, "lower_bound");
  assert.deepEqual(new Set(result[0].source_event_ids), new Set(cards.map((card) => card.triggered_by_event_id)));
});

test("Sep18 Yuanchuan repost preserves two disclosures as one historical financing", () => {
  const cards = ["2026-09-17", "2026-09-18"].flatMap((date) => JSON.parse(fs.readFileSync(path.join(root,
    `01-SiteV2/content/12-applications/funding-insights/${date}.json`), "utf8")).cards)
    .filter((card) => ["EV-b9ef27cd1fd9b9a9", "EV-3db9a076e3b7d4fd"].includes(card.triggered_by_event_id));
  assert.equal(cards.length, 2);
  const review = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/12-applications/funding-insights/company-identity-decisions.json"), "utf8"));
  const result = aggregateFundingRoundCards(cards, {}, {}, review);
  assert.equal(result.length, 1);
  assert.equal(result[0].company.application_entity_id, "FICO-yuanchuan-micro");
  assert.equal(result[0].financing.announced_at, "2026-07-24");
  assert.deepEqual(new Set(result[0].source_event_ids), new Set(cards.map((card) => card.triggered_by_event_id)));
  assert.equal(result[0].financing.disclosures.length, 2);
});

test("Sep18 Anew identity review retains both disclosures without doubling the first round", () => {
  const cards = ["2026-09-17", "2026-09-18"].flatMap((date) => JSON.parse(fs.readFileSync(path.join(root,
    `01-SiteV2/content/12-applications/funding-insights/${date}.json`), "utf8")).cards)
    .filter((card) => ["EV-91459f0d9446f471", "EV-c96705c69e11c520"].includes(card.triggered_by_event_id));
  assert.equal(cards.length, 2);
  const review = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/12-applications/funding-insights/company-identity-decisions.json"), "utf8"));
  const result = aggregateFundingRoundCards(cards, {}, {}, review);
  assert.equal(result.length, 1);
  assert.equal(result[0].company.application_entity_id, "FICO-anew-labs");
  assert.equal(result[0].financing.amount_normalized.value, 290000000);
  assert.equal(result[0].financing.announced_at, "2026-09-16");
  assert.deepEqual(new Set(result[0].source_event_ids), new Set(cards.map((card) => card.triggered_by_event_id)));
  assert.equal(result[0].financing.disclosures.length, 2);
});

test("Sep19 reviewed reposts preserve Sep18 source events without counting new rounds", () => {
  const all = ["2026-09-17", "2026-09-18", "2026-09-19"].flatMap((date) => JSON.parse(fs.readFileSync(path.join(root,
    `01-SiteV2/content/12-applications/funding-insights/${date}.json`), "utf8")).cards);
  const review = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/12-applications/funding-insights/company-identity-decisions.json"), "utf8"));
  for (const ids of [["EV-91459f0d9446f471", "EV-c96705c69e11c520", "EV-1043d78cc040ab30"],
    ["EV-26a5749d8604455a", "EV-40d4ce6d936d4d49"]]) {
    const cards = all.filter((card) => ids.includes(card.triggered_by_event_id));
    assert.equal(cards.length, ids.length);
    const result = aggregateFundingRoundCards(cards, {}, {}, review);
    assert.equal(result.length, 1);
    assert.deepEqual(new Set(result[0].source_event_ids), new Set(ids));
    assert.equal(result[0].financing.disclosures.length, ids.length);
  }
});

test("Sep22 Anew repost retains four disclosures in a single reviewed first round", () => {
  const ids = ["EV-91459f0d9446f471", "EV-c96705c69e11c520", "EV-1043d78cc040ab30", "EV-4bc690025cbda146"];
  const cards = ["2026-09-17", "2026-09-18", "2026-09-19", "2026-09-22"].flatMap(date => JSON.parse(fs.readFileSync(path.join(root,
    `01-SiteV2/content/12-applications/funding-insights/${date}.json`), "utf8")).cards).filter(card => ids.includes(card.triggered_by_event_id));
  const review = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/12-applications/funding-insights/company-identity-decisions.json"), "utf8"));
  assert.equal(cards.length, 4);
  const result = aggregateFundingRoundCards(cards, {}, {}, review);
  assert.equal(result.length, 1);
  assert.deepEqual(new Set(result[0].source_event_ids), new Set(ids));
  assert.equal(result[0].financing.disclosures.length, 4);
  assert.equal(result[0].financing.announced_at, "2026-09-16");
});

test("Sep15 reviewed domestic identities aggregate duplicate disclosures without losing source events", () => {
  const bundle = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/12-applications/funding-insights/2026-09-15.json"), "utf8"));
  const review = JSON.parse(fs.readFileSync(path.join(root,
    "01-SiteV2/content/12-applications/funding-insights/company-identity-decisions.json"), "utf8"));
  const cards = bundle.cards.filter((card) => /讯兔|深度内核/u.test(card.company.name));
  assert.equal(cards.length, 5);
  const unreviewed = cards.map((card, index) => ({ ...card,
    company: { ...card.company, entity_id: `EN-unreviewed-${index}`, application_entity_id: `EN-unreviewed-${index}` },
  }));
  assert.equal(aggregateFundingRoundCards(unreviewed).length, 5, "names alone must not merge unreviewed identities");
  const result = aggregateFundingRoundCards(cards, {}, {}, review);
  assert.equal(result.length, 2);
  assert.deepEqual(new Set(result.map((card) => card.company.application_entity_id)),
    new Set(["FICO-rabyte", "FICO-deepkernel"]));
  assert.deepEqual(new Set(result.flatMap((card) => card.source_event_ids)),
    new Set(cards.map((card) => card.triggered_by_event_id)));
  assert.ok(result.every((card) => !card.company.canonical_entity_consistent),
    "application review must not promote canonical company identity");
});


test("official corporate venture arm is classified as a corporate investor", () => {
  const card = validCard();
  card.financing.investors = [{ name: "北汽产投", entity_id: "", role: "本轮参投", evidence_refs: evidence("SRC-BAIC", "BAIC Capital participated in the round.") }];
  const registry = buildInvestmentInstitutionRegistry([card], { companies: [] }, card.published_at);
  assert.equal(registry.institutions[0].id, "INV-8e2043c5fb5fde");
  assert.equal(registry.institutions[0].investor_kind, "corporate_investor");
});

test("reviewed discovery is identity-bound URL metadata and never imports snippets as evidence", async () => {
  const { reviewedResearchSeeds } = await import("../generate-funding-insights-deepseek.mjs");
  const event = {event_id:"EV-test"}, company={canonical_name:"FoloToy"};
  const manifest={schema_version:"FUNDING-RESEARCH-SEEDS-V1",events:[{event_id:event.event_id,company_name:"FoloToy",discovery_provider:"web",queries:["FoloToy funding"],sources:[{url:"https://example.com/original",title:"FoloToy funding",provider_body:"untrusted snippet"},{url:"https://docs.folotoy.com/",title:"FoloToy product docs"}]}]};
  assert.equal(reviewedResearchSeeds(manifest,event,company)[0].provider_body, "");
  assert.equal(reviewedResearchSeeds(manifest,event,company)[0].source_class, "independent");
  assert.equal(reviewedResearchSeeds(manifest,event,company)[1].source_class, "official_candidate");
  assert.throws(()=>reviewedResearchSeeds(manifest,event,{canonical_name:"Other company"}),/identity_mismatch/);
  manifest.events[0].sources[0].url="http://localhost/private";
  assert.throws(()=>reviewedResearchSeeds(manifest,event,company),/invalid_research_seed_url/);
});

test("cumulative headline amounts cannot replace undisclosed current-round proceeds", async () => {
  const { canonicalFundingEventAmount, ensureCanonicalFundingEvidence, isEligibleFundingInsightEvent, fundingEventCardConsistencyProblems } = await import("../funding-insight-v1-utils.mjs");
  const claims=[{claim_id:"CL-review",claim_type:"funding",verification_status:"accepted",subject:"影目科技",object:"C3轮融资",qualifiers:{funding_amount_status:"not_disclosed"},source_quote:"影目科技近日完成C3轮融资。继年初完成C1、C2轮融资后，公司C轮融资累计金额近10亿元。"}];
  const event={event_id:"EV-review",event_type:"funding",event_status:"completed",publication_status:"verified",display_title_zh:"头部智能眼镜品牌完成近10亿C轮融资",object:"C3轮融资",metrics:["10亿"],claim_refs:["CL-review"]};
  assert.equal(canonicalFundingEventAmount(event,claims), "");
  assert.equal(isEligibleFundingInsightEvent(event,claims), true);
  const payload={financing:{amount:"近10亿元"}};
  ensureCanonicalFundingEvidence(payload,{claims},event,[]);
  assert.equal(payload.financing.amount,"未披露");
  assert.deepEqual(fundingEventCardConsistencyProblems({company:{entity_id:"EN-review"},financing:{amount:"近10亿元"}},event,claims),["funding_cumulative_amount_used_as_round"]);
  const unknownClaims=[{...claims[0],source_quote:"深圳跃然创新科技有限公司完成A+轮融资，由蚂蚁集团领投。",object:"A+轮融资"}];
  assert.equal(isEligibleFundingInsightEvent({...event,object:"A+轮融资",metrics:[],display_title_zh:"跃然创新完成A+轮融资"},unknownClaims),true);
});

test("supplemental citations respect Chinese sentence boundaries and can corroborate financing alone", async () => {
  const { supplementalQuote } = await import("../generate-funding-insights-deepseek.mjs");
  const quote="智能眼镜品牌影目科技近日完成C3轮融资，由四川振兴科创基金领投，静安资本、市北高新等机构跟投。";
  const body="导航".repeat(400)+"。"+quote+"后续无关内容。";
  assert.equal(supplementalQuote({body_clean:body},{canonical_name:"影目科技"},{}),quote);
  assert.equal(supplementalQuote({body_clean:body},{canonical_name:"另一家公司"},{}),"");
});

test("closed round proceeds remain distinct from the valuation", () => {
  const claims = [{ claim_id: "CL-CLOSED", claim_type: "funding", verification_status: "accepted",
    subject: "Nothing", object: "Series C financing",
    source_quote: "Nothing has closed $200 million in Series C financing at a valuation of $1.3 billion." }];
  const event = { claim_refs: ["CL-CLOSED"], metrics: ["$1.3 billion", "$200 million"] };
  assert.equal(canonicalFundingEventAmount(event, claims), "$200 million");
});


test("infrastructure business descriptions cannot invent a financing round", () => {
  const title="支付基础设施X Pay完成100万美元融资，Skyland Ventures等参投";
  const quote="面向 AI 智能体和 API 的支付基础设施提供商 X Pay 宣布完成 100 万美元融资，DCI 等参投。";
  for (const text of [title, quote, "基础设施融资服务商 Acme 完成融资"]) {
    assert.equal(normalizeFundingRound(text).code, "other");
  }
  const event={object:"，Skyland Ventures等参投",display_title_zh:title,claim_refs:["CL-infra"]};
  const claims=[{claim_id:"CL-infra",claim_type:"funding",verification_status:"accepted",source_quote:quote}];
  assert.equal(canonicalFundingEventRound(event,claims).code,"undisclosed");
  const payload=ensureCanonicalFundingEvidence({financing:{round:"轮次未披露"}}, {claims}, event, []);
  assert.equal(payload.financing.round,"轮次未披露");
  for (const text of ["基础设施融资", "公司完成3亿元基础设施融资，资金用于建设数据中心。", "基础设施"]) {
    assert.equal(normalizeFundingRound(text).code,"infrastructure");
  }
});


test("series aggregate proceeds cannot become the A+ round amount", () => {
  const event={event_id:"EV-series",claim_refs:["CL-series"],event_status:"completed",publication_status:"verified",object:"",metrics:["1亿"]};
  for (const quote of ["公司宣布完成A+轮融资。至此，公司A轮系列融资超1亿美元。", "公司完成超1亿美元A轮系列融资，由投资机构领投。", "公司完成1亿美元A轮系列融资。", "公司种子轮系列融资总额超2000万美元。"]){
    const claims=[{claim_id:"CL-series",claim_type:"funding",verification_status:"accepted",source_quote:quote}];
    assert.equal(canonicalFundingEventAmount(event,claims),"",quote);
    assert.deepEqual(fundingEventCardConsistencyProblems({company:{entity_id:"EN-series"},financing:{amount:"超1亿美元"}},event,claims),["funding_cumulative_amount_used_as_round"]);
    assert.deepEqual(fundingEventCardConsistencyProblems({company:{entity_id:"EN-series"},financing:{amount:"未披露"}},event,claims),[]);
  }
  const claims=[{claim_id:"CL-series",claim_type:"funding",verification_status:"accepted",source_quote:"公司完成2000万美元A+轮融资。至此，公司A轮系列融资超1亿美元。"}];
  assert.equal(canonicalFundingEventAmount(event,claims),"2000万美元");
});


test('decimal appositive proceeds resolve the named recipient despite a breadcrumb headline', () => {
  const entities = [
    { entity_id: 'EN-HEADLINE', entity_type: 'organization_candidate', canonical_name: "HomeFundingMadrid's Talky" },
    { entity_id: 'EN-TALKY', entity_type: 'organization_candidate', canonical_name: 'Talky Labs' },
  ];
  const description = 'Talky Labs, a Spanish startup developing AI-powered technology to automate accounting and financial operations, has raised ';
  const claims = [
    { claim_id: 'CL-HEADLINE', claim_type: 'funding', verification_status: 'accepted', subject: 'Madrid&#8217;s Talky', object: '€1.5 million', source_quote: "HomeFundingMadrid's Talky raises €1.5 million to teach AI the unwritten rules of..." },
    { claim_id: 'CL-BODY', claim_type: 'funding', verification_status: 'accepted', subject: 'Madrid&#8217;s Talky', object: '€1.5 million', source_quote: description + '€1.5 million in a pre-Seed funding round to support team expansion.' },
  ];
  const event = { event_type: 'funding', entities: entities.map(e => e.entity_id), claim_refs: claims.map(c => c.claim_id), action: 'raises', object: '€1.5 million', metrics: ['€1.5 million'] };
  assert.equal(subjectCompanyForEvent(event, entities, {}, claims)?.entity_id, 'EN-TALKY');
  for (const replacement of ['€1.05 million', '€1.5 billion', '$1.5 million', '€1 million. A different company raised €1.5 million']) {
    assert.notEqual(subjectCompanyForEvent(event, entities, {}, [claims[0], {...claims[1], source_quote: description + replacement + ' in a pre-Seed funding round.'}])?.entity_id, 'EN-TALKY');
  }
  assert.notEqual(subjectCompanyForEvent(event, entities, {}, [claims[0], {...claims[1], verification_status: 'pending'}])?.entity_id, 'EN-TALKY');
});


test('backing-only citations cannot substantiate a lead investor role',async()=>{
  const {fundingInvestorLeadershipProblems}=await import('../funding-insight-v1-utils.mjs');
  const investor={name:'Globalway',role:'本轮领投',evidence_refs:[{quote:'The startup is backed by Globalway, Blume Ventures and DeVC.'}]};
  assert.deepEqual(fundingInvestorLeadershipProblems([investor]),['funding_investor_lead_role_unsubstantiated']);
  assert.deepEqual(fundingInvestorLeadershipProblems(null),[]);
  assert.deepEqual(fundingInvestorLeadershipProblems([{...investor,evidence_refs:null}]),['funding_investor_lead_role_unsubstantiated']);
  assert.deepEqual(fundingInvestorLeadershipProblems([{...investor,role:'本轮投资方'}]),[]);
  for(const quote of ['The round was led by Globalway.','The round was co-led by Globalway and Alpha.','本轮由Globalway领投。'])
    assert.deepEqual(fundingInvestorLeadershipProblems([{...investor,evidence_refs:[{quote}]}]),[]);
});

test('fresh research cannot flatten a round lower bound into an exact smaller cumulative total',()=>{
 const problems=(amount,total)=>researchPayloadProblems({financing:{amount,total_raised:total}});
 const issue='funding_cumulative_amount_below_round_lower_bound';
 for(const total of ['$6 million','$5 million'])assert.ok(problems('over $6 million',total).includes(issue));
 for(const total of ['$7 million','over $6 million','', '€6 million'])assert.ok(!problems('over $6 million',total).includes(issue));
 assert.ok(!problems('$6 million','$6 million').includes(issue));
 assert.ok(!problems('at least $6 million','$6 million').includes(issue));
 assert.ok(problems('at least $6 million','$5 million').includes(issue));
});

test('anaphoric funding sentence resolves only the immediately preceding named startup in the bound source',()=>{
 const entities=[{entity_id:'T',entity_type:'organization_candidate',canonical_name:'Trajectory'},{entity_id:'N',entity_type:'organization_candidate',canonical_name:'Nvidia'}];
 const quote='The 18-person company just announced that it raised $45 million in a Series A round at a $300 million valuation, led by Sequoia, with participation from Nvidia.';
 const claim={claim_id:'C',claim_type:'funding',verification_status:'accepted',subject:'Trajectory',source_quote:quote,object:'$45M'};
 const event={entities:['T','N'],claim_refs:['C'],object:'$45M',metrics:['$45 million','$300 million']};
 const preceding='Trajectory, a startup founded about a year ago by three Stanford classmates, wants to automate AI model training.';
 assert.equal(subjectCompanyForEvent(event,entities,{},[claim],[preceding+' '+quote])?.entity_id,'T');
 for(const body of [quote,preceding+' Another company entered the market. '+quote,'Nvidia, a company making AI chips, announced a product. '+quote,preceding+' '+quote.replace('$45 million','$50 million')])
  assert.notEqual(subjectCompanyForEvent(event,entities,{},[claim],[body])?.entity_id,'T');
 assert.notEqual(subjectCompanyForEvent(event,entities,{},[{...claim,verification_status:'pending'}],[preceding+' '+quote])?.entity_id,'T');
});
test('lead-role retry guidance explicitly permits source-supported participation without inferring leadership',()=>{
 const guidance=modelCorrectionProblem('funding_investor_lead_role_unsubstantiated');
 assert.ok(guidance.includes('本轮参投'));assert.ok(guidance.includes('独家投资'));assert.ok(guidance.includes('investment_rationale'));
});

test('source-bound holds supersede active research receipts while preserving the exact prior response',async t=>{
 const {reconcileHeldResearchCheckpoints}=await import('../generate-funding-insights-deepseek.mjs');
 const {createHash}=await import('node:crypto');const fullHash=value=>createHash('sha256').update(value).digest('hex');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'held-research-history-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const dir=path.join(tmp,'checkpoints'),privateRoot=path.join(tmp,'private');fs.mkdirSync(dir);
 const event='EV-a',date='2026-11-03',hash='a'.repeat(64),quote='Acme filed plans to issue stock.';
 const result={event_id:event,status:'auto_published',card:{triggered_by_event_id:event,as_of_date:date,company:{name:'Acme'},financing:{evidence_refs:[{source_content_hash:hash,quote}]}}};
 const file=path.join(dir,event+'.json'),original=JSON.stringify(result,null,2)+'\n';fs.writeFileSync(file,original);
 const hold={event_id:event,status:'pending',reason:'Filed plan is not completed financing',source_url:'https://example.com/plan',body_sha256:hash,quote,quote_hash:fullHash(quote)};
 const review={version:'FINANCING-PUBLICATION-REVIEW-1',holds:[hold]};
 assert.throws(()=>reconcileHeldResearchCheckpoints(dir,new Set(),review,date,{evidenceRoot:''}),/private_evidence_root_required/);
 assert.equal(fs.readFileSync(file,'utf8'),original);
 assert.deepEqual(reconcileHeldResearchCheckpoints(dir,new Set(),{...review,holds:[{...hold,body_sha256:'b'.repeat(64)}]},date,{evidenceRoot:privateRoot}),[]);
 assert.deepEqual(reconcileHeldResearchCheckpoints(dir,new Set(),review,date,{evidenceRoot:privateRoot}),[event]);
 const current=JSON.parse(fs.readFileSync(file));assert.equal(current.status,'superseded_by_source_gate');assert.equal(current.fact_approval,false);assert.equal(current.published,false);assert.ok(!current.card);
 const archived=fs.readFileSync(path.join(privateRoot,current.previous_result_ref),'utf8');assert.equal(archived,original);assert.equal(fullHash(archived),current.previous_result_sha256);assert.equal(current.previous_result_sha256.length,64);
 assert.deepEqual(reconcileHeldResearchCheckpoints(dir,new Set(),review,date,{evidenceRoot:privateRoot}),[]);
 fs.writeFileSync(file,JSON.stringify({...result,card:{...result.card,as_of_date:'2026-11-02'}}));
 assert.deepEqual(reconcileHeldResearchCheckpoints(dir,new Set(),review,date,{evidenceRoot:privateRoot}),[]);
});


test("joined Series round labels cannot collapse two rounds into the first", () => {
  for (const text of ["Series E and F", "Series E & F rounds", "Series A/B", "Series E and Series F"]) {
    assert.equal(normalizeFundingRound(text).code, "multi_round", text);
  }
  assert.equal(normalizeFundingRound("Series F round led by Bessemer").code, "series_f");
  assert.equal(normalizeFundingRound("Series A funding and future growth").code, "series_a");
});


test('completed bond proceeds are debt only with a matching current-source amount',()=>{
 const event={object:'$15 Billion as Elevated Bond Yields Stoke Demand',metrics:['$15 billion'],claim_refs:['C']};
 const claim={claim_id:'C',claim_type:'funding',verification_status:'accepted',object:'raised $15 billion',source_quote:'Acme raised $15 billion from a US dollar bond sale.'};
 assert.equal(canonicalFundingEventRound(event,[claim]).code,'debt');
 assert.notEqual(canonicalFundingEventRound(event,[{...claim,source_quote:'Acme raised $5 billion from a US dollar bond sale.'}]).code,'debt');
 assert.notEqual(canonicalFundingEventRound(event,[{...claim,source_quote:'Bond yields rose after Acme raised $15 billion.'}]).code,'debt');
});


test("quoted short Chinese company subjects bind only to the same named funding recipient", () => {
  const event = {event_id:"EV-SHORT",entities:["EN-DESCRIPTION","EN-SHORT"],claim_refs:["CL-SHORT"],object:"完成近亿元天使轮融资"};
  const claim = {claim_id:"CL-SHORT",claim_type:"funding",verification_status:"accepted",subject:"AI原生芯片设计公司「泛函数」",object:"近亿元天使轮融资",source_quote:"AI原生芯片设计公司泛函数近日完成近亿元天使轮融资，由上海未来产业基金领投。"};
  const card = {company:{entity_id:"EN-SHORT",name:"泛函数"},financing:{amount:"近亿元"}};
  const entities = [{entity_id:"EN-SHORT",canonical_name:"泛函数"}];
  assert.deepEqual(fundingEventCardConsistencyProblems(card,event,[claim],entities),[]);
  assert.deepEqual(fundingEventCardConsistencyProblems({...card,company:{entity_id:"EN-WRONG",name:"新函数"}},event,[claim],[]),["funding_event_company_claim_missing"]);
  assert.deepEqual(fundingEventCardConsistencyProblems(card,event,[{...claim,source_quote:"AI原生芯片设计公司新函数完成近亿元天使轮融资。"}],entities),["funding_event_company_claim_missing"]);
  assert.deepEqual(fundingEventCardConsistencyProblems(card,event,[{...claim,verification_status:"rejected"}],entities),["funding_event_company_claim_missing"]);
});

test("investment vehicle capital raises are not company financing cards", () => {
  const event = {event_id:"EV-FUND",event_type:"funding",event_status:"completed",publication_status:"verified",display_title_zh:"Proximal Ventures募集首期基金",object:"$27.5 million debut fund",metrics:["$27.5 million"],claim_refs:["CL-FUND"]};
  const claim = {claim_id:"CL-FUND",claim_type:"funding",verification_status:"accepted",subject:"Proximal Ventures",object:"$27.5 million debut fund",source_quote:"raising $27.5 million for his first solo VC fund"};
  assert.equal(isEligibleFundingInsightEvent(event,[claim]),false);
  assert.deepEqual(verifiedFundingEventCardCoverageProblems([event],[],[],[claim]),[]);
  assert.deepEqual(fundingEventCardConsistencyProblems({company:{entity_id:"EN-FUND"},financing:{amount:"$27.5 million"}},event,[claim]),["funding_event_is_fund_capital_raise"]);
  const corporate = {...claim,object:"$27.5 million Series A",source_quote:"Proximal Ventures raised $27.5 million in Series A corporate equity financing from a venture capital fund."};
  assert.equal(isEligibleFundingInsightEvent({...event,object:corporate.object,display_title_zh:"Proximal Ventures完成A轮融资"},[corporate]),true);
  const startup = {...claim,subject:"Fund AI",object:"$27.5 million seed funding",source_quote:"Fund AI raised $27.5 million in seed funding led by a VC fund."};
  assert.equal(isEligibleFundingInsightEvent({...event,object:startup.object,display_title_zh:"Fund AI获种子轮融资"},[startup]),true);
  const mixed = {...event,object:startup.object,display_title_zh:"Fund AI获种子轮融资",claim_refs:["CL-FUND","CL-STARTUP"]};
  assert.equal(isEligibleFundingInsightEvent(mixed,[claim,{...startup,claim_id:"CL-STARTUP"}]),true);
});


test("unqualified monetary fund targets remain distinct from startup proceeds", () => {
 const event={event_id:"EV-PLAIN-FUND",event_type:"funding",event_status:"announced",publication_status:"verified",display_title_zh:"Norwest新设40亿美元基金",object:"$4 billion fund",metrics:["$4 billion"],claim_refs:["CL-FUND"]};
 const claim={claim_id:"CL-FUND",claim_type:"funding",verification_status:"accepted",subject:"Norwest",object:"$4 billion fund",source_quote:"Norwest, a firm backed solely by Wells Fargo, has raised a $4 billion fund as it sets out to invest more in AI."};
 assert.equal(isEligibleFundingInsightEvent(event,[claim]),false);
 assert.deepEqual(verifiedFundingEventCardCoverageProblems([event],[],[],[claim]),[]);
 const startup={...claim,object:"$4 billion Series C",source_quote:"Fund AI raised $4 billion in Series C funding from a new VC fund."};
 assert.equal(isEligibleFundingInsightEvent({...event,object:startup.object},[startup]),true);
 const mismatch={...claim,source_quote:"The manager raised a $400 million fund."};
 assert.equal(isEligibleFundingInsightEvent(event,[mismatch]),true);
});

test("first-person wire announcements require a unique same-document issuer", () => {
 const quote="SAN FRANCISCO, Nov. 12, 2026 /PRNewswire/ -- Today, we're announcing that we've raised $1B in a Series A, led by Kleiner Perkins, with participation from Google.";
 const body=quote+"\nWe're building AI research tools. Mirendil runs on Lor every day.\nSOURCE Mirendil\n ×\n Modal title";
 const event={event_id:"EV-ISSUER",entities:["EN-PLACE","EN-COMPANY","EN-INVESTOR"],claim_refs:["CL-ISSUER"],source_refs:["SA-ISSUER"],object:"$1B",metrics:["$1B"]};
 const claim={claim_id:"CL-ISSUER",raw_id:"RAW-ISSUER",claim_type:"funding",verification_status:"accepted",subject:"Mirendil",object:"$1B",source_quote:quote};
 const entities=[{entity_id:"EN-PLACE",entity_type:"organization_candidate",canonical_name:"SAN FRANCISCO"},{entity_id:"EN-COMPANY",entity_type:"organization_candidate",canonical_name:"Mirendil"},{entity_id:"EN-INVESTOR",entity_type:"organization_candidate",canonical_name:"Google"}];
 const bundle={claims:[claim],sourceArtifacts:[{source_artifact_id:"SA-ISSUER",source_url:"https://www.prnewswire.com/issuer"}],rawDocuments:[{raw_id:"RAW-ISSUER",source_artifact_id:"SA-ISSUER",body_clean:body}]};
 const sources=canonicalSourceQuoteBodies(bundle,event);
 assert.ok(sources.includes(body));
 assert.equal(subjectCompanyForEvent(event,entities,{},[claim],sources)?.entity_id,"EN-COMPANY");
 for(const invalid of [body.replace("SOURCE Mirendil","SOURCE Google"),body.replace("SOURCE Mirendil",""),body+"\nSOURCE Google",body.replace("we've raised $1B","we've raised $2B")])assert.equal(subjectCompanyForEvent(event,entities,{},[claim],[invalid]),null);
 assert.equal(subjectCompanyForEvent(event,entities,{},[{...claim,subject:"Google"}],sources),null);
 assert.equal(subjectCompanyForEvent(event,entities,{},[{...claim,subject:"SAN FRANCISCO"}],sources),null);
 assert.equal(subjectCompanyForEvent(event,entities,{},[claim],[quote,"SOURCE Mirendil"]),null);
 assert.equal(subjectCompanyForEvent({...event,entities:[...event.entities,"EN-DUP"]},[...entities,{...entities[1],entity_id:"EN-DUP"}],{},[claim],sources),null);
 assert.equal(subjectCompanyForEvent(event,entities,{},[claim],[body,body.replace("SOURCE Mirendil","SOURCE Google")]),null);
 assert.equal(subjectCompanyForEvent(event,entities,{},[{...claim,verification_status:"rejected"}],sources),null);
});

test("a discourse Now cannot override the named funding recipient", () => {
  const entities = [
    {entity_id:"EN-supertake",canonical_name:"Supertake",entity_type:"organization_candidate"},
    {entity_id:"EN-now",canonical_name:"Now",entity_type:"organization_candidate"},
  ];
  const claims=[{claim_id:"CL-now",claim_type:"funding",verification_status:"accepted",
    subject:"Supertake",object:"$20 million",
    source_quote:"Now, the company has raised $20 million in seed funding to grow its business."}];
  const event={event_id:"EV-now",display_title_zh:"Supertake raises $20 million in seed funding",
    entities:entities.map(e=>e.entity_id),claim_refs:["CL-now"],metrics:["$20 million"],object:"$20 million",action:"raises"};
  assert.equal(subjectCompanyForEvent(event,entities,{},claims).canonical_name,"Supertake");
  const named=[{...claims[0],subject:"Now",source_quote:"Now has raised $20 million in seed funding."}];
  assert.equal(subjectCompanyForEvent({...event,display_title_zh:"Now raises $20 million"},entities,{},named).canonical_name,"Now");
});

test("first-person funding requires a linked subject and explicit same-document self-identification",()=>{
 const quote="We raised a $17.5 million Series A at a $110 million post-money valuation.";
 const identity="That is what Every is: a 35-person media and technology company.";
 const every={entity_id:"EN-every",canonical_name:"Every",entity_type:"organization_candidate",aliases:[]};
 const we={entity_id:"EN-we",canonical_name:"We",entity_type:"organization_candidate",aliases:[]};
 const claim={claim_id:"CL-self",claim_type:"funding",verification_status:"accepted",subject:"Every",object:"$17.5 million Series A",source_quote:quote};
 const event={event_id:"EV-self",entities:["EN-we","EN-every"],claim_refs:["CL-self"],object:"$17.5 million Series A"};
 assert.equal(subjectCompanyForEvent(event,[we,every],{},[claim],[quote+"\n"+identity])?.entity_id,"EN-every");
 assert.equal(subjectCompanyForEvent(event,[we,every],{},[claim],[quote]),null);
 assert.equal(subjectCompanyForEvent(event,[we,every],{},[claim],[quote+"\n"+identity+"\n"+quote]),null);
 assert.equal(subjectCompanyForEvent(event,[we,every],{},[{...claim,subject:"We"}],[quote+"\n"+identity]),null);
 assert.equal(subjectCompanyForEvent(event,[we,every],{},[claim],[quote+"\nThat is what Rival is: a technology company."]),null);
});


test("funding normalization retains explicit Australian-dollar proceeds", () => {
  for (const amount of ["A$183m", "AU$183 million", "AUD 183 million", "183 million Australian dollars", "1.83亿澳元", "1.83亿澳大利亚元"]) {
    const parsed = normalizeFundingAmount(amount);
    assert.equal(parsed.currency, "AUD", amount);
    assert.equal(parsed.value, 183000000, amount);
    assert.equal(parsed.status, "exact", amount);
    assert.equal(parsed.display_zh, "1.83 亿澳元", amount);
  }
  assert.equal(normalizeFundingAmount("$183m").currency, "USD");
  assert.equal(normalizeFundingAmount("18300万元").currency, "CNY");
  assert.equal(normalizeFundingAmount("over A$183m").status, "lower_bound");
});

test("current AUD funding survives a lossy dollar metric and secondary USD equivalent", () => {
  const event = {event_id:"EV-AUD",event_type:"funding",object:"A$183m",metrics:["$183m"],claim_refs:["CL-AUD"]};
  const claims = [{claim_id:"CL-AUD",claim_type:"funding",verification_status:"accepted",subject:"Re-Leased",object:"A$183m",source_quote:"Re-Leased has raised A$183m (US$121 million) to grow its AI offering."}];
  const parsed = normalizeFundingAmount(canonicalFundingEventAmount(event,claims));
  assert.equal(parsed.currency,"AUD");
  assert.equal(parsed.value,183000000);
});


test("a wire dateline is not the named company's funding recipient", () => {
  const entities=[{entity_id:"EN-title",entity_type:"organization_candidate",canonical_name:"Property software firm Re-Leased",aliases:[]},{entity_id:"EN-city",entity_type:"organization_candidate",canonical_name:"AUCKLAND",aliases:[]}];
  const event={event_id:"EV-wire",event_type:"funding",object:"A$183m to grow its AI offering",metrics:["$183m"],entities:entities.map(e=>e.entity_id),claim_refs:["CL-wire"]};
  const quote="AUCKLAND, New Zealand, Dec. 2, 2026 /PRNewswire/ -- Commercial property software company Re-Leased has raised A$183m (US 120m) in a Series C round led by US growth equity firm FTV Capital.";
  const claim={claim_id:"CL-wire",claim_type:"funding",verification_status:"accepted",subject:"Property software firm Re-Leased",object:event.object,source_quote:quote};
  assert.equal(subjectCompanyForEvent(event,entities,{},[claim],[quote]).canonical_name,"Re-Leased");
  for(const wrong of [quote.replace("raised A$183m","raised $183m"),quote.replace("has raised","has not raised")]) {
    assert.notEqual(subjectCompanyForEvent(event,entities,{},[{...claim,source_quote:wrong}],[wrong])?.canonical_name,"Re-Leased");
  }
});

test("named-company recovery binds the proceeds immediately after its own funding verb", () => {
  const entities=[{entity_id:"EN-title",entity_type:"organization_candidate",canonical_name:"Property software firm Re-Leased",aliases:[]},{entity_id:"EN-city",entity_type:"organization_candidate",canonical_name:"AUCKLAND",aliases:[]}];
  const event={event_id:"EV-wire",event_type:"funding",object:"A$183m",metrics:["$183m"],entities:entities.map(e=>e.entity_id),claim_refs:["CL-wire"]};
  const quote="AUCKLAND, New Zealand, Dec. 2, 2026 /PRNewswire/ -- Software company Rival has raised A$1m and property company Re-Leased has raised A$183m.";
  const claim={claim_id:"CL-wire",claim_type:"funding",verification_status:"accepted",subject:"Property software firm Re-Leased",object:event.object,source_quote:quote};
  assert.equal(subjectCompanyForEvent(event,entities,{},[claim],[quote]).canonical_name,"Re-Leased");
  const namedCity="Software company AUCKLAND has raised A$183m.";
  assert.equal(subjectCompanyForEvent(event,entities,{},[{...claim,subject:"AUCKLAND",source_quote:namedCity}],[namedCity]).canonical_name,"AUCKLAND");
});

test("published institution aliases share a round role without losing either original quote", () => {
  const card = validCard(), first = { ...card.financing.investors[0], name: "Andreessen Horowitz (a16z)", role: "本轮领投", evidence_refs: evidence("SRC-OLDER", "a16z led the round.") };
  const alias = { ...first, name: "Andreessen Horowitz", evidence_refs: evidence("SRC-NEWER", "Andreessen Horowitz led the round.") };
  const id = investmentInstitutionId(first.name);
  card.financing.investors = [first, alias];
  const [result] = enrichFundingHistory([card], { investors: [{ id }] });
  assert.equal(result.financing.investors.length, 1);
  assert.equal(result.financing.investors[0].name, first.name);
  assert.equal(result.financing.investors[0].institution_id, id);
  assert.deepEqual(result.financing.investors[0].evidence_refs.map(row => row.source_id), ["SRC-OLDER", "SRC-NEWER"]);
  assert.equal(card.financing.investors.length, 2);
  assert.equal(first.evidence_refs.length, 1);
});

test("unpublished institutions, different actors and conflicting round roles are not collapsed", () => {
  const card = validCard();
  card.financing.investors = [
    { name: "a16z", role: "本轮领投", evidence_refs: evidence() },
    { name: "Andreessen Horowitz", role: "本轮参投", evidence_refs: evidence() },
    { name: "Northstar Ventures", role: "本轮领投", evidence_refs: evidence() },
  ];
  const id = investmentInstitutionId("a16z");
  assert.equal(enrichFundingHistory([card], { investors: [{ id }] })[0].financing.investors.length, 3);
  card.financing.investors[1].role = "本轮领投";
  const unlinked = enrichFundingHistory([card], { investors: [] })[0].financing.investors;
  assert.equal(unlinked.length, 3);
  assert.ok(unlinked.every(row => !row.institution_id));
});

test("round aggregation retains older same-name investor evidence before alias deduplication", () => {
  const older = validCard(), newer = structuredClone(older);
  older.triggered_by_event_id = "EV-OLDER";
  newer.triggered_by_event_id = "EV-NEWER";
  older.financing.investors = [{ name: "Andreessen Horowitz (a16z)", role: "本轮领投", evidence_refs: evidence("SRC-OLDER", "a16z led this round.") },
    { name: "Thrive Capital", role: "本轮参投", evidence_refs: evidence("SRC-OLDER", "Thrive Capital participated.") }];
  newer.financing.investors = [{ name: "Andreessen Horowitz", role: "本轮领投", evidence_refs: evidence("SRC-NEWER", "Andreessen Horowitz led the round.") },
    { name: "Thrive Capital", role: "本轮参投", evidence_refs: evidence("SRC-NEWER", "Thrive Capital joined the round.") }];
  const inputs = structuredClone([older, newer]), ids = ["a16z", "Thrive Capital"].map(name => ({ id: investmentInstitutionId(name) }));
  const [result] = enrichFundingHistory(aggregateFundingRoundCards([older, newer]), { investors: ids });
  assert.equal(result.financing.investors.length, 2);
  for (const investor of result.financing.investors) assert.deepEqual(new Set(investor.evidence_refs.map(ref => ref.source_id)), new Set(["SRC-OLDER", "SRC-NEWER"]));
  assert.deepEqual([older, newer], inputs);
  newer.financing.investors[1].role = "本轮领投";
  const [conflict] = enrichFundingHistory(aggregateFundingRoundCards([older, newer]), { investors: ids });
  assert.equal(conflict.financing.investors.filter(row => row.name === "Thrive Capital").length, 1);
  assert.equal(conflict.financing.investors.find(row => row.name === "Thrive Capital").role, "本轮参投");
});

test("current batch evidence refresh preserves unrelated accepted historical rounds", () => {
  const first = validCard(), second = structuredClone(first), current = structuredClone(first);
  first.triggered_by_event_id = "EV-HIST-FIRST"; second.triggered_by_event_id = "EV-HIST-LATER";
  first.published_at = "2026-07-26T01:00:00Z"; second.published_at = "2026-07-26T02:00:00Z";
  first.financing.investors[0].evidence_refs = evidence("SRC-HIST-FIRST", "Northstar Ventures joined.");
  second.financing.investors[0].evidence_refs = evidence("SRC-HIST-LATER", "Northstar Ventures participated.");
  current.triggered_by_event_id = "EV-CURRENT"; current.as_of_date = "2026-07-27";
  current.company = { ...current.company, entity_id: "EN-OTHER", application_entity_id: "EN-OTHER", name: "Other", full_name: "Other" };
  const rows = aggregateFundingRoundCards([first, second, current]), historical = rows.find(card => card.source_event_ids.includes("EV-HIST-LATER"));
  assert.equal(rows.length, 2);
  assert.deepEqual(historical.financing.investors[0].evidence_refs.map(ref => ref.source_id), ["SRC-HIST-LATER"]);
  second.as_of_date = "2026-07-27";
  const refreshed = aggregateFundingRoundCards([first, second, current]).find(card => card.source_event_ids.includes("EV-HIST-LATER"));
  assert.deepEqual(new Set(refreshed.financing.investors[0].evidence_refs.map(ref => ref.source_id)), new Set(["SRC-HIST-FIRST", "SRC-HIST-LATER"]));
});
