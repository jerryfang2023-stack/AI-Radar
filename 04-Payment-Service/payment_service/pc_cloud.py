"""Optional offline network evidence. No visitor address is sent to a provider."""
from bisect import bisect_right
from functools import lru_cache
from ipaddress import ip_address, ip_network, collapse_addresses
from pathlib import Path
import json
import time

FILE = Path('/usr/local/share/wavesight/cloud-ranges.json')


@lru_cache(maxsize=1)
def index(path, bucket):
    try:
        if time.time() - path.stat().st_mtime > 21 * 86400:
            return {}
        return {int(key): values for key, values in json.loads(path.read_bytes()).items()}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def cloud_address(address, path=FILE):
    try:
        ip = ip_address(address)
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        bounds = index(path, int(time.monotonic()//900)).get(ip.version, [])
        return bool(bisect_right(bounds, int(ip)) % 2)
    except (TypeError, ValueError):
        return False


def refresh():
    import os
    import tempfile
    import urllib.request
    def fetch(url):
        with urllib.request.urlopen(url, timeout=30) as response:
            return json.loads(response.read(10000000))
    aws = fetch('https://ip-ranges.amazonaws.com/ip-ranges.json')
    google = fetch('https://www.gstatic.com/ipranges/cloud.json')
    if min(len(aws['prefixes']), len(aws['ipv6_prefixes']), len(google['prefixes'])) < 100:
        raise ValueError('Incomplete cloud address file')
    nets = [ip_network(x['ip_prefix']) for x in aws['prefixes']]
    nets.extend(ip_network(x['ipv6_prefix']) for x in aws['ipv6_prefixes'])
    nets.extend(ip_network(x.get('ipv4Prefix') or x['ipv6Prefix']) for x in google['prefixes'])
    if any(not net.is_global or net.prefixlen < 8 for net in nets):
        raise ValueError('Invalid cloud prefix')
    result = {}
    for version in (4, 6):
        ranges = collapse_addresses(n for n in nets if n.version == version)
        result[version] = [v for n in ranges for v in (int(n.network_address), int(n.broadcast_address)+1)]
        if len(result[version]) < 100:
            raise ValueError('Missing network ranges')
    with tempfile.NamedTemporaryFile(dir=FILE.parent, delete=False, mode='w') as f:
        json.dump(result, f)
    os.chmod(f.name, 0o644)
    os.replace(f.name, FILE)
    print('Cloud ranges refreshed', {k:len(v)//2 for k,v in result.items()})


if __name__ == '__main__':
    refresh()
