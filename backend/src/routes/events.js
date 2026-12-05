const express = require('express');
const router = express.Router();
const c = require('../controllers/eventsController');
const { authenticate, authorize } = require('../middleware/auth');
const { body } = require('express-validator');
const { handleValidationErrors } = require('../middleware/errorHandler');

router.use(authenticate);
router.get('/stats', authorize('admin', 'pastor', 'director', 'hod', 'finance'), c.getEventStats);
router.post('/weekly/ensure', authorize('admin', 'pastor', 'director', 'hod'), c.ensureWeeklyServices);
router.get('/', authorize('admin', 'pastor', 'director', 'hod', 'finance'), c.getEvents);
router.post('/', authorize('admin', 'pastor', 'director', 'hod'), [
  body('title').notEmpty().trim().escape(),
  body().custom((value) => {
    if (!value.startDate && !value.startDatetime) {
      throw new Error('Start date/time is required');
    }
    return true;
  }),
], handleValidationErrors, c.createEvent);

router.put('/:id', authorize('admin', 'pastor', 'director', 'hod'), [
  body('title').optional().trim().escape(),
], handleValidationErrors, c.updateEvent);

router.delete('/:id', authorize('admin', 'pastor'), c.deleteEvent);

router.post('/:id/remind', authorize('head_pastor', 'pastor', 'director', 'hod'), c.triggerEventReminder);

router.post('/:id/attendance', authorize('head_pastor', 'pastor', 'director', 'hod'), [
  body('memberIds').isArray({ min: 1 }),
], handleValidationErrors, c.recordAttendance);
router.get('/:id/attendance', c.getEventAttendance);

router.get('/:id', c.getEventById);
router.post('/:id/headcount', authorize('head_pastor', 'pastor', 'director', 'hod', 'volunteer'), c.recordHeadcount);

module.exports = router;
