import json
import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from payment_service.pc_analytics import acquisition_summary
from payment_service.pc_cloud import cloud_address
from payment_service.unified_account import iso
from test_app import client, pc_login


def view(i, **overrides):
    fields = dict(trafficSource='unattributed', attributionEvidence='none', language='en', viewport='1280x1200')
    fields.update(overrides.pop('props', {}))
    return dict(dict(visitor_id=f'visitor-{i}', session_id=f'session-{i}', event_id=f'client:{i}', user_id=None,
                     ip_tag=f'network-{i%20}', country_code='CN', history_class=None, platform='pc',
                     page_path=f'/investors/profile/{i}/', event_name='page_view',
                     occurred_at='2026-12-20T08:00:00Z', properties_json=json.dumps(fields)), **overrides)


def test_same_window_requires_breadth_diversity_and_no_engagement():
    for rows in ([view(i) for i in range(79)], [view(i, ip_tag='shared') for i in range(80)],
                 [view(i, page_path='/companies/profile/popular/') for i in range(90)]):
        assert not acquisition_summary(rows)['signals'].get('uniform_sweep')
    rows = [view(i) for i in range(80)]
    rows += [view(81, props=dict(trafficSource='bing', attributionEvidence='referrer', trafficMedium='organic_search')),
             view(82, history_class='ai_crawler'), view(83, history_class='search_crawler'),
             view(84, user_id=10), view(85), view(85, event_name='page_leave', props=dict(durationMs=12345)),
             view(86), view(86, session_id='again')]
    report = acquisition_summary(rows)
    assert report['signals']['uniform_sweep'] == 80
    assert report['acquisition'][0]['pageViews'] == 1
    assert [q['pageViews'] for q in report['quality']] == [5, 1, 1, 80, 0]
    assert 'network-' not in json.dumps(report)


def test_mixed_windows_need_a_coordinated_archive_sweep():
    rows = [view(i, props=dict(viewport=f'{1000+i}x860')) for i in range(80)]
    assert acquisition_summary(rows)['signals']['catalog_sweep'] == 80
    rows[-1]['page_path'] = rows[-2]['page_path']
    assert not acquisition_summary(rows)['signals'].get('catalog_sweep')


def test_engagement_and_readers_are_deduplicated():
    rows = [view(1), view(1, session_id='next'), view(1, session_id='next', event_name='search_submitted'),
            view(1, session_id='next', event_name='page_leave', props=dict(durationMs=14000))]
    report = acquisition_summary(rows)
    assert [q['pageViews'] for q in report['quality']] == [1, 0, 0, 0, 1]
    combined = next(r for r in report['countries'] if r['trafficType']=='readers')
    assert combined['visitors'] == combined['uniqueIPs'] == 1
    assert combined['pageViews'] == 2


@pytest.mark.parametrize('step,networks,cloud,expected', [(2,3,False,12),(2,1,True,12),(6,3,True,0),(2,1,False,0)])
def test_network_alone_is_inconclusive(step, networks, cloud, expected):
    rows = [view(i, visitor_id='one', session_id='one', cloud_network=cloud, ip_tag=str(i%networks),
                 occurred_at=iso(datetime(2026,12,20,tzinfo=timezone.utc)+timedelta(seconds=i*step))) for i in range(12)]
    assert acquisition_summary(rows)['signals'].get('rotating_scan',0) == expected


def test_offline_ranges(tmp_path):
    path = tmp_path / 'test.json'
    assert not cloud_address('invalid', path)
    path.write_text('{"4":[1,3]}')
    assert cloud_address('::ffff:0.0.0.2', path)
    assert not cloud_address('0.0.0.3', path)
    assert not cloud_address('0.0.0.2', tmp_path / 'missing')


@pytest.mark.parametrize('amount,age', [(30, 0),(120,90)])
def test_distinct_limit_preserves_repeat_reads_and_expires(client, amount, age):
    pc_login(client)
    prefix = '/api/v1/content/funding/'
    assert client.get(prefix+'round-a').status_code == 200
    with sqlite3.connect(client.application.config['DATABASE_PATH']) as db:
        uid = db.execute('SELECT user_id FROM content_access_events').fetchone()[0]
        db.executemany("""INSERT INTO content_access_events
            (user_id,resource_type,resource_id,decision,reason,ip_hash,created_at)
            VALUES(?,'funding',?,'ALLOW','ENTITLED','previous',?)""",
            [(uid,str(i),iso(datetime.now(timezone.utc)-timedelta(seconds=age))) for i in range(amount-1)])
    assert client.get(prefix+'round-a').status_code == 200
    response = client.get(prefix+'round-b',headers={'X-Real-IP':'192.0.2.5'})
    assert response.status_code == 429
    assert 0 < int(response.headers['Retry-After']) <= 600
    assert 'no-store' in response.headers['Cache-Control']
    other = client.application.test_client()
    pc_login(other, value='second@example.com')
    assert other.get(prefix+'round-b').status_code == 200
    with sqlite3.connect(client.application.config['DATABASE_PATH']) as db:
        db.execute("UPDATE content_access_events SET created_at='2020-01-01T00:00:00+00:00'")
    assert client.get(prefix+'round-b').status_code == 200
