const express = require('express');
const { authenticate, authorize, rejectBranchScoped } = require('../middleware/auth');
const controller = require('../controllers/onboardingController');

const router = express.Router();
router.use(authenticate, authorize('admin', 'pastor'), rejectBranchScoped);
router.get('/', controller.getChecklist);
router.put('/steps/:step', controller.acknowledgeOptionalStep);

module.exports = router;
