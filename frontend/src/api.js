const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001').replace(/\/+$/, '');
const APP_API_TOKEN = import.meta.env.VITE_APP_API_TOKEN || '';

async function apiFetch(path, options = {}) {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${APP_API_TOKEN}`,
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `HTTP ${res.status}`);
  }
  return res.json();
}

export function fetchDashboard() {
  return apiFetch('/api/dashboard');
}

export function fetchCourses() {
  return apiFetch('/api/courses');
}

export function triggerSync() {
  return apiFetch('/api/sync', { method: 'POST' });
}

export function toggleCompleteAssignment(assignmentId) {
  return apiFetch(`/api/assignments/${assignmentId}/toggle-complete`, { method: 'POST' });
}
