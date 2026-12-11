const express = require('express');
const controller = require('../controllers/emailPreferenceController');

const router = express.Router();
router.get('/:token', controller.renderPreferences);
router.post('/:token', controller.updatePreferences);

module.exports = router;
