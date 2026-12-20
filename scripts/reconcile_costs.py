#!/usr/bin/env python3
"""
Reconciles what the gateway charged users against what the pool cost via the
gateway's built-in /api/pool/reconcile endpoint (no direct database access).

  revenue: New API consume logs on Sub2API channels (quota / QuotaPerUnit, USD)
  cost:    Sub2API usage logs (total_cost, the upstream list price in USD)

  python3 scripts/reconcile_costs.py            # last 24 hours
  python3 scripts/reconcile_costs.py --hours 1
"""
import argparse
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from provision_relay import ENV_PATH, http_json, load_env, newapi_login  # noqa: E402

EDGE_SECONDS = 300


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--hours", type=float, default=24.0, help="look back this many hours (default 24)")
    parser.add_argument("--edge-seconds", type=int, default=EDGE_SECONDS, help="ignore unmatched pool rows newer than this")
    parser.add_argument("--gateway-url", default="", help="override New API base URL (default from runtime/.env)")
    args = parser.parse_args()

    env = load_env(ENV_PATH) if os.path.exists(ENV_PATH) else dict(os.environ)
    na_base = (
        args.gateway_url.strip()
        or os.environ.get("NEWAPI_BASE_URL", "").strip()
        or env.get("NEWAPI_BASE_URL", "").strip()
        or f"http://127.0.0.1:{env['NEWAPI_PORT']}"
    ).rstrip("/")

    headers, opener = newapi_login(env, na_base)
    query = urllib.parse.urlencode(
        {
            "hours": f"{args.hours:g}",
            "edge_seconds": str(args.edge_seconds),
            "refresh": "true",
        }
    )
    _, resp = http_json(f"{na_base}/api/pool/reconcile?{query}", "GET", headers=headers, opener=opener, timeout=30)
    if not resp.get("success") or resp.get("data") is None:
        raise RuntimeError(f"gateway reconcile API failed: {resp.get('message') or resp}")

    data = resp["data"]
    pool_error = (data.get("pool_error") or "").strip()
    quota_per_unit = float(data.get("quota_per_unit") or 500000.0)
    by_channel_model = data.get("by_channel_model") or []
    totals = data.get("totals") or {"requests": 0, "revenue_usd": 0.0, "cost_usd": 0.0}
    without_id_count = int(data.get("gateway_logs_without_id_count") or 0)
    without_cost = data.get("unmatched_gateway_logs") or []
    without_revenue = data.get("unmatched_pool_usages") or []

    print(f"Window: last {args.hours:g}h   QuotaPerUnit: {quota_per_unit:g}")
    print(f"{'channel':<22}{'model':<26}{'requests':>9}{'revenue $':>13}{'cost $':>13}{'margin $':>13}{'margin %':>10}")
    for row in by_channel_model:
        print_row(
            row.get("channel_name") or "",
            row.get("model") or "",
            {
                "requests": int(row.get("requests") or 0),
                "revenue": float(row.get("revenue_usd") or 0.0),
                "cost": float(row.get("cost_usd") or 0.0),
            },
        )
    print_row(
        "TOTAL",
        "",
        {
            "requests": int(totals.get("requests") or 0),
            "revenue": float(totals.get("revenue_usd") or 0.0),
            "cost": float(totals.get("cost_usd") or 0.0),
        },
    )

    print()
    print(f"matched requests:                      {int(totals.get('requests') or 0)}")
    print(f"gateway logs without a request ID:     {without_id_count}  (logged before request IDs were recorded)")
    print(f"gateway logs with no pool usage row:   {len(without_cost)}")
    print(f"pool usage rows with no gateway log:   {len(without_revenue)}")
    if pool_error:
        print(f"pool query error:                      {pool_error}")
    for label, rows in (("gateway log", without_cost), ("pool usage row", without_revenue)):
        for row in rows[:5]:
            req_id = row.get("request_id") or row.get("upstream_request_id") or ""
            suffix = f" ({req_id})" if req_id else ""
            print(f"  unmatched {label} #{row['id']}{suffix}")
    if pool_error or without_cost or without_revenue:
        sys.exit(1)


def print_row(channel, model, g):
    margin = g["revenue"] - g["cost"]
    percent = f"{margin / g['revenue'] * 100:.1f}" if g["revenue"] else "-"
    print(f"{channel:<22}{model:<26}{g['requests']:>9}{g['revenue']:>13.6f}{g['cost']:>13.6f}{margin:>13.6f}{percent:>10}")


if __name__ == "__main__":
    main()
