import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const page = read("01-SiteV2/site/operations-console.html");
const script = read("01-SiteV2/site/assets/application-analytics.js");
const style = read("01-SiteV2/site/assets/application-analytics.css");

test("OPS owns analytics and the old entry redirects without a duplicate dashboard", () => {
  assert.match(page, /<h1>应用运营<\/h1>/);
  assert.match(page, /data-days="7"/);
  assert.match(page, /data-platform/);
  assert.match(page, /data-kpis/);
  assert.match(page, /data-trend-chart/);
  assert.match(page, /data-funnel/);
  assert.match(page, /meta name="robots" content="noindex,nofollow"/);
  assert.match(page, /data-tab="analytics"/);
  assert.match(page, /data-panel="analytics" data-application-analytics/);
  assert.match(page, /assets\/application-analytics\.js\?v=quality-20261223/);
  const analyticsStart = page.indexOf('data-panel="analytics"');
  const membershipStart = page.indexOf('data-panel="membership"');
  assert.ok(analyticsStart >= 0 && membershipStart > analyticsStart);
  assert.doesNotMatch(page.slice(analyticsStart, membershipStart), /data-auth|type="password"|data-exit/);
  const redirect = read("01-SiteV2/site/application-analytics.html");
  assert.match(redirect, /http-equiv="refresh" content="0;url=https:\/\/www\.zkdlj\.vip\/ops\/#analytics"/);
  assert.match(redirect, /需要管理员邮箱验证/);
  assert.doesNotMatch(redirect, /dc-sidebar|data-kpis/);
  for (const file of ["data-center.html", "trend-radar.html", "opportunity-map.html"]) {
    assert.doesNotMatch(read(`01-SiteV2/site/${file}`), /application-analytics\.html|运营统计/);
  }
});

test("dashboard uses the protected same-origin aggregate and renders required metrics", () => {
  assert.match(script, /\/ops\/analytics-api\/summary/);
  assert.match(script, /credentials: "same-origin"/);
  assert.match(script, /newRegistrations/);
  assert.match(script, /netRevenueCents/);
  assert.match(script, /registrationRate/);
  assert.match(script, /averageSessionSeconds/);
  assert.doesNotMatch(script, /localStorage|sessionStorage|Authorization|TOKEN_KEY|admin\/analytics/);
});

test("analytics page follows the approved typography table and responsive baseline", () => {
  assert.match(style, /font:\s*600 44px\/58px var\(--aa-serif\)/);
  assert.match(style, /font:\s*600 28px\/36px var\(--aa-mono\)/);
  assert.match(style, /@media \(max-width: 640px\)/);
  assert.match(style, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(style, /font-size:\s*\d+vw/);
  assert.doesNotMatch(style, /font-weight:\s*(7[1-9]\d|[89]\d\d)/);
});

test("client analytics projections do not collect direct identity fields", () => {
  const mini = read("02-Miniprogram/miniprogram/utils/analytics.js");
  for (const source of [mini]) {
    assert.doesNotMatch(source, /phone(Number)?\s*:/i);
    assert.doesNotMatch(source, /openId\s*:/i);
    assert.doesNotMatch(source, /unionId\s*:/i);
    assert.doesNotMatch(source, /remote_addr|X-Forwarded-For/);
  }
});

function dashboardHarness({ active = true } = {}) {
  const elements = new Map();
  const element = (key) => {
    if (!elements.has(key)) {
      const classes = new Set();
      elements.set(key, {
        hidden: false, disabled: false, textContent: "", innerHTML: "", dataset: {}, listeners: {},
        classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) },
        addEventListener(name, handler) { this.listeners[name] = handler; },
        setAttribute(name, value) { this[name] = value; },
      });
    }
    return elements.get(key);
  };
  const dashboard = element("root");
  if (active) dashboard.classList.add("is-active");
  const days = [1, 7, 30, 90].map((day) => { const button = element(`day-${day}`); button.dataset.days = String(day); return button; });
  dashboard.querySelector = element;
  dashboard.querySelectorAll = () => days;
  const requests = [], documentListeners = {};
  vm.runInNewContext(script, {
    document: { querySelector: () => dashboard, addEventListener(name, handler) { documentListeners[name] = handler; } },
    fetch(url, options) { return new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })); },
    Intl, AbortController, setTimeout, clearTimeout, URL, URLSearchParams,
  });
  return { element, dashboard, days, requests, documentListeners };
}

const production = (visitors = 12) => ({
  dataSource: "production", trackingSince: "2026-08-17T15:12:20Z", generatedAt: "2026-08-30T00:00:00Z",
  overview: { visitors, sessions: 5, pageViews: 20, newRegistrations: 2, paidOrders: 1, netRevenueCents: 3000 },
  trend: [], funnel: [], registrationFailures: [], platforms: [], topPages: [], topContent: [],
});
const respond = async (request, data = production(), ok = true) => {
  request.resolve({ ok, json: async () => data });
  await new Promise((resolve) => setImmediate(resolve));
};

test('PC channel report filters quality, generates tagged links and clears on logout', async () => {
  const app=dashboardHarness();
  app.element('[data-pc-basis]').value='channels';
  app.element('[data-pc-type]').value='all';
  const rows=[{source:'wechat',medium:'group',campaign:'season2',trafficType:'ordinary',visitors:3,sessions:4,pageViews:8,registrations:1}, {source:'unattributed',medium:'unattributed',trafficType:'suspected_automation',visitors:2,sessions:2,pageViews:80,registrations:0}];
  await respond(app.requests[0],{...production(),pcAcquisition:{signals:{uniform_sweep:80},countries:[
    {country:'CN',trafficType:'readers',uniqueIPs:2,visitors:2,sessions:3,pageViews:6},
    {country:'CN',trafficType:'all',uniqueIPs:1,visitors:2,sessions:3,pageViews:6},
    {country:'ZZ',trafficType:'all',uniqueIPs:0,unmatchedViews:2,visitors:1,sessions:1,pageViews:2},
    {country:'US',trafficType:'ordinary',uniqueIPs:1,visitors:1,sessions:1,pageViews:1}
  ],channels:rows,firstChannels:rows,daily:rows.map(r=>({...r,date:'2026-10-12'})),quality:[{key:'ai_crawler',pageViews:90},{key:'engaged',pageViews:3}],acquisition:[{key:'geo',visitors:4,registrations:1},{key:'seo',visitors:0,registrations:0}],acquisitionPlatforms:[{key:'geo',source:'chatgpt',visitors:4,registrations:1}]}});
  assert.match(app.element('[data-pc-quality]').innerHTML,/AI 爬虫/);
  assert.match(app.element('[data-pc-outcomes]').innerHTML,/GEO .*25.0%.*ChatGPT.*SEO .*—/);

  assert.match(app.element('[data-pc-channels]').innerHTML,/微信群|微信/);
  assert.match(app.element('[data-pc-channels]').innerHTML,/疑似自动化/);
  assert.match(app.element('[data-pc-countries]').innerHTML,/中国.*75.0%.*未识别.*—/);
  assert.match(app.element('[data-pc-quality]').innerHTML,/高可信访问.*AI 爬虫/);
  assert.match(app.element('[data-pc-signals]').textContent,/相同窗口批量访问 80/);
  app.element('[data-pc-type]').value='readers';
  app.element('[data-pc-type]').listeners.change();
  assert.match(app.element('[data-pc-countries]').innerHTML,/中国.*100.0%/);
  assert.doesNotMatch(app.element('[data-pc-channels]').innerHTML,/疑似自动化/);
  app.element('[data-pc-type]').value='ordinary';
  app.element('[data-pc-type]').listeners.change();
  assert.match(app.element('[data-pc-countries]').innerHTML,/美国.*100.0%/);
  assert.doesNotMatch(app.element('[data-pc-countries]').innerHTML,/中国/);
  assert.doesNotMatch(app.element('[data-pc-channels]').innerHTML,/疑似自动化/);
  const elements={campaign:{value:'season2'},channel:{value:'wechat:group'},path:{value:'/en/'}};
  const submit=()=>app.element('[data-channel-link-form]').listeners.submit({preventDefault(){},target:{elements}});
  submit();
  assert.equal(app.element('[data-channel-link-output]').textContent,'https://www.zkdlj.vip/en/?utm_source=wechat&utm_medium=group&utm_campaign=season2');
  elements.path.value='https://evil.example/';submit();
  assert.match(app.element('[data-channel-link-output]').textContent,/请填写/);
  app.documentListeners['operations:logout']();
  assert.equal(app.element('[data-pc-signals]').textContent,'');
  assert.equal(app.element('[data-pc-outcomes]').textContent,'');
  assert.equal(app.element('[data-pc-channels]').textContent,'');
  assert.equal(app.element('[data-pc-acquisition]').hidden,'');
});

test("analytics logout clears rendered data and discards late responses before a new session", async () => {
  const app = dashboardHarness();
  await respond(app.requests[0]);
  app.element("[data-refresh]").listeners.click();
  app.documentListeners["operations:logout"]();
  await respond(app.requests[1], production(99));
  assert.equal(app.element("[data-kpis]").innerHTML, "");
  assert.equal(app.element("[data-content]").hidden, true);
  app.element("[data-refresh]").listeners.click();
  assert.equal(app.requests.length, 2);
  app.documentListeners["operations:authenticated"]();
  await respond(app.requests[2], production(27));
  assert.match(app.element("[data-kpis]").innerHTML, /访客数.*27/);
});

test("embedded analytics loads through the console session and refresh/filter controls work", async () => {
  const app = dashboardHarness();
  assert.equal(app.requests.length, 1);
  assert.match(app.requests[0].url, /days=7&platform=all$/);
  assert.equal(app.requests[0].options.credentials, "same-origin");
  assert.equal(app.requests[0].options.headers, undefined);
  assert.equal(app.element("[data-content]").hidden, true);
  await respond(app.requests[0]);
  assert.equal(app.element("[data-content]").hidden, false);
  assert.equal(app.element("[data-skeleton]").hidden, true);
  assert.match(app.element("[data-kpis]").innerHTML, /访客数.*12/);
  assert.match(app.element("[data-top-content]").innerHTML, /当前周期暂无数据/);
  app.days[2].listeners.click();
  assert.match(app.requests[1].url, /days=30&platform=all$/);
  await respond(app.requests[1]);
  app.element("[data-platform]").listeners.change({ target: { value: "pc" } });
  assert.match(app.requests[2].url, /days=30&platform=pc$/);
  await respond(app.requests[2]);
  app.element("[data-refresh]").listeners.click();
  await respond(app.requests[3]);
  assert.equal(app.element("[data-refresh]").disabled, false);
});

test("analytics is lazy off-tab and ignores stale responses after a quick filter change", async () => {
  const app = dashboardHarness({ active: false });
  assert.equal(app.requests.length, 0);
  app.dashboard.listeners["analytics:open"]();
  app.dashboard.listeners["analytics:open"]();
  assert.equal(app.requests.length, 1);
  app.days[0].listeners.click();
  await respond(app.requests[1], production(99));
  await respond(app.requests[0], production(1));
  assert.match(app.element("[data-kpis]").innerHTML, /访客数.*99/);
  assert.equal(app.element("[data-content]").hidden, false);
});

test("failed or non-production data stays visibly unavailable and can be retried", async () => {
  const app = dashboardHarness();
  await respond(app.requests[0], { error: { message: "private server error" } }, false);
  assert.equal(app.element("[data-content]").hidden, true);
  assert.equal(app.element("[data-status]").classList.contains("is-error"), true);
  assert.match(app.element("[data-status]").textContent, /刷新重试/);
  assert.doesNotMatch(app.element("[data-status]").textContent, /private/);
  app.element("[data-refresh]").listeners.click();
  await respond(app.requests[1], { ...production(), dataSource: "demo" });
  assert.equal(app.element("[data-content]").hidden, true);
  app.element("[data-refresh]").listeners.click();
  await respond(app.requests[2], production(0));
  assert.equal(app.element("[data-content]").hidden, false);
  assert.equal(app.element("[data-status]").classList.contains("is-error"), false);
});
