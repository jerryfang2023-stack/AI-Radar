"""Match PC page reports to retained local logs, never exporting addresses."""
import argparse
import os
import sqlite3
from collections import defaultdict
from pathlib import Path
from scripts.backfill_pc_agents import read_logs
from payment_service.pc_network import network


def reconcile(conn, logs, before, apply=False):
    requests = defaultdict(list)
    for key, value in logs:
        if key[0] < before:
            requests[key].append(value)
    if not requests:
        return dict(eligible=0, matched=0, inserted=0)
    events = defaultdict(list)
    rows = conn.execute("""SELECT id, unixepoch(received_at), page_path FROM analytics_events
        WHERE platform='pc' AND event_name='page_view'
        AND unixepoch(received_at) BETWEEN ? AND ?""", (min(t for t, _ in requests), before - 1))
    for row_id, received, page in rows:
        key = (received, (page or '').split('?')[0].split('#')[0])
        events[key].append(row_id)
    inserts = []
    for key, ids in events.items():
        matches = requests.get(key, [])
        if len(ids) == len(matches) == 1 and matches[0]:
            inserts.append((ids[0], *matches[0]))
    inserted = 0
    if apply:
        with conn:
            inserted = conn.executemany(
                'INSERT OR IGNORE INTO pc_page_network(analytics_id,country_code,ip_tag) VALUES(?,?,?)',
                inserts).rowcount
    return dict(eligible=sum(map(len, events.values())), matched=len(inserts), inserted=inserted)


if __name__ == '__main__':
    import maxminddb  # System maintenance tool only, outside the application venv.
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--before', type=int, required=True)
    p.add_argument('--logs', type=Path, default=Path('/var/log/nginx'))
    p.add_argument('--mmdb', default='/usr/local/share/wavesight/user-country.mmdb')
    p.add_argument('--apply', action='store_true')
    args = p.parse_args()
    db = Path(os.environ['DATABASE_PATH']).resolve().as_uri()
    secret = os.environ['SECRET_KEY']
    assert secret
    with maxminddb.open_database(args.mmdb) as reader:
        def lookup(ip):
            try:
                code = (reader.get(ip) or {}).get('country', {}).get('iso_code')
            except ValueError:
                return None
            return network(ip, code, secret)

        with sqlite3.connect(db + ('?mode=rw' if args.apply else '?mode=ro'), uri=True, timeout=10) as conn:
            print(reconcile(conn, read_logs(args.logs, lookup), args.before, args.apply))
