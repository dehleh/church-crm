const express = require('express');
const router = express.Router();
const c = require('../controllers/usersController');
const { authenticate, authorize, rejectBranchScoped } = require('../middleware/auth');
const { body } = require('express-validator');
const { handleValidationErrors } = require('../middleware/errorHandler');
router.use(authenticate);
router.get('/', authorize('admin', 'pastor'), rejectBranchScoped, c.getUsers);
router.post('/', authorize('admin', 'pastor'), rejectBranchScoped, [
  body('email').isEmail().normalizeEmail(),
  body('firstName').notEmpty().trim().escape(),
  body('lastName').notEmpty().trim().escape(),
  body('role').notEmpty().isIn(['senior_pastor', 'head_pastor', 'admin', 'pastor', 'director', 'finance', 'financial_team', 'hod', 'branch_pastor', 'branch_admin', 'member']),
], handleValidationErrors, c.inviteUser);
router.put('/:id', authorize('admin', 'pastor', 'senior_pastor', 'head_pastor'), rejectBranchScoped, [
  body('email').optional().isEmail().normalizeEmail(),
  body('firstName').optional().trim().escape(),
  body('lastName').optional().trim().escape(),
  body('role').optional().isIn(['senior_pastor', 'head_pastor', 'admin', 'pastor', 'director', 'finance', 'financial_team', 'hod', 'branch_pastor', 'branch_admin', 'member']),
], handleValidationErrors, c.updateUser);
router.post('/:id/reset-password', authorize('admin', 'pastor'), rejectBranchScoped, c.resetUserPassword);
router.delete('/:id', authorize('admin', 'pastor'), rejectBranchScoped, c.deleteUser);
module.exports = router;
