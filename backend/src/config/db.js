import mongoose from 'mongoose';

export const connectDB = async () => {
  try {
    const uri = process.env.MONGO_URI || 'mongodb://localhost:27017/';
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
