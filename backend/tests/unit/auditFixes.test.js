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
const { getBudgetPerformanceReport } = require('../../src/controllers/reportsController');
const {
  listMyTestimonies,
  submitMyTestimony,
  listMyFacilityIncidents,
  submitFacilityIncident,
} = require('../../src/controllers/memberPortalController');

function mockReqRes(body = {}, queryParams = {}, member = null) {
  const req = {
    body,
    query: queryParams,
    params: {},
    churchId: 'church-1',
    branchId: null,
    member: member || {
      id: 'member-1',
      church_id: 'church-1',
      branch_id: 'branch-1',
      first_name: 'Grace',
      last_name: 'Adeyemi',
      phone: '+2348000000000',
      email: 'grace@tbc.ng',
    },
  };
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return { req, res };
}

describe('Audit Fix Regressions', () => {
  afterEach(() => jest.clearAllMocks());

  describe('reportsController.getBudgetPerformanceReport', () => {
    it('returns empty departmentUtilization array instead of hardcoded mock data when no budgets exist', async () => {
      db.query.mockResolvedValueOnce({ rows: [] });
      const { req, res } = mockReqRes({}, { year: '2026' });

      await getBudgetPerformanceReport(req, res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: {
          totalApproved: 0,
          totalSpent: 0,
          variance: 0,
          overallUtilization: 0,
          budgets: [],
          departmentUtilization: [],
        },
      });
    });
  });

  describe('Member Portal Testimonies & Facility Whistleblower', () => {
    it('submits a member testimony with pending_review status', async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: 'test-1', title: 'Healing Testimony', status: 'pending_review', is_anonymous: false }],
      });
      const { req, res } = mockReqRes({
        title: 'Healing Testimony',
        content: 'God healed me completely!',
        category: 'healing',
      });

      await submitMyTestimony(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('lists approved church testimonies and own submissions', async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: 'test-1', title: 'Healing Testimony', is_mine: true }],
      });
      const { req, res } = mockReqRes();

      await listMyTestimonies(req, res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: [{ id: 'test-1', title: 'Healing Testimony', is_mine: true }],
      });
    });

    it('submits anonymous facility whistleblower incident without storing reporter_member_id', async () => {
      db.query.mockResolvedValueOnce({
        rows: [{ id: 'inc-1', title: 'Broken Chair', is_anonymous: true, reporter_member_id: null }],
      });
      const { req, res } = mockReqRes({
        facilityLocation: 'Main Hall Gallery',
        title: 'Broken Chair',
        description: 'Armrest detached on row 4',
        isAnonymous: true,
      });

      await submitFacilityIncident(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      const insertArgs = db.query.mock.calls[0][1];
      expect(insertArgs).toContain('Anonymous Church Member');
      expect(insertArgs[12]).toBeNull(); // reporter_member_id is null when anonymous
    });

    it('lists member submitted facility incidents', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ id: 'inc-2', title: 'Leaking pipe' }] });
      const { req, res } = mockReqRes();

      await listMyFacilityIncidents(req, res);

      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: [{ id: 'inc-2', title: 'Leaking pipe' }],
      });
    });
  });
});
