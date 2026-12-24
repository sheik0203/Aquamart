import { Router } from 'express';
import { body, param, query } from 'express-validator';
import { createProduct, deleteProduct, getProduct, listProducts, updateProduct } from '../controllers/productController.js';
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();
const productRules = [body('name').trim().isLength({ min: 2, max: 140 }), body('description').trim().isLength({ min: 3, max: 3000 }), body('category').notEmpty(), body('image').isURL({ protocols: ['http', 'https'], require_protocol: true }).isLength({ max: 2048 }), body('price').isFloat({ gt: 0 }), body('unit').trim().isLength({ min: 1, max: 20 }), body('stock').isInt({ min: 0 }), body('rating').optional().isFloat({ min: 0, max: 5 }), body('popularity').optional().isInt({ min: 0 }), body('active').optional().isBoolean(), validate];
router.get('/', optionalAuth, [query('minPrice').optional().isFloat({ min: 0 }), query('maxPrice').optional().isFloat({ min: 0 }), query('sort').optional().isIn(['low', 'high', 'popular', 'newest']), validate], asyncHandler(listProducts));
router.get('/:id', validateObjectId(), asyncHandler(getProduct));
router.post('/', requireAuth, requireRole('admin'), productRules, asyncHandler(createProduct));
router.put('/:id', requireAuth, requireRole('admin'), validateObjectId(), productRules, asyncHandler(updateProduct));
router.delete('/:id', requireAuth, requireRole('admin'), validateObjectId(), asyncHandler(deleteProduct));
export default router;
