"""Shared-password login with a signed session cookie.

Flow: POST /api/auth/login {password} → cookie with person=None,
then POST /api/auth/person {person} → cookie re-issued with the chosen name.
Protected routes depend on `require_person`.
"""

import hashlib
from typing import Annotated

import bcrypt
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from itsdangerous import BadSignature, URLSafeTimedSerializer
from pydantic import BaseModel

from server import db
from server.config import Settings, get_settings

COOKIE_NAME = "shortlist_session"
SESSION_MAX_AGE = 30 * 24 * 3600
MAX_FAILURES = 5
FAILURE_WINDOW_MINUTES = 15

router = APIRouter(prefix="/api/auth", tags=["auth"])


# ---------- session token ----------


def _serializer(settings: Settings) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(settings.session_secret, salt="shortlist-session")


def _password_fingerprint(settings: Settings) -> str:
    # Changing the password invalidates every existing session.
    return hashlib.sha256(settings.app_password_hash.encode()).hexdigest()[:12]


def _issue(response: Response, settings: Settings, person: str | None) -> None:
    token = _serializer(settings).dumps({"p": person, "f": _password_fingerprint(settings)})
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=SESSION_MAX_AGE,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


class Session(BaseModel):
    person: str | None


def _read_session(token: str | None, settings: Settings) -> Session | None:
    if not token or not settings.session_secret:
        return None
    try:
        data = _serializer(settings).loads(token, max_age=SESSION_MAX_AGE)
    except BadSignature:
        return None
    if data.get("f") != _password_fingerprint(settings):
        return None
    person = data.get("p")
    if person is not None and person not in settings.people_list:
        return None
    return Session(person=person)


SettingsDep = Annotated[Settings, Depends(get_settings)]


def get_session(
    settings: SettingsDep,
    shortlist_session: Annotated[str | None, Cookie()] = None,
) -> Session:
    session = _read_session(shortlist_session, settings)
    if session is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    return session


def require_person(session: Annotated[Session, Depends(get_session)]) -> str:
    """Dependency for protected routes: returns the signed-in person's name."""
    if session.person is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Choose who you are first")
    return session.person


# ---------- rate limiting (stored in Postgres; serverless has no shared memory) ----------


def client_ip(request: Request) -> str:
    # Vercel sets x-real-ip / x-forwarded-for to the real client address.
    if ip := request.headers.get("x-real-ip"):
        return ip.strip()
    if fwd := request.headers.get("x-forwarded-for"):
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def recent_failures(conn, ip: str) -> int:
    row = conn.execute(
        "select count(*) as n from login_attempts "
        "where ip = %s and attempted_at > now() - make_interval(mins => %s)",
        (ip, FAILURE_WINDOW_MINUTES),
    ).fetchone()
    return int(row["n"])


def record_failure(conn, ip: str) -> None:
    conn.execute("insert into login_attempts (ip) values (%s)", (ip,))
    # Opportunistic cleanup so the table never grows unbounded.
    conn.execute("delete from login_attempts where attempted_at < now() - interval '1 day'")


def clear_failures(conn, ip: str) -> None:
    conn.execute("delete from login_attempts where ip = %s", (ip,))


def check_password(password: str, settings: Settings) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), settings.app_password_hash.encode())
    except ValueError:  # malformed hash or password over bcrypt's 72-byte limit
        return False


# ---------- routes ----------


class LoginIn(BaseModel):
    password: str


class PersonIn(BaseModel):
    person: str


class Me(BaseModel):
    person: str | None
    people: list[str]


@router.post("/login", response_model=Me)
def login(body: LoginIn, request: Request, response: Response, settings: SettingsDep) -> Me:
    if not settings.app_password_hash or not settings.session_secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Login isn't set up yet")
    ip = client_ip(request)
    # One connection for the whole check: each new connection costs a TLS handshake.
    with db.connect() as conn:
        if recent_failures(conn, ip) >= MAX_FAILURES:
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                f"Too many wrong tries. Wait {FAILURE_WINDOW_MINUTES} minutes and try again.",
            )
        if not check_password(body.password, settings):
            record_failure(conn, ip)
            conn.commit()
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "That's not the password")
        clear_failures(conn, ip)
    _issue(response, settings, person=None)
    return Me(person=None, people=settings.people_list)


@router.post("/person", response_model=Me)
def choose_person(
    body: PersonIn,
    response: Response,
    settings: SettingsDep,
    _session: Annotated[Session, Depends(get_session)],
) -> Me:
    if body.person not in settings.people_list:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown person")
    _issue(response, settings, person=body.person)
    return Me(person=body.person, people=settings.people_list)


@router.get("/me", response_model=Me)
def me(settings: SettingsDep, session: Annotated[Session, Depends(get_session)]) -> Me:
    return Me(person=session.person, people=settings.people_list)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response, settings: SettingsDep) -> None:
    response.delete_cookie(COOKIE_NAME, path="/", secure=settings.cookie_secure, samesite="lax")
