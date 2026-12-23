(() => {
  const root = document.querySelector("[data-application-analytics]");
  if (!root) return;
  const API_URL = "/ops/analytics-api/summary";
  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const state = { days: 7, platform: "all", started: false, requestId: 0 };
  let loggedOut = false, activeController = null;
  let pcAcquisition = null;
  const number = (value) => new Intl.NumberFormat("zh-CN").format(Number(value || 0));
  const currency = (value) => new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", maximumFractionDigits: 0 }).format(Number(value || 0) / 100);
  const percent = (value) => `${(Number(value || 0) * 100).toFixed(1)}%`;
  const duration = (seconds) => seconds >= 60 ? `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒` : `${Math.round(seconds || 0)}秒`;
  const escapeHtml = (value = "") => String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));

  function setLoading(loading) {
    $("[data-skeleton]").hidden = !loading;
    $("[data-content]").hidden = loading;
    $("[data-refresh]").disabled = loading;
    if (loading) {
      $("[data-status]").textContent = "正在读取运营数据…";
      $("[data-status]").classList.remove("is-error");
      $("[data-active-now]").textContent = "—";
      $("[data-tracking-since]").textContent = "正在连接";
      $("[data-generated-at]").textContent = "";
    }
  }
  function showError(message) {
    setLoading(false);
    $("[data-content]").hidden = true;
    $("[data-tracking-since]").textContent = "连接失败";
    const status = $("[data-status]");
    status.textContent = message;
    status.classList.add("is-error");
  }
  function renderKpis(data) {
    const value = data.overview;
    const items = [
      ["访客数", number(value.visitors), data.pcAcquisition ? "原始去重，含自动化访问" : "周期内去重访客"],
      ["会话数", number(value.sessions), "30 分钟无操作切分"],
      ["页面浏览", number(value.pageViews), `跳出率 ${percent(value.bounceRate)}`],
      ["新注册", number(value.newRegistrations), `注册转化 ${percent(value.registrationRate)}`],
      ["付费订单", number(value.paidOrders), `付费转化 ${percent(value.paymentRate)}`],
      ["净收入", currency(value.netRevenueCents), `退款 ${currency(value.refundAmountCents)}`],
      ["平均会话", duration(value.averageSessionSeconds), "反映访问深度"],
      ["近 30 分钟", number(value.activeVisitors30m), "当前活跃访客"],
    ];
    $("[data-kpis]").innerHTML = items.map(([label, amount, note]) => `<article class="aa-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(amount)}</strong><small>${escapeHtml(note)}</small></article>`).join("");
    $("[data-active-now]").textContent = number(value.activeVisitors30m);
  }
  function points(values, width, height, padding, maximum) {
    const max = Math.max(1, maximum || 0);
    const step = values.length > 1 ? (width - padding * 2) / (values.length - 1) : 0;
    return values.map((value, index) => `${padding + index * step},${height - padding - (value / max) * (height - padding * 2)}`).join(" ");
  }
  function renderTrend(data) {
    const rows = data.trend || [];
    if (!rows.length) { $("[data-trend-chart]").innerHTML = '<p class="aa-empty">当前周期暂无数据，监测接入后会自动更新。</p>'; return; }
    const width = 760, height = 220, padding = 28;
    const maximum = Math.max(1, ...rows.flatMap((item) => [item.visitors, item.pageViews]));
    const labels = rows.filter((_, index) => index === 0 || index === rows.length - 1 || index % Math.max(1, Math.ceil(rows.length / 5)) === 0);
    const labelHtml = labels.map((row) => {
      const index = rows.indexOf(row);
      const x = padding + (rows.length > 1 ? index * (width - padding * 2) / (rows.length - 1) : 0);
      return `<text class="aa-chart-label" x="${x}" y="214" text-anchor="middle">${escapeHtml(row.date.slice(5))}</text>`;
    }).join("");
    $("[data-trend-chart]").innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="每日访客与页面浏览趋势"><line class="aa-chart-grid" x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}"/><line class="aa-chart-grid" x1="${padding}" y1="${padding}" x2="${width - padding}" y2="${padding}"/><polyline class="aa-chart-line" points="${points(rows.map((item) => item.visitors), width, height, padding, maximum)}"/><polyline class="aa-chart-line views" points="${points(rows.map((item) => item.pageViews), width, height, padding, maximum)}"/>${labelHtml}</svg><div class="aa-chart-legend"><span><i></i>访客</span><span><i class="views"></i>页面浏览</span></div>`;
  }
  function renderFunnel(data) {
    const funnel = data.funnel || [];
    const base = Math.max(1, funnel[0]?.count || 0);
    $("[data-funnel]").innerHTML = funnel.map((item) => `<div class="aa-funnel-row"><span>${escapeHtml(item.label)}</span><div class="aa-funnel-bar"><i style="width:${Math.max(0, Math.min(100, item.count / base * 100))}%"></i></div><small>${number(item.count)}</small></div>`).join("") || '<p class="aa-empty">当前周期暂无漏斗数据。</p>';
    const failures = data.registrationFailures || [];
    $("[data-registration-failures]").innerHTML = failures.length
      ? `<h3>失败原因</h3>${failures.map((item) => `<div><span>${escapeHtml(item.label)}</span><small>${number(item.count)} 次 · ${number(item.visitors)} 人</small></div>`).join("")}`
      : '<p class="aa-empty compact">当前周期无注册失败。</p>';
  }
  function renderTable(selector, rows, content = false) {
    $(selector).innerHTML = rows.length ? rows.map((item) => `<div class="aa-table-row"><strong title="${escapeHtml(content ? item.title : item.page)}">${escapeHtml(content ? item.title : item.page)}</strong><span>${number(item.views)} 次</span><span>${number(item.visitors)} 人</span></div>`).join("") : '<p class="aa-empty">当前周期暂无数据，监测接入后会自动更新。</p>';
  }
  function renderPlatforms(data) {
    const labels = { miniprogram: "小程序", pc: "PC 融资站" };
    $("[data-platforms]").innerHTML = (data.platforms || []).map((item) => `<article class="aa-platform"><span>${labels[item.platform] || item.platform}</span><strong>${number(item.visitors)} 位访客</strong></article>`).join("");
  }
  const sources = {wechat:'微信',xiaohongshu:'小红书',partner:'合作伙伴',internal:'内部',unattributed:'来源未知',other:'其他外部网站',google:'Google',baidu:'百度',bing:'Bing',chatgpt:'ChatGPT',perplexity:'Perplexity',deepseek:'DeepSeek',gemini:'Gemini',copilot:'Copilot',doubao:'豆包',kimi:'Kimi',qwen:'通义千问'};
  const media = {group:'社群',official_account:'公众号',moments:'朋友圈',social:'社交内容',referral:'推荐',test:'测试',organic_search:'自然搜索',ai_referral:'AI 引荐',other_referral:'外部引荐',campaign:'推广',unattributed:'未识别'};
  const types = {engaged:'高可信访问',ordinary:'普通候选',search_crawler:'搜索引擎爬虫',ai_crawler:'AI 爬虫',suspected_automation:'疑似自动化',internal:'内部测试'};
  function renderOutcomes(report) {
    const labels = {seo:'SEO · 自然搜索', geo:'GEO · AI 引荐'};
    const row = (label, r) => `<tr><td>${escapeHtml(label)}</td><td>${number(r.visitors)}</td><td>${number(r.sessions)}</td><td>${number(r.pageViews)}</td><td>${number(r.registrations)}</td><td>${r.visitors ? percent(r.registrations / r.visitors) : '—'}</td></tr>`;
    const groups = (report.acquisition || []).map(total => {
      const platforms = (report.acquisitionPlatforms || []).filter(r => r.key === total.key);
      return `<tbody>${row(labels[total.key], total)}${platforms.map(r => row(sources[r.source] || r.source, r)).join('')}</tbody>`;
    });
    $('[data-pc-outcomes]').innerHTML = groups.length
      ? `<table><thead><tr><th>渠道 / 平台</th><th>访客</th><th>会话</th><th>浏览</th><th>新注册</th><th>注册率</th></tr></thead>${groups.join('')}</table>`
      : '<p class="aa-empty">当前周期暂无获客数据。</p>';
  }
  const countryNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['zh-CN'], {type:'region'}) : null;
  function renderCountries(rows) {
    const target = $('[data-pc-countries]');
    if (!target) return;
    if (!rows.length) {
      target.innerHTML = '<p class="aa-empty">当前筛选暂无地区数据。</p>';
      return;
    }
    const views = rows.reduce((n,row) => n + row.pageViews, 0);
    const body = rows.map(row => {
      const code = /^[A-Z]{2}$/.test(row.country) ? row.country : 'ZZ';
      const name = code === 'ZZ' ? '未识别' : countryNames?.of(code) || code;
      const percent = views ? (100 * row.pageViews / views).toFixed(1) : '0.0';
      const ips = row.unmatchedViews === row.pageViews ? '—' : number(row.uniqueIPs);
      return '<tr><td>' + escapeHtml(name) + '</td><td>' + ips + '</td><td>' + number(row.visitors)
        + '</td><td>' + number(row.sessions) + '</td><td>' + number(row.pageViews)
        + '</td><td><span class="ip-share"><i style="width:' + percent + '%"></i></span>' + percent + '%</td></tr>';
    });
    target.innerHTML = '<table><thead><tr><th>国家 / 地区</th><th>独立 IP</th><th>访客</th><th>会话</th><th>浏览</th><th>浏览占比</th></tr></thead><tbody>' + body.join('') + '</tbody></table>';
  }
  function renderChannels() {
    const panel = $('[data-pc-acquisition]');
    if (!panel) return;
    panel.hidden = !pcAcquisition;
    if (!pcAcquisition) return;
    const selected = $('[data-pc-type]').value;
    const visible = rows => (rows || []).filter(r => selected === 'all' || r.trafficType === selected || (selected === 'readers' && ['ordinary','engaged'].includes(r.trafficType)));
    $('[data-pc-quality]').innerHTML = [...(pcAcquisition.quality || [])].sort((a,b) => Number(b.key === 'engaged') - Number(a.key === 'engaged')).map(r =>
      `<article class="aa-platform"><span>${escapeHtml(types[r.key] || r.key)}</span><strong>${number(r.pageViews)} 浏览</strong><small>${number(r.visitors)} 访客 · ${number(r.sessions)} 会话</small></article>`
    ).join('');
    $('[data-pc-internal]').textContent = pcAcquisition.internal ? `本期内部测试 ${number(pcAcquisition.internal.pageViews)} 次浏览。` : '';
    const evidence = pcAcquisition.signals;
    const reasons = {agent:'自动化标记',rapid:'高频翻页',rotating_scan:'高速跨页扫描',uniform_sweep:'相同窗口批量访问',catalog_sweep:'分散遍历目录'};
    $('[data-pc-signals]').textContent = evidence
      ? '疑似自动化（浏览次数）  ' + Object.entries(reasons).map(([key,label]) => label + ' ' + number(evidence[key] || 0)).join(' · ')
        + '。另有 ' + number(evidence.cloud || 0) + ' 次浏览来自已知云网络，可能与各组重合。'
      : '';
    renderOutcomes(pcAcquisition);
    renderCountries((pcAcquisition.countries || []).filter(row => row.trafficType === selected));
    const table = (rows, daily=false) => rows.length ? `<div style="overflow-x:auto"><table style="width:100%;text-align:left;white-space:nowrap"><thead><tr>${daily?'<th>日期</th>':''}<th>渠道 / 活动</th><th>分组</th><th>访客</th><th>会话</th><th>浏览</th><th>新注册</th></tr></thead><tbody>${rows.map(r => `<tr>${daily?`<td>${escapeHtml(r.date)}</td>`:''}<td>${escapeHtml(r.source==='other' && r.referralHost ? r.referralHost : (sources[r.source]||r.source))} / ${escapeHtml(media[r.medium]||r.medium)}${r.campaign?`<br><small>${escapeHtml(r.campaign)}</small>`:''}</td><td>${escapeHtml(types[r.trafficType]||r.trafficType)}</td><td>${number(r.visitors)}</td><td>${number(r.sessions)}</td><td>${number(r.pageViews)}</td><td>${number(r.registrations)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="aa-empty">当前筛选暂无访问记录。</p>';
    $('[data-pc-channels]').innerHTML = table(visible(pcAcquisition[$('[data-pc-basis]').value]));
    $('[data-pc-daily]').innerHTML = table(visible(pcAcquisition.daily).sort((a,b)=>b.date.localeCompare(a.date)),true);
  }
  $('[data-pc-basis]')?.addEventListener('change',renderChannels);
  $('[data-pc-type]')?.addEventListener('change',renderChannels);
  $('[data-channel-link-form]')?.addEventListener('submit',event => {
    event.preventDefault();
    const form=event.target, output=$('[data-channel-link-output]');
    try {
      const campaign=form.elements.campaign.value.trim().toLowerCase();
      if (!/^[a-z][a-z0-9_-]{0,47}$/.test(campaign) || /\d{7}/.test(campaign)) throw Error();
      const url=new URL(form.elements.path.value,'https://www.zkdlj.vip/');
      if(url.origin!=='https://www.zkdlj.vip' || url.username || url.password || url.search || url.hash || /^\/(?:ops|api)(?:\/|$)/.test(url.pathname)) throw Error();
      const [source,medium]=form.elements.channel.value.split(':');
      url.search=new URLSearchParams({utm_source:source,utm_medium:medium,utm_campaign:campaign}).toString();
      output.textContent=url.href;
    } catch { output.textContent='请填写有效活动标记和公开站内路径，不包含查询参数或个人信息。'; }
  });
  function render(data) {
    pcAcquisition = data.pcAcquisition || null;
    renderChannels();
    renderKpis(data);
    renderTrend(data);
    renderFunnel(data);
    renderTable("[data-top-pages]", data.topPages || []);
    renderTable("[data-top-content]", data.topContent || [], true);
    renderPlatforms(data);
    const trackingSince = data.trackingSince
      ? new Date(data.trackingSince).toLocaleString("zh-CN", { hour12: false })
      : "正式统计起点未配置";
    $("[data-tracking-since]").textContent = `自 ${trackingSince} 起`;
    $("[data-generated-at]").textContent = `更新于 ${new Date(data.generatedAt).toLocaleString("zh-CN", { hour12: false })}`;
    $("[data-status]").textContent = "";
    $("[data-status]").classList.remove("is-error");
    setLoading(false);
    $("[data-content]").hidden = false;
  }
  async function load() {
    if (loggedOut) return;
    state.started = true;
    const requestId = ++state.requestId;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    try {
      const url = `${API_URL}?days=${state.days}&platform=${encodeURIComponent(state.platform)}`;
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      const payload = await response.json().catch(() => ({}));
      if (requestId !== state.requestId) return;
      if (!response.ok) throw new Error(payload.error?.message || "数据读取失败");
      if (payload.dataSource !== "production" || !payload.trackingSince) throw new Error("真实数据口径尚未启用");
      render(payload);
    } catch (error) {
      if (requestId !== state.requestId) return;
      showError(error.name === "AbortError" ? "读取超时，请点击刷新重试。" : "运营数据暂时无法读取，请点击刷新重试。");
    } finally {
      clearTimeout(timeout);
    }
  }
  $$('[data-days]').forEach((button) => button.addEventListener("click", () => {
    state.days = Number(button.dataset.days);
    $$('[data-days]').forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    load();
  }));
  $("[data-platform]").addEventListener("change", (event) => { state.platform = event.target.value; load(); });
  $("[data-refresh]").addEventListener("click", load);
  root.addEventListener("analytics:open", () => { if (!state.started) load(); });
  function clearSession() {
    pcAcquisition = null;
    $('[data-pc-acquisition]')?.setAttribute('hidden','');
    for (const name of ['pc-quality','pc-signals','pc-outcomes','pc-internal','pc-countries','pc-channels','pc-daily','channel-link-output']) if ($('[data-'+name+']')) $('[data-'+name+']').textContent='';
    state.requestId += 1; state.started = false;
    activeController?.abort(); activeController = null;
    for (const name of ["kpis", "trend-chart", "funnel", "registration-failures", "top-pages", "top-content", "platforms"]) $("[data-" + name + "]").innerHTML = "";
    $("[data-content]").hidden = true;
    $("[data-skeleton]").hidden = true;
    $("[data-refresh]").disabled = false;
    $("[data-active-now]").textContent = "—";
    $("[data-generated-at]").textContent = "";
    $("[data-tracking-since]").textContent = "";
    $("[data-status]").textContent = "登录后可查看";
  }
  document.addEventListener("operations:logout", () => { loggedOut = true; clearSession(); });
  document.addEventListener("operations:authenticated", () => { loggedOut = false; clearSession(); if (root.classList.contains("is-active")) load(); });
  if (root.classList.contains("is-active")) load();
})();
