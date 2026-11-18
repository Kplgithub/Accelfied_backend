import { connectMongo, disconnectMongo } from '../src/db/mongo.js';
import { BlogImageModel } from '../src/modules/blog-images/blog-image.model.js';
import { BlogReadDayModel } from '../src/modules/blog-stats/blog-stats.model.js';
import { CategoryModel } from '../src/modules/categories/category.model.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { LeadModel } from '../src/modules/leads/lead.model.js';
import { ReviewModel } from '../src/modules/reviews/review.model.js';

const uri = process.env.MONGO_URI;
if (!uri) throw new Error('MONGO_URI is required');

await connectMongo(uri);
for (const model of [CategoryModel, CompanyModel, ReviewModel, LeadModel, BlogReadDayModel, BlogImageModel]) {
  await model.syncIndexes();
  console.log(`Indexes synced: ${model.modelName}`);
}
await disconnectMongo();
