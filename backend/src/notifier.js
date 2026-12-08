import { config } from './config.js';

function formatDeadline(unixSeconds) {
  if (!unixSeconds || unixSeconds <= 0) return 'Tanpa batas waktu';
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: 'Asia/Makassar',
  }).format(new Date(unixSeconds * 1000)) + ' WITA';
}

function buildPlainMessage(assignment) {
  return [
    'TUGAS BARU E-LEARNING UNDIKSHA',
    `Mata Kuliah : ${assignment.courseName}`,
    `Judul Tugas : ${assignment.name}`,
    `Deadline    : ${formatDeadline(assignment.duedate)}`,
    `Link        : ${assignment.url}`,
  ].join('\n');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildTelegramHtml(assignment) {
  return [
    '<b>TUGAS BARU E-LEARNING UNDIKSHA</b>',
    `<b>Mata Kuliah:</b> ${escapeHtml(assignment.courseName)}`,
    `<b>Judul Tugas:</b> ${escapeHtml(assignment.name)}`,
    `<b>Deadline:</b> ${escapeHtml(formatDeadline(assignment.duedate))}`,
    `<a href="${assignment.url}">Buka Halaman Tugas</a>`,
  ].join('\n');
}

async function sendTelegram(assignment) {
  const { botToken, chatId } = config.telegram;
  if (!botToken || !chatId) return { sent: false, reason: 'not_configured' };

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: buildTelegramHtml(assignment),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Telegram HTTP ${res.status}: ${body}`);
  }
  return { sent: true };
}

async function sendWhatsApp(assignment) {
  const { webhookUrl, apiToken, target } = config.whatsapp;
  if (!webhookUrl || !apiToken || !target) return { sent: false, reason: 'not_configured' };

  // Compatible with Fonnte / standard WA Gateway JSON webhook
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: apiToken,
    },
    body: JSON.stringify({
      target,
      message: buildPlainMessage(assignment),
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`WhatsApp webhook HTTP ${res.status}: ${body}`);
  }
  return { sent: true };
}

/**
 * Send alerts for newly discovered assignments via configured channels.
 */
export async function notifyNewAssignments(newAssignments) {
  if (!newAssignments.length) return [];

  const results = [];
  for (const assignment of newAssignments) {
    console.log(
      `[DiffChecker] New assignment detected: [${assignment.id}] ${assignment.courseName} — ${assignment.name}`
    );

    const entry = { assignmentId: assignment.id, telegram: null, whatsapp: null };
    try {
      entry.telegram = await sendTelegram(assignment);
    } catch (err) {
      console.error('[Notifier] Telegram error:', err.message);
      entry.telegram = { sent: false, error: err.message };
    }

    try {
      entry.whatsapp = await sendWhatsApp(assignment);
    } catch (err) {
      console.error('[Notifier] WhatsApp error:', err.message);
      entry.whatsapp = { sent: false, error: err.message };
    }

    results.push(entry);
  }
  return results;
}
