"""PC acquisition aggregates. No raw identities, IPs or user agents in output/storage."""
import json
import re
from collections import defaultdict, Counter
from payment_service.pc_quality import READERS, coordinated_visits, field, has_engagement, rotating_scan
from datetime import datetime, timedelta, timezone

TAG = re.compile(r'^[a-z][a-z0-9_-]{0,47}$', re.I)
SOURCES = {'wechat','xiaohongshu','partner','internal','google','bing','baidu','chatgpt','perplexity','copilot','gemini','deepseek','doubao','kimi','qwen','unattributed','other'}


def tag(value, fallback=''):
    value = str(value or '').lower()
    return value if TAG.fullmatch(value) and not re.search(r'\d{7}', value) else fallback


SEARCH_SOURCES = {'google', 'bing', 'baidu'}
AI_SOURCES = {'chatgpt', 'perplexity', 'copilot', 'gemini', 'deepseek', 'doubao', 'kimi', 'qwen'}
GROUPS = ('ordinary', 'search_crawler', 'ai_crawler', 'suspected_automation', 'engaged')
SEARCH_BOT = re.compile(
    r'\b(?:googlebot|googleother|bingbot|bingpreview|baiduspider|sogou(?:\s+web)?\s+spider|'
    r'360spider|yisouspider|yandex(?:bot|renderresourcesbot)|duckduckbot|applebot|slurp)\b', re.I)
AI_BOT = re.compile(
    r'\b(?:meta-webindexer|meta-externalagent|meta-externalfetcher|gptbot|oai-searchbot|chatgpt-user|'
    r'claudebot|claude-web|claude-searchbot|claude-user|anthropic-ai|perplexitybot|perplexity-user|'
    r'exasearchbot|youbot|deepseekbot|bytespider|amazonbot)\b', re.I)


def agent_class(ua):
    """Operational UA families only. The declaration does not verify ownership."""
    if AI_BOT.search(ua):
        return 'ai_crawler'
    if SEARCH_BOT.search(ua):
        return 'search_crawler'
    if re.search(r'bot\b|crawler|spider|indexer|headless|playwright|puppeteer|selenium|python-requests|curl/', ua, re.I):
        return 'automation'
    return None


def acquisition_channel(props):
    source = props.get('trafficSource')
    if props.get('attributionEvidence') not in ('referrer', 'utm_source'):
        return None
    if props.get('trafficMedium') == 'organic_search' and source in SEARCH_SOURCES:
        return 'seo'
    if props.get('trafficMedium') == 'ai_referral' and source in AI_SOURCES:
        return 'geo'
    return None


def sanitize(properties, user_agent='', server=False):
    result = dict(properties)
    for key in ('ip', 'ipTag', 'ipAddress', 'countryCode', 'country', 'uniqueIPs'):
        result.pop(key, None)
    for key in ('trafficSource', 'trafficMedium', 'trafficCampaign', 'firstSource', 'firstMedium', 'firstCampaign'):
        if key in result:
            result[key] = tag(result[key])
    for key in ('trafficSource','firstSource'):
        if key in result and result[key] not in SOURCES:
            result[key] = 'unattributed'
    for key in ('attributionEvidence', 'firstEvidence'):
        if key in result and result[key] not in ('utm_source', 'referrer', 'none'):
            result[key] = 'none'
    for key in ('referralHost', 'firstReferralHost'):
        value = str(result.get(key) or '')
        result[key] = value.lower() if re.fullmatch(r'[a-zA-Z0-9.-]{1,120}', value) else ''
    for key in ('landingPath',):
        if key in result:
            path = str(result[key]).split('?', 1)[0].split('#', 1)[0]
            result[key] = path[:160] if path.startswith('/') and not path.startswith('//') else '/'
    # A user-agent declaration is evidence, not verified crawler ownership.
    result.pop('agentClass', None)
    result.pop('serverVerified', None)
    label = agent_class(user_agent)
    if label:
        result['agentClass'] = label
    return result


def classified_sessions(rows, signals=None):
    records = []
    sessions = defaultdict(list)
    for row in rows:
        if row['platform'] == 'pc':
            sessions[(row['visitor_id'], row['session_id'])].append(row)
    for identity, events in sessions.items():
        # Both consumers query in chronological order, with database ID as tie-breaker.
        pages = [r for r in events if r['event_name'] == 'page_view']
        if not pages:
            continue
        data = []
        for row in events:
            try:
                props = json.loads(row['properties_json'] or '{}')
            except (ValueError, TypeError):
                props = {}
            data.append(props if isinstance(props, dict) else {})
        props = data[events.index(pages[0])]
        labels = {r['history_class'] or p.get('agentClass') for r, p in zip(events, data)}
        times = [datetime.fromisoformat(r['occurred_at'].replace('Z', '+00:00')).timestamp() for r in pages]
        # Require both rapid repetition and breadth; a lone bounce is ordinary/unconfirmed.
        rapid = False
        left = 0
        for right, stamp in enumerate(times):
            while stamp - times[left] > 60:
                left += 1
            if right-left+1 >= 30 and len({r['page_path'] for r in pages[left:right+1]}) >= 20:
                rapid = True
                break
        reason = None
        if props.get('trafficSource') == 'internal' and props.get('trafficMedium') == 'test':
            kind = 'internal'
        elif 'ai_crawler' in labels:
            kind = 'ai_crawler'
        elif 'search_crawler' in labels:
            kind = 'search_crawler'
        elif rapid or labels.intersection(('automation', 'declared_crawler')) or any(p.get('automationHint') is True for p in data):
            kind = 'suspected_automation'
            reason = 'rapid' if rapid else 'agent'
        elif rotating_scan(pages, times):
            kind, reason = 'suspected_automation', 'rotating_scan'
        elif has_engagement(events, data, times):
            kind = 'engaged'
        else:
            kind = 'ordinary'
        records.append((identity, events, pages, props, kind, reason))
    flagged = coordinated_visits(records)
    for identity, events, pages, props, kind, reason in records:
        if identity in flagged:
            kind, reason = 'suspected_automation', flagged[identity]
        if signals is not None:
            if reason:
                signals[reason] += len(pages)
            signals['cloud'] += sum(bool(field(page,'cloud_network')) for page in pages)
        yield identity, events, pages, props, kind


def new_registration(event, seen):
    if (event['event_name'] == 'registration_success' and str(event['event_id']).startswith('server:')
            and event['user_id'] is not None and event['user_id'] not in seen):
        seen.add(event['user_id'])
        return True
    return False


def acquisition_summary(rows):
    acquisition, platforms = {}, {}
    countries = {}
    channels, first_channels, daily, quality = {}, {}, {}, {}
    conversions = set()
    signals = Counter()

    def item(mapping, key, fields):
        return mapping.setdefault(key, {**fields, '_visitors':set(), '_sessions':set(), '_registrations':set(), 'pageViews':0})

    def count(target, visitor, session, views=0, registered=None):
        target['_visitors'].add(visitor)
        target['_sessions'].add(session)
        target['pageViews'] += views
        if registered is not None:
            target['_registrations'].add(registered)

    def channel(props, first=False):
        return (tag(props.get('firstSource' if first else 'trafficSource'), 'unattributed'),
                tag(props.get('firstMedium' if first else 'trafficMedium'), 'unattributed'),
                tag(props.get('firstCampaign' if first else 'trafficCampaign')), str(props.get('firstReferralHost' if first else 'referralHost') or ''))

    for key in GROUPS:
        item(quality, key, {'key': key})
    for key in ('seo', 'geo'):
        item(acquisition, key, {'key': key})
    for identity, events, pages, props, kind in classified_sessions(rows, signals):
        source, medium, campaign, host = channel(props)
        first_source, first_medium, first_campaign, first_host = channel(props, True)
        visitor, session = identity
        c = item(channels, (source,medium,campaign,host,kind), {'source':source,'medium':medium,'campaign':campaign,'referralHost':host,'trafficType':kind})
        f = item(first_channels, (first_source,first_medium,first_campaign,first_host,kind), {'source':first_source,'medium':first_medium,'campaign':first_campaign,'referralHost':first_host,'trafficType':kind})
        q = item(quality, kind, {'key':kind})
        targets = [c, f, q]
        key = acquisition_channel(props) if kind in READERS else None
        if key:
            targets.extend((acquisition[key], item(platforms, (key, source), {'key': key, 'source': source})))
        for target in targets:
            count(target, visitor, identity, len(pages))
        for page in pages:
            # All groups must be de-duplicated independently, not summed.
            code = page['country_code'] or 'ZZ'
            for group in (('all', kind, 'readers') if kind in READERS else ('all', kind)):
                region = item(countries, (code, group), {'country':code, 'trafficType':group})
                count(region, visitor, identity, 1)
                ips = region.setdefault('_ips', set())
                if page['ip_tag']:
                    ips.add(page['ip_tag'])
                else:
                    region['unmatchedViews'] = region.get('unmatchedViews', 0) + 1
            day = datetime.fromisoformat(page['occurred_at'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=8))).date().isoformat()
            d = item(daily, (day,source,medium,campaign,host,kind), {'date':day,'source':source,'medium':medium,'campaign':campaign,'referralHost':host,'trafficType':kind})
            count(d,visitor,identity,1)
        for event in events:
            if new_registration(event, conversions):
                for target in targets:
                    target['_registrations'].add(event['user_id'])
                day = datetime.fromisoformat(event['occurred_at'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=8))).date().isoformat()
                d = item(daily, (day,source,medium,campaign,host,kind), {'date':day,'source':source,'medium':medium,'campaign':campaign,'referralHost':host,'trafficType':kind})
                count(d,visitor,identity,registered=event['user_id'])

    def finish(mapping):
        return sorted([dict({k:v for k,v in r.items() if not k.startswith('_')}, visitors=len(r['_visitors']), sessions=len(r['_sessions']), registrations=len(r['_registrations'])) for r in mapping.values()], key=lambda r:(-r['visitors'],str(r)))
    for region in countries.values():
        region['uniqueIPs'] = len(region['_ips'])
    groups = {row['key']: row for row in finish(quality)}
    return {
        'version': 'PC-ACQUISITION-3', 'signals':dict(signals), 'channels': finish(channels),
        'countries': sorted(({k:v for k,v in r.items() if k != 'registrations'} for r in finish(countries)),
                            key=lambda r: (-r['uniqueIPs'], -r['pageViews'], r['country'])),
        'firstChannels': finish(first_channels), 'daily': finish(daily),
        'quality': [groups[key] for key in GROUPS],
        'internal': groups.get('internal'), 'attributedRegistrations': len(conversions),
        'acquisition': sorted(finish(acquisition), key=lambda row: row['key'], reverse=True),
        'acquisitionPlatforms': finish(platforms),
    }
