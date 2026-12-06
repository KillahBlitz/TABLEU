import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMongoUri } from '../../src/config/db.js';

test('Mongo credentials are encoded and the app database differs from the authentication database', () => {
  const uri = buildMongoUri({ NODE_ENV: 'production', MONGO_HOST: 'mongodb.data-services.svc.cluster.local',
    MONGO_PORT: '27017', MONGO_DB: 'tableu_db', MONGO_AUTH_SOURCE: 'admin',
    MONGO_USERNAME: 'user@example', MONGO_PASSWORD: 'p@ss:/?#%' });
  assert.equal(uri, 'mongodb://user%40example:p%40ss%3A%2F%3F%23%25@mongodb.data-services.svc.cluster.local:27017/tableu_db?authSource=admin&directConnection=true');
});

test('connection fields take priority over an obsolete URI', () => {
  const uri = buildMongoUri({ MONGO_URI: 'mongodb://old.invalid/', MONGO_HOST: 'mongodb', MONGO_USERNAME: 'new', MONGO_PASSWORD: 'secret' });
  assert.equal(uri, 'mongodb://new:secret@mongodb:27017/tableu_db?authSource=admin&directConnection=true');
});

test('incomplete fields cannot silently fall back to a legacy URI', () => {
  for (const fields of [{ MONGO_HOST: '' }, { MONGO_USERNAME: 'new' }, { MONGO_PASSWORD: 'private' }, { MONGO_PORT: '27017' }]) {
    assert.throws(() => buildMongoUri({ MONGO_URI: 'mongodb://old.invalid/', ...fields }));
  }
});

test('isolated local tests can still pass an explicit URI', () => {
  assert.equal(buildMongoUri({ MONGO_URI: 'mongodb://127.0.0.1:27999/' }), 'mongodb://127.0.0.1:27999/');
});

test('incomplete credentials and malformed public settings are rejected without exposing values', () => {
  for (const env of [{ NODE_ENV: 'production' }, { MONGO_HOST: 'mongo', NODE_ENV: 'production' },
    { MONGO_HOST: 'mongo', MONGO_USERNAME: 'secret-user' }, { MONGO_HOST: 'mongo/other' },
    { MONGO_HOST: 'mongo', MONGO_PORT: '99999' }, { MONGO_HOST: 'mongo', MONGO_AUTH_SOURCE: 'admin?override=true' }]) {
    assert.throws(() => buildMongoUri(env), error => !error.message.includes('secret-user'));
  }
});
