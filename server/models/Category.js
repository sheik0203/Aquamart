import mongoose from 'mongoose';

const categorySchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, unique: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  image: { type: String, trim: true, default: '' },
  active: { type: Boolean, default: true, index: true },
}, { timestamps: true });
categorySchema.index({ name: 'text', description: 'text' });
export const Category = mongoose.model('Category', categorySchema);
