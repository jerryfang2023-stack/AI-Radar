import assert from "node:assert/strict";

test("source-title indefinite singular durations retain their numeric meaning", () => {
  const source = "Meta's AI agent Muse draws 500,000 users in a week along with claims it copied OpenClaw";
  assert.equal(sourceTitleFactsPreserved(source, "Meta的AI代理Muse一周内吸引50万用户，同时被指抄袭OpenClaw"), true);
  assert.equal(sourceTitleFactsPreserved(source, "Meta的AI智能体Muse两周内吸引50万用户，同时被指抄袭OpenClaw"), false);
  assert.equal(sourceTitleFactsPreserved(source, "Meta的AI智能体Muse一周内吸引500万用户，同时被指抄袭OpenClaw"), false);
  assert.equal(sourceTitleFactsPreserved("AI agent completes a task in an hour", "AI智能体在一小时内完成任务"), true);
  assert.equal(sourceTitleFactsPreserved("AI agent completes a task", "AI智能体完成一项任务"), true);
});

test("source-title free trial durations preserve both duration and credit amount", () => {
  const source = "Anthropic is giving startups a free year of Claude Team and $1,000 in credits";
  const translation = "Anthropic为初创公司提供一年免费的Claude Team和1,000美元信用额度";
  assert.equal(generatedTitleTranslationLooksUsable(source, translation), true);
  assert.equal(sourceTitleFactsPreserved(source, translation.replace("一年", "两年")), false);
  assert.equal(sourceTitleFactsPreserved(source, translation.replace("1,000", "10,000")), false);
  assert.equal(sourceTitleFactsPreserved("Claude Team offers one free month", "Claude Team提供一个月免费试用"), true);
});

test("source-title dates accept Chinese spacing but reject changed calendar facts", () => {
  const source = "eu ai act: AI Brief, 11 September 2026 - iSystem.ai";
  assert.equal(sourceTitleFactsPreserved(source, "欧盟 AI 法案：AI 简报，2026 年 9 月 11 日"), true);
  assert.equal(sourceTitleFactsPreserved(source, "欧盟 AI 法案：AI 简报，2026年9月11日"), true);
  for (const wrong of ["2026 年 10 月 11 日", "2026 年 9 月 12 日", "2025 年 9 月 11 日"]) {
    assert.equal(sourceTitleFactsPreserved(source, `欧盟 AI 法案：AI 简报，${wrong}`), false);
  }
  assert.equal(sourceTitleFactsPreserved("Trump may be forced to reveal secret rules feds use for AI safety testing", "特朗普或被迫公开联邦政府AI安全测试的秘密规则"), true);
});
import test from "node:test";
import {
  opinionTranslationProblems,
  selectDeepSeekModel,
  sourceTextHash,
  translateOpinionWithDeepSeek,
} from "../deepseek-translation-client.mjs";
import { translateOpinionText } from "../opinion-translation-utils.mjs";
test("title translation survives four transient timeouts, but stops on auth or invalid facts", async context => {
  const oldKey=process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY='test-key';
  context.after(()=>{if(oldKey===undefined)delete process.env.DEEPSEEK_API_KEY;else process.env.DEEPSEEK_API_KEY=oldKey;});
  let calls=0,mode='timeout';
  context.mock.method(globalThis,'fetch',async()=>{
    calls++;
    if(mode==='auth')return new Response('',{status:401});
    if(mode==='timeout' && calls<5)throw new DOMException('request timed out','TimeoutError');
    return Response.json({choices:[{message:{content:mode==='bad'?'Acme完成2000万美元融资':'Acme完成1000万美元融资'}}]});
  });
  const waits=[];
  const recovered=await generateSourceTitleTranslation('Acme raises $10 million',{provider:'deepseek',wait:async ms=>waits.push(ms)});
  assert.equal(recovered.status,'translated');assert.equal(calls,5);assert.deepEqual(waits,[1000,2000,4000,4000]);
  mode='auth';calls=0;
  const auth=await generateSourceTitleTranslation('Acme raises $10 million',{provider:'deepseek',wait:async()=>assert.fail('auth must not retry')});
  assert.equal(auth.status,'needs_ingestion_translation');assert.equal(calls,1);
  mode='bad';calls=0;
  const rejected=await generateSourceTitleTranslation('Acme raises $10 million',{provider:'deepseek',wait:async()=>assert.fail('facts must not be retried as a timeout')});
  assert.equal(rejected.status,'needs_ingestion_translation');assert.equal(calls,2);
});
import {
  extractMoneyAmounts,
  generateSourceTitleTranslation,
  generatedTitleTranslationLooksUsable,
  sourceTitleFactsPreserved,
  sourceTitleNeedsChineseTranslation,
} from "../source-title-translation-generator.mjs";

test("standalone protected product names do not require artificial translation", () => {
  assert.equal(sourceTitleNeedsChineseTranslation("NVIDIA AI Enterprise"), false);
  assert.equal(sourceTitleNeedsChineseTranslation("NVIDIA AI Enterprise launches a new release"), true);
});

test("routes short text to Flash and long multi-paragraph text to Pro", () => {
  const env = { DEEPSEEK_FLASH_MODEL: "flash", DEEPSEEK_PRO_MODEL: "pro" };
  assert.equal(selectDeepSeekModel("Short source title", { env }), "flash");
  assert.equal(selectDeepSeekModel("one\n\ntwo\n\nthree", { env }), "pro");
  assert.equal(selectDeepSeekModel("short", { env, preferPro: true }), "pro");
});

test("translation quality preserves URL, handle, version, and amount", () => {
  const source = "@OpenAI shipped GPT-5.6 for $5.5M https://example.com/x";
  const good = "@OpenAI 发布 GPT-5.6，金额为 $5.5M https://example.com/x";
  assert.deepEqual(opinionTranslationProblems(source, good), []);
  assert.match(opinionTranslationProblems(source, "OpenAI 发布了新版本").join(" "), /missing_/u);
});

test("accepts faithful URL-heavy translations with four Chinese characters", () => {
  const source = "Watch: https://example.com/a @OpenAI";
  const translation = "观看链接：https://example.com/a @OpenAI";
  assert.deepEqual(opinionTranslationProblems(source, translation), []);
});

test("retries a failed Flash translation with Pro", async () => {
  const previous = {
    key: process.env.DEEPSEEK_API_KEY,
    flash: process.env.DEEPSEEK_FLASH_MODEL,
    pro: process.env.DEEPSEEK_PRO_MODEL,
  };
  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.DEEPSEEK_FLASH_MODEL = "flash";
  process.env.DEEPSEEK_PRO_MODEL = "pro";
  const models = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    models.push(body.model);
    const content = body.model === "flash"
      ? "这是缺少链接的译文"
      : "这是完整译文 https://example.com/a";
    return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  try {
    const result = await translateOpinionWithDeepSeek("Translate this https://example.com/a", { fetchImpl });
    assert.equal(result.status, "translated");
    assert.equal(result.model, "pro");
    assert.equal(result.qualityStatus, "passed_after_pro_retry");
    assert.deepEqual(models, ["flash", "pro"]);
  } finally {
    if (previous.key === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous.key;
    if (previous.flash === undefined) delete process.env.DEEPSEEK_FLASH_MODEL; else process.env.DEEPSEEK_FLASH_MODEL = previous.flash;
    if (previous.pro === undefined) delete process.env.DEEPSEEK_PRO_MODEL; else process.env.DEEPSEEK_PRO_MODEL = previous.pro;
  }
});

test("does not reuse legacy MyMemory cache entries", async () => {
  const source = "A source that needs translation";
  const cache = {
    item: {
      translation: "一个旧译文",
      status: "translated",
      method: "mymemory",
      sourceHash: sourceTextHash(source),
    },
  };
  const result = await translateOpinionText(source, { cache, cacheKey: "item", allowNetwork: false });
  assert.equal(result.status, "pending_translation");
  assert.equal(result.method, "translation_network_disabled");
});

test("treats Indian lakh and Chinese wan counts as equivalent", () => {
  assert.equal(sourceTitleFactsPreserved(
    "VANI powers over 1 Lakh conversations daily",
    "VANI 每天支持超过 10 万次对话",
  ), true);
});

test("treats Indian crore and Chinese yi monetary amounts as equivalent", () => {
  const symbolTitle = "TCS Wins ₹122.6 Crore Odisha AI Governance Deal to Build OSWAS 3.0 for 50,000 Users - InfotechLead";
  const symbolTranslation = "TCS 赢得奥迪沙邦 12.26 亿卢比 AI 治理项目，为 50,000 名用户建设 OSWAS 3.0";
  assert.equal(sourceTitleFactsPreserved(symbolTitle, symbolTranslation), true);
  assert.equal(generatedTitleTranslationLooksUsable(symbolTitle, symbolTranslation), true);

  const codeTitle = "TCS Wins INR 122 Crore Bid to Build AI-enabled Digital Governance Platform - Entrepreneur India";
  const codeTranslation = "TCS 赢得 12.2 亿卢比项目，建设 AI 数字治理平台";
  assert.equal(sourceTitleFactsPreserved(codeTitle, codeTranslation), true);
  assert.equal(generatedTitleTranslationLooksUsable(codeTitle, codeTranslation), true);
  assert.equal(sourceTitleFactsPreserved(
    "TCS Wins ₹122.6 Crore Odisha AI Governance Deal",
    "TCS 赢得奥迪沙邦 1.226 亿卢比 AI 治理项目",
  ), false);
});

test("preserves multiplier words and scaled non-money counts", () => {
  assert.equal(sourceTitleFactsPreserved("improves reliability 20x", "将可靠性提升 20 倍"), true);
  assert.equal(sourceTitleFactsPreserved("serves 1.6 million residents", "服务 160 万居民"), true);
  assert.equal(sourceTitleFactsPreserved("matches models five times its size", "媲美其规模五倍的模型"), true);
  assert.equal(sourceTitleFactsPreserved("double the performance", "性能翻倍"), true);
  assert.equal(sourceTitleFactsPreserved("double the performance", "性能翻一番"), true);
});

test("distinguishes Chinese growth increments from final multipliers", () => {
  const source = "Daily AI usage in the U.S. has more than doubled in just six months";
  for (const translation of [
    "美国每日AI使用量在短短六个月内增长了一倍多",
    "美国日常AI使用量在短短六个月内增长逾一倍",
    "美国每日AI使用量在六个月内增长超过1倍",
  ]) assert.equal(sourceTitleFactsPreserved(source, translation), true, translation);
  for (const translation of [
    "美国每日AI使用量在六个月内增长两倍",
    "美国每日AI使用量在五个月内增长一倍多",
    "美国每日AI使用量在六个月内增长至一倍",
  ]) assert.equal(sourceTitleFactsPreserved(source, translation), false, translation);
  assert.equal(sourceTitleFactsPreserved("AI usage tripled in six months", "AI使用量在六个月内增长两倍"), true);
});

test("recognizes explicitly qualified Indian rupees without accepting magnitude errors", () => {
  const source = "TCS Wins INR 122 Crore Bid to Build AI-enabled Digital Governance Platform";
  assert.equal(sourceTitleFactsPreserved(source, "TCS 赢得 12.2 亿印度卢比项目，构建 AI 数字治理平台"), true);
  assert.equal(sourceTitleFactsPreserved(source, "TCS 赢得 122 亿印度卢比项目，构建 AI 数字治理平台"), false);
  assert.equal(sourceTitleFactsPreserved(source, "TCS 赢得 12.2 亿美元项目，构建 AI 数字治理平台"), false);
});

test("protects Indian money spans through both title attempts and keeps the numeric gate", async (context) => {
  const previousKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "test-key";
  context.after(() => {
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previousKey;
  });
  const requests = [];
  let rejectBoth = false;
  let responseOverride = "";
  context.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    requests.push(request);
    const content = responseOverride || (rejectBoth || requests.length === 1
      ? "TCS 赢得 122 亿卢比项目，构建 AI 数字治理平台"
      : "TCS 赢得 WS_MONEY_A 项目，构建 AI 数字治理平台");
    return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
  });
  const source = "TCS Wins INR 122 Crore Bid to Build AI-enabled Digital Governance Platform";
  const result = await generateSourceTitleTranslation(source, { provider: "deepseek" });
  assert.equal(result.status, "translated");
  assert.equal(result.titleZh, "TCS 赢得 INR 122 Crore 项目，构建 AI 数字治理平台");
  assert.equal(requests.length, 2);
  for (const request of requests) {
    const prompt = request.messages.map((message) => message.content).join("\n");
    assert.match(prompt, /protected monetary placeholders verbatim/u);
    assert.match(prompt, /WS_MONEY_A/u);
    assert.doesNotMatch(prompt, /INR 122 Crore|1220000000/u);
  }
  rejectBoth = true;
  const rejected = await generateSourceTitleTranslation(source, { provider: "deepseek" });
  assert.equal(rejected.status, "needs_ingestion_translation");
  assert.equal(rejected.titleZh, "");
  responseOverride = "TCS 为 50,000 名用户建设 AI 平台，获得 WS_MONEY_B 与 WS_MONEY_A";
  const multiple = await generateSourceTitleTranslation(
    "TCS receives ₹1cr and INR 2 crores to build AI platforms for 50,000 users",
    { provider: "deepseek" },
  );
  assert.equal(multiple.status, "translated");
  assert.match(multiple.titleZh, /INR 2 crores 与 ₹1cr/u);
});

test("isolates translations when both model passes omit protected facts", async () => {
  const previous = { key: process.env.DEEPSEEK_API_KEY, flash: process.env.DEEPSEEK_FLASH_MODEL, pro: process.env.DEEPSEEK_PRO_MODEL };
  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.DEEPSEEK_FLASH_MODEL = "flash";
  process.env.DEEPSEEK_PRO_MODEL = "pro";
  const fetchImpl = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "企业将扩大投入。" } }] }) });
  try {
    const result = await translateOpinionWithDeepSeek("Companies will expand 100s of programs with @box", { fetchImpl, preferPro: true });
    assert.equal(result.status, "pending_translation");
    assert.equal(result.qualityStatus, "failed");
    assert.match(result.qualityProblems.join(" "), /missing_(?:number|handle)/u);
  } finally {
    if (previous.key === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previous.key;
    if (previous.flash === undefined) delete process.env.DEEPSEEK_FLASH_MODEL; else process.env.DEEPSEEK_FLASH_MODEL = previous.flash;
    if (previous.pro === undefined) delete process.env.DEEPSEEK_PRO_MODEL; else process.env.DEEPSEEK_PRO_MODEL = previous.pro;
  }
});
test('funding titles preserve trillion shorthand and fold growth without treating doubles down as a number', () => {
  assert.equal(sourceTitleFactsPreserved('Anthropic raises $65 billion, nears $1T valuation ahead of IPO', 'Anthropic 融资 650 亿美元，IPO 前估值接近 1 万亿美元'), true);
  assert.equal(sourceTitleFactsPreserved('Anthropic nears $1T valuation', 'Anthropic 估值接近 1 亿美元'), false);
  assert.equal(sourceTitleFactsPreserved('Sequoia doubles down on Cymphony', '红杉加码 Cymphony'), true);
  assert.equal(sourceTitleFactsPreserved('Revenue doubles', '营收增长'), false);
  assert.equal(sourceTitleFactsPreserved('Anthropic revenue grows fivefold', 'Anthropic 营收增至五倍'), true);
  assert.equal(sourceTitleFactsPreserved('Anthropic revenue grows fivefold', 'Anthropic 营收增长五倍'), false);
});


test("headline singular age compounds retain the implicit one", () => {
  const source = "Year-old AI lab Flapping Airplanes raises $1B at a $6B valuation";
  const translated = "成立一年的 AI 实验室 Flapping Airplanes 融资10亿美元，估值60亿美元";
  assert.equal(generatedTitleTranslationLooksUsable(source, translated), true);
  for (const wrong of [translated.replace("一年", "2年"), translated.replace("一年", ""), translated.replace("10亿美元", "20亿美元"), translated.replace("60亿美元", "6亿美元")]) {
    assert.equal(sourceTitleFactsPreserved(source, wrong), false);
  }
  assert.equal(sourceTitleFactsPreserved("Month-old AI lab raises $1M", "成立一个月的AI实验室融资100万美元"), true);
  assert.equal(sourceTitleFactsPreserved("Two-year-old AI lab raises $1M", "成立2年的AI实验室融资100万美元"), true);
  assert.equal(sourceTitleFactsPreserved("2-year-old AI lab raises $1M", "成立一年的AI实验室融资100万美元"), false);
  assert.equal(sourceTitleFactsPreserved("AI lab raises $1M", "成立一年的AI实验室融资100万美元"), false);
});

test('FuriosaAI quadrupled valuation preserves Chinese compounded doublings',()=>{
 const source='FuriosaAI Quadruples Valuation to $2.9 Billion in Nvidia Chase';
 for(const target of ['FuriosaAI估值翻两番至29亿美元，追赶Nvidia','FuriosaAI 在追赶 Nvidia 的过程中估值翻了2番至 $2.9 Billion'])
  assert.equal(generatedTitleTranslationLooksUsable(source,target),true);
 for(const target of ['FuriosaAI估值翻一番至29亿美元，追赶Nvidia','FuriosaAI估值翻四番至29亿美元，追赶Nvidia','FuriosaAI估值翻两番至290亿美元，追赶Nvidia','FuriosaAI估值升至29亿美元，追赶Nvidia','FuriosaAI估值增长四倍至29亿美元，追赶Nvidia'])
  assert.equal(sourceTitleFactsPreserved(source,target),false);
 assert.equal(sourceTitleFactsPreserved('Acme doubles valuation to $1 billion','Acme估值翻一番至10亿美元'),true);
 assert.equal(sourceTitleFactsPreserved('Acme triples valuation to $1 billion','Acme估值翻两番至10亿美元'),false);
});


test("money extraction does not turn digits inside business or model identifiers into funding", () => {
  const source = "Mondrio secures $3.75M to rethink B2B pricing with AI agents";
  const target = "Mondrio 获 375 万美元融资，用 AI 智能体重塑 B2B 定价";
  assert.equal(generatedTitleTranslationLooksUsable(source, target), true);
  assert.deepEqual(extractMoneyAmounts(target).map(({currency,value}) => ({currency,value})), [{currency:"USD",value:3750000}]);
  for (const identifier of ["B2B", "B2C", "B2G", "Llama70B", "model_8B"]) {
    assert.equal(extractMoneyAmounts(`${identifier} startup raises $3.75M`).length, 1, identifier);
    assert.equal(extractMoneyAmounts(`公司融资375万美元，开发 ${identifier}`).length, 1, identifier);
  }
  for (const wrong of [target.replace("375", "3750"), target.replace("美元", "欧元"), target.replace("375 万", "375 亿")]) {
    assert.equal(sourceTitleFactsPreserved(source, wrong), false, wrong);
  }
  assert.equal(sourceTitleFactsPreserved(source, target.replace("B2B", "B3B")), false);
  assert.equal(generatedTitleTranslationLooksUsable("Acme raises 3.75M for AI agents", "Acme为AI智能体融资375万美元"), true);
});


test("qualified funding-round ordinals retain amount, sequence and duration", () => {
  const source = "Isomorphic Labs raises $5 billion in its second mega-round within six months";
  const target = "Isomorphic Labs在六个月内完成第二轮大规模融资，募资50亿美元";
  assert.equal(generatedTitleTranslationLooksUsable(source, target), true);
  for (const wrong of [target.replace("第二轮", "第三轮"), target.replace("第二轮", ""), target.replace("六个月", "五个月"), target.replace("50亿美元", "5亿美元"), target.replace("美元", "欧元")]) {
    assert.equal(sourceTitleFactsPreserved(source, wrong), false, wrong);
  }
  assert.equal(sourceTitleFactsPreserved("Acme closes its first funding round", "Acme完成第一轮融资"), true);
  assert.equal(sourceTitleFactsPreserved("Acme closes its tenth financing round", "Acme完成第十轮融资"), true);
  assert.equal(sourceTitleFactsPreserved("First Round Capital backs Acme", "First Round Capital投资Acme"), true);
});

test("category title retries retain rejected model passes and remain bounded", async context => {
  const previousKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "test-key";
  context.after(() => { if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = previousKey; });
  const requests = [];
  let alwaysBad = false, timeoutOnRetry = false;
  context.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    if (timeoutOnRetry && requests.length === 2) throw new DOMException("request timed out", "TimeoutError");
    const content = alwaysBad || requests.length === 1 ? "AI 湖仓" : "面向 AI 的湖仓";
    return Response.json({choices:[{message:{content}}]});
  });
  const result = await generateSourceTitleTranslation("The Lakehouse for AI", {provider:"deepseek",requirePublicTitle:true});
  assert.equal(result.status, "translated");
  assert.equal(result.titleZh, "面向 AI 的湖仓");
  assert.equal(requests.length, 2);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].model_pass, 1);
  assert.equal(result.failures[0].translated_title, "AI 湖仓");
  assert.match(requests[0].messages[0].content, /lakehouse.*湖仓/iu);
  assert.match(requests[1].messages[1].content, /complete Simplified Chinese title/iu);
  alwaysBad = true; requests.length = 0;
  const blocked = await generateSourceTitleTranslation("The Lakehouse for AI", {provider:"deepseek",requirePublicTitle:true});
  assert.equal(blocked.status, "needs_ingestion_translation");
  assert.equal(blocked.titleZh, "");
  assert.equal(requests.length, 2);
  assert.equal(blocked.failures.length, 2);
  alwaysBad = false; timeoutOnRetry = true; requests.length = 0;
  const resumed = await generateSourceTitleTranslation("The Lakehouse for AI", {provider:"deepseek",requirePublicTitle:true, wait:async () => {}});
  assert.equal(resumed.status, "translated");
  assert.equal(requests.length, 3);
  assert.equal(resumed.failures[0].translated_title, "AI 湖仓");
  assert.ok(resumed.failures.some(failure => failure.reason === "TimeoutError"));
});


test("event-title upgrades replace a generic-only cache entry without changing Raw cache behavior", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const {upsertSourceTitleTranslations} = await import('../source-title-translation-generator.mjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wavesight-title-cache-'));
  try {
    const file=path.join(dir,'translations.json');
    const sourceTitle='The Lakehouse for AI';
    assert.equal(upsertSourceTitleTranslations(file,[{sourceTitle,zhTitle:'AI 湖仓',method:'deepseek_title_translation'}]),1);
    assert.equal(upsertSourceTitleTranslations(file,[{sourceTitle,zhTitle:'面向AI的湖仓',method:'deepseek_title_translation'}]),0);
    assert.equal(upsertSourceTitleTranslations(file,[{sourceTitle,zhTitle:'AI 湖仓',requirePublicTitle:true}]),0);
    assert.equal(upsertSourceTitleTranslations(file,[{sourceTitle,zhTitle:'面向AI的湖仓',method:'deepseek_title_translation',requirePublicTitle:true}]),1);
    assert.equal(JSON.parse(fs.readFileSync(file)).translations[0].zhTitle,'面向AI的湖仓');
    assert.equal(upsertSourceTitleTranslations(file,[{sourceTitle,zhTitle:'AI 数据湖仓',requirePublicTitle:true}]),0);
    assert.equal(upsertSourceTitleTranslations(file,[{sourceTitle:'News archive',zhTitle:'新闻存档',method:'deepseek_title_translation'}]),1);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});


test("Australian-dollar title spans preserve qualified currency and scale", () => {
  for (const amount of ["A$183m", "AU$183 million", "AUD 183 million", "183 million Australian dollars", "1.83亿澳元", "1.83亿澳大利亚元"]) {
    const text = `Re-Leased raises ${amount} to grow its AI offering`;
    const money = extractMoneyAmounts(text);
    assert.equal(money.length, 1, amount);
    assert.equal(money[0].currency, "AUD", amount);
    assert.equal(money[0].value, 183e6, amount);
    assert.equal(text.slice(money[0].start, money[0].end), money[0].raw);
  }
});

test("Re-Leased's accepted AUD title translation retains amount and currency", () => {
  const source = "Property software firm Re-Leased raises A$183m to grow its AI offering";
  const translated = "房地产软件公司Re-Leased融资1.83亿澳元，以扩展其AI产品";
  assert.equal(generatedTitleTranslationLooksUsable(source, translated, { requirePublicTitle: true }), true);
  for (const wrong of [translated.replace("澳元", "美元"), translated.replace("澳元", "人民币"), translated.replace("澳元", "欧元"), translated.replace("1.83", "18.3")]) {
    assert.equal(sourceTitleFactsPreserved(source, wrong), false, wrong);
  }
  assert.equal(sourceTitleFactsPreserved("Acme raises $183 million", "Acme融资1.83亿美元"), true);
  assert.equal(sourceTitleFactsPreserved("Acme raises $183 million", "Acme融资1.83亿澳元"), false);
});


test("Australian-dollar prefixes do not match inside another currency token", () => {
  for (const amount of ["CA$183m", "XAUD183m"]) {
    assert.ok(extractMoneyAmounts(`Acme raises ${amount}`).every(item => item.currency !== "AUD"), amount);
  }
});


test('qualified Canadian-dollar financing titles retain currency and reject USD substitutions', () => {
  for (const source of [
    'Acme raises C$8 million in Series A funding',
    'Acme raises CA$8 million in Series A funding',
    'Acme raises CAD 8 million in Series A funding',
    'Acme raises 8 million Canadian dollars in Series A funding',
    'Acme raises 8 million CAD in Series A funding',
  ]) {
    assert.equal(generatedTitleTranslationLooksUsable(source, 'Acme完成800万加元A轮融资', {requirePublicTitle:true}), true, source);
    assert.equal(generatedTitleTranslationLooksUsable(source, 'Acme完成800万美元A轮融资', {requirePublicTitle:true}), false, source);
  }
  assert.equal(generatedTitleTranslationLooksUsable('Acme raises US$8 million in Series A funding', 'Acme完成800万加元A轮融资', {requirePublicTitle:true}), false);
  assert.equal(generatedTitleTranslationLooksUsable('Acme raises A$8 million in Series A funding', 'Acme完成800万加元A轮融资', {requirePublicTitle:true}), false);
  assert.equal(generatedTitleTranslationLooksUsable('Acme raises $8 million in Series A funding', 'Acme完成800万加元A轮融资', {requirePublicTitle:true}), false);
});

test("a monthly rate must stay bound to the same price in a Chinese title", () => {
  const title = "An AI pendant now costs $999 a month, up from $249 once";
  const zh = "AI 吊坠现每月收费 999 美元，此前一次性收费 249 美元";
  assert.equal(sourceTitleFactsPreserved(title, zh), true);
  assert.equal(sourceTitleFactsPreserved(title, zh.replace("每月", "每年")), false);
  assert.equal(sourceTitleFactsPreserved(title, zh.replace("999", "998")), false);
  assert.equal(sourceTitleFactsPreserved(title, "AI 吊坠每月收费 249 美元，此前一次性收费 999 美元"), false);
  assert.equal(sourceTitleFactsPreserved(title, zh.replace("每月", "每两个月")), false);
  assert.equal(sourceTitleFactsPreserved("AI sales reached $999 in a month", "AI 销售额每月达到 999 美元"), false);
});
