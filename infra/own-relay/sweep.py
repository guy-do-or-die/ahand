#!/usr/bin/env python3
"""Clears aHand's own relay (README.md, "How long it keeps"): once a day, on the server, while the relay runs.

    sweep.py <nostr.db> [days]

Goes: every event that came more than `days` (365) ago, by the relay's own clock and not by the date
the event carries, which a gift wrap moves back; and every event its author asked to delete, which
nostr-rs-relay 0.10.0 only hides. An event that names its expiration the relay deletes by itself.
"""
import sqlite3
import sys
import time

BATCH = 2000  # rows in one transaction: the relay writes between two of them


def sweep(path: str, days: int, now: float) -> dict:
    # mode=rw: a wrong path is an error, not a new empty database.
    db = sqlite3.connect(f"file:{path}?mode=rw", uri=True, timeout=30, isolation_level=None)
    try:
        db.execute("pragma foreign_keys = on")  # an event's tags go with it
        db.execute("pragma secure_delete = on")  # its bytes are written over, not only let go
        gone = {}
        for what, which, values in (("asked", "hidden = 1", ()), ("old", "first_seen < ?", (int(now) - days * 86400,))):
            gone[what] = 0
            while True:
                n = db.execute(f"delete from event where id in (select id from event where {which} limit {BATCH})", values).rowcount
                gone[what] += n
                if n < BATCH:
                    break
                time.sleep(0.2)
        # What is deleted stays in the write-ahead log until it is folded into the database.
        gone["log_folded"] = db.execute("pragma wal_checkpoint(truncate)").fetchone()[0] == 0
        gone["left"] = db.execute("select count(*) from event").fetchone()[0]
        return gone
    finally:
        db.close()


if __name__ == "__main__":
    days = int(sys.argv[2]) if len(sys.argv) > 2 else 365
    if days < 1:
        sys.exit("days: at least 1")
    print(sweep(sys.argv[1], days, time.time()))
