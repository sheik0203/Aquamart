import { Router } from 'express';
import { body } from 'express-validator';
import { createCategory, deleteCategory, listCategories, updateCategory } from '../controllers/categoryController.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();
router.get('/', asyncHandler(listCategories));
router.post('/', requireAuth, requireRole('admin'), [body('name').trim().isLength({ min: 2, max: 80 }), body('description').optional().isString().isLength({ max: 500 }), body('image').optional().isURL({ protocols: ['http', 'https'], require_protocol: true }), validate], asyncHandler(createCategory));
router.put('/:id', requireAuth, requireRole('admin'), validateObjectId(), [body('name').optional().trim().isLength({ min: 2, max: 80 }), body('description').optional().isString().isLength({ max: 500 }), body('image').optional().isURL({ protocols: ['http', 'https'], require_protocol: true }), body('active').optional().isBoolean(), validate], asyncHandler(updateCategory));
router.delete('/:id', requireAuth, requireRole('admin'), validateObjectId(), asyncHandler(deleteCategory));
export default router;
