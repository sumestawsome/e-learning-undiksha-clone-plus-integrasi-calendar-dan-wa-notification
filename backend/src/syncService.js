import { config } from './config.js';
import { readDb, writeDb } from './db.js';
import { getAssignments, getCourseContents, getSubmissionStatus } from './moodleClient.js';
import { notifyNewAssignments } from './notifier.js';

let activeSyncPromise = null;

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function deriveStatus(submissionStatus, duedate, nowSec) {
  if (submissionStatus === 'submitted') return 'submitted';
  if (duedate > 0 && duedate < nowSec) return 'overdue';
  return 'pending';
}

export async function syncNow() {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    const prevDb = readDb();
    const isInitialSync = !prevDb.lastSyncAt;
    const nowSec = Math.floor(Date.now() / 1000);

    try {
      const assignPayload = await getAssignments();
      const rawCourses = Array.isArray(assignPayload?.courses) ? assignPayload.courses : [];

      // Fetch course contents (materials & activities) per course
      const courseContentsList = await mapWithConcurrency(rawCourses, 6, async (course) => {
        try {
          const sections = await getCourseContents(course.id);
          return Array.isArray(sections)
            ? sections.map((sec) => ({
                id: sec.id,
                name: sec.name,
                section: sec.section,
                modules: Array.isArray(sec.modules)
                  ? sec.modules.map((m) => ({
                      id: m.id,
                      name: m.name,
                      modname: m.modname,
                      url: m.url || null,
                    }))
                  : [],
              }))
            : [];
        } catch (err) {
          console.warn(`[Sync] Failed core_course_get_contents for course ${course.id}:`, err.message);
          return [];
        }
      });

      const flatAssignments = [];
      const courses = rawCourses.map((course, idx) => {
        const courseAssignments = Array.isArray(course.assignments) ? course.assignments : [];
        for (const a of courseAssignments) {
          flatAssignments.push({
            id: a.id,
            cmid: a.cmid,
            courseId: course.id,
            courseName: course.fullname,
            courseShortName: course.shortname,
            name: a.name,
            intro: a.intro || '',
            introAttachments: Array.isArray(a.introattachments)
              ? a.introattachments.map((f) => ({
                  filename: f.filename,
                  fileurl: f.fileurl,
                  filesize: f.filesize,
                }))
              : [],
            duedate: Number(a.duedate || 0),
            allowsubmissionsfromdate: Number(a.allowsubmissionsfromdate || 0),
            cutoffdate: Number(a.cutoffdate || 0),
            timemodified: Number(a.timemodified || 0),
            url: `${config.moodleBaseUrl}/mod/assign/view.php?id=${a.cmid}`,
          });
        }

        const sections = courseContentsList[idx] || [];
        const moduleCount = sections.reduce((sum, s) => sum + s.modules.length, 0);

        return {
          id: course.id,
          fullname: course.fullname,
          shortname: course.shortname,
          assignmentCount: courseAssignments.length,
          moduleCount,
          sections,
        };
      });

      // Fetch submission status for each assignment
      const enrichedAssignments = await mapWithConcurrency(flatAssignments, 6, async (assign) => {
        try {
          const statusData = await getSubmissionStatus(assign.id);
          const subStatus =
            statusData?.lastattempt?.submission?.status ||
            statusData?.lastattempt?.teamsubmission?.status ||
            'new';
          const gradingStatus = statusData?.lastattempt?.gradingstatus || 'notgraded';
          const submittedAt = Number(
            statusData?.lastattempt?.submission?.timemodified ||
              statusData?.lastattempt?.teamsubmission?.timemodified ||
              0
          );

          return {
            ...assign,
            submissionStatus: subStatus,
            gradingStatus,
            submittedAt,
            status: deriveStatus(subStatus, assign.duedate, nowSec),
          };
        } catch (err) {
          console.warn(`[Sync] Failed submission status for assign ${assign.id}:`, err.message);
          return {
            ...assign,
            submissionStatus: 'unknown',
            gradingStatus: 'unknown',
            submittedAt: 0,
            status: deriveStatus('new', assign.duedate, nowSec),
          };
        }
      });

      // Sort assignments: upcoming deadlines first, then no-deadline, then past
      enrichedAssignments.sort((a, b) => {
        const aFuture = a.duedate >= nowSec ? 0 : a.duedate === 0 ? 1 : 2;
        const bFuture = b.duedate >= nowSec ? 0 : b.duedate === 0 ? 1 : 2;
        if (aFuture !== bFuture) return aFuture - bFuture;
        if (aFuture === 0) return a.duedate - b.duedate;
        return b.duedate - a.duedate;
      });

      // Diff Checker for new assignment IDs
      const seenSet = new Set(prevDb.notifiedAssignmentIds || []);
      const newAssignments = enrichedAssignments.filter((a) => !seenSet.has(a.id));

      let notificationResults = [];
      if (isInitialSync) {
        console.log(`[DiffChecker] Initial sync seeded ${enrichedAssignments.length} existing assignments.`);
      } else if (newAssignments.length > 0) {
        notificationResults = await notifyNewAssignments(newAssignments);
      }

      for (const a of enrichedAssignments) {
        seenSet.add(a.id);
      }

      const nextDb = {
        lastSyncAt: new Date().toISOString(),
        syncStatus: 'ok',
        lastError: null,
        courses,
        assignments: enrichedAssignments,
        notifiedAssignmentIds: Array.from(seenSet),
      };

      writeDb(nextDb);
      return {
        ok: true,
        lastSyncAt: nextDb.lastSyncAt,
        coursesCount: courses.length,
        assignmentsCount: enrichedAssignments.length,
        newAssignmentsCount: isInitialSync ? 0 : newAssignments.length,
        notificationResults,
      };
    } catch (err) {
      const failedDb = {
        ...prevDb,
        syncStatus: 'error',
        lastError: err.message,
      };
      writeDb(failedDb);
      throw err;
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}

export function buildDashboardResponse() {
  const db = readDb();
  const nowSec = Math.floor(Date.now() / 1000);

  // Recompute status dynamically against current time
  const assignments = (db.assignments || []).map((a) => ({
    ...a,
    status: deriveStatus(a.submissionStatus, a.duedate, nowSec),
  }));

  const activeAssignments = assignments.filter((a) => a.duedate === 0 || a.duedate >= nowSec);
  const unsubmittedActive = activeAssignments.filter((a) => a.status !== 'submitted');
  const submittedAll = assignments.filter((a) => a.status === 'submitted');

  const upcomingUnsubmitted = unsubmittedActive
    .filter((a) => a.duedate > 0)
    .sort((a, b) => a.duedate - b.duedate);

  const nearestDeadline = upcomingUnsubmitted[0] || null;

  return {
    lastSyncAt: db.lastSyncAt,
    syncStatus: db.syncStatus,
    lastError: db.lastError,
    stats: {
      totalActive: activeAssignments.length,
      unsubmitted: unsubmittedActive.length,
      submitted: submittedAll.length,
      totalAll: assignments.length,
      nearestDeadline,
    },
    courses: (db.courses || []).map(({ sections, ...rest }) => rest),
    assignments,
  };
}

export function getCoursesResponse() {
  const db = readDb();
  return {
    lastSyncAt: db.lastSyncAt,
    courses: db.courses || [],
  };
}

export function getAssignmentsResponse({ courseId, status } = {}) {
  const { lastSyncAt, assignments } = buildDashboardResponse();
  let filtered = assignments;

  if (courseId && courseId !== 'all') {
    const cid = Number(courseId);
    filtered = filtered.filter((a) => a.courseId === cid);
  }

  if (status && status !== 'all') {
    filtered = filtered.filter((a) => a.status === status);
  }

  return {
    lastSyncAt,
    count: filtered.length,
    assignments: filtered,
  };
}
