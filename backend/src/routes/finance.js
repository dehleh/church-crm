// finance.js
const express = require('express');
const router = express.Router();
const c = require('../controllers/financeController');
const { authenticate, authorize, rejectBranchScoped } = require('../middleware/auth');
const { body } = require('express-validator');
const { handleValidationErrors } = require('../middleware/errorHandler');

router.use(authenticate);

router.get('/controls', authorize('admin', 'pastor', 'finance'), c.getFinanceControls);
router.put('/controls', authorize('admin', 'pastor'), rejectBranchScoped, [
  body('requireApproval').isBoolean(),
], handleValidationErrors, c.updateFinanceControls);
router.post('/transactions/:id/approve', authorize('admin', 'pastor'), c.approveTransaction);
router.post('/transactions/:id/reverse', authorize('admin', 'pastor'), [
  body('reason').isString().trim().isLength({ min: 8, max: 500 }),
], handleValidationErrors, c.reverseTransaction);

/**
 * @swagger
 * /finance/summary:
 *   get:
 *     tags: [Finance]
 *     summary: Financial summary with trends
 *     parameters:
 *       - { in: query, name: period, schema: { type: string, enum: [week, month, year], default: month } }
 *     responses:
 *       200: { description: Financial summary }
 */
router.get('/summary', authorize('admin', 'pastor', 'finance'), c.getFinanceSummary);

/**
 * @swagger
 * /finance/transactions:
 *   get:
 *     tags: [Finance]
 *     summary: List transactions with filters
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: type, schema: { type: string, enum: [income, expense] } }
 *       - { in: query, name: startDate, schema: { type: string, format: date } }
 *       - { in: query, name: endDate, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: Paginated transactions }
 *   post:
 *     tags: [Finance]
 *     summary: Record a new transaction
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [transactionType, amount]
 *             properties:
 *               transactionType: { type: string, enum: [income, expense] }
 *               amount: { type: number }
 *               accountId: { type: string, format: uuid }
 *               categoryId: { type: string, format: uuid }
 *               paymentMethod: { type: string, enum: [cash, transfer, card, cheque, ussd] }
 *     responses:
 *       201: { description: Transaction created }
 */
router.get('/transactions', authorize('admin', 'pastor', 'finance'), c.getTransactions);
router.post('/transactions', authorize('admin', 'pastor', 'finance'), [
  body('transactionType').notEmpty().isIn(['income', 'expense']),
  body('amount').isFloat({ gt: 0 }),
  body('paymentMethod').optional().isIn(['cash', 'transfer', 'card', 'cheque', 'ussd']),
], handleValidationErrors, c.createTransaction);

router.post('/service-collections', authorize('admin', 'pastor', 'finance'), [
  body('serviceType').optional().isIn(['sunday_service', 'midweek', 'special']),
  body('paymentMethod').optional().isIn(['cash', 'transfer', 'card', 'cheque', 'ussd']),
], handleValidationErrors, c.recordServiceCollection);

/**
 * @swagger
 * /finance/accounts:
 *   get:
 *     tags: [Finance]
 *     summary: List finance accounts
 *     responses:
 *       200: { description: Account list }
 *   post:
 *     tags: [Finance]
 *     summary: Create a finance account
 *     responses:
 *       201: { description: Account created }
 */
router.get('/accounts', authorize('admin', 'pastor', 'finance'), c.getAccounts);
router.post('/accounts', authorize('admin', 'pastor', 'finance'), [
  body('name').notEmpty().trim().escape(),
], handleValidationErrors, c.createAccount);

/**
 * @swagger
 * /finance/categories:
 *   get:
 *     tags: [Finance]
 *     summary: List giving categories
 *     responses:
 *       200: { description: Category list }
 */
router.get('/categories', authorize('admin', 'pastor', 'finance'), c.getCategories);
router.post('/categories', authorize('admin', 'pastor', 'finance'), [
  body('name').notEmpty().trim().escape(),
], handleValidationErrors, c.createCategory);

// CSV Import
const csv = require('../controllers/csvImportController');
router.post('/transactions/import', authorize('admin', 'pastor', 'finance'), csv.importTransactions);

const reconciliation = require('../controllers/reconciliationController');
router.get('/reconciliation', authorize('admin', 'pastor', 'finance'), reconciliation.listBatches);
router.post('/reconciliation/import', authorize('admin', 'pastor', 'finance'), reconciliation.importStatement);
router.get('/reconciliation/:batchId', authorize('admin', 'pastor', 'finance'), reconciliation.getBatch);
router.post('/reconciliation/:batchId/complete', authorize('admin', 'pastor', 'finance'), reconciliation.completeBatch);
router.post('/reconciliation/entries/:entryId/match', authorize('admin', 'pastor', 'finance'), [
  body('transactionId').isUUID(),
], handleValidationErrors, reconciliation.matchEntry);
router.post('/reconciliation/entries/:entryId/ignore', authorize('admin', 'pastor', 'finance'), [
  body('reason').isString().trim().isLength({ min: 5, max: 500 }),
], handleValidationErrors, reconciliation.ignoreEntry);

module.exports = router;
