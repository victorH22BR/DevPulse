import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services.url_safety import UnsafeTarget, resolve_public_target


@pytest.mark.parametrize(
    "url",
    [
        "ftp://example.com/file",
        "http://localhost/admin",
        "http://sub.localhost/admin",
        "http://127.0.0.1/",
        "http://[::1]/",
        "http://[fc00::1]/",
        "http://[fe80::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://10.0.0.2/",
        "http://169.254.169.254/latest/meta-data/",
        "https://user:pass@example.com/",
    ],
)
def test_rejects_non_http_local_or_credential_urls(url):
    with pytest.raises(UnsafeTarget):
        asyncio.run(resolve_public_target(url))


def test_public_dns_is_resolved_to_an_ip_pinned_for_request(monkeypatch):
    loop = SimpleNamespace(
        getaddrinfo=AsyncMock(return_value=[(2, 1, 6, "", ("93.184.216.34", 443))])
    )
    monkeypatch.setattr("app.services.url_safety.asyncio.get_running_loop", lambda: loop)

    target = asyncio.run(resolve_public_target("https://example.com/status"))

    assert target.hostname == "example.com"
    assert target.ip_address == "93.184.216.34"
    loop.getaddrinfo.assert_awaited_once()


def test_rejects_mixed_public_and_private_dns_answers(monkeypatch):
    loop = SimpleNamespace(
        getaddrinfo=AsyncMock(
            return_value=[
                (2, 1, 6, "", ("93.184.216.34", 443)),
                (2, 1, 6, "", ("10.0.0.8", 443)),
            ]
        )
    )
    monkeypatch.setattr("app.services.url_safety.asyncio.get_running_loop", lambda: loop)

    with pytest.raises(UnsafeTarget, match="non-public"):
        asyncio.run(resolve_public_target("https://mixed.example/status"))
