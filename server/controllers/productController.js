import { Product } from "../models/Product.js";
import { Category } from "../models/Category.js";
import { ApiError } from "../utils/ApiError.js";

const activeFilter = { active: true, availability: true, stock: { $gt: 0 } };
async function resolveCategory(value) {
  if (!value) return undefined;
  const category = await Category.findOne({
    $or: [
      { _id: value.match(/^[a-f\d]{24}$/i) ? value : null },
      {
        name: new RegExp(
          `^${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
          "i",
        ),
      },
    ],
    active: true,
  });
  if (!category)
    throw new ApiError(400, "Unknown or inactive product category.");
  return category._id;
}
function productInput(body, category) {
  const {
    name,
    description,
    image,
    price,
    unit,
    stock,
    rating,
    popularity,
    active,
  } = body;
  return {
    name,
    description,
    image,
    price,
    unit,
    stock,
    rating,
    popularity,
    active,
    availability: Number(stock) > 0,
    category,
  };
}
export async function listProducts(req, res) {
  const filter =
    req.user?.role === "admin" && req.query.includeInactive === "true"
      ? {}
      : { ...activeFilter };
  const { q, minPrice, maxPrice, sort = "popular", category } = req.query;
  if (category) filter.category = await resolveCategory(category);
  if (q) filter.$text = { $search: q };
  if (minPrice !== undefined || maxPrice !== undefined)
    filter.price = {
      ...(minPrice !== undefined ? { $gte: Number(minPrice) } : {}),
      ...(maxPrice !== undefined ? { $lte: Number(maxPrice) } : {}),
    };
  const sortOptions = {
    low: { price: 1 },
    high: { price: -1 },
    popular: { popularity: -1, rating: -1 },
    newest: { createdAt: -1 },
  };
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 50),
  );
  const [items, total] = await Promise.all([
    Product.find(filter)
      .populate("category", "name")
      .sort(sortOptions[sort] || sortOptions.popular)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
  ]);
  res.json({
    data: items,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
}
export async function getProduct(req, res) {
  const product = await Product.findOne({ _id: req.params.id, ...activeFilter })
    .populate("category", "name")
    .lean();
  if (!product) throw new ApiError(404, "Product not found.");
  res.json({ data: product });
}
export async function createProduct(req, res) {
  const category = await resolveCategory(req.body.category);
  const product = await Product.create(productInput(req.body, category));
  res.status(201).json({ data: await product.populate("category", "name") });
}
export async function updateProduct(req, res) {
  const category = await resolveCategory(req.body.category);
  const product = await Product.findByIdAndUpdate(
    req.params.id,
    productInput(req.body, category),
    { new: true, runValidators: true },
  ).populate("category", "name");
  if (!product) throw new ApiError(404, "Product not found.");
  res.json({ data: product });
}
export async function deleteProduct(req, res) {
  const product = await Product.findByIdAndUpdate(
    req.params.id,
    { active: false, availability: false },
    { new: true },
  );
  if (!product) throw new ApiError(404, "Product not found.");
  res.json({ data: { id: product.id, message: "Product deactivated." } });
}
