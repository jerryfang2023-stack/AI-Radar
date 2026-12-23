import sqlite3
from test_app import client, analytics_event
from payment_service.pc_network import network
from scripts.backfill_pc_network import reconcile


def test_pc_country_server_owned_and_deduplicated(client):
    def send(i, ip, country, ua='Mozilla', peer='127.0.0.1'):
        event = analytics_event(platform='pc', eventId=f'network-event-{i}', sessionId=f'network-session-{i}',
                                properties={'country':'FR','uniqueIPs':100})
        headers = {'User-Agent':ua, 'X-Real-IP':ip, 'X-WaveSight-Country':country, 'X-Forwarded-For':'1.1.1.1'}
        assert client.post('/api/v1/analytics/events', json=event, headers=headers,
                           environ_overrides={'REMOTE_ADDR':peer}).status_code == 200
    send(1,'8.8.8.8','US')
    send(1,'1.1.1.1','AU')
    send(2,'::ffff:8.8.8.8','US','GPTBot')
    send(3,'2400:3200::1','CN')
    send(4,'8.8.4.4','US',peer='8.8.8.8')
    send(5,'127.0.0.1','GB')
    rows = client.get('/api/v1/analytics/summary?platform=pc').get_json()['pcAcquisition']['countries']
    lookup = {(r['country'],r['trafficType']):r for r in rows}
    usa = lookup['US','all']
    assert usa['uniqueIPs'] == usa['visitors'] == 1 and usa['pageViews'] == usa['sessions'] == 2
    assert lookup['US','ai_crawler']['pageViews'] == lookup['US','ordinary']['pageViews'] == 1
    assert lookup['CN','all']['uniqueIPs'] == 1
    assert lookup['ZZ','all']['unmatchedViews'] == 2
    assert sum(r['pageViews'] for r in rows if r['trafficType']=='all') == 5
    assert 'ip_tag' not in str(rows) and '8.8.8.8' not in str(rows) and 'FR' not in str(rows)
    assert client.get('/api/v1/analytics/summary?platform=miniprogram').get_json()['pcAcquisition'] is None


def test_private_ip_and_unrecognized_country():
    assert not network('broken','CN','k') and not network('::1','GB','k')
    assert network('8.8.8.8','us-invalid','k')[0]=='ZZ'
    assert network('8.8.8.8','US','k')[1] != network('8.8.8.8','US','other')[1]


def test_history_rejects_collisions_and_replay():
    db=sqlite3.connect(':memory:')
    db.executescript("""CREATE TABLE analytics_events(id INTEGER PRIMARY KEY,platform,event_name,received_at,page_path);
        CREATE TABLE pc_page_network(analytics_id INTEGER PRIMARY KEY,country_code,ip_tag);""")
    for path in ['/a','/b','/b','/c','/d']:
        db.execute("INSERT INTO analytics_events VALUES(NULL,'pc','page_view',datetime(100,'unixepoch'),?)",(path,))
    logs=[((100,p),network('8.8.8.8','US','k')) for p in ['/a','/b','/c','/c']]
    assert reconcile(db,logs,101)==dict(eligible=5,matched=1,inserted=0)
    assert reconcile(db,logs,101,True)['inserted']==1
    assert reconcile(db,logs,101,True)['inserted']==0
    assert db.execute('SELECT analytics_id,country_code FROM pc_page_network').fetchall()==[(1,'US')]
