import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function required(name) {
  const val = process.env[name];
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

export const config = {
  port: Number(process.env.PORT || 3001),
  moodleBaseUrl: (process.env.MOODLE_BASE_URL || 'https://elearning.undiksha.ac.id').replace(/\/+$/, ''),
  moodleWsToken: required('MOODLE_WSTOKEN'),
  moodleUserId: Number(required('MOODLE_USERID')),
  appApiToken: required('APP_API_TOKEN'),
  syncIntervalMinutes: Number(process.env.SYNC_INTERVAL_MINUTES || 20),
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
  },
  whatsapp: {
    webhookUrl: process.env.WA_WEBHOOK_URL || '',
    apiToken: process.env.WA_API_TOKEN || '',
    target: process.env.WA_TARGET || '',
  },
};
