import { Category } from '../models/Category.js';
import { ApiError } from '../utils/ApiError.js';

export async function listCategories(_req, res) { res.json({ data: await Category.find({ active: true }).sort({ name: 1 }).lean() }); }
export async function createCategory(req, res) { res.status(201).json({ data: await Category.create(req.body) }); }
export async function updateCategory(req, res) {
  const category = await Category.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
  if (!category) throw new ApiError(404, 'Category not found.');
  res.json({ data: category });
}
export async function deleteCategory(req, res) {
  const category = await Category.findByIdAndUpdate(req.params.id, { active: false }, { new: true });
  if (!category) throw new ApiError(404, 'Category not found.');
  res.json({ data: { id: category.id } });
}
