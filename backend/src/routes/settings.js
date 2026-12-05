const express = require('express');
const router = express.Router();
const c = require('../controllers/settingsController');
const { authenticate, authorize, rejectBranchScoped } = require('../middleware/auth');
const { upload, uploadFor } = require('../middleware/upload');
const { body } = require('express-validator');
const { handleValidationErrors } = require('../middleware/errorHandler');

router.use(authenticate);
router.get('/', c.getChurchSettings);
router.get('/stats', c.getChurchStats);
router.post('/upload-branding', authorize('admin', 'pastor', 'director'), rejectBranchScoped, uploadFor('branding'), upload.single('file'), c.uploadBrandingAsset);
router.get('/messaging', authorize('admin', 'pastor'), rejectBranchScoped, c.getMessagingConfig);
router.put('/messaging', authorize('admin', 'pastor'), rejectBranchScoped, c.updateMessagingConfig);
router.post('/messaging/test', authorize('admin', 'pastor'), rejectBranchScoped, c.testMessaging);
router.get('/messaging/email-status', authorize('admin', 'pastor'), rejectBranchScoped, c.getEmailStatus);
router.put('/church', authorize('admin', 'pastor'), rejectBranchScoped, [
  body('name').optional().trim(),
], handleValidationErrors, c.updateChurchSettings);
router.put('/profile', [
  body('firstName').optional().trim().escape(),
  body('lastName').optional().trim().escape(),
  body('email').optional().isEmail().normalizeEmail(),
], handleValidationErrors, c.updateProfile);
router.post('/change-password', [
  body('currentPassword').notEmpty(),
  body('newPassword').isLength({ min: 8 }),
], handleValidationErrors, c.changePassword);

module.exports = router;
