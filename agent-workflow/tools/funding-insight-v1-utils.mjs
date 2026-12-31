import { fundingClaimQuoteUsable } from "./lib/funding-quote-quality.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hydrateRawDocument } from "./lib/private-evidence-store.mjs";
import { isWithdrawnFundingTitle, isPendingFundingTitle } from "./lib/funding-transaction-status.mjs";

export const FUNDING_INSIGHT_VERSION = "FUNDING-INSIGHT-V1.3";
export const FUNDING_INSIGHT_FRONTSTAGE_VERSION = "FUNDING-INSIGHT-FRONTSTAGE-V1.5";
export const FUNDING_INSIGHT_PROMPT_VERSION = "FUNDING-INSIGHT-DEEPSEEK-V1.8";
export const FUNDING_INSIGHT_GATE_VERSION = "FUNDING-INSIGHT-AUTO-PUBLISH-GATE-V1.1";
export const INVESTORS_MISSING_RISK = "本轮具体投资方未披露，投资人结构与背书强度无法核验。";
export const FUNDING_PRODUCT_FORM_IDS = new Set([
  "model",
  "model_api_service",
  "developer_tool",
  "end_user_application",
  "enterprise_software_platform",
  "ai_infrastructure_software",
  "security_software",
  "ai_device",
  "robotic_system",
  "chip_accelerator",
  "ai_compute_system",
  "compute_cloud_service",
]);
export const FUNDING_MARKET_CATEGORY_IDS = new Set([
  "infrastructure_compute",
  "enterprise_applications",
  "industry_applications",
  "physical_ai",
]);
export const FUNDING_MARKET_SUBCATEGORY_IDS = new Set([
  "", "data", "development_deployment", "hardware_computing", "observability_evaluation",
  "customer_support", "cyber_physical_security", "hr", "marketing", "productivity_enterprise_workflows",
  "sales", "software_development_coding", "financial_services", "healthcare_life_sciences",
  "industrials", "legal", "consumer_retail", "education",
]);
export const FUNDING_MARKET_APPLICATION_IDS = new Set([
  "", "synthetic_data", "data_preparation_curation", "vector_databases", "models",
  "ai_development_orchestration", "model_deployment", "monetization", "chips", "servers",
  "computing_infrastructure", "ai_observability_governance", "model_agent_security", "fine_tuning",
  "llm_benchmarking_routing",
]);
export const FUNDING_USE_CASE_IDS = new Set([
  "software_development", "customer_support", "sales", "marketing", "content_creation",
  "knowledge_search", "data_analysis", "research_discovery", "education_learning", "security_operations",
  "productivity_enterprise_workflows", "physical_automation", "hr_workforce", "finance_accounting",
  "legal_compliance", "procurement_supply_chain", "design_engineering",
]);
export const FUNDING_INDUSTRY_IDS = new Set([
  "financial_services", "healthcare_life_sciences", "retail_ecommerce", "manufacturing",
  "media_entertainment", "education", "government_public_sector", "energy_utilities",
  "telecommunications", "automotive_transportation", "professional_services",
  "construction_real_estate", "food_hospitality", "aerospace_defense", "agriculture",
  "logistics_supply_chain", "legal_services",
]);
export const FUNDING_TARGET_USER_IDS = new Set([
  "developer", "business_user", "consumer", "public_sector_user", "researcher", "educator", "student",
]);
export const FUNDING_MARKET_SUBCATEGORY_PARENTS = new Map([
  ...["data", "development_deployment", "hardware_computing", "observability_evaluation"].map((id) => [id, "infrastructure_compute"]),
  ...["customer_support", "cyber_physical_security", "hr", "marketing", "productivity_enterprise_workflows", "sales", "software_development_coding"].map((id) => [id, "enterprise_applications"]),
  ...["financial_services", "healthcare_life_sciences", "industrials", "legal", "consumer_retail", "education"].map((id) => [id, "industry_applications"]),
]);
export const FUNDING_MARKET_APPLICATION_PARENTS = new Map([
  ...["synthetic_data", "data_preparation_curation", "vector_databases"].map((id) => [id, "data"]),
  ...["models", "ai_development_orchestration", "model_deployment", "monetization"].map((id) => [id, "development_deployment"]),
  ...["chips", "servers", "computing_infrastructure"].map((id) => [id, "hardware_computing"]),
  ...["ai_observability_governance", "model_agent_security", "fine_tuning", "llm_benchmarking_routing"].map((id) => [id, "observability_evaluation"]),
]);

function unknownListValues(value, allowed) {
  if (!Array.isArray(value)) return ["not_array"];
  return [...new Set(value.filter((item) => !allowed.has(clean(item))))];
}

function marketHierarchyProblems(analysis = {}) {
  const category = clean(analysis.market_category_id);
  const subcategory = clean(analysis.market_subcategory_id);
  const application = clean(analysis.market_application_id);
  const problems = [];
  if (category === "physical_ai") {
    if (subcategory || application) problems.push("physical_ai_hierarchy_not_empty");
    if (clean(analysis.product_form_id) !== "robotic_system") problems.push("physical_ai_product_form_mismatch");
    return problems;
  }
  if (clean(analysis.product_form_id) === "robotic_system") problems.push("robotic_system_market_category_mismatch");
  if (FUNDING_MARKET_SUBCATEGORY_PARENTS.get(subcategory) !== category) problems.push("market_subcategory_parent_mismatch");
  if (category === "infrastructure_compute") {
    if (FUNDING_MARKET_APPLICATION_PARENTS.get(application) !== subcategory) problems.push("market_application_parent_mismatch");
  } else if (application) problems.push("market_application_not_infrastructure");
  return problems;
}

export function clean(value = "") {
  return String(value || "").replace(/\s+/gu, " ").trim();
}

function hasAttributedInvestorQuote(item, sourceById) {
  const speaker = clean(item?.speaker).toLocaleLowerCase();
  const quote = clean(item?.quote).toLocaleLowerCase();
  if (!speaker || !quote) return false;
  return (item?.evidence_refs || []).some((evidence) => {
    const body = clean(sourceById.get(evidence?.source_id)?.body_clean).toLocaleLowerCase();
    return body.includes(speaker) && body.includes(quote);
  });
}

function isPersonFounder(item) {
  const name = clean(item.name).normalize("NFKC");
  const role = clean(item.role);
  return Boolean(name)
    && !/(?:有限公司|股份公司|集团公司|合伙企业|研究院|实验室|大学|团队|\b(?:Inc\.?|Ltd\.?|LLC|Corp\.?))$/iu.test(name)
    && !/组建方|发起机构|创办机构|创立机构/u.test(role);
}

export function normalizeFounderRole(value = "") {
  const role = clean(value);
  const translations = new Map([
    ["Founder", "创始人"],
    ["Co-Founder", "联合创始人"],
    ["Co-founder", "联合创始人"],
    ["Founder & CEO", "创始人兼 CEO"],
    ["Founder and CEO", "创始人兼 CEO"],
    ["Co-Founder & CEO", "联合创始人兼 CEO"],
    ["Co-founder & CEO", "联合创始人兼 CEO"],
    ["Co-Founder and CEO", "联合创始人兼 CEO"],
    ["Co-founder and CEO", "联合创始人兼 CEO"],
  ]);
  return translations.get(role) || role;
}

const FUNDING_CURRENCY_LABELS = {
  USD: "美元",
  CNY: "元",
  EUR: "欧元",
  GBP: "英镑",
  JPY: "日元",
  AUD: "澳元",
  INR: "印度卢比",
  CAD: "加元",
};

function amountMultiplier(unit = "") {
  const value = clean(unit).toLowerCase();
  if (/万亿|trillion|\bT\b/iu.test(value)) return 1e12;
  if (/billion|\bB\b/iu.test(value)) return 1e9;
  if (/千万/iu.test(value)) return 1e7;
  if (/亿/iu.test(value)) return 1e8;
  if (/million|百万|\bM\b/iu.test(value)) return 1e6;
  if (/thousand|\bK\b/iu.test(value)) return 1e3;
  if (/万/iu.test(value)) return 1e4;
  return 1;
}

function currencyFrom(symbol = "", suffix = "") {
  if (/^(?:C|CA)\$$/iu.test(symbol) || /\bCAD\b|Canadian\s+dollars?|加拿大元|加元/iu.test(suffix)) return "CAD";
  if (/^(?:A|AU)\$$/iu.test(symbol) || /\bAUD\b|Australian\s+dollars?|澳(?:大利亚)?元/iu.test(suffix)) return "AUD";
  if (symbol === "$" || /美元|美金|usd/iu.test(suffix)) return "USD";
  if (symbol === "€" || /欧元|eur/iu.test(suffix)) return "EUR";
  if (symbol === "£" || /英镑|gbp/iu.test(suffix)) return "GBP";
  if (/日元|jpy/iu.test(suffix)) return "JPY";
  if (["¥", "￥"].includes(symbol) || /人民币|元人民币|^元$|cny|rmb/iu.test(suffix)) return "CNY";
  return "";
}

function roundAmountNumber(value) {
  if (!Number.isFinite(value)) return null;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function fundingAmountDisplay(currency, value, status) {
  if (!currency || !Number.isFinite(value)) return "";
  const label = FUNDING_CURRENCY_LABELS[currency] || currency;
  const scaled = value >= 1e8
    ? `${Number((value / 1e8).toFixed(4))} 亿${label}`
    : value >= 1e4
      ? `${Number((value / 1e4).toFixed(4))} 万${label}`
      : `${new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(value)} ${label}`;
  if (status === "approximate") return `约 ${scaled}`;
  if (status === "lower_bound") return `超过 ${scaled}`;
  return scaled;
}

export function normalizeFundingAmount(value = "") {
  const original = clean(value).normalize("NFKC");
  const empty = {
    currency: "",
    value: null,
    min_value: null,
    max_value: null,
    unit: "base",
    status: original ? "unparsed" : "undisclosed",
    display_zh: original,
  };
  if (!original || /未披露|未公布|undisclosed|not disclosed/iu.test(original)) return empty;

  const compact = original.replace(/,/gu, "").replace(/级别/gu, "级");
  const numericCnyRange = compact.match(/^(?:人民币\s*)?(\d+(?:\.\d+)?)\s*(万亿|千万|亿|万)?\s*元?\s*(?:至|到|[-–—~～])\s*(\d+(?:\.\d+)?)\s*(万亿|千万|亿|万)\s*元(?:人民币)?$/u);
  if (numericCnyRange) {
    const minValue = roundAmountNumber(Number(numericCnyRange[1]) * amountMultiplier(numericCnyRange[2] || numericCnyRange[4]));
    const maxValue = roundAmountNumber(Number(numericCnyRange[3]) * amountMultiplier(numericCnyRange[4]));
    if (minValue > maxValue) return empty;
    return {currency:'CNY',value:null,min_value:minValue,max_value:maxValue,unit:'base',status:'range',display_zh:`${fundingAmountDisplay('CNY',minValue,'exact')}–${fundingAmountDisplay('CNY',maxValue,'exact')}`};
  }
  const rupees = compact.match(/(?:₹|\bINR\s*|\bRs\.?\s+)(\d+(?:\.\d+)?)\s*(crores?|cr\b|lakhs?|lacs?|million|billion|thousand|[MBK]\b)?/iu);
  if (rupees) {
    const unit = (rupees[2] || '').toLowerCase();
    const multiplier = /^(?:crore|cr)/u.test(unit) ? 1e7 : /^(?:lakh|lac)/u.test(unit) ? 1e5 : amountMultiplier(unit);
    const value = roundAmountNumber(Number(rupees[1]) * multiplier);
    const status = /(?:about|approximately|nearly)|约|近/iu.test(compact) ? 'approximate' : /(?:over|more than|at least)|超过|至少|\+/iu.test(compact) ? 'lower_bound' : 'exact';
    return {currency:'INR',value,min_value:status==='lower_bound'?value:null,max_value:null,unit:'base',status,display_zh:fundingAmountDisplay('INR',value,status)};
  }
  const qualifiedForeign = compact.match(/^(超过|超|逾|至少|接近|将近|近|约)(千万|亿)(美元|美金|欧元|英镑|日元)$/u);
  if (qualifiedForeign) {
    const currency = { 美元: "USD", 美金: "USD", 欧元: "EUR", 英镑: "GBP", 日元: "JPY" }[qualifiedForeign[3]];
    const value = amountMultiplier(qualifiedForeign[2]);
    const status = /^(超过|超|逾|至少)$/u.test(qualifiedForeign[1]) ? "lower_bound" : "approximate";
    return { currency, value, min_value: status === "lower_bound" ? value : null, max_value: null, unit: "base", status, display_zh: fundingAmountDisplay(currency, value, status) };
  }
  const implicitCnyApproximate = compact.match(/^(?:接近|将近|近|约)(千万元|亿元|千万|亿)(?:人民币)?$/u);
  if (implicitCnyApproximate) {
    const value = amountMultiplier(implicitCnyApproximate[1]);
    return { currency: "CNY", value, min_value: null, max_value: null, unit: "base", status: "approximate", display_zh: fundingAmountDisplay("CNY", value, "approximate") };
  }
  const implicitCnyBound = compact.match(/^(?:超过|超|逾|至少)(千万元|亿元|千万|亿)(?:级)?(?:人民币)?$/u);
  if (implicitCnyBound) {
    const minValue = amountMultiplier(implicitCnyBound[1]);
    return {
      currency: "CNY",
      value: minValue,
      min_value: minValue,
      max_value: null,
      unit: "base",
      status: "lower_bound",
      display_zh: fundingAmountDisplay("CNY", minValue, "lower_bound"),
    };
  }
  const fuzzyCny = compact.match(/^(数)?(千万元|亿元|千万|亿)(?:级)?(?:人民币)?$/u);
  if (fuzzyCny) {
    const several = Boolean(fuzzyCny[1]);
    const scale = /亿/u.test(fuzzyCny[2]) ? 1e8 : 1e7;
    const minValue = several ? 2 * scale : scale;
    const maxValue = several ? 9 * scale : 10 * scale;
    return {
      currency: "CNY",
      value: null,
      min_value: minValue,
      max_value: maxValue,
      unit: "base",
      status: "range",
      display_zh: `${fundingAmountDisplay("CNY", minValue, "exact")}–${fundingAmountDisplay("CNY", maxValue, "exact")}`,
    };
  }
  // “千万美元级” gives the scale, without exact proceeds or explicit bounds.
  const usdScale = compact.match(/^(百万|千万|亿)美元级$/u);
  if (usdScale) {
    const value = usdScale[1] === "亿" ? 1e8 : usdScale[1] === "千万" ? 1e7 : 1e6;
    return { currency: "USD", value, min_value: null, max_value: null, unit: "base", status: "approximate", display_zh: original };
  }
  const fuzzyUsd = compact.match(/^(数)?(百万|千万|亿)美元(?:级)?$/u);
  if (fuzzyUsd) {
    const scale = fuzzyUsd[2] === "亿" ? 1e8 : fuzzyUsd[2] === "百万" ? 1e6 : 1e7;
    return { currency: "USD", value: fuzzyUsd[1] ? null : scale, min_value: fuzzyUsd[1] ? 2 * scale : scale,
      max_value: fuzzyUsd[1] ? 9 * scale : scale, unit: "base", status: fuzzyUsd[1] ? "range" : "exact", display_zh: original };
  }
  const symbolMatch = compact.match(/((?<![A-Za-z])(?:AU\$|A\$|CA\$|C\$)|[$€£¥￥])\s*(\d+(?:\.\d+)?)\s*(万亿|千万|亿|万|trillion|billion|million|thousand|[TBMK])?(?:\s*\((CAD)\))?/iu);
  const prefixMatch = compact.match(/\b(AUD|CAD|USD|CNY|RMB|EUR|GBP|JPY)\s*(\d+(?:\.\d+)?)\s*(万亿|千万|亿|万|trillion|billion|million|thousand|[TBMK])?/iu);
  const suffixMatch = compact.match(/(\d+(?:\.\d+)?)\s*(万亿|千万|亿|万|trillion|billion|million|thousand|[TBMK])?\s*(Australian\s+dollars?|Canadian\s+dollars?|加拿大元|加元|澳(?:大利亚)?元|美元|美金|人民币|元人民币|欧元|英镑|日元|元|AUD|CAD|USD|CNY|RMB|EUR|GBP|JPY)/iu);
  const match = symbolMatch || suffixMatch || prefixMatch;
  if (!match) return empty;

  const symbol = symbolMatch?.[1] || "";
  const numberText = symbolMatch?.[2] || suffixMatch?.[1] || prefixMatch?.[2] || "";
  const unitText = symbolMatch?.[3] || suffixMatch?.[2] || prefixMatch?.[3] || "";
  const suffix = symbolMatch?.[4] || suffixMatch?.[3] || prefixMatch?.[1] || "";
  const currency = currencyFrom(symbol, suffix);
  const numeric = Number(numberText) * amountMultiplier(unitText);
  if (!currency || !Number.isFinite(numeric)) return empty;

  const approximate = /^[~≈]\s*|(?:^|\s)(?:about|approximately|approx\.?|nearly)|约|近|级|数(?:十|百|千|万|亿)/iu.test(compact);
  const lowerBound = /(?:^|\s)(?:over|more than|at least|just over)|超过|超|以上|至少|\+/iu.test(compact);
  const status = lowerBound ? "lower_bound" : approximate ? "approximate" : "exact";
  const normalizedValue = roundAmountNumber(numeric);
  return {
    currency,
    value: normalizedValue,
    min_value: status === "lower_bound" ? normalizedValue : null,
    max_value: null,
    unit: "base",
    status,
    display_zh: fundingAmountDisplay(currency, normalizedValue, status),
  };
}

function fundingAmountMentions(value = "") {
  const text = clean(value).normalize("NFKC");
  const pattern = /(?:(?<![\d.一二三四五六七八九十百千万数])(?:数)?(?:千万|亿)美元(?:级别|级)?|(?<![\d.一二三四五六七八九十百千万数])(?:数)?(?:千万元|亿元|千万|亿)(?:级别|级)?(?:人民币)?|(?:超过|超|逾|至少|接近|将近|近|约)(?:千万元|亿元|千万|亿)(?:美元|美金|欧元|英镑|日元|人民币|元)?|(?:(?<![A-Za-z])(?:AU\$|A\$|CA\$|C\$)|[$€£¥￥])\s*\d[\d,]*(?:\.\d+)?\s*(?:万亿|千万|亿|万|trillion|billion|million|thousand|[TBMK])?(?:\s*\(CAD\))?|\d[\d,]*(?:\.\d+)?\s*(?:万亿|千万|亿|万|trillion|billion|million|thousand|[TBMK])?\s*(?:Australian\s+dollars?|Canadian\s+dollars?|加拿大元|加元|澳(?:大利亚)?元|美元|美金|人民币|元人民币|欧元|英镑|日元|元|AUD|CAD|USD|CNY|RMB|EUR|GBP|JPY))/giu;
  const rupees = /(?:₹|\bINR\s*|\bRs\.?\s+)\d[\d,]*(?:\.\d+)?\s*(?:crores?|cr\b|lakhs?|lacs?|million|billion|thousand|[MBK]\b)?/giu;
  const explicitCurrency = /\b(?:AUD|CAD|USD|EUR|GBP|CNY|RMB|JPY)\s*\d[\d,]*(?:\.\d+)?\s*(?:billion|million|thousand|[BMK])?|数(?:十|百)万(?:美元|美金)/giu;
  const ranges = [...text.matchAll(/(?<![\d.])\d[\d,]*(?:\.\d+)?\s*(?:万亿|千万|亿|万)?\s*元?\s*(?:至|到|[-–—~～])\s*\d[\d,]*(?:\.\d+)?\s*(?:万亿|千万|亿|万)\s*元(?:人民币)?/gu)];
  const singles = [...text.matchAll(pattern), ...text.matchAll(rupees), ...text.matchAll(explicitCurrency)].filter(match=>!ranges.some(range=>match.index>=range.index && match.index<range.index+range[0].length));
  return [...ranges, ...singles].sort((a,b)=>a.index-b.index).map((match) => {
    const before = text.slice(Math.max(0, match.index - 56), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 56);
    const valuation = /(?:pre[-\s]?money|post[-\s]?money|valuation(?:\s+(?:of|at))?(?:\s+(?:above|over|more\s+than|at\s+least|approximately|about))?|valu(?:ed|ing)\s+(?:(?:it|the\s+company|the\s+startup)\s+)?at|market[\s-]+(?:cap|capitali[sz]ation)(?:\s+(?:of|at|is))?(?:\s+(?:above|over|approximately|about))?|市值(?:达到|达|约为|为|约|超过|高达|逾|超|升至|增至)?|估值(?:达到|达|为|约|超过|高达|逾|超|推高至|提升至|升至|增至)?)\s*$/iu.test(before)
      || /^\s*(?:pre[-\s]?money|post[-\s]?money)?\s*valuation\b/iu.test(after)
      || /^\s*(?:估值|市值)/iu.test(after);
    const cumulative = /(?:累计|总计|合计)[^，,；;。！？]{0,24}$/u.test(before)
      || /(?:[A-Z](?:\+|\d+)?|天使|种子)轮系列融资[^，,；;。！？]{0,12}$/iu.test(before)
      || /^\s*(?:[A-Z](?:\+|\d+)?|天使|种子)轮系列融资/iu.test(after)
      || /(?:total (?:funding|raised)|funding total)\s*(?:to|of|at)?\s*$/iu.test(before)
      || /\btotal\s+(?:amount\s+)?raised\b[^.!?;:]{0,64}\bto\s*$/iu.test(before)
      || /^\s+(?:in\s+)?(?:total|cumulative)\s+(?:funding|financing|capital|raised)\b/iu.test(after);
    const historical = /\bpreviously\s+(?:closed|raised|secured)\b[^.!?;]{0,40}$/iu.test(before);
    const round = !valuation && !cumulative && !historical && (
      // A financing verb in an earlier clause must not own a later valuation.
      /(?:完成|获得|获)[^，,：:；;。！？.!?]{0,32}$/u.test(before) && /^[^，,：:；;。！？.!?]{0,24}融资/u.test(after)
      ||
      /^\s+in\s+(?:new\s+)?(?:funding|financing)\b/iu.test(after)
      ||
      /^\s+in\s+(?:(?:pre[-\s]?)?series\s+[a-z](?![a-z])(?:\+|\d)?|(?:pre[-\s]?)?seed)\s+(?:round|funding|financing)\b/iu.test(after)
      ||
      /^\s*(?:pre[-\s]?)?series\s+[a-z](?![a-z])(?:\+|\d)?\b/iu.test(after)
      || (!/previously\s+(?:undisclosed|announced|raised)/iu.test(text)
        && /^\s*(?:(?:pre[-\s]?|late[-\s]?)?seed\s+(?:round|funding)|strategic\s+investment)/iu.test(after))
      ||
      /(?:融资|筹集|募资|raises?|raised|raising|secured|expanded\s+its\s+(?:seed\s+)?funding\s+by|funding\s+round|round\s+of)[^，,：:；;。！？.!?]{0,48}$/iu.test(before)
      || (!/previously\s+(?:undisclosed|announced|raised)/iu.test(text) && /(?:closes?|closed)[^，,：:；;。！？.!?]{0,48}$/iu.test(before))
      || /^\s*(?:(?:的\s*)?(?:(?:(?:Pre[-\s]?)?[A-Z](?:\d+|\+)?|天使|种子|战略)\s*轮\s*)?融资|(?:funding\s+round|round)\b)/iu.test(after)
    );
    const qualifier = before.match(/(?:[~≈]|超过|超|逾|至少|接近|将近|近|约|\b(?:just over|over|more than|at least|about|approximately|nearly))\s*$/iu)?.[0] || "";
    return { raw: clean(`${qualifier}${match[0]}`), valuation, cumulative, round };
  });
}

function fundingAmountUsesValuation(amount, texts = []) {
  const mentions = texts.flatMap(fundingAmountMentions);
  return mentions.some((mention) => mention.valuation && fundingAmountsEquivalent(amount, mention.raw))
    && !mentions.some((mention) => mention.round && fundingAmountsEquivalent(amount, mention.raw));
}

function currentRoundBesideHistoricalDisclosure(event = {}, claims = []) {
  const claimIds = new Set(event.claim_refs || []);
  const rounds = new Map();
  const accepted = claims.filter(claim => claimIds.has(claim.claim_id)
    && claim.claim_type === "funding" && claim.verification_status === "accepted");
  const historicalSummary = accepted.some(claim => /funding spans an?\s+[$€£]\s*\d[\d,.]*\s*(?:million|billion|[MB])?\s+seed round/iu.test(clean(claim.source_quote)));
  for (const claim of claims) {
    if (!claimIds.has(claim.claim_id) || claim.claim_type !== "funding" || claim.verification_status !== "accepted") continue;
    const quote = clean(claim.source_quote);
    // A disclosure can summarize a seed round before stating a newly closed
    // Series A. Bind current proceeds to the explicit recent-round sentence,
    // rather than taking the first amount mentioned in the summary.
    const recent = historicalSummary && quote.match(/^The company recently (?:raised|closed|secured) a ((?:pre[-\s]?)?Series\s+[A-Z](?![A-Za-z])) of ([$€£]\s*\d[\d,]*(?:\.\d+)?\s*(?:billion|million|thousand|[BMK])?)\b/iu);
    if (recent) {
      const amount = clean(recent[2]), round = normalizeFundingRound(recent[1]);
      const normalized = normalizeFundingAmount(amount);
      rounds.set(`${normalized.currency}|${normalized.value}|${round.code}`, {amount, round});
    }
    const historical = quote.search(/\b(?:along with|in addition to|plus)\s+(?:a\s+)?previously\s+(?:undisclosed|announced|raised)\b/iu);
    if (historical < 0) continue;
    // The headline can aggregate both rounds. Only a completed, explicitly
    // amount-bound round before the historical clause owns current proceeds.
    const match = quote.slice(0, historical).match(/^The company\s+(?:said it\s+)?(?:has\s+)?(?:closed|raised|secured)\s+(?:a\s+)?([$€£]\s*\d[\d,]*(?:\.\d+)?\s*(?:billion|million|thousand|[BMK])?)\s+(?:in\s+(?:a\s+)?)?((?:pre[-\s]?)?seed|(?:pre[-\s]?)?series\s+[a-z](?![a-z]))\s+(?:round|funding)\b/iu);
    if (!match) continue;
    const round = normalizeFundingRound(match[2]);
    const amount = clean(match[1]);
    const normalized = normalizeFundingAmount(amount);
    rounds.set(`${normalized.currency}|${normalized.value}|${round.code}`, { amount, round });
  }
  return rounds.size === 1 ? [...rounds.values()][0] : null;
}

// A source may disclose decimal proceeds while its headline rounds to a whole
// unit. Refine only an accepted current-round quote that rounds to that headline;
// unrelated, past, cumulative and valuation amounts never qualify.
function originalRoundPrecision(headline, acceptedClaims) {
  const coarse = normalizeFundingAmount(headline?.raw || "");
  const match = String(headline?.raw || "").match(/(?<![\d.])(\d+)\s*(万亿|千万|亿|万|trillion|billion|million|thousand|[TBMK])\s*$/iu);
  if (!match || !coarse.currency || coarse.status !== "exact") return null;
  const step = amountMultiplier(match[2]);
  return acceptedClaims.flatMap(claim => {
    const quote = clean(claim.source_quote);
    if (/\b(?:previously|prior|last year|historically)\b|此前|去年|上轮|历史融资/iu.test(quote)) return [];
    return fundingAmountMentions(quote);
  }).find(mention => {
    const precise = normalizeFundingAmount(mention.raw);
    return mention.round && !mention.cumulative && !mention.valuation
      && /\d\.\d/u.test(mention.raw) && precise.status === "exact"
      && precise.currency === coarse.currency && precise.value !== coarse.value
      && Math.round(precise.value / step) === coarse.value / step;
  }) || null;
}

function fundingEventAmountSemantics(event = {}, claims = []) {
  const claimIds = new Set(event.claim_refs || []);
  const claimTexts = claims
    .filter((claim) => claimIds.has(claim.claim_id))
    .filter((claim) => claim.claim_type === "funding" && claim.verification_status === "accepted")
    .flatMap((claim) => [claim.object, claim.source_quote])
    .map(clean)
    .filter(Boolean);
  // Accepted original claims take precedence over compressed headlines, which
  // can present cumulative proceeds as though they belong to this round.
  const currentDisclosure = [event.action, event.object].map(clean).filter(Boolean).join(" ");
  const texts = [currentDisclosure, ...claimTexts, ...(!claimTexts.length ? [event.display_title_zh] : [])].map(clean).filter(Boolean);
  const preliminary = texts.some((text) => (
    /\bin talks\b|\bseeks?\s+(?:(?:to\s+)?(?:raise|secure)\s+)?[$€£¥￥]\s*\d|\bseeks?\s+(?:(?:new|additional)\s+)?(?:funding|financing|capital|investment)\b|拟筹集|计划筹集|拟筹资|计划筹资|拟募资|计划募资|\btalking to\b|\b(?:seeking to|plans? to|aims? to|looking to|would)\s+(?:raise|secure)\b|\b(?:close to|nearing|on the verge of)\s+(?:raising|securing|closing)\b|拟融资|计划融资|寻求融资|融资洽谈|正在洽谈|正在谈判|即将融资|接近完成融资/iu.test(text)
  ));
  const mentions = texts.flatMap(fundingAmountMentions);
  const acceptedFundingClaims = claims.filter(claim => claimIds.has(claim.claim_id)
    && claim.claim_type === "funding" && claim.verification_status === "accepted");
  const headlineRound = fundingAmountMentions(currentDisclosure).find(mention => mention.round);
  const sourceRange = acceptedFundingClaims.flatMap(claim=>fundingAmountMentions(claim.source_quote)).find(mention=>{
    const range=normalizeFundingAmount(mention.raw),coarse=normalizeFundingAmount(headlineRound?.raw || '');
    return mention.round && range.status==='range' && /\d.*(?:至|到|[-–—~～]).*\d/u.test(mention.raw)
      && (!headlineRound || coarse.currency===range.currency && [range.min_value,range.max_value].includes(coarse.value));
  });
  const roundMention = sourceRange || originalRoundPrecision(headlineRound, acceptedFundingClaims)
    || mentions.find((mention) => mention.round);
  const metrics = (event.metrics || []).map(clean).filter(Boolean);
  const roundAmount = roundMention
    ? metrics.find((metric) => fundingAmountsEquivalent(metric, roundMention.raw)
      && normalizeFundingAmount(metric).currency
      && normalizeFundingAmount(metric).status === normalizeFundingAmount(roundMention.raw).status) || roundMention.raw
    : "";
  return {
    excluded: preliminary || (!roundAmount && mentions.some((mention) => mention.valuation || mention.cumulative)),
    roundAmount,
    preliminary,
  };
}

export function canonicalFundingEventAmount(event = {}, claims = []) {
  const metrics = (event.metrics || []).map(clean).filter(Boolean);
  if (claims.some((claim) => (event.claim_refs || []).includes(claim.claim_id)
      && claim.verification_status === "accepted" && claim.qualifiers?.funding_amount_status === "not_disclosed")) return "";
  const semantics = fundingEventAmountSemantics(event, claims);
  // A valuation is not round proceeds. Canonical feeds can put a valuation in
  // metrics[0] or reverse the order of round amount and valuation. Select the
  // amount whose own local context describes proceeds; preliminary disclosures
  // and valuation-only disclosures never manufacture a round amount.
  if (semantics.excluded) return "";
  const currentRound = currentRoundBesideHistoricalDisclosure(event, claims);
  if (currentRound) return currentRound.amount;
  if (semantics.roundAmount) return semantics.roundAmount;
  if (!metrics.length) return "";
  const primary = metrics[0];
  const truncated = primary.normalize("NFKC").match(/^((?<![A-Za-z])(?:AU\$|A\$|CA\$|C\$)|[$€£¥￥])\s*(\d{1,3})$/u);
  if (!truncated) return primary;
  const expanded = metrics.slice(1).find((candidate) => {
    const normalized = candidate.normalize("NFKC");
    const match = normalized.match(/^((?<![A-Za-z])(?:AU\$|A\$|CA\$|C\$)|[$€£¥￥])\s*(\d{1,3})(?:,\d{3})+\s*$/u);
    return match && match[1] === truncated[1] && match[2] === truncated[2];
  });
  return expanded || primary;
}

export function fundingDisclosureStatus(financing = {}) {
  const amount = financing.amount_normalized || normalizeFundingAmount(financing.amount_original || financing.amount);
  const roundCode = clean(financing.round_code || normalizeFundingRound(financing.round_original || financing.round).code);
  const investorStatus = clean(financing.investor_disclosure_status);
  const hasDate = /^\d{4}-\d{2}-\d{2}$/u.test(clean(financing.announced_at));
  if (amount.status === "undisclosed" && roundCode === "undisclosed" && investorStatus === "not_disclosed") {
    return "not_disclosed";
  }
  if (
    ["undisclosed", "unparsed"].includes(amount.status)
    || roundCode === "undisclosed"
    || investorStatus !== "disclosed"
    || !hasDate
  ) return "partially_disclosed";
  return "disclosed";
}

const FUNDING_ROUND_LABELS = {
  pre_seed: "预种子轮",
  seed: "种子轮",
  angel: "天使轮",
  early_stage: "早期融资",
  first_external: "首次外部融资",
  growth: "成长轮",
  pre_ipo: "Pre-IPO",
  ipo: "IPO",
  follow_on: "后续发行",
  strategic: "战略融资",
  debt: "债务融资",
  infrastructure: "基础设施融资",
  government: "政府及产业融资",
  undisclosed: "轮次未披露",
  multi_round: "多轮融资",
  other: "其他融资",
};

function roundSeriesToken(value = "") {
  const text = clean(value).normalize("NFKC").toLowerCase();
  const plus = text.match(/((?:pre[-\s]*)?)(?:series\s*)?([a-z](?![a-z]))\s*(\+{1,3})\s*(?:轮|round|$)/iu);
  if (plus) return { code: `${plus[1] ? "pre_" : ""}series_${plus[2]}${"_plus".repeat(plus[3].length)}`, label: `${plus[1] ? "Pre-" : ""}${plus[2].toUpperCase()}${plus[3]}轮` };
  const match = text.match(
    /(?:(?:pre[-\s]*)?series\s*([a-z](?![a-z]))(?:[-\s]?(\d+))?|(?:pre[-\s]*)?([a-z](?![a-z]))(?:[-\s]?(\d+))?\s*轮)/iu,
  );
  if (!match) return null;
  const letter = (match[1] || match[3]).toLowerCase();
  const suffix = match[2] || match[4] || "";
  const isPre = /\bpre[-\s]*(?:series\s*)?[a-z](?![a-z])\b|pre[-\s]*[a-z](?![a-z])轮/iu.test(text);
  const isExtension = /extension|extend|扩展|延伸|追加|加注/iu.test(text);
  return {
    code: `${isPre ? "pre_" : ""}series_${letter}${suffix}${isExtension ? "_extension" : ""}`,
    label: `${isPre ? "Pre-" : ""}${letter.toUpperCase()}${suffix}轮${isExtension ? "扩展" : ""}`,
  };
}

export function normalizeFundingRound(value = "") {
  const original = clean(value);
  // A currency amount followed by 轮 is a malformed amount label, not a
  // lettered financing round (e.g. £1M轮 must never become Series M).
  if (/^[$€£¥￥]\s*\d[\d,.]*\s*[BMK]\s*轮$/iu.test(original)) {
    return { code: "undisclosed", label: FUNDING_ROUND_LABELS.undisclosed, original };
  }
  // A duration after the series letter is prose, not a numbered sub-round.
  const text = original.normalize("NFKC").replace(/天使\s*加(?=\s*(?:轮|融资))/gu, "天使+").toLowerCase().replace(
    /(\b(?:pre[-\s]*)?series\s*[a-z](?![a-z]))\s+(?=\d+(?:\.\d+)?\s*(?:hours?|days?|weeks?|months?|years?)\b)/giu,
    "$1, ",
  );
  const compact = text.replace(/[\s_]+/gu, "").replace(/[－—–]/gu, "-");
  const signals = new Set();
  if (/pre[-\s]?seed|种子轮前|预种子/iu.test(text)) signals.add("pre_seed");
  const withoutPreSeed = text.replace(/pre[-\s]?seed|种子轮前|预种子(?:轮)?/giu, "");
  if (/(?:^|[^a-z])seed(?:[^a-z]|$)|种子(?:\+{1,3})?轮|种子扩展/iu.test(withoutPreSeed)) {
    for (const match of withoutPreSeed.matchAll(/(?:\bseed\b|种子)\s*(\+{1,3})?/giu)) {
      signals.add(`seed${"_plus".repeat((match[1] || "").length)}`);
    }
  }
  if (/^天使(?:\s*\+{1,3})?$|天使\s*(?:\+{1,3})?\s*(?:轮|融资)/iu.test(text)) {
    for (const match of text.matchAll(/天使\s*(\+{1,3})?\s*(?:轮|融资|$)/gu)) {
      signals.add(`angel${"_plus".repeat((match[1] || "").length)}`);
    }
  }
  const seriesMatches = [...text.matchAll(
    /(?:(?:pre[-\s]*)?series\s*[a-z](?![a-z])(?:[-\s]?\d+)?(?:\+{1,3})?|(?:pre[-\s]*)?[a-z](?![a-z])(?:[-\s]?\d+)?\s*(?:\+{1,3})?\s*轮)/giu,
  )];
  for (const match of seriesMatches) {
    const token = roundSeriesToken(match[0]);
    if (token) {
      const code = seriesMatches.length === 1 && /extension|extend|扩展|延伸|追加|加注/iu.test(text)
        ? `${token.code}_extension`
        : token.code;
      signals.add(code);
    }
  }
  const materialRounds = [...signals].filter((code) => code !== "early_stage");
  if (
    materialRounds.length > 1
    // A shared Series prefix still denotes distinct rounds, not just the first.
    || /\bseries\s+[a-z](?:\d+)?(?:\+{1,3})?\s*(?:and|&|\/)\s*(?:series\s+)?[a-z](?![a-z])(?:\d+)?(?:\+{1,3})?\b/iu.test(text)
    || /多轮|(?:seed|种子).{0,12}(?:and|\+|、|和|及).{0,12}(?:series|[a-z](?![a-z])\s*轮)/iu.test(text)
  ) {
    return { code: "multi_round", label: FUNDING_ROUND_LABELS.multi_round, original };
  }
  if (materialRounds.length === 1) {
    const code = materialRounds[0];
    const series = code.match(/^(pre_)?series_([a-z](?![a-z]))(\d+)?((?:_plus)*)(_extension)?$/u);
    const label = series
      ? `${series[1] ? "Pre-" : ""}${series[2].toUpperCase()}${series[3] || ""}${"+".repeat((series[4] || "").split("_plus").length - 1)}轮${series[5] ? "扩展" : ""}`
      : /^(?:seed|angel)(?:_plus)+$/u.test(code) ? `${code.startsWith("seed") ? "种子" : "天使"}${"+".repeat(code.split("_plus").length - 1)}轮` : FUNDING_ROUND_LABELS[code];
    return { code, label, original };
  }
  let code = "other";
  if (/首次外部|首轮外部|firstexternal/iu.test(compact)) code = "first_external";
  else if (/early[-\s]?stage|早期/iu.test(text)) code = "early_stage";
  // Investor names and “growth fund” describe the investor, not this round.
  else if (/^(?:growth|成长)$/iu.test(text) || /\bgrowth\s+(?:round|funding|financing|investment)\b|成长轮/iu.test(text)) code = "growth";
  else if (/pre[-\s]?ipo/iu.test(text)) code = "pre_ipo";
  else if (/\bipo\b/iu.test(text)) code = "ipo";
  else if (/follow[-\s]?on|后续发行/iu.test(text)) code = "follow_on";
  else if (/战略/iu.test(text)) code = "strategic";
  else if (/债务/iu.test(text)) code = "debt";
  // A business descriptor (e.g. payment infrastructure provider) is not a round.
  else if (/^基础设施$/u.test(text) || /基础设施(?:融资|投资|轮)(?=$|[\s，。；、：,.!?])/u.test(text)) code = "infrastructure";
  else if (/政府资金|政府及企业|产业投资/iu.test(text)) code = "government";
  else if (!original || /未披露|新一轮|latestfundinground|融资轮次/iu.test(compact)) code = "undisclosed";
  return { code, label: FUNDING_ROUND_LABELS[code], original };
}

export function canonicalFundingEventRound(event = {}, claims = []) {
  const explicit = currentRoundBesideHistoricalDisclosure(event, claims)?.round;
  if (explicit) return explicit;
  if (/\b(?:credit facility|term loan|venture debt)\b/iu.test(clean(event.object))) {
    return { code: "debt", label: FUNDING_ROUND_LABELS.debt, original: clean(event.object) };
  }
  const refs = new Set(event.claim_refs || []);
  const primary = claims.find((claim) => refs.has(claim.claim_id) && claim.claim_type === "funding" && claim.verification_status === "accepted");
  // Bind a bond instrument to accepted current proceeds, never to a yield
  // mention or an unrelated historical debt amount alone.
  const bondSale = primary?.source_quote?.match(/\b(?:raised|raises|secured)\s+([$€£]\s*\d[\d,.]*\s*(?:billion|million|thousand|[BMK])?)\s+(?:from|in|via|through)\s+(?:a\s+|an\s+|the\s+)?(?:US dollar\s+|dollar-denominated\s+)?bond\s+(?:sale|offering|issue)\b/iu);
  if (/\bbond\b/iu.test(clean(event.object)) && bondSale
    && fundingAmountsEquivalent(canonicalFundingEventAmount(event, claims), bondSale[1])) {
    return { code: "debt", label: FUNDING_ROUND_LABELS.debt, original: clean(event.object) };
  }
  const objectRound = normalizeFundingRound(event.object);
  if (/^(?:pre_)?series_[a-z]|^(?:pre_)?seed(?:_|$)|^angel(?:_|$)/u.test(objectRound.code)) return objectRound;
  // The canonical event object binds the current proceeds to its round (e.g.
  // “$20 million Series A”). Prefer it over an article sentence that also
  // summarizes earlier rounds (“$25 million total, including seed and A”).
  // Product descriptions may contain “基础设施”; accepted financing evidence wins.
  for (const text of [primary?.source_quote?.split(/[。！？\n]|(?<=[.!?])\s+(?=[A-Z])/u).find((sentence) => /融资|funding|raised|raises/iu.test(sentence)), event.object, event.display_title_zh]) {
    const round = normalizeFundingRound(text);
    if (!["other", "undisclosed"].includes(round.code)) return round;
  }
  return normalizeFundingRound("");
}

export function partitionRoundInvestors(investors = [], roundValue = "", announcedAt = "") {
  const targetRound = typeof roundValue === "object" && roundValue?.code
    ? roundValue
    : normalizeFundingRound(roundValue);
  const current = [];
  const other = [];
  for (const investor of Array.isArray(investors) ? investors : []) {
    const role = clean(investor?.role);
    const roleRound = normalizeFundingRound(role);
    const explicitCurrent = /本轮|此轮|该轮|current\s+round|this\s+round/iu.test(role);
    const genericCurrentRole = /领投|参投|联合投资|共同投资|天使投资人|angel\s+investor|co-?lead|led\s+the\s+round|participat/iu.test(role);
    const explicitOther = /既有|原有|历史|此前|上一轮|previous|existing|prior/iu.test(role);
    const datedDisclosure = role.match(/\b(20\d{2})[年/-](0?[1-9]|1[0-2])(?:月|\b)/u);
    const currentMonth = clean(announcedAt).slice(0, 7);
    const roleMonth = datedDisclosure
      ? `${datedDisclosure[1]}-${String(datedDisclosure[2]).padStart(2, "0")}`
      : "";
    const explicitHistoricalDisclosure = /首次披露|initially disclosed|first disclosed/iu.test(role)
      && roleMonth
      && currentMonth
      && roleMonth !== currentMonth;
    const specifiedRound = !["other", "undisclosed"].includes(roleRound.code);
    const matchesTarget = specifiedRound && (
      targetRound.code === "multi_round"
      || roleRound.code === targetRound.code
    );
    if (
      !explicitHistoricalDisclosure
      && (explicitCurrent
        || matchesTarget
        || (!explicitOther && !specifiedRound && genericCurrentRole))
    ) {
      current.push(investor);
      continue;
    }
    other.push({
      ...investor,
      round_context: specifiedRound
        ? roleRound
        : { code: "undisclosed", label: FUNDING_ROUND_LABELS.undisclosed, original: role },
      classification_reason: explicitHistoricalDisclosure
        ? "historical_disclosure_date"
        : explicitOther
        ? "historical_role"
        : specifiedRound
          ? "different_round"
          : "round_unspecified",
    });
  }
  return { current, other };
}

function entityCoverage(items = []) {
  const unresolved = items.filter((item) => !item.entity_id).map((item) => clean(item.name)).filter(Boolean);
  return {
    linked: items.length - unresolved.length,
    total: items.length,
    unresolved_names: [...new Set(unresolved)].sort(),
  };
}

function entityItemsById(entityIndex = {}) {
  return new Map([
    ...(entityIndex.companies || []),
    ...(entityIndex.products || []),
    ...(entityIndex.people || []),
  ].map((entity) => [entity.id, entity]));
}

export function acceptedFundingEntityDecisions(entityIndex = {}, decisionFile = {}) {
  const byId = entityItemsById(entityIndex);
  const accepted = new Map();
  for (const decision of decisionFile.decisions || []) {
    if (decision.status !== "accepted") continue;
    const entity = byId.get(decision.canonical_entity_id);
    const expectedType = decision.candidate_kind === "product" ? "产品/服务" : "人物";
    if (!entity || entity.type !== expectedType) continue;
    accepted.set(`${decision.candidate_kind}|${normalizedName(decision.research_name)}`, entity);
  }
  return accepted;
}

export function acceptedFundingCompanyIdentityDecisions(reviewFile = {}) {
  const accepted = new Map();
  const reviewDecisions = reviewFile.decisions || [];
  const decisions = new Map();
  for (const decision of reviewDecisions) {
    if (decision.review_status !== "accepted") continue;
    const decisionKey = clean(decision.decision_id)
      || `${clean(decision.entity_id)}|${normalizedName(decision.current?.name)}`;
    if (!decision.entity_id || decisions.has(decisionKey)) {
      throw new Error(`Duplicate or missing funding company identity decision: ${decisionKey || "missing"}`);
    }
    if (!new Set(["correct", "merge"]).has(decision.action)) {
      throw new Error(`Unknown funding company identity action for ${decision.entity_id}: ${decision.action || "missing"}`);
    }
    if (decision.current?.catalog_type !== "company" || decision.canonical?.catalog_type !== "company") {
      throw new Error(`Funding company identity decision must resolve company entities: ${decision.entity_id}`);
    }
    if (!clean(decision.current?.name) || !clean(decision.canonical?.name)) {
      throw new Error(`Funding company identity decision is missing a company name: ${decision.entity_id}`);
    }
    if (!clean(decision.evidence?.source_url) || !clean(decision.evidence?.quote) || !clean(decision.rationale)) {
      throw new Error(`Funding company identity decision is missing evidence or rationale: ${decision.entity_id}`);
    }
    if (decision.action === "merge" && !clean(decision.merge_into_entity_id)) {
      throw new Error(`Funding company identity merge target is missing: ${decision.entity_id}`);
    }
    decisions.set(decisionKey, decision);
  }
  const acceptedByEntityId = new Map();
  for (const decision of decisions.values()) {
    const target = decision.action === "merge"
      ? [...decisions.values()].find((item) => item.entity_id === decision.merge_into_entity_id)
      : decision;
    if (!target) {
      throw new Error(`Funding company identity merge target is not accepted: ${decision.merge_into_entity_id}`);
    }
    if (decision.action === "merge" && clean(target.canonical?.name) !== clean(decision.canonical?.name)) {
      throw new Error(`Funding company identity canonical name mismatch: ${decision.entity_id}`);
    }
    const resolved = {
      id: clean(decision.application_entity_id)
        || (decision.action === "merge" ? decision.merge_into_entity_id : decision.entity_id),
      name: target.canonical.name,
    };
    for (const name of [decision.current?.name, ...(decision.match_names || [])]) {
      const key = normalizedName(name);
      if (!key) continue;
      const existing = accepted.get(`name|${key}`);
      if (existing && existing.id !== resolved.id) {
        throw new Error(`Conflicting funding company identity name decision: ${name}`);
      }
      accepted.set(`name|${key}`, resolved);
    }
    if (!(decision.match_names || []).length) {
      if (!acceptedByEntityId.has(decision.entity_id)) acceptedByEntityId.set(decision.entity_id, []);
      acceptedByEntityId.get(decision.entity_id).push(resolved);
    }
  }
  for (const [entityId, values] of acceptedByEntityId) {
    const ids = new Set(values.map((item) => item.id));
    if (ids.size === 1) accepted.set(entityId, values[0]);
  }
  return accepted;
}

export function acceptedFundingCompanyIdentityForCard(reviewFile = {}, company = {}, accepted = null) {
  const acceptedDecisions = accepted || acceptedFundingCompanyIdentityDecisions(reviewFile);
  return acceptedDecisions.get(`name|${normalizedName(company?.full_name)}`)
    || acceptedDecisions.get(`name|${normalizedName(company?.name)}`)
    || acceptedDecisions.get(company?.entity_id)
    || null;
}

function resolvedFundingEntity(name, kind, resolver, acceptedDecisions) {
  const allowed = kind === "product" ? ["产品/服务"] : kind === "person" ? ["人物"] : ["公司/机构"];
  return resolver(name, allowed)
    || acceptedDecisions.get(`${kind}|${normalizedName(name)}`)
    || null;
}

function resolvedResearchItem(item, kind, resolver, acceptedDecisions) {
  const resolved = resolvedFundingEntity(item?.name, kind, resolver, acceptedDecisions);
  return {
    ...item,
    entity_id: resolved?.id || null,
  };
}

function fundingEntityLink(kind, relationType, item, resolver, acceptedDecisions) {
  const resolved = kind === "person"
    ? (item.entity_id ? { id: item.entity_id, name: item.name } : null)
    : resolvedFundingEntity(item?.name, kind, resolver, acceptedDecisions);
  return {
    relation_type: relationType,
    target_kind: kind,
    research_name: clean(item?.name),
    canonical_entity_id: resolved?.id || null,
    canonical_name: resolved?.name || "",
  };
}

export function evidenceQuoteHash(quote = "") {
  return crypto.createHash("sha256").update(clean(quote)).digest("hex");
}

export function attachFundingEvidenceProofs(inputCard = {}) {
  const card = structuredClone(inputCard);
  const sourceHashById = new Map((card.research_sources || [])
    .map((source) => [source.source_id, clean(source.content_hash).toLowerCase()]));
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value.source_id && value.quote) {
      value.source_content_hash = sourceHashById.get(value.source_id) || "";
      value.quote_hash = evidenceQuoteHash(value.quote);
    }
    for (const item of Object.values(value)) visit(item);
  };
  visit(card);
  return card;
}

export function fundingEvidenceProofProblems(card = {}) {
  const problems = [];
  // A valid quote hash proves integrity, not the financial role of its amount.
  if (fundingAmountUsesValuation(card.financing?.amount,
    (card.financing?.evidence_refs || []).map((item) => item.quote))) {
    problems.push("funding_amount_is_valuation");
  }
  const sourceHashById = new Map((card.research_sources || [])
    .map((source) => [source.source_id, clean(source.content_hash).toLowerCase()]));
  const visit = (value, location = "card") => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${location}[${index}]`));
      return;
    }
    if (value.source_id && value.quote) {
      const expectedSourceHash = sourceHashById.get(value.source_id);
      if (!expectedSourceHash) problems.push(`${location}:evidence_source_hash_missing`);
      else if (clean(value.source_content_hash).toLowerCase() !== expectedSourceHash) {
        problems.push(`${location}:evidence_source_hash_mismatch`);
      }
      if (clean(value.quote_hash).toLowerCase() !== evidenceQuoteHash(value.quote)) {
        problems.push(`${location}:evidence_quote_hash_mismatch`);
      }
    }
    for (const [key, item] of Object.entries(value)) visit(item, `${location}.${key}`);
  };
  visit(card);
  return [...new Set(problems)];
}

export function normalizeFundingInsightCard(
  inputCard = {},
  entityIndex = {},
  decisionFile = {},
  companyIdentityReview = {},
) {
  const card = structuredClone(inputCard);
  const resolve = entityResolver(entityIndex);
  const acceptedDecisions = acceptedFundingEntityDecisions(entityIndex, decisionFile);
  const reviewedCompany = acceptedFundingCompanyIdentityForCard(companyIdentityReview, card.company);
  const companyFullName = clean(card.company?.full_name);
  const companyDisplayName = clean(card.company?.name);
  const resolvedCompany = reviewedCompany
    || resolvedFundingEntity(companyFullName, "organization", resolve, acceptedDecisions)
    || ((!companyFullName || normalizedName(companyFullName) === normalizedName(companyDisplayName))
      ? resolvedFundingEntity(companyDisplayName, "organization", resolve, acceptedDecisions)
      : null);
  const indexedCompany = entityItemsById(entityIndex).get(card.company?.entity_id);
  const indexedNameMatches = indexedCompany && (
    !clean(indexedCompany.name)
    || organizationNamesEquivalent(companyFullName || companyDisplayName, indexedCompany.name)
  );
  const projectedCompanyName = clean(card.company?.full_name)
    || descriptiveCompanyTail(card.company?.name)
    || clean(card.company?.name);
  const reviewedApplicationId = resolvedCompany?.id || "";
  const applicationEntityId = reviewedApplicationId
    || (indexedCompany && !indexedNameMatches
      ? stableId("FICO", normalizedName(projectedCompanyName))
      : card.company?.entity_id || stableId("FICO", normalizedName(projectedCompanyName)));
  const reviewedCanonicalId = reviewedApplicationId && !reviewedApplicationId.startsWith("FICO-")
    ? reviewedApplicationId
    : "";
  const companyEntityId = reviewedCanonicalId || card.company?.entity_id || applicationEntityId;
  const resolvePerson = fundingPersonResolver(entityIndex, companyEntityId);
  const canonicalEntityConsistent = Boolean(
    reviewedCanonicalId
    || (indexedCompany && indexedNameMatches && applicationEntityId === companyEntityId),
  );
  const storedOriginalRound = clean(card.financing?.round_original);
  const storedRound = clean(card.financing?.round);
  const normalizedOriginalRound = normalizeFundingRound(storedOriginalRound);
  const legacyGenericRound = storedRound === "其他融资" && card.financing?.round_code === "other"
    && !["other", "undisclosed"].includes(normalizedOriginalRound.code);
  const round = normalizeFundingRound(
    storedOriginalRound && (/^[$€£¥￥]\s*\d[\d,.]*\s*[BMK]\s*轮$/iu.test(storedOriginalRound)
      || storedRound === normalizedOriginalRound.label || legacyGenericRound)
      ? storedOriginalRound
      : storedRound || storedOriginalRound,
  );
  const partitioned = partitionRoundInvestors(
    card.financing?.investors || [],
    round,
    card.financing?.announced_at || "",
  );
  const founders = mergeEquivalentFounders((card.company?.founders || [])
    .filter((item) => isPersonFounder(item) && (item.evidence_refs || []).length)
    .map((item) => {
      const person = resolvePerson(item.name);
      return {
        ...item,
        name: person?.name || item.name,
        entity_id: person?.id || null,
        role: normalizeFounderRole(person?.founderCompanies?.find((company) => company.entityId === companyEntityId)?.role || item.role),
      };
    }));
  const products = (card.products || []).map(
    (item) => resolvedResearchItem(item, "product", resolve, acceptedDecisions),
  );
  const currentInvestors = partitioned.current.map(
    (item) => resolvedResearchItem(item, "organization", resolve, acceptedDecisions),
  );
  const otherInvestors = [
    ...(card.financing?.other_round_investors || []),
    ...partitioned.other,
  ].map((item) => resolvedResearchItem(item, "organization", resolve, acceptedDecisions));
  const customers = (card.customers || []).map(
    (item) => resolvedResearchItem(item, "organization", resolve, acceptedDecisions),
  );
  const comparisons = (card.comparisons || []).filter((item) => clean(item.core_difference)).map(
    (item) => resolvedResearchItem(item, "organization", resolve, acceptedDecisions),
  );
  const currentInvestorNames = new Set(currentInvestors.map((item) => normalizedName(item.name)));
  const investmentRationale = (card.analysis?.investment_rationale || [])
    .filter((item) => currentInvestorNames.has(normalizedName(item.institution)));
  const investorDisclosureStatus = currentInvestors.length
    ? "disclosed"
    : clean(card.financing?.investor_disclosure_status) === "not_disclosed"
      ? "not_disclosed"
      : "unknown";
  const investorRiskMarkers = [...new Set([
    ...(card.financing?.risk_markers || []),
    ...(investorDisclosureStatus === "not_disclosed" ? ["investors_missing"] : []),
  ])];
  card.company = {
    ...(card.company || {}),
    entity_id: companyEntityId,
    application_entity_id: applicationEntityId,
    canonical_entity_consistent: canonicalEntityConsistent,
    name: resolvedCompany?.name || projectedCompanyName,
    full_name: card.company?.full_name || card.company?.name,
    founders,
  };
  card.financing = {
    ...(card.financing || {}),
    round: round.label,
    round_code: round.code,
    round_original: round.original,
    amount_original: clean(card.financing?.amount),
    amount_normalized: normalizeFundingAmount(card.financing?.amount),
    total_raised_original: clean(card.financing?.total_raised),
    total_raised_normalized: normalizeFundingAmount(card.financing?.total_raised),
    investors: currentInvestors,
    investor_disclosure_status: investorDisclosureStatus,
    risk_markers: investorRiskMarkers,
    other_round_investors: otherInvestors,
    disclosures: card.financing?.disclosures?.length
      ? card.financing.disclosures
      : [{
          event_id: card.triggered_by_event_id,
          round_original: round.original,
          amount: card.financing?.amount || "",
          announced_at: card.financing?.announced_at || "",
          evidence_refs: card.financing?.evidence_refs || [],
        }],
  };
  card.financing.disclosure_status = fundingDisclosureStatus(card.financing);
  card.products = products;
  card.customers = customers;
  card.comparisons = comparisons;
  card.customer_research = {
    status: customers.length ? "verified_customers_found" : "no_verified_customer_found",
    verified_customer_count: customers.length,
    searched_source_count: (card.research_sources || []).length,
  };
  card.analysis = {
    ...(card.analysis || {}),
    risks: [...new Set([
      ...(card.analysis?.risks || []),
      ...(investorDisclosureStatus === "not_disclosed" ? [INVESTORS_MISSING_RISK] : []),
    ])],
    investment_rationale: investmentRationale,
    investment_thesis: {
      statement: clean(card.analysis?.capital_judgment),
      evidence_signals: card.analysis?.validated_signals || [],
      risks: card.analysis?.risks || [],
      institutional_rationale_status: investmentRationale.length ? "disclosed" : "not_disclosed",
    },
  };
  card.entity_link_coverage = {
    products: entityCoverage(products),
    founders: entityCoverage(founders),
  };
  card.entity_links = [
    ...products.map((item) => fundingEntityLink("product", "product_of", item, resolve, acceptedDecisions)),
    ...founders.map((item) => fundingEntityLink("person", "founded_by", item, resolve, acceptedDecisions)),
    ...currentInvestors.map((item) => fundingEntityLink("organization", "invested_in_round", item, resolve, acceptedDecisions)),
    ...otherInvestors.map((item) => fundingEntityLink("organization", "invested_in_other_round", item, resolve, acceptedDecisions)),
    ...customers.map((item) => fundingEntityLink("organization", "public_customer_case", item, resolve, acceptedDecisions)),
    ...comparisons.map((item) => fundingEntityLink("organization", "compared_with", item, resolve, acceptedDecisions)),
  ];
  card.schema_version = FUNDING_INSIGHT_VERSION;
  const existingSourceEventIds = card.source_event_ids || [];
  card.source_event_ids = card.aggregation?.event_count > 1 || existingSourceEventIds.length > 1
    ? [...new Set([card.triggered_by_event_id, ...existingSourceEventIds].filter(Boolean))]
    : [card.triggered_by_event_id].filter(Boolean);
  card.aggregation = card.aggregation || {
    key: `${card.company?.entity_id || normalizedName(card.company?.name)}|${round.code}`,
    event_count: card.source_event_ids.length,
    strategy: "company_and_normalized_round",
  };
  card.auto_publish_gate = {
    ...(card.auto_publish_gate || {}),
    gate_version: FUNDING_INSIGHT_GATE_VERSION,
  };
  return attachFundingEvidenceProofs(card);
}

export function buildFundingEntityReviewQueue(cards = []) {
  const candidates = new Map();
  for (const card of cards) {
    for (const [kind, items] of [
      ["product", card.products || []],
      ["person", card.company?.founders || []],
    ]) {
      for (const item of items) {
        if (item.entity_id || !clean(item.name)) continue;
        const key = `${kind}|${normalizedName(item.name)}`;
        if (!candidates.has(key)) {
          candidates.set(key, {
            candidate_id: stableId("FIER", key),
            candidate_kind: kind,
            research_name: clean(item.name),
            status: "pending_canonical_review",
            reason: "canonical_exact_match_missing",
            company_entity_ids: [],
            funding_insight_ids: [],
            source_event_ids: [],
            evidence_refs: [],
            market_regions: [],
          });
        }
        const candidate = candidates.get(key);
        candidate.company_entity_ids.push(card.company?.entity_id);
        candidate.funding_insight_ids.push(card.funding_insight_id);
        candidate.source_event_ids.push(...(card.source_event_ids || [card.triggered_by_event_id]));
        candidate.evidence_refs.push(...(item.evidence_refs || []));
        candidate.market_regions.push(card.market_scope?.market_region || "GLOBAL");
      }
    }
  }
  const rows = [...candidates.values()]
    .map((candidate) => ({
      ...candidate,
      company_entity_ids: [...new Set(candidate.company_entity_ids.filter(Boolean))].sort(),
      funding_insight_ids: [...new Set(candidate.funding_insight_ids.filter(Boolean))].sort(),
      source_event_ids: [...new Set(candidate.source_event_ids.filter(Boolean))].sort(),
      evidence_refs: [...new Map(candidate.evidence_refs.map((item) => [
        `${item.source_id}|${item.quote}`,
        item,
      ])).values()].slice(0, 3),
      market_regions: [...new Set(candidate.market_regions.filter(Boolean))].sort(),
      china_market_match: candidate.market_regions.includes("CN"),
    }))
    .sort((left, right) => (
      left.candidate_kind.localeCompare(right.candidate_kind, "en")
      || left.research_name.localeCompare(right.research_name, "en")
    ));
  return {
    meta: {
      schema_version: "FUNDING-INSIGHT-ENTITY-REVIEW-V1.0",
      funding_insight_version: FUNDING_INSIGHT_VERSION,
      candidate_count: rows.length,
      product_candidates: rows.filter((item) => item.candidate_kind === "product").length,
      person_candidates: rows.filter((item) => item.candidate_kind === "person").length,
      china_market_candidates: rows.filter((item) => item.china_market_match).length,
      china_market_product_candidates: rows.filter((item) => item.china_market_match && item.candidate_kind === "product").length,
      china_market_person_candidates: rows.filter((item) => item.china_market_match && item.candidate_kind === "person").length,
      rule: "Application evidence never mutates canonical V4 entities automatically.",
    },
    candidates: rows,
  };
}

export function stableId(prefix, value) {
  return `${prefix}-${crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 16)}`;
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function latestDataDate(root) {
  const dataRoot = path.join(root, "01-SiteV2/content/11-databases/data-center-v4");
  return fs.readdirSync(dataRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/u.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .at(-1) || "";
}

export function loadDailyBundle(root, date) {
  const dir = path.join(root, "01-SiteV2/content/11-databases/data-center-v4", date);
  const required = [
    "canonical-events.json",
    "claims.json",
    "entities.json",
    "raw-documents.json",
    "source-artifacts.json",
  ];
  for (const file of required) {
    if (!fs.existsSync(path.join(dir, file))) throw new Error(`funding_insight_input_missing:${date}:${file}`);
  }
  return {
    date,
    dir,
    events: readJson(path.join(dir, "canonical-events.json"), []),
    claims: readJson(path.join(dir, "claims.json"), []),
    entities: readJson(path.join(dir, "entities.json"), []),
    rawDocuments: readJson(path.join(dir, "raw-documents.json"), [])
      .map((raw) => hydrateRawDocument(root, raw, { required: false })),
    sourceArtifacts: readJson(path.join(dir, "source-artifacts.json"), []),
  };
}

function normalizedName(value = "") {
  return clean(value)
    .replace(/[®™]/gu, "")
    .normalize("NFKC")
    .replace(/\((?:co-?founder|founder|chief executive officer|ceo|cto|cpo|president)\)$/iu, "")
    .replace(/（(?:联合创始人|创始人|首席执行官|首席技术官|CEO|CTO|CPO|总裁)）$/iu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function personNameTokens(value = "") {
  return clean(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
}

function personNamesEquivalent(left = "", right = "") {
  const leftTokens = personNameTokens(left);
  const rightTokens = personNameTokens(right);
  if (!leftTokens.length || !rightTokens.length) return false;
  if (leftTokens.join("") === rightTokens.join("")) return true;
  if (leftTokens.length < 2 || rightTokens.length < 2) return false;
  const shorter = leftTokens.length <= rightTokens.length ? leftTokens : rightTokens;
  const longer = shorter === leftTokens ? rightTokens : leftTokens;
  return shorter[0] === longer[0]
    && shorter.at(-1) === longer.at(-1)
    && shorter.every((token) => longer.includes(token));
}

function mergeEquivalentFounders(items = []) {
  const output = [];
  for (const item of items) {
    const index = output.findIndex((existing) => personNamesEquivalent(existing.name, item.name));
    if (index < 0) {
      output.push(item);
      continue;
    }
    const existing = output[index];
    const preferred = personNameTokens(item.name).length > personNameTokens(existing.name).length
      ? item
      : existing;
    const alternate = preferred === item ? existing : item;
    const evidenceRefs = [...(preferred.evidence_refs || []), ...(alternate.evidence_refs || [])]
      .filter((ref, refIndex, refs) => refs.findIndex((candidate) => (
        clean(candidate.source_id) === clean(ref.source_id)
        && clean(candidate.quote_hash || candidate.quote) === clean(ref.quote_hash || ref.quote)
      )) === refIndex);
    output[index] = {
      ...alternate,
      ...preferred,
      entity_id: preferred.entity_id || alternate.entity_id || null,
      evidence_refs: evidenceRefs,
    };
  }
  return output;
}

function organizationNamesEquivalent(left = "", right = "") {
  const stripLegalSuffix = (value) => normalizedName(value)
    .replace(/(?:incorporated|corporation|company|limited|holdings|inc|corp|llc|ltd|plc|gmbh|co)$/u, "");
  const leftName = stripLegalSuffix(left);
  const rightName = stripLegalSuffix(right);
  if (!leftName || !rightName) return false;
  if (leftName === rightName) return true;
  const shorter = leftName.length <= rightName.length ? leftName : rightName;
  const longer = shorter === leftName ? rightName : leftName;
  return shorter.length >= 4 && longer.includes(shorter);
}

function fundingAmountsEquivalent(left = "", right = "") {
  const a = normalizeFundingAmount(left);
  const b = normalizeFundingAmount(right);
  const comparableValue = (amount) => Number.isFinite(amount.value)
    ? amount.value
    : Number.isFinite(amount.min_value)
      ? amount.min_value
      : null;
  const aValue = comparableValue(a);
  const bValue = comparableValue(b);
  return Boolean(
    a.currency
      && b.currency
      && a.currency === b.currency
      && Number.isFinite(aValue)
      && Number.isFinite(bValue)
      && aValue === bValue,
  );
}

export function fundingCombinedRoundsNeedReview(event = {}, claims = []) {
  return claims.some((claim) => {
    if (!(event.claim_refs || []).includes(claim.claim_id)
      || claim.claim_type !== "funding" || claim.verification_status !== "accepted") return false;
    const boundAmounts = [event.object, claim.object, ...(event.metrics || [])].flatMap(fundingAmountMentions).map(mention => mention.raw);
    if (!boundAmounts.length) boundAmounts.push(canonicalFundingEventAmount(event, [claim]));
    const namedEnglishAggregate = quoteClauses(claim.source_quote || "")
      .flatMap(part => part.split(/(?<=[.!?])\s+(?=[A-Z])/u))
      .some(part => /\b(?:funding|financing)\s+(?:across|spanning)\s+(?:a\s+)?(?:pre[- ]?seed|seed|series\s+[a-z])\s+round\b[^.!?]{0,220}\band\s+(?:a\s+)?(?:pre[- ]?seed|seed|series\s+[a-z])\b/iu.test(part)
        && fundingAmountMentions(part).some(mention => boundAmounts.some(amount => fundingAmountsEquivalent(mention.raw, amount))));
    return namedEnglishAggregate
      || /天使轮(?:及|和|与)天使\+轮融资[，,、\s]*(?:累计|合计)融资金额/u.test(claim.source_quote || "")
      || (claim.qualifiers?.funding_amount_scope !== 'combined_rounds'
        && /(?:完成|获得|获)(?:连续)?(?:两|三|多|[2-9])轮(?:融资)?[，,、\s]*(?:共计|累计|合计)/u.test(claim.source_quote || ""));
  });
}

export function fundingTrancheDisclosureNeedsReview(event = {}, claims = []) {
  return claims.some((claim) => (event.claim_refs || []).includes(claim.claim_id)
    && claim.claim_type === "funding" && claim.verification_status === "accepted"
    && /\b(?:the|this) financing was raised in (?:two|multiple|\d+) tranches\b/iu.test(claim.source_quote || "")
    && /\bseries\s+[a-z](?![a-z])(?:-?\d+)?\s*,\s*up to\s*[$€£]\s*\d/iu.test(claim.source_quote || ""));
}

export function fundingEventCardConsistencyProblems(card = {}, event = {}, claims = [], entities = []) {
  if (!card?.company?.entity_id || !event?.event_id) return [];
  // Enforce role separation on fresh and recovered cards. A separately
  // reviewed application identity may legitimately differ from the source ID.
  const companyId = card.company.application_entity_id || card.company.entity_id;
  const bound = entities.find(item => item.entity_id === companyId);
  const boundName = normalizedName(bound?.canonical_name);
  if (boundName && ![card.company.name, card.company.full_name].some(name => normalizedName(name) === boundName)
      && (card.financing?.investors || []).some(inv => normalizedName(inv.name) === boundName || inv.entity_id === companyId)) {
    return ["subject_company_unresolved"];
  }
  if (fundingVehicleCapitalRaise(event, claims)) return ["funding_event_is_fund_capital_raise"];
  if ((card.financing?.investors || []).some((investor) => (
    /(?:集团|公司|资本|基金|投资|创投|控股|机构)(?:联合)?创始人$/u.test(clean(investor?.name))
      || /^(?:联合)?创始人$/u.test(clean(investor?.name))
  ))) return ["funding_investor_identity_unidentified"];
  if (fundingTrancheDisclosureNeedsReview(event, claims)) return ["funding_capped_tranche_requires_review"];
  if (fundingCombinedRoundsNeedReview(event, claims)) return ["funding_combined_rounds_requires_review"];
  // Recheck persisted/recovered cards, not only fresh generation eligibility.
  if ((event.event_status && !["announced", "completed"].includes(event.event_status))
    || ["withdrawn", "disputed", "quarantined", "partial"].includes(event.publication_status)
    || isWithdrawnFundingTitle(event.display_title_zh)
    || isPendingFundingTitle(event.display_title_zh)) return ["funding_event_not_completed"];
  if (fundingEventAmountSemantics(event, claims).preliminary) return ["funding_event_not_completed"];
  const acceptedClaims = claims.filter((claim) => (event.claim_refs || []).includes(claim.claim_id)
    && claim.claim_type === "funding" && claim.verification_status === "accepted");
  const marketForecastClause=clause=>/(?:全球|全行业|行业|市场|\bglobal\b|\bindustry\b|\bmarket\b)/iu.test(clause)
    && /(?:预计|预期|预测|\bforecast\w*\b|\bproject(?:s|ed|ion)?\b)/iu.test(clause)
    && /(?:融资|募资|\bfunding\b|\bfinancing\b)/iu.test(clause);
  const onlyMarketForecast = acceptedClaims.length && acceptedClaims.every(claim=>{
    const clauses=quoteClauses(claim.source_quote).flatMap(part=>part.split(/(?<=[.!?])\s+(?=[A-Z])/u));
    return clauses.some(marketForecastClause)
      && !clauses.filter(clause=>!marketForecastClause(clause)).some(clause=>/(?:完成|获得|获|筹集)|\b(?:raised|secured|closed)\b/iu.test(clause)
        && fundingAmountMentions(clause).some(mention=>mention.round));
  });
  if (onlyMarketForecast) return ['funding_event_is_market_forecast'];
  const sourceRanges=acceptedClaims.flatMap(claim=>fundingAmountMentions(claim.source_quote)).filter(mention=>mention.round && /\d.*(?:至|到|[-–—~～]).*\d/u.test(mention.raw)).map(mention=>normalizeFundingAmount(mention.raw));
  const publishedAmount=normalizeFundingAmount(card.financing?.amount || '');
  if(sourceRanges.some(range=>range.status==='range' && range.currency===publishedAmount.currency
    && (publishedAmount.status!=='range' || publishedAmount.min_value!==range.min_value || publishedAmount.max_value!==range.max_value))) return ['funding_current_round_amount_mismatch'];
  if (!canonicalFundingEventAmount(event, claims) && normalizeFundingAmount(card.financing?.amount).currency
    && acceptedClaims.some((claim) => fundingAmountMentions(claim.source_quote).some((mention) => mention.cumulative))) {
    return ["funding_cumulative_amount_used_as_round"];
  }
  if (acceptedClaims.some((claim) => /\bseries\s+[a-z](?![a-z])\s+\d+\s*(?:hours?|days?|weeks?|months?|years?)\b/iu.test(claim.source_quote || ""))
    && normalizeFundingRound(card.financing?.round).code !== canonicalFundingEventRound(event, claims).code) {
    return ["funding_current_round_label_mismatch"];
  }
  // Accepted original spans outrank compressed event titles and objects.
  if (fundingAmountUsesValuation(card.financing?.amount, acceptedClaims.map(claim => claim.source_quote))) {
    return ["funding_amount_is_valuation"];
  }
  if (fundingAmountUsesValuation(card.financing?.amount, [
    event.display_title_zh, event.object,
    ...acceptedClaims.flatMap((claim) => [claim.object, claim.source_quote]),
  ])) return ["funding_amount_is_valuation"];
  const proceeds = fundingAmountMentions([event.action, event.object].map(clean).filter(Boolean).join(" ")).find(mention => mention.round);
  const observed = normalizeFundingAmount(proceeds ? fundingEventAmountSemantics(event, claims).roundAmount || proceeds.raw : ""), researchAmount = normalizeFundingAmount(card.financing?.amount || "");
  if (observed.currency && observed.currency === researchAmount.currency && Number.isFinite(observed.value) && Number.isFinite(researchAmount.value)
    && observed.value !== researchAmount.value) return ["funding_current_round_amount_mismatch"];
  if (canonicalFundingEventRound(event, claims).code === "multi_round" && normalizeFundingRound(card.financing?.round).code !== "multi_round") {
    return ["funding_current_round_label_mismatch"];
  }
  const currentRound = currentRoundBesideHistoricalDisclosure(event, claims);
  if (currentRound) {
    if (!fundingAmountsEquivalent(card.financing?.amount, currentRound.amount)) return ["funding_current_round_amount_mismatch"];
    if (normalizeFundingRound(card.financing?.round).code !== currentRound.round.code) return ["funding_current_round_label_mismatch"];
  }
  // A single canonical event may mention several companies. Only apply the
  // claim-to-card amount check to that ambiguous shape; older single-company
  // events use legacy claim subject conventions that are not always exact.
  if ((event.entities || []).length < 2) return [];
  const entity = entities.find((item) => item.entity_id === card.company.entity_id);
  const companyNames = [card.company.name, card.company.full_name, entity?.canonical_name, ...(entity?.aliases || [])]
    .map(clean)
    .filter(Boolean);
  const eventClaims = (event.claim_refs || [])
    .map((claimId) => claims.find((claim) => claim.claim_id === claimId))
    .filter(Boolean);
  const companyClaims = eventClaims.filter((claim) => companyNames.some((name) => (
    organizationNamesEquivalent(claim.subject, name)
      || (
        claim.claim_type === "funding" && claim.verification_status === "accepted"
        && normalizedName(descriptiveCompanyTail(claim.subject)) === normalizedName(name)
        && normalizedName(name)
        && quoteClauses(claim.source_quote).some(clause => (
          normalizedName(clause).includes(normalizedName(name))
          && clauseHasEventFundingAmount(clause, claim, event)
        ))
      )
      || (
        normalizedName(name).length >= 4
        && normalizedName(claim.source_quote).includes(normalizedName(name))
      )
  )));
  if (!companyClaims.length) return ["funding_event_company_claim_missing"];
  const canonicalAmount = canonicalFundingEventAmount(event, claims);
  if (!canonicalAmount && !normalizeFundingAmount(card.financing?.amount).currency) return [];
  const primaryNamesRecipient = companyNames.some((name) => normalizedName(name).length >= 4
    && normalizedName(acceptedClaims[0]?.source_quote).includes(normalizedName(name)));
  if (canonicalAmount && normalizeFundingAmount(canonicalAmount).currency && primaryNamesRecipient
    && !fundingAmountsEquivalent(card.financing?.amount, canonicalAmount)) return ["funding_event_company_amount_mismatch"];
  const eventHasComparableAmount = companyClaims.some((claim) => (
    normalizeFundingAmount(claim.object).currency
      || normalizeFundingAmount(claim.source_quote).currency
  ));
  if (!eventHasComparableAmount) return [];
  // Some legacy deterministic claims retain a truncated object label (for
  // example, a title suffix such as "00M in funding"). The exact source span
  // is authoritative for amount consistency, so accept it when the normalized
  // claim object is incomplete but the source quote contains the disclosed
  // company amount.
  // A current/historical disclosure has already passed the stricter paired
  // amount/round check above; its legacy object can still repeat the total.
  if (!companyClaims.some((claim) => (
    fundingAmountsEquivalent(card.financing?.amount, claim.object)
      || fundingAmountsEquivalent(card.financing?.amount, claim.source_quote)
      || fundingAmountMentions(claim.object).some((mention) => mention.round && fundingAmountsEquivalent(card.financing?.amount, mention.raw))
      || (primaryNamesRecipient && fundingAmountsEquivalent(card.financing?.amount, canonicalAmount))
  )) && !currentRound) {
    return ["funding_event_company_amount_mismatch"];
  }
  return [];
}

function containsChinese(value = "") {
  return /[\u3400-\u9fff]/u.test(clean(value));
}

export function entityResolver(entityIndex = {}) {
  const all = [
    ...(entityIndex.companies || []),
    ...(entityIndex.products || []),
    ...(entityIndex.people || []),
  ];
  const exact = new Map();
  for (const entity of all) {
    for (const name of [entity.name, ...(entity.aliases || [])]) {
      const key = normalizedName(name);
      if (!key) continue;
      if (!exact.has(key)) exact.set(key, []);
      exact.get(key).push(entity);
    }
  }
  return (name, allowedTypes = []) => {
    const candidates = exact.get(normalizedName(name)) || [];
    const filtered = allowedTypes.length
      ? candidates.filter((entity) => allowedTypes.includes(entity.type))
      : candidates;
    return filtered.length === 1 ? filtered[0] : null;
  };
}

// A name alone is insufficient to bind a funding person to an employer.
// Use reviewed application affiliations, including when the name is globally unique.
export function fundingPersonResolver(entityIndex = {}, companyEntityId = "") {
  const candidates = (entityIndex.people || []).filter((person) =>
    (person.founderCompanies || []).some((company) => company.entityId === companyEntityId));
  return (name) => {
    const matches = candidates.filter((person) => [person.name, ...(person.aliases || []), ...(person.fundingResearchNames || [])]
      .some((alias) => normalizedName(alias) === normalizedName(name)));
    return matches.length === 1 ? matches[0] : null;
  };
}

function subjectSignalScore(text = "", name = "") {
  const haystack = clean(text).toLowerCase();
  const needle = clean(name).toLowerCase();
  if (!haystack || !needle || !haystack.includes(needle)) return 0;
  const escapedName = needle.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const leftBoundary = /^[a-z0-9]/u.test(needle) ? "(?<![a-z0-9])" : "";
  const rightBoundary = /[a-z0-9]$/u.test(needle) ? "(?![a-z0-9])" : "";
  const escaped = `${leftBoundary}${escapedName}${rightBoundary}`;
  let score = 0;
  if (new RegExp(`(?:^|[\\s:：|｜—-])${escaped}`, "iu").test(haystack)) score += 20;
  if (new RegExp(`${escaped}[^|]{0,24}(?:获|获得|完成|宣布|融资|再融|筹集|募资|估值|ipo|raises?|raised|funding|series|seed|round)`, "iu").test(haystack)) {
    score += 45;
  }
  if (new RegExp(`(?:投资|领投|跟投|参投|back(?:ed)?|invest(?:s|ed|ment)?)[^|]{0,36}${escaped}`, "iu").test(haystack)) {
    score += 55;
  }
  if (new RegExp(`${escaped}[^|]{0,12}(?:投资|领投|跟投|参投|back(?:ed)?|invest(?:s|ed|ment)?)`, "iu").test(haystack)) {
    score -= 35;
  }
  if (new RegExp(`(?:获|获得|得到|backed by)[^|]{0,36}${escaped}[^|]{0,16}(?:支持|背书|backing)`, "iu").test(haystack)) {
    score -= 60;
  }
  return score;
}

function descriptiveCompanyTail(name = "") {
  const value = clean(name);
  const quotedChinese = value.match(/(?:公司|企业|平台|品牌)\s*[「“"‘']([\p{Script=Han}A-Za-z0-9·&.-]{2,40})[」”"’']$/u);
  if (quotedChinese) return clean(quotedChinese[1]);
  const englishMatch = value.match(
    /\b(?:company|startup|firm|platform|provider)\s+([A-Z][\p{L}\p{N}.&'-]*(?:\s+[A-Z][\p{L}\p{N}.&'-]*){0,3})$/u,
  );
  if (englishMatch) return clean(englishMatch[1]);
  const chineseMatch = value.match(
    /^(?:AI\s*)?[\p{Script=Han}A-Za-z0-9+./'&\s-]{1,40}?(?:平台|公司|企业|初创团队|创业团队)\s+([A-Z][\p{L}\p{N}.&'-]*(?:\s+[A-Z][\p{L}\p{N}.&'-]*){0,3})$/u,
  );
  return clean(chineseMatch?.[1]);
}

function fundedStartupNameFromClaims(claims = []) {
  const hasHeadlineSubject = claims.some((claim) => claim?.claim_type === "funding"
    && claim?.verification_status === "accepted" && fundingAmountMentions(claim.subject).length > 0
    && /(?:融资|获得|获|完成|筹集)/u.test(clean(claim.subject)));
  const acceptedQuotes = claims
    .filter((claim) => claim?.claim_type === "funding" && claim?.verification_status === "accepted")
    .map((claim) => clean(claim.source_quote).replace(/(?<=[\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, ""))
    .filter((quote) => /(?:融资|投资|募资|raises?|raised|funding|series|seed|round|financing)/iu.test(quote));
  for (const quote of acceptedQuotes) {
    // A descriptive founder headline can identify the recipient later in the
    // same accepted quote. Require a single named founding subject and an
    // explicit financing headline; investor biographies do not qualify.
    const descriptiveFounder = claims.some((claim) => claim?.claim_type === "funding"
      && claim?.verification_status === "accepted"
      && /创业[，,].*轮/u.test(clean(claim.subject)));
    const foundedNames = [...quote.matchAll(/创办[了的]?\s*([\p{Script=Han}A-Za-z0-9·&.-]{2,30})(?=[，,。；;])/gu)];
    if (descriptiveFounder && foundedNames.length === 1
      && /轮融资/u.test(quote) && !/(?:领投|跟投|参投)/u.test(quote)) {
      return clean(foundedNames[0][1]);
    }
    // Chinese coverage can name an English company directly before the
    // financing verb while the deterministic Claim subject is a headline.
    const namedProceeds = quote.match(/(?:^|[。！？；;：:])\s*([A-Z][A-Za-z0-9&.'-]*(?:[ \t]+[A-Z][A-Za-z0-9&.'-]*){0,4})\s*(?:已|宣布)?(?:获得|获|完成|筹集)[^。！？；;]{0,60}(?:融资|募资)/u);
    if (hasHeadlineSubject && namedProceeds
      && !/(?:对|投资|领投|跟投|参投)/u.test(namedProceeds[0])
      && !/(?:领投|跟投|参投)/u.test(quote)
      && fundingAmountMentions(namedProceeds[0]).some((mention) => mention.round)) {
      return clean(namedProceeds[1]);
    }
    const chineseLegalPattern = /(?:^|[———:：，,；;\s])([\p{Script=Han}A-Za-z0-9·&.-]{2,40}?(?:有限责任公司|股份有限公司|有限公司))(?=[（(，,。；;\s]|$)/gu;
    for (const legalMatch of quote.matchAll(chineseLegalPattern)) {
      const legalName = clean(legalMatch[1]);
      const legalOffset = legalMatch.index + legalMatch[0].lastIndexOf(legalMatch[1]);
      const following = quote.slice(legalOffset + legalMatch[1].length, legalOffset + legalMatch[1].length + 120);
      if (/^(?:（[^）]{0,60}）|\([^)]{0,60}\))?\s*(?:宣布)?(?:已)?(?:完成|获得|获).{0,40}(?:融资|投资|募资)/u.test(following)) {
        return legalName;
      }
    }
    const match = quote.match(
      /\b(?:new\s+|their\s+|its\s+)?(?:startup|company|firm)\s*,\s*([A-Z][\p{L}\p{N}.&'-]*(?:\s+[A-Z][\p{L}\p{N}.&'-]*){0,3})\s*[\s.，,]*(?=(?:The company|the company|it|has|had|raised|raises|announced|said)\b)/u,
    );
    const name = clean(match?.[1]);
    if (name && !["Now", "The", "Company"].includes(name)) return name;
  }
  return "";
}

function subjectCandidate(entity, index, eventText) {
  const canonicalName = entity.canonical_name || entity.name;
  const inferredName = descriptiveCompanyTail(canonicalName);
  const names = [canonicalName, ...(entity.aliases || []), inferredName].filter(Boolean);
  const scores = names.map((name) => {
    const normalized = normalizedName(name);
    const lexical = subjectSignalScore(eventText.raw, name) > 0 ? Math.min(30, normalized.length) : 0;
    return lexical + subjectSignalScore(eventText.raw, name);
  });
  const fragmentPenalty = /[：，、“”"'!！?？|｜]|(?:融资|估值|累计|完成|宣布|再融|获\s*\d)|(?:已|将|再)$/u.test(clean(canonicalName)) ? 80 : 0;
  const verificationBonus = entity.verification_status === "verified" ? 60 : 0;
  const bestScore = Math.max(0, ...scores) + verificationBonus - fragmentPenalty;
  return {
    entity: inferredName
      ? { ...entity, canonical_name: inferredName }
      : entity,
    index,
    score: bestScore,
    has_subject_signal: scores.some((score) => score >= 45),
  };
}

function quoteClauses(value = "") {
  return clean(value).split(/(?<=[。！？!?；;])|[|｜]/u).map(clean).filter(Boolean);
}

function clauseHasEventFundingAmount(clause, claim, event) {
  if (/(?:\b(?:not|never|did not|has not|had not|hasn't|didn't)\s+(?:raise|raised|secure|secured|complete|completed|close|closed)\b|(?:未|没有|并未|不曾|否认).{0,24}(?:融资|募资|筹集|获投|完成融资))/iu.test(clause)) return false;
  const exactUnqualifiedMagnitude = (value) => {
    const compact = clean(value).normalize("NFKC").replace(/[\s,，]/gu, "");
    if (/(?:美元|美金|人民币|元|USD|CNY|RMB|EUR|GBP|JPY|[$€£¥￥])/iu.test(compact)) return null;
    const match = compact.match(/^(\d+(?:\.\d+)?)(万亿|千万|亿|万)$/u);
    return match ? Number(match[1]) * amountMultiplier(match[2]) : null;
  };
  const canonicalEventAmount = canonicalFundingEventAmount(event, [claim]);
  const unqualifiedEventMagnitude = exactUnqualifiedMagnitude(canonicalEventAmount);
  const expected = [
    event.object,
    claim.object,
    ...(event.metrics || []),
  ].flatMap(fundingAmountMentions)
    .filter((mention) => !mention.valuation && !mention.cumulative);
  const actual = fundingAmountMentions(clause)
    .filter((mention) => !mention.valuation && !mention.cumulative);
  if (expected.some((left) => actual.some((right) => fundingAmountsEquivalent(left.raw, right.raw)))) return true;
  if (!Number.isFinite(unqualifiedEventMagnitude)) return false;
  // Extraction may retain a proceeds metric such as “15亿” while omitting
  // its currency. Recover that recipient only from a round-proceeds amount
  // with the exact same magnitude in the same clause, and only when the
  // clause does not present that magnitude in multiple currencies.
  const exactRoundAmounts = actual
    .filter((right) => right.round && normalizeFundingAmount(right.raw).value === unqualifiedEventMagnitude);
  const currencies = new Set(exactRoundAmounts
    .map((mention) => normalizeFundingAmount(mention.raw).currency).filter(Boolean));
  return exactRoundAmounts.length > 0 && currencies.size === 1;
}

function linkedCompanyAnchoredInFundingQuote(event, entities, claims) {
  const byId = new Map(entities.map((entity) => [entity.entity_id, entity]));
  const linked = (event.entities || []).map((id) => byId.get(id))
    .filter((entity) => entity?.entity_type === "organization_candidate")
    .filter((entity) => !/^(?:连续|累计|近日|本轮)$/u.test(clean(entity.canonical_name)));
  const matches = new Map();
  const acceptedClaims = claims.filter((claim) => claim?.claim_type === "funding" && claim?.verification_status === "accepted");
  for (const claim of acceptedClaims) {
    // A wire dateline is location metadata, not an organization mention.
    const narrative = clean(claim.source_quote).replace(/^[A-Z][A-Z .'-]{1,60},\s*[^/]{0,100}\b\d{4}\s*\/PRNewswire\/\s*--\s*/u, "");
    for (const clause of quoteClauses(narrative)) {
      if (!clauseHasEventFundingAmount(clause, claim, event)
        || !/(?:融资|募资|筹集|完成|获得|获|raised|funding|financing|round|\bseries\s+[a-h]\b)/iu.test(clause)) continue;
      for (const entity of linked) {
        for (const name of [entity.canonical_name, ...(entity.aliases || [])].filter(Boolean)) {
          // Discourse "Now, the company..." does not name the funding recipient.
          // A company literally named Now remains eligible in "Now has raised...".
          if (/^now$/iu.test(clean(name)) && /^Now,\s+the\s+(?:company|startup)\b/iu.test(clause)) continue;
          const escaped = clean(name).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
          const mention = new RegExp(escaped, "iu").exec(clause);
          if (!mention) continue;
          const before = clause.slice(Math.max(0, mention.index - 100), mention.index);
          const after = clause.slice(mention.index + mention[0].length, mention.index + mention[0].length + 100);
          if (/(?:领投|跟投|参投|投资方|投资人|投资机构|投资者)\s*(?:是|为|[:：])?[^。；;]{0,80}$/u.test(before)
            || /(?:lead investor|led by|backed by|invested by|with participation from)\s*$/iu.test(before)
            || /^\s*(?:作为|担任)?(?:本轮)?(?:领投方|跟投方|投资方|投资人|投资机构)/u.test(after)
            || /^\s*(?:led|leads|is leading|as lead investor)\b/iu.test(after)) continue;
          matches.set(entity.entity_id, entity);
        }
      }
    }
  }
  return matches.size === 1 ? [...matches.values()][0] : null;
}

function firstPersonWireRecipient(event, entities, claims, sourceQuotes) {
  const firstPerson = claim => /\/PRNewswire\/\s*--/iu.test(claim.source_quote || "")
    && /\bwe(?:['’]ve|\s+have)\s+(?:raised|secured|closed)\b/iu.test(claim.source_quote || "")
    && clauseHasEventFundingAmount(claim.source_quote, claim, event);
  if (!sourceQuotes.length || !claims.length || !claims.every(firstPerson)) return { applicable: false };
  const candidates = entities.filter(entity => (event.entities || []).includes(entity.entity_id)
    && entity.entity_type === "organization_candidate"
    && claims.every(claim => [entity.canonical_name, ...(entity.aliases || [])]
      .some(name => normalizedName(name) === normalizedName(claim.subject))));
  if (candidates.length !== 1) return { applicable: true, company: null };
  const issuers = new Set();
  for (const source of sourceQuotes) {
    const normalized = clean(source);
    if (!claims.some(claim => normalized.includes(clean(claim.source_quote))
      && normalized.indexOf(clean(claim.source_quote)) === normalized.lastIndexOf(clean(claim.source_quote)))) continue;
    const lines = [...String(source).matchAll(/^[\t ]*SOURCE[\t ]+([^\r\n]+?)[\t ]*$/gmu)];
    if (lines.length > 1) return { applicable: true, company: null };
    if (lines.length === 1) issuers.add(normalizedName(lines[0][1]));
  }
  const names = [candidates[0].canonical_name, ...(candidates[0].aliases || [])].map(normalizedName);
  return { applicable: true, company: issuers.size === 1 && names.includes([...issuers][0]) ? candidates[0] : null };
}


function firstPersonSelfIdentifiedRecipient(event, entities, claims, sourceQuotes) {
  const firstPerson = claim => /^We(?:['’]ve| have)?\s+(?:raised|secured|closed)\b/iu.test(clean(claim.source_quote));
  if (!claims.length || !claims.every(firstPerson)) return { applicable: false };
  if (!claims.every(claim => clauseHasEventFundingAmount(claim.source_quote, claim, event))) return { applicable: true, company: null };
  const matches = new Map();
  for (const entity of entities.filter(entity => (event.entities || []).includes(entity.entity_id) && entity.entity_type === "organization_candidate")) {
    const names = [entity.canonical_name, ...(entity.aliases || [])].filter(name => !/^(?:we|us|our company)$/iu.test(clean(name)));
    if (!claims.every(claim => names.some(name => normalizedName(name) === normalizedName(claim.subject)))) continue;
    for (const source of sourceQuotes.map(clean)) {
      if (!claims.every(claim => {
        const quote = clean(claim.source_quote),at = source.indexOf(quote);
        return at >= 0 && at === source.lastIndexOf(quote);
      })) continue;
      if (names.some(name => {
        const exact = clean(name).replace(/[.*+?^\x24{}()|[\]\\]/gu, "\\$&");
        return new RegExp("(?:^|[.!?]\\s+)That is what "+exact+" is:\\s+[^.!?]{1,200}\\bcompany\\b", "iu").test(source);
      })) matches.set(entity.entity_id, entity);
    }
  }
  return { applicable: true, company: matches.size === 1 ? [...matches.values()][0] : null };
}

function anaphoricFundingRecipient(event, entities, claims, sourceQuotes) {
  const linked = entities.filter(entity => (event.entities || []).includes(entity.entity_id)
    && entity.entity_type === "organization_candidate");
  const matches = new Map();
  for (const claim of claims) {
    if (claim.claim_type !== "funding" || claim.verification_status !== "accepted"
      || !/^The\s+(?:\d+[- ]person\s+)?(?:company|startup)\s+(?:just\s+)?(?:announced\s+that\s+it\s+)?(?:has\s+)?(?:raised|secured)\b/iu.test(clean(claim.source_quote))
      || !clauseHasEventFundingAmount(claim.source_quote, claim, event)) continue;
    const candidates = linked.filter(entity => [entity.canonical_name, ...(entity.aliases || [])]
      .some(name => normalizedName(name) === normalizedName(claim.subject)));
    if (candidates.length !== 1) continue;
    const candidate = candidates[0];
    for (const source of sourceQuotes.map(clean)) {
      const quote = clean(claim.source_quote), at = source.indexOf(quote);
      if (at <= 0 || at !== source.lastIndexOf(quote)) continue;
      const preceding = source.slice(0, at).trim().split(/(?<=[.!?])\s+/u).at(-1) || "";
      if (preceding.length > 600) continue;
      const exact = clean(candidate.canonical_name).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      if (new RegExp(`^${exact},\\s+(?:an? |the )?(?:startup|company)\\b`, "iu").test(preceding)) matches.set(candidate.entity_id, candidate);
    }
  }
  return matches.size === 1 ? [...matches.values()][0] : null;
}

function canonicalSourceRecipient(event, entities, entityIndex, claims, sourceQuotes) {
  const acceptedClaims = claims.filter((claim) => claim?.claim_type === "funding"
    && claim?.verification_status === "accepted");
  if (!acceptedClaims.length) return null;
  const names = new Set();
  for (const quote of [...sourceQuotes, ...acceptedClaims.map(claim => claim.source_quote)].map(clean).filter(Boolean)) {
    for (const clause of quoteClauses(quote)) {
      if (!/(?:融资|募资|筹集|完成|获得|获|raised|funding|financing|round)/iu.test(clause)
        || !acceptedClaims.some((claim) => clauseHasEventFundingAmount(clause, claim, event))) continue;
      // English descriptive headlines can differ from the company's proper
      // name. Require an accepted subject binding and its own current proceeds.
      const namedCompany = /\b(?:[Cc]ompany|[Ss]tartup|[Ff]irm)\s+([A-Z][A-Za-z0-9.&'-]*(?:[ \t]+[A-Z][A-Za-z0-9.&'-]*){0,3})\s+(?:(?:has|had)\s+)?(?:raised|raises|secured|closed)\b/gu;
      const expectedAmount = fundingAmountMentions(event.object || "")
        .find(amount => !amount.valuation && !amount.cumulative)?.raw
        || canonicalFundingEventAmount(event, acceptedClaims);
      for (const match of clause.matchAll(namedCompany)) {
        const name = clean(match[1]);
        if (!acceptedClaims.some(claim => normalizedName(descriptiveCompanyTail(claim.subject) || claim.subject) === normalizedName(name))) continue;
        const after = clean(clause.slice(match.index + match[0].length)).normalize("NFKC");
        const amount = fundingAmountMentions(after).find(row => !row.valuation && !row.cumulative);
        if (!amount || after.indexOf(amount.raw) < 0 || !/^\s*(?:(?:about|approximately|roughly|nearly|more than|over|at least)\s+)?$/iu.test(after.slice(0, after.indexOf(amount.raw)))) continue;
        if (fundingAmountsEquivalent(expectedAmount, amount.raw)) names.add(name);
      }
      // Some sources expose the recipient only in the full article body, e.g.
      // “AI基础设施公司Fluidstack完成15亿美元融资”. Bind the proper name to
      // the same amount-bearing clause and action; do not infer from an investor
      // mention elsewhere in the article or from a headline fragment.
      const pattern = /公司\s*([A-Z][A-Za-z0-9.&'-]*(?:[ \t]+[A-Z][A-Za-z0-9.&'-]*){0,3})\s*(?:[，,]\s*)?(?:并|且)?(?:已|宣布)?(?:完成|获得|获|筹集|募得|融资)/gu;
      for (const match of clause.matchAll(pattern)) names.add(clean(match[1]));
    }
  }
  if (names.size !== 1) return null;
  const [name] = names;
  const normalized = normalizedName(name);
  const indexed = (entityIndex.companies || []).map((entity) => ({
    entity_id: entity.id,
    entity_type: entity.sourceType || "organization_candidate",
    canonical_name: entity.name,
    aliases: entity.aliases || [],
  }));
  const matches = [...new Map([...entities, ...indexed]
    .filter((entity) => entity?.entity_type === "organization_candidate")
    .filter((entity) => [entity.canonical_name, ...(entity.aliases || [])]
      .some((alias) => normalizedName(alias) === normalized))
    .map((entity) => [entity.entity_id, entity])).values()];
  if (matches.length > 1) return null;
  return matches[0] || {
    entity_id: stableId("FICO", normalized),
    entity_type: "organization_candidate",
    canonical_name: name,
    aliases: [],
  };
}

export function subjectCompanyForEvent(event, entities, entityIndex = {}, claims = [], sourceQuotes = []) {
  // A bare English article is not a funding recipient. Apply this before
  // quote anchoring as well as ranking; multiword proper names remain intact.
  entities = entities.filter(entity => !(entity.entity_type === "organization_candidate"
    && normalizedName(entity.canonical_name) === "the"));
  entityIndex = { ...entityIndex, companies: (entityIndex.companies || [])
    .filter(entity => normalizedName(entity.name) !== "the") };
  const byId = new Map(entities.map((entity) => [entity.entity_id, entity]));
  const claimById = new Map(claims.map((claim) => [claim.claim_id, claim]));
  const eventClaims = (event.claim_refs || []).map((id) => claimById.get(id)).filter(Boolean);
  const acceptedFundingClaims = eventClaims
    .filter((claim) => claim?.claim_type === "funding" && claim?.verification_status === "accepted");
  // Old checkpoints may still have a composite investor-first subject.
  // Never send research queries for the investor just because it ranked first.
  if (acceptedFundingClaims.some(claim => /^(?:Backed|Supported)\s+by\s+/iu.test(clean(claim.subject)))) return null;
  const issuer = firstPersonWireRecipient(event, entities, acceptedFundingClaims, sourceQuotes);
  if (issuer.applicable) return issuer.company;
  const selfIdentified = firstPersonSelfIdentifiedRecipient(event, entities, acceptedFundingClaims, sourceQuotes);
  if (selfIdentified.applicable) return selfIdentified.company;
  // Prefer a uniquely linked company co-mentioned with this round's amount over a headline-only Claim subject.
  const quoteAnchoredCompany = canonicalSourceRecipient(
    event, entities, entityIndex, acceptedFundingClaims, sourceQuotes,
  ) || linkedCompanyAnchoredInFundingQuote(event, entities, acceptedFundingClaims)
    || anaphoricFundingRecipient(event, entities, acceptedFundingClaims, sourceQuotes);
  const acceptedFundingSubjects = acceptedFundingClaims
    .filter((claim) => {
      const subject = clean(claim.subject);
      const normalizedSubject = normalizedName(subject);
      if (!normalizedSubject) return false;
      const quotedText = normalizedName(claim.source_quote);
      const quotedCompanyTail = descriptiveCompanyTail(subject)
        || subject.match(/(?:公司|企业|平台|品牌)[“"'‘]?([\p{Script=Han}A-Za-z0-9·&.-]{2,40})[”"'’]?$/u)?.[1];
      const subjectAnchoredToAmount = quoteClauses(claim.source_quote).some((clause) => {
        const normalizedClause = normalizedName(clause);
        return (normalizedClause.includes(normalizedSubject)
          || (quotedCompanyTail && normalizedClause.includes(normalizedName(quotedCompanyTail))))
          && clauseHasEventFundingAmount(clause, claim, event)
          && /(?:融资|募资|筹集|完成|获得|获|raised|funding|financing|round)/iu.test(clause);
      });
      const quotedSubject = quotedText.includes(normalizedSubject)
        || (quotedCompanyTail && quotedText.includes(normalizedName(quotedCompanyTail)));
      if (quotedSubject) {
        const anchoredNames = quoteAnchoredCompany
          ? [quoteAnchoredCompany.canonical_name, ...(quoteAnchoredCompany.aliases || [])].map(normalizedName)
          : [];
        const descriptiveGroupSubject = /(?:\b(?:employees?|founders?|team|researchers?|scientists?|professors?|engineers?)\b|前.{0,20}(?:员工|工程师|教授|博士)|(?:团队|研究员|科学家|教授|工程师|创始人|创业者|博士))/iu.test(subject);
        if (quoteAnchoredCompany && !subjectAnchoredToAmount && !descriptiveGroupSubject
          && !anchoredNames.includes(normalizedSubject)
          && !(quotedCompanyTail && anchoredNames.includes(normalizedName(quotedCompanyTail)))) return false;
        return true;
      }
      if (subjectAnchoredToAmount) return true;

      // Some accepted claims inherit a descriptive headline as their subject.
      // Keep those only when the source independently names the recipient and
      // confirms the same non-valuation funding amount.
      const quoteCompany = fundedStartupNameFromClaims([claim]);
      const subjectAmounts = [subject, claim.object, event.object]
        .flatMap(fundingAmountMentions)
        .filter((mention) => !mention.valuation && !mention.cumulative);
      const quoteAmounts = fundingAmountMentions(claim.source_quote)
        .filter((mention) => !mention.valuation && !mention.cumulative);
      const sourceBackedAmount = subjectAmounts.some((subjectAmount) => quoteAmounts.some(
        (quoteAmount) => fundingAmountsEquivalent(subjectAmount.raw, quoteAmount.raw),
      ));
      const descriptiveGroupSubject = /(?:\b(?:employees?|founders?|team|researchers?|scientists?|professors?|engineers?)\b|前.{0,20}(?:员工|工程师|教授|博士)|(?:团队|研究员|科学家|教授|工程师|创始人|创业者|博士))/iu.test(subject);
      return Boolean(quoteCompany) && sourceBackedAmount
        && (fundingAmountMentions(subject).length > 0 || descriptiveGroupSubject);
    })
    .map((claim) => normalizedName(claim.subject))
    .filter(Boolean);
  // Founder-led headlines can omit the recipient's name. A long appositive
  // must not hide a directly named funding subject or boost its former employer.
  // Match only linked candidates, an accepted quote, and the current amount.
  const appositiveRecipients = (event.entities || []).map((id) => byId.get(id))
    .filter((entity) => entity?.entity_type === "organization_candidate")
    .filter((entity) => {
      const name = clean(entity.canonical_name).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      if (!name) return false;
      // Preserve decimal points in the proceeds while retaining sentence boundaries.
      const sentence = new RegExp(`(?:^|[.!?]\\s+)${name}\\s*,\\s*(?:an? |the )[^,;.!?]{1,180},\\s*(?:has |had )?(?:raised|raises|secured|expanded its (?:seed )?funding by)\\s+(?:[^.!?;]|\\.(?=\\d)){1,100}`, "iu");
      return acceptedFundingClaims.some((claim) => {
        const match = clean(claim.source_quote).match(sentence);
        return match && fundingAmountsEquivalent(event.object || claim.object, match[0]);
      });
    });
  if (appositiveRecipients.length === 1) return appositiveRecipients[0];
  if (appositiveRecipients.length > 1) return null;
  if (quoteAnchoredCompany) return quoteAnchoredCompany;
  const claimInferredCompanyName = fundedStartupNameFromClaims(eventClaims);
  if (acceptedFundingSubjects.length) {
    const subjectMatches = (event.entities || [])
      .map((id, index) => ({ entity: byId.get(id), index }))
      .filter(({ entity }) => entity?.entity_type === "organization_candidate")
      .map(({ entity, index }) => ({
        entity,
        index,
        matched: acceptedFundingSubjects.some((subject) => {
          const canonical = normalizedName(entity.canonical_name);
          const aliases = (entity.aliases || []).map(normalizedName);
          return canonical && (subject === canonical || aliases.includes(subject));
        }),
      }))
      .filter((candidate) => candidate.matched);
    if (subjectMatches.length === 1) {
      const entity = subjectMatches[0].entity;
      // Do not replace an exact accepted legal recipient with an appositive
      // such as "AI玩具公司深圳…有限公司" captured by the broad prose regex.
      if (claimInferredCompanyName && normalizedName(claimInferredCompanyName).endsWith(normalizedName(entity.canonical_name))) return entity;
      return claimInferredCompanyName
        ? {
            ...entity,
            canonical_name: claimInferredCompanyName,
            aliases: [...new Set([...(entity.aliases || []), entity.canonical_name].filter(Boolean))],
          }
        : entity;
    }
    const inferredSubjectCompanies = acceptedFundingClaims
      .map((claim) => ({
        claim,
        name: descriptiveCompanyTail(claim.subject),
      }))
      .filter(({ claim, name }) => (
        name
        && normalizedName(claim.source_quote).includes(normalizedName(name))
        && /(?:融资|筹集|募资|估值|raises?|raised|funding|series|seed|round|financing)/iu.test(clean(claim.source_quote))
      ));
    const inferredNames = [...new Map(inferredSubjectCompanies.map(({ name }) => [
      normalizedName(name),
      name,
    ])).values()];
    if (inferredNames.length === 1) {
      const name = inferredNames[0];
      return {
        entity_id: stableId("FICO", normalizedName(name)),
        entity_type: "organization_candidate",
        canonical_name: name,
        aliases: [...new Set(inferredSubjectCompanies.map(({ claim }) => clean(claim.subject)).filter(Boolean))],
      };
    }
  }
  const eventParts = [
    event.display_title_zh,
    event.action,
    event.object,
    ...eventClaims.flatMap((claim) => [claim.subject, claim.source_quote]),
  ].filter(Boolean);
  const eventText = {
    raw: clean(eventParts.join(" | ")),
    normalized: normalizedName(eventParts.join(" ")),
  };
  const rejectedNames = new Set(["new", "weve", "whywe", "backedbyanthropic"]);
  const daily = (event.entities || [])
    .map((id, index) => ({ entity: byId.get(id), index }))
    .filter(({ entity }) => entity?.entity_type === "organization_candidate")
    .filter(({ entity }) => !rejectedNames.has(normalizedName(entity.canonical_name)))
    .map(({ entity, index }) => subjectCandidate(entity, index, eventText));
  const linkedIds = new Set(daily.map(({ entity }) => entity.entity_id));
  const global = (entityIndex.companies || [])
    .filter((entity) => !linkedIds.has(entity.id))
    .map((entity, index) => ({
      entity: {
        entity_id: entity.id,
        canonical_name: entity.name,
        entity_type: entity.sourceType || "organization_candidate",
        aliases: entity.aliases || [],
      },
      index: daily.length + index,
    }))
    .map(({ entity, index }) => subjectCandidate(entity, index, eventText))
    .filter((candidate) => candidate.score > 0);
  const candidates = [...daily, ...global]
    .filter((candidate) => candidate.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index);
  if (!candidates.length) return null;
  if (!candidates[0].has_subject_signal) {
    const lexicalMatches = candidates.filter((candidate) => candidate.score >= 6);
    const eventHasFundingSignal = Boolean((event.metrics || []).length)
      && /(?:融资|筹集|募资|估值|ipo|raises?|raised|funding|series|seed|round)/iu.test(eventText.raw);
    return lexicalMatches.length === 1 && eventHasFundingSignal ? lexicalMatches[0].entity : null;
  }
  if (
    candidates[1]
    && candidates[0].score === candidates[1].score
    && candidates[0].entity.entity_id !== candidates[1].entity.entity_id
  ) return null;
  return candidates[0].entity;
}

function fundVehicleTargetAmounts(value = "") {
  const text = clean(value).normalize("NFKC");
  const target = String.raw`\s+(?:for\s+(?:(?:his|her|its|their|a|the)\s+)?)?(?:(?:first|second|third|new|debut|solo|VC|venture|capital|investment|growth|private|equity|seed)\s+){0,5}fund\b`;
  return fundingAmountMentions(text).filter(mention => {
    const amount = mention.raw.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return new RegExp(`${amount}${target}`, "iu").test(text);
  }).map(mention => mention.raw);
}

function fundingVehicleCapitalRaise(event = {}, claims = []) {
  const eventAmounts = fundVehicleTargetAmounts(event.object);
  if (!eventAmounts.length) return false;
  return claims.some(claim => (event.claim_refs || []).includes(claim.claim_id)
    && claim.claim_type === "funding" && claim.verification_status === "accepted"
    && /\b(?:rais(?:e[sd]?|ing)|clos(?:e[sd]?|ing))\b/iu.test(claim.source_quote)
    && fundVehicleTargetAmounts(claim.object).some(amount => eventAmounts.some(eventAmount => fundingAmountsEquivalent(amount, eventAmount))
      && fundVehicleTargetAmounts(claim.source_quote).some(sourceAmount => fundingAmountsEquivalent(amount, sourceAmount))));
}

export function isEligibleFundingInsightEvent(event = {}, claims = []) {
  const amount = canonicalFundingEventAmount(event, claims);
  const verifiedUndisclosed = !amount && claims.some((claim) => (event.claim_refs || []).includes(claim.claim_id)
    && claim.claim_type === "funding" && claim.verification_status === "accepted"
    && claim.qualifiers?.funding_amount_status === "not_disclosed"
    && /(?:完成|获得|获|筹集).{0,40}(?:融资|投资)|\b(?:raised|raises|closed|secured)\b/iu.test(claim.source_quote || ""));
  return event.event_type === "funding"
    && (!event.event_status || ["announced", "completed"].includes(event.event_status))
    && event.publication_status === "verified"
    && Boolean(event.display_title_zh)
    && !isWithdrawnFundingTitle(event.display_title_zh)
    && !isPendingFundingTitle(event.display_title_zh)
    && !fundingVehicleCapitalRaise(event, claims)
    && !fundingTrancheDisclosureNeedsReview(event, claims)
    && !fundingCombinedRoundsNeedReview(event, claims)
    && (Boolean(normalizeFundingAmount(amount).currency) || verifiedUndisclosed);
}

export function evidenceProblems(evidenceRefs = [], sourceById = new Map(), prefix = "evidence") {
  const problems = [];
  if (!Array.isArray(evidenceRefs) || !evidenceRefs.length) return [`${prefix}_missing`];
  for (const [index, evidence] of evidenceRefs.entries()) {
    const source = sourceById.get(evidence?.source_id);
    const quote = clean(evidence?.quote);
    if (!source) problems.push(`${prefix}_${index + 1}_source_unknown`);
    else if (!quote || !source.body_clean.includes(quote)) problems.push(`${prefix}_${index + 1}_quote_mismatch`);
  }
  return problems;
}

function exactInvestorEvidence(name = "", sources = []) {
  const investorName = clean(name);
  if (!investorName) return [];
  const escaped = investorName.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const relation = new RegExp(
    `(?:由|投资方|投资人).{0,220}${escaped}.{0,100}(?:领投|跟投|参投|共同投资|入股)|${escaped}.{0,120}(?:领投|跟投|参投|共同投资|入股)`,
    "iu",
  );
  for (const source of sources) {
    const body = String(source?.body_clean || "");
    let from = 0;
    while (from < body.length) {
      const index = body.indexOf(investorName, from);
      if (index < 0) break;
      const start = Math.max(
        body.lastIndexOf("。", index - 1),
        body.lastIndexOf("！", index - 1),
        body.lastIndexOf("？", index - 1),
        body.lastIndexOf("\n", index - 1),
      ) + 1;
      const ends = ["。", "！", "？", "\n"]
        .map((marker) => body.indexOf(marker, index + investorName.length))
        .filter((value) => value >= 0);
      const end = ends.length ? Math.min(...ends) + 1 : Math.min(body.length, index + investorName.length + 240);
      const quote = body.slice(start, end).trim();
      if (quote.length <= 500 && relation.test(quote)) {
        return [{ source_id: source.source_id, quote }];
      }
      from = index + investorName.length;
    }
  }
  return [];
}

export function ensureNamedCompanyEvidence(payload = {}, company = {}, sources = []) {
  if (!payload.company || payload.company.evidence_refs?.length) return payload;
  const names = [...new Set([payload.company.full_name, company.canonical_name]
    .map(clean)
    .filter(Boolean))];
  for (const source of sources) {
    const body = String(source?.body_clean || "");
    for (const name of names) {
      const index = body.indexOf(name);
      if (index < 0) continue;
      const start = Math.max(
        body.lastIndexOf("。", index - 1),
        body.lastIndexOf("！", index - 1),
        body.lastIndexOf("？", index - 1),
        body.lastIndexOf("\n", index - 1),
      ) + 1;
      const ends = ["。", "！", "？", "\n"]
        .map((marker) => body.indexOf(marker, index + name.length))
        .filter((value) => value >= 0);
      const end = ends.length ? Math.min(...ends) + 1 : Math.min(body.length, index + name.length + 240);
      const quote = body.slice(start, end).trim();
      if (quote && quote.length <= 500 && /(?:公司|企业|融资|机器人|人工智能|AI|模型|平台|产品)/iu.test(quote)) {
        payload.company.evidence_refs = [{ source_id: source.source_id, quote }];
        return payload;
      }
    }
  }
  return payload;
}

export function sanitizeResearchPayload(payload = {}, sources = []) {
  const sanitized = structuredClone(payload);
  const sourceById = new Map(sources.map((source) => [source.source_id, source]));
  const cleanRefs = (refs = []) => (Array.isArray(refs) ? refs : []).filter((evidence) => {
    const source = sourceById.get(evidence?.source_id);
    const quote = clean(evidence?.quote);
    return Boolean(source && quote && source.body_clean.includes(quote));
  });
  if (sanitized.company) {
    sanitized.company.evidence_refs = cleanRefs(sanitized.company.evidence_refs);
    sanitized.company.founders = (sanitized.company.founders || [])
      .map((item) => ({ ...item, evidence_refs: cleanRefs(item.evidence_refs) }))
      .filter((item) => isPersonFounder(item) && item.evidence_refs.length);
  }
  if (sanitized.financing) {
    sanitized.financing.evidence_refs = cleanRefs(sanitized.financing.evidence_refs);
    sanitized.financing.investors = (sanitized.financing.investors || [])
      .map((item) => {
        const evidenceRefs = cleanRefs(item.evidence_refs);
        return { ...item, evidence_refs: evidenceRefs.length ? evidenceRefs : exactInvestorEvidence(item.name, sources) };
      })
      .filter((item) => clean(item.name) && item.evidence_refs.length);
    sanitized.financing.other_round_investors = (sanitized.financing.other_round_investors || [])
      .map((item) => {
        const evidenceRefs = cleanRefs(item.evidence_refs);
        return { ...item, evidence_refs: evidenceRefs.length ? evidenceRefs : exactInvestorEvidence(item.name, sources) };
      })
      .filter((item) => clean(item.name) && item.evidence_refs.length);
  }
  sanitized.products = (sanitized.products || [])
    .map((item) => ({ ...item, evidence_refs: cleanRefs(item.evidence_refs) }))
    .filter((item) => clean(item.name) && clean(item.description) && item.evidence_refs.length);
  sanitized.customers = (sanitized.customers || [])
    .map((item) => ({ ...item, evidence_refs: cleanRefs(item.evidence_refs) }))
    .filter((item) => (
      clean(item.name)
      && item.evidence_refs.length
      && (!clean(item.use_case) || containsChinese(item.use_case))
    ));
  sanitized.comparisons = (sanitized.comparisons || [])
    .map((item) => ({ ...item, evidence_refs: cleanRefs(item.evidence_refs) }))
    .filter((item) => (
      clean(item.name)
      && clean(item.product || item.positioning || item.scenario)
      && item.evidence_refs.length
      && containsChinese([
        item.product || item.positioning,
        item.scenario,
        item.target_customer,
        item.core_difference,
      ].filter(Boolean).join(" "))
    ));
  sanitized.metrics = (sanitized.metrics || [])
    .map((item) => ({ ...item, evidence_refs: cleanRefs(item.evidence_refs) }))
    .filter((item) => clean(item.label) && containsChinese(item.label) && item.evidence_refs.length);
  sanitized.quotes = (sanitized.quotes || [])
    .map((item) => ({ ...item, evidence_refs: cleanRefs(item.evidence_refs) }))
    .filter((item) => clean(item.speaker) && clean(item.quote) && item.evidence_refs.length);
  if (sanitized.analysis) {
    for (const [field, allowed] of [
      ["use_case_ids", FUNDING_USE_CASE_IDS],
      ["industry_ids", FUNDING_INDUSTRY_IDS],
      ["target_user_ids", FUNDING_TARGET_USER_IDS],
    ]) {
      if (Array.isArray(sanitized.analysis[field])) {
        sanitized.analysis[field] = [...new Set(sanitized.analysis[field]
          .map(clean)
          .filter((value) => allowed.has(value)))];
      }
    }
    const marketCategory = clean(sanitized.analysis.market_category_id);
    const marketApplication = clean(sanitized.analysis.market_application_id);
    const applicationParent = FUNDING_MARKET_APPLICATION_PARENTS.get(marketApplication);
    if (marketCategory === "infrastructure_compute" && applicationParent) {
      sanitized.analysis.market_subcategory_id = applicationParent;
    } else if (marketCategory !== "infrastructure_compute") {
      sanitized.analysis.market_application_id = "";
    }
    if (marketCategory === "physical_ai") {
      sanitized.analysis.market_subcategory_id = "";
      sanitized.analysis.market_application_id = "";
    }
    const investorNames = new Set((sanitized.financing?.investors || [])
      .map((item) => clean(item.name).toLowerCase())
      .filter(Boolean));
    sanitized.analysis.investment_rationale = (sanitized.analysis.investment_rationale || [])
      .map((item) => ({ ...item, evidence_refs: cleanRefs(item.evidence_refs) }))
      .filter((item) => (
        investorNames.has(clean(item.institution).toLowerCase())
        && clean(item.speaker)
        && clean(item.speaker_role)
        && clean(item.rationale)
        && clean(item.quote)
        && item.evidence_refs.some((evidence) => clean(evidence.quote).includes(clean(item.quote)))
        && hasAttributedInvestorQuote(item, sourceById)
      ));
  }
  return sanitized;
}

export function ensureCanonicalFundingEvidence(payload = {}, bundle = {}, event = {}, sources = []) {
  payload.financing = payload.financing || {};
  const claimById = new Map((bundle.claims || []).map((claim) => [claim.claim_id, claim]));
  const currentRaw = new Map((bundle.rawDocuments || []).map(raw=>[raw.raw_id,raw]));
  const boundSources = sources.length ? sources : (payload.research_sources || []).filter(source=>{
    const raw=currentRaw.get(source.raw_id);
    return raw && raw.content_hash && raw.content_hash===source.content_hash
      && (event.source_refs || []).includes(raw.source_artifact_id);
  });
  const sourceByRawId = new Map(boundSources
    .filter((source) => source.raw_id)
    .map((source) => [source.raw_id, source]));
  for (const claimId of event.claim_refs || []) {
    const claim = claimById.get(claimId);
    const quote = clean(claim?.source_quote);
    const source = sourceByRawId.get(claim?.raw_id);
    if (
      claim?.claim_type === "funding"
      && claim?.verification_status === "accepted"
      && source
      && fundingClaimQuoteUsable(quote)
    ) {
      // The accepted V4 claim was extracted from this raw document and keeps
      // the authoritative source span even when later body normalization
      // changes punctuation or whitespace.
      const currentEvidence = (rows = []) => [...new Map([
        { source_id: source.source_id, quote }, ...rows,
      ].filter(item => item.source_id !== source.source_id || fundingClaimQuoteUsable(item.quote))
        .map(item => [item.source_id+'|'+item.quote, item])).values()];
      payload.financing.evidence_refs = currentEvidence(payload.financing.evidence_refs);
      for (const disclosure of payload.financing.disclosures || []) if (disclosure.event_id === event.event_id) {
        disclosure.evidence_refs = currentEvidence(disclosure.evidence_refs);
      }
      if (payload.company?.evidence_refs?.some(ref => ref.source_id === source.source_id && !fundingClaimQuoteUsable(ref.quote))) {
        payload.company.evidence_refs = currentEvidence(payload.company.evidence_refs);
      }
      break;
    }
  }
  const eventAmount = canonicalFundingEventAmount(event, bundle.claims || []);
  const eventNormalized = normalizeFundingAmount(eventAmount);
  if (eventNormalized.currency) {
    payload.financing.amount = eventAmount;
  } else {
    // No source-bounded current-round amount: do not accept a model's total,
    // valuation, registered capital or prior-round amount as current proceeds.
    payload.financing.amount = "未披露";
  }
  if (/^\d{4}-\d{2}-\d{2}/u.test(clean(event.event_time))) {
    payload.financing.announced_at = clean(event.event_time).slice(0, 10);
  }
  const canonicalRound = canonicalFundingEventRound(event, bundle.claims || []);
  // Missing disclosure is an explicit unknown, not a request to invent a round.
  // Keep a researched round when supplied; canonical disclosed rounds still win.
  if (!clean(payload.financing.round) && canonicalRound.code === "undisclosed") {
    payload.financing.round = "轮次未披露";
    payload.financing.round_original = "";
    payload.financing.round_code = "undisclosed";
  }
  if (!["other", "undisclosed"].includes(canonicalRound.code)) {
    payload.financing.round = canonicalRound.label;
    payload.financing.round_original = canonicalRound.label;
    payload.financing.round_code = canonicalRound.code;
    for (const disclosure of payload.financing.disclosures || []) if (disclosure.event_id === event.event_id) {
      disclosure.round_original = canonicalRound.label;
      disclosure.amount = payload.financing.amount;
    }
  }
  return payload;
}

export function referencedSourceIds(payload = {}) {
  const ids = new Set();
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value.source_id === "string" && value.source_id) ids.add(value.source_id);
    for (const item of Object.values(value)) visit(item);
  };
  visit(payload);
  return ids;
}

// Backing/participation alone does not establish a lead-investor role. This
// validates newly generated payloads; historical cards are not rewritten.
export function fundingInvestorLeadershipProblems(investors = []) {
  return (Array.isArray(investors) ? investors : []).some(investor => /领投|牵头|\b(?:co[- ]?)?lead\b/iu.test(clean(investor?.role))
    && !(Array.isArray(investor.evidence_refs) ? investor.evidence_refs : []).some(ref => /\b(?:co[- ]?led|led|lead(?:ing)? investor|lead investors)\b|领投|牵头/iu.test(clean(ref.quote))))
    ? ['funding_investor_lead_role_unsubstantiated'] : [];
}

export function researchPayloadProblems(payload = {}, sources = [], directionIds = []) {
  const problems = [];
  const sourceById = new Map(sources.map((source) => [source.source_id, source]));
  if (!clean(payload?.company?.full_name)) problems.push("company_full_name_missing");
  if (!clean(payload?.company?.summary)) problems.push("company_summary_missing");
  else if (!containsChinese(payload.company.summary)) problems.push("company_summary_not_chinese");
  problems.push(...evidenceProblems(payload?.company?.evidence_refs, sourceById, "company_evidence"));
  if (!clean(payload?.financing?.round)) problems.push("funding_round_missing");
  if (!clean(payload?.financing?.amount)) problems.push("funding_amount_missing");
  problems.push(...evidenceProblems(payload?.financing?.evidence_refs, sourceById, "financing_evidence"));
  if (!Array.isArray(payload?.financing?.investors) || !payload.financing.investors.length) {
    if (clean(payload?.financing?.investor_disclosure_status) !== "not_disclosed") {
      problems.push("investors_missing");
    }
  } else {
    for (const [index, investor] of payload.financing.investors.entries()) {
      if (!clean(investor?.name)) problems.push(`investor_${index + 1}_name_missing`);
      if (!clean(investor?.role) || !containsChinese(investor.role)) problems.push(`investor_${index + 1}_role_not_chinese`);
      problems.push(...evidenceProblems(investor?.evidence_refs, sourceById, `investor_${index + 1}_evidence`));
    }
    if (!partitionRoundInvestors(payload.financing.investors, payload.financing.round).current.length) {
      problems.push("current_round_investors_missing");
    }
  }
  problems.push(...fundingInvestorLeadershipProblems(payload?.financing?.investors));
  const roundAmount = normalizeFundingAmount(payload?.financing?.amount);
  const cumulativeAmount = normalizeFundingAmount(payload?.financing?.total_raised);
  if (roundAmount.status === "lower_bound" && cumulativeAmount.status === "exact"
    && roundAmount.currency === cumulativeAmount.currency
    && (cumulativeAmount.value < roundAmount.min_value
      || (cumulativeAmount.value === roundAmount.min_value
        && /\b(?:over|more than)\b|超过|超|逾|\+/iu.test(clean(payload?.financing?.amount))))) {
    problems.push("funding_cumulative_amount_below_round_lower_bound");
  }

  for (const [index, investor] of (payload?.financing?.other_round_investors || []).entries()) {
    if (!clean(investor?.name)) problems.push(`other_round_investor_${index + 1}_name_missing`);
    if (!clean(investor?.role) || !containsChinese(investor.role)) {
      problems.push(`other_round_investor_${index + 1}_role_not_chinese`);
    }
    problems.push(...evidenceProblems(
      investor?.evidence_refs,
      sourceById,
      `other_round_investor_${index + 1}_evidence`,
    ));
  }
  if (!Array.isArray(payload?.products) || !payload.products.length) {
    problems.push("products_missing");
  } else {
    for (const [index, product] of payload.products.entries()) {
      if (!clean(product?.name) || !clean(product?.description)) problems.push(`product_${index + 1}_incomplete`);
      else if (!containsChinese(product.description)) problems.push(`product_${index + 1}_description_not_chinese`);
      problems.push(...evidenceProblems(product?.evidence_refs, sourceById, `product_${index + 1}_evidence`));
    }
  }
  for (const [group, items] of [
    ["customer", payload?.customers],
    ["comparison", payload?.comparisons],
    ["metric", payload?.metrics],
  ]) {
    if (!Array.isArray(items)) problems.push(`${group}s_must_be_array`);
    for (const [index, item] of (items || []).entries()) {
      if (!clean(item?.name || item?.label)) problems.push(`${group}_${index + 1}_name_missing`);
      const narrative = group === "customer"
        ? item?.use_case
        : group === "comparison"
          ? `${item?.product || item?.positioning || ""}${item?.scenario || ""}${item?.target_customer || ""}${item?.core_difference || ""}`
          : item?.label;
      if (clean(narrative) && !containsChinese(narrative)) problems.push(`${group}_${index + 1}_narrative_not_chinese`);
      if (group === "comparison" && !clean(item?.product || item?.positioning) && !clean(item?.scenario)) {
        problems.push(`comparison_${index + 1}_specifics_missing`);
      }
      problems.push(...evidenceProblems(item?.evidence_refs, sourceById, `${group}_${index + 1}_evidence`));
    }
  }
  if (!Array.isArray(payload?.analysis?.investment_rationale)) {
    problems.push("investment_rationale_must_be_array");
  } else {
    const investorNames = new Set((payload?.financing?.investors || []).map((item) => clean(item.name).toLowerCase()));
    for (const [index, item] of payload.analysis.investment_rationale.entries()) {
      if (!clean(item?.institution) || !investorNames.has(clean(item.institution).toLowerCase())) {
        problems.push(`investment_rationale_${index + 1}_institution_not_in_round`);
      }
      if (!clean(item?.rationale) || !containsChinese(item.rationale)) {
        problems.push(`investment_rationale_${index + 1}_rationale_not_chinese`);
      }
      if (!clean(item?.quote)) problems.push(`investment_rationale_${index + 1}_quote_missing`);
      else if (!(item.evidence_refs || []).some((evidence) => clean(evidence.quote).includes(clean(item.quote)))) {
        problems.push(`investment_rationale_${index + 1}_quote_not_cited`);
      }
      if (!clean(item?.speaker)) problems.push(`investment_rationale_${index + 1}_speaker_missing`);
      if (!clean(item?.speaker_role)) problems.push(`investment_rationale_${index + 1}_speaker_role_missing`);
      if (clean(item?.speaker) && clean(item?.quote) && !hasAttributedInvestorQuote(item, sourceById)) {
        problems.push(`investment_rationale_${index + 1}_speaker_not_attributed`);
      }
      problems.push(...evidenceProblems(item?.evidence_refs, sourceById, `investment_rationale_${index + 1}_evidence`));
    }
  }
  if (!clean(payload?.analysis?.capital_judgment)) problems.push("capital_judgment_missing");
  else if (!containsChinese(payload.analysis.capital_judgment)) problems.push("capital_judgment_not_chinese");
  if (!clean(payload?.analysis?.product_form_id)) problems.push("product_form_id_missing");
  else if (!FUNDING_PRODUCT_FORM_IDS.has(clean(payload.analysis.product_form_id))) {
    problems.push("product_form_id_unknown");
  }
  if (!clean(payload?.analysis?.market_category_id)) problems.push("market_category_id_missing");
  else if (!FUNDING_MARKET_CATEGORY_IDS.has(clean(payload.analysis.market_category_id))) {
    problems.push("market_category_id_unknown");
  }
  if (payload?.analysis?.taxonomy_version !== "TAG-V4.1") problems.push("taxonomy_version_invalid");
  if (!FUNDING_MARKET_SUBCATEGORY_IDS.has(clean(payload?.analysis?.market_subcategory_id))) {
    problems.push("market_subcategory_id_unknown");
  }
  if (!FUNDING_MARKET_APPLICATION_IDS.has(clean(payload?.analysis?.market_application_id))) {
    problems.push("market_application_id_unknown");
  }
  if (clean(payload?.analysis?.market_category_id) !== "physical_ai" && !clean(payload?.analysis?.market_subcategory_id)) {
    problems.push("market_subcategory_id_missing");
  }
  if (clean(payload?.analysis?.market_category_id) === "infrastructure_compute" && !clean(payload?.analysis?.market_application_id)) {
    problems.push("market_application_id_missing");
  }
  problems.push(...marketHierarchyProblems(payload?.analysis));
  for (const [field, allowed] of [
    ["use_case_ids", FUNDING_USE_CASE_IDS],
    ["industry_ids", FUNDING_INDUSTRY_IDS],
    ["target_user_ids", FUNDING_TARGET_USER_IDS],
  ]) {
    const unknown = unknownListValues(payload?.analysis?.[field], allowed);
    if (unknown.length) problems.push(`${field}_${unknown[0] === "not_array" ? "missing" : "unknown"}`);
  }
  if (!payload?.analysis?.target_user_ids?.length) problems.push("target_user_ids_empty");
  if (!Array.isArray(payload?.analysis?.risks) || !payload.analysis.risks.length) problems.push("risks_missing");
  else if (payload.analysis.risks.some((risk) => !containsChinese(risk))) problems.push("risks_not_chinese");
  if (!containsChinese(payload?.analysis?.sector)) problems.push("sector_not_chinese");
  if (referencedSourceIds(payload).size < 2) problems.push("cited_research_sources_insufficient");
  if (payload?.analysis?.related_direction_id && !directionIds.includes(payload.analysis.related_direction_id)) {
    problems.push("related_direction_unknown");
  }
  return [...new Set(problems)];
}

export function fundingInsightProblems(card = {}) {
  const problems = [];
  if (card.schema_version !== FUNDING_INSIGHT_VERSION) problems.push("schema_version_invalid");
  if (!card.funding_insight_id) problems.push("funding_insight_id_missing");
  if (!card.triggered_by_event_id) problems.push("trigger_event_missing");
  if (!card.company?.entity_id || !card.company?.name) problems.push("company_entity_missing");
  if (!containsChinese(card.company?.summary)) problems.push("company_summary_not_chinese");
  if (!card.financing?.round || !card.financing?.amount) problems.push("financing_incomplete");
  const round = normalizeFundingRound(card.financing?.round_original || card.financing?.round);
  if (card.financing?.round_code !== round.code || card.financing?.round !== round.label) {
    problems.push("funding_round_not_normalized");
  }
  const normalizedAmount = normalizeFundingAmount(card.financing?.amount);
  if (card.financing?.amount_original !== card.financing?.amount) problems.push("funding_amount_original_mismatch");
  if (JSON.stringify(card.financing?.amount_normalized) !== JSON.stringify(normalizedAmount)) {
    problems.push("funding_amount_not_normalized");
  }
  const normalizedTotalRaised = normalizeFundingAmount(card.financing?.total_raised);
  if (card.financing?.total_raised_original !== clean(card.financing?.total_raised)) {
    problems.push("funding_total_raised_original_mismatch");
  }
  if (JSON.stringify(card.financing?.total_raised_normalized) !== JSON.stringify(normalizedTotalRaised)) {
    problems.push("funding_total_raised_not_normalized");
  }
  if (card.financing?.disclosure_status !== fundingDisclosureStatus(card.financing)) {
    problems.push("funding_disclosure_status_invalid");
  }
  if (!Array.isArray(card.financing?.investors) || !card.financing.investors.length) {
    if (card.financing?.investor_disclosure_status !== "not_disclosed") problems.push("investors_missing");
    if (!(card.financing?.risk_markers || []).includes("investors_missing")) {
      problems.push("investors_missing_risk_marker_missing");
    }
  } else if (
    card.financing?.investor_disclosure_status
    && card.financing.investor_disclosure_status !== "disclosed"
  ) {
    problems.push("investor_disclosure_status_invalid");
  }
  if ((card.financing?.investors || []).some((investor) => !investor.name || !investor.evidence_refs?.length)) {
    problems.push("investor_detail_incomplete");
  }
  if ((card.financing?.investors || []).some((investor) => !containsChinese(investor.role))) problems.push("investor_role_not_chinese");
  if (partitionRoundInvestors(card.financing?.investors || [], round).other.length) {
    problems.push("historical_investor_in_current_round");
  }
  if (!Array.isArray(card.financing?.other_round_investors)) problems.push("other_round_investors_missing");
  if (!Array.isArray(card.financing?.disclosures) || !card.financing.disclosures.length) problems.push("round_disclosures_missing");
  if (!Array.isArray(card.products) || !card.products.length) problems.push("products_missing");
  if ((card.products || []).some((product) => !product.name || !product.evidence_refs?.length)) problems.push("product_detail_incomplete");
  if ((card.products || []).some((product) => !containsChinese(product.description))) problems.push("product_description_not_chinese");
  if (!Array.isArray(card.research_sources) || card.research_sources.length < 2) problems.push("research_sources_insufficient");
  if (!Array.isArray(card.entity_links)) problems.push("entity_links_missing");
  if (!Array.isArray(card.funding_history)) problems.push("funding_history_missing");
  if (!card.analysis?.capital_judgment) problems.push("capital_judgment_missing");
  if (!containsChinese(card.analysis?.capital_judgment) || !containsChinese(card.analysis?.sector)) problems.push("analysis_not_chinese");
  if (card.analysis?.product_form_id && !FUNDING_PRODUCT_FORM_IDS.has(clean(card.analysis.product_form_id))) {
    problems.push("product_form_id_unknown");
  }
  if (card.analysis?.market_category_id && !FUNDING_MARKET_CATEGORY_IDS.has(clean(card.analysis.market_category_id))) {
    problems.push("market_category_id_unknown");
  }
  if (card.analysis?.taxonomy_version !== "TAG-V4.1") problems.push("taxonomy_version_invalid");
  if (!FUNDING_MARKET_SUBCATEGORY_IDS.has(clean(card.analysis?.market_subcategory_id))) problems.push("market_subcategory_id_unknown");
  if (!FUNDING_MARKET_APPLICATION_IDS.has(clean(card.analysis?.market_application_id))) problems.push("market_application_id_unknown");
  if (clean(card.analysis?.market_category_id) !== "physical_ai" && !clean(card.analysis?.market_subcategory_id)) {
    problems.push("market_subcategory_id_missing");
  }
  if (clean(card.analysis?.market_category_id) === "infrastructure_compute" && !clean(card.analysis?.market_application_id)) {
    problems.push("market_application_id_missing");
  }
  problems.push(...marketHierarchyProblems(card.analysis));
  for (const [field, allowed] of [
    ["use_case_ids", FUNDING_USE_CASE_IDS],
    ["industry_ids", FUNDING_INDUSTRY_IDS],
    ["target_user_ids", FUNDING_TARGET_USER_IDS],
  ]) {
    const unknown = unknownListValues(card.analysis?.[field], allowed);
    if (unknown.length) problems.push(`${field}_${unknown[0] === "not_array" ? "missing" : "unknown"}`);
  }
  if (!card.analysis?.target_user_ids?.length) problems.push("target_user_ids_empty");
  if (!Array.isArray(card.analysis?.investment_rationale)) problems.push("investment_rationale_missing");
  if ((card.analysis?.investment_rationale || []).some((item) => (
    !item.institution || !item.rationale || !item.quote || !item.evidence_refs?.length
  ))) problems.push("investment_rationale_incomplete");
  if (
    !card.analysis?.investment_thesis?.statement
    || !Array.isArray(card.analysis?.investment_thesis?.evidence_signals)
    || !Array.isArray(card.analysis?.investment_thesis?.risks)
    || !["disclosed", "not_disclosed"].includes(card.analysis?.investment_thesis?.institutional_rationale_status)
  ) problems.push("investment_thesis_incomplete");
  const customerStatus = card.customers?.length ? "verified_customers_found" : "no_verified_customer_found";
  if (
    card.customer_research?.status !== customerStatus
    || card.customer_research?.verified_customer_count !== (card.customers || []).length
  ) problems.push("customer_research_status_invalid");
  for (const key of ["products", "founders"]) {
    const coverage = card.entity_link_coverage?.[key];
    if (
      !coverage
      || !Number.isInteger(coverage.linked)
      || !Number.isInteger(coverage.total)
      || !Array.isArray(coverage.unresolved_names)
    ) problems.push(`${key}_entity_link_coverage_invalid`);
  }
  if (!Array.isArray(card.source_event_ids) || !card.source_event_ids.includes(card.triggered_by_event_id)) {
    problems.push("source_event_ids_invalid");
  }
  if (![
    "company_and_normalized_round",
    "reviewed_company_round_date_and_normalized_amount",
  ].includes(card.aggregation?.strategy)) problems.push("aggregation_contract_invalid");
  if ((card.analysis?.risks || []).some((risk) => !containsChinese(risk))) problems.push("risks_not_chinese");
  if (card.publication_status !== "auto_published") problems.push("publication_status_invalid");
  if (
    !card.auto_publish_gate?.passed
    || card.auto_publish_gate?.problems?.length
    || card.auto_publish_gate?.gate_version !== FUNDING_INSIGHT_GATE_VERSION
  ) problems.push("auto_publish_gate_invalid");
  return [...new Set(problems)];
}

export function verifiedFundingEventCardCoverageProblems(events = [], cards = [], queue = [], claims = []) {
  const coveredEventIds = new Set(
    cards
      .filter((card) => (
        fundingInsightProblems(card).length === 0
        && fundingEvidenceProofProblems(card).length === 0
      ))
      .flatMap((card) => card.source_event_ids || [card.triggered_by_event_id])
      .filter(Boolean),
  );
  for (const item of queue) {
    if (item.status === "deduplicated" && item.event_id) coveredEventIds.add(item.event_id);
  }
  return [...new Set(
    events
      .filter((event) => isEligibleFundingInsightEvent(event, claims))
      .map((event) => event.event_id)
      .filter(Boolean),
  )]
    .filter((eventId) => !coveredEventIds.has(eventId))
    .map((eventId) => `${eventId}:verified_funding_event_without_valid_card`);
}
