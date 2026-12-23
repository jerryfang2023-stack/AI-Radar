"""Conservative, report-only classification. Never used to decide content access."""
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from statistics import median

LOCAL = timezone(timedelta(hours=8))
ARCHIVE = re.compile(r'^/(?:en/)?(companies|investors|people|funding|sectors|topics)/[^?#]+')
ACTIONS = {'public_cta_click', 'search_submitted', 'favorite_add', 'follow_add'}
READERS = {'ordinary', 'engaged'}


def field(row, name):
    return row[name] if name in row.keys() else None


def has_engagement(events, data, times):
    # Visible time alone, a background tab or automatic content_view is not enough.
    action = False
    duration = 0
    for event, props in zip(events, data):
        if event['event_id'] and event['event_id'].startswith('server:') and event['user_id']:
            return True
        if event['event_name'] in ACTIONS:
            action = True
        ms = props.get('durationMs')
        if event['event_name'] == 'page_leave' and type(ms) in (int, float) and 0 < ms <= 1800000:
            duration += ms
    distinct = len({r['page_path'] for r in events if r['event_name']=='page_view'})
    gaps = [b-a for a,b in zip(times,times[1:])]
    return (action and (duration >= 10000 or (distinct >= 2 and times[-1]-times[0] >= 10))) or (
        distinct >= 3 and duration >= 30000 and sum(5 <= gap <= 600 for gap in gaps) >= 2)


def rotating_scan(pages, times):
    if len(pages) < 12 or len({p['page_path'] for p in pages}) < 10:
        return False
    networks = {field(r,'ip_tag') for r in pages} - {None}
    if len(networks) < 3 and not any(field(r,'cloud_network') for r in pages):
        return False
    gaps = [b-a for a,b in zip(times,times[1:])]
    return median(gaps) <= 3 and sum(t < 5 for t in gaps) >= len(gaps) * .65


def eligible_cohort(events, pages, props):
    # Exclude attributable, returning, signed-in, interactive or unlocated sessions.
    if len(pages) != 1 or any(r['event_name'] not in ('page_view','content_view','app_launch')
                              or r['user_id'] for r in events):
        return None
    page = pages[0]
    if (not field(page,'ip_tag') or field(page,'referrer') or props.get('trafficSource') != 'unattributed'
            or props.get('attributionEvidence') != 'none' or props.get('firstSource') not in ('unattributed',None)):
        return None
    path = (page['page_path'] or '').split('?',1)[0].split('#',1)[0]
    section = ARCHIVE.match(path)
    viewport, language = props.get('viewport'), props.get('language')
    if (not section or not isinstance(viewport,str) or not isinstance(language,str)
            or not re.fullmatch(r'\d{2,5}x\d{2,5}',viewport) or not language):
        return None
    day = datetime.fromisoformat(page['occurred_at'].replace('Z','+00:00')).astimezone(LOCAL).date()
    return (day, field(page,'country_code'),language), section[1], viewport, path, field(page,'ip_tag')


def coordinated_visits(records):
    fixed, varied = defaultdict(list), defaultdict(list)
    returning = set()
    seen = set()
    for (visitor, _), _, _, _, _, _ in records:
        if visitor in seen:
            returning.add(visitor)
        seen.add(visitor)
    for identity, events, pages, props, kind, reason in records:
        if kind != 'ordinary' or identity[0] in returning:
            continue
        item = eligible_cohort(events, pages, props)
        if item:
            base, section, size, path, ip = item
            fixed[base,size].append((identity,path,ip,size))
            varied[base,section].append((identity,path,ip,size))
    flags = {}
    for groups, pattern in ((fixed,'uniform_sweep'), (varied,'catalog_sweep')):
        for group in groups.values():
            n = len(group)
            if n < 80 or len({r[2] for r in group}) < 20:
                continue
            breadth = len({r[1] for r in group}) / n
            if pattern == 'uniform_sweep':
                if breadth < .85:
                    continue
            elif breadth < .99 or len({r[3] for r in group}) < n*.90:
                continue
            for identity, *_ in group:
                flags.setdefault(identity, pattern)
    return flags
