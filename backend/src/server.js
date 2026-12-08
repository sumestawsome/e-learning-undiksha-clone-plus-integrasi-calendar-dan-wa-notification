import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import {
  buildDashboardResponse,
  getAssignmentsResponse,
  getCoursesResponse,
  syncNow,
} from './syncService.js';

const app = express();
app.use(cors());
app.use(express.json());

// Static Bearer Token Auth middleware for /api/* (except /api/health)
app.use('/api', (req, res, next) => {
  if (req.path === '/health') return next();

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token || token !== config.appApiToken) {
    return res.status(401).json({ error: 'Unauthorized: invalid or missing Bearer token' });
  }
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'elearning-undiksha-backend' });
});

app.get('/api/dashboard', (_req, res) => {
  res.json(buildDashboardResponse());
});

app.get('/api/courses', (_req, res) => {
  res.json(getCoursesResponse());
});

app.get('/api/assignments', (req, res) => {
  const { courseId, status } = req.query;
  res.json(getAssignmentsResponse({ courseId, status }));
});

app.post('/api/sync', async (_req, res) => {
  try {
    const result = await syncNow();
    res.json({ ...result, dashboard: buildDashboardResponse() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.listen(config.port, () => {
  console.log(`[Server] E-Learning Undiksha 2.0 backend running at http://localhost:${config.port}`);

  // Initial sync on startup
  syncNow()
    .then((r) =>
      console.log(
        `[Sync] Initial sync done: ${r.coursesCount} courses, ${r.assignmentsCount} assignments.`
      )
    )
    .catch((err) => console.error('[Sync] Initial sync failed:', err.message));

  // Background scheduler every SYNC_INTERVAL_MINUTES (default 20 minutes)
  const intervalMs = config.syncIntervalMinutes * 60 * 1000;
  setInterval(() => {
    console.log('[Scheduler] Running scheduled Moodle sync...');
    syncNow()
      .then((r) =>
        console.log(
          `[Scheduler] Sync complete: ${r.assignmentsCount} assignments, ${r.newAssignmentsCount} new.`
        )
      )
      .catch((err) => console.error('[Scheduler] Sync failed:', err.message));
  }, intervalMs);
});
