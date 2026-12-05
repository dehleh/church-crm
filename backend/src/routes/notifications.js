const express = require('express');
const router = express.Router();
const c = require('../controllers/notificationsController');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

router.get('/', c.getMyNotifications);
router.patch('/:id/read', c.markNotificationRead);
router.post('/read-all', c.markAllNotificationsRead);

router.get('/push/vapid-key', c.getVapidPublicKey);
router.get('/push/status', c.getPushStatus);
router.post('/push/subscribe', c.subscribePush);
router.post('/push/unsubscribe', c.unsubscribePush);
router.post('/push/test', c.sendTestPush);

module.exports = router;
