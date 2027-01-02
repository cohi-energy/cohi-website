"""Independent private-repository watchdog. Only fixed reasons enter issues."""

import json
import os
import subprocess
import time
from datetime import datetime, timedelta, timezone

import energy_release as site

REASONS = {
    "year": "Reporting year changed. Review coverage and labels before advancing 2025.",
    "groups": "Comparison groups changed. Check category mappings and the ten-report minimum.",
    "count": "Report or sample counts crossed the 5% limit. Check the full DataSF export.",
    "distribution": "Readings moved outside the reviewed limits. Compare the anonymous distributions.",
    "invalid": "Reference validation failed. Check the schema, dates, and ordered measurements.",
    "dates": "Stale, future or regressing DataSF release. Check source and load dates.",
    "source": "The importer could not verify a complete city history. Check energy_failed and DataSF.",
    "storage": "The importer could not save the reference. Check the persistent volume and archive.",
    "schedule": "No recent scheduled Pages run. Check Actions scheduling in cohi-website.",
    "missed": "No recent import check. Check the API scheduler, lock, and energy_failed events.",
    "publication": "The served comparison differs from the validated build. Check Pages and the mirror.",
    "activation": "Pages published but API ranks have not caught up. Check confirm_failed and the archive.",
    "outage": "Public reference checks failed three times. Check API health and Pages availability.",
}
MARK = "<!-- sf-reference-incident -->"
RESET = "<!-- sf-reference-recovered -->"
TITLE = "SF benchmarking reference needs attention"


def stamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def scheduled(now):
    # The mirror is public. No cross-repository token is needed.
    data = json.loads(
        site.fetch(
            "https://api.github.com/repos/cohi-energy/cohi-website/actions/workflows/"
            "deploy.yml/runs?event=schedule&status=success&per_page=1"
        )
    )
    return any(
        timedelta() <= now - stamp(row["created_at"]) <= timedelta(hours=25)
        for row in data["workflow_runs"]
    )


DEFERRED = "awaiting deployment"


def utcnow():
    return datetime.now(timezone.utc)


def check(now=None):
    state = site.status()
    now = now or utcnow()
    if not state["checked"] or not timedelta() <= now - stamp(state["checked"]) <= timedelta(
        hours=30
    ):
        return "missed"
    if state["reason"]:
        return state["reason"] if state["reason"] in REASONS else "invalid"
    try:
        expected = site.render(state)
    except (ValueError, TypeError, KeyError):
        return "invalid"
    # A late catch-up can still be waiting for the next Pages run.
    if state["active"] != state["version"] and now - stamp(state["staged_at"]) < timedelta(hours=6):
        return DEFERRED
    for path, data in expected.items():
        if site.live(path) != data:
            return "publication"
    if state["active"] != state["version"]:
        return "activation"
    return None if scheduled(now) else "schedule"


def retry(now=None):
    for attempt in range(3):
        try:
            reason = check(now)
        except Exception:
            reason = "outage"
        if not reason or reason == DEFERRED or attempt == 2:
            return reason
        time.sleep(60)


def gh(*args):
    return subprocess.check_output(["gh", "api", *args], text=True, timeout=40)


def issues():
    pages = gh(
        "--paginate",
        "--slurp",
        "repos/{owner}/{repo}/issues?creator=github-actions%5Bbot%5D&state=all&per_page=100",
    )
    return [
        issue
        for page in json.loads(pages)
        for issue in page
        if "pull_request" not in issue and (issue.get("body") or "").startswith(MARK)
    ]


def write(body, number=None):
    path = "repos/{owner}/{repo}/issues"
    if number is None:
        gh(
            path,
            "-f",
            "title=" + TITLE,
            "-f",
            "body=" + body,
            "-F",
            "assignees[]=" + os.environ["SF_REFERENCE_OWNER"],
        )
    else:
        gh(f"{path}/{number}", "--method", "PATCH", "-f", "body=" + body)


def sync(reason, run):
    if reason == DEFERRED:
        return
    latest = max(issues(), key=lambda item: item["number"], default=None)
    ongoing = latest and RESET not in latest["body"]
    if reason is None:
        if ongoing:
            # Silent body edit. No closing comment, reopen, or success issue.
            write(latest["body"] + "\n" + RESET, latest["number"])
        return
    message = REASONS[reason]
    if ongoing and message in latest["body"]:
        return
    body = (
        f"{MARK}\n{message}\n\n"
        "The approved reference covers 2025 and 16 groups. Check the last good version "
        "before changing any threshold.\n\n"
        f"[Investigation run]({run}) · [Runbook](https://github.com/cohi-energy/cohi/blob/main/docs/billing/benchmarking-lookup.md#automatic-publication) · "
        "[Pages runs](https://github.com/cohi-energy/cohi-website/actions/workflows/deploy.yml)"
    )
    if ongoing:
        write(latest["body"] + "\n\n" + message + f" [Run]({run})", latest["number"])
    else:
        write(body)


if __name__ == "__main__":
    result = retry()
    print(REASONS.get(result, result or "Healthy"))
    sync(result, "https://github.com/cohi-energy/cohi/actions/runs/" + os.environ["GITHUB_RUN_ID"])
