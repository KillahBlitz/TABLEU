"""Exercise the deployment entrypoint without contacting any cluster or domain."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
PROJECT = "tableu"
IMAGE_KEYS = ["IMAGE"] if PROJECT == "cleo" else ["BACKEND_IMAGE", "FRONTEND_IMAGE"]
DEPLOYMENTS = ["cleo"] if PROJECT == "cleo" else ["tableu-backend", "tableu-frontend"]

MOCK_KUBECTL = r"""import json, os, pathlib, sys
args = sys.argv[1:]
context = args[args.index('--context') + 1]
record = {'args': args}
if 'apply' in args:
    filename = args[args.index('-f') + 1]
    record['content'] = sys.stdin.read() if filename == '-' else pathlib.Path(filename).read_text()
with open(os.environ['MOCK_LOG'], 'a') as stream:
    stream.write(json.dumps(record) + '\n')
if 'config' in args:
    ip = '192.168.50.123' if context == 'kinasis-preproduction' else '192.168.50.128'
    print('https://' + ('127.0.0.1' if os.environ.get('WRONG_CLUSTER') else ip) + ':6443')
elif 'configmap' in args:
    name = args[args.index('configmap') + 1]
    if os.environ.get('MISSING_CONFIG') == name: sys.exit(1)
    if name == 'tableu-release':
        fixture = pathlib.Path(os.environ['MOCK_RELEASE'])
        if not fixture.exists(): sys.exit(1)
        print(fixture.read_text())
    elif name == 'tableu-mongodb':
        print(json.dumps({'data': {'MONGO_HOST': 'mongodb', 'MONGO_PORT': '27017', 'MONGO_AUTH_SOURCE': 'admin'}}))
    elif name == 'tableu-payments':
        origin = 'https://tableu-dev.kinasisdev.com' if context == 'kinasis-preproduction' else 'https://tableu.kinasisdev.com'
        environment = 'sandbox' if context == 'kinasis-preproduction' else 'production'
        print(json.dumps({'data': {'APP_ORIGIN': origin, 'MP_ENVIRONMENT': environment, 'MP_ENABLED': os.environ.get('PAYMENTS_ENABLED', 'false')}}))
elif 'secret' in args:
    name = args[args.index('secret') + 1]
    if os.environ.get('MISSING_SECRET') == name: sys.exit(0)
    keys = {'tableu-runtime': ['JWT_SECRET', 'DEFAULT_ADMIN_PASSWORD'], 'tableu-mongodb-auth': ['MONGO_USERNAME', 'MONGO_PASSWORD'], 'tableu-payments-auth': ['MP_ACCESS_TOKEN', 'MP_WEBHOOK_SECRET']}
    if name == 'tableu-mongodb-auth' and os.environ.get('LEGACY_MONGO_SECRET'): keys[name] = ['MONGO_URI']
    print('\n'.join(keys.get(name, [])))
elif 'create' in args:
    print(json.dumps({'apiVersion': 'v1', 'kind': 'Namespace', 'metadata': {'name': os.environ['DEPLOY_NAMESPACE']}}))
elif 'rollout' in args:
    if os.environ.get('FAIL_DEPLOYMENT') in args: sys.exit(1)
elif not any(command in args for command in ('apply', 'get')):
    sys.exit('Unexpected kubectl call: ' + str(args))
"""


class DeployTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix=PROJECT + '-deploy-test-')
        self.addCleanup(self.temporary.cleanup)
        self.work = Path(self.temporary.name)
        self.bin = self.work / 'bin'
        self.bin.mkdir()
        kube_dir = self.work / '.kube/kinasis'
        kube_dir.mkdir(parents=True)
        for environment in ('preproduction', 'production'):
            (kube_dir / (environment + '.yaml')).write_text('mock only')
        for name, body in {
            'kubectl': MOCK_KUBECTL,
            'curl': "raise SystemExit('Domain checks must not run during deployment')",
        }.items():
            executable = self.bin / name
            executable.write_text('#!' + sys.executable + '\n' + body)
            executable.chmod(0o700)
        self.log = self.work / 'calls.jsonl'
        self.fixture = self.work / 'tested-release.json'
        self.tree = subprocess.check_output(['git', 'rev-parse', 'HEAD^{tree}'], cwd=ROOT, text=True).strip()
        self.images = {key: 'ghcr.io/example/' + key.lower() + '@sha256:' + str(index + 1) * 64
                       for index, key in enumerate(IMAGE_KEYS)}
        # All credentials and resources in this test are disposable fakes.
        self.environment = {
            **os.environ, 'HOME': str(self.work), 'RUNNER_TEMP': str(self.work),
            'PATH': str(self.bin) + os.pathsep + os.environ['PATH'],
            'MOCK_LOG': str(self.log), 'MOCK_RELEASE': str(self.fixture),
            'RELEASE_ID': '123-1', 'MONGODB_URI': 'mongodb://example.invalid:27017',
            'MONGO_URI': 'mongodb://example.invalid:27017', 'NUXT_SESSION_PASSWORD': 'x' * 40,
            'JWT_SECRET': 'y' * 40, 'DEFAULT_ADMIN_PASSWORD': 'z' * 20, **self.images,
        }

    def deploy(self, production=False, **overrides):
        self.log.unlink(missing_ok=True)
        environment = {**self.environment, 'DEPLOY_NAMESPACE': PROJECT if production else PROJECT + '-dev', **overrides}
        result = subprocess.run(['bash', 'scripts/deploy-k8s.sh'], cwd=ROOT, env=environment,
                                capture_output=True, text=True, timeout=30)
        self.calls = [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []
        return result

    def published(self):
        return [json.loads(call['content']) for call in self.calls
                if call.get('content', '').startswith('{')
                and json.loads(call['content']).get('kind') == 'ConfigMap']

    def seed_release(self, **overrides):
        self.fixture.write_text(json.dumps({'data': {
            'project': PROJECT, 'environment': 'devel', 'sourceTree': self.tree,
            'releaseId': '100-1', **self.images, **overrides,
        }}))

    def assert_no_mutation(self):
        self.assertFalse(any('apply' in call['args'] or 'create' in call['args'] for call in self.calls))

    def test_devel_records_images_only_after_all_application_rollouts(self):
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        release, = self.published()
        self.assertEqual(release['metadata']['namespace'], PROJECT + '-dev')
        self.assertEqual(release['data']['sourceTree'], self.tree)
        for key, value in self.images.items():
            self.assertEqual(release['data'][key], value)
        waits = [call for call in self.calls if 'rollout' in call['args']]
        self.assertEqual([next(arg for arg in call['args'] if arg.startswith('deployment/'))
                          for call in waits], ['deployment/' + name for name in DEPLOYMENTS])
        self.assertIn('release.json', self.calls[-1]['args'][-1])
        manifest, = [call['content'] for call in self.calls if 'deployment.yaml' in call['args'][-1]]
        self.assertNotIn('${', manifest)
        self.assertIn('namespace: ' + PROJECT + '-dev', manifest)
        for image in self.images.values(): self.assertIn(image, manifest)

    def test_production_reuses_tested_digests_instead_of_input_images(self):
        self.seed_release()
        result = self.deploy(production=True, **{key: 'untrusted:latest' for key in IMAGE_KEYS})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        release, = self.published()
        self.assertEqual(release['metadata']['namespace'], PROJECT)
        self.assertEqual(release['data']['environment'], 'prod')
        for key, image in self.images.items(): self.assertEqual(release['data'][key], image)
        reads = [call for call in self.calls if 'tableu-release' in call['args']]
        self.assertEqual(len(reads), 1)
        self.assertIn('kinasis-preproduction', reads[0]['args'])
        self.assertIn(PROJECT + '-dev', reads[0]['args'])
        writes = [call for call in self.calls if 'apply' in call['args']]
        self.assertTrue(all('kinasis-production' in call['args'] for call in writes))

    def test_production_rejects_unproven_content_before_mutation(self):
        self.seed_release(sourceTree='0' * 40)
        result = self.deploy(production=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('main no coincide', result.stderr)
        self.assert_no_mutation()

    def test_production_requires_a_successful_devel_release(self):
        result = self.deploy(production=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Primero completa un despliegue', result.stderr)
        self.assert_no_mutation()

    def test_mutable_tags_cannot_be_promoted(self):
        self.seed_release(**{IMAGE_KEYS[0]: 'ghcr.io/example/app:latest'})
        result = self.deploy(production=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Imagen de devel inválida', result.stderr)
        self.assert_no_mutation()

    def test_a_failed_rollout_is_never_published_for_promotion(self):
        for deployment in DEPLOYMENTS:
            with self.subTest(deployment=deployment):
                result = self.deploy(FAIL_DEPLOYMENT='deployment/' + deployment)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.published(), [])
                self.assertTrue(any('events' in call['args'] for call in self.calls))

    def test_cluster_secrets_are_not_created_or_overwritten(self):
        result = self.deploy(MONGO_URI='', JWT_SECRET='', DEFAULT_ADMIN_PASSWORD='')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for call in self.calls:
            if 'apply' in call['args']:
                self.assertNotIn('"kind": "Secret"', call.get('content', ''))
            if 'secret' in call['args'] and '-o' in call['args']:
                output_format = call['args'][call['args'].index('-o') + 1]
                self.assertTrue(output_format == 'name' or output_format.startswith('go-template='))

    def test_missing_database_credentials_fail_before_mutation(self):
        result = self.deploy(MISSING_SECRET='tableu-mongodb-auth')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('MONGO_USERNAME', result.stderr)
        self.assertIn('MONGO_PASSWORD', result.stderr)
        self.assert_no_mutation()

    def test_legacy_uri_alone_does_not_satisfy_database_credentials(self):
        result = self.deploy(LEGACY_MONGO_SECRET='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('MONGO_USERNAME', result.stderr)
        self.assert_no_mutation()

    def test_payment_credentials_are_required_only_when_billing_is_enabled(self):
        result = self.deploy(MISSING_SECRET='tableu-payments-auth')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        result = self.deploy(MISSING_SECRET='tableu-payments-auth', PAYMENTS_ENABLED='true')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('MP_ACCESS_TOKEN', result.stderr)
        self.assert_no_mutation()

    def test_wrong_cluster_fails_before_mutation(self):
        result = self.deploy(WRONG_CLUSTER='1')
        self.assertNotEqual(result.returncode, 0)
        self.assert_no_mutation()


if __name__ == '__main__':
    unittest.main()
