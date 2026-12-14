const jwt = require('jsonwebtoken');
const { query } = require('../config/database');

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const { rows } = await query(
      `SELECT u.*,
         c.name as church_name, c.slug as church_slug, c.is_active as church_active, c.currency as church_currency,
         c.logo_url as church_logo_url, c.banner_url as church_banner_url, c.tagline as church_tagline, c.settings as church_settings,
         c.multi_branch_enabled, c.is_whitelisted, c.subscription_plan, c.subscription_expires_at,
         c.branch_limit, c.member_limit
       FROM users u
       JOIN churches c ON c.id = u.church_id
       WHERE u.id = $1 AND u.is_active = true`,
      [decoded.userId]
    );

    if (!rows[0]) {
      return res.status(401).json({ success: false, message: 'User not found or inactive' });
    }

    // Super admins bypass church-suspended check (they manage tenants)
    if (!rows[0].church_active && !rows[0].is_super_admin) {
      return res.status(403).json({ success: false, message: 'Church account is suspended' });
    }

    req.user = rows[0];
    if (rows[0].is_super_admin && decoded.isImpersonating && decoded.churchId) {
      req.churchId = decoded.churchId;
      req.user.role = 'head_pastor';
    } else {
      req.churchId = rows[0].church_id;
    }

    const tenantOverrides = [
      req.params?.churchId, req.params?.church_id,
      req.query?.churchId, req.query?.church_id,
      req.body?.churchId, req.body?.church_id,
    ].filter((value) => value !== undefined && value !== null && value !== '');
    const isScopedImpersonation = Boolean(rows[0].is_super_admin && decoded.isImpersonating);
    if ((!rows[0].is_super_admin || isScopedImpersonation) && tenantOverrides.some((tenantId) => tenantId !== req.churchId)) {
      return res.status(403).json({ success: false, message: 'Church scope violation' });
    }

    // License enforcement — block product use if no active license.
    // Exempt paths: auth, license intake, platform admin, public, contact,
    // member portal/auth, and self info endpoint.
    const LICENSE_EXEMPT = ['/api/auth', '/api/license', '/api/platform',
      '/api/public', '/api/contact', '/api/me', '/api/member-auth', '/api/giving', '/api/campaigns/public', '/api/subscription'];
    const path = req.originalUrl || '';
    const exempt = LICENSE_EXEMPT.some(p => path.startsWith(p));
    if (!exempt && !rows[0].is_super_admin && !rows[0].is_whitelisted) {
      const plan = rows[0].subscription_plan;
      const exp = rows[0].subscription_expires_at ? new Date(rows[0].subscription_expires_at) : null;
      const valid = plan && (!exp || exp > new Date());
      if (!valid) {
        return res.status(402).json({
          success: false,
          code: 'LICENSE_EXPIRED',
          message: plan
            ? 'Your license has expired. Please renew to continue using the product.'
            : 'No active license. Please request a license to continue.',
          data: { plan: plan || null, expiresAt: rows[0].subscription_expires_at || null },
        });
      }
    }

    // Branch context is pinned for branch roles and validated against the tenant for all others.
    const q = req.query || {};
    const explicitBranchIds = [q.branchId, q.branch_id, req.params?.branchId, req.params?.branch_id,
      req.body?.branchId, req.body?.branch_id]
      .filter((value) => value !== undefined && value !== null && value !== '');
    const branchScopedRoles = ['branch_admin', 'branch_pastor'];
    if (branchScopedRoles.includes(rows[0].role)) {
      if (!rows[0].branch_id) {
        return res.status(403).json({ success: false, message: 'This branch account has no branch assignment' });
      }
      req.branchId = rows[0].branch_id || null;
      if (explicitBranchIds.some((branchId) => branchId !== req.branchId)) {
        return res.status(403).json({ success: false, message: 'Branch scope violation' });
      }
    } else {
      req.branchId = explicitBranchIds[0] || null;
      if (explicitBranchIds.length) {
        const branches = await query('SELECT id FROM branches WHERE id = ANY($1::uuid[]) AND church_id = $2', [
          [...new Set(explicitBranchIds)], req.churchId,
        ]);
        if (branches.rows.length !== new Set(explicitBranchIds).size) {
          return res.status(403).json({ success: false, message: 'Branch does not belong to this church' });
        }
      }
    }
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Token expired' });
    }
    return res.status(401).json({ success: false, message: 'Invalid token' });
  }
};

const ADMIN_ROLES = ['senior_pastor', 'head_pastor', 'admin', 'church_admin'];
const BRANCH_SCOPED_ROLES = ['branch_admin', 'branch_pastor'];

const authorize = (...roles) => {
  const allowed = roles.flat();
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthenticated' });
    }
    if (req.user?.is_super_admin) return next();

    const userRole = req.user.role;

    // Church-wide Admins & Senior/Head Pastors have compound access
    if (ADMIN_ROLES.includes(userRole)) {
      return next();
    }

    // Match exact role or standard scoped aliases
    const isAllowed = allowed.some((role) => {
      if (role === userRole) return true;
      if (role === 'admin' && ADMIN_ROLES.includes(userRole)) return true;
      if (role === 'finance' && ['finance', 'financial_team', 'accountant'].includes(userRole)) return true;
      if (role === 'pastor' && (userRole === 'pastor' || userRole === 'branch_pastor')) return true;
      if (role === 'hod' && userRole === 'branch_admin') return true;
      return false;
    });

    if (!isAllowed) {
      return res.status(403).json({
        success: false,
        message: `Role '${userRole}' is not authorized for this action`
      });
    }
    next();
  };
};

// Blocks branch-scoped roles (branch_admin, branch_pastor) from church-wide admin mutations
const rejectBranchScoped = (req, res, next) => {
  if (req.user?.is_super_admin) return next();
  if (BRANCH_SCOPED_ROLES.includes(req.user?.role)) {
    return res.status(403).json({
      success: false,
      message: 'Church-wide administrator permissions are required for this action',
    });
  }
  next();
};

const requireSuperAdmin = (req, res, next) => {
  if (!req.user?.is_super_admin) {
    return res.status(403).json({ success: false, message: 'Super admin only' });
  }
  next();
};

// Ensure user can only access their own church's data
const tenantGuard = (req, res, next) => {
  if (req.user?.is_super_admin) return next();
  if (req.params.churchId && req.params.churchId !== req.churchId) {
    return res.status(403).json({ success: false, message: 'Access denied' });
  }
  next();
};

module.exports = { authenticate, authorize, rejectBranchScoped, requireSuperAdmin, tenantGuard, ADMIN_ROLES };
