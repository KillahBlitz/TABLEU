#!/usr/bin/env bash
set -euo pipefail
set +x
# Run on eye as kinasis-eye; credentials travel over stdin, never command arguments.
python3 - "$@" <<'PY'
import base64
import getpass
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import re
from urllib.parse import parse_qsl, unquote, urlsplit

if len(sys.argv) not in (2, 3) or sys.argv[1] not in ('preproduction', 'production') or (len(sys.argv) == 3 and sys.argv[2] != '--mongo-only'):
    raise SystemExit('Uso: bash scripts/setup-saas-secrets.sh preproduction|production [--mongo-only]')
mongo_only = sys.argv[2:] == ['--mongo-only']
environment = sys.argv[1]
namespace = 'tableu-dev' if environment == 'preproduction' else 'tableu'
origin = 'https://tableu-dev.kinasisdev.com' if environment == 'preproduction' else 'https://tableu.kinasisdev.com'
expected_server = 'https://192.168.50.123:6443' if environment == 'preproduction' else 'https://192.168.50.128:6443'
wrapper = Path.home() / '.local/bin/kinasis-kubectl'
if not wrapper.is_file():
    raise SystemExit('No se encontró ~/.local/bin/kinasis-kubectl. Ejecuta este script en eye con el usuario kinasis-eye.')
try:
    # A TTY is not seekable: use separate read/write streams, not buffered r+.
    terminal_input = open('/dev/tty', 'r')
    terminal = open('/dev/tty', 'w')
except OSError:
    raise SystemExit('Se necesita una terminal interactiva para capturar las credenciales sin mostrarlas.')

def command(args, payload=None):
    result = subprocess.run([str(wrapper), environment, '--request-timeout=30s', *args],
                            input=payload, text=True, capture_output=True)
    if result.returncode:
        raise SystemExit('No se pudo completar la operación de Kubernetes. Revisa contexto, conexión y permisos; se omite la salida para proteger las credenciales.')
    return result.stdout

def current(kind, name):
    raw = command(['-n', namespace, 'get', kind, name, '--ignore-not-found', '-o', 'json'])
    return json.loads(raw).get('data', {}) if raw.strip() else {}

def decoded(values):
    return {key: base64.b64decode(value).decode() for key, value in values.items()}

def ask(label, default=''):
    terminal.write(label + (f' [{default}]' if default else '') + ': ')
    terminal.flush()
    return terminal_input.readline().strip() or default

def private(label, current_value='', minimum=1):
    suffix = ' (Enter conserva el actual)' if current_value else ''
    value = getpass.getpass(label + suffix + ': ', stream=terminal) or current_value
    if len(value) < minimum:
        raise SystemExit(f'El valor de {label} requiere al menos {minimum} caracteres. No se aplicaron credenciales nuevas.')
    return value

def document(kind, name, data):
    if kind == 'Secret':
        data = {key: base64.b64encode(value.encode()).decode() for key, value in data.items()}
    result = {'apiVersion': 'v1', 'kind': kind, 'metadata': {'name': name, 'namespace': namespace}, 'data': data}
    if kind == 'Secret': result['type'] = 'Opaque'
    return result

def apply_resources(resources):
    # All input is collected before mutation. Credentials travel through stdin.
    namespace_object = {'apiVersion': 'v1', 'kind': 'Namespace', 'metadata': {'name': namespace, 'labels': {
        'kinasis.dev/environment': environment, 'kinasis.dev/mongodb-access': 'true'}}}
    command(['apply', '--server-side', '--field-manager=tableu-setup', '-f', '-'], json.dumps(namespace_object))
    for resource in resources:
        command(['-n', namespace, 'apply', '--server-side', '--field-manager=tableu-setup', '-f', '-'], json.dumps(resource))
        print(resource['kind'] + '/' + resource['metadata']['name'] + ' preparado')

server = command(['config', 'view', '--minify', '-o', 'jsonpath={.clusters[0].cluster.server}']).strip()
if server != expected_server:
    raise SystemExit('El contexto no coincide con el clúster seleccionado. No se aplicó ningún cambio.')
print(f'Preparando {namespace} en {environment}. No se reiniciarán pods ni se modificarán los datos de MongoDB.')
# Read current objects into memory only; no credentials are written to disk or printed.
runtime = decoded(current('secret', 'tableu-runtime'))
mongo_auth = decoded(current('secret', 'tableu-mongodb-auth'))
mongo_config = current('configmap', 'tableu-mongodb')
# Recover previous credentials in memory so Enter can migrate an existing URI.
# Never ask for, store or print a new complete URI.
legacy_username = legacy_password = ''
legacy_options = {}
legacy_uri = mongo_auth.get('MONGO_URI', '') or runtime.get('MONGO_URI', '')
if legacy_uri:
    try:
        parsed = urlsplit(legacy_uri)
        if parsed.scheme in ('mongodb', 'mongodb+srv') and parsed.username and parsed.password:
            legacy_username, legacy_password = unquote(parsed.username), unquote(parsed.password)
            legacy_options = dict(parse_qsl(parsed.query))
    except ValueError:
        pass
mongo_username = private('Usuario MongoDB', mongo_auth.get('MONGO_USERNAME', legacy_username))
mongo_password = private('Contraseña MongoDB (sin codificar)', mongo_auth.get('MONGO_PASSWORD', legacy_password))
mongo_host = ask('Host interno MongoDB', mongo_config.get('MONGO_HOST', 'mongodb.data-services.svc.cluster.local'))
mongo_port = ask('Puerto MongoDB', mongo_config.get('MONGO_PORT', '27017'))
mongo_auth_source = mongo_config.get('MONGO_AUTH_SOURCE', legacy_options.get('authSource', 'admin'))
mongo_direct = mongo_config.get('MONGO_DIRECT_CONNECTION', legacy_options.get('directConnection', 'true'))
if not mongo_port.isdigit() or not 0 < int(mongo_port) < 65536:
    raise SystemExit('Puerto MongoDB no válido.')
if not re.fullmatch(r'[a-zA-Z0-9.-]+', mongo_host):
    raise SystemExit('Host MongoDB no válido.')
if not re.fullmatch(r'[a-zA-Z0-9_-]+', mongo_auth_source) or mongo_direct not in ('true', 'false'):
    raise SystemExit('Revisa MONGO_AUTH_SOURCE y MONGO_DIRECT_CONNECTION en el ConfigMap tableu-mongodb.')
pending = [document('ConfigMap', 'tableu-mongodb', {
    'MONGO_HOST': mongo_host, 'MONGO_PORT': mongo_port, 'MONGO_AUTH_SOURCE': mongo_auth_source,
    'MONGO_DIRECT_CONNECTION': mongo_direct}),
    document('Secret', 'tableu-mongodb-auth', {'MONGO_USERNAME': mongo_username, 'MONGO_PASSWORD': mongo_password})]
print('El backend construirá la conexión con estos campos; MONGO_DB se define en deployment.yaml.')
if mongo_only:
    apply_resources(pending)
    print('MongoDB preparado. Pagos, correo y claves de sesión no se modificaron; los pods actuales siguen ejecutándose.')
    raise SystemExit(0)

payments_auth = decoded(current('secret', 'tableu-payments-auth'))
payments_config = current('configmap', 'tableu-payments')
mail_auth = decoded(current('secret', 'tableu-mail-auth'))
mail_config = current('configmap', 'tableu-mail')

if not runtime.get('JWT_SECRET') or not runtime.get('DEFAULT_ADMIN_PASSWORD'):
    password = private('Contraseña inicial de Jacobo (solo si la cuenta no existe)', runtime.get('DEFAULT_ADMIN_PASSWORD', ''), 12)
    pending.append(document('Secret', 'tableu-runtime', {
        'JWT_SECRET': runtime.get('JWT_SECRET') or secrets.token_hex(48), 'DEFAULT_ADMIN_PASSWORD': password}))
else:
    if len(runtime['JWT_SECRET']) < 32 or len(runtime['DEFAULT_ADMIN_PASSWORD']) < 12:
        raise SystemExit('tableu-runtime existe pero sus claves no cumplen los mínimos. Corrígelo antes de continuar, sin rotarlas accidentalmente.')
    print('Se conservan JWT_SECRET y DEFAULT_ADMIN_PASSWORD del clúster.')

mp_environment = 'sandbox' if environment == 'preproduction' else 'production'
enable_payments = ask('Habilitar cobros Mercado Pago ahora (si/no)', 'si' if payments_config.get('MP_ENABLED') == 'true' else 'no').lower() in ('si', 'sí')
test_payer_email = payments_config.get('MP_TEST_PAYER_EMAIL', '') if mp_environment == 'sandbox' else ''
if enable_payments:
    token = private('Access Token de Mercado Pago de este entorno', payments_auth.get('MP_ACCESS_TOKEN', ''))
    signature = private('Clave secreta de Webhooks Mercado Pago de este entorno', payments_auth.get('MP_WEBHOOK_SECRET', ''))
    if mp_environment == 'sandbox':
        test_payer_email = ask('Correo del comprador de prueba Mercado Pago (Enter conserva el actual)' if test_payer_email else 'Correo del comprador de prueba Mercado Pago (opcional; vacío usa el correo TABLEU)', test_payer_email)
        if test_payer_email and (len(test_payer_email) > 254 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', test_payer_email)):
            raise SystemExit('Correo del comprador de prueba no válido. No se aplicaron cambios.')
    pending.append(document('Secret', 'tableu-payments-auth', {'MP_ACCESS_TOKEN': token, 'MP_WEBHOOK_SECRET': signature}))
pending.append(document('ConfigMap', 'tableu-payments', {
    'APP_ORIGIN': origin, 'MP_ENVIRONMENT': mp_environment, 'MP_ENABLED': 'true' if enable_payments else 'false',
    'MP_TEST_PAYER_EMAIL': test_payer_email}))

configure_mail = ask('Configurar envío de recuperación por SMTP ahora (si/no)', 'si' if mail_config.get('SMTP_HOST') else 'no').lower() in ('si', 'sí')
if configure_mail:
    host = ask('Servidor SMTP', mail_config.get('SMTP_HOST', ''))
    port = ask('Puerto SMTP', mail_config.get('SMTP_PORT', '587'))
    sender = ask('Correo remitente verificado', mail_config.get('SMTP_FROM', ''))
    secure = ask('TLS directo (true para 465; false para STARTTLS/587)', mail_config.get('SMTP_SECURE', 'false'))
    if not host or not sender or not port.isdigit() or not 0 < int(port) < 65536 or secure not in ('true', 'false'):
        raise SystemExit('Configuración SMTP incompleta o no válida.')
    user = private('Usuario SMTP', mail_auth.get('SMTP_USER', ''))
    password = private('Contraseña o token SMTP', mail_auth.get('SMTP_PASSWORD', ''))
    pending.extend([document('ConfigMap', 'tableu-mail', {'SMTP_HOST': host, 'SMTP_PORT': port, 'SMTP_SECURE': secure, 'SMTP_FROM': sender}),
                    document('Secret', 'tableu-mail-auth', {'SMTP_USER': user, 'SMTP_PASSWORD': password})])

apply_resources(pending)
print('Configuración preparada. El próximo despliegue utilizará estos objetos; los pods actuales siguen ejecutándose.')
print('Las credenciales permanecen en Kubernetes y ya no deben enviarse desde GitHub Actions.')
PY
