import mongoose from 'mongoose';

// Kubernetes supplies connection settings from a ConfigMap and credentials from a Secret.
// Explicit fields take precedence over any legacy URI. MONGO_DB stays in the Deployment.
export const buildMongoUri = (env = process.env) => {
  const hasFields = ['MONGO_HOST', 'MONGO_PORT', 'MONGO_USERNAME', 'MONGO_PASSWORD'].some(key => env[key] !== undefined);
  if (!hasFields) {
    const uri = env.MONGO_URI || (env.NODE_ENV !== 'production' ? 'mongodb://localhost:27017/' : '');
    if (!/^mongodb(?:\+srv)?:\/\//.test(uri)) throw new Error('Configura la conexión MongoDB del entorno.');
    return uri;
  }
  const host = (env.MONGO_HOST || '').trim();
  const port = env.MONGO_PORT || '27017';
  const database = env.MONGO_DB || 'tableu_db';
  const authSource = env.MONGO_AUTH_SOURCE || 'admin';
  const direct = env.MONGO_DIRECT_CONNECTION || 'true';
  if (!/^(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])$/.test(host) || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Host o puerto MongoDB no válido.');
  }
  if (![database, authSource].every(value => /^[a-zA-Z0-9_-]+$/.test(value)) || !['true', 'false'].includes(direct)) {
    throw new Error('Configuración MongoDB no válida.');
  }
  const username = env.MONGO_USERNAME || '';
  const password = env.MONGO_PASSWORD || '';
  if (Boolean(username) !== Boolean(password) || (env.NODE_ENV === 'production' && !username)) {
    throw new Error('Configura el usuario y la contraseña MongoDB del entorno.');
  }
  const credentials = username ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@` : '';
  return `mongodb://${credentials}${host}:${port}/${database}?authSource=${encodeURIComponent(authSource)}&directConnection=${direct}`;
};

export const connectDB = async () => {
  try {
    const uri = buildMongoUri();
    const dbName = process.env.MONGO_DB || 'tableu_db';
    const conn = await mongoose.connect(uri, {
      dbName,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000
    });
    console.log(`MongoDB Connected: ${conn.connection.host}/${conn.connection.name}`);
  } catch (error) {
    // Driver messages can contain the connection string. Keep credentials out of logs.
    console.error('Database connection failed:', error.name, 'code:', error.code ?? 'unavailable');
    throw error;
  }
};
