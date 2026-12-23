import sqlite3
from datetime import datetime, timezone, timedelta

from test_app import analytics_event, client
from scripts.backfill_pc_agents import read_logs, reconcile
from payment_service.search_growth import traffic_summary


def test_log_backfill_is_conservative_and_idempotent(client, tmp_path):
    seo = dict(trafficSource='bing', trafficMedium='organic_search', attributionEvidence='referrer')
    for index in range(3):
        event = analytics_event(platform='pc', eventId=f'event-hist-{index}', page=f'/item{index}',
                                sessionId=f'pc-session-{index}', properties=seo)
        assert client.post('/api/v1/analytics/events', json=event).status_code == 200
    with sqlite3.connect(client.application.config['DATABASE_PATH']) as db:
        db.row_factory = sqlite3.Row
        now = datetime.now(timezone.utc)
        before = list(db.execute('SELECT * FROM analytics_events ORDER BY id'))

        def line(i, agent):
            stamp = datetime.fromisoformat(before[i]['received_at']).strftime('%d/%b/%Y:%H:%M:%S %z')
            return f'test - - [{stamp}] "POST /api/v1/analytics/events HTTP/2.0" 200 12 "https://www.zkdlj.vip/item{i}" "{agent}"'
        (tmp_path/'access.log').write_text(chr(10).join([line(0,'meta-webindexer/1.1'),
            line(1,'GPTBot'),line(1,'Mozilla'),line(2,'Baiduspider-render/2.0')]))
        cutoff = int(now.timestamp()) + 3
        assert reconcile(db, read_logs(tmp_path), cutoff)[1] == 0
        assert reconcile(db, read_logs(tmp_path), cutoff, True)[1] == 2
        assert reconcile(db, read_logs(tmp_path), cutoff, True)[1] == 0
        assert before == list(db.execute('SELECT * FROM analytics_events ORDER BY id'))
        start = now - timedelta(days=1)
        growth = traffic_summary(db, start, now + timedelta(minutes=1), start.isoformat())
        assert growth['totals']['searchSessions'] == 1
    report = client.get('/api/v1/analytics/summary?platform=pc').get_json()['pcAcquisition']
    assert [r['sessions'] for r in report['quality']] == [1,1,1,0,0]
    assert report['acquisition'][0]['sessions'] == 1


def test_delayed_log_requires_prior_bot_evidence_and_no_competing_requests():
    db = sqlite3.connect(':memory:')
    db.execute('CREATE TABLE analytics_events (id,received_at,page_path,properties_json,platform,event_name)')
    stamp = datetime.now(timezone.utc)
    ts = int(stamp.timestamp())
    paths = ['/single', '/ordinary', '/collision', '/collision', '/multiple']
    for i, path in enumerate(paths):
        props = '{}' if path == '/ordinary' else '{"agentClass":"declared_crawler"}'
        db.execute("INSERT INTO analytics_events VALUES(?,?,?,?,'pc','page_view')", (i, stamp.isoformat(), path, props))
    logs = [((ts+2, path), 'search_crawler') for path in set(paths)]
    logs.append(((ts+1, '/multiple'), 'ai_crawler'))
    assert reconcile(db, logs, ts+3) == ({'search_crawler': 1}, 0)
