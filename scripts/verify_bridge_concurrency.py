#!/usr/bin/env python3
"""
Measures how many requests the New API -> Sub2API bridge serves at once.

Sends a burst of slow requests (the mock upstream holds each for DELAY seconds)
through the mock pool and reports the wall time. If the bridge user's Sub2API
concurrency limit is below the burst size, requests queue and the burst takes
several multiples of DELAY. Run verify_sticky.py once first to create the pool.
"""
import json
import sys
import os
import time
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from provision_relay import CREDS_PATH, ENV_PATH, http_json, load_env  # noqa: E402

BURST = 30  # below the mock pool's account capacity (2 accounts x 20)
DELAY = 2.0
MOCK_MODEL = "gpt-4o-mini"


def main():
    env = load_env(ENV_PATH)
    na_base = f"http://127.0.0.1:{env['NEWAPI_PORT']}"
    with open(CREDS_PATH, "r", encoding="utf-8") as f:
        client_key = json.load(f)["new_api"]["client_api_key"]

    def one(i):
        body = {"model": MOCK_MODEL, "messages": [{"role": "user", "content": f"mock-delay={DELAY} probe {i}"}]}
        try:
            http_json(f"{na_base}/v1/chat/completions", "POST", body, headers={"Authorization": f"Bearer {client_key}"}, timeout=120)
            return "ok"
        except RuntimeError as e:
            return str(e)[:60]

    started = time.monotonic()
    with ThreadPoolExecutor(max_workers=BURST) as pool:
        results = list(pool.map(one, range(BURST)))
    elapsed = time.monotonic() - started

    failed = [r for r in results if r != "ok"]
    print(f"burst={BURST} delay={DELAY}s  ok={BURST - len(failed)} failed={len(failed)}  wall={elapsed:.1f}s")
    for r in sorted(set(failed)):
        print(f"  error: {r}")
    # Served together the burst takes about DELAY; queued behind a limit of 5 it
    # takes six times that.
    if failed or elapsed > DELAY * 3:
        print("FAIL: the bridge did not serve the burst concurrently")
        sys.exit(1)
    print("PASS")


if __name__ == "__main__":
    main()
