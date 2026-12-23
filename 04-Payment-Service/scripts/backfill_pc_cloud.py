"""One-off local network classification for existing, matched PC page views."""
from pathlib import Path
import os
import sqlite3
import argparse
from payment_service.pc_cloud import FILE, cloud_address
from payment_service.pc_network import network
from scripts.backfill_pc_agents import read_logs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if not FILE.is_file():
        raise SystemExit('Cloud ranges not installed')
    secret = os.environ['SECRET_KEY']
    if not secret:
        raise SystemExit('Missing key')
    def lookup(ip):
        result = network(ip, 'ZZ', secret) if cloud_address(ip) else None
        return result[1] if result else None
    tags = {tag for _,tag in read_logs(Path('/var/log/nginx'), lookup) if tag}
    uri = Path(os.environ['DATABASE_PATH']).resolve().as_uri()
    with sqlite3.connect(uri+('?mode=rw' if args.apply else '?mode=ro'), uri=True, timeout=10) as db:
        hits = [(i,) for i,t in db.execute('SELECT analytics_id,ip_tag FROM pc_page_network') if t in tags]
        if args.apply:
            db.executemany('INSERT OR IGNORE INTO pc_cloud_pages VALUES(?)', hits)
        print(dict(matched=len(hits),added=db.total_changes))


if __name__ == '__main__':
    main()
