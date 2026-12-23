"""Match historical PC page views on the server. Dry run unless --apply."""
import argparse
import gzip
import re
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

from payment_service.pc_analytics import agent_class

LOG = re.compile(r'^\S+ .*?\[([^]]+)\] "POST /api/v1/analytics/events [^"]+" 200 \S+ "([^"]*)" "([^"]*)"')


def read_logs(directory, network_lookup=None):
    for path in directory.glob("access.log*"):
        if not path.is_file():
            continue
        opener = gzip.open if path.suffix == ".gz" else open
        with opener(path, "rt", errors="replace") as stream:
            for line in stream:
                if "analytics/events" not in line:
                    continue
                match = LOG.match(line)
                if not match:
                    continue
                stamp, ref, ua = match.groups()
                try:
                    url = urlsplit(ref)
                    when = datetime.strptime(stamp, "%d/%b/%Y:%H:%M:%S %z")
                except ValueError:
                    continue
                if url.hostname == "www.zkdlj.vip":
                    value = network_lookup(line.split(' ', 1)[0]) if network_lookup else agent_class(ua)
                    yield (int(when.timestamp()), url.path), value


def reconcile(conn, logs, before, apply=False):
    # Count ordinary requests too. Only accept one page and one POST in the same second.
    requests = defaultdict(list)
    for key, label in logs:
        requests[key].append(label)
    if not requests:
        return {}, 0
    start = min(k[0] for k in requests) - 2
    declared = set()
    candidates = defaultdict(list)
    for event, stamp, path, label in conn.execute(
        """SELECT id,received_at,page_path,json_extract(properties_json,'$.agentClass')
           FROM analytics_events
           WHERE platform='pc' AND event_name='page_view'
           AND unixepoch(received_at)>=? AND unixepoch(received_at)<?""", (start, before)):
        key = (int(datetime.fromisoformat(stamp).timestamp()), (path or '').split('?')[0].split('#')[0])
        candidates[key].append(event)
        if label == 'declared_crawler':
            declared.add(event)
    updates = [(ids[0], requests[key][0]) for key, ids in candidates.items()
               if key in requests and len(ids) == len(requests[key]) == 1 and requests[key][0]]
    # Nginx timestamps the response, not the insert. Only refine existing bot labels
    # if the delayed request and page have exactly one possible counterpart each.
    for (ts, path), ids in candidates.items():
        if len(ids) != 1 or ids[0] not in declared or (ts, path) in requests:
            continue
        later = [(ts + offset, path) for offset in (1, 2) if (ts + offset, path) in requests]
        if len(later) != 1:
            continue
        key = later[0]
        if key[0] >= before or len(requests[key]) != 1 or requests[key][0] not in ('ai_crawler', 'search_crawler'):
            continue
        if sum(len(candidates.get((key[0] - offset, path), ())) for offset in range(3)) == 1:
            updates.append((ids[0], requests[key][0]))
    changed = 0
    if apply:
        with conn:
            changed = conn.executemany(
                "INSERT OR IGNORE INTO pc_agent_history(analytics_id,agent_class) VALUES(?,?)", updates).rowcount
    return dict(Counter(label for _, label in updates)), changed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", required=True, type=Path)
    parser.add_argument("--logs", type=Path, default=Path("/var/log/nginx"))
    parser.add_argument("--before", required=True, type=int, help="UTC release cutoff in Unix seconds")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    db = sqlite3.connect(args.db.resolve().as_uri() + ("?mode=rw" if args.apply else "?mode=ro"), uri=True)
    try:
        matched, inserted = reconcile(db, read_logs(args.logs), args.before, args.apply)
        print({"matched": matched, "inserted": inserted})
    finally:
        db.close()
