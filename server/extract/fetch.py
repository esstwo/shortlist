"""Fetch a store page like a normal browser would, with SSRF guards on every hop."""

import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx

MAX_BYTES = 8 * 1024 * 1024  # some product pages (Wayfair) are 3–4 MB of HTML
TIMEOUT = httpx.Timeout(15.0, connect=5.0)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

# Text that bot-protection walls put on their challenge pages.
BLOCK_MARKERS = (
    "api-services-support@amazon.com",
    "/errors/validatecaptcha",
    "type the characters you see in this image",
    "robot check",
    "pardon our interruption",
    "access denied",
    "are you a robot",
    "px-captcha",
    "verify you are human",
    "request unsuccessful. incapsula",
    "cf-chl-",
)


class FetchBlocked(Exception):
    """The store refused us, timed out, or served a challenge page."""


@dataclass
class Page:
    html: str
    final_url: str


def _check_public(request: httpx.Request) -> None:
    host = request.url.host
    if request.url.scheme not in ("http", "https") or not host:
        raise FetchBlocked("unsupported URL")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as e:
        raise FetchBlocked(f"can't resolve {host}") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise FetchBlocked("refusing to fetch a private address")


def is_private_host(url: str) -> bool:
    """True if the URL's host resolves to a non-public address (localhost, LAN, cloud metadata).
    Unresolvable hosts return False: they fail later as an ordinary blocked fetch."""
    host = urlsplit(url).hostname
    if not host:
        return True
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    return any(not ipaddress.ip_address(info[4][0]).is_global for info in infos)


def looks_blocked(status: int, html: str) -> bool:
    if status in (202, 401, 403, 429, 503) or status >= 500:
        return True
    head = html[:20000].lower()
    if len(html) < 15000 and any(m in head for m in BLOCK_MARKERS):
        return True
    return "/errors/validatecaptcha" in head


def _read(resp: httpx.Response) -> tuple[str, int, str]:
    chunks, size = [], 0
    for chunk in resp.iter_bytes():
        size += len(chunk)
        if size > MAX_BYTES:
            break
        chunks.append(chunk)
    html = b"".join(chunks).decode(resp.encoding or "utf-8", errors="replace")
    return html, resp.status_code, str(resp.url)


def fetch_via_scraper(url: str, api_key: str) -> Page:
    """Fetch through ScraperAPI (residential proxies). Costs credits, so only used as a
    fallback after a direct fetch was blocked."""
    try:
        with httpx.Client(timeout=httpx.Timeout(45.0, connect=10.0)) as client:
            with client.stream(
                "GET",
                "https://api.scraperapi.com/",
                params={"api_key": api_key, "url": url, "country_code": "us"},
            ) as resp:
                html, status, _ = _read(resp)
    except httpx.HTTPError as e:
        raise FetchBlocked(f"scraper error: {e.__class__.__name__}") from e
    if status != 200 or looks_blocked(status, html):
        raise FetchBlocked(f"scraper blocked (HTTP {status}, {len(html)} bytes)")
    return Page(html=html, final_url=url)


def fetch_page(url: str) -> Page:
    if not urlsplit(url).hostname:
        raise FetchBlocked("no host")
    try:
        with httpx.Client(
            http2=True,  # Amazon serves a challenge page to HTTP/1.1 clients
            headers=HEADERS,
            timeout=TIMEOUT,
            follow_redirects=True,
            max_redirects=6,
            event_hooks={"request": [_check_public]},
        ) as client:
            with client.stream("GET", url) as resp:
                html, status, final_url = _read(resp)
    except httpx.HTTPError as e:
        raise FetchBlocked(f"{e.__class__.__name__}: {e}") from e

    if looks_blocked(status, html):
        raise FetchBlocked(f"blocked (HTTP {status}, {len(html)} bytes)")
    return Page(html=html, final_url=final_url)
