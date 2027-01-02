"""Offline Pages build, publication and heartbeat contracts."""

import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch

import energy_release as site
import energy_watch as watch

ROOT = Path(__file__).resolve().parents[1]
NOW = datetime(2027, 1, 1, 20, tzinfo=timezone.utc)


def fixture():
    groups = json.loads((ROOT / "assets/energy-2025.json").read_bytes())
    item = dict(year=2025, source="2026-12-14", loaded="2026-12-25", reports=2483, groups=groups)
    version = site.digest(item)
    return dict(
        release=item,
        version=version,
        active=version,
        checked="2027-01-01T11:00:00Z",
        reason=None,
        staged_at="2026-12-25T00:00:00Z",
    )


class Pages(unittest.TestCase):
    def test_static_and_browser(self):
        status = fixture()
        output = site.render(status)
        page = output["benchmarking/compare.html"]
        self.assertIn("--rank:60.56338028%", page)
        self.assertEqual(page.count("61st percentile"), 3)
        self.assertIn("--q1:23.2;--median:31.8;--q3:39.8", page)
        self.assertEqual(json.loads(output["assets/energy-2025.json"]), status["release"]["groups"])
        self.assertEqual(
            json.loads(output[site.MANIFEST])["summary"]["Office"], [600, 19.5, 30.6, 43.9]
        )
        self.assertIn(status["version"], page)
        self.assertFalse(site.needs_deploy(status, status["version"], "schedule"))
        self.assertTrue(site.needs_deploy(status, status["version"], "push"))
        item = status["release"]
        item.update(source="2026-12-31", loaded="2027-01-01")
        values = item["groups"]["Multifamily"]
        values.extend([35.0] * 6)
        values.sort()
        status["version"] = site.digest(item)
        self.assertTrue(site.needs_deploy(status, status["active"], "schedule"))
        output = site.render(status)
        page = output["benchmarking/compare.html"]
        self.assertEqual(page.count("60th percentile"), 3)
        self.assertIn("about 60%", page)
        self.assertIn("--rank:60.13513514%", page)
        self.assertEqual(page.count("December 31, 2026, and loaded them on January 1, 2027"), 2)
        self.assertNotIn("31.8</td>", page)
        self.assertIn(status["version"], output["energy-comparison.js"])
        self.assertNotIn("61st percentile", page)

    def test_reject_metadata_imports_and_unknown_groups(self):
        for bad in (
            {"address": "unsafe"},
            {"year": 2026},
            {"groups": {"unknown": [10] * 10}},
            {"source": "not a date"},
        ):
            status = fixture()
            status["release"].update(bad)
            status["version"] = site.digest(status["release"])
            with self.assertRaises(ValueError):
                site.render(status)
        status = fixture()
        status["release"]["groups"]["Office"].pop()
        with self.assertRaises(ValueError):
            site.render(status)

    def test_repeat_failures_are_quiet_and_recovery_rearms(self):
        issue = Mock()
        issue.return_value = []
        with patch.object(watch, "issues", issue), patch.object(watch, "write") as write:
            watch.sync(None, "run")
            write.assert_not_called()
            watch.sync("source", "run")
            body = write.call_args.args[0]
            self.assertIn("run", body)
            issue.return_value = [dict(number=27, body=body)]
            watch.sync("source", "later")
            self.assertEqual(write.call_count, 1)
            watch.sync(None, "recovered")
            self.assertEqual(write.call_count, 2)
            issue.return_value = [dict(number=27, body=write.call_args.args[0])]
            watch.sync("source", "again")
            self.assertEqual(write.call_count, 3)

    def test_disabled_or_missed_pages_schedule(self):
        with patch.object(site, "fetch", return_value='{"workflow_runs": []}'):
            self.assertFalse(watch.scheduled(NOW))
        recent = {"workflow_runs": [{"created_at": "2027-01-01T13:18:00Z"}]}
        with patch.object(site, "fetch", return_value=json.dumps(recent)):
            self.assertTrue(watch.scheduled(NOW))

    def test_explicit_issue_recipient_and_safe_summary(self):
        with (
            patch.object(watch, "issues", return_value=[]),
            patch.object(watch, "gh") as gh,
            patch.dict("os.environ", {"SF_REFERENCE_OWNER": "operator"}),
        ):
            watch.sync("groups", "run")
            self.assertIn("assignees[]=operator", gh.call_args.args)
            self.assertIn("16 groups", str(gh.call_args))

    def test_revision_during_rollback_and_first_deploy(self):
        state = fixture()
        with self.assertRaises(ValueError):
            site.needs_deploy(state, "unrecognized", "schedule")
        state["pinned"] = True
        self.assertTrue(site.needs_deploy(state, "in-flight", "schedule"))
        with (
            patch.object(site, "status", side_effect=site.HTTPError("url", 404, "", {}, None)),
            patch.object(site, "live", return_value=(ROOT / site.ASSET).read_text()),
        ):
            self.assertEqual(site.bootstrap()["version"], fixture()["version"])

    def test_external_check(self):
        status = fixture()
        served = site.render(status)
        with (
            patch.object(watch, "scheduled", return_value=True),
            patch.object(site, "status", return_value=status),
            patch.object(site, "live", side_effect=lambda path: served[path]),
        ):
            self.assertIsNone(watch.check(NOW))
            served["assets/energy-2025.json"] = "{}"
            self.assertEqual(watch.check(NOW), "publication")
            status["checked"] = "2026-12-31T11:00:00Z"
            self.assertEqual(watch.check(NOW), "missed")
            status.update(checked="2027-01-01T11:00:00Z", reason="year")
            self.assertEqual(watch.check(NOW), "year")
        with (
            patch.object(site, "status", side_effect=OSError) as call,
            patch.object(watch.time, "sleep"),
        ):
            self.assertEqual(watch.retry(NOW), "outage")
            self.assertEqual(call.call_count, 3)


    def test_equal_quartiles_do_not_rewrite_another_row(self):
        state = fixture()
        # Exercise the renderer independently of upstream distribution limits.
        values = [19.5] * 100 + [30.6] * 166 + [43.9] * 100
        state["release"]["groups"]["Mixed residential"] = values
        state["version"] = site.digest(state["release"])
        page = site.render(state)[site.PAGE]
        self.assertEqual(page.count("--q1:19.5;--median:30.6;--q3:43.9"), 2)
        self.assertEqual(page.count("<td>30.6</td><td>19.5 to 43.9<"), 2)

    def test_cli_stages_consistent_files_and_skips_unchanged(self):
        state = fixture()
        visible = state["version"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in (site.PAGE, site.SCRIPT, site.ASSET):
                (root / name).parent.mkdir(exist_ok=True)
                (root / name).write_bytes((ROOT / name).read_bytes())
                (root / "_site" / name).parent.mkdir(parents=True, exist_ok=True)
            results = root / "output"
            with (
                patch.object(site, "ROOT", root),
                patch.object(site, "status", return_value=state),
                patch.object(site, "live", return_value=json.dumps({"version": visible})),
                patch.dict("os.environ", GITHUB_OUTPUT=str(results), GITHUB_EVENT_NAME="schedule"),
                patch.object(site.time, "sleep"),
            ):
                site.main()
                self.assertEqual(results.read_text(), "publish=false\n")
                self.assertFalse((root / "_site" / site.MANIFEST).exists())
                state["release"]["loaded"] = "2026-12-30"
                state["version"] = site.digest(state["release"])
                site.main()
                self.assertEqual(results.read_text(), "publish=false\npublish=true\n")
                expected = site.render(state)
                for name in (site.PAGE, site.SCRIPT, site.ASSET, site.MANIFEST):
                    self.assertEqual((root / "_site" / name).read_text(), expected[name])
                with patch.dict("os.environ", GITHUB_EVENT_NAME="push"), patch.object(
                    site, "live", return_value=json.dumps({"version": state["version"]})
                ):
                    site.main()
                state["release"]["year"] = 2026
                with self.assertRaises(SystemExit):
                    site.main()
                self.assertEqual(site.time.sleep.call_count, 2)
                self.assertEqual(results.read_text(), "publish=false\npublish=true\npublish=true\n")

    def test_deferred_check_never_rearms_unresolved_incident(self):
        state = fixture()
        state.update(active="prior", staged_at="2027-01-01T15:00:00Z")
        with (
            patch.object(site, "status", return_value=state),
            patch.object(watch, "issues", return_value=[dict(number=3, body=watch.MARK)]),
            patch.object(watch, "write") as write,
            patch.object(watch, "scheduled", return_value=True),
            patch.object(site, "live", side_effect=site.render(state).__getitem__),
        ):
            watch.sync(watch.check(NOW), "run")
            write.assert_not_called()
            state["staged_at"] = "2027-01-01T14:00:00Z"
            self.assertEqual(watch.check(NOW), "activation")
            state["active"] = state["version"]
            watch.sync(watch.check(NOW), "run")
            self.assertIn(watch.RESET, write.call_args.args[0])

    def test_retry_observes_recovered_import(self):
        state = fixture()
        state.update(checked="2027-01-01T20:00:30Z")
        with (
            patch.object(site, "status", side_effect=[OSError, state]),
            patch.object(site, "live", side_effect=site.render(state).__getitem__),
            patch.object(watch, "scheduled", return_value=True),
            patch.object(watch.time, "sleep"),
            patch.object(watch, "utcnow", return_value=NOW.replace(minute=1)),
        ):
            self.assertIsNone(watch.retry())


if __name__ == "__main__":
    unittest.main()
