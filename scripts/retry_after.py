"""Reading an HTTP Retry-After header, shared by the scripts that ask poewiki.net and poe.ninja for data.

A server sends it in one of two forms (RFC 9110, section 10.2.3): a number of seconds ("120") or the date after
which to ask again ("Wed, 21 Oct 2026 07:28:00 GMT").
"""
import datetime
import email.utils
import math
import time


def seconds_asked(headers):
    """The whole seconds the server asks to wait (0 when its date has passed), or None when it sent no Retry-After
    or one that can't be read."""
    if headers is None:
        return None
    value = headers.get("Retry-After")
    if value is None:
        return None
    value = value.strip()
    if value.isdigit():
        return int(value)
    return seconds_until_date(value)


def seconds_until_date(value):
    try:
        moment = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if moment is None:
        return None
    if moment.tzinfo is None:
        # HTTP dates are always in GMT.
        moment = moment.replace(tzinfo=datetime.timezone.utc)
    seconds = moment.timestamp() - time.time()
    if seconds <= 0:
        return 0
    return math.ceil(seconds)
