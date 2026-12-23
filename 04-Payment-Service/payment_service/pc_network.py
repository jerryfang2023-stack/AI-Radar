"""PC network measurements. Only the local reverse proxy supplies these fields."""
import hmac
import ipaddress
import re


def network(address, country, secret):
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return None
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if not ip.is_global or ip.is_multicast:
        return None
    if not re.fullmatch('[A-Z]{2}', country or ''):
        country = 'ZZ'
    # Separate this digest from authentication / phone identifiers.
    key = secret if isinstance(secret, bytes) else secret.encode()
    return country, hmac.digest(key, b'wavesight-pc-ip-v1:' + ip.packed, 'sha256')[:16]
