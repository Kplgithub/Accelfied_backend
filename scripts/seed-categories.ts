import { connectMongo, disconnectMongo } from '../src/db/mongo.js';
import { Cache } from '../src/lib/cache.js';
import { CategoryService } from '../src/modules/categories/category.service.js';

const uri = process.env.MONGO_URI;
if (!uri) throw new Error('MONGO_URI is required');

await connectMongo(uri);
const cache = Cache.create(process.env.REDIS_URL);
const inserted = await new CategoryService(cache).seed();
console.log(`Service taxonomy seeded: ${inserted} new services`);
await Promise.all([disconnectMongo(), cache.close()]);
