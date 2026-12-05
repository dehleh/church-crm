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
const { ensureWeeklyServices, recordHeadcount } = require('../../src/controllers/eventsController');

function mockReqRes({ body = {}, params = {}, user = {} } = {}) {
  const req = {
    body,
    params,
    churchId: 'church-1',
    branchId: null,
    user: {
      id: 'user-1',
      first_name: 'Emmanuel',
      last_name: 'Okafor',
      role: 'admin',
      ...user,
    },
  };
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return { req, res };
}

describe('Weekly Service Auto-Creation & Headcount Recording', () => {
  afterEach(() => jest.clearAllMocks());

  it('idempotently creates Sunday and Midweek services for the current week when missing', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ settings: {} }] }) // church settings
      .mockResolvedValueOnce({ rows: [] }) // no existing weekly events this week
      .mockResolvedValueOnce({ rows: [{ id: 'ev-sun', event_type: 'sunday_service' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'ev-mid', event_type: 'midweek' }] });

    const { req, res } = mockReqRes();
    await ensureWeeklyServices(req, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      createdCount: 2,
    }));
    const insertCalls = db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO events'));
    expect(insertCalls).toHaveLength(2);
  });

  it('skips creating duplicates if Sunday and Midweek services already exist this week', async () => {
    const now = new Date();
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay(), 8, 0, 0, 0);
    const midweekDate = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 3, 18, 0, 0, 0);

    db.query
      .mockResolvedValueOnce({ rows: [{ settings: {} }] })
      .mockResolvedValueOnce({
        rows: [
          { id: 'ev-sun', event_type: 'sunday_service', start_datetime: weekStart.toISOString() },
          { id: 'ev-mid', event_type: 'midweek', start_datetime: midweekDate.toISOString() },
        ],
      });

    const { req, res } = mockReqRes();
    await ensureWeeklyServices(req, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      createdCount: 0,
    }));
  });

  it('persists countingTiming and full demographic breakdown on recordHeadcount', async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: 'ev-1', actual_attendance: 320 }],
    });

    const { req, res } = mockReqRes({
      params: { id: 'ev-1' },
      body: {
        men: 100,
        women: 140,
        children: 65,
        visitors: 15,
        online: 85,
        countingTiming: 'during_sermon',
        notes: 'High Spirit service',
      },
    });

    await recordHeadcount(req, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    const [, params] = db.query.mock.calls[0];
    expect(params[0]).toBe(320); // in-person total
    const savedBreakdown = JSON.parse(params[1]);
    expect(savedBreakdown).toMatchObject({
      men: 100,
      women: 140,
      children: 65,
      visitors: 15,
      online: 85,
      total_in_person: 320,
      total_overall: 405,
      counting_timing: 'during_sermon',
      counted_by: 'Emmanuel Okafor',
    });
  });
});
