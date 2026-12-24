import mongoose from 'mongoose';

const productSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 140 },
  description: { type: String, required: true, trim: true, maxlength: 3000 },
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
  image: { type: String, required: true, trim: true, maxlength: 2048 },
  price: { type: Number, required: true, min: 0.01 },
  unit: { type: String, required: true, trim: true, maxlength: 20, default: 'kg' },
  stock: { type: Number, required: true, min: 0, validate: Number.isInteger, default: 0 },
  availability: { type: Boolean, default: true, index: true },
  rating: { type: Number, min: 0, max: 5, default: 0 },
  popularity: { type: Number, min: 0, default: 0 },
  active: { type: Boolean, default: true, index: true },
}, { timestamps: true });
productSchema.index({ name: 'text', description: 'text' });
productSchema.index({ active: 1, availability: 1, price: 1 });
export const Product = mongoose.model('Product', productSchema);
