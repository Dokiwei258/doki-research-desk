"""Offline regression tests. Run python -m unittest test_engines from app/."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import engines as ai


class HarnessTests(unittest.TestCase):
    def setUp(self):
        self.profile = dict(engine='dsh',mode='account',model='deepseek-flash',label='Harness')
        self.settings = dict(default='dsh',profiles={'dsh':self.profile})
        for override in (patch.object(ai,'settings',return_value=self.settings),
                         patch.object(ai,'tools',return_value={'node':'node'}),
                         patch.object(ai,'_last_tests',{}),patch.object(ai,'login_jobs',{})):
            override.start()
            self.addCleanup(override.stop)

    def build(self, profile):
        with tempfile.TemporaryDirectory() as cwd:
            env = {'DSH_HOME':'private-home'}
            cmd = ai.ds_cmd(profile,env,cwd)
            config = json.loads((Path(cwd)/'paper.yml').read_bytes())
            mods = {row['id']:row for row in config}
            self.assertEqual(cmd[-5:],['--permission-mode','read-only','--approval-policy','never','-'])
            for item in ('tool-bash','tool-pwsh','tool-fs','tool-web','tool-subagent','session-title-llm'):
                self.assertIs(mods[item]['disabled'],True)
            return mods,env

    def test_official_account(self):
        mods,env = self.build(self.profile)
        self.assertEqual(env,{'DSH_HOME':'private-home'})
        self.assertNotIn('llm-pi-ai',mods)
        for service in ('credentials','authorization','deepseek-account'):
            self.assertIs(mods[service]['disabled'],False)
        self.assertEqual(mods['agent-default-model']['config']['provider'],'deepseek-account')

    def test_independent_relay(self):
        mods,env = self.build(dict(self.profile,mode='api',url='https://example.invalid/v1',key='placeholder-only'))
        self.assertNotEqual(env['DSH_HOME'],'private-home')
        for service in ('credentials','authorization','deepseek-account'):
            self.assertNotIn(service,mods)
        self.assertNotIn('placeholder-only',json.dumps(mods))
        self.assertEqual(mods['agent-default-model']['config']['provider'],'paper-api')
        self.assertEqual(mods['llm-pi-ai']['config']['providers']['paper-api']['apiKeyEnv'],'PAPER_DSH_KEY')

    def test_public_messages(self):
        for code,reason in [('ACCOUNT_SIGN_IN_REQUIRED','dsh_signin'),('ACCOUNT_TOKEN_INVALID','dsh_expired'),
                            ('ACCOUNT_QUOTA','quota'),('MODEL_UNSUPPORTED','model'),
                            ('CLIENT_UPGRADE_REQUIRED','dsh_version'),('ECONNRESET','network')]:
            diagnostic = 'dsh: reasoning:\nlogin information\n'+'dsh: '+code+': private detail'
            self.assertEqual(ai.cli_error(self.profile,diagnostic),ai.ERR[reason])
        self.assertEqual(ai.cli_error(dict(self.profile,mode='api'),'dsh: 401: invalid credential'),
                         ai.ERR['api_auth'])

    def test_local_status(self):
        with patch.object(ai,'call',return_value={'ok':True}):
            result = ai.test('dsh')
        self.assertTrue(result['ok'])
        self.assertEqual(ai.status()['profiles'][0]['lastTest'],result)
        self.assertNotIn('lastTest',ai.status(True)['profiles'][0])
        with patch.object(ai,'call',side_effect=ValueError('private detail')):
            with self.assertRaisesRegex(ValueError,ai.ERR['config']):
                ai.test('dsh')
        self.assertNotIn('private detail',str(ai.status()))
        self.assertFalse(ai.status()['profiles'][0]['lastTest']['ok'])

    def test_timeout(self):
        with patch.object(ai,'environment',return_value={}), \
                patch.object(ai.subprocess,'run',side_effect=subprocess.TimeoutExpired('node',220)):
            with self.assertRaisesRegex(ValueError,ai.ERR['cli_timeout']):
                ai.test('dsh')

    def test_changed_profile(self):
        def change(*args):
            self.settings['profiles']['dsh'] = dict(self.profile,model='other')
            return {'ok':True}
        with patch.object(ai,'call',side_effect=change):
            with self.assertRaisesRegex(ValueError,'重新测试'):
                ai.test('dsh')
        self.assertIsNone(ai.status()['profiles'][0]['lastTest'])
