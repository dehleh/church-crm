import axios from 'axios';
import toast from 'react-hot-toast';

const rawApiUrl = (import.meta.env.VITE_API_URL || '').trim();
const normalizedApiUrl = rawApiUrl
  ? (rawApiUrl.startsWith('http://') || rawApiUrl.startsWith('https://') ? rawApiUrl : `https://${rawApiUrl}`).replace(/\/+$/, '')
  : '';

export const API_BASE = normalizedApiUrl
  ? (normalizedApiUrl.endsWith('/api') ? normalizedApiUrl : `${normalizedApiUrl}/api`)
  : '/api';

/**
 * Resolves static asset URLs (e.g. /uploads/branding/...) against the backend host or CDN
 */
export const getAssetUrl = (url) => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }
  const base = normalizedApiUrl || '';
  if (url.startsWith('/')) {
    return `${base}${url}`;
  }
  return `${base}/${url}`;
};

const api = axios.create({
  baseURL: API_BASE,
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
});

let refreshPromise = null;

// Attach token to every request
api.interceptors.request.use(config => {
  const token = localStorage.getItem('accessToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Handle responses — detect if static server returned index.html instead of JSON
api.interceptors.response.use(
  res => {
    if (typeof res.data === 'string' && res.data.trim().startsWith('<!DOCTYPE html')) {
      const err = new Error(
        'Backend connection error: API request returned index.html instead of backend data. Please ensure VITE_API_URL is configured on church-crm-frontend in Railway.'
      );
      return Promise.reject(err);
    }
    return res;
  },
  async err => {
    const original = err.config;
    const isAuthRoute = original?.url?.includes('/auth/login') ||
      original?.url?.includes('/auth/register') ||
      original?.url?.includes('/auth/refresh');

    if (err.response?.status === 401 && !original?._retry && !isAuthRoute) {
      original._retry = true;
      try {
        const refreshToken = localStorage.getItem('refreshToken');
        if (!refreshToken) throw new Error('No refresh token');

        if (!refreshPromise) {
          refreshPromise = axios
            .post(`${API_BASE}/auth/refresh`, { refreshToken })
            .then(res => {
              const { accessToken, refreshToken: nextRefresh } = res.data?.data || {};
              if (accessToken) localStorage.setItem('accessToken', accessToken);
              if (nextRefresh) localStorage.setItem('refreshToken', nextRefresh);
              return accessToken;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }

        const newAccessToken = await refreshPromise;
        if (!newAccessToken) throw new Error('Token refresh failed');

        original.headers = original.headers || {};
        original.headers.Authorization = `Bearer ${newAccessToken}`;
        return api(original);
      } catch (refreshErr) {
        localStorage.clear();
        if (window.location.pathname.startsWith('/platform')) {
          window.location.href = '/platform/login';
        } else {
          window.location.href = '/login';
        }
        return Promise.reject(refreshErr);
      }
    }
    if (err.response?.status !== 401) {
      const data = err.response?.data;
      // License expired — redirect to dedicated screen
      if (err.response?.status === 402 && data?.code === 'LICENSE_EXPIRED') {
        if (window.location.pathname !== '/license-expired') {
          window.location.href = '/license-expired';
        }
        return Promise.reject(err);
      }
      let msg = data?.message || (err.message === 'Network Error' ? 'Unable to reach backend server. Please verify backend is online.' : 'Something went wrong');
      // Show field-level validation errors if present
      if (data?.errors?.length) {
        msg = data.errors.map(e => `${e.field}: ${e.message}`).join(', ');
      }
      if (!original?.suppressGlobalErrorToast) toast.error(msg);
    }
    return Promise.reject(err);
  }
);

export default api;
