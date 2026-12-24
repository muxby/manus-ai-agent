"""Actual local sanitizer regression: no network/build, synthetic env only."""
import json
import os
from pathlib import Path
import subprocess
import unittest

ROOT=Path(__file__).resolve().parents[2]
SCRIPT=ROOT/'.github/scripts/public-native-build-env.sh'
SYNTHETIC_SECRET_NAMES=('GH_TOKEN','GITHUB_TOKEN','ACTIONS_RUNTIME_TOKEN','ACTIONS_RESULTS_URL',
    'ACTIONS_ID_TOKEN_REQUEST_TOKEN','ACTIONS_ID_TOKEN_REQUEST_URL','NPM_TOKEN','NODE_AUTH_TOKEN',
    'AWS_SECRET_ACCESS_KEY','OPENAI_API_KEY','ANTHROPIC_API_KEY','CARGO_REGISTRIES_CRATES_IO_TOKEN',
    'OLLAMA_API_KEY','GITHUB_OUTPUT','GITHUB_ENV','PYTHONPATH','NODE_OPTIONS','HTTP_PROXY','HTTPS_PROXY',
    'BASH_ENV','ENV','manus_private_value')

class BuildEnv(unittest.TestCase):
    def test_actual_child_has_only_fixed_noncredential_environment(self):
        supplied={"PATH":os.environ['PATH'],"HOME":os.environ['HOME'],"RUNNER_TEMP":"synthetic-temp",
            "RUNNER_OS":"Linux","RUNNER_ENVIRONMENT":"github-hosted","GITHUB_ACTIONS":"true",
            "GITHUB_EVENT_NAME":"pull_request","GITHUB_REPOSITORY":"muxby/manus-ai-agent",
            "TARGET_BUNDLE":"deb","CI":"true","CARGO_HOME":"synthetic-cargo",
            "RUSTUP_HOME":"synthetic-rustup","CARGO_BUILD_JOBS":"2","GITHUB_EVENT_PATH":"synthetic-event",
            "MANUS_PUBLIC_OPEN_VERIFIED_SHA":"a"*40,"MANUS_PUBLIC_OPEN_VERIFIED_PR":"97",
            "USERPROFILE":"synthetic-profile","ProgramFiles(x86)":"synthetic-system-dir",
            "SystemRoot":"synthetic-root","VCINSTALLDIR":"synthetic-vc","INCLUDE":"synthetic-include"}
        env=dict(supplied,**{name:'SYNTHETIC_NEVER_IN_CHILD' for name in SYNTHETIC_SECRET_NAMES})
        probe="python3 -I -B -c 'import json,os; print(json.dumps(sorted(os.environ)))'\n"
        result=subprocess.run(['env','-u','BASH_ENV','-u','ENV','bash','--noprofile','--norc',str(SCRIPT)],
            input=probe,text=True,env=env,capture_output=True,check=True,cwd=ROOT)
        names=set(json.loads(result.stdout));self.assertEqual(names & set(SYNTHETIC_SECRET_NAMES),set())
        self.assertTrue(set(supplied)<=names);self.assertFalse(names-set(supplied)-{'PWD','SHLVL','_','LC_CTYPE'})
        self.assertNotIn('SYNTHETIC_NEVER_IN_CHILD',result.stdout+result.stderr)

    def test_required_scope_and_tool_discovery_fail_closed_without_executing_child(self):
        base={"PATH":os.environ['PATH'],"HOME":os.environ['HOME'],"RUNNER_TEMP":"synthetic-temp",
            "RUNNER_OS":"Linux","RUNNER_ENVIRONMENT":"github-hosted","GITHUB_ACTIONS":"true",
            "GITHUB_EVENT_NAME":"pull_request","GITHUB_REPOSITORY":"muxby/manus-ai-agent","GITHUB_EVENT_PATH":"synthetic-event",
            "MANUS_PUBLIC_OPEN_VERIFIED_SHA":"a"*40,"MANUS_PUBLIC_OPEN_VERIFIED_PR":"97"}
        command=['/usr/bin/env','-u','BASH_ENV','-u','ENV','/bin/bash','--noprofile','--norc',str(SCRIPT)]
        # Invoke the actual child sanitizer with one fixed inert local command.
        for key in base:
            v=dict(base);del v[key]
            r=subprocess.run(command,input="printf 'CHILD_RAN'\n",text=True,env=v,capture_output=True,cwd=ROOT)
            self.assertNotEqual(r.returncode,0,key);self.assertNotIn('CHILD_RAN',r.stdout+r.stderr)
        # The actual interpreter starts even without PATH, and Bash itself
        # initializes a nonexported default. Empty exported PATH also fails.
        v=dict(base,PATH='')
        r=subprocess.run(command,input="printf 'CHILD_RAN'\n",text=True,env=v,capture_output=True,cwd=ROOT)
        self.assertNotEqual(r.returncode,0);self.assertNotIn('CHILD_RAN',r.stdout+r.stderr)
        for platform in ('other','Windows'):
            v=dict(base,RUNNER_OS=platform)
            r=subprocess.run(command,input="printf 'CHILD_RAN'\n",text=True,env=v,capture_output=True,cwd=ROOT)
            self.assertNotEqual(r.returncode,0,platform);self.assertNotIn('CHILD_RAN',r.stdout+r.stderr)
        v=dict(base,RUNNER_OS='Windows',SystemRoot='synthetic-root',TEMP='synthetic-temp',USERPROFILE='synthetic-profile')
        r=subprocess.run(command,input="printf 'CHILD_RAN'\n",text=True,env=v,capture_output=True,cwd=ROOT,check=True)
        self.assertEqual(r.stdout,'CHILD_RAN')

    def test_every_public_package_build_child_uses_fixed_filter(self):
        workflow=(ROOT/'.github/workflows/native-public-synthetic-open.yml').read_text()
        self.assertNotIn('if bash -euo pipefail > "$log_root/',workflow)
        self.assertEqual(workflow.count('public-native-build-env.sh > "$log_root/'),8)
        self.assertIn('python3 -B .github/scripts/test_public_native_build_env.py',workflow)
        for forbidden in ('GH_TOKEN','GITHUB_TOKEN','ACTIONS_RUNTIME_TOKEN','NODE_AUTH_TOKEN','OPENAI_API_KEY'):
            self.assertNotIn(forbidden,SCRIPT.read_text())

if __name__=='__main__':unittest.main()
