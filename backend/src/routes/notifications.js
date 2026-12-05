const express = require('express');
const router = express.Router();
const c = require('../controllers/notificationsController');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

router.get('/', c.getMyNotifications);
router.patch('/:id/read', c.markNotificationRead);
router.post('/read-all', c.markAllNotificationsRead);

module.exports = router;
