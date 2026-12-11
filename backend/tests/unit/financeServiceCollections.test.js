require('../setup');

jest.mock('../../src/config/database', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
  pool: { on: jest.fn() },
}));

jest.mock('../../src/config/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), http: jest.fn(),
  stream: { write: jest.fn() },
}));

const db = require('../../src/config/database');
const { recordServiceCollection, getFinanceSummary } = require('../../src/controllers/financeController');

function mockReqRes({ body = {}, query = {}, user = {} } = {}) {
  const req = {
    body,
    query,
    churchId: 'church-1',
    branchId: null,
    user: { id: 'user-fin', role: 'financial_team', ...user },
  };
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return { req, res };
}

describe('Sunday & Midweek Service Income Collections', () => {
  let mockClient;

  beforeEach(() => {
    mockClient = {
      query: jest.fn(),
      release: jest.fn(),
    };
    db.getClient.mockResolvedValue(mockClient);
  });

  afterEach(() => jest.clearAllMocks());

  it('rejects empty/zero service collection submissions with 400', async () => {
    const { req, res } = mockReqRes({
      body: {
        serviceType: 'sunday_service',
        breakdown: { tithe: 0, offering: 0, seedsSown: 0, donations: 0 },
      },
    });

    await recordServiceCollection(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(db.getClient).not.toHaveBeenCalled();
  });

  it('records Tithe, Offering, Seeds Sown, and Donations for Sunday service and credits account balance', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ id: 'acc-1', branch_id: null }] }) // validate finance account ownership
      .mockResolvedValueOnce({ rows: [{ id: 'ev-sun-1', branch_id: null }] }) // validate event ownership
      .mockResolvedValueOnce({ rows: [{ settings: {} }] }) // approval policy
      .mockResolvedValueOnce({
        rows: [
          { id: 'cat-tithe', name: 'Tithe' },
          { id: 'cat-off', name: 'Offering' },
        ],
      }) // existing categories (Seeds Sown & Donations missing -> auto-created)
      .mockResolvedValueOnce({ rows: [{ id: 'tx-1', amount: 150000 }] }) // insert Tithe
      .mockResolvedValueOnce({ rows: [{ id: 'tx-2', amount: 85000 }] }) // insert Offering
      .mockResolvedValueOnce({ rows: [{ id: 'cat-seeds' }] }) // insert category Seeds Sown
      .mockResolvedValueOnce({ rows: [{ id: 'tx-3', amount: 40000 }] }) // insert Seeds Sown
      .mockResolvedValueOnce({ rows: [{ id: 'cat-don' }] }) // insert category Donations
      .mockResolvedValueOnce({ rows: [{ id: 'tx-4', amount: 25000 }] }) // insert Donations
      .mockResolvedValueOnce({ rows: [{ id: 'acc-1' }] }) // UPDATE finance_accounts
      .mockResolvedValueOnce({ rows: [] }) // finance audit log
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const { req, res } = mockReqRes({
      body: {
        serviceType: 'sunday_service',
        eventId: 'ev-sun-1',
        accountId: 'acc-1',
        transactionDate: '2026-12-06',
        paymentMethod: 'cash',
        breakdown: {
          tithe: 150000,
          offering: 85000,
          seedsSown: 40000,
          donations: 25000,
        },
      },
    });

    await recordServiceCollection(req, res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      count: 4,
      totalAmount: 300000,
    }));

    const accountUpdateCall = mockClient.query.mock.calls.find(([sql]) => sql.includes('UPDATE finance_accounts'));
    expect(accountUpdateCall[1]).toEqual([300000, 'acc-1', 'church-1']);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('includes byServiceType breakdown in getFinanceSummary', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ total_income: 500000, total_expense: 100000 }] })
      .mockResolvedValueOnce({ rows: [{ name: 'Tithe', total: 250000 }] })
      .mockResolvedValueOnce({
        rows: [
          { service_type: 'sunday_service', category_name: 'Tithe', total: 200000, count: 2 },
          { service_type: 'midweek', category_name: 'Seeds Sown', total: 50000, count: 1 },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const { req, res } = mockReqRes({ query: { period: 'month' } });
    await getFinanceSummary(req, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      data: expect.objectContaining({
        byServiceType: [
          { service_type: 'sunday_service', category_name: 'Tithe', total: 200000, count: 2 },
          { service_type: 'midweek', category_name: 'Seeds Sown', total: 50000, count: 1 },
        ],
      }),
    }));
  });
});
