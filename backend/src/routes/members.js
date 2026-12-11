const express = require('express');
const router = express.Router();
const c = require('../controllers/membersController');
const { authenticate, authorize } = require('../middleware/auth');
const { body } = require('express-validator');
const { handleValidationErrors } = require('../middleware/errorHandler');
const { upload, uploadFor } = require('../middleware/upload');

router.use(authenticate);

// Member Photo Upload
router.post('/upload-photo', authorize('admin', 'pastor', 'director', 'hod'),
  uploadFor('avatars'), upload.single('photo'), (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });
    const photoUrl = `/uploads/avatars/${req.file.filename}`;
    return res.json({ success: true, photoUrl, data: { photoUrl } });
  }
);

/**
 * @swagger
 * /members/stats:
 *   get:
 *     tags: [Members]
 *     summary: Get member statistics
 *     responses:
 *       200: { description: Member stats }
 */
router.get('/stats', authorize('admin', 'pastor', 'director', 'hod'), c.getMemberStats);
router.get('/birthdays', authorize('admin', 'pastor', 'director', 'hod'), c.getUpcomingBirthdays);
router.post('/:id/birthday-wish', authorize('admin', 'pastor', 'director', 'hod'), c.sendBirthdayWish);
router.get('/anniversaries', authorize('admin', 'pastor', 'director', 'hod'), c.getUpcomingAnniversaries);
router.post('/:id/anniversary-wish', authorize('admin', 'pastor', 'director', 'hod'), c.sendAnniversaryWish);
router.post('/:id/link-spouse', authorize('admin', 'pastor', 'director', 'hod'), c.linkSpouse);
router.get('/:id/family', authorize('admin', 'pastor', 'director', 'hod'), c.getFamily);

/**
 * @swagger
 * /members:
 *   get:
 *     tags: [Members]
 *     summary: List members with pagination & filters
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20 } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string, enum: [active, inactive, transferred, deceased] } }
 *       - { in: query, name: branchId, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Paginated member list
 *   post:
 *     tags: [Members]
 *     summary: Create a new member
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [firstName, lastName]
 *             properties:
 *               firstName: { type: string }
 *               lastName: { type: string }
 *               email: { type: string, format: email }
 *               phone: { type: string }
 *               gender: { type: string, enum: [male, female] }
 *               branchId: { type: string, format: uuid }
 *     responses:
 *       201: { description: Member created }
 */
router.get('/', authorize('admin', 'pastor', 'director', 'hod'), c.getMembers);
router.post('/', authorize('admin', 'pastor', 'director', 'hod'), [
  body('firstName').notEmpty().trim().escape(),
  body('lastName').notEmpty().trim().escape(),
  body('email').optional({ values: 'null' }).isEmail().normalizeEmail(),
  body('phone').optional({ values: 'null' }).trim(),
  body('gender').optional().isIn(['male', 'female']),
  body('emailMarketingConsent').optional().isBoolean(),
], handleValidationErrors, c.createMember);

/**
 * @swagger
 * /members/{id}:
 *   get:
 *     tags: [Members]
 *     summary: Get a single member
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Member details }
 *       404: { description: Not found }
 *   put:
 *     tags: [Members]
 *     summary: Update a member
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Member updated }
 *   delete:
 *     tags: [Members]
 *     summary: Deactivate a member (soft delete)
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Member deactivated }
 */
router.get('/:id', authorize('admin', 'pastor', 'director', 'hod'), c.getMember);
router.put('/:id', authorize('admin', 'pastor', 'director', 'hod'), [
  body('firstName').optional().trim().escape(),
  body('lastName').optional().trim().escape(),
  body('email').optional({ values: 'null' }).isEmail().normalizeEmail(),
  body('gender').optional().isIn(['male', 'female']),
  body('emailMarketingConsent').optional().isBoolean(),
], handleValidationErrors, c.updateMember);
router.delete('/:id', authorize('admin', 'pastor'), c.deleteMember);

// Dedicated Virtual Bank Account for Giving
router.get('/:id/virtual-account', authorize('admin', 'pastor', 'director', 'hod', 'finance'), c.getMemberVirtualAccount);
router.post('/:id/virtual-account', authorize('admin', 'pastor', 'director', 'hod', 'finance'), c.assignMemberVirtualAccount);

// CSV Import
const csv = require('../controllers/csvImportController');
router.post('/import', authorize('admin', 'pastor', 'director', 'hod'), csv.importMembers);

module.exports = router;
