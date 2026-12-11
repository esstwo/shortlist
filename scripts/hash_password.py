"""Prompt for the shared password and print its bcrypt hash for APP_PASSWORD_HASH.

Usage: .venv/bin/python -m scripts.hash_password
The password is read without echo and never stored; only the hash is printed.
"""

import getpass
import sys

import bcrypt


def main() -> None:
    pw = getpass.getpass("Shared password: ")
    if pw != getpass.getpass("Again: "):
        sys.exit("Passwords don't match.")
    if len(pw) < 8:
        sys.exit("Use at least 8 characters.")
    if len(pw.encode()) > 72:
        sys.exit("Use at most 72 bytes (bcrypt limit).")
    print(bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode())


if __name__ == "__main__":
    main()
