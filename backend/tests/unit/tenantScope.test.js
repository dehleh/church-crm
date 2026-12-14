const jwt = require('jsonwebtoken');
jest.mock('../../src/config/database', () => ({ query: jest.fn() }));

const db = require('../../src/config/database');
const { authenticate, authorize } = require('../../src/middleware/auth');

function response() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

function makeRequest({ user, query = {}, body = {}, params = {} }) {
  process.env.JWT_SECRET = 'tenant-scope-test-secret';
  const token = jwt.sign({ userId: 'user-1' }, process.env.JWT_SECRET);
  return {
    headers: { authorization: `Bearer ${token}` }, originalUrl: '/api/members',
    query, body, params, user: null, ip: '127.0.0.1',
    _authenticatedUser: user,
  };
}

const churchAdmin = {
  id: 'user-1', church_id: 'church-a', role: 'head_pastor', is_active: true,
  church_active: true, is_super_admin: false, is_whitelisted: true,
};
const branchUser = { ...churchAdmin, role: 'branch_admin', branch_id: 'branch-a' };

describe('authenticated tenant and branch scope', () => {
  beforeEach(() => jest.clearAllMocks());

  async function run(req, rows = [req._authenticatedUser]) {
    db.query.mockResolvedValueOnce({ rows });
    const res = response();
    const next = jest.fn();
    await authenticate(req, res, next);
    return { req, res, next };
  }

  it('rejects church scope overrides in request params, query, or body', async () => {
    const { res, next } = await run(makeRequest({ user: churchAdmin, body: { church_id: 'church-b' } }));
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Church scope violation' }));
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects branch-scoped users without an assigned branch', async () => {
    const { res, next } = await run(makeRequest({ user: { ...branchUser, branch_id: null } }));
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('pins branch-scoped roles against body and query branch overrides', async () => {
    const { req, res, next } = await run(makeRequest({ user: branchUser, body: { branchId: 'branch-b' } }));
    expect(res.status).toHaveBeenCalledWith(403);
    expect(req.branchId).toBe('branch-a');
    expect(next).not.toHaveBeenCalled();
  });

  it('checks a church-wide user branch selector belongs to the authenticated church', async () => {
    const req = makeRequest({ user: churchAdmin, query: { branchId: 'branch-b' } });
    db.query.mockResolvedValueOnce({ rows: [churchAdmin] }).mockResolvedValueOnce({ rows: [] });
    const res = response();
    const next = jest.fn();
    await authenticate(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('enforces exact allowed roles for non-admin users', () => {
    const req = { user: { role: 'finance', is_super_admin: false } };
    const res = response();
    const next = jest.fn();
    authorize('admin', 'pastor')(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
