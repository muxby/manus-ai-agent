"""After-checkout exact synthetic public PR opening receipt. No network or actions."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess

REPO = "muxby/manus-ai-agent"
REPO_ID = 1245806311
BRANCH = "manus-sprint-native-html-20261224-artifact-free"


def public_repo(value):
    return (type(value) is dict and type(value.get("id")) is int and value["id"] == REPO_ID
            and value.get("full_name") == REPO and value.get("private") is False)


def exact_public_open(event, sha, pr_number):
    if (type(event) is not dict or event.get("action") != "opened" or not public_repo(event.get("repository"))
            or type(sha) is not str or re.fullmatch(r"[0-9a-f]{40}", sha) is None
            or type(pr_number) is not int or pr_number <= 0):
        return False
    pr = event.get("pull_request")
    if type(pr) is not dict or type(pr.get("number")) is not int or pr["number"] != pr_number or pr.get("draft") is not True:
        return False
    head, base = pr.get("head"), pr.get("base")
    return (type(head) is dict and type(base) is dict and head.get("ref") == BRANCH
            and head.get("sha") == sha and base.get("ref") == "main"
            and public_repo(head.get("repo")) and public_repo(base.get("repo")))


def verify_environment(event, sha, env):
    number = env.get("MANUS_PUBLIC_OPEN_VERIFIED_PR", "")
    return (env.get("GITHUB_ACTIONS") == "true" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("RUNNER_OS") in {"Linux", "Windows", "macOS"}
            and env.get("GITHUB_EVENT_NAME") == "pull_request" and env.get("GITHUB_REPOSITORY") == REPO
            and env.get("MANUS_PUBLIC_OPEN_VERIFIED_SHA") == sha
            and type(number) is str and re.fullmatch(r"[1-9][0-9]*", number) is not None
            and exact_public_open(event, sha, int(number)))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", required=True)
    parser.parse_args()
    try:
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        path = Path(os.environ["GITHUB_EVENT_PATH"])
        if path.stat().st_size > 2_000_000:
            raise ValueError("event bound")
        event = json.loads(path.read_text(encoding="utf-8"))
        if not verify_environment(event, sha, os.environ):
            raise ValueError("scope")
    except Exception:
        raise SystemExit("Artifact-free native acceptance refused: exact public opened draft/receipt/checkout not proved.") from None

if __name__ == "__main__":
    main()
