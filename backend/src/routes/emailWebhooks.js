const express = require('express');
const rateLimit = require('express-rate-limit');
const { receiveEmailWebhook } = require('../controllers/emailWebhookController');

const router = express.Router();
router.post('/:churchId/:provider', rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
}), receiveEmailWebhook);

module.exports = router;
