import json
import unittest

from parse_diagnostics import parse, summary


START = "100 [session] start version=1.2.5 build=54 os=windows\n"
DOWNLOAD = (
    "101 [app] spawn program=ipatool.exe args=[--format text download -o download.ipa -i 123456789 --external-version-id 234567890]\n"
    "102 [proc] ipatool.exe exit=0 out(97c) INF output=C:\\Users\\Sensitive\\download.ipa success=true\n"
)
A = "[task] job=j0000000000000001"
B = "[task] job=j0000000000000002"


class DiagnosticReports(unittest.TestCase):
    def test_manual_support_json_no_assumed_failure_or_private_data(self):
        text = START + START + DOWNLOAD + "103 [app] auth email=user@example.org\n"
        reports = parse(json.dumps({"log": text, "ip": "192.0.2.1", "message": "private"}))
        self.assertEqual(len(reports), 1)
        self.assertEqual(summary(reports)["legacy_without_preflight"], {"123456789": 1})
        self.assertEqual(summary(reports)["results"], {})
        self.assertEqual(reports[0]["legacy_windows"][0]["version"], "234567890")
        for secret in ("private", "192.0.2.1", "Sensitive", "user@example.org"):
            self.assertNotIn(secret, json.dumps(reports))

    def test_batch_does_not_link_sessions_and_detects_cutoff(self):
        reports = parse(
            "\ufeff[2026-01-01T10:00:00+00:00] windows 1.2.5 (54) auto-session\r\n" + DOWNLOAD
            + "\n----\n\n[2026-01-01T10:01:00+00:00] android 1.2.5 (54) auto-session\n"
            "104 [install] preflight: link=usb\n[auto] install failed phase=install cause=IllegalStateException\n…"
        )
        self.assertEqual([r["platform"] for r in reports], ["windows", "android"])
        self.assertFalse(reports[0]["legacy_windows"][0]["preflight_seen"])
        self.assertEqual(summary(reports)["truncated"], 1)
        self.assertEqual(summary(reports)["observations"], {"android_failed_install": 1})

    def test_legacy_repeated_downloads_and_process_excerpts(self):
        reports = parse(START + DOWNLOAD + DOWNLOAD + "104 [install] preflight: link=usb\n"
                        "105 [app] proc program=ipatool.exe exit=Some(1) excerpt=must purchase\n"
                        "105 [proc] ipatool.exe exit=1 out(22c) Error: you must purchase this app first.\n"
                        "106 [app] timeout program=ipatool.exe secs=75 idle=false\n"
                        "107 [http] GET https://example.org FAIL dns error\n")
        self.assertEqual([w["preflight_seen"] for w in reports[0]["legacy_windows"]], [False, True])
        self.assertEqual(summary(reports)["observations"], {"not_purchased": 1, "ipatool_timeout_75s": 1, "dns": 1})

    def test_interleaved_export_and_install_do_not_mix(self):
        reports = parse(START + f"101 {A} event=start kind=catalog store=123456789 version=234567890\n"
                        f"102 {B} event=start kind=export store=123456789 version=0\n"
                        f"103 {A} event=error step=inspect_ipa code=ZIP_PATH\n"
                        f"104 {B} event=done step=complete code=-\n"
                        f"105 {A} event=failed step=verifying code=ZIP_PATH\n" + DOWNLOAD)
        tasks = reports[0]["tasks"]
        self.assertEqual([(t["kind"], t["status"]) for t in tasks], [("catalog", "failed"), ("export", "done")])
        self.assertEqual(tasks[0]["events"][1]["code"], "ZIP_PATH")
        self.assertEqual(summary(reports)["failures"], {"verifying/ZIP_PATH": 1})
        self.assertEqual(reports[0]["legacy_windows"], [])

    def test_retry_after_device_error_and_qr_delivery(self):
        reports = parse(START + f"101 {A} event=error step=ios_reply code=IOS_INSTALL_BUSY ios=IXErrorDomainCode=46,secret\n"
                        f"102 {A} event=done step=complete code=-\n"
                        f"103 {B} event=done step=shared code=-\n"
                        f"104 {A} event=start kind=local store=0 version=0\n"
                        f"105 {A} event=begin step=inspect_ipa code=-\n…")
        self.assertEqual(summary(reports)["results"], {"done": 1, "shared": 1, "unknown": 1})
        self.assertEqual(reports[0]["tasks"][0]["events"][0]["ios"], ["IXErrorDomainCode=46"])

    def test_invalid_input(self):
        for text in ("", "{", "{}", '{"log": 42}', "not a report"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                parse(text)


if __name__ == "__main__":
    unittest.main()
