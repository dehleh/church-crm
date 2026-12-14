const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const { authenticate, authorize, rejectBranchScoped } = require('../middleware/auth');
const { handleValidationErrors } = require('../middleware/errorHandler');
const controller = require('../controllers/dataManagementController');

const router = express.Router();
router.use(authenticate, authorize('admin'), rejectBranchScoped);
router.get('/retention', controller.getRetention);
router.put('/retention', [
  body('inactiveMemberDays').optional({ values: 'falsy' }).isInt({ min: 90, max: 3650 }),
  body('inactiveVisitorDays').optional({ values: 'falsy' }).isInt({ min: 90, max: 3650 }),
  body('communicationsDays').optional({ values: 'falsy' }).isInt({ min: 90, max: 3650 }),
], handleValidationErrors, controller.updateRetention);
router.get('/export', rateLimit({ windowMs: 60 * 60 * 1000, max: 3, standardHeaders: true, legacyHeaders: false }), controller.exportChurchData);
router.get('/privacy-requests', controller.listPrivacyRequests);
router.post('/privacy-requests/members/:memberId', [
  body('reason').isString().trim().isLength({ min: 8, max: 1000 }),
], handleValidationErrors, controller.requestMemberErasure);
router.post('/privacy-requests/:requestId/review', [
  body('decision').isIn(['approve', 'reject']),
  body('note').isString().trim().isLength({ min: 5, max: 1000 }),
], handleValidationErrors, controller.reviewPrivacyRequest);

module.exports = router;
