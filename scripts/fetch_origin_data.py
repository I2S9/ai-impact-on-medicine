"""Download where each FDA-authorized AI device comes from (country of the applicant).

Source (public, no API key needed):
  - openFDA device 510(k) API - https://open.fda.gov/apis/device/510k
    Covers 510(k) clearances (K numbers) and De Novo grants (DEN numbers):
    applicant name, city, state and country code of the applicant's address.
  - openFDA device PMA API - https://open.fda.gov/apis/device/pma
    PMA approvals (P numbers). This endpoint has no country field, only a US
    state, so a PMA is marked "US" when its state is a US state or territory.

Input : data/raw/fda_ai_devices_2026-06-29.csv  (submission numbers of the 1,524 devices)
Output: data/raw/fda_ai_origin_<date>.csv        (one row per device)

Only the standard library is used. Run from the repository root:
    python scripts/fetch_origin_data.py
"""

import csv
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
DEVICES = RAW / "fda_ai_devices_2026-06-29.csv"
TODAY = date.today().isoformat()

URL_510K = "https://api.fda.gov/device/510k.json"
URL_PMA = "https://api.fda.gov/device/pma.json"
BATCH = 50  # submission numbers per request (keeps the URL short)

US_STATES = set(
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ "
    "NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR GU VI AS MP".split()
)

HEADERS = {"User-Agent": "ai-impact-on-medicine/1.0 (student data-visualization project)"}


def get_json(url, params):
    full = url + "?" + urllib.parse.urlencode(params, safe=":()+")
    for attempt in range(4):
        try:
            req = urllib.request.Request(full, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as err:
            if err.code == 404:  # openFDA answers 404 when nothing matches
                return {"results": []}
            if attempt == 3:
                raise
            print(f"  retry after error: {err}")
        except Exception as err:  # network hiccups, rate limits
            if attempt == 3:
                raise
            print(f"  retry after error: {err}")
        time.sleep(2 * (attempt + 1))


def chunks(items, size):
    for i in range(0, len(items), size):
        yield items[i:i + size]


def fetch_510k(numbers):
    """K and DEN numbers -> applicant, city, state, country."""
    found = {}
    for batch in chunks(numbers, BATCH):
        query = "k_number:(" + "+".join(batch) + ")"
        page = get_json(URL_510K, {"search": query, "limit": 1000})
        for r in page["results"]:
            found[r["k_number"]] = {
                "applicant": r.get("applicant", ""),
                "city": r.get("city", ""),
                "state": r.get("state", ""),
                "country_code": r.get("country_code", ""),
                "source": "openFDA 510(k)",
            }
        print(f"  510(k) / De Novo: {len(found)} / {len(numbers)}")
        time.sleep(0.3)  # 240 requests per minute without a key
    return found


def fetch_pma(numbers):
    """P numbers -> applicant, city, state; country inferred from the state."""
    # The PMA endpoint does not accept the "field:(A+B)" batch syntax, so one
    # request per number (there are only about twenty).
    found = {}
    for number in numbers:
        base = number.split("/")[0]  # "P130020/S005" is a supplement of P130020
        page = get_json(URL_PMA, {"search": f"pma_number:{base}", "limit": 1000})
        # A PMA has many supplements; the original approval has no supplement number.
        for r in sorted(page["results"], key=lambda r: r.get("supplement_number", "")):
            state = r.get("state", "")
            found[number] = {
                "applicant": r.get("applicant", ""),
                "city": r.get("city", ""),
                "state": state,
                "country_code": "US" if state in US_STATES else "",
                "source": "openFDA PMA (country inferred from state)",
            }
            break
        print(f"  PMA: {len(found)} / {len(numbers)}")
        time.sleep(0.3)
    return found


def main():
    with DEVICES.open(encoding="utf-8") as f:
        numbers = [row["submission_number"] for row in csv.DictReader(f)]
    pma = [n for n in numbers if n.startswith("P")]
    others = [n for n in numbers if not n.startswith("P")]
    found = {**fetch_510k(others), **fetch_pma(pma)}

    empty = {"applicant": "", "city": "", "state": "", "country_code": "", "source": "not found"}
    rows = [{"submission_number": n, **found.get(n, empty)} for n in numbers]
    out = RAW / f"fda_ai_origin_{TODAY}.csv"
    with out.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    missing = sum(1 for r in rows if not r["country_code"])
    print(f"Wrote {out.relative_to(ROOT)} ({len(rows)} rows, {missing} without a country)")


if __name__ == "__main__":
    main()
