"""Download the raw data for Q3: research and clinical trials versus FDA authorizations.

Sources (both public, no API key needed):
  - ClinicalTrials.gov API v2 - https://clinicaltrials.gov/data-api/api
    Every registered study matching "artificial intelligence", "machine learning"
    or "deep learning", one row per study.
  - PubMed E-utilities - https://www.ncbi.nlm.nih.gov/books/NBK25501/
    Number of publications indexed under the MeSH term "Artificial Intelligence"
    per year, overall and within three specialties.

Output: data/raw/clinicaltrials_ai_<date>.csv
        data/raw/pubmed_ai_counts_<date>.csv

Only the standard library is used. Run from the repository root:
    python scripts/fetch_q3_data.py
"""

import csv
import json
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
TODAY = date.today().isoformat()

CT_URL = "https://clinicaltrials.gov/api/v2/studies"
CT_QUERY = '"artificial intelligence" OR "machine learning" OR "deep learning"'
CT_FIELDS = [
    "NCTId", "StartDate", "OverallStatus", "StudyType", "Phase",
    "DesignAllocation", "EnrollmentCount", "EnrollmentType",
    "Condition", "LocationCountry",
]

PUBMED_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"
PUBMED_AI = '"Artificial Intelligence"[MeSH]'
# Same three groups as the FDA charts (Radiology, Cardiovascular, Neurology).
PUBMED_TOPICS = {
    "All": PUBMED_AI,
    "Radiology": PUBMED_AI + ' AND ("Radiology"[MeSH] OR "Diagnostic Imaging"[MeSH])',
    "Cardiovascular": PUBMED_AI + ' AND "Cardiovascular Diseases"[MeSH]',
    "Neurology": PUBMED_AI + ' AND "Nervous System Diseases"[MeSH]',
}
PUBMED_YEARS = range(2012, 2026)

HEADERS = {"User-Agent": "ai-impact-on-medicine/1.0 (student data-visualization project)"}


def get_json(url, params):
    full = url + "?" + urllib.parse.urlencode(params)
    for attempt in range(4):
        try:
            req = urllib.request.Request(full, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.load(resp)
        except Exception as err:  # network hiccups, rate limits
            if attempt == 3:
                raise
            print(f"  retry after error: {err}")
            time.sleep(2 * (attempt + 1))


def first(values):
    return values[0] if values else ""


def flatten(study):
    p = study["protocolSection"]
    status = p.get("statusModule", {})
    design = p.get("designModule", {})
    enrol = design.get("enrollmentInfo", {})
    countries = sorted({loc.get("country", "") for loc in
                        p.get("contactsLocationsModule", {}).get("locations", []) if loc.get("country")})
    return {
        "nct_id": p["identificationModule"]["nctId"],
        "start_date": status.get("startDateStruct", {}).get("date", ""),
        "status": status.get("overallStatus", ""),
        "study_type": design.get("studyType", ""),
        "phase": "|".join(design.get("phases", [])),
        "allocation": design.get("designInfo", {}).get("allocation", ""),
        "enrollment": enrol.get("count", ""),
        "enrollment_type": enrol.get("type", ""),
        "first_condition": first(p.get("conditionsModule", {}).get("conditions", [])),
        "countries": "|".join(countries),
    }


def fetch_trials():
    rows, token, total = [], None, None
    while True:
        params = {"query.term": CT_QUERY, "fields": ",".join(CT_FIELDS),
                  "pageSize": 1000, "countTotal": "true"}
        if token:
            params["pageToken"] = token
        page = get_json(CT_URL, params)
        total = page.get("totalCount", total)  # only sent with the first page
        rows += [flatten(s) for s in page["studies"]]
        print(f"  ClinicalTrials.gov: {len(rows)} / {total}")
        token = page.get("nextPageToken")
        if not token:
            return rows


def fetch_pubmed():
    rows = []
    for topic, term in PUBMED_TOPICS.items():
        for year in PUBMED_YEARS:
            res = get_json(PUBMED_URL, {"db": "pubmed", "rettype": "count", "retmode": "json",
                                        "term": f"{term} AND {year}[dp]"})
            rows.append({"topic": topic, "year": year, "count": int(res["esearchresult"]["count"])})
            time.sleep(0.4)  # NCBI allows 3 requests per second without a key
        print(f"  PubMed: {topic} done")
    return rows


def write_csv(path, rows):
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {path.relative_to(ROOT)} ({len(rows)} rows)")


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    write_csv(RAW / f"clinicaltrials_ai_{TODAY}.csv", fetch_trials())
    write_csv(RAW / f"pubmed_ai_counts_{TODAY}.csv", fetch_pubmed())


if __name__ == "__main__":
    main()
