import { Router } from 'express';
import { overview } from '../controllers/dashboardController.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();
router.get('/overview', requireAuth, requireRole('admin'), asyncHandler(overview));
export default router;
