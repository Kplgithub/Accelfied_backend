import mongoose from 'mongoose';
import { connectMongo, disconnectMongo } from '../src/db/mongo.js';
// Importing the app registers every model.
import '../src/app.js';

const uri = process.env.MONGO_URI;
if (!uri) throw new Error('MONGO_URI is required');

await connectMongo(uri);
for (const model of Object.values(mongoose.models)) {
  await model.syncIndexes();
  console.log(`Indexes synced: ${model.modelName}`);
}
await disconnectMongo();
