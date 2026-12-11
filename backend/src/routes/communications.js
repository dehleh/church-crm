const express = require('express');
const router = express.Router();
const c = require('../controllers/communicationsController');
const { authenticate, authorize } = require('../middleware/auth');
const { body } = require('express-validator');
const { handleValidationErrors } = require('../middleware/errorHandler');
const { upload, uploadFor } = require('../middleware/upload');
router.use(authenticate);

// Image upload for communications
router.post('/upload-image', authorize('head_pastor','pastor','director','hod'),
  uploadFor('media'), upload.single('image'), (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, message: 'No image uploaded' });
    const imageUrl = `/uploads/media/${req.file.filename}`;
    return res.json({ success: true, data: { imageUrl } });
  }
);

/**
 * @swagger
 * /communications/stats:
 *   get:
 *     tags: [Communications]
 *     summary: Communication statistics
 *     responses:
 *       200: { description: Stats }
 */
router.get('/stats', authorize('admin', 'pastor', 'director', 'hod'), c.getCommStats);

/**
 * @swagger
 * /communications:
 *   get:
 *     tags: [Communications]
 *     summary: List communications
 *     parameters:
 *       - { in: query, name: channel, schema: { type: string, enum: [email, sms, whatsapp, push, in_app] } }
 *       - { in: query, name: status, schema: { type: string, enum: [draft, scheduled, sent, failed] } }
 *     responses:
 *       200: { description: Communications list }
 *   post:
 *     tags: [Communications]
 *     summary: Compose a new message (saved as draft)
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, body, channel]
 *             properties:
 *               title: { type: string }
 *               body: { type: string }
 *               channel: { type: string, enum: [email, sms, whatsapp, push, in_app] }
 *               audience: { type: string, enum: [all, members, department, branch, custom] }
 *     responses:
 *       201: { description: Draft created }
 */
router.get('/', authorize('admin', 'pastor', 'director', 'hod'), c.getCommunications);
router.post('/', authorize('admin', 'pastor', 'director', 'hod'), [
  body('title').notEmpty().trim().escape(),
  body('body').notEmpty(),
  body('channel').notEmpty().isIn(['email', 'sms', 'whatsapp', 'push', 'in_app']),
  body('audience').optional().isIn([
    'all', 'members', 'first_timers', 'male_members', 'female_members', 'parents',
    'parents_children', 'parents_teens', 'teens',
    'department', 'group', 'branch', 'birthday', 'anniversary', 'custom',
    'hods', 'directors', 'pastors_ministers', 'all_leaders', 'workers', 'cell_leaders', 'designation'
  ]),
], handleValidationErrors, c.createCommunication);

// Preview audience size before sending
router.post('/preview-audience', async (req, res) => {
  try {
    const { audience, audienceFilter, channel } = req.body || {};
    let recipients = await c.resolveAudience(req.churchId, audience || 'all', audienceFilter || {});
    if (channel === 'email') recipients = await c.getEligibleEmailRecipients(req.churchId, recipients.filter((r) => r.email));
    const reachable = {
      email: recipients.filter(r => r.email).length,
      phone: recipients.filter(r => r.phone).length,
    };
    return res.json({ success: true, data: { total: recipients.length, reachable } });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to compute audience' });
  }
});

/**
 * @swagger
 * /communications/{id}/send:
 *   post:
 *     tags: [Communications]
 *     summary: Send a drafted communication
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Message sent }
 */
router.post('/:id/send', authorize('admin', 'head_pastor', 'pastor', 'director', 'hod'), c.sendCommunication);
router.get('/:id/deliveries', authorize('admin', 'head_pastor', 'pastor', 'director', 'hod'), c.getCommunicationDeliveries);

/**
 * @swagger
 * /communications/{id}:
 *   delete:
 *     tags: [Communications]
 *     summary: Delete a draft communication
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Draft deleted }
 */
router.delete('/:id', authorize('admin', 'head_pastor', 'pastor', 'director', 'hod'), c.deleteCommunication);

module.exports = router;
