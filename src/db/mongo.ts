import mongoose from 'mongoose';

mongoose.set('strictQuery', true);

export async function connectMongo(uri: string): Promise<typeof mongoose> {
  return mongoose.connect(uri, {
    maxPoolSize: 50,
    minPoolSize: 5,
    serverSelectionTimeoutMS: 10_000,
    // Indexes are built by `npm run db:indexes` in production, never on boot.
    autoIndex: process.env.NODE_ENV !== 'production',
  });
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
