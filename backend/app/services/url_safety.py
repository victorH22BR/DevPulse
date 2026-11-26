import asyncio
import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urlsplit


class UnsafeTarget(ValueError):
    """The requested destination is not a public HTTP endpoint."""


@dataclass(frozen=True)
class SafeTarget:
    url: str
    hostname: str
    port: int
    ip_address: str
    scheme: str


async def resolve_public_target(url: str) -> SafeTarget:
    try:
        parsed = urlsplit(url)
    except ValueError as exc:
        raise UnsafeTarget("Malformed URL") from exc
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"}:
        raise UnsafeTarget("Only HTTP and HTTPS URLs are allowed")
    if parsed.username is not None or parsed.password is not None:
        raise UnsafeTarget("URLs with embedded credentials are not allowed")
    if not parsed.hostname:
        raise UnsafeTarget("A hostname is required")
    hostname = parsed.hostname.rstrip(".").lower()
    if hostname in {"localhost", "localhost.localdomain"} or hostname.endswith(".localhost"):
        raise UnsafeTarget("Local hostnames are not allowed")
    try:
        port = parsed.port or (443 if scheme == "https" else 80)
    except ValueError as exc:
        raise UnsafeTarget("Invalid port") from exc
    if not 1 <= port <= 65535:
        raise UnsafeTarget("Invalid port")

    try:
        literal = ipaddress.ip_address(hostname)
        addresses = [literal]
    except ValueError:
        try:
            hostname = hostname.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise UnsafeTarget("Invalid hostname") from exc
        try:
            records = await asyncio.wait_for(
                asyncio.get_running_loop().getaddrinfo(hostname, port, type=socket.SOCK_STREAM),
                timeout=3,
            )
        except (OSError, UnicodeError, TimeoutError) as exc:
            raise UnsafeTarget("Hostname could not be resolved") from exc
        addresses = list({ipaddress.ip_address(record[4][0]) for record in records})
    if not addresses:
        raise UnsafeTarget("Hostname has no addresses")
    # Reject mixed public/private DNS answers too. A single unsafe answer must
    # not be left to resolver selection or become exploitable after a rebinding.
    if any(not address.is_global for address in addresses):
        raise UnsafeTarget("Private, local, reserved, and non-public addresses are not allowed")
    return SafeTarget(url, hostname, port, str(addresses[0]), scheme)
