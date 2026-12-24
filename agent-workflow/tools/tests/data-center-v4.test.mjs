import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { writeBundle } from "../build-data-center-v4.mjs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isReusableBusinessSignalsRun } from "../lib/business-signals-checkpoint.mjs";
import { evaluateProjectionCoverage } from "../assert-data-center-projection-coverage.mjs";
import { publicCatalogEntityIds } from "../../product/entity-history-v1.mjs";
import { buildBundle, eventAiRelevanceEvidence, eventSourceEligibility, eventStatus, facetAssertionsForClaim, facetMatchers, findEventRule, fundingClaimCandidateRelevant, hardwareFactProjection, metricValues, modelAssistedEventEligibility, normalizeEventTitle, normalizedFundingMetric, organizationMentions, publicEventSourceTitleIssue, publicEventSourceUrlIssue, repairExistingChinaMarketScope, repairExistingEntityLinks, sourceArtifact, tagAssertionsForClaim, taxonomyEvidenceSegmentRelevant, taxonomyMatchers, trimBoilerplate } from "../build-data-center-v4.mjs";
import { evaluateBundle, evaluateBundleFiles } from "../assert-data-center-v4.mjs";
import { buildEventDisplayTitle } from "../event-public-title.mjs";
import { coreRawQcViolationCounts, isCoreV4EvidenceItem, isRoutedV4EvidenceItem, isUsableCoreEvidenceItem, normalizedOriginFetchStatus, reconcileSourceFailureRecovery } from "../guanlan-monitor-quality-gate.mjs";
import { generateSourceTitleTranslation, generatedTitleTranslationLooksUsable, isApprovedSourceTitleTranslation, normalizeSourceTitleTranslation, sourceTitleFactsPreserved, sourceTitleFromCapturedPayload, sourceTitleNeedsChineseTranslation, titleTranslationLooksUsable } from "../source-title-translation-generator.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../../..");
const taxonomy = JSON.parse(fs.readFileSync(path.join(root, "agent-workflow/product/tag-taxonomy-v4.json"), "utf8"));
const date = "2026-07-16";

test('soft-wrapped funding amounts retain their scale and rupee metrics retain their currency', async () => {
  const {sentenceSpans}=await import('../build-data-center-v4.mjs');
  const body='Berlin-based voice AI company Deepslate has raised €7.7\nmillion in a seed round led by 42CAP.\nThe company develops voice models.';
  const spans=sentenceSpans(body);
  assert.match(spans[0].quote,/€7\.7\s+million/u);
  assert.equal(metricValues(spans[0].quote)[0],'€7.7 million');
  assert.equal(metricValues('Vytalyou raised Rs 9 crore. Biopeak raised $2.7 million.')[0],'Rs 9 crore');
});

test('an ISO currency prefix stays attached to an investment commitment amount', () => {
  assert.deepEqual(metricValues('Samsung announced an investment of USD 1 billion in Helix.'), ['USD 1 billion']);
  assert.deepEqual(metricValues('A company invested 100 million in its own factory.'), ['100 million']);
});

test('English article sentences become bounded source spans without splitting decimals', async () => {
  const {sentenceSpans}=await import('../build-data-center-v4.mjs');
  const body='Aignosis raised ₹4 crore in a seed round led by Antler. The AI startup builds tools for autism screening.Google for Startups Accelerator selected the team.';
  const spans=sentenceSpans(body);
  assert.equal(spans.length,3);
  assert.equal(spans[0].quote,'Aignosis raised ₹4 crore in a seed round led by Antler.');
  assert.equal(body.slice(spans[0].start,spans[0].end),spans[0].quote);
  assert.equal(body.slice(spans[2].start,spans[2].end),spans[2].quote);
  assert.equal(sentenceSpans('Acme raised $7.7 million. The round supports AI research.')[0].quote,'Acme raised $7.7 million.');
});

test('Benchmark the investor is not a research benchmark', () => {
  assert.equal(findEventRule('SCOOP: Benchmark Backs Early-Stage Startup Tendrils Compute as Chip Momentum Builds'),null);
  assert.equal(findEventRule('AI model benchmark shows new reasoning gap')?.eventType,'research_result');
});

test('a dated funding sentence does not turn its date into an organization', () => {
  const quote='In April 2025, DIG Ventures raised €106 million for its third fund.';
  const mentions=organizationMentions('DIG Ventures closes €106 million fund',{subject:'DIG Ventures'},'funding',quote,[{subject:'DIG Ventures',source_quote:quote}]);
  assert.ok(!mentions.some((item)=>item.canonicalName==='In April 2025'));
});

test('a reviewed financing date requires a captured earlier disclosure of the same company and amount', async () => {
  const {reviewedFundingDate} = await import('../build-data-center-v4.mjs');
  const quote='Acme Health raised $700 million in Series C funding.';
  const context={subject:'Acme Health',amount:'$700 million',publishedAt:'2026-07-20',sources:new Map([['SA-original',{raw:{published_at:'2026-07-15',clean_text:quote}}]])};
  const review={status:'accepted',reviewer:'fixture',date:'2026-07-15',source_ref:'SA-original',quote};
  assert.equal(reviewedFundingDate(review,context),'2026-07-15');
  assert.equal(reviewedFundingDate(null,context),'2026-07-20');
  for(const bad of [{...review,date:'2026-07-14'},{...review,quote:'Changed text'},{...review,reviewer:''}])assert.throws(()=>reviewedFundingDate(bad,context),/invalid_reviewed_funding_date/);
  assert.throws(()=>reviewedFundingDate(review,{...context,subject:'Another company'}),/invalid_reviewed_funding_date/);
  assert.throws(()=>reviewedFundingDate(review,{...context,amount:'$70 million'}),/invalid_reviewed_funding_date/);
});

test('rebuilding raw intake preserves accepted reviews only for retained events', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reviewed-facts-'));
  try {
    const kept = {reviewed_classification_id:'REC-kept',event_id:'EV-kept',review_status:'accepted'};
    const removed = {reviewed_classification_id:'REC-removed',event_id:'EV-removed',review_status:'accepted'};
    fs.writeFileSync(path.join(directory,'reviewed-event-classifications.json'),JSON.stringify([kept,removed]));
    const bundle={manifest:{counts:{}},canonical_events:[{event_id:'EV-kept'}],reviewed_event_classifications:[]};
    writeBundle(bundle,date,directory);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'reviewed-event-classifications.json'))),[kept]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'))).counts.reviewed_event_classifications,1);
    writeBundle({...bundle,reviewed_event_classifications:[{...kept,value_id:'updated'}]},date,directory);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'reviewed-event-classifications.json')))[0].value_id,'updated');
  } finally { fs.rmSync(directory,{recursive:true,force:true}); }
});

test("dated industry explainers are not new product releases", () => {
  for (const title of [
    "The Role of Open Source in Enterprise AI in 2026 - MLflow",
    "2026年开源在企业AI中的作用 - MLflow",
    "研判2026！中国AI AGENT（人工智能体）行业核心特征、产业链 - 智研咨询",
  ]) {
    assert.equal(publicEventSourceTitleIssue(title), "industry_overview_not_event_source");
    assert.equal(eventSourceEligibility({raw_qc_decision:"pass"}, {source_url:"https://example.com/article/2026-ai"}, title).accepted, false);
  }
  for (const title of ["MLflow releases AI agent evaluation tools", "智研咨询发布2026年AI行业调研报告", "Acme AI launches a new platform in 2026"]) {
    assert.equal(publicEventSourceTitleIssue(title), "");
  }
});

test("funding claim candidates reject an unrelated financing teaser near the article lead", () => {
  const title = "贝联珠贯获阿里云领投超亿元A轮融资，深耕AI运维领域";
  const subject = "贝联珠贯获阿里云领投超亿元A轮";
  assert.equal(fundingClaimCandidateRelevant({
    start: 129,
    quote: "Millennium Management拟创纪录募资200亿美元，巩固多策略对冲基金行业地位。",
  }, title, subject), false);
  assert.equal(fundingClaimCandidateRelevant({
    start: 643,
    quote: "近日，贝联珠贯完成超亿元A轮融资。",
  }, title, subject), true);
  assert.equal(fundingClaimCandidateRelevant({ start: 0, quote: title }, title, subject), true);
});

test("daily recovery revalidates and reuses existing model decisions", () => {
  const workflow = fs.readFileSync(path.join(root, "agent-workflow/financing/run.mjs"), "utf8");
  assert.match(workflow, /generate-data-center-model-assist[^]*?--reuse-existing=true/u);
});

test("catalog coverage shares public admission and never auto-approves pending entities", () => {
  const entity = { entity_id: "EN-1", canonical_name: "Alta", entity_type: "organization_candidate", verification_status: "verified" };
  const bundle = { entities: [entity], entity_mentions: [{ entity_id: "EN-1" }], canonical_events: [{ event_id: "EV-1", publication_status: "verified", entities: ["EN-1"] }] };
  const frontstage = { meta: { currentDate: date }, companies: [], products: [] };
  const decision = { entity_id: "EN-1", action: "confirm", review_status: "accepted", reviewer: "fixture", canonical: { catalog_type: "company", name: "Alta" } };
  for (const decisions of [[], [{ ...decision, review_status: "pending" }], [{ ...decision, reviewer: "" }]]) {
    const review = { decisions };
    const result = evaluateProjectionCoverage(bundle, frontstage, date, review);
    assert.equal(result.ok, true);
    assert.equal(result.counts.pending_catalog_entities, 1);
    assert.match(result.warnings.join(" "), /Alta/u);
    assert.equal(publicCatalogEntityIds(review).size, 0);
  }
  const accepted = { decisions: [decision] };
  assert.equal(evaluateProjectionCoverage(bundle, frontstage, date, accepted).ok, false);
  assert.equal(evaluateProjectionCoverage(bundle, { ...frontstage, companies: [{ id: "EN-1" }] }, date, accepted).ok, true);
  const merged = { decisions: [{ ...decision, action: "merge", merge_into_entity_id: "EN-2" }, { ...decision, entity_id: "EN-2", action: "correct" }] };
  assert.equal(evaluateProjectionCoverage(bundle, { ...frontstage, companies: [{ id: "EN-2" }] }, date, merged).ok, true);
  assert.equal(evaluateProjectionCoverage(bundle, frontstage, date, merged).ok, false);
  const evidenceLinked = { ...bundle, canonical_events: [{ ...bundle.canonical_events[0], claim_refs: ["CL-1"] }] };
  const linkedReview = { decisions: [decision, { ...decision, entity_id: "EN-2", canonical: { catalog_type: "company", name: "Linked company" }, evidence: { claim_refs: ["CL-1"] } }] };
  assert.equal(evaluateProjectionCoverage(evidenceLinked, { ...frontstage, companies: [{ id: "EN-1" }] }, date, linkedReview).ok, false);
  assert.equal(evaluateProjectionCoverage(evidenceLinked, { ...frontstage, companies: [{ id: "EN-1" }, { id: "EN-2" }] }, date, linkedReview).ok, true);
  const quarantined = evaluateProjectionCoverage(bundle, frontstage, date, { decisions: [{ ...decision, action: "quarantine" }] });
  assert.equal(quarantined.ok, true);
  assert.equal(quarantined.counts.pending_catalog_entities, 0);
  assert.equal(evaluateProjectionCoverage({ ...bundle, entity_mentions: [] }, frontstage, date).ok, false);
  assert.equal(evaluateProjectionCoverage({ ...bundle, canonical_events: [{ event_id: "EV-1", publication_status: "verified", entities: [] }] }, frontstage, date).ok, false);
  assert.equal(evaluateProjectionCoverage({ ...bundle, canonical_events: [{ event_id: "EV-1", publication_status: "verified", entities: ["missing"] }] }, frontstage, date).ok, false);
  const productBundle = { ...bundle, entities: [{ ...entity, entity_type: "product_candidate" }] };
  const productReview = { decisions: [{ ...decision, canonical: { catalog_type: "product", name: "Alta" } }] };
  assert.equal(evaluateProjectionCoverage(productBundle, { ...frontstage, products: [{ id: "wrong", name: "Alta" }] }, date, productReview).ok, false);
  assert.equal(evaluateProjectionCoverage(productBundle, { ...frontstage, products: [{ id: "EN-1", name: "Alta" }] }, date, productReview).ok, true);
});

test("technical tag exclusions are scoped to the matching evidence sentence", () => {
  const claim = {
    claim_id: "CL-tag-segment",
    source_quote: "The company launched AI agent 0.5 with ROCm.ai.Support remains available from a human agent。智能体可以执行任务；人工代理负责支持。",
    source_span: { start: 0, end: 89 },
  };
  const tags = tagAssertionsForClaim(claim, taxonomyMatchers(taxonomy));
  assert.equal(tags.some((item) => item.tag_id === "agentic_execution"), true);

  const excluded = tagAssertionsForClaim({
    ...claim,
    claim_id: "CL-tag-excluded",
    source_quote: "A human agent handles every request.",
  }, taxonomyMatchers(taxonomy));
  assert.equal(excluded.some((item) => item.tag_id === "agentic_execution"), false);
});

test("founder biographies and investor backgrounds cannot classify the funded company", () => {
  const biography = "创始人曾在一家自动驾驶公司担任COO，也有过具身智能的工作经历。";
  assert.equal(taxonomyEvidenceSegmentRelevant(biography), false);
  const biographyTags = tagAssertionsForClaim({
    claim_id: "CL-founder-biography",
    claim_type: "funding",
    source_quote: biography,
    source_span: { raw_id: "RAW-1", start: 0, end: biography.length },
  }, taxonomyMatchers(taxonomy));
  assert.equal(biographyTags.some((item) => item.tag_id === "embodied_ai"), false);

  const investor = "The investor previously backed several robotics and embodied AI startups.";
  assert.equal(taxonomyEvidenceSegmentRelevant(investor), false);
  const company = "Acme builds embodied AI software for autonomous warehouse robots.";
  assert.equal(taxonomyEvidenceSegmentRelevant(company), true);
});

test("translated double-dash titles preserve an evidence-backed organization mention", () => {
  const mentions = organizationMentions(
    "蒙德·迪夫林--用克隆人智能体管理办公室的开源多智能体工具",
    { subject: "", action: "product_release", object: "open source multi-agent tool" },
    "product_release",
    "The app is open source and runs on your laptop forever.",
    [{ subject: "Munder Difflin", source_quote: "The app is open source and runs on your laptop forever." }],
  );
  assert.deepEqual(mentions, [{
    canonicalName: "蒙德·迪夫林",
    mentionText: "蒙德·迪夫林",
    start: 0,
    source: "title_original",
    verified: false,
  }]);
});

test("lawsuit claims resolve Twitch from exact title and Claim evidence", () => {
  const quote = "一名 Twitch 主播已针对该平台及其母公司亚马逊提起拟议的集体诉讼，声称创作者内容被用于生成式 AI 训练。";
  const mentions = organizationMentions(
    "Twitch 因使用主播内容训练亚马逊 AI 面临集体诉讼",
    { subject: "Twitch 因使用主播内容训练亚马逊 AI 面临集体", action: "诉讼", object: "" },
    "lawsuit_settlement",
    quote,
    [{ subject: "Twitch 因使用主播内容训练亚马逊 AI 面临集体", source_quote: quote }],
  );
  assert.deepEqual(
    mentions.map((item) => [item.canonicalName, item.verified]),
    [["Twitch", true]],
  );
});

test("registered headline aliases remain candidates until accepted Claim evidence verifies them", () => {
  const titleOnly = organizationMentions(
    "快手：国家人工智能基金向北京可灵注入现金资本14亿元",
    { subject: "Charoen Pokphand Robot Limited（正大机器人）", action: "注入现金资本", object: "北京可灵" },
    "capital_investment",
    "国家人工智能基金及正大机器人各自同意作为额外投资者成为增资协议的订约方，并分别向北京可灵注入现金资本人民币14亿元及约1929万美元。",
    [{
      subject: "Charoen Pokphand Robot Limited（正大机器人）",
      source_quote: "国家人工智能基金及正大机器人各自同意作为额外投资者成为增资协议的订约方，并分别向北京可灵注入现金资本人民币14亿元及约1929万美元。",
    }],
  );
  assert.deepEqual(
    titleOnly.filter((item) => item.canonicalName === "Kuaishou").map((item) => [item.source, item.verified]),
    [["title_original", false]],
  );

  const claimBacked = organizationMentions(
    "快手：北京可灵获得增资",
    { subject: "快手", action: "增资", object: "北京可灵" },
    "capital_investment",
    "快手宣布北京可灵获得新一轮增资。",
    [{ subject: "快手", source_quote: "快手宣布北京可灵获得新一轮增资。" }],
  );
  assert.deepEqual(
    claimBacked.filter((item) => item.canonicalName === "Kuaishou").map((item) => item.verified),
    [true],
  );
});

test("accepted Chinese funding Claims expose the exact legal company as a verified organization", () => {
  const quote = "近日，国内AI智能体全栈技术研发企业——上海以太之心科技有限公司（以下简称“以太之心”）宣布完成数千万种子轮融资。";
  const mentions = organizationMentions(
    "AI智能体基础设施公司“以太之心”完成数千万种子轮融资",
    { subject: "AI智能体基础设施公司“以太之心”", action: "完成", object: "数千万种子轮融资" },
    "funding",
    quote,
    [{ subject: "AI智能体基础设施公司“以太之心”", source_quote: quote }],
  );
  assert.ok(mentions.some((item) => (
    item.canonicalName === "上海以太之心科技有限公司"
    && item.source === "claim_evidence"
    && item.verified === true
  )));
});

test("localized action and attributed research titles preserve Claim-backed candidate names", () => {
  const cases = [
    ["Caterpillar 将采矿自动化经验应用于 AI 部署", "Caterpillar 将采矿自动化经验应用于 AI", "Industrial heavyweight Caterpillar is using its experience to deploy AI.", "Caterpillar"],
    ["巴克莱研究：AI 模型公司的成本结构", "undisclosed_subject", "这一结论来自巴克莱 8 月 28 日发布的 AI 行业单位经济模型研究报告。", "巴克莱"],
  ];
  for (const [title, subject, quote, name] of cases) {
    const mentions = organizationMentions(title, { subject }, "research_result", quote, [{ subject, source_quote: quote }]);
    assert.ok(mentions.some(item => item.canonicalName === name && item.verified === false && item.start === 0));
    assert.ok(!mentions.some(item => item.canonicalName.includes("将采矿")));
  }
  const absent = organizationMentions("Caterpillar 将采矿自动化经验应用于 AI 部署", { subject: "undisclosed_subject" }, "deployment", "The company is testing a tool.", []);
  assert.ok(!absent.some(item => item.canonicalName === "Caterpillar"));
  const generic = organizationMentions("最新研究：AI 模型公司的成本结构", { subject: "undisclosed_subject" }, "research_result", "最新研究揭示了成本结构。", [{ subject: "undisclosed_subject", source_quote: "最新研究揭示了成本结构。" }]);
  assert.ok(!generic.some(item => item.canonicalName === "最新"));
});

test("an attributed AI economics research report is not a product release", () => {
  const title = "巴克莱研究：AI 模型公司每赚 100 美元，约 35 至 40 美元流向三大云巨头";
  const quote = "这一结论来自巴克莱 8 月 28 日发布的 AI 行业单位经济模型研究报告。";
  assert.equal(findEventRule(title, quote).eventType, "research_result");
  assert.equal(findEventRule("巴克莱研究：AI 模型公司的成本……", quote), null);
  assert.equal(findEventRule("Acme 发布 AI 研究工具", "Acme 发布 AI 研究工具，用于检索论文。").eventType, "product_release");
  assert.equal(findEventRule(
    "探索太阳风暴早期预警：AI 提前 9.24 小时捕捉太阳活动区信号",
    "由美国新泽西理工学院（NJIT）牵头的科研团队发布最新研究，成功打造出机器学习模型 EarlyDetect。",
  ).eventType, "research_result");
});

test("facet matching does not treat trailing retrieval metadata as event evidence", () => {
  const facets = facetAssertionsForClaim({
    claim_id: "CL-facet-metadata",
    claim_type: "partnership",
    object: "Across AI",
    source_quote: "SK Group and NVIDIA Expand Strategic Partnership Across AI. / query=edge AI device customer deployment manufacturing / intent=find_customer_case",
    source_span: { start: 0, end: 142 },
  }, facetMatchers(taxonomy));
  assert.equal(facets.some((item) => item.value_id === "ai_device"), false);
});

test("DeepSeek V4 translates source titles through its chat completion endpoint", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.DEEPSEEK_API_KEY;
  const originalModel = process.env.DEEPSEEK_MODEL;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.DEEPSEEK_MODEL;
    else process.env.DEEPSEEK_MODEL = originalModel;
  });

  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.DEEPSEEK_MODEL = "deepseek-v4-flash";
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "deepseek-v4-flash");
    assert.deepEqual(body.thinking, { type: "disabled" });
    assert.equal(options.headers.authorization, "Bearer test-key");
    return {
      ok: true,
      async json() {
        return { choices: [{ message: { content: "Acme 发布 AI 工作流平台" } }] };
      },
    };
  };

  const result = await generateSourceTitleTranslation("Acme Launches AI Workflow Platform", {
    provider: "deepseek",
    timeoutMs: 1000,
  });
  assert.deepEqual(result, {
    titleZh: "Acme 发布 AI 工作流平台",
    status: "translated",
    method: "deepseek_title_translation",
    model: "deepseek-v4-flash",
  });
  assert.equal(isApprovedSourceTitleTranslation({ generatedBy: result.method }), true);
  assert.equal(sourceTitleFactsPreserved("Aina Raises $5.5 Mn", "Aina 获得 550 万美元融资"), true);
  assert.equal(sourceTitleFactsPreserved("Aina Raises $5.5 Mn", "Aina 获得 450 万美元融资"), false);
  assert.equal(sourceTitleFactsPreserved("Aina Raises $5.5 Mn", "Aina 获得 550 万卢比融资"), false);
  assert.equal(sourceTitleFactsPreserved("Parloa triples valuation to $3 billion", "Parloa 估值翻三倍至 30 亿美元"), true);
  assert.equal(sourceTitleFactsPreserved(
    "Anthropic locks in 45-billion-dollar compute deal with Nscale ahead of IPO",
    "Anthropic 在 IPO 前与 Nscale 敲定 450 亿美元算力交易",
  ), true);
});

test("DeepSeek translations with changed monetary facts are rejected", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = originalKey;
  });

  process.env.DEEPSEEK_API_KEY = "test-key";
  const usedModels = [];
  globalThis.fetch = async (_url, options) => {
    usedModels.push(JSON.parse(options.body).model);
    return { ok: true, async json() {
      return { choices: [{ message: { content: "Aina 获 Info Edge 等投资 450 万美元，打造 AI 硬件接口" } }] };
    } };
  };

  const result = await generateSourceTitleTranslation(
    "Aina Raises $5.5 Mn From Info Edge, Others To Build AI Hardware Interface",
    { provider: "deepseek", timeoutMs: 1000 },
  );
  assert.deepEqual(result, {
    titleZh: "",
    status: "needs_ingestion_translation",
    method: "title_translation_generator_failed",
    failures: [
      { provider: "deepseek", reason: "title_facts_or_quality_rejected", attempt: 1, model: usedModels[0], model_pass: 1, translated_title: "Aina 获 Info Edge 等投资 450 万美元，打造 AI 硬件接口" },
      { provider: "deepseek", reason: "title_facts_or_quality_rejected", attempt: 1, model: usedModels[1], model_pass: 2, translated_title: "Aina 获 Info Edge 等投资 450 万美元，打造 AI 硬件接口" },
    ],
  });
  assert.equal(usedModels.length, 2);
});

test("product-name-only mixed titles do not require artificial translation", () => {
  assert.equal(sourceTitleNeedsChineseTranslation("Claude Fable 5 和 Claude Mythos 5"), false);
  assert.equal(sourceTitleNeedsChineseTranslation("Grok 4.5 🤖, GPT-Live 🎙️, SWE-1.7 👨‍💻"), false);
  assert.equal(sourceTitleNeedsChineseTranslation("Parloa triples valuation to $3 billion"), true);
});

test("a versioned technical source title is displayed exactly as published", () => {
  const sourceTitle = "llm-chat-completions-server 0.1a0";
  assert.equal(buildEventDisplayTitle({
    rawDocument: {
      title_original: sourceTitle,
      title_zh: sourceTitle,
    },
  }), sourceTitle);
});

test("publisher decorations are removed from pipe-delimited Chinese source titles", () => {
  assert.equal(buildEventDisplayTitle({
    rawDocument: {
      title_original: "灵初智能已完成20亿融资，获国家队资本投资 | 华兴交易",
      title_zh: "灵初智能已完成20亿融资，获国家队资本投资 | 华兴交易",
    },
  }), "灵初智能已完成20亿融资，获国家队资本投资");
  assert.equal(buildEventDisplayTitle({
    rawDocument: {
      title_original: "锡创动态 | 穹彻智能完成新一轮融资，锡创投加码人工智能大脑赛道",
      title_zh: "锡创动态 | 穹彻智能完成新一轮融资，锡创投加码人工智能大脑赛道",
    },
  }), "穹彻智能完成新一轮融资，锡创投加码人工智能大脑赛道");
});

test("a version-only developer package release does not become a commercial or hardware event", () => {
  const quote = "Release: llm-chat-completions-server 0.1a0";
  const source = entry(
    "versioned-developer-package",
    "llm-chat-completions-server 0.1a0",
    `${quote}\nThis experimental utility supports OpenAI Chat Completion style requests where each incoming message extends the previous conversation. It is a small developer package published from a personal builder blog, not a company product launch or a physical server release.`,
    { source_type: "builder" },
  );
  const bundle = buildBundle(
    [source],
    taxonomy,
    date,
    "2026-07-16T00:00:00.000Z",
    {
      modelAssist: {
        candidates: [
          acceptedModelCandidate(source, [{
            event_type: "product_release",
            subject: "llm-chat-completions-server",
            object: "0.1a0",
            evidence_index: 0,
          }], [{
            start: 0,
            end: quote.length,
            quote,
          }]),
        ],
      },
    },
  );

  assert.equal(bundle.canonical_events.length, 0);
  assert.equal(bundle.hardware_facts.length, 0);
  assert.ok(bundle.qa_queue.some(
    (item) => item.reason === "versioned_developer_package_not_commercial_event",
  ));
});

test("stable developer package releases do not become commercial or hardware events", () => {
  const quote = "发布：mcp-server-kit v2.1.0";
  const source = entry(
    "stable-developer-package",
    "mcp-server-kit v2.1.0 发布",
    `${quote}\nThis is a developer package release for a software protocol server, not a company product launch or a physical server release.`,
    { source_type: "builder" },
  );
  const bundle = buildBundle(
    [source],
    taxonomy,
    date,
    "2026-07-16T00:00:00.000Z",
    {
      modelAssist: {
        candidates: [
          acceptedModelCandidate(source, [{
            event_type: "product_release",
            subject: "mcp-server-kit",
            object: "v2.1.0",
            evidence_index: 0,
          }], [{
            start: 0,
            end: quote.length,
            quote,
          }]),
        ],
      },
    },
  );

  assert.equal(bundle.canonical_events.length, 0);
  assert.equal(bundle.hardware_facts.length, 0);
  assert.ok(bundle.qa_queue.some(
    (item) => item.reason === "versioned_developer_package_not_commercial_event",
  ));
});

test("source title translation cannot omit explicit AI semantics", () => {
  assert.equal(titleTranslationLooksUsable("Bayer Uses AI to Cut Errors by 70%", "拜耳将错误减少 70%"), false);
  assert.equal(titleTranslationLooksUsable("Bayer Uses AI to Cut Errors by 70%", "拜耳利用 AI 将错误减少 70%"), true);
});

test("source title translation preserves the Situational Awareness organization name", () => {
  assert.equal(titleTranslationLooksUsable("The loss of Situational Awareness", "情境感知的缺失"), false);
  assert.equal(titleTranslationLooksUsable("The loss of Situational Awareness", "Situational Awareness 的失利"), true);
});

test("source title normalization removes a trailing publisher suffix", () => {
  assert.equal(normalizeSourceTitleTranslation("Maybern MCP 已上线 | Maybern"), "Maybern MCP 已上线");
  assert.equal(normalizeSourceTitleTranslation("SambaNova | The Fastest AI Inference Platform"), "SambaNova | The Fastest AI Inference Platform");
});

test("placeholder source title is repaired from captured article text", () => {
  assert.equal(sourceTitleFromCapturedPayload({
    title: "-",
    clean_text: "Bespoke Labs Raises $40M to Build Environments that Enable Reliable Agents - My Framer Site\nBlog",
  }), "Bespoke Labs Raises $40M to Build Environments that Enable Reliable Agents");
});

test("truncated discovery title is repaired only by a matching captured article title", () => {
  assert.equal(sourceTitleFromCapturedPayload({
    title: "Wonderful Raises $550 Million Series C to Scale the AI Operating ...",
    clean_text: "Wonderful Raises $550 Million Series C to Scale the AI Operating System for the Enterprise\nWonderful Raises $550M Series C",
  }), "Wonderful Raises $550 Million Series C to Scale the AI Operating System for the Enterprise");
  assert.equal(sourceTitleFromCapturedPayload({
    title: "Wonderful Raises $550 Million Series C to Scale the AI Operating ...",
    clean_text: "Unrelated navigation title\nWonderful Raises $550M Series C",
  }), "Wonderful Raises $550 Million Series C to Scale the AI Operating ...");
  assert.equal(sourceTitleFromCapturedPayload({
    title: "《深圳市加快打造人工智能先锋城市行动计划（2025—2026年 ...",
    clean_text: "《深圳市加快打造人工智能先锋城市行动计划（2025—2026年）》发布 · 一、发展目标 · 二、加速推进全域全时全场景应用 / query=人工智能产业园 / intent=verify_company_action / path=hardware_capex",
  }), "《深圳市加快打造人工智能先锋城市行动计划（2025—2026年 ...");
  assert.equal(sourceTitleFromCapturedPayload({
    title: "GPT-6 Astra is the first model making OpenAI willing to declare the \"AGI era\"",
    clean_text: "GPT-6 Astra is the first model making OpenAI willing to declare the \"AGI era\"",
  }), "GPT-6 Astra is the first model making OpenAI willing to declare the \"AGI era\"");
});

function entry(id, title, body, extra = {}) {
  return {
    file: path.join(root, `fixtures/${id}.json`),
    raw: {
      raw_id: id,
      title,
      original_url: `https://example.com/${id}`,
      canonical_url: `https://example.com/${id}`,
      source_name: "Example News",
      source_type: "news",
      source_role: "resolved_original_source",
      published_at: `${date}T01:00:00.000Z`,
      collected_at: `${date}T02:00:00.000Z`,
      language: "en",
      clean_text: body,
      content_hash: id,
      extraction_method: "fixture",
      ...extra
    }
  };
}

function acceptedModelCandidate(sourceEntry, claims, evidence) {
  return {
    candidate_id: `MAC-${sourceEntry.raw.raw_id}`,
    task_type: "claim_extraction",
    asset_id: `QA-${sourceEntry.raw.raw_id}`,
    source_ref: sourceArtifact(sourceEntry.raw, sourceEntry.file).source_artifact_id,
    status: "accepted",
    proposal: { claims },
    evidence,
  };
}

test('approved mixed-language funding title parses the recipient without changing the original source', async () => {
  const original = 'calai联合创始人zachyadegari推出ai智能体新公司persona完成1000万美元融资_大风号';
  const translated = 'Persona 完成 1000 万美元融资，由 Cal AI 联合创始人 Zach Yadegari 创立';
  const quote = '品玩10月9日讯，据 TechCrunch 报道，Cal AI的少年联合创始人Zach Yadegari已推出新的AI智能体创业公司Persona，并完成1000万美元融资。';
  const source = entry('persona-mixed-title', original, quote, {
    title_zh: translated, title_translation_method: 'source_title_translation_db',
    published_at: '2026-10-09', collected_at: '2026-10-13T00:00:00Z',
  });
  const bundle = buildBundle([source], taxonomy, '2026-10-13', '2026-10-13T00:00:00Z');
  const event = bundle.canonical_events.find(row => row.event_type === 'funding');
  assert.ok(event);
  assert.equal(bundle.raw_documents[0].title_original, original);
  const claim = bundle.claims.find(row => row.claim_type === 'funding');
  assert.equal(claim.subject, 'Persona');
  assert.equal(claim.source_quote, quote);
  assert.equal(quote.slice(claim.source_span.start, claim.source_span.end), claim.source_quote);
  assert.ok(bundle.entities.some(row => row.canonical_name === 'Persona'));
  assert.ok(!bundle.entities.some(row => row.canonical_name === 'calai联合'));
  const {fundingEventAggregationKey, sameFundingDisclosureForReuse, selectFundingEventsForGeneration} = await import('../generate-funding-insights-deepseek.mjs');
  const company = bundle.entities.find(row => row.canonical_name === 'Persona');
  const card = {triggered_by_event_id:'EV-already-published', company:{entity_id:company.entity_id,name:'Persona'}, aggregation:{key:`${company.entity_id}|undisclosed|USD:exact:10000000:::|2026-10-08`}, financing:{round:'轮次未披露',amount:'$10M',announced_at:'2026-10-08'}};
  const selection = selectFundingEventsForGeneration([event], {
    publishedCards:[card], eventAggregationKey:e=>fundingEventAggregationKey(e,{...bundle,claims:bundle.claims,entities:bundle.entities}),
    publishedCardMatchesEvent:(e,c)=>sameFundingDisclosureForReuse(e,c,bundle.claims),
  });
  assert.equal(selection.pending.length,0);
  assert.equal(selection.deduplicated[0]?.event_id,event.event_id);
  for(const financing of [{...card.financing,amount:'$5M'},{...card.financing,announced_at:'2026-09-01'}]){
    const changed=selectFundingEventsForGeneration([event],{publishedCards:[{...card,financing}],eventAggregationKey:e=>fundingEventAggregationKey(e,bundle),publishedCardMatchesEvent:(e,c)=>sameFundingDisclosureForReuse(e,c,bundle.claims)});
    assert.equal(changed.pending.length,1);
  }
});

test('funding parsing ignores unapproved or amount-changing title translations and strips only known publisher suffixes', () => {
  const original='calai联合创始人zachyadegari推出ai智能体新公司persona完成1000万美元融资_大风号';
  const body='Cal AI的联合创始人推出新的AI智能体创业公司Persona，并完成1000万美元融资。';
  for(const extra of [
    {title_zh:'Persona 完成 1000 万美元融资',title_translation_method:'provider_guess'},
    {title_zh:'Persona 完成 2000 万美元融资',title_translation_method:'source_title_translation_db'},
  ]){
    const bundle=buildBundle([entry('persona-unapproved',original,body,extra)],taxonomy,date,`${date}T00:00:00Z`);
    // The translation is ignored; the independent body now identifies Persona.
    assert.equal(bundle.claims.find(row=>row.claim_type==='funding')?.subject,'Persona');
    assert.ok(!bundle.claims.some(row=>/2000/u.test(row.object)));
  }
  assert.equal(normalizeEventTitle('Persona完成1000万美元融资_大风号'),'Persona完成1000万美元融资');
  assert.equal(normalizeEventTitle('Persona_AI raises $10M'),'Persona_AI raises $10M');
});

test('mangled founder headline recovers the startup from an original body without a manual translation', async () => {
  const original='calai联合创始人zachyadegari推出ai智能体新公司persona完成1000万美元融资_大风号';
  const body='品玩10月9日讯，据TechCrunch报道，Cal AI的少年联合创始人Zach Yadegari已推出新的AI智能体创业公司Persona，并完成1000万美元融资。';
  const bundle=buildBundle([entry('persona-original-only',original,body)],taxonomy,date,date+'T00:00:00Z');
  const claim=bundle.claims.find(row=>row.claim_type==='funding');
  assert.equal(claim.subject,'Persona');
  assert.equal(claim.object,'1000万美元');
  assert.equal(bundle.raw_documents[0].title_original,original);
  assert.equal(body.slice(claim.source_span.start,claim.source_span.end),claim.source_quote);
  assert.ok(!bundle.entities.some(row=>row.canonical_name==='calai联合'));
  const {subjectCompanyForEvent}=await import('../funding-insight-v1-utils.mjs');
  const event=bundle.canonical_events.find(row=>row.event_type==='funding');
  assert.equal(subjectCompanyForEvent(event,bundle.entities,{},bundle.claims)?.canonical_name,'Persona');
  const {repairFundingHeadlineIdentity}=await import('../build-data-center-v4.mjs');
  for(const unsupported of [
    body.replace('1000万','2000万'),
    body.replace('万美元','万欧元'),
    body.replace('并完成','并未完成'),
    body.replace('并完成','参与另一家公司完成'),
    original,
  ])assert.equal(repairFundingHeadlineIdentity(original,unsupported,{subject:original}),null);
});

test('reviewed financing rounds do not merge through a shared investor and amount', () => {
  const inputs = [
    entry('funded-xai', 'xAI raises $20 billion in Series E', 'xAI has raised $20 billion in Series E funding. Nvidia participated. The company builds large language models.'),
    entry('funded-openai', 'OpenAI raises $20 billion in Series G', 'OpenAI has raised $20 billion in Series G funding. Nvidia participated. The company builds large language models.'),
  ];
  const sourceRefs = inputs.map(item => sourceArtifact(item.raw, item.file).source_artifact_id);
  const result = buildBundle(inputs, taxonomy, date, `${date}T00:00:00Z`, {
    targetedFundingPolicy: { round_identity_source_refs: sourceRefs },
  });
  assert.equal(result.canonical_events.length, 2);
  assert.ok(result.canonical_events.every(event => event.source_refs.length === 1));
});

test('software development agents provide explicit AI product evidence', () => {
  assert.equal(eventAiRelevanceEvidence({claims:[{source_quote:'Droids are software development agents that operate autonomously.'}],eventType:'funding'}).accepted,true);
  assert.equal(eventAiRelevanceEvidence({claims:[{source_quote:'The company hires agents for software development sales.'}],eventType:'funding'}).accepted,false);
});

test("a cross-linked AI snippet cannot publish an unrelated entity-free headline", () => {
  const bundle = buildBundle([
    entry(
      "cross-linked-expo",
      "第二十一届中国国际中小企业博览会在广州开幕-金融界",
      "第二十一届中国国际中小企业博览会在广州开幕。李飞飞推出首个多模态世界模型，AI迎来里程碑！",
      { language: "zh" },
    ),
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.ok(bundle.qa_queue.some((item) => item.reason === "event_entity_unresolved"));
});

test("a publisher inferred only from the source URL cannot admit an entity-free event", () => {
  const bundle = buildBundle([
    entry(
      "publisher-only-report",
      "AI agent customer service platform launches for enterprise customers",
      "The AI agent customer service platform launched for enterprise customers.",
      {
        original_url: "https://www.intercom.com/customer-transformation-report",
        canonical_url: "https://www.intercom.com/customer-transformation-report",
      },
    ),
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.ok(bundle.qa_queue.some((item) => item.reason === "event_entity_unresolved"));
});

test("URL-less SourceArtifact ids use repository-relative paths", () => {
  const file = path.join(root, "01-SiteV2/content/01-raw/originals/2026-07-20/r-001.json");
  const raw = { content_hash: "same-content", source_name: "Source without URL" };
  const artifact = sourceArtifact(raw, file);
  const stableIdentity = "01-SiteV2/content/01-raw/originals/2026-07-20/r-001.json|same-content";
  const expectedId = `SA-${crypto.createHash("sha256").update(stableIdentity).digest("hex").slice(0, 16)}`;

  assert.equal(artifact.source_artifact_id, expectedId);
});

test("URL-less restored SourceArtifact ids honor the accepted intake identity", () => {
  const raw = { content_hash: "same-content", source_name: "Source without URL" };
  const artifact = sourceArtifact(raw, path.join(root, "private-evidence", "moved.json"), {
    source_artifact_id: "SA-accepted-intake-id",
  });

  assert.equal(artifact.source_artifact_id, "SA-accepted-intake-id");
});

test("opinion article does not become a regulation or hardware event", () => {
  const bundle = buildBundle([
    entry("opinion", "Lorde says AI glasses are not sexy", "Lorde says AI glasses are not sexy. A related lawsuit is mentioned later in background material. Most Popular\nApple sues another company.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events.length, 0);
  assert.equal(bundle.hardware_records.length, 0);
  assert.equal(bundle.qa_queue[0].reason, "opinion_without_source_bounded_event");
});

test("scrubbed financing stays withdrawn in the factual bundle", () => {
  const bundle = buildBundle([
    entry("scrubbed-funding", "AI research startup Listen Labs scrubbed a $1.5B funding round for Salesforce talks",
      "Listen Labs signed a term sheet for a $125 million Series C at a $1.5 billion valuation. But that round never closed.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_status, "withdrawn");
  assert.equal(bundle.canonical_events[0].publication_status, "withdrawn");
  assert.ok(bundle.claims.length > 0, "retain source-bounded evidence");
  assert.equal(eventStatus("Acme AI raises $10 million for its data-scrubbing product", "", "funding"), "completed");
});

test("Chinese prospective funding headline remains incomplete despite the word financing", () => {
  const bundle = buildBundle([
    entry("prospective-funding", "OpenAI又要融资了：1.2万亿美元估值，谁还敢接下一棒？",
      "OpenAI正在就新一轮私募融资与投资者展开初步接触，潜在估值或达1.2万亿美元以上。")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events[0].event_status, "in_progress");
  assert.equal(bundle.canonical_events[0].publication_status, "partial");
  assert.ok(bundle.claims.length > 0);
  assert.equal(eventStatus("Acme AI完成新一轮融资", "公司计划明年融资。", "funding"), "completed");
});

test("pending funding is represented as disputed and never projected", () => {
  const bundle = buildBundle([
    entry("pending-funding", "Acme AI in talks to raise $200 million Series B", "Acme AI is in talks to raise about $200 million at a $2 billion valuation. Talks are ongoing and the deal may not be final.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events[0].event_type, "funding");
  assert.equal(bundle.canonical_events[0].event_status, "disputed");
  assert.equal(bundle.canonical_events[0].publication_status, "disputed");
  assert.equal(bundle.fde_records.length, 0);
  assert.equal(bundle.hardware_records.length, 0);
});

test("rumor disclosure in source evidence keeps an acquisition unconfirmed", () => {
  const bundle = buildBundle([
    entry(
      "acquisition-rumor-in-body",
      "OpenRouter receives acquisition interest from technology companies",
      "消息称 OpenRouter 已收到多家大型科技公司的潜在收购意向，目前该消息仍停留在传闻阶段。"
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "acquisition");
  assert.equal(bundle.canonical_events[0].event_status, "rumored");
  assert.equal(bundle.canonical_events[0].publication_status, "disputed");
});

test("duplicate funding sources cluster and preserve status conflict", () => {
  const bundle = buildBundle([
    entry("funding-confirmed", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round."),
    entry("funding-pending", "Acme AI in talks to raise $10 million", "Acme AI is in talks to raise $10 million. The deal may not be final.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].source_refs.length, 2);
  assert.equal(bundle.canonical_events[0].publication_status, "disputed");
  assert.equal(bundle.event_conflicts.length, 1);
});

test("portfolio-sale reporting becomes one acquisition event across source headlines", () => {
  const techCrunchQuote = "Situational Awareness, an AI hedge fund, has sold the majority of its public stock portfolio to Ken Griffin's Citadel.";
  const retainedQuote = "Situational Awareness continues to hold its private investment in Anthropic.";
  const vergeQuote = "Situational Awareness, the AI hedge fund, has sold most of its entire public stock portfolio to Ken Griffin's Citadel.";
  const techCrunch = entry("situational-techcrunch", "AI hedge fund Situational Awareness may have sold its public portfolio, but it still has its Anthropic shares", `${retainedQuote}\n${techCrunchQuote}`, {
    title_zh: "AI 对冲基金 Situational Awareness 可能已出售公开投资组合，但仍持有 Anthropic 股份",
  });
  const verge = entry("situational-verge", "The loss of Situational Awareness", vergeQuote, {
    title_zh: "Situational Awareness 的失利",
  });
  const modelAssist = {
    candidates: [
      acceptedModelCandidate(techCrunch, [
        { event_type: "capital_investment", subject: "Situational Awareness", object: "Anthropic shares", evidence_index: 0 },
        { event_type: "acquisition", subject: "Citadel", object: "majority of Situational Awareness's public stock portfolio", evidence_index: 1 },
      ], [
        { start: 0, end: retainedQuote.length, quote: retainedQuote },
        { start: retainedQuote.length + 1, end: retainedQuote.length + 1 + techCrunchQuote.length, quote: techCrunchQuote },
      ]),
      acceptedModelCandidate(verge, [
        { event_type: "financial_performance", subject: "Situational Awareness", object: "public stock portfolio sold to Citadel", evidence_index: 0 },
      ], [
        { start: 0, end: vergeQuote.length, quote: vergeQuote },
      ]),
    ],
  };

  const bundle = buildBundle([techCrunch, verge], taxonomy, date, "2026-07-16T00:00:00.000Z", { modelAssist });

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "acquisition");
  assert.equal(bundle.canonical_events[0].source_refs.length, 2);
  assert.equal(bundle.canonical_events[0].display_title_zh, techCrunch.raw.title_zh);
});

test("same URL snapshots use content-addressed source IDs and identical captures are deduplicated", () => {
  const sameUrl = "https://example.com/versioned";
  const first = entry("snapshot-a", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round.", {
    original_url: sameUrl,
    canonical_url: sameUrl,
    content_hash: "content-a"
  });
  const duplicate = entry("snapshot-a-copy", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round.", {
    original_url: sameUrl,
    canonical_url: sameUrl,
    content_hash: "content-a"
  });
  const update = entry("snapshot-b", "Acme AI raises $20 million", "Acme AI raised $20 million in a later financing round.", {
    original_url: sameUrl,
    canonical_url: sameUrl,
    content_hash: "content-b"
  });
  const bundle = buildBundle([first, duplicate, update], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.source_artifacts.length, 2);
  assert.equal(bundle.raw_documents.length, 2);
  assert.equal(new Set(bundle.source_artifacts.map((item) => item.source_artifact_id)).size, 2);
  assert.equal(new Set(bundle.raw_documents.map((item) => item.raw_id)).size, 2);
  assert.equal(new Set(bundle.claims.map((item) => item.claim_id)).size, bundle.claims.length);
});

test("guides and implementation explainers do not become deployment events", () => {
  const bundle = buildBundle([
    entry("cost-guide", "Cost to Implement AI Customer Support for Software Startups in 2026", "This guide explains the cost to implement AI customer support for startups."),
    entry("fde-guide", "Forward Deployed Engineer (FDE): The Essential 2026 Guide", "This guide explains the forward deployed engineer role."),
    entry("how-case", "How Forward Deployed Engineers Transformed Customer Outcomes", "This article explains how forward deployed engineers work with customers.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
});

test("an FDE role interview does not become an enterprise implementation event", () => {
  const bundle = buildBundle([
    entry(
      "fde-role-interview",
      "Q&A: A look at forward-deployed engineers, AWS style",
      "Hot AI companies are talking about forward-deployed engineers. The interview explains how teams deploy AI tools, work at customer sites, and integrate systems into enterprise workflows."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.equal(bundle.fde_records.length, 0);
});

test("blocked, community, and launch-index sources do not become canonical events", () => {
  const bundle = buildBundle([
    entry("blocked-source", "Hugging Face Releases Experimental AI Agent for Computers", "Hugging Face released an experimental AI computer agent.", {
      raw_qc_decision: "block",
      extraction_quality: "failed"
    }),
    entry("community-source", "Hugging Face releases free AI computer agent", "Hugging Face released a free AI computer agent.", {
      original_url: "https://www.facebook.com/groups/example/posts/123/",
      canonical_url: "https://www.facebook.com/groups/example/posts/123/",
      raw_qc_decision: "allow_with_degradation",
      extraction_quality: "low"
    }),
    entry("launch-index", "Launch HN: Chamber – An AI Teammate for GPU Infrastructure", "Chamber launched an AI teammate for GPU infrastructure.", {
      original_url: "https://example.com/",
      canonical_url: "https://example.com/"
    })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.deepEqual(
    new Set(bundle.qa_queue.map((item) => item.reason)),
    new Set(["raw_source_quality_block", "community_source_requires_original_event_source", "homepage_requires_original_event_source"])
  );
});

test("funding amounts with equivalent units cluster into one canonical event", () => {
  const bundle = buildBundle([
    entry("funding-million", "InstaLILY Raises $60 Million Series B", "InstaLILY raised $60 million in a Series B financing round for its AI teammates."),
    entry("funding-short-unit", "InstaLILY raises $60M", "InstaLILY raised $60M to expand its AI teammate platform.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].source_refs.length, 2);
});

test("funding claims exclude adjacent fundraising metrics, links, and section headings", () => {
  const bundle = buildBundle([
    entry(
      "ontora-funding-evidence",
      "Ontora Raised $700K for Its Enterprise AI Platform Before Officially Opening Its Round",
      [
        "Ontora launches the discovery layer for AI transformation.",
        "- $700K raised before officially opening our round",
        "- 80+ inbound VC calls already lined up for our fundraise",
        "https://www.youtube.com/watch?",
        "2. What Ontora does for your company:",
      ].join("\n"),
      { title_zh: "企业级 AI 平台 Ontora 已融资 70 万美元" },
    ),
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.claims.length, 1);
  assert.equal(bundle.claims[0].source_quote, "- $700K raised before officially opening our round");
});

test("launches with disclosed capital is normalized as funding", () => {
  const bundle = buildBundle([
    entry(
      "launches-with-capital",
      "Exclusive: Startup Adapter Launches With $17.8M To Bring New Cognition To AI Tools",
      "Startup Adapter launches with $17.8 million in financing to build enterprise AI tools.",
      { title_zh: "独家：初创公司 Adapter 获得 1780 万美元融资，用于为 AI 工具带来新认知" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "funding");
  assert.equal(bundle.canonical_events[0].display_title_zh, "独家：初创公司 Adapter 获得 1780 万美元融资，用于为 AI 工具带来新认知");
});

test("public event title is the exact Raw source-title translation", () => {
  const sourceTitle = "Aina Raises $5.5 Mn From Info Edge, Others To Build AI Hardware Interface";
  const translatedTitle = "Aina 从 Info Edge 等投资方获得 550 万美元融资，用于打造 AI 硬件界面";
  const bundle = buildBundle([
    entry("aina-funding", sourceTitle, "Aina raised $5.5 million from Info Edge and other investors to build an AI hardware interface.", {
      title_zh: translatedTitle
    })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.raw_documents[0].title_original, sourceTitle);
  assert.equal(bundle.raw_documents[0].title_zh, translatedTitle);
  assert.equal(bundle.canonical_events[0].display_title_zh, translatedTitle);
  assert.equal("compatibility_cards" in bundle, false);
});

test("incomplete mixed-language public titles remain canonical and enter QA", () => {
  const bundle = buildBundle([
    entry(
      "untranslated-product",
      "OpenAI releases new voice models for more natural live conversations",
      "OpenAI released new AI voice models for more natural live conversations."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.ok(bundle.canonical_events[0].missing_fields.includes("display_title_zh"));
  assert.equal("compatibility_cards" in bundle, false);
  assert.ok(bundle.qa_queue.some((item) => item.reason === "public_event_title_incomplete"));
  const result = evaluateBundle(bundle, taxonomy);
  assert.equal(result.failures.some((failure) => failure.includes("display_title_zh incomplete")), false);
});

test("product launch is not rewritten as funding", () => {
  const bundle = buildBundle([
    entry("launch", "Samsung SDS launches enterprise AI agent platform", "Samsung SDS launched an enterprise AI agent platform for customers. The platform supports tool use and human review in workflows.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events[0].event_type, "product_release");
  assert.ok(bundle.tag_assertions.some((item) => item.tag_id === "agentic_execution"));
  assert.ok(bundle.tag_assertions.every((item) => item.evidence_ref && item.source_span));
});

test("named products are persisted as source-backed product entities", () => {
  const bundle = buildBundle([
    entry("named-product", "OpenAI releases GPT-Red model", "OpenAI released the GPT-Red model for AI safety research.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  const product = bundle.entities.find((entity) => entity.entity_type === "product_candidate" && entity.canonical_name === "GPT-Red");

  assert.ok(product);
  assert.ok(bundle.canonical_events[0].entities.includes(product.entity_id));
  assert.ok(bundle.entity_mentions.some((mention) => mention.entity_id === product.entity_id && mention.text === "GPT-Red"));
});

test("product entities exclude organization roles and generic marketing phrases", () => {
  const bundle = buildBundle([
    entry("named-product-role", "Thinking Machines Lab releases Inkling model", "Thinking Machines Lab released the Inkling model. The company was founded by a former OpenAI CTO."),
    entry("generic-product-phrase", "Acme releases AI-powered game-creation platform", "Acme released an AI-powered game-creation platform for developers.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  const names = bundle.entities.filter((entity) => entity.entity_type === "product_candidate").map((entity) => entity.canonical_name);

  assert.ok(names.includes("Inkling"));
  assert.equal(names.some((name) => /OpenAI CTO|AI-powered game-creation/iu.test(name)), false);
});

test("scheduled product launch remains a planned product event", () => {
  const bundle = buildBundle([
    entry("scheduled-launch", "Samsung SDS to launch FuriosaAI-powered AI services on July 16", "Samsung SDS will launch FuriosaAI-powered AI services on July 16. The company described product availability and deployment support.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events[0].event_type, "product_release");
  assert.equal(bundle.canonical_events[0].event_status, "planned");
});

test("Chinese technical tags are assigned from the accepted Claim span", () => {
  const bundle = buildBundle([
    entry("zh-tags", "Acme 发布支持端侧推理的多模态模型", "Acme 发布支持端侧推理的多模态模型，并提供设备端运行能力。", { language: "zh" })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.deepEqual(new Set(bundle.tag_assertions.map((item) => item.tag_id)), new Set(["multimodal", "on_device"]));
});

test("taxonomy assertions reject an unrelated aggregated headline inside the same Raw document", () => {
  const bundle = buildBundle([
    entry(
      "aggregated-headline",
      "Google releases LiteRT.js JavaScript binding",
      "Google Research introduces a wearable health foundation model. Google releases LiteRT.js, a JavaScript binding for on-device inference."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.ok(bundle.tag_assertions.some((item) => item.tag_id === "on_device"));
  assert.ok(bundle.facet_assertions.every((item) => item.value_id !== "model"));
});

test("hardware projection requires a concrete hardware event", () => {
  const bundle = buildBundle([
    entry("hardware", "Nvidia ships 10,000 GPUs to Example Cloud for AI workloads", "Nvidia shipped 10,000 GPUs to Example Cloud for a new AI data center cluster.", {
      title_zh: "NVIDIA 向 Example Cloud 交付 1 万块 GPU，用于 AI 数据中心集群"
    }),
    entry("lawsuit", "Apple sues OpenAI over trade secrets", "Apple sued OpenAI. The background mentions servers and chips."),
    entry("software", "LMSYS launches inference optimization", "LMSYS launched inference optimization software tested on eight B300 GPUs."),
    entry("whitepaper", "Acme accelerator whitepaper released", "Acme released a whitepaper about an accelerator architecture.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.hardware_records.length, 1);
  assert.equal(bundle.hardware_records[0].component_type, "gpu");
  assert.equal(bundle.hardware_records[0].hardware_event_type, "hardware_supply");
  assert.equal(bundle.hardware_records[0].capacity, 10000);
  assert.equal(bundle.hardware_records[0].capacity_unit.toLowerCase(), "gpus");
});

test("a computer vision model release does not become AI hardware", () => {
  const bundle = buildBundle([
    entry(
      "computer-vision-model",
      "Google DeepMind releases GenCeption for computer vision tasks",
      "Google DeepMind released the GenCeption model for depth estimation and segmentation in computer vision. The team repurposed a pretrained video generation model as a visual analysis system.",
      { title_zh: "Google DeepMind 发布 GenCeption 计算机视觉模型" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.notEqual(bundle.canonical_events[0].event_type, "hardware_product");
  assert.equal(bundle.hardware_records.length, 0);
});

test("an AI factory network rollout becomes hardware instead of FDE", () => {
  const bundle = buildBundle([
    entry(
      "spectrum-network-rollout",
      "102.4Tbps：英伟达 Spectrum-6 交换系统落地全球超大规模 AI 工厂",
      "102.4Tbps：英伟达 Spectrum-6 交换系统落地全球超大规模 AI 工厂。英伟达表示 CoreWeave、Microsoft 和 Nebius 将率先部署基于 Vera Rubin、并结合 Spectrum-6 的基础设施。Spectrum-6 和液冷的 Spectrum-X Ethernet 基础设施将提供训练模型和部署推理所需的带宽。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "hardware_deployment");
  assert.equal(bundle.hardware_records.length, 1);
  assert.equal(bundle.hardware_records[0].component_type, "networking");
  assert.equal(bundle.fde_records.length, 0);
});

test("a computer launch with explicit accelerator modules becomes a hardware product", () => {
  const bundle = buildBundle([
    entry(
      "jetson-thor",
      "NVIDIA introduces new Jetson Thor computers for mainstream robotics and edge AI",
      "NVIDIA introduced the T3000 and T2000 computers. The new modules use NVIDIA Thor GPUs for robotics and edge AI systems.",
      { title_zh: "NVIDIA 发布 Jetson Thor 计算机，面向机器人与边缘 AI" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "hardware_product");
  assert.equal(bundle.hardware_records.length, 1);
  assert.equal(bundle.hardware_records[0].component_type, "gpu");
  assert.deepEqual(bundle.hardware_records[0].claim_refs, bundle.canonical_events[0].claim_refs);
  assert.ok(bundle.entities.some((entity) => entity.entity_type === "product_candidate" && entity.canonical_name === "Jetson Thor"));
});

test("a source-bounded portable AI hardware launch receives a hardware projection", () => {
  const bundle = buildBundle([
    entry(
      "portable-ai-device",
      "Soul 将推出首款便携式 AI 智能硬件，搭载自研大模型 SoulX",
      "Soul 将推出首款便携式 AI 智能硬件产品。该产品将搭载自研语言大模型 SoulX。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "hardware_product");
  assert.equal(bundle.hardware_records[0].component_type, "ai_device");
});

test("researcher job change is not a research-result event", () => {
  const bundle = buildBundle([
    entry("researcher", "OpenAI researcher Miles Wang plans to leave and found a startup", "OpenAI researcher Miles Wang plans to leave the company and found a startup.", {
      title_zh: "OpenAI 研究员 Miles Wang 计划离职创业"
    })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.equal(bundle.canonical_events[0].event_type, "organization_people");
  assert.equal(bundle.canonical_events[0].event_status, "planned");
  assert.deepEqual(bundle.entities.map((item) => item.canonical_name), ["OpenAI"]);
});

test("organization extraction excludes people and title fragments", () => {
  const bundle = buildBundle([
    entry("meta-lawsuit", "26 名 Meta AI 员工起诉公司：休病假或育儿假也会导致自己被裁", "26 名 Meta AI 员工起诉公司，称人工智能团队裁员流程存在问题。", { language: "zh" }),
    entry("baidu-contract", "百度智能云 2026 上半年大模型中标金额居首", "百度智能云在 2026 年上半年大模型项目中标金额居首。", { language: "zh" })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  const names = bundle.entities.map((item) => item.canonical_name).sort();

  assert.deepEqual(names, ["Baidu AI Cloud", "Meta"]);
  assert.ok(names.every((name) => !/员工|2026|大模型/u.test(name)));
});

test("organization aliases resolve Chinese commercial-event title structures", () => {
  const bundle = buildBundle([
    entry("databricks-funding", "Databricks 估值达 1880 亿美元，Coatue 领投新一轮融资", "Databricks raised $3 billion in a new funding round as the company expands its AI platform.", { language: "zh" }),
    entry("huawei-deployment", "华为昇腾 950 超节点真机首展，昇腾 384 超节点已商用落地 750 多套", "华为昇腾 384 超节点已商用落地 750 多套，用于大模型训练和推理。", { language: "zh" }),
    entry("baidu-allowance", "百度沈抖：为每位员工每月发放1000元额度，体验市面主流大模型产品", "百度推出常态化员工福利政策，为每位员工发放主流大模型产品使用额度。", { language: "zh" })
  ], taxonomy, date, "2026-07-18T00:00:00.000Z");
  const names = new Set(bundle.entities.filter((item) => item.entity_type === "organization_candidate").map((item) => item.canonical_name));

  assert.ok(names.has("Databricks"));
  assert.ok(names.has("Huawei"));
  assert.ok(names.has("Baidu"));
  assert.ok(bundle.canonical_events.every((event) => event.entities.length > 0));
});

test("a bilingual organization subject resolves to one canonical company", () => {
  const quote = "沐曦股份 (MetaX) 今日宣布旗下曦云 C 系列 GPU 完成对稀宇 MiniMax H3 多模态生成模型的 Day 0 适配";
  const mentions = organizationMentions(
    "沐曦曦云 C 系列 GPU 实现 Day 0 适配 MiniMax H3 多模态生成模型",
    { subject: "沐曦股份", action: "model_release", object: "曦云 C 系列 GPU" },
    "model_release",
    quote,
    [{ subject: "沐曦股份", source_quote: quote }],
  );

  assert.equal(mentions.some((item) => item.canonicalName === "MetaX"), true);
  assert.equal(mentions.some((item) => item.canonicalName === "沐曦股份"), false);
});

test("Chinese funding announcement verbs stay out of the funded Claim subject", () => {
  const title = "智谱宣布完成约 50 亿美元融资，用于下一代 GLM 基础模型研发";
  const bundle = buildBundle([entry("zhipu-announcement", title, title + "。智谱是一家基础大模型公司。", { language: "zh" })], taxonomy, date, "2026-07-16T00:00:00.000Z");
  const claims = bundle.claims.filter((claim) => claim.claim_type === "funding");
  assert.ok(claims.length > 0);
  assert.ok(claims.every((claim) => claim.subject === "智谱"));
  assert.ok(claims.every((claim) => claim.source_quote.includes("智谱宣布完成约 50 亿美元融资")));
  assert.equal(bundle.entities.some((entity) => entity.canonical_name === "智谱宣布"), false);
  assert.ok(bundle.entities.some((entity) => entity.canonical_name === "智谱AI"));
});

test("current funding, public-sector, and hardware titles resolve named organizations", () => {
  const bundle = buildBundle([
    entry(
      "prentis-funding",
      "Prentis in talks to raise $100M at a $1 billion valuation",
      "Prentis is in talks to raise $100 million at a valuation of about $1 billion for its AI lab."
    ),
    entry(
      "public-security-ai",
      "公安部发布 AI 内容鉴定工具",
      "公安部发布 AI 内容鉴定工具，并在国家反诈中心 App 上布设该功能。",
      { language: "zh" }
    ),
    entry(
      "odisha-ai-data-center",
      "HCLTech 联手奥里萨邦政府及 Sarvam 建设 AI 数据中心",
      "HCLTech announced that it will work with the Government of Odisha and Sarvam to build an AI data center in Bhubaneswar.",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-25T00:00:00.000Z");
  const names = new Set(bundle.entities.filter((item) => item.entity_type === "organization_candidate").map((item) => item.canonical_name));

  for (const name of ["Prentis", "Ministry of Public Security of China", "HCLTech", "Government of Odisha", "Sarvam"]) {
    assert.ok(names.has(name), `missing organization entity ${name}`);
  }
  assert.ok(bundle.canonical_events.every((event) => event.entities.length > 0));
});

test("funding organization is recovered from accepted Claim evidence when the title is descriptive", () => {
  const bundle = buildBundle([
    entry(
      "claim-led-funding-company",
      "Agentic AI engineering startup announces initial closing of $50 million Series A",
      "P-1 AI, Inc. , an Agentic AI engineering startup for industrial teams that just announced the initial closing of its $50 million Series A financing round."
    )
  ], taxonomy, date, "2026-07-30T00:00:00.000Z");
  const event = bundle.canonical_events[0];
  const organization = bundle.entities.find((entity) => entity.canonical_name === "P-1 AI, Inc.");

  assert.equal(event.event_type, "funding");
  assert.ok(organization);
  assert.ok(event.entities.includes(organization.entity_id));
});

test("Chinese funding organization and qualitative amount are recovered from accepted Claim evidence", () => {
  const bundle = buildBundle([
    entry(
      "claim-led-chinese-funding-company",
      "国内唯一做多模态长记忆的公司，融资数千万，押注主动智能",
      "近日，丘脑智能已完成数千万元种子轮融资，投资方包括深圳一线基金和产业资本，本轮融资主要用于技术研发以及人才队伍补充。",
      { language: "zh" },
    ),
  ], taxonomy, date, "2026-08-01T00:00:00.000Z");
  const event = bundle.canonical_events[0];
  const organization = bundle.entities.find((entity) => entity.canonical_name === "丘脑智能");

  assert.equal(event.event_type, "funding");
  assert.ok(organization);
  assert.ok(event.entities.includes(organization.entity_id));
  assert.ok(!bundle.entities.some((entity) => entity.canonical_name === "国内唯一做多模态长记忆的公司"));
  assert.ok(event.metrics.includes("数千万元"));
});

test("a secured AI infrastructure contract with a dollar value is not funding", () => {
  const bundle = buildBundle([
    entry(
      "axe-compute-cluster-contract",
      "Axe Compute secures $1.5B AI GPU cluster deal",
      "Axe Compute secured a five-year $1.5 billion dedicated AI infrastructure contract.",
    ),
  ], taxonomy, date, "2026-08-01T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "procurement_contract");
  assert.ok(bundle.claims.every((claim) => claim.claim_type !== "funding"));
});

test("a procurement headline ending in an AI tender product still links the winning company", () => {
  const title = "Cactus Wins MeitY Contract To Build AI Tender Authoring Platform";
  const bundle = buildBundle([
    entry(
      "cactus-meity-contract",
      title,
      `${title}. Mumbai-based Cactus Technology Solutions has been awarded a contract by the National e-Governance Division under the IT Ministry to build an artificial intelligence powered procurement authoring platform.`,
    ),
  ], taxonomy, date, "2026-08-19T00:00:00.000Z");

  const event = bundle.canonical_events[0];
  const cactus = bundle.entities.find((entity) => entity.canonical_name === "Cactus");
  assert.equal(event.event_type, "procurement_contract");
  assert.ok(cactus);
  assert.ok(event.entities.includes(cactus.entity_id));
  assert.ok(!event.missing_fields.includes("entities"));
});

test("accepted deployment claims recover legal companies and possessive public agencies", () => {
  const quotes = [
    "Tyler Technologies, Inc. today announced that the state of Nebraska selected Tyler's Resident AI Assistant for statewide deployment.",
    "South Korea's Public Procurement Service will expand pilot purchases for emerging-industry products including AI, robots and drones.",
  ];
  const matches = organizationMentions(
    "Nebraska and Korea expand AI pilots",
    { subject: "undisclosed_subject", action: "deployment", object: "AI pilots" },
    "deployment",
    quotes.join("\n"),
    quotes.map((source_quote) => ({ subject: "undisclosed_subject", source_quote })),
  );
  const names = new Set(matches.map((entity) => entity.canonicalName));

  assert.ok(names.has("Tyler Technologies"));
  assert.ok(names.has("Public Procurement Service"));
  assert.equal(matches.every((entity) => entity.verified), true);
});

test("quality telemetry preserves unrecovered provider attempts when structured supply is healthy", () => {
  const attempts = ["diagnostic filter", "provider timeout", "provider 429"];
  const recovery = reconcileSourceFailureRecovery(attempts, 1, 2);

  assert.deepEqual(recovery.recovered, ["diagnostic filter"]);
  assert.deepEqual(recovery.unrecovered, ["provider timeout", "provider 429"]);
});

test("a sovereign AI appliance headline resolves the operator instead of the title fragment", () => {
  const title = "Korea's First Sovereign AI Appliance Ships: Domestic Chip, Domestic LLM, One Server";
  const bundle = buildBundle([
    entry(
      "kt-sovereign-ai-appliance",
      title,
      "Korea Telecom launched the KT NPU LLM Station, the first commercially available enterprise AI appliance to pair a Korean-made inference chip with a Korean-developed large language model in one on-premises server.",
    ),
  ], taxonomy, date, "2026-08-20T00:00:00.000Z");

  const names = new Set(bundle.entities
    .filter((entity) => entity.entity_type === "organization_candidate")
    .map((entity) => entity.canonical_name));
  assert.ok(names.has("KT"));
  assert.ok(!names.has("Korea's First Sovereign AI Appliance"));
});

test("contract hardware financing language does not turn a customer agreement into funding", () => {
  const bundle = buildBundle([
    entry(
      "axe-compute-financed-hardware-contract",
      "Axe Compute secures $1.5B AI GPU cluster deal - The Globe and Mail",
      "Axe Compute secured a five-year $1.5 billion dedicated AI infrastructure contract. The company participates in the financing of the hardware and operates the cluster under enterprise SLAs.",
    ),
  ], taxonomy, date, "2026-08-04T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "procurement_contract");
  assert.ok(bundle.claims.every((claim) => claim.claim_type !== "funding"));
});

test("funding entity extraction resolves described companies and SEO-style startup titles", () => {
  const bundle = buildBundle([
    entry(
      "designarena-intelligence-funding",
      "DesignArena 开发商 Intelligence 获 790 万美元种子轮融资，为 AI 模型注入品味",
      "Design Arena creators raise $7.9 million to bring taste to AI models. Intelligence raised a $7.9 million seed round.",
    ),
    entry(
      "hark-hardware-funding",
      "Hark AI Hardware Funding: $700M Raised at $6B Valuation",
      "Hark AI Hardware Startup Secures $700M at $6B Valuation. Hark raised over $700 million in Series A funding.",
    ),
  ], taxonomy, date, "2026-08-04T00:00:00.000Z", { allowHistoricalFunding: true });

  const companies = new Set(bundle.entities.map((entity) => entity.canonical_name));
  assert.ok(companies.has("Intelligence"));
  assert.ok(companies.has("Hark"));
});

test("a truncated secured-infrastructure title still uses the captured contract lead", () => {
  const bundle = buildBundle([
    entry(
      "axe-compute-truncated-contract",
      "Axe Compute Secures $1.5 Billion Five-Year Dedicated AI",
      "Axe Compute Secures $1.5 Billion Five-Year Dedicated AI Infrastructure Contract, Surpassing $3 Billion in 2026 Signed Contracted Value. / query=AI server startup funding GPU cluster customers",
    ),
  ], taxonomy, date, "2026-08-01T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "procurement_contract");
  assert.ok(bundle.claims.every((claim) => claim.claim_type !== "funding"));
});

test("a state-funded agentic AI mandate is a project contract rather than company financing", () => {
  const bundle = buildBundle([
    entry(
      "nc-ai-state-project",
      "NC AI Lands Korea's $34M Agentic Enterprise Mandate With Gabia as Live Testbed",
      "The Ministry of Science and ICT designated NC AI as the principal agency for the Real-World Proactive Action-Type Agentic AI Technology Development Project. The four-year initiative carries a total state budget of $34 million.",
    ),
  ], taxonomy, date, "2026-08-01T17:31:36.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "procurement_contract");
  assert.ok(bundle.claims.every((claim) => claim.claim_type !== "funding"));
});

test("entity-link repair preserves an accepted bundle while restoring missing organizations", () => {
  const bundle = buildBundle([
    entry(
      "odisha-ai-data-center-repair",
      "HCLTech 联手奥里萨邦政府及 Sarvam 建设 AI 数据中心",
      "HCLTech announced that it will work with the Government of Odisha and Sarvam to build an AI data center in Bhubaneswar.",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-25T00:00:00.000Z");
  const event = bundle.canonical_events[0];
  event.entities = [];
  event.missing_fields = [...new Set([...(event.missing_fields || []), "entities"])];
  bundle.entities = [];
  bundle.entity_mentions = [];
  for (const document of bundle.raw_documents) document.entity_mention_ids = [];

  const result = repairExistingEntityLinks(bundle, "2026-07-25T01:00:00.000Z");
  const names = new Set(bundle.entities.map((entity) => entity.canonical_name));

  assert.deepEqual(result.repaired_event_ids, [event.event_id]);
  assert.deepEqual(names, new Set(["HCLTech", "Government of Odisha", "Sarvam"]));
  assert.equal(event.entities.length, 3);
  assert.ok(!event.missing_fields.includes("entities"));
  assert.equal(bundle.manifest.counts.entities, 3);
  assert.equal(bundle.manifest.counts.entity_mentions, 3);
});

test("entity extraction recovers claim subjects and described Chinese funding companies", () => {
  const deploymentMatches = organizationMentions(
    "JetBrains CTO 谈如何评估并部署 Claude Fable 5：私有仓库评测、效率提升与安全策略",
    { subject: "JetBrains CTO 谈如何评估并", action: "部署", object: "Claude Fable 5" },
    "deployment",
    "We provide an agent running Claude Fable 5 with specifications.",
    [{ subject: "JetBrains", source_quote: "We provide an agent running Claude Fable 5 with specifications." }],
  );
  assert.ok(deploymentMatches.some((item) => item.canonicalName === "JetBrains" && item.source === "title_original"));

  const fundingQuote = "近日，具身智能数据基础设施公司元点科技（SCALEFORCE）完成数千万元人民币融资，投资者包含恒旭资本和凯联资本。";
  const fundingMatches = organizationMentions(
    "具身数据来了实战派！40天2轮融资数千万，瞄准物理AI基础设施",
    { subject: "具身数据来了实战派！40天2轮", action: "融资", object: "数千万" },
    "funding",
    fundingQuote,
    [{ subject: "具身数据来了实战派！40天2轮", source_quote: fundingQuote }],
  );
  assert.ok(fundingMatches.some((item) => item.canonicalName === "元点科技" && item.source === "claim_evidence"));

  const runableQuote = "As artificial intelligence makes it easier to build websites, Indian startup Runable is betting on growth. The startup has raised $21 million.";
  const runableMatches = organizationMentions(
    "Runable 获 2100 万美元融资",
    { subject: "Runable 获 2100 万美元", action: "融资", object: "" },
    "funding",
    runableQuote,
    [{ subject: "Runable 获 2100 万美元", source_quote: runableQuote }],
  );
  assert.ok(runableMatches.some((item) => item.canonicalName === "Runable" && item.source === "claim_evidence"));

  const instinctQuote = "Viral AI startup Instinct has raised $350 million at a $2.5 billion valuation.";
  const instinctMatches = organizationMentions(
    "爆火AI初创公司Instinct以25亿美元估值融资3.5亿美元",
    { subject: "爆火AI初创公司Instinct以25亿美元估值", action: "融资", object: "3.5亿美元" },
    "funding",
    instinctQuote,
    [{ subject: "爆火AI初创公司Instinct以25亿美元估值", source_quote: instinctQuote }],
  );
  assert.ok(instinctMatches.some((item) => item.canonicalName === "Instinct" && item.source === "claim_evidence"));

  const roleBoundedQuote = "AI startup Acme CEO Jane Doe said the company has raised $25 million.";
  const roleBoundedMatches = organizationMentions(
    "Acme 融资 2500 万美元",
    { subject: "", action: "融资", object: "2500 万美元" },
    "funding",
    roleBoundedQuote,
    [{ subject: "", source_quote: roleBoundedQuote }],
  );
  assert.deepEqual(roleBoundedMatches.map((item) => item.canonicalName), ["Acme"]);

  const roleOnlyQuote = "The AI startup CEO Jane Doe said the company has raised $25 million.";
  assert.deepEqual(organizationMentions(
    roleOnlyQuote,
    { subject: "", action: "融资", object: "2500 万美元" },
    "funding",
    roleOnlyQuote,
    [{ subject: "", source_quote: roleOnlyQuote }],
  ), []);

  for (const role of ["Founder", "Co-Founder", "Chief Executive Officer", "President"]) {
    const roleQuote = `The AI startup ${role} Jane Doe said the company has raised $25 million.`;
    assert.deepEqual(organizationMentions(
      roleQuote,
      { subject: "", action: "融资", object: "2500 万美元" },
      "funding",
      roleQuote,
      [{ subject: "", source_quote: roleQuote }],
    ), [], role);
  }

  const roundBoundedQuote = "Startup Acme Series A funding has raised $25 million.";
  const roundBoundedMatches = organizationMentions(
    "Acme A 轮融资 2500 万美元",
    { subject: "", action: "融资", object: "2500 万美元" },
    "funding",
    roundBoundedQuote,
    [{ subject: "", source_quote: roundBoundedQuote }],
  );
  assert.deepEqual(roundBoundedMatches.map((item) => item.canonicalName), ["Acme"]);

  const noFundingQuote = "AI startup Acme CEO Jane Doe announced a product update.";
  assert.deepEqual(organizationMentions(
    "AI startup Acme product update",
    { subject: "", action: "融资", object: "" },
    "funding",
    noFundingQuote,
    [{ subject: "", source_quote: noFundingQuote }],
  ), []);
});

test("research publishers and attributed institutions produce auditable entity links", () => {
  const intercomMatches = organizationMentions(
    "2026年客户服务转型报告",
    { subject: "82% of senior leaders", action: "research_result", object: "invested in AI" },
    "research_result",
    "82% of senior leaders say their teams invested in AI for customer service.",
    [{ subject: "82% of senior leaders", source_quote: "82% of senior leaders say their teams invested in AI for customer service." }],
    { sourceUrl: "https://www.intercom.com/customer-transformation-report" },
  );
  assert.ok(intercomMatches.some((item) => (
    item.canonicalName === "Intercom"
    && item.source === "source_url"
    && item.verified === false
  )));

  const whartonMatches = organizationMentions(
    "研究显示：AI 智能体尚不能代你购物",
    { subject: "AI shopping agents", action: "study finds", object: "aren't ready to buy" },
    "research_result",
    "AI shopping agents aren't ready to buy on your behalf, study finds.",
    [{ subject: "AI shopping agents", source_quote: "AI shopping agents aren't ready to buy on your behalf, study finds." }],
    {
      sourceUrl: "https://the-decoder.com/example",
      documentEvidence: "Researchers at the Wharton School show how erratic AI shopping agents really are.",
    },
  );
  assert.ok(whartonMatches.some((item) => (
    item.canonicalName === "Wharton School"
    && item.source === "document_evidence"
    && item.verified === false
  )));

  const njitQuote = "科技媒体报道，由美国新泽西理工学院（NJIT）牵头的科研团队发布最新研究，成功打造出机器学习模型 EarlyDetect。";
  const njitMatches = organizationMentions(
    "探索太阳风暴早期预警：AI 提前 9.24 小时捕捉太阳活动区信号",
    { subject: "undisclosed_subject", action: "research_result", object: "EarlyDetect" },
    "research_result",
    njitQuote,
    [{ subject: "undisclosed_subject", source_quote: njitQuote }],
  );
  assert.ok(njitMatches.some((item) => (
    item.canonicalName === "美国新泽西理工学院"
    && item.source === "claim_evidence"
    && item.verified === true
  )));
});

test("openKylin releases link both the project and its foundation evidence", () => {
  const quote = "据开放原子开源基金会，OpenAtom openKylin 3.0 版本正式发布。";
  const matches = organizationMentions(
    "开放麒麟 openKylin 3.0 正式发布，系统内核升级至 Linux 7.0",
    { subject: "开放麒麟 openKylin 3.0", action: "发布", object: "Linux 7.0" },
    "product_release",
    quote,
    [{ subject: "开放麒麟 openKylin 3.0", source_quote: quote }],
  );
  const names = new Set(matches.map((item) => item.canonicalName));
  assert.ok(names.has("openKylin"));
  assert.ok(names.has("OpenAtom Foundation"));
  assert.equal(matches.find((item) => item.canonicalName === "openKylin")?.entityType, "product_candidate");
});

test("an earlier release verb preserves the organization when deployment determines the event type", () => {
  const bundle = buildBundle([
    entry(
      "space-matrix-deployment",
      "深空矩阵发布\"星环计划\"，第一阶段部署约210颗卫星构建太空AI算力星座",
      "深空矩阵在 2026 世界人工智能大会上，发布面向太空 AI 算力产业化落地的系统性星座方案\"星环计划\"。第一阶段目标部署约 210 颗卫星。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-20T00:00:00.000Z");

  const organization = bundle.entities.find((item) => item.entity_type === "organization_candidate");
  assert.equal(organization?.canonical_name, "深空矩阵");
  assert.ok(bundle.canonical_events[0].entities.includes(organization.entity_id));
  assert.ok(!bundle.canonical_events[0].missing_fields.includes("entities"));
});

test("boilerplate is removed before claim extraction", () => {
  const cleaned = trimBoilerplate("Acme launched a model.\nMost Popular\nUnrelated lawsuit story");
  assert.equal(cleaned, "Acme launched a model.");
  assert.equal(findEventRule("Acme launched a model").eventType, "model_release");
  assert.equal(normalizeEventTitle("Samsung SDS to Launch AI Services < Semiconductor < 기사본문 - The Elec Inc."), "Samsung SDS to Launch AI Services");
});

test("EVENT-V1.1 recognizes necessary capital, operating, governance, and security events", () => {
  const cases = [
    ["Anthropic filed for an initial public offering", "ipo_listing"],
    ["Google invests $1.5 billion in an AI data center campus", "capital_investment"],
    ["Global Mofy strategically participates in a new financing round of Moonshot AI", "capital_investment"],
    ["Abridge reports annual recurring revenue reached $100 million", "financial_performance"],
    ["Parloa opens a new office in Madrid", "market_expansion"],
    ["Oracle lays off 2,100 employees in an AI organization restructuring", "organization_restructuring"],
    ["Augment Code obtains ISO/IEC 42001 certification", "certification_compliance"],
    ["Google publishes an open technical specification for agent discovery", "standard_specification"],
    ["Acme discloses a security breach affecting its AI service", "security_incident"],
  ];
  for (const [title, expected] of cases) assert.equal(findEventRule(title)?.eventType, expected, title);
});

test("current factual title language maps to canonical event types", () => {
  const cases = [
    ["OpenAI 在欧盟法院商标纠纷中败诉，OPENAI 因缺乏显著性被驳回注册", "lawsuit_settlement"],
    ["网信部门公布 7 款手机端侧生成式 AI 服务备案，Apple 智能在列", "policy_regulation"],
    ["Mozilla 2026 开源 AI 报告：DeepSeek V4 Flash 月用量 18.4T Tokens 登顶", "research_result"],
    ["小米开源 Xiaomi-Robotics-U0：380 亿参数多模态具身生成模型", "model_release"],
    ["马斯克宣布开源 Grok Build 编程 AI 智能体工具", "product_release"],
    ["OpenAI 首款联名硬件：Codex Micro 键盘登场", "hardware_product"],
    ["Suno 接入 iMessage：用户可在聊天内直接 AI 生成歌曲", "partnership"],
    ["Rubrik Announces Upcoming Integration with Amazon Bedrock AgentCore to Secure AI Agents", "partnership"],
    ["欧盟 AI 透明度准则 8 月 2 日生效：聊天机器人须自报身份", "policy_regulation"],
    ["澳大利亚将推出人工智能标准并设立人工智能办公室", "policy_regulation"],
    ["Anthropic 与私募巨头合资成立 AI 实施公司 Ode，初始资金 15 亿美元", "partnership"],
    ["Exclusive: Startup Adapter 完成 1780 万美元融资，用于 Bring New Cognition To AI Tools", "funding"],
    ["交友应用 Soul 将推出首款便携式 AI 智能硬件，搭载自研大模型 SoulX", "hardware_product"],
    ["MiniMax Code 2.0 桌面端焕新：底层架构全面升级，金融模块即将上线", "product_release"]
  ];

  for (const [title, eventType] of cases) assert.equal(findEventRule(title)?.eventType, eventType, title);
});

test("EU AI Act transparency rules resolve to a policy event with an entity", () => {
  const bundle = buildBundle([
    entry(
      "eu-ai-transparency-rules",
      "欧盟 AI 透明度准则 8 月 2 日生效：聊天机器人须自报身份",
      "欧盟《人工智能法案》第 50 条 AI 透明度准则将于 8 月 2 日正式生效。根据法案，聊天机器人必须明确告知用户其为 AI 系统。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-27T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "policy_regulation");
  assert.ok(bundle.canonical_events[0].entities.length > 0);
  assert.ok(!bundle.canonical_events[0].missing_fields.includes("entities"));
  assert.ok(bundle.entities.some((entity) => entity.canonical_name === "European Union"));
  assert.ok(!bundle.entities.some((entity) => entity.canonical_name === "欧盟"));
});

test("known upstream category collisions stay in their responsible canonical types", () => {
  const cases = [
    ["Google's A2A Agent Marketplace Goes Live: The First Natural Language Agent Discovery Platform", "product_release"],
    ["Qualcomm unveils three new data center solutions including Dragonfly C1000 CPU, set to be deployed by Meta", "hardware_product"],
    ["Microsoft launches its own AI deployment company, invests $2.5 billion", "organization_restructuring"],
    ["微软推出自有AI部署公司，投入25亿美元", "organization_restructuring"],
    ["The Home Depot Delivers Customer Store Phone Support Four Times Faster Using Google Cloud's Gemini Enterprise", "deployment"],
    ["Banco do Brasil Embeds Agentic AI Into Core Workflows to Strengthen Relationship Banking", "deployment"],
    ["Bayer GBS Transformed Procurement with Intelligent Automation", "deployment"],
    ["Bristol Myers Squibb Building Life Science Industry's Most Advanced AI Factory on NVIDIA Vera Rubin", "hardware_deployment"],
    ["Archestra.AI Announces $10M Seed", "funding"],
    ["Former GitHub CEO Thomas Dohmke launches Entire with a landmark $60 million seed round", "funding"],
  ];

  for (const [title, eventType] of cases) assert.equal(findEventRule(title)?.eventType, eventType, title);
});

test("homepages, documentation indexes and calendar archives remain discovery-only", () => {
  for (const [url, reason] of [
    ["https://www.crusoe.ai/", "homepage_requires_original_event_source"],
    ["https://axelera.ai/?utm_source=search", "homepage_requires_original_event_source"],
    ["https://docs.nvidia.com/ai-enterprise/index.html", "documentation_index_not_event_source"],
    ["https://github.blog/changelog/month/06-2026/", "calendar_archive_not_event_source"],
  ]) {
    assert.equal(publicEventSourceUrlIssue(url), reason);
    assert.equal(eventSourceEligibility({ raw_qc_decision: "pass", clean_text: "Acme AI raised $10 million in Series A." },
      { source_url: url }, "Acme AI raises $10 million", "2026-09-20", { eventType: "funding" }).reason, reason);
  }
  for (const url of ["https://example.com/?p=123", "https://crusoe.ai/resources/series-f", "https://github.blog/changelog/2026-09-19-ai-release/", "https://docs.nvidia.com/ai-enterprise/latest/release-notes.html"]) {
    assert.equal(publicEventSourceUrlIssue(url), "", url);
  }
});

test("a research-fund commitment is not eligible as company financing", () => {
  const result = eventSourceEligibility(
    {
      clean_text: "Anthropic is committing $200 million to the fund to support ambitious external research.",
      raw_qc_decision: "pass",
      extraction_quality: "high",
    },
    { source_url: "https://www.anthropic.com/news/economic-futures-research-fund-agenda" },
    "Anthropic launches Economic Futures research fund agenda",
  );

  assert.deepEqual(result, {
    accepted: false,
    reason: "research_fund_commitment_not_company_financing",
  });
});

test("known cumulative-funding corrections reject the superseded secondary source", () => {
  const marketOverview = eventSourceEligibility(
    { clean_text: "The global AI agents market is growing, according to Gartner.", raw_qc_decision: "pass" },
    { source_url: "https://example.com/vertical-ai-agents" },
    "Vertical AI Agents: The $1B Shift Reshaping Enterprise in 2026",
  );
  const bunkerhillSecondary = eventSourceEligibility(
    { clean_text: "Bunkerhill announced a Series B.", source_level: "B", raw_qc_decision: "pass" },
    { source_url: "https://example.com/bunkerhill" },
    "Bunkerhill Health raises $55M to scale agentic AI",
  );
  const bunkerhillOfficial = eventSourceEligibility(
    { clean_text: "The Series B brings total funding to date to $55 million.", source_level: "official", raw_qc_decision: "pass" },
    { source_url: "https://www.bunkerhillhealth.com/resources/series-b-announcement" },
    "Bunkerhill Health Raises $55 Million to Help Health Systems Turn Their Best Ideas into Reality",
  );

  assert.equal(marketOverview.reason, "market_overview_not_company_funding_source");
  assert.equal(bunkerhillSecondary.reason, "funding_amount_semantics_replaced_by_official_source");
  assert.equal(bunkerhillOfficial.accepted, true);
});

test("superseded roundups and secondary event sources remain outside canonical events", () => {
  const cases = [
    [
      { clean_text: "Daily digest.", raw_qc_decision: "pass" },
      { source_url: "https://example.com/daily" },
      "IT早报｜月之暗面完成新一轮融资；其他新闻",
      "multi_event_roundup_not_single_event_source",
    ],
    [
      { clean_text: "据腾讯科技从接近DeepSeek人士处获悉，本轮融资500亿人民币，已接近结束，但部分审核仍在进行。9月初已发TS，预计9月底结束。", raw_qc_decision: "pass" },
      { source_url: "https://m.pedaily.cn/news/569619" },
      "投资界AI周报| DeepSeek又融资500亿 AI 2026-09-24 17:06",
      "multi_event_roundup_not_single_event_source",
    ],
    [
      { clean_text: "Entire launches.", raw_qc_decision: "pass" },
      { source_url: "https://the-agent-report.com/entire-launch" },
      "The Agent Report: Thomas Dohmke launches Entire",
      "secondary_source_replaced_by_original_announcement",
    ],
    [
      { clean_text: "Bayer case.", raw_qc_decision: "pass" },
      { source_url: "https://theapplied.co/bayer-gbs" },
      "Bayer GBS Transformed Procurement with Intelligent Automation",
      "secondary_source_replaced_by_vendor_case_study",
    ],
  ];

  for (const [raw, artifact, title, reason] of cases) {
    assert.equal(eventSourceEligibility(raw, artifact, title).reason, reason);
  }
});

test("index pages, question headlines, roundups, and reaction articles cannot become commercial events", () => {
  assert.equal(
    publicEventSourceTitleIssue("硬科技投向标|英特尔发布AI芯片 华为天才再获6亿元融资"),
    "multi_event_roundup_not_single_event_source",
  );
  const cases = [
    ["新闻室 \\ Anthropic", "index_or_listing_page_not_event_source"],
    ["康诺思腾完成近2亿美元C+轮融资；AI芯片公司d-Matrix跻身独角兽丨全球投融资周报11.08-11.14", "multi_event_roundup_not_single_event_source"],
    ["企业AI新闻", "index_or_listing_page_not_event_source"],
    ["商业新闻融资快讯与新闻稿", "index_or_listing_page_not_event_source"],
    ["Funding Breaking News and Press Releases from Business Wire", "index_or_listing_page_not_event_source"],
    ["智能体AI能否让美国制造业回归？", "question_headline_not_event_specific"],
    ["The AI Race: What's Left of the Western AI Lead?", "question_headline_not_event_specific"],
    ["前沿雷达 #4：中国已迎头赶上，西方AI领先优势还剩什么？", "question_headline_not_event_specific"],
    ["AI巨头斥资数十亿美元布局企业部署", "multi_event_roundup_not_single_event_source"],
    ["Latest open artifacts (#23): Laguna S2.1, Inkling, & Kimi K3 show the utility of open models on the Pareto frontier", "multi_event_roundup_not_single_event_source"],
    ["最新开源模型盘点（#23）：Laguna S2.1、Inkling 与 Kimi K3 展现开源模型在帕累托前沿的价值", "multi_event_roundup_not_single_event_source"],
    ["OpenAI 总裁布罗克曼回应苹果诉讼：无意窃取商业机密", "reaction_or_commentary_not_new_event"],
    ["黄仁勋驳斥\"循环融资\"质疑：AI 行业需要巨额资金，英伟达投资风险很低", "reaction_or_commentary_not_new_event"],
  ];

  for (const [title, reason] of cases) {
    assert.equal(publicEventSourceTitleIssue(title), reason, title);
    assert.equal(eventSourceEligibility(
      { clean_text: "Source text with a candidate event.", raw_qc_decision: "pass" },
      { source_url: "https://example.com/source" },
      title,
    ).reason, reason, title);
  }
});

test("TLDR, listicle, and context-only titles cannot become commercial events", () => {
  const titles = [
    "Anthropic 开放权重，Kimi 发布 K3 权重，MAI Cyber 模型 TLDR",
    "情境感知的缺失",
    "AI 工厂供应链再平衡的真正含义",
  ];
  for (const title of titles) {
    assert.equal(eventSourceEligibility(
      { clean_text: "Source text with a candidate event.", raw_qc_decision: "pass" },
      { source_url: "https://example.com/source" },
      title,
    ).accepted, false, title);
  }
});

test("fundraising guides and sector funding directories are not single financing events", () => {
  const cases = [
    ["How to Raise a Seed Round for an AI Startup (2026)", "fundraising_guide_not_company_event"],
    ["AI初创公司如何完成种子轮融资（2026）", "fundraising_guide_not_company_event"],
    ["AI Infrastructure Startup Funding 2025-2026 - New Market Pitch", "multi_event_roundup_not_single_event_source"],
    ["AI基础设施初创公司融资2025-2026——新市场推介", "multi_event_roundup_not_single_event_source"],
    ["AI Agent Funding 2026: 95 Companies", "multi_event_roundup_not_single_event_source"],
    ["AI 智能体融资 2026：95 家公司", "multi_event_roundup_not_single_event_source"],
  ];
  const body = "Acme raised $21 million in seed funding for its AI agent platform. Other companies raised separate rounds.";
  for (const [title, reason] of cases) {
    assert.equal(publicEventSourceTitleIssue(title), reason, title);
    const source = entry("funding-container", title, body);
    const candidate = acceptedModelCandidate(source, [{
      event_type: "funding", subject: "Acme", predicate: "raised", object: "$21 million", evidence_index: 0,
    }], [{ start: 0, end: body.length, quote: body }]);
    const bundle = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00.000Z", {
      modelAssist: { candidates: [candidate] },
    });
    assert.equal(bundle.raw_documents.length, 1, title);
    assert.equal(bundle.canonical_events.length, 0, title);
    assert.ok(bundle.qa_queue.some((item) => item.reason === reason), title);
  }
  for (const title of [
    "How a former DeepMind researcher raised at a $300M pre-seed valuation",
    "Wonderful raises $550 Million in Series C funding",
    "Exclusive: German startup Atira raises $17.5 million to simplify industrial sales",
  ]) assert.equal(publicEventSourceTitleIssue(title), "", title);
});

test("the reviewed Top 50 AI funded startups source remains eligible", () => {
  for (const title of [
    "50 Top AI Funded Startups (July 2026)",
    "2026年7月50家顶级AI融资初创公司",
  ]) {
    assert.equal(eventSourceEligibility(
      { clean_text: "The ranked source contains dated company financing and IPO facts.", raw_qc_decision: "pass" },
      { source_url: "https://aifundingtracker.com/top-50-ai-startups/" },
      title,
    ).accepted, true, title);
  }
});

test("recap articles do not become model release events", () => {
  const result = eventSourceEligibility(
    { clean_text: "A discussion covering several previously released open models.", raw_qc_decision: "pass" },
    { source_url: "https://www.interconnects.ai/p/open-models-recap" },
    "Open models recap: more on Kimi K3, Qwen 3.8, distillation, and what's next",
  );

  assert.equal(result.accepted, false);
  assert.equal(result.reason, "non_event_or_index_title");
});

test("analysis headlines about what a rebalance means stay out of commercial events", () => {
  const result = eventSourceEligibility(
    { clean_text: "An analysis of the portfolio implications of a monthly fund rebalance.", raw_qc_decision: "pass" },
    { source_url: "https://www.wisdomtree.com/us/insights/blog/wtai-rebalance" },
    "The AI Factory Supply Chain: What WTAI's July 2026 Rebalance Is Really Saying | WisdomTree",
  );

  assert.equal(result.accepted, false);
  assert.equal(result.reason, "non_event_or_index_title");
});

test("tag and topic index pages cannot become commercial events", () => {
  for (const sourceUrl of [
    "https://cn.ft.com/tag/artificial-intelligence?page=14",
    "https://example.com/topics/enterprise-ai/",
  ]) {
    const result = eventSourceEligibility(
      { clean_text: "A page containing excerpts from several unrelated articles.", raw_qc_decision: "pass" },
      { source_url: sourceUrl },
      "Artificial Intelligence",
    );
    assert.equal(result.accepted, false, sourceUrl);
    assert.equal(result.reason, "tag_or_topic_index_not_event_source", sourceUrl);
  }
  assert.equal(eventSourceEligibility(
    { clean_text: "The project released version 1.2.3.", raw_qc_decision: "pass" },
    { source_url: "https://github.com/example/project/releases/tag/v1.2.3" },
    "Project 1.2.3 released",
  ).accepted, true);
  assert.equal(publicEventSourceUrlIssue("https://cn.ft.com/tag/artificial-intelligence?page=14"), "tag_or_topic_index_not_event_source");
  assert.equal(publicEventSourceUrlIssue("https://github.com/example/project/releases/tag/v1.2.3"), "");
});

test("integrity gate rejects canonical events sourced from tag or topic indexes", () => {
  const bundle = buildBundle([
    entry("tag-index-gate", "Acme launches AI agent", "Acme launched an AI agent for support teams.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.source_artifacts[0].source_url = "https://cn.ft.com/tag/artificial-intelligence?page=14";
  bundle.source_artifacts[0].canonical_url = bundle.source_artifacts[0].source_url;
  bundle.raw_documents[0].source_url = bundle.source_artifacts[0].source_url;
  bundle.raw_documents[0].canonical_url = bundle.source_artifacts[0].source_url;

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("ineligible source URL (tag_or_topic_index_not_event_source)")));
});

test("thousand-denominated funding metrics retain their K magnitude", () => {
  assert.deepEqual(metricValues("Optimly raised $800K in pre-seed funding."), ["$800K"]);
  assert.equal(normalizedFundingMetric("$800K"), "$:0.8:million");
});

test("research and report containers cannot promote incidental historical events", () => {
  assert.deepEqual(modelAssistedEventEligibility(
    { source_type: "web" },
    "边缘AI技术报告2026 - 合作伙伴",
    "acquisition",
  ), {
    accepted: false,
    reason: "research_or_report_container_not_event_source",
  });
  assert.equal(modelAssistedEventEligibility(
    { source_type: "research" },
    "HANDBOOK.md 基准测试：长政策文档无法可靠约束AI智能体行为",
    "research_result",
  ).accepted, true);
  assert.deepEqual(modelAssistedEventEligibility(
    { source_type: "web", published_at: "2026-07-16T00:00:00.000Z" },
    "Thinking Machines launched Inkling",
    "model_release",
    "2026-07-31",
  ), {
    accepted: false,
    reason: "model_assist_source_outside_daily_window",
  });
});

test("model-assisted funding can use the three-month backfill window", () => {
  assert.deepEqual(modelAssistedEventEligibility(
    { source_type: "web", published_at: "2026-05-01T00:00:00.000Z" },
    "Natural completed financing for its AI agent platform",
    "funding",
    "2026-08-01",
  ), {
    accepted: true,
    reason: "",
  });
});

test("verified funding sources within the three-month backfill window become canonical events", () => {
  const bundle = buildBundle([
    entry(
      "historical-funding-within-window",
      "Natural raises $30M for AI agent payments",
      "Natural raised $30 million in a Series A round for its AI agent payment platform.",
      { published_at: "2026-05-01T00:00:00.000Z" },
    ),
  ], taxonomy, "2026-08-01", "2026-08-01T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "funding");
});

test("funding sources older than three months stay in QA by default", () => {
  const bundle = buildBundle([
    entry(
      "historical-funding-outside-window",
      "Natural raises $30M for AI agent payments",
      "Natural raised $30 million in a Series A round for its AI agent payment platform.",
      { published_at: "2026-04-30T00:00:00.000Z" },
    ),
  ], taxonomy, "2026-08-01", "2026-08-01T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.ok(bundle.qa_queue.some((item) => item.reason === "source_outside_funding_backfill_window"));
});

test("scoped historical financing permits extraction before event recognition and excludes product events", () => {
  const source = entry("targeted-history-unrecognized", "More agents in more places",
    "Natural is an AI software company. Its new equity round totals $30 million.",
    { published_at: "2026-02-01" });
  const product = entry("targeted-history-product", "Acme launches an AI agent platform",
    "Acme launched an AI agent platform for enterprise customers.", { published_at: "2026-02-01" });
  const policy = { schema_version: "TARGETED-FUNDING-AUTHORIZATION-V1", reviewed_by: "fixture",
    from: "2026-01-01", to: "2026-10-02", source_refs: [source, product].map(e => sourceArtifact(e.raw, e.file).source_artifact_id) };
  const build = targetedFundingPolicy => buildBundle([source, product], taxonomy, "2026-10-02", "2026-10-02T00:00:00Z", { targetedFundingPolicy });
  const allowed = build(policy);
  assert.equal(allowed.canonical_events.length, 0);
  assert.ok(allowed.qa_queue.some(q => q.reason === "no_source_bounded_event"));
  assert.ok(!allowed.qa_queue.some(q => /outside_.*window/u.test(q.reason)));
  const denied = build({ ...policy, source_refs: [] });
  assert.ok(denied.qa_queue.every(q => q.reason === "source_outside_daily_window"));
});

test("sources dated after the data day cannot become commercial events", () => {
  const bundle = buildBundle([
    entry(
      "future-dated-service-change",
      "GSA removes Anthropic integrations",
      "GSA will remove its Anthropic system integrations by August 27.",
      { published_at: "2026-08-27T00:00:00.000Z" },
    ),
  ], taxonomy, "2026-07-31", "2026-07-31T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.ok(bundle.qa_queue.some((item) => item.reason === "source_published_after_data_date"));
});

test("secondary rumor wording in the source lead requires primary confirmation", () => {
  const result = eventSourceEligibility(
    {
      clean_text: "消息称 OpenAI ChatGPT 周活用户即将破 10 亿。据 The Information 报道，OpenAI 内部披露的信息显示其周活跃用户接近该数字。",
      source_level: "B",
      raw_qc_decision: "pass",
    },
    { source_url: "https://example.com/secondary-usage-rumor" },
    "OpenAI ChatGPT 周活用户即将突破 10 亿，较预期晚了半年",
  );

  assert.equal(result.reason, "rumor_requires_primary_confirmation");
});

test("specific research, policy, standard, and financial facts outrank generic release words", () => {
  const cases = [
    ["HANDBOOK.md 基准测试：长政策文档无法可靠约束AI智能体行为", "research_result"],
    ["上海发布户外广告合规指引：AI 生成内容须明确标识", "policy_regulation"],
    ["MCP 2026-07-28 规范发布，转向“无状态”核心", "standard_specification"],
    ["OpenAI 称 7 月年化收入已超 Q2 总和，面临 Anthropic 与开源模型双重竞争", "financial_performance"],
  ];

  for (const [title, eventType] of cases) assert.equal(findEventRule(title)?.eventType, eventType, title);
  assert.equal(eventStatus(
    "MCP 2026-07-28 规范发布，转向“无状态”核心",
    "新规范取消握手并移除了会话 ID。",
    "standard_specification",
  ), "completed");
});

test("a disclosed cybersecurity incident is not classified as a product release", () => {
  const bundle = buildBundle([
    entry(
      "anthropic-security-incident",
      "Anthropic：第三方评估环境配置失误，导致三起真实网络安全事件",
      "Anthropic 发布公告，表示在 Claude 网络安全评估审查中发现了三起真实网络安全事件，原因是第三方评估环境配置失误。",
    ),
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "security_incident");
});

test("an announced AI lawmaking process is classified as policy regulation", () => {
  const bundle = buildBundle([
    entry(
      "china-ai-law",
      "国家发改委：将加快《人工智能法》立法进程",
      "国家发展改革委表示将加快《人工智能法》的立法进程，统筹人工智能发展与安全。",
    ),
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "policy_regulation");
  assert.equal(bundle.canonical_events[0].event_status, "planned");
});

test("an attributed completed financing is not downgraded to rumor", () => {
  const result = eventSourceEligibility(
    {
      clean_text: "据华峰资本官微消息，月之暗面已完成新一轮约20亿美元融资，本轮由美团龙珠领投。",
      source_level: "A",
      raw_qc_decision: "pass",
    },
    { source_url: "https://www.nbd.com.cn/articles/2026-05-07/4381686.html" },
    "月之暗面完成约20亿美元融资 投后估值超过200亿美元",
  );
  const roundup = eventSourceEligibility(
    { clean_text: "A daily collection of unrelated items.", raw_qc_decision: "pass" },
    { source_url: "https://example.com/roundup" },
    "OpenAI 私有 MCP 🤖，Cognition 估值 260 亿美元 💰，ElevenLabs Music v2 🎵",
  );

  assert.equal(result.accepted, true);
  assert.equal(roundup.reason, "multi_event_roundup_not_single_event_source");
});

test("corrected event statuses distinguish completed rollout evidence from future hardware", () => {
  assert.equal(findEventRule("Qualcomm unveils Dragonfly C1000 CPU, set to be deployed by Meta")?.eventType, "hardware_product");
  assert.equal(eventAiRelevanceEvidence({
    title: "Qualcomm unveils Dragonfly C1000 CPU",
    claims: [],
    entityNames: ["Qualcomm"],
    eventType: "hardware_product",
  }).accepted, true);
});

test("a source-bounded app launch in the lead becomes a product event", () => {
  const bundle = buildBundle([
    entry(
      "reelful",
      "Reelful 利用 AI 将相册内容自动剪辑成短视频",
      "A new iOS app called Reelful uses AI to automatically turn photos and video clips into polished short-form videos. The app's launch reflects a broader shift in consumer creation tools."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "product_release");
  assert.equal(bundle.claims[0].subject, "Reelful");
});

test("multi-event roundups and codebase discoveries stay out of canonical events", () => {
  assert.equal(findEventRule("Apple 智能通过备案，阿里千问将集成至国行 iPhone；小米开源具身通用模型"), null);
  assert.equal(findEventRule("xAI 开源 Grok CLI 代码库中发现 Mermaid 转 Unicode 框图工具"), null);

  const bundle = buildBundle([
    entry(
      "roundup",
      "Apple 智能通过备案，阿里千问将集成至国行 iPhone；小米开源具身通用模型",
      "Apple 智能通过备案。阿里千问将集成至国行 iPhone。小米开源具身通用模型。"
    ),
    entry(
      "code-discovery",
      "xAI 开源 Grok CLI 代码库中发现 Mermaid 转 Unicode 框图工具",
      "While exploring the newly open-sourced codebase, an existing Mermaid renderer was discovered."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
});

test("opinion proposals and post-launch usage headlines do not become commercial events", () => {
  const bundle = buildBundle([
    entry(
      "proposal",
      "诺奖得主哈萨比斯预言：AGI 影响将是工业革命 10 倍，提议设立前沿 AI 标准机构",
      "哈萨比斯在访谈中预测 AGI 的影响，并提议设立一个前沿 AI 标准机构。",
      { language: "zh" }
    ),
    entry(
      "usage",
      "腾讯混元 Hy3 上线一周调用量增长超 68 倍，登顶 OpenRouter 全球总榜",
      "腾讯混元 Hy3 上线一周后，调用量增长超过 68 倍。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.ok(bundle.qa_queue.every((item) => ["opinion_without_source_bounded_event", "no_source_bounded_event"].includes(item.reason)));
});

test("AI industry scope gate rejects unrelated technology news and generic vertical publicity", () => {
  const bundle = buildBundle([
    entry("windows", "Microsoft releases patches for Windows zero-day vulnerabilities", "Microsoft released security patches for Windows zero-day vulnerabilities."),
    entry("spacex", "SpaceX launches Starship after IPO filing", "SpaceX launched Starship after an IPO filing."),
    entry("apollo", "Buzz Aldrin sells pen that helped launch Apollo", "Buzz Aldrin sold a felt-tip pen that helped launch Apollo."),
    entry(
      "vertical-publicity",
      "我国首个水风光一体化智慧运营大模型在雅砻江流域发布",
      "国投集团雅砻江公司发布我国首个水风光一体化智慧运营大模型，用于流域水文和气象预测。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.equal(bundle.claims.length, 0);
  assert.deepEqual(
    new Set(bundle.qa_queue.map((item) => item.reason)),
    new Set(["event_not_ai_relevant", "event_outside_ai_industry_scope"])
  );
});

test("administrative AI voucher programs do not enter commercial events", () => {
  const bundle = buildBundle([
    entry(
      "model-voucher",
      "北京亦庄联合京东云上线全国首个模型券即时补贴平台",
      "北京亦庄联合京东科技集团上线模型券即时补贴平台，企业购买模型服务可获得最高65%的即时补贴。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.equal(bundle.qa_queue[0].reason, "administrative_ai_support_program_not_commercial_event");
});

test("publisher channel does not establish AI relevance", () => {
  const bundle = buildBundle([
    entry(
      "channel-only",
      "Acme launches billing dashboard",
      "Acme launched a billing dashboard for finance teams.",
      { source_name: "AI News RSS" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.equal(bundle.qa_queue[0].reason, "event_not_ai_relevant");
});

test("negated partnerships and AI-branded merchandise stay outside canonical events", () => {
  const bundle = buildBundle([
    entry(
      "negated-partnership",
      "古尔曼：苹果与 PrismML 在 AI 量化技术上的合作可能性较低",
      "古尔曼认为苹果与 PrismML 合作的可能性较低。",
      { language: "zh" }
    ),
    entry(
      "chatgpt-basketball",
      "OpenAI 推出官方周边，含 ChatGPT 篮球、Codex T 恤等",
      "OpenAI released a ChatGPT basketball and Codex T-shirts as official merchandise.",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.ok(bundle.qa_queue.some((item) => item.reason === "non_ai_merchandise_not_industry_event"));
});

test("completed transactions outrank future-use wording in status extraction", () => {
  const bundle = buildBundle([
    entry(
      "funding-with-future-use",
      "Neko Health raises $700 million and will open its first US clinic",
      "Neko Health raised $700 million in a Series C financing round and will use the funding to open a clinic."
    ),
    entry(
      "completed-acquisition",
      "Whatnot acquires Shaped",
      "Whatnot acquired AI recommendation startup Shaped."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.deepEqual(new Set(bundle.canonical_events.map((event) => event.event_status)), new Set(["completed"]));
});

test("same named release clusters across source wording", () => {
  const bundle = buildBundle([
    entry("inkling-a", "Thinking Machines Lab releases Inkling multimodal AI model", "Thinking Machines Lab released the Inkling multimodal AI model.", {
      title_zh: "Thinking Machines Lab 发布 Inkling 多模态 AI 模型"
    }),
    entry("inkling-b", "Thinking Machines Lab launches Inkling with 975B parameters", "Thinking Machines Lab launched Inkling, a 975B parameter multimodal AI model.", {
      title_zh: "Thinking Machines Lab 发布 975B 参数的 Inkling 多模态 AI 模型"
    }),
    entry("copilot-super-app-a", "Microsoft launches Copilot AI super app this year", "Microsoft launched the Copilot AI super app to combine chat, coding, and agentic capabilities.", {
      title_zh: "微软确认 Copilot 超级应用将于今年推出"
    }),
    entry("copilot-super-app-b", "Microsoft releases Copilot AI 超级应用 for consumers and companies", "Microsoft released the Copilot AI 超级应用 for consumer and commercial experiences.", {
      title_zh: "微软确认 Copilot 超级应用年内问世"
    })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 2);
  assert.ok(bundle.canonical_events.every((event) => event.source_refs.length === 2));
});

test("hardware capacity excludes price metrics and keeps price as contract value", () => {
  const bundle = buildBundle([
    entry(
      "priced-keyboard",
      "OpenAI releases Codex Micro AI keyboard for $230",
      "OpenAI and Work Louder released the Codex Micro keyboard for Codex. The AI keyboard costs $230.",
      { title_zh: "OpenAI 与 Work Louder 发布 Codex Micro AI 键盘，售价 230 美元" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.hardware_records.length, 1);
  assert.equal(bundle.hardware_records[0].capacity, null);
  assert.equal(bundle.hardware_records[0].capacity_unit, "");
  assert.equal(bundle.hardware_records[0].contract_value, "$230");
  assert.equal(bundle.hardware_records[0].supplier, "");
});

test("current Chinese Jetson expansion is classified as hardware product", () => {
  const bundle = buildBundle([
    entry(
      "jetson-expansion",
      "NVIDIA 扩展 Jetson Thor 计算机家族，新增 T3000、T2000 模组",
      "NVIDIA 扩展 Jetson Thor 计算机家族，新增 T3000 和 T2000 模组。新模组使用 NVIDIA Thor GPU，面向机器人与边缘 AI。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events[0].event_type, "hardware_product");
  assert.equal(bundle.hardware_records.length, 1);
});

test("NPU mini PCs produce a hardware projection with source-bounded TOPS capacity", () => {
  const bundle = buildBundle([
    entry(
      "npu-mini-pc",
      "零刻推出 SEi13 AI / SEi14 AI 迷你主机：独立 NPU 最高 160TOPS",
      "零刻今日宣布推出零刻 SEi13 AI 与零刻 SEi14 AI 迷你主机，搭载最高 160TOPS 算力独立 NPU，为本地 AI 推理而生。",
      { language: "zh" }
    )
  ], taxonomy, date, "2026-07-30T00:00:00.000Z");

  assert.equal(bundle.hardware_records.length, 1);
  assert.equal(bundle.hardware_records[0].component_type, "ai_accelerator");
  assert.equal(bundle.hardware_records[0].capacity, 160);
  assert.equal(bundle.hardware_records[0].capacity_unit.toLowerCase(), "tops");
});

test("FDE projection requires enterprise implementation evidence", () => {
  const bundle = buildBundle([
    entry(
      "pwc-deployment",
      "PwC is deploying Claude to employees across its business",
      "PwC is deploying Claude to employees across its business workflows. The company integrated Claude with internal knowledge systems."
    ),
    entry(
      "consumer-safety",
      "Meta AI rolls out teen self-harm notifications to parents",
      "Meta AI rolled out notifications to parents when teens discuss self-harm."
    ),
    entry(
      "implementation-jv",
      "Anthropic forms Ode AI implementation joint venture",
      "Anthropic formed Ode, an AI implementation joint venture with initial capital."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.fde_records.length, 1);
  assert.equal(bundle.fde_records[0].customer, "PwC");
  assert.ok(bundle.fde_records[0].reported_delivery_components.length > 0);
});

test("FDE role projection rejects substring aliases and action-fragment organizations", () => {
  const bundle = buildBundle([
    entry(
      "cactus-contract",
      "Cactus Technology wins MeitY contract for AI tender drafting platform",
      "Cactus Technology Solutions was awarded a contract to provide an artificial intelligence platform for government procurement workflows."
    ),
    entry(
      "kpmg-openai-alliance",
      "KPMG and OpenAI form Strategic Alliance to Advance AI-Native Enterprise Workflows",
      "KPMG and OpenAI announced a strategic alliance. KPMG employees will deploy OpenAI services across enterprise workflows."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  const entityNames = bundle.entities.map((item) => item.canonical_name);
  const claimById = new Map(bundle.claims.map((item) => [item.claim_id, item]));
  const eventFor = (name) => bundle.canonical_events.find((event) =>
    event.claim_refs.some((id) => claimById.get(id)?.source_quote.includes(name)));
  const cactus = bundle.fde_records.find((item) => item.event_id === eventFor("Cactus Technology")?.event_id);
  const kpmg = bundle.fde_records.find((item) => item.event_id === eventFor("KPMG and OpenAI")?.event_id);

  assert.equal(entityNames.includes("Intel"), false, "Intel must not match inside intelligence");
  assert.equal(entityNames.includes("OpenAI form Strategic"), false);
  assert.notEqual(cactus?.customer, "Intel");
  assert.equal(kpmg?.customer, "KPMG");
  assert.equal(kpmg?.vendor, "OpenAI");
});

test("FDE partnership entity extraction does not turn an action fragment into the vendor", () => {
  const bundle = buildBundle([
    entry(
      "stellantis-mistral",
      "Stellantis and Mistral AI Expand Their Collaboration to Accelerate Enterprise-Wide AI Adoption",
      "Stellantis and Mistral AI elevate their partnership from pilots to company-wide AI deployment, embedding generative AI across operations."
    )
  ], taxonomy, date, "2026-07-30T00:00:00.000Z");

  assert.equal(bundle.fde_records.length, 1);
  assert.equal(bundle.fde_records[0].customer, "Stellantis");
  assert.equal(bundle.fde_records[0].vendor, "Mistral AI");
  assert.equal(bundle.entities.some((entity) => entity.canonical_name === "Mistral AI Expand Their"), false);
});

test("AI relevance evaluator distinguishes industry facts from generic AI wording", () => {
  assert.equal(eventAiRelevanceEvidence({
    title: "Microsoft releases Windows security patches",
    claims: ["Microsoft released Windows security patches."],
    entityNames: ["Microsoft"],
    eventType: "product_release"
  }).accepted, false);

  assert.equal(eventAiRelevanceEvidence({
    title: "我国首个水风光一体化智慧运营大模型在雅砻江流域发布",
    claims: ["国投集团雅砻江公司发布水风光一体化智慧运营大模型。"],
    entityNames: ["国投集团雅砻江公司"],
    eventType: "model_release"
  }).basis, "outside_ai_industry_event_scope");

  assert.equal(eventAiRelevanceEvidence({
    title: "Samsung SDS launches enterprise AI agent platform",
    claims: ["Samsung SDS launched an enterprise AI agent platform for customers."],
    entityNames: ["Samsung SDS"],
    eventType: "product_release"
  }).accepted, true);

  assert.equal(eventAiRelevanceEvidence({
    title: "打造高性能国产AGI算力底座，容芯致远完成数亿元天使轮融资",
    claims: ["北京容芯致远科技有限公司宣布完成数亿元天使轮融资。"],
    entityNames: ["北京容芯致远科技有限公司"],
    eventType: "funding"
  }).accepted, true);

  assert.equal(eventAiRelevanceEvidence({
    title: "Poolside releases Laguna S 2.1",
    claims: ["Poolside has released Laguna S 2.1, its third coding model in three months."],
    entityNames: ["Poolside"],
    eventType: "model_release"
  }).basis, "explicit_claim_text");

  assert.equal(eventAiRelevanceEvidence({
    title: "北京亦庄联合京东云上线模型券即时补贴平台",
    claims: ["企业购买模型服务可获得最高65%的即时补贴。"],
    entityNames: ["京东云"],
    eventType: "deployment"
  }).basis, "administrative_ai_support_program");
});

test("generated bundle passes the V4 integrity gate", () => {
  const entries = [
    entry("deployment", "Hospital deploys Acme AI workflow", "Hospital deployed Acme AI workflow in production. The system reduced review time by 20%."),
    entry("model", "Example releases multimodal open weights model", "Example released a multimodal model with open weights for on-device use.")
  ];
  const bundle = buildBundle(entries, taxonomy, date, "2026-07-16T00:00:00.000Z");
  const bodyByHash = new Map(entries.map((item) => [item.raw.content_hash, trimBoilerplate(item.raw.clean_text)]));
  assert.equal(bundle.manifest.compatibility_state, "retired");
  assert.equal("compatibility_cards" in bundle, false);
  assert.equal("legacy_asset_mappings" in bundle, false);
  assert.ok(bundle.raw_documents.every((raw) => raw.body_ref));
  const bodyFreeBundle = {
    manifest: bundle.manifest,
    source_artifacts: bundle.source_artifacts,
    raw_documents: bundle.raw_documents,
    claims: bundle.claims,
    entities: bundle.entities,
    entity_mentions: bundle.entity_mentions,
    canonical_events: bundle.canonical_events,
    event_sources: bundle.event_sources,
    event_claims: bundle.event_claims,
    event_conflicts: bundle.event_conflicts,
    relationships: bundle.relationships,
    tag_assertions: bundle.tag_assertions,
    facet_assertions: bundle.facet_assertions,
    reviewed_event_classifications: bundle.reviewed_event_classifications,
    fde_records: bundle.fde_records,
    fde_observations: bundle.fde_observations,
    hardware_records: bundle.hardware_records,
    hardware_facts: bundle.hardware_facts,
    hardware_snapshots: bundle.hardware_snapshots,
    monitoring_funnel: bundle.monitoring_funnel,
    qa_queue: bundle.qa_queue
  };
  const result = evaluateBundle(bodyFreeBundle, taxonomy, {
    hydratedRawDocuments: bundle.raw_documents.map((raw) => ({
      ...raw,
      body_clean: bodyByHash.get(raw.content_hash) || "",
    })),
  });
  assert.deepEqual(result.failures, []);
});

test("Claim-native FDE observations aggregate implementation facts without using the event as the admission key", () => {
  const bundle = buildBundle([
    entry(
      "fde-observation",
      "Hospital deploys Acme AI workflow",
      "Hospital deployed Acme AI workflow in production. The system integrated with the hospital workflow and reduced review time by 20%."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.fde_observations.length, 1);
  assert.ok(bundle.fde_observations[0].claim_refs.every((id) => bundle.claims.some((claim) => claim.claim_id === id)));
  assert.ok(bundle.fde_observations[0].source_refs.length > 0);
  assert.ok(bundle.fde_observations[0].implementation_key);
  assert.equal(bundle.fde_observations[0].completeness.total_fields, 8);
});

test("hardware Claims produce facts, dated snapshots, and monitored funnel rows", () => {
  const bundle = buildBundle([
    entry(
      "hardware-fact",
      "Acme launches AI accelerator server",
      "Acme launched an AI accelerator server delivering 160 TOPS for enterprise customers. The server ships in July."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.ok(bundle.hardware_facts.length > 0);
  assert.ok(bundle.hardware_facts.every((fact) => bundle.claims.some((claim) => claim.claim_id === fact.claim_ref && claim.source_quote === fact.source_quote)));
  assert.ok(bundle.hardware_snapshots.length > 0);
  assert.ok(bundle.hardware_snapshots.every((snapshot) => snapshot.as_of === date && snapshot.fact_refs.length > 0));
  assert.deepEqual(bundle.monitoring_funnel.map((item) => item.lens).sort(), ["fde", "hardware"]);
  assert.ok(bundle.monitoring_funnel.every((item) => Object.values(item.rates).every((value) => value >= 0 && value <= 1)));
});

test("funding Claims do not turn accelerator mentions and rupee amounts into hardware facts", () => {
  const claim = {
    claim_id: "CL-aignosis",
    claim_type: "funding",
    verification_status: "accepted",
    subject: "Aignosis",
    source_quote: "Aignosis raised ₹4 crore in a seed round and joined the Google for Startups Accelerator with a healthcare product."
  };
  assert.equal(hardwareFactProjection(claim, { event_id: "EV-aignosis" }, []),null);
});

test("SourceArtifact retains a content-addressed private evidence locator", (t) => {
  const tempDir = fs.mkdtempSync(path.join(root, ".data-center-v4-test-"));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const rawEntry = entry(
    "raw-snapshot-fallback",
    "Acme launches AI workflow",
    "Acme launched an AI workflow for operations teams. The workflow is now available to customers.",
    { markdown_snapshot_path: "fixtures/deleted-snapshot.md" },
  );
  rawEntry.file = path.join(tempDir, "raw.json");
  fs.writeFileSync(rawEntry.file, JSON.stringify(rawEntry.raw), "utf8");
  const bundle = buildBundle([rawEntry], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.deepEqual(bundle.source_artifacts[0].snapshot_refs, [`evidence://${rawEntry.raw.content_hash}`]);
  assert.ok(!bundle.source_artifacts[0].snapshot_refs.includes("fixtures/deleted-snapshot.md"));
});

test("filesystem integrity gate requires resolvable snapshots and complete current-day Raw coverage", () => {
  const workspaceRoot = fs.mkdtempSync(path.join(process.env.TEMP || process.cwd(), "wavesight-v4-gate-"));
  const rawDir = path.join(workspaceRoot, "01-SiteV2/content/01-raw/originals", date);
  fs.mkdirSync(rawDir, { recursive: true });
  const rawPath = path.join(rawDir, "r-001.json");
  fs.writeFileSync(rawPath, JSON.stringify({
    raw_id: "legacy-raw-001",
    original_url: "https://www.example.com/story/",
    canonical_url: "https://example.com/story",
    content_hash: "hash-001"
  }), "utf8");
  const relativeRawPath = path.relative(workspaceRoot, rawPath).replace(/\\/gu, "/");
  const bundle = {
    manifest: { date },
    source_artifacts: [{
      source_artifact_id: "SA-001",
      source_url: "https://example.com/story",
      canonical_url: "https://example.com/story",
      snapshot_refs: [relativeRawPath],
      content_hash: "hash-001"
    }],
    raw_documents: [{
      raw_id: "RAW-001",
      source_artifact_id: "SA-001",
      source_url: "https://example.com/story",
      canonical_url: "https://example.com/story",
      body_ref: relativeRawPath,
    }]
  };

  const passing = evaluateBundleFiles(bundle, { workspaceRoot, date });
  assert.deepEqual(passing.failures, []);
  assert.equal(passing.metrics.current_raw_snapshot_coverage, 1);

  bundle.source_artifacts[0].snapshot_refs = ["outside/missing.json"];
  bundle.raw_documents[0].body_ref = "outside/missing.json";
  bundle.source_artifacts[0].source_url = "https://example.com/different";
  bundle.source_artifacts[0].canonical_url = "https://example.com/different";
  bundle.source_artifacts[0].content_hash = "different";
  bundle.raw_documents[0].source_url = "https://example.com/different";
  bundle.raw_documents[0].canonical_url = "https://example.com/different";
  const failing = evaluateBundleFiles(bundle, { workspaceRoot, date });
  assert.ok(failing.failures.some((failure) => failure.includes("snapshot_ref does not exist")));
  assert.ok(failing.failures.some((failure) => failure.includes("not represented in the V4 bundle")));
});

test("integrity gate blocks a canonical event whose evidence is no longer AI-industry scoped", () => {
  const bundle = buildBundle([
    entry("tampered", "Acme launches AI agent platform", "Acme launched an AI agent platform for customer support.", {
      title_zh: "Acme 发布 AI 智能体平台"
    })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  const raw = bundle.raw_documents[0];
  const claim = bundle.claims[0];
  const quote = "Acme launched a billing dashboard for finance teams.";

  raw.title_original = "Acme launches billing dashboard";
  raw.title_zh = "";
  raw.body_original = quote;
  raw.body_clean = quote;
  claim.source_quote = quote;
  claim.object = "billing dashboard";
  claim.source_span = { raw_id: raw.raw_id, start: 0, end: quote.length };
  bundle.tag_assertions = [];

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("fails AI industry scope gate")));
});

test("integrity gate enforces the published JSON Schema", () => {
  const bundle = buildBundle([
    entry("schema", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.canonical_events[0].unexpected_schema_field = true;

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("additional properties")));
});

test("integrity gate rejects event-field summaries as public titles", () => {
  const bundle = buildBundle([
    entry("source-title-contract", "Acme AI raises $10 million to build AI hardware", "Acme AI raised $10 million to build AI hardware.", {
      title_zh: "Acme AI 获得 1000 万美元融资，用于打造 AI 硬件"
    })
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.canonical_events[0].display_title_zh = "Acme AI 完成 1000 万美元融资";

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("not an exact source-title translation")));
});

test("integrity gate enforces FDE and hardware contract versions", () => {
  const bundle = buildBundle([
    entry("projection-versions", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.manifest.fde_version = "FDE-V1.0";
  bundle.manifest.hardware_version = "HARDWARE-V0.9";

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("fde_version")));
  assert.ok(result.failures.some((failure) => failure.includes("hardware_version")));
});

test("integrity gate rejects unresolved auxiliary provenance links", () => {
  const bundle = buildBundle([
    entry("auxiliary-links", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.entity_mentions[0].entity_id = "EN-missing";
  bundle.event_sources[0].source_artifact_id = "SA-missing";
  bundle.event_claims[0].claim_id = "CL-missing";

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("entity mention entity_id does not resolve")));
  assert.ok(result.failures.some((failure) => failure.includes("event source source_artifact_id does not resolve")));
  assert.ok(result.failures.some((failure) => failure.includes("event claim claim_id does not resolve")));
});

test("published JSON Schema covers auxiliary provenance tables", () => {
  const bundle = buildBundle([
    entry("auxiliary-schema", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.event_sources[0].unexpected_schema_field = true;

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("additional properties")));
});

test("integrity gate resolves FDE and hardware evidence references", () => {
  const bundle = buildBundle([
    entry("fde-links", "PwC is deploying Claude to employees across its business", "PwC is deploying Claude to employees across its business workflows. The company integrated Claude with internal knowledge systems."),
    entry("hardware-links", "NVIDIA launches AI robot computer", "NVIDIA launched an AI robot computer with a GPU module for edge AI systems.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.fde_records[0].claim_refs = ["CL-missing"];
  bundle.hardware_records[0].source_refs = ["SA-missing"];

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("FDE claim_refs invalid")));
  assert.ok(result.failures.some((failure) => failure.includes("hardware source_refs invalid")));
});

test("integrity gate rejects duplicate stable identifiers", () => {
  const bundle = buildBundle([
    entry("duplicate-id", "Acme AI raises $10 million", "Acme AI raised $10 million in a financing round.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  bundle.raw_documents.push({ ...bundle.raw_documents[0] });

  const result = evaluateBundle(bundle, taxonomy);
  assert.ok(result.failures.some((failure) => failure.includes("duplicate raw_id")));
});

test("Pages validates factual projection coverage before deployment", () => {
  const pagesWorkflow = fs.readFileSync(path.join(root, ".github/workflows/github-pages.yml"), "utf8");
  assert.match(
    pagesWorkflow,
    /Assert factual catalog integrity[\s\S]*assert-data-center-projection-coverage\.mjs[\s\S]*--reports-dir="\$\{RUNNER_TEMP\}\/projection-coverage"/u,
  );
});

test("durable checkpoints support repeated and cancelled recovery without trusting monitor conclusions", () => {
  const checkpoint = (names, conclusion = "failure") => ({
    workflowName: "WaveSight Business Signals PR", conclusion,
    jobs: [{ steps: names.map((name) => ({ name, conclusion: "success" })) }],
  });
  const persisted = "Persist originals privately and enforce the public boundary";
  const collected = "Collect source raw artifacts";
  const restored = "Restore accepted source intake from failed run";
  assert.equal(isReusableBusinessSignalsRun(checkpoint([collected, "Run Daily Monitor with QC"])), false);
  assert.equal(isReusableBusinessSignalsRun(checkpoint([collected, persisted])), true);
  assert.equal(isReusableBusinessSignalsRun(checkpoint([restored, persisted])), true);
  assert.equal(isReusableBusinessSignalsRun(checkpoint([restored, persisted], "cancelled")), true);
  assert.equal(isReusableBusinessSignalsRun(checkpoint([collected, persisted], "success")), false);
  assert.equal(isReusableBusinessSignalsRun(checkpoint([restored])), false);
});

test("dated title repair and immutable accepted evidence remain required", () => {
  const titleRepair = fs.readFileSync(path.join(root, "agent-workflow/tools/backfill-source-title-translations.mjs"), "utf8");
  const agentRules = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
  assert.match(titleRepair, /const selectedDate = arg\("date"\)/u);
  assert.match(titleRepair, /filter\(\(date\) => !selectedDate \|\| date === selectedDate\)/u);
  assert.match(agentRules, /Same-date accepted collection is immutable reusable input/u);
  assert.match(agentRules, /must restore that artifact and must not recollect/u);
});


test("source-intake gate replays V4 evidence eligibility without private Raw routing fields", () => {
  const accepted = {
    eligibleForV4Extraction: true,
    evidenceObjectUsable: true,
    evidenceStrength: "rich_evidence",
    rawQcDecision: "allow",
    hasFullText: true,
    originFetchStatus: "success",
    evidenceObjectType: "event",
    text: "Acme released an AI workflow product.",
  };
  assert.equal(isRoutedV4EvidenceItem(accepted), true);
  assert.equal(isCoreV4EvidenceItem(accepted), true);
  assert.equal(isUsableCoreEvidenceItem(accepted), true);

  assert.equal(isRoutedV4EvidenceItem({ ...accepted, eligibleForV4Extraction: false }), false);
  assert.equal(isUsableCoreEvidenceItem({ ...accepted, evidenceObjectType: "official_index_or_directory" }), false);
  assert.equal(isCoreV4EvidenceItem({ ...accepted, rawQcDecision: "allow_with_degradation" }), false);
  assert.equal(isUsableCoreEvidenceItem({ ...accepted, rawQcDecision: "allow_with_degradation" }), false);
});

test("source-intake gate recovers legacy non-AIHot readable captures without weakening failed evidence", () => {
  assert.deepEqual(normalizedOriginFetchStatus({
    acquisition_channel: "rss-feed",
    has_full_text: true,
    extraction_quality: "high",
    evidence_object_usable: true,
    raw_qc_decision: "allow",
  }), { status: "success", inferred: true });
  assert.deepEqual(normalizedOriginFetchStatus({
    acquisition_channel: "aihot",
    has_full_text: true,
    extraction_quality: "high",
    evidence_object_usable: true,
    raw_qc_decision: "allow",
  }), { status: "", inferred: false });
  assert.deepEqual(normalizedOriginFetchStatus({
    acquisition_channel: "keyword-search",
    has_full_text: false,
    extraction_quality: "failed",
    evidence_object_usable: false,
    raw_qc_decision: "block",
  }), { status: "", inferred: false });
  assert.deepEqual(normalizedOriginFetchStatus({
    acquisition_channel: "",
    has_full_text: true,
    extraction_quality: "high",
    evidence_object_usable: true,
    raw_qc_decision: "allow",
  }), { status: "", inferred: false });
});

test("Core Raw QC metrics count blocked or degraded records before the decision filter", () => {
  const candidate = {
    eligibleForV4Extraction: true,
    evidenceObjectUsable: true,
    evidenceStrength: "source_backed_event",
    rawQcDownstreamUse: "eligible_after_qc",
    hasFullText: true,
    originFetchStatus: "success",
  };
  assert.deepEqual(coreRawQcViolationCounts([
    { ...candidate, rawQcDecision: "allow" },
    { ...candidate, rawQcDecision: "block" },
    { ...candidate, rawQcDecision: "allow_with_degradation" },
    { ...candidate, rawQcDecision: "block", rawQcDownstreamUse: "not_allowed" },
  ]), {
    blocked: 1,
    degraded: 1,
  });
});

test("production-chain staleness ignores clean-checkout filesystem timestamp order", () => {
  const gate = fs.readFileSync(path.join(root, "agent-workflow/tools/assert-daily-production-chain.mjs"), "utf8");

  assert.match(gate, /git", \[\s*"status",\s*"--porcelain"/u);
  assert.match(gate, /relevantWorktreeChanged \? Object\.entries\(downstreamGroups\) : \[\]/u);
  assert.match(gate, /application_opportunity/u);
  assert.match(gate, /application_trend/u);
  assert.match(gate, /application_funding/u);
  assert.match(gate, /blockedStaleGroups = blockStale[\s\S]*!group\.name\.startsWith\("application_"\)/u);
  assert.match(gate, /application_warning_groups/u);
});

test("production-chain handoff uses V4 eligible document counts instead of retired Pool markers", () => {
  const gate = fs.readFileSync(path.join(root, "agent-workflow/tools/assert-daily-production-chain.mjs"), "utf8");

  assert.match(gate, /counts\?\.eligible_documents/u);
  assert.match(gate, /eligible_for_v4_extraction/u);
  assert.doesNotMatch(gate, /intake_diagnostics\?\.pooled/u);
});

test("Chinese related-article tails never enter accepted claims", () => {
  const bundle = buildBundle([
    entry(
      "related-tail",
      "Roblox 将推出 AI 游戏创作工具 Build",
      "Roblox will launch the Build AI game-creation tool on July 28.\n相关文章\nxAI released Grok Build with coding agents and tool calling."
    )
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.ok(bundle.claims.every((claim) => !/xAI|Grok Build/iu.test(claim.source_quote)));
});

test("English related stories cannot supply another company's financing amount", () => {
  const body = "Ascerta has raised $18 million in new funding to expand its AI management platform.\nThe Series A round was led by Dell Technologies Capital.\n Related Stories\n Ascerta competitor NewAI raises $8.4M";
  const bundle = buildBundle([
    entry("ascerta-related-stories", "Ascerta raises $18M to help enterprises track AI business value", body)
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.ok(bundle.claims.length > 0);
  assert.ok(bundle.claims.every(claim => !/8\.4|NewAI/u.test(claim.source_quote)));
  for (const claim of bundle.claims) {
    assert.equal(body.slice(claim.source_span.start, claim.source_span.end), claim.source_quote);
  }
  assert.ok(bundle.canonical_events.every(event => !event.metrics.some(metric => /8\.4/u.test(metric))));
});

test("current funding language captures nabs and separates raised capital from valuation", () => {
  const bundle = buildBundle([
    entry("microagi-funding", "Microagi nabs $55M to teach factory robots how to work", "Microagi today announced it has raised $55 million in seed funding for its AI robotics platform.", {
      title_zh: "Microagi 获得 5500 万美元融资，用于训练工厂机器人工作"
    }),
    entry("elorian-funding", "How a former DeepMind researcher raised at a $300M pre-seed valuation", "Elorian raised a $55 million seed round at a $300 million valuation to build visual AI systems.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 2);
  assert.ok(bundle.canonical_events.every((event) => event.event_type === "funding"));
  assert.ok(bundle.canonical_events.some((event) => event.display_title_zh === "Microagi 获得 5500 万美元融资，用于训练工厂机器人工作"));
});

test("benchmark releases and body-led product launches remain factual events", () => {
  const bundle = buildBundle([
    entry("benchmark-release", "Moonshot AI 发布 PerceptionBench：多模态模型视觉感知能力诊断基准", "We are releasing PerceptionBench, a benchmark that evaluates visual perception in multimodal language models."),
    entry("wps-release", "金山办公 CEO 章庆元谈 AI 办公商业模式", "金山办公在大会上发布两款 AI 办公智能体。灵犀专业版面向个人用户，WPS Comate 面向企业用户。")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.ok(bundle.canonical_events.some((event) => event.event_type === "research_result" && /PerceptionBench/u.test(event.display_title_zh)));
  assert.ok(bundle.canonical_events.some((event) => event.event_type === "product_release" && event.display_title_zh === "金山办公 CEO 章庆元谈 AI 办公商业模式"));
});

test("unconfirmed secondary rumors stay in QA", () => {
  const bundle = buildBundle([
    entry("unconfirmed-rumor", "阿里将推出 AI 音乐平台 HappyShrimp", "据媒体消息，阿里或计划推出 AI 音乐平台，但目前尚未对外开放，具体情况需以官方公告为准。")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 0);
  assert.ok(bundle.qa_queue.some((item) => item.reason === "rumor_requires_primary_confirmation"));
});

test("Noetra infrastructure sources merge and preserve disclosed chip capacity", () => {
  const bundle = buildBundle([
    entry("japan-rubin", "Japan to buy Nvidia Rubin chips to build an AI for robots", "Japan is planning to buy 27,500 next-generation Rubin chips from Nvidia. Noetra will oversee the project and build a 140 megawatt AI data center."),
    entry("noetra-infrastructure", "NVIDIA and Japan launch national AI infrastructure with Noetra", "NVIDIA and Noetra launched a national AI infrastructure using 27,500 Rubin GPUs for robotics AI.")
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.hardware_records.length, 1);
  assert.equal(bundle.hardware_records[0].capacity, 27500);
  assert.equal(bundle.hardware_records[0].supplier, "NVIDIA");
  assert.equal(bundle.hardware_records[0].customer, "Noetra");
  assert.equal(bundle.hardware_records[0].source_refs.length, 2);
});

test("Gemini Robotics ER 2 reports cluster into one model release", () => {
  const bundle = buildBundle([
    entry(
      "gemini-er2-official",
      "Gemini Robotics ER 2: Powering robotics with video understanding and multi-robot collaboration",
      "Google DeepMind released the Gemini Robotics ER 2 model for video understanding and multi-robot collaboration.",
      { title_zh: "Gemini Robotics ER 2：用视频理解与多机器人协作赋能机器人" },
    ),
    entry(
      "gemini-er2-media",
      "谷歌 DeepMind 推出 Gemini Robotics ER 2，支持连续视频理解与多机器人协作",
      "谷歌 DeepMind 推出 Gemini Robotics ER 2 模型，支持连续视频理解与多机器人协作。",
      { title_zh: "谷歌 DeepMind 推出 Gemini Robotics ER 2，支持连续视频理解与多机器人协作" },
    ),
  ], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "model_release");
  assert.equal(bundle.canonical_events[0].source_refs.length, 2);
});

test("GPT-5.6 price-cut reports cluster into one pricing event", () => {
  const decoder = entry(
    "gpt56-price-decoder",
    "OpenAI goes full China pricing mode with an 80 percent cut to its most affordable GPT-5.6 model",
    "OpenAI goes full China pricing mode with an 80 percent cut to its most affordable GPT-5.6 model. OpenAI cut GPT-5.6 Luna prices by 80 percent and GPT-5.6 Terra prices by 20 percent.",
    { title_zh: "OpenAI 采用“中国式定价”，将最便宜的 GPT-5.6 模型降价 80%" },
  );
  const analysisQuote = "GPT-5.6 Terra price decreases by 20 percent and GPT-5.6 Luna price decreases by 80 percent.";
  const analysis = entry(
    "gpt56-price-analysis",
    "Advancing the price-performance frontier with GPT-5.6",
    analysisQuote,
    { title_zh: "以 GPT-5.6 推进性价比前沿" },
  );
  const modelAssist = {
    candidates: [
      acceptedModelCandidate(analysis, [
        { event_type: "pricing_change", subject: "OpenAI", object: "GPT-5.6 Luna and Terra prices", evidence_index: 0 },
      ], [
        { start: 0, end: analysisQuote.length, quote: analysisQuote },
      ]),
    ],
  };
  const bundle = buildBundle([decoder, analysis], taxonomy, date, "2026-07-16T00:00:00.000Z", { modelAssist });

  assert.equal(bundle.canonical_events.length, 1);
  assert.equal(bundle.canonical_events[0].event_type, "pricing_change");
  assert.equal(bundle.canonical_events[0].source_refs.length, 2);
  assert.equal("market_scope" in bundle.canonical_events[0], false);
});

test("China market scope survives the canonical Raw and Event build", () => {
  const source = entry(
    "deepseek-cn-market-scope",
    "DeepSeek releases a new reasoning model",
    "DeepSeek released a new reasoning model through its official API documentation. The company published model access details, supported inputs, and release availability for developers.",
    {
      source_name: "DeepSeek official",
      source_registry_id: "cn-deepseek-news",
      source_region: "CN",
      market_region: "CN",
      china_market_match: true,
      china_market_match_basis: "china_entity:DeepSeek:DeepSeek",
      title_zh: "DeepSeek 发布新推理模型",
    },
  );
  const bundle = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.deepEqual(bundle.raw_documents[0].market_scope, {
    source_registry_id: "cn-deepseek-news",
    source_region: "CN",
    market_region: "CN",
    china_market_match: true,
    china_market_match_basis: "china_entity:DeepSeek:DeepSeek",
  });
  assert.deepEqual(bundle.canonical_events[0].market_scope, {
    market_region: "CN",
    china_market_match: true,
    china_market_basis: ["actor_origin"],
    source_registry_ids: ["cn-deepseek-news"],
    claim_refs: bundle.canonical_events[0].claim_refs,
  });
});

test("Biren aliases resolve to the reviewed stable company identity", () => {
  const source = entry(
    "biren-stable-identity",
    "Biren Technology raises $700 million for AI chip development",
    "Biren Technology raised $700 million in a completed financing round for AI chip development. The company said the capital will support its GPU product roadmap and commercial deployment.",
  );
  const bundle = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00.000Z");
  const biren = bundle.entities.find((entity) => entity.canonical_name === "壁仞科技");

  assert.equal(biren?.entity_id, "EN-721eb3fd31f8e1f6");
  assert.equal(bundle.entities.some((entity) => entity.canonical_name === "Biren Technology"), false);
});

test("a Chinese competitor mention does not make a foreign actor a China-origin event", () => {
  const source = entry(
    "foreign-actor-china-comparison",
    "OpenAI releases a reasoning model that outperforms DeepSeek",
    "OpenAI released a reasoning model through its official API. The company reports that the model outperforms DeepSeek on a published reasoning benchmark.",
  );
  const bundle = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00.000Z");

  assert.equal(bundle.raw_documents[0].market_scope?.china_market_match, true);
  assert.equal("market_scope" in bundle.canonical_events[0], false);
});

test("an accepted bundle can receive China market scope without recollecting private evidence", () => {
  const source = entry(
    "deepseek-cn-market-migration",
    "DeepSeek releases a new reasoning model",
    "DeepSeek released a new reasoning model through its official API documentation. The company published model access details and release availability for developers.",
    { title_zh: "DeepSeek 发布新推理模型" },
  );
  const bundle = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00.000Z");
  for (const raw of bundle.raw_documents) delete raw.market_scope;
  for (const event of bundle.canonical_events) delete event.market_scope;

  const result = repairExistingChinaMarketScope(bundle, []);

  assert.equal(result.raw_market_count, 1);
  assert.equal(result.event_market_count, 1);
  assert.deepEqual(bundle.canonical_events[0].market_scope.china_market_basis, ["actor_origin"]);
});

test("China market migration leaves unrelated Raw documents untouched", () => {
  const source = entry(
    "openai-unrelated-market-migration",
    "OpenAI releases a new reasoning model",
    "OpenAI released a new reasoning model through its official API documentation. The company published model access details and release availability for developers.",
  );
  const bundle = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00.000Z");
  for (const raw of bundle.raw_documents) delete raw.market_scope;

  const result = repairExistingChinaMarketScope(bundle, []);

  assert.equal(result.raw_market_count, 0);
  assert.equal(result.event_market_count, 0);
  assert.equal("market_scope" in bundle.raw_documents[0], false);
  assert.equal("market_scope" in bundle.canonical_events[0], false);
});

test("reviewed exact-span QA repairs replace headline recipients; stale and unreviewed repairs cannot", () => {
  const body = "硬氪获悉，AI玩具厂商上海喜梨信息科技有限公司近日完成数千万元新一轮融资。";
  const source = entry("reviewed-recipient", "一家AI玩具公司获数千万元融资", body);
  const candidate = { ...acceptedModelCandidate(source, [{ event_type: "funding", subject: "上海喜梨信息科技有限公司", object: "数千万元新一轮融资", evidence_index: 0 }], [{ start: 0, end: body.length, quote: body }]), task_type: "qa_repair", source_hash: crypto.createHash("sha256").update(body).digest("hex").slice(0,16), review: { decision: "accept", reviewer: "fixture" } };
  const build = (c) => buildBundle([source], taxonomy, date, "2026-07-16T00:00:00Z", { modelAssist: { candidates: [c] } });
  candidate.proposal.action = "extract_claim";
  assert.ok(build(candidate).claims.some(c => c.subject === "上海喜梨信息科技有限公司"));
  const earlierAutomatic = { ...candidate, candidate_id: "MAC-earlier", task_type: "claim_extraction", review: undefined,
    proposal: { claims: [{ ...candidate.proposal.claims[0], subject: "一家AI玩具公司" }] } };
  const reviewedOverAutomatic = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00Z", { modelAssist: { candidates: [earlierAutomatic, candidate] } });
  assert.ok(reviewedOverAutomatic.claims.some(c => c.subject === "上海喜梨信息科技有限公司"));
  for (const c of [{...candidate, source_hash: "0".repeat(16)}, {...candidate, review: undefined}]) {
    assert.ok(!build(c).claims.some(row => row.extraction_method === "model_source_span"));
    assert.notEqual(build(c).claims[0]?.subject, "上海喜梨信息科技有限公司");
  }
});

test("reviewed AI context establishes scope without adding unrelated funding metrics", () => {
  const funding = "Kanurra has raised $6.5 million from venture capital firms.";
  const ai = "Kanurra's AI-powered model audits drug expenditures.";
  const body = `${funding} Drug costs may exceed $20. ${ai}`;
  const source = entry("kanurra-reviewed-context", "Healthtech Startup Kanurra Raises $6.5M", body);
  const candidate = {
    ...acceptedModelCandidate(source, [{ event_type: "funding", subject: "Kanurra", object: "raised $6.5 million", evidence_index: 0 }], [
      { start: 0, end: funding.length, quote: funding },
      { start: body.indexOf(ai), end: body.indexOf(ai) + ai.length, quote: ai },
    ]),
    task_type: "qa_repair",
    source_hash: crypto.createHash("sha256").update(body).digest("hex").slice(0, 16),
    review: { decision: "accept", reviewer: "fixture" },
  };
  candidate.proposal.action = "extract_claim";
  const bundle = buildBundle([source], taxonomy, date, "2026-07-16T00:00:00Z", { modelAssist: { candidates: [candidate] } });
  const event = bundle.canonical_events.find((row) => row.event_type === "funding");
  assert.ok(event);
  assert.deepEqual(event.metrics, ["$6.5 million"]);
  assert.equal(bundle.claims.find((row) => row.claim_type === "funding")?.source_quote, funding);
  candidate.raw_id = bundle.claims.find((row) => row.claim_type === "funding").raw_id;
  const hydratedRawDocuments = bundle.raw_documents.map((raw) => ({ ...raw, body_clean: body }));
  const reviewed = evaluateBundle(bundle, taxonomy, { modelAssist: { candidates: [candidate] }, hydratedRawDocuments });
  assert.equal(reviewed.failures.some((failure) => failure.includes("AI industry scope gate")), false, JSON.stringify(reviewed.failures));
  const unreviewed = evaluateBundle(bundle, taxonomy, { modelAssist: { candidates: [{ ...candidate, review: undefined }] }, hydratedRawDocuments });
  assert.equal(unreviewed.failures.some((failure) => failure.includes("AI industry scope gate")), true);
});


test('malformed funding headlines recover recipients from matching original proceeds', async () => {
  const {repairFundingHeadlineIdentity}=await import('../build-data-center-v4.mjs');
  const {subjectCompanyForEvent,canonicalFundingEventAmount}=await import('../funding-insight-v1-utils.mjs');
  const cases=[
    ['英伟达支持的AI制药公司Iambic在美国IPO融资1.5亿美元','英伟达支持的AI制药公司Iambic在美国IPO','Iambic','1.5亿美元',
      '英伟达参股的AI制药公司Iambic Therapeutics以每股16美元发行约938万股，在美国IPO融资1.5亿美元。公司通过人工智能开发抗癌药物。'],
    ['高维医药获数亿元Pre-A轮融资 聚焦AI制药','高维医药获数亿元Pre-A轮','高维医药','数亿元Pre-A轮',
      '据报道，高维医药宣布完成数亿元Pre-A轮融资，由东方嘉富领投。高维医药开发人工智能药物设计平台。'],
    ['AI眼镜赛道近期迎密集融资 比特幻境完成数亿元天使轮融资','AI眼镜赛道近期迎密集融资 比特幻境','比特幻境','数亿元天使轮',
      '比特幻境于近日宣布完成数亿元天使轮融资，投资方包括博华资本。公司开发AI智能眼镜。除了比特幻境斩获融资外，影目科技完成C+轮融资，融资金额近10亿元。同月，亮亮视野完成超3亿元C+轮融资。'],
  ];
  for(const [title,subject,name,amount,body] of cases) {
    assert.equal(repairFundingHeadlineIdentity(title,body,{subject}).subject,name);
    const bundle=buildBundle([entry('subject-'+name,title,body)],taxonomy,date,date+'T00:00:00Z',{modelAssist:{candidates:[]}});
    const event=bundle.canonical_events.find(e=>e.event_type==='funding');assert.ok(event,name);
    assert.equal(subjectCompanyForEvent(event,bundle.entities,{},bundle.claims,[body])?.canonical_name,name);
    assert.ok(canonicalFundingEventAmount(event,bundle.claims).startsWith(amount.split('Pre-')[0].split('天使')[0]));
    for(const c of bundle.claims.filter(c=>event.claim_refs.includes(c.claim_id))) {
      assert.equal(c.subject,name);assert.equal(body.slice(c.source_span.start,c.source_span.end),c.source_quote);
      if(name==='比特幻境')assert.doesNotMatch(c.source_quote,/影目科技|亮亮视野/);
    }
  }
  assert.equal(repairFundingHeadlineIdentity(cases[0][0],cases[0][0],{subject:cases[0][1]}),null);
  assert.equal(repairFundingHeadlineIdentity(cases[1][0],'高维医药宣布完成1000万元Pre-A轮融资。',{subject:cases[1][1]}),null);
  assert.equal(repairFundingHeadlineIdentity(cases[1][0],'高维医药参与另一家药企数亿元Pre-A轮融资。',{subject:cases[1][1]}),null);
  assert.equal(repairFundingHeadlineIdentity(cases[1][0],'高维医药否认计划数亿元Pre-A轮融资。',{subject:cases[1][1]}),null);
});

test('Chinese startup prefixes resolve from original identity while combined proceeds stay out of a single round', async () => {
  const {repairFundingHeadlineIdentity}=await import('../build-data-center-v4.mjs');
  const {subjectCompanyForEvent,fundingCombinedRoundsNeedReview,isEligibleFundingInsightEvent}=await import('../funding-insight-v1-utils.mjs');
  const title='成立4个月，AI创企元环智能获数亿元融资，顺为资本领投';
  const body='近日，仅成立4个月的元环智能（MetaCircle）宣布完成连续两轮共计数亿元融资。元环智能开发人工智能元模型。种子轮融资由顺为资本领投；种子+轮吸引BV百度风投等机构。';
  const parsed={subject:'成立4个月，AI创企元环智能获数亿元'};
  assert.equal(repairFundingHeadlineIdentity(title,body,parsed)?.subject,'元环智能');
  assert.equal(repairFundingHeadlineIdentity(title,'AI创企元环智能参与另一家公司数亿元融资。',parsed),null);
  const bundle=buildBundle([entry('metacircle',title,body)],taxonomy,date,date+'T00:00:00Z',{modelAssist:{candidates:[]}});
  const event=bundle.canonical_events.find(e=>e.event_type==='funding');assert.ok(event);
  assert.equal(subjectCompanyForEvent(event,bundle.entities,{},bundle.claims,[body])?.canonical_name,'元环智能');
  assert.equal(fundingCombinedRoundsNeedReview(event,bundle.claims),true);
  assert.equal(isEligibleFundingInsightEvent(event,bundle.claims),false);
  assert.equal(fundingCombinedRoundsNeedReview({...event,claim_refs:['single']},[{claim_id:'single',claim_type:'funding',verification_status:'accepted',source_quote:'元环智能完成种子轮融资共计数亿元。'}]),false);
});


test('Tencent News publisher suffix cannot become a financing participant', () => {
  const original = '超10亿，苏州AI芯片创企获新融资，布局3D DRAM存算一体_腾讯新闻';
  const body = '苏州AI芯片公司亿铸科技宣布完成超10亿元融资，融资用于芯片研发。';
  const source = entry('publisher-suffix-recipient', original, body);
  const candidate = { ...acceptedModelCandidate(source,
    [{event_type:'funding',subject:'亿铸科技',object:'超10亿元融资',evidence_index:0}],
    [{start:0,end:body.length,quote:body}]), task_type:'qa_repair',
    source_hash:crypto.createHash('sha256').update(body).digest('hex').slice(0,16),
    review:{decision:'accept',reviewer:'fixture'} };
  candidate.proposal.action='extract_claim';
  const bundle=buildBundle([source],taxonomy,date,'2026-07-16T00:00:00Z',{modelAssist:{candidates:[candidate]}});
  assert.equal(bundle.raw_documents[0].title_original,original);
  assert.equal(bundle.claims[0].subject,'亿铸科技');
  assert.ok(bundle.canonical_events.length);
  assert.ok(!bundle.entities.some(e=>e.canonical_name==='Tencent'));
  assert.equal(normalizeEventTitle(original),original.replace('_腾讯新闻',''));
  assert.equal(normalizeEventTitle('腾讯新闻完成融资'),'腾讯新闻完成融资');
  assert.equal(normalizeEventTitle('Acme完成融资_未登记发布者'),'Acme完成融资_未登记发布者');
  const quote='腾讯向Acme投资1000万美元。';
  assert.ok(organizationMentions(normalizeEventTitle('Acme完成融资_腾讯新闻'),{subject:'Acme'},'funding',quote,[{subject:'Acme',source_quote:quote}]).some(e=>e.canonicalName==='Tencent'));
});


test("funding with an old publication byline cannot inherit today's capture date", () => {
  const raw = {published_at:"2026-10-29", clean_text:"研究公司完成融资\n记者·2021年06月01日 12:34\n研究公司完成融资。"};
  const artifact = {source_url:"https://example.com/news/funding"};
  const check = body => eventSourceEligibility({...raw,clean_text:body},artifact,"研究公司完成融资","2026-10-29",{eventType:"funding"});
  assert.equal(check(raw.clean_text).reason,"funding_source_publication_date_conflict");
  assert.notEqual(check(raw.clean_text.replace("2021年06月01日","2026年10月29日")).reason,"funding_source_publication_date_conflict");
  assert.notEqual(check("公司在2021年06月01日 12:34完成产品测试。现宣布新融资。").reason,"funding_source_publication_date_conflict");
  assert.notEqual(check("公司成立于2021年06月01日\n研究公司宣布新融资。").reason,"funding_source_publication_date_conflict");
  assert.notEqual(check(raw.clean_text.replace("2021年06月01日","2026年10月28日")).reason,"funding_source_publication_date_conflict");
  assert.notEqual(check(raw.clean_text.replace("2021年06月01日","2021年02月31日")).reason,"funding_source_publication_date_conflict");
  const source=entry("old-byline-funding","研究公司完成100万美元融资",raw.clean_text,{published_at:"2026-10-29"});
  const bundle=buildBundle([source],taxonomy,"2026-10-29","2026-10-29T00:00:00Z");
  assert.equal(bundle.canonical_events.length,0);
  assert.ok(bundle.qa_queue.some(row=>row.reason==="funding_source_publication_date_conflict"));
});


test('round-level market trend reports cannot become a company funding event', () => {
  for (const title of ['US Series B Funding Is Up, But Fewer Deals Are Getting Done', 'Series A Funding Is Down, But AI Deals Are Growing', 'U.S. Series C Funding Was Flat In 2026']) {
    const source=entry('series-market-report',title,'Across the US market, AI startups raised $1 billion. US Series B Funding, 2026.',{published_at:'2026-10-30'});
    const bundle=buildBundle([source],taxonomy,'2026-10-30','2026-10-30T00:00:00Z');
    assert.equal(bundle.canonical_events.length,0,title);
    assert.ok(bundle.qa_queue.some(row=>row.reason==='market_overview_not_company_funding_source'),title);
  }
  for (const title of ['Acme Raises $40 Million In Series B Funding', 'US AI Startup Acme Secures $40 Million Series B']) {
    assert.equal(eventSourceEligibility({published_at:'2026-10-30',clean_text:'Acme develops AI models and raised $40 million from investors.'},{source_url:'https://example.com/acme'},title,'2026-10-30',{eventType:'funding'}).accepted,true,title);
  }
});


test('present-tense approaching a funding round is not a completed raise despite the headline',()=>{
  const check=body=>eventSourceEligibility({published_at:'2026-10-30',clean_text:body},{source_url:'https://example.com/funding'},'Acme raises up to $30 billion','2026-10-30',{eventType:'funding'});
  assert.equal(check('Acme is closing in on a new funding round of up to $30 billion.').reason,'proposed_financing_not_completed');
  assert.equal(check('Acme has closed a funding round of $30 billion. Earlier it was closing in on a new funding round.').accepted,true);
});


test('Chinese periodic financing summaries cannot become a company raise despite named companies',()=>{
  const body='十月人工智能市场发生投融资事件236起，披露融资金额约1391.55亿元。根据统计，2026年10月我国人工智能领域共发生投融资事件236起。DeepSeek是本月最大一笔投资，腾讯等机构参与。';
  const titles=[
    'DeepSeek 1055亿引爆，十月融资总额1391.55亿，同比约增10倍，月之暗面、开源中国等冲刺IPO| 2026年10月人工智能领域投融资分析·极新月报',
    '2026年10月人工智能投融资月报：融资总额1391.55亿元',
    'AI融资周报：本周市场共发生融资事件65起',
    '月报：十月AI融资统计与公司动态',
  ];
  for(const title of titles) {
    const decision=eventSourceEligibility({published_at:'2026-10-31',clean_text:body},{source_url:'https://example.com/report'},title,'2026-11-02',{eventType:'funding'});
    assert.equal(decision.accepted,false,title);
    assert.ok(['market_overview_not_company_funding_source','multi_event_roundup_not_single_event_source'].includes(decision.reason),title);
    if(title===titles[0])assert.equal(decision.reason,'market_overview_not_company_funding_source');
    const bundle=buildBundle([entry('chinese-financing-overview',title,body,{published_at:'2026-10-31'})],taxonomy,'2026-11-02','2026-11-02T00:00:00Z');
    assert.equal(bundle.canonical_events.filter(event=>event.event_type==='funding').length,0,title);
    assert.ok(bundle.qa_queue.some(row=>['market_overview_not_company_funding_source','multi_event_roundup_not_single_event_source'].includes(row.reason)),title);
  }
  for(const title of ['月之暗面完成新一轮融资','十月稻田完成5亿元B轮融资','月报科技完成1000万元天使轮融资','DeepSeek完成1055亿元融资','开源中国完成B轮融资']) {
    for(const lead of ['公司宣布已完成本轮融资，用于人工智能产品研发。',body])
      assert.equal(eventSourceEligibility({published_at:'2026-10-31',clean_text:lead},{source_url:'https://example.com/company'},title,'2026-11-02',{eventType:'funding'}).accepted,true,title);
  }
  assert.equal(eventSourceEligibility({published_at:'2026-10-31',clean_text:'公司宣布完成1000万元融资。'},{source_url:'https://example.com/company'},'月报科技完成融资，披露新品分析','2026-11-02',{eventType:'funding'}).accepted,true);
});


test('adjusted fundraising goals are not completed proceeds while explicit closes remain eligible',()=>{
  for(const title of ['AI“烧钱叙事”遇冷？OpenAI融资目标砍掉100亿！','某AI公司将融资目标下调至200亿美元','某AI公司上调募资目标至2亿美元']) {
    assert.equal(eventSourceEligibility({published_at:'2026-11-01',clean_text:'据报道，公司将融资目标下调至200亿美元，投资承诺约110亿美元，预计首轮交割尚未完成。'},{source_url:'https://example.com/funding'},title,'2026-11-02',{eventType:'funding'}).reason,'proposed_financing_not_completed',title);
  }
  for(const title of ['某AI公司完成2亿美元融资，超额达成融资目标','某AI公司已获2亿美元融资，曾调整融资目标','某AI公司融资目标已达成，完成B轮融资'])
    assert.equal(eventSourceEligibility({published_at:'2026-11-01',clean_text:'公司宣布已完成2亿美元B轮融资。'},{source_url:'https://example.com/funding'},title,'2026-11-02',{eventType:'funding'}).accepted,true,title);
});

test('venture capital fund closes are not startup financing even when the fund backs AI',()=>{
 const body='Stockholm-based venture capital firm Creandum has closed a €668 million ($750 million) fund, Creandum VIII, to back early-stage technology startups. The new fund will invest in AI.';
 const title='Swedish VC Creandum closes €668 million CVIII fund – its largest to date';
 const check=(title,text)=>eventSourceEligibility({published_at:'2026-11-02',clean_text:text},{source_url:'https://example.org/announcement'},title,'2026-11-03',{eventType:'funding'});
 assert.equal(check(title,body).reason,'investment_fund_not_company_financing_source');
 for(const t of ['Fundwave raises $5 million in a seed round led by Creandum','Acme raises $5 million from a VC fund'])assert.equal(check(t,body).accepted,true);
 assert.equal(check('VC software startup Fundwave raises $5 million to build a fund management product','Fundwave, an AI software company, has raised $5 million. Its product serves venture capital firms.').accepted,true);
});

test('securities filings and retrospective product interviews cannot become completed same-day rounds',()=>{
 const check=(title,body)=>eventSourceEligibility({published_at:'2026-11-02',clean_text:body},{source_url:'https://example.org/finance'},title,'2026-11-03',{eventType:'funding'});
 assert.equal(check('Oracle files to sell $20 billion in new stock, bonds to finance AI buildout','Oracle filed plans on Monday to issue new stock and more debt.').reason,'proposed_financing_not_completed');
 assert.equal(check('Acme completes $10 billion stock offering','Acme completed its previously planned stock offering.').accepted,true);
 const body='In this episode, we chat with the CTO, following the announcement of their $550M Series E at an $8.8B valuation a couple weeks ago.';
 assert.equal(check('Building AI for Lawyers - Jacob Lauritzen, CTO of Legora',body).reason,'historical_funding_reference_requires_original_date');
 assert.equal(check('Acme raises $550M Series E','Acme announced today a $550M Series E round.').accepted,true);
});


test("publisher AI summaries cannot override original funding claims or their rounds", () => {
  const original = "星河生科宣布完成由远景资本领投的数亿元A+轮融资首关，并迭代AI药物研发平台。";
  const body = original + "\nAI AssistantAI 阅读助手\n星河生科完成数亿元A轮融资首关，扩展AI药物研发。";
  const bundle = buildBundle([entry("publisher-ai-summary", "星河生科完成数亿元A+轮融资首关", body)], taxonomy, date, "2026-07-16T00:00:00.000Z");
  assert.ok(bundle.claims.length > 0);
  assert.ok(bundle.claims.some(claim => claim.source_quote.includes("A+轮")));
  assert.ok(bundle.claims.every(claim => claim.source_span.end <= original.length));
  for (const claim of bundle.claims) assert.equal(body.slice(claim.source_span.start, claim.source_span.end), claim.source_quote);
});

test('restored Pedaily company profiles cannot become events through cached model claims',()=>{
 const raw={raw_qc_decision:'accepted',published_at:'2026-10-30',clean_text:'Acme AI raised seed funding. LATEST DEAL 2025-08-07'};
 for(const url of ['https://vc.pedaily.cn/company/709415.html','https://m.pedaily.cn/vc/company/709415.html']){
  assert.equal(publicEventSourceUrlIssue(url),'company_profile_requires_original_event_source');
  for(const eventType of ['funding','product_release']){
   assert.deepEqual(eventSourceEligibility(raw,{source_url:url},'Acme AI raised seed funding','2026-11-06',{eventType}),{accepted:false,reason:'company_profile_requires_original_event_source'});
  }
 }
 assert.equal(publicEventSourceUrlIssue('https://news.pedaily.cn/202610/553276.shtml'),'');
 assert.equal(publicEventSourceUrlIssue('https://example.com/company/709415.html'),'');
});


test('a cached redirect canonical URL cannot hide a company profile behind a news URL',()=>{
 const raw={raw_qc_decision:'accepted',published_at:'2026-10-30',clean_text:'Acme AI raised seed funding.'};
 assert.deepEqual(eventSourceEligibility(raw,{source_url:'https://news.pedaily.cn/disclosure',canonical_url:'https://vc.pedaily.cn/company/709415.html'},'Acme AI raised seed funding','2026-11-06',{eventType:'funding'}),{accepted:false,reason:'company_profile_requires_original_event_source'});
});


test('Chinese product and conference reports cannot date a retrospective round by the article date',()=>{
 const check=(body,title='Aippy亮相腾讯全球数字生态大会')=>eventSourceEligibility({published_at:'2026-11-04',clean_text:body},{source_url:'https://example.org/conference'},title,'2026-11-08',{eventType:'funding'});
 assert.equal(check('Aippy展示AI游戏社区。\n2026 年 6 月，Aippy 完成数千万美元首轮融资，投后估值 2.5 亿美元。').reason,'historical_funding_reference_requires_original_date');
 assert.equal(check('2025年12月，Aippy完成数千万美元首轮融资。').reason,'historical_funding_reference_requires_original_date');
 for(const body of ['2026年11月，Aippy完成数千万美元融资。','2026年13月，Aippy完成数千万美元融资。','2026年6月，Aippy完成首轮融资。\nAippy今日宣布完成新一轮融资。','2026年6月，Aippy发布AI游戏社区。今日完成数千万美元融资。']) assert.notEqual(check(body).reason,'historical_funding_reference_requires_original_date',body);
 assert.equal(check('2026年6月，Aippy完成首轮融资。','Aippy宣布完成新一轮融资').accepted,true);
});


test('frozen 36kr inputs recover the visible publication day without changing their receipt', () => {
 const title='36氪首发丨AI芯片公司通芯智能完成1亿元种子轮融资';
 const body=title+'\n欧雪·2026年11月12日 10:08\n通芯智能完成1亿元种子轮融资，由星河资本投资。公司研发通用人工智能推理芯片。'+'这款芯片面向云端和边缘人工智能推理应用。'.repeat(20);
 const url='https://www.36kr.com/p/4066136377873286';
 const source=entry('visible-publication',title,body,{original_url:url,canonical_url:url,published_at:'2026-11-13',collected_at:'2026-11-13T00:19:48Z',language:'zh'});
 const b=buildBundle([source],taxonomy,'2026-11-13','2026-11-13T00:00:00Z');
 assert.equal(b.raw_documents[0].published_at,'2026-11-12');
 const e=b.canonical_events.find(e=>e.event_type==='funding');assert.ok(e);
 assert.equal(e.event_time,'2026-11-12');assert.equal(e.disclosed_at,'2026-11-12');
 assert.equal(source.raw.published_at,'2026-11-13');
});


test('source-bound lead-only review preserves accepted intake and removes disputed facts',()=>{
 const quote='AI芯片公司Acme完成数亿元Pre-A轮融资，用于研发AI推理芯片。';
 const source=entry('reviewed-summary','AI芯片公司Acme完成数亿元Pre-A轮融资',quote.repeat(20),{language:'zh'});
 source.intake_document={intake_diagnostics:{eligible_for_v4_extraction:false,raw_qc_downstream_use:'lead_only'}};
 const original=structuredClone(source),baseline=buildBundle([source],taxonomy,date,'2026-07-16T00:00:00Z');
 // Legacy pooled/eligibility booleans alone are not financing fact dispositions.
 assert.ok(baseline.canonical_events.some(e=>e.event_type==='funding'));
 const sourceId=baseline.source_artifacts[0].source_artifact_id;
 const review={disposition:'lead_only',reviewed_by:'responsible reviewer',reviewed_at:'2026-07-16T00:00:00Z',reason:'summary round conflicts with captured full original',source_url:source.raw.original_url,content_hash:source.raw.content_hash,source_quote:quote,quote_sha256:crypto.createHash('sha256').update(quote).digest('hex')};
 const options={sourceFactReviews:{schema_version:'SOURCE-FACT-REVIEW-1',sources:{[sourceId]:review}}};
 const b=buildBundle([source],taxonomy,date,'2026-07-16T00:00:00Z',options);
 assert.equal(b.raw_documents.length,1);assert.equal(b.raw_documents[0].content_hash,source.raw.content_hash);
 assert.equal(b.claims.length,0);assert.equal(b.canonical_events.length,0);
 assert.ok(b.qa_queue.some(r=>r.reason==='reviewed_source_lead_only'));
 assert.deepEqual(source,original);
 review.content_hash='unrelated-body';
 assert.throws(()=>buildBundle([source],taxonomy,date,'2026-07-16T00:00:00Z',options),/source_fact_review_binding_mismatch/);
});


test('36kr publisher suffix is presentation metadata, not the funding object',async()=>{
 const title='“青葵智造”完成亿元A轮融资-36氪',body='AI软件公司青葵智造近日宣布完成亿元A轮融资，由甲投资参投。青葵智造提供AI科学研发软件。';
 const input=entry('publisher-suffix',title,body.repeat(10),{language:'zh'}),snapshot=structuredClone(input);
 const b=buildBundle([input],taxonomy,date,'2026-07-16T00:00:00Z'),event=b.canonical_events.find(e=>e.event_type==='funding');
 assert.ok(event);assert.doesNotMatch(event.object,/-36氪/u);assert.ok(b.claims.every(c=>c.object!=='-36氪'));
 assert.equal(normalizeEventTitle(title),'“青葵智造”完成亿元A轮融资');
 assert.equal(normalizeEventTitle('36氪完成A轮融资'),'36氪完成A轮融资');
 assert.equal(normalizeEventTitle('Acme完成融资，投资方为36氪基金'),'Acme完成融资，投资方为36氪基金');
 const {canonicalFundingEventAmount}=await import('../funding-insight-v1-utils.mjs');assert.equal(canonicalFundingEventAmount(event,b.claims),'亿元');
 assert.deepEqual(input,snapshot);
});


test('investor activity reports cannot turn portfolio rounds into financing of the investor', () => {
  const body='Acme and its venture arm have participated in more than 120 startup funding deals this year as a corporate investor. The largest portfolio deal was PortfolioCo Series G, which closed at $12 billion in March.';
  for (const title of ['Market Data: Acme’s Startup Funding Deals Hit A Record', 'Acme venture investments hit a record']) {
    const source=entry('investor-activity',title,body,{published_at:'2026-11-13'});
    const decision=eventSourceEligibility(source.raw,{source_url:source.raw.original_url},title,'2026-11-16',{eventType:'funding'});
    assert.equal(decision.reason,'investor_activity_not_company_funding_source',title);
    const bundle=buildBundle([source],taxonomy,'2026-11-16','2026-11-16T00:00:00Z');
    assert.equal(bundle.canonical_events.filter(e=>e.event_type==='funding').length,0,title);
  }
  for (const title of ['Acme raises $12 million for AI products', 'Acme raises $12 million after a record year for startup funding deals']) {
    assert.equal(eventSourceEligibility({published_at:'2026-11-13',clean_text:body},{source_url:'https://example.com/acme'},title,'2026-11-16',{eventType:'funding'}).accepted,true,title);
  }
  assert.equal(eventSourceEligibility({published_at:'2026-11-13',clean_text:'Acme has raised $12 million to expand its AI startup investment analytics product.'},{source_url:'https://example.com/acme'},'Acme startup funding deals platform secures $12 million','2026-11-16',{eventType:'funding'}).accepted,true);
});


test('sector-wide circular-financing estimates are not an issuer funding round', () => {
  const body='研究机构估计，AI 企业之间的循环融资规模已经超过1万亿美元。这是行业投资与采购回流的整体规模，不是机构融资公告。';
  const cases=[['研究机构警告：AI行业循环融资规模超1万亿美元',body,'zh'],['Report: AI circular financing totals $1 trillion','The bureau estimates circular financing among AI companies exceeds $1 trillion. This is a sector-wide estimate, not a company raise.','en']];
  for(const [title,lead,language] of cases) {
    const source=entry('sector-circular-estimate',title,lead,{published_at:'2026-11-16',language});
    const decision=eventSourceEligibility(source.raw,{source_url:source.raw.original_url},title,'2026-11-17',{eventType:'funding'});
    assert.equal(decision.reason,'market_overview_not_company_funding_source',title);
    const b=buildBundle([source],taxonomy,'2026-11-17','2026-11-17T00:00:00Z');
    assert.equal(b.canonical_events.filter(e=>e.event_type==='funding').length,0,title);
  }
  for(const title of ['循环科技完成1000万元A轮融资','循环融资科技完成1000万元融资','Acme raises $10 million for circular financing analytics'])
    assert.equal(eventSourceEligibility({published_at:'2026-11-16',clean_text:body},{source_url:'https://example.com/company'},title,'2026-11-17',{eventType:'funding'}).accepted,true,title);
});


test("source translation cache and public display share the minimum title length", () => {
  const source = "The Lakehouse for AI";
  for (const short of ["AI湖仓", "AI 湖仓"]) {
    assert.equal(titleTranslationLooksUsable(source, short), true); // valid Raw label, not a public event title
    assert.equal(generatedTitleTranslationLooksUsable(source, short, {requirePublicTitle:true}), false);
    assert.equal(buildEventDisplayTitle({rawDocument:{title_original:source,title_zh:short}}), "");
  }
  assert.equal(generatedTitleTranslationLooksUsable("News Archive", "新闻存档"), true);
  assert.equal(generatedTitleTranslationLooksUsable("News Archive", "新闻存档", {requirePublicTitle:true}), false);
  const title = "面向AI的湖仓";
  assert.equal(titleTranslationLooksUsable(source, title), true);
  assert.equal(buildEventDisplayTitle({rawDocument:{title_original:source,title_zh:title}}), title);
});

test('location possessive funding headlines bind the recipient and exclude navigation and industry totals',()=>{
 const title='London’s Perry AI raises €2 million to bring AI-powered legal intelligence to private capital funds';
 const body=[
  'HomeUK-StartupsLondon’s Perry AI raises €2 million to bring AI-powered legal intelligence to...',
  title,
  'Perry AI, the London-based startup building an AI-powered legal operating system for private equity and venture capital funds, has raised €2 million ($2.2 million) in a Seed funding round.',
  'The round was led by Haatch, with participation from Antler.',
  'The company says the Seed funding round was oversubscribed, driven by strong interest in the LegalTech space, with funding surpassing €2.09 billion ($2.3 billion) in the first quarter of 2026 alone.',
  'Previous articleSwiss robotics company raises €9 million',
 ].join('\n');
 const bundle=buildBundle([entry('perry-complete-article',title,body,{title_zh:'伦敦Perry AI融资200万欧元，拓展法律AI平台'})],taxonomy,date,'2026-07-16T00:00:00.000Z');
 assert.equal(bundle.canonical_events.length,1);
 assert.equal(bundle.claims.every(c=>c.subject==='Perry AI'),true);
 assert.equal(bundle.claims.some(c=>/HomeUK|billion|Previous article|\.\.\.$/u.test(c.source_quote)),false);
 assert.deepEqual(bundle.canonical_events[0].metrics,['€2 million','$2.2 million']);
 assert.equal(bundle.entities.some(e=>e.canonical_name==='Perry AI'),true);
});

test("reviewed first-person funding repair does not retain the pronoun as a second company",()=>{
 const funding="We raised a $17.5 million Series A at a $110 million post-money valuation.";
 const identity="That is what Every is: a 35-person media and technology company building AI tools for teams.";
 const body=funding+" "+identity,source=entry("every-reviewed-identity","We Raised $17.5 Million to Build AI Tools",body);
 const candidate={...acceptedModelCandidate(source,[{event_type:"funding",subject:"Every",object:"$17.5 million Series A",evidence_index:0}],
 [{start:0,end:funding.length,quote:funding},{start:body.indexOf(identity),end:body.length,quote:identity}]),
 task_type:"qa_repair",source_hash:crypto.createHash("sha256").update(body).digest("hex").slice(0,16),review:{decision:"accept",reviewer:"fixture"}};
 candidate.proposal.action="extract_claim";
 const bundle=buildBundle([source],taxonomy,date,"2026-07-16T00:00:00Z",{modelAssist:{candidates:[candidate]}});
 const event=bundle.canonical_events.find(e=>e.event_type==="funding");assert.ok(event);
 const names=bundle.entities.filter(e=>event.entities.includes(e.entity_id)).map(e=>e.canonical_name);
 assert.ok(names.includes("Every"));assert.equal(names.includes("We"),false);
});


test('counted-company funding roundups cannot attribute a global monthly total to a named company', () => {
  const title = '11 Companies Raised More Than Half Of November’s $50B In Startup Funding';
  const body = 'Global venture funding rose 18% year over year to $50 billion in November. More than half of that money went to just 11 AI-related companies. OpenAI closed an $11 billion first tranche, separate from the global total.';
  const source = entry('counted-company-market-total', title, body, {published_at:'2026-12-03', language:'en'});
  const decision = eventSourceEligibility(source.raw, {source_url:source.raw.original_url}, title, '2026-12-08', {eventType:'funding'});
  assert.equal(decision.accepted, false);
  assert.equal(decision.reason, 'market_overview_not_company_funding_source');
  const bundle = buildBundle([source], taxonomy, '2026-12-08', '2026-12-08T00:00:00Z');
  assert.equal(bundle.canonical_events.filter(event=>event.event_type==='funding').length, 0);
  assert.ok(bundle.qa_queue.some(row=>row.reason==='market_overview_not_company_funding_source'));
});

test('market totals in background do not block explicit company funding headlines', () => {
  const body = 'Acme develops AI security software and has raised $12 million in Series A financing. Global venture funding rose to $50 billion in November.';
  for (const title of ['Acme raises $12 million in Series A financing', '11 Companies raises $12 million for its AI product']) {
    assert.equal(eventSourceEligibility({published_at:'2026-12-07',clean_text:body},{source_url:'https://example.com/acme'},title,'2026-12-08',{eventType:'funding'}).accepted,true,title);
  }
  const title='11 Companies Raised More Than Half Of November’s $50B In Startup Funding';
  assert.notEqual(eventSourceEligibility({published_at:'2026-12-07',clean_text:'Acme develops AI software and raised $12 million.'},{source_url:'https://example.com/acme'},title,'2026-12-08',{eventType:'funding'}).reason,'market_overview_not_company_funding_source');
});


test('relative-year historical rounds cannot acquire an analysis article publication date', () => {
  const title = '警惕OpenAI，成为AI产业下一个「大雷」';
  const check = (body, publishedAt = '2026-12-04', headline = title) => eventSourceEligibility(
    {published_at:publishedAt, clean_text:body}, {source_url:'https://example.com/analysis'},
    headline, '2026-12-09', {eventType:'funding'},
  );
  for (const body of [
    '今年3月，OpenAI顶着8520亿美元估值，一口气融了1220亿美元。OpenAI最新一轮200亿美元的融资却迟迟无法完成。据彭博社11月6日报道，OpenAI当时仅完成约110亿美元的融资。',
    '今年3月，Acme完成了1200万美元融资。Acme新一轮尚未完成融资。',
    '去年12月，Acme完成了1200万美元融资。',
    '前年3月，Acme募得1200万美元。',
  ]) {
    assert.equal(check(body).reason, 'historical_funding_reference_requires_original_date', body);
  }
  for (const body of [
    '今年12月，Acme完成了1200万美元融资。',
    '据彭博社12月3日报道，Acme完成了1200万美元融资。',
    '今年13月，Acme完成了1200万美元融资。',
    'Acme完成了1200万美元融资。',
    '今年3月，Acme完成了1200万美元融资。Acme今日宣布完成2000万美元新一轮融资。',
  ]) {
    assert.notEqual(check(body).reason, 'historical_funding_reference_requires_original_date', body);
  }
  for (const headline of ['Acme宣布完成新一轮融资', 'Acme raises $20 million in Series A financing']) {
    assert.equal(check('今年3月，Acme完成了1200万美元融资。', '2026-12-04', headline).accepted, true, headline);
  }
});

test('investor-first and descriptive headlines bind one recipient to two independent seed sources', () => {
  const issuer = 'Desert Ant Labs';
  const articles = [
    entry('backer-prefix', 'Backed by Plural and Relentless, Desert Ant Labs raises €21M to rethink AI',
      'European AI lab Desert Ant Labs has\nraised €21 million in seed funding in a round co-led by Plural and Relentless\nto develop efficient AI models for everyday devices.'),
    entry('descriptive-prefix', 'Dutch AI startup Desert Ant Labs raises €21 million to develop AI',
      'Desert Ant Labs, the Dutch AI lab building an intelligence layer for personal devices, has raised €21 million in Seed funding for new model research.'),
  ];
  const b = buildBundle(articles, taxonomy, date, date + 'T00:00:00Z');
  assert.equal(b.canonical_events.length, 1);
  assert.equal(b.canonical_events[0].source_refs.length, 2);
  assert.deepEqual(b.entities.map(e => e.canonical_name), [issuer]);
  assert.equal(b.claims.length, 2);
  for (const claim of b.claims) {
    assert.equal(claim.subject, issuer);
    assert.ok(claim.source_quote.includes(issuer));
    const doc = b.raw_documents.find(x => x.raw_id === claim.raw_id);
    const raw = articles.find(x => sourceArtifact(x.raw, x.file).source_artifact_id === doc.source_artifact_id).raw;
    assert.equal(raw.clean_text.slice(claim.source_span.start, claim.source_span.end), claim.source_quote);
  }
});

test('a backer headline alone cannot authorize an investor or a conflicting round as the recipient', () => {
  const title = 'Backed by Alpha and Beta, Horizon AI raises €21M for new models';
  for (const [i, body] of [
    'Horizon AI has raised $21 million in seed funding.',
    'Horizon AI has raised €12 million in seed funding.',
    'Horizon AI plans to raise €21 million in seed funding.',
    'Alpha raised €21 million to invest in AI startups.',
    title,
  ].entries()) {
    const b = buildBundle([entry('bad-backer-' + i, title, body)], taxonomy, date, date + 'T00:00:00Z');
    assert.equal(b.canonical_events.length, 0, body);
    assert.ok(b.qa_queue.some(row => row.reason === 'funding_recipient_needs_original_confirmation'));
  }
});

test('market financing totals and investor fund interviews stay out of company rounds', () => {
  const rows = [
    ['AI芯片融资狂飙至2320亿美元，华尔街预计明年还将大幅扩张', '以芯片为抵押的AI融资规模在短短一年内突破2320亿美元，已相当于美国页岩油繁荣期债务总量的三分之二。'],
    ['How Series A Investor North Ventures Tells Whether An AI Startup’s Revenue Will Stick', 'They raised $150 million for their first institutional fund and announced a $200 million second fund.'],
  ];
  for (const [title, body] of rows) {
    assert.equal(eventSourceEligibility({body_clean:body, clean_text:body}, {source_url:'https://example.com/story'}, title, date, {eventType:'funding'}).accepted, false);
  }
  assert.equal(eventStatus('AI公司筹资购买芯片', '该公司正与银行谈判，希望获得170亿美元融资。', 'funding'), 'in_progress');
  assert.equal(eventStatus('星舟AI完成B轮融资', '星舟AI完成B轮融资，正与客户谈判采购价格。', 'funding'), 'completed');
});

test('a matching amount does not resolve contradictory funding rounds', () => {
  const title = 'Backed by Alpha and Beta, Horizon AI raises €21M in Series B funding';
  const body = 'Horizon AI has raised €21 million in seed funding to build efficient AI software.';
  const b = buildBundle([entry('other-round', title, body)], taxonomy, date, date + 'T00:00:00Z');
  assert.equal(b.canonical_events.length, 0);
});

test('Chinese investor deployment totals require corroborating portfolio counts and preserve company rounds', () => {
  const title = '甲公司今年投资至少 700 亿美元：参与 148 轮融资';
  const body = '数据显示，2026 年甲公司参与了 148 轮企业融资，较上年大幅增长。其投资组合包括多个模型公司。';
  const decide = (headline, text=body) => eventSourceEligibility({published_at:'2026-12-23',clean_text:text},{source_url:'https://example.com/portfolio'},headline,'2026-12-24',{eventType:'funding'});
  assert.equal(decide(title).reason,'investor_activity_not_company_funding_source');
  assert.equal(decide('甲公司累计投资近 10 亿元，参投 12 轮融资','该机构已参投12轮融资。').reason,'investor_activity_not_company_funding_source');
  assert.equal(decide('乙公司完成 2 亿元融资，领投方今年投资 10 亿元并参与 12 轮融资').accepted,true);
  assert.equal(decide(title,'该公司参与了一轮投资。').accepted,true);
  assert.equal(decide(title,'当年该公司参与了 12 轮企业融资。').accepted,true);
  assert.equal(decide('甲公司今年投资 1 亿元，参与 1 轮融资','本年参与了 1 轮企业融资。').accepted,true);
  assert.equal(decide('乙公司完成新一轮融资').accepted,true);
});
