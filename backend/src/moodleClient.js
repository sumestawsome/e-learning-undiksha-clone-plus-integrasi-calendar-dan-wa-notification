import { config } from './config.js';

/**
 * Call a Moodle Web Service REST function and return parsed JSON.
 */
export async function callMoodle(wsfunction, params = {}) {
  const url = new URL(`${config.moodleBaseUrl}/webservice/rest/server.php`);
  url.searchParams.set('wstoken', config.moodleWsToken);
  url.searchParams.set('wsfunction', wsfunction);
  url.searchParams.set('moodlewsrestformat', 'json');

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  }

  const res = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(30000),
  });

  if (!res.ok) {
    throw new Error(`Moodle HTTP ${res.status} on ${wsfunction}`);
  }

  const data = await res.json();
  if (data && typeof data === 'object' && data.exception) {
    throw new Error(`Moodle API error (${wsfunction}): ${data.errorcode} - ${data.message}`);
  }
  return data;
}

export async function getAssignments() {
  return callMoodle('mod_assign_get_assignments');
}

export async function getSubmissionStatus(assignId) {
  return callMoodle('mod_assign_get_submission_status', {
    assignid: assignId,
    userid: config.moodleUserId,
  });
}

export async function getCourseContents(courseId) {
  return callMoodle('core_course_get_contents', {
    courseid: courseId,
  });
}
