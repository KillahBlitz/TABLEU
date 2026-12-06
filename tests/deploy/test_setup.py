"""Exercise credential preparation in memory without a terminal or cluster."""
import base64
import contextlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SOURCE = (ROOT / 'scripts/setup-saas-secrets.sh').read_text().split("<<'PY'\n", 1)[1].rsplit('\nPY', 1)[0]


class SetupTests(unittest.TestCase):
    def run_setup(self, environment='preproduction', wrong_cluster=False, mongo_only=False, previous=None, port='', payments=False, buyer='', existing_buyer=''):
        self.applied = []
        self.calls = []
        output = io.StringIO()
        # Public prompts: host, port, payments, optional sandbox buyer, mail.
        terminal = unittest.mock.Mock()
        terminal.readline.side_effect = ['\n', port + '\n', 'si\n' if payments else '\n'] + ([buyer + '\n'] if payments and environment == 'preproduction' else []) + ['\n']
        existing_runtime = {'JWT_SECRET': 'test-jwt-' + 'x' * 40, 'DEFAULT_ADMIN_PASSWORD': 'test-password-' + 'y' * 20}
        credentials = {'MONGO_USERNAME': 'test-user@example', 'MONGO_PASSWORD': 'p@ss:/?#%'}
        if previous == 'uri':
            existing_runtime['MONGO_URI'] = 'mongodb://test-user%40example:p%40ss%3A%2F%3F%23%25@100.64.0.50:27017/old_db?authSource=admin&directConnection=true'
        existing = {'tableu-runtime': existing_runtime}
        if existing_buyer: existing['tableu-payments'] = {'MP_TEST_PAYER_EMAIL': existing_buyer}
        if previous == 'fields': existing['tableu-mongodb-auth'] = credentials

        def open_terminal(path, mode):
            if '+' in mode:
                raise io.UnsupportedOperation('File or stream is not seekable.')
            self.assertEqual(path, '/dev/tty')
            self.assertIn(mode, ('r', 'w'))
            return terminal

        def kubectl(args, input=None, **kwargs):
            self.calls.append(args)
            if 'config' in args:
                server = '192.168.50.123' if environment == 'preproduction' else '192.168.50.128'
                return subprocess.CompletedProcess(args, 0, 'https://' + ('127.0.0.1' if wrong_cluster else server) + ':6443', '')
            if 'get' in args:
                kind = args[args.index('get') + 1]
                name = args[args.index('get') + 2]
                data = existing.get(name)
                value = json.dumps({'data': {key: base64.b64encode(value.encode()).decode() if kind == 'secret' else value for key, value in data.items()}}) if data else ''
                return subprocess.CompletedProcess(args, 0, value, '')
            if 'apply' in args:
                self.applied.append(json.loads(input))
                return subprocess.CompletedProcess(args, 0, 'prepared', '')
            raise AssertionError(args)

        with tempfile.TemporaryDirectory(prefix='tableu-setup-test-') as temporary:
            home = Path(temporary)
            wrapper = home / '.local/bin/kinasis-kubectl'
            wrapper.parent.mkdir(parents=True)
            wrapper.write_text('mock')
            arguments = ['setup', environment] + (['--mongo-only'] if mongo_only else [])
            values = ['', ''] if previous else list(credentials.values())
            if payments: values.extend(['test-payment-token', 'test-webhook-secret'])
            with patch.object(Path, 'home', return_value=home), patch.object(sys, 'argv', arguments), \
                 patch('builtins.open', side_effect=open_terminal), patch('getpass.getpass', side_effect=values) as password_prompt, \
                 patch('subprocess.run', side_effect=kubectl), contextlib.redirect_stdout(output):
                try:
                    exec(compile(SOURCE, 'setup-saas-secrets.sh', 'exec'), {})
                except SystemExit as error:
                    if error.code != 0: raise
                self.assertTrue(password_prompt.call_args_list[0].args[0].startswith('Usuario MongoDB'))
                self.assertTrue(password_prompt.call_args_list[1].args[0].startswith('Contraseña MongoDB'))
        self.assertNotIn(credentials['MONGO_USERNAME'], output.getvalue())
        self.assertNotIn(credentials['MONGO_PASSWORD'], output.getvalue())
        self.assertNotIn(existing_runtime['JWT_SECRET'], output.getvalue())
        self.assertNotIn(existing_runtime['DEFAULT_ADMIN_PASSWORD'], output.getvalue())
        return output.getvalue()

    def test_fields_are_separated_without_rotating_auth_keys_or_leaking_credentials(self):
        for environment, namespace in [('preproduction', 'tableu-dev'), ('production', 'tableu')]:
            with self.subTest(environment=environment):
                self.run_setup(environment)
                secret = next(doc for doc in self.applied if doc['metadata']['name'] == 'tableu-mongodb-auth')
                self.assertEqual(secret['metadata']['namespace'], namespace)
                self.assertEqual(set(secret['data']), {'MONGO_USERNAME', 'MONGO_PASSWORD'})
                self.assertEqual(base64.b64decode(secret['data']['MONGO_USERNAME']).decode(), 'test-user@example')
                self.assertEqual(base64.b64decode(secret['data']['MONGO_PASSWORD']).decode(), 'p@ss:/?#%')
                self.assertFalse(any(doc['metadata']['name'] == 'tableu-runtime' for doc in self.applied))
                self.assertFalse(any('p@ss:/?#%' in str(args) for args in self.calls))
                config = next(doc for doc in self.applied if doc['metadata']['name'] == 'tableu-mongodb')
                self.assertEqual(config['data'], {'MONGO_HOST': 'mongodb.data-services.svc.cluster.local',
                    'MONGO_PORT': '27017', 'MONGO_AUTH_SOURCE': 'admin', 'MONGO_DIRECT_CONNECTION': 'true'})

    def test_enter_preserves_existing_fields_or_migrates_encoded_legacy_credentials(self):
        for previous in ['uri', 'fields']:
            with self.subTest(previous=previous):
                self.run_setup(previous=previous)
                secret = next(doc for doc in self.applied if doc['metadata']['name'] == 'tableu-mongodb-auth')
                self.assertEqual(base64.b64decode(secret['data']['MONGO_USERNAME']).decode(), 'test-user@example')
                self.assertEqual(base64.b64decode(secret['data']['MONGO_PASSWORD']).decode(), 'p@ss:/?#%')
                self.assertNotIn('MONGO_URI', secret['data'])

    def test_mongo_only_does_not_read_or_change_payments_mail_or_session_keys(self):
        self.run_setup(mongo_only=True)
        self.assertEqual([doc['metadata']['name'] for doc in self.applied], ['tableu-dev', 'tableu-mongodb', 'tableu-mongodb-auth'])
        for args in self.calls:
            self.assertFalse(any(name in args for name in ['tableu-payments', 'tableu-payments-auth', 'tableu-mail', 'tableu-mail-auth']))

    def test_invalid_port_is_rejected_before_mutation(self):
        with self.assertRaisesRegex(SystemExit, 'Puerto MongoDB'):
            self.run_setup(port='27017/?redirect=true')
        self.assertEqual(self.applied, [])

    def test_wrong_cluster_is_rejected_before_any_mutation(self):
        with self.assertRaisesRegex(SystemExit, 'clúster seleccionado'):
            self.run_setup(wrong_cluster=True)
        self.assertEqual(self.applied, [])

    def test_sandbox_buyer_is_configured_or_preserved_but_cleared_in_production(self):
        for environment, buyer in [('preproduction', 'buyer@testuser.com'), ('preproduction', ''), ('production', '')]:
            with self.subTest(environment=environment, buyer=buyer):
                self.run_setup(environment, payments=True, buyer=buyer, existing_buyer='previous@testuser.com')
                config = next(doc for doc in self.applied if doc['metadata']['name'] == 'tableu-payments')['data']
                self.assertEqual(config['MP_TEST_PAYER_EMAIL'], (buyer or 'previous@testuser.com') if environment == 'preproduction' else '')
                self.assertEqual(config['MP_ENVIRONMENT'], 'sandbox' if environment == 'preproduction' else 'production')
                self.assertNotIn('MP_ACCESS_TOKEN', config)

    def test_invalid_test_buyer_is_rejected_before_mutation(self):
        with self.assertRaisesRegex(SystemExit, 'Correo del comprador'):
            self.run_setup(payments=True, buyer='TESTUSER1234')
        self.assertEqual(self.applied, [])


if __name__ == '__main__':
    unittest.main()
