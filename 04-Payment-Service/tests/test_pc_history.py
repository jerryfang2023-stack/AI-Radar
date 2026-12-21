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
        cutoff = int(now.timestamp()) + 2
        assert reconcile(db, read_logs(tmp_path), cutoff)[1] == 0
        assert reconcile(db, read_logs(tmp_path), cutoff, True)[1] == 2
        assert reconcile(db, read_logs(tmp_path), cutoff, True)[1] == 0
        assert before == list(db.execute('SELECT * FROM analytics_events ORDER BY id'))
        start = now - timedelta(days=1)
        growth = traffic_summary(db, start, now + timedelta(minutes=1), start.isoformat())
        assert growth['totals']['searchSessions'] == 1
    report = client.get('/api/v1/analytics/summary?platform=pc').get_json()['pcAcquisition']
    assert [r['sessions'] for r in report['quality']] == [1,1,1,0]
    assert report['acquisition'][0]['sessions'] == 1
