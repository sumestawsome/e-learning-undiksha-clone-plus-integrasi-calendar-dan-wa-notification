# E-Learning Undiksha 2.0

Dashboard tugas, materi perkuliahan, notifikasi otomatis, dan feed kalender `.ics` untuk **E-Learning Undiksha** berbasis Moodle Mobile Web Service API.

## Arsitektur

- **`backend-php/`** — Backend **PHP 8+ Native** (tanpa Composer/Node.js) untuk shared hosting cPanel:
  - `index.php` & `.htaccess`: Router REST API (`/api/health`, `/api/dashboard`, `/api/courses`, `/api/courses/{id}/toggle-hide`, `/api/assignments`, `/api/sync`, `/api/calendar.ics`) dengan Bearer Token auth, CORS, dan proteksi akses langsung ke `.env` serta `data/`.
  - `sync.php`: Sinkronisasi paralel via PHP `curl_multi` ke `mod_assign_get_assignments`, `core_course_get_contents`, dan `mod_assign_get_submission_status` (bisa dijalankan via HTTP `POST /api/sync` maupun CLI Cron Job).
  - `db.php` & `config.php`: Penyimpanan JSON lokal (`data/db.json`) dengan `LOCK_EX` dan parser `.env` native.
- **`frontend/`** — Dashboard **React + Vite + Tailwind CSS** (Google Font **Sora**, flat high-contrast UI, sudut tajam `rounded-none`) siap deploy ke Cloudflare Pages:
  - Kartu statistik ringkas, countdown deadline real-time, filter mata kuliah & status pengerjaan, modal pratinjau instruksi tugas, tab materi mata kuliah, dan tombol **Sync Sekarang**.

## Fitur Utama

1. **Filter Semester & Tugas Bersih**: Menyaring mata kuliah sesuai `ACTIVE_SEMESTER_CODE` & `enddate`, serta membuang tugas template/dummy (`template`, `duedate === 0`, atau sebelum `SEMESTER_START_DATE`).
2. **Diff Checker Notifikasi (WhatsApp Fonnte & Telegram)**: Mengirim peringatan otomatis berisi nama mata kuliah, judul tugas, deadline WITA, dan link langsung saat tugas aktif baru terdeteksi.
3. **Feed Kalender `.ics`**: Endpoint `GET /api/calendar.ics?token=<APP_API_TOKEN>` yang dapat di-subscribe langsung ke Google Calendar.

## Setup Cepat

1. Salin `backend-php/.env.example` menjadi `backend-php/.env` dan isi `MOODLE_WSTOKEN`, `MOODLE_USERID`, `APP_API_TOKEN`, serta kredensial Telegram/Fonnte (opsional).
2. Salin `frontend/.env.example` menjadi `frontend/.env` dan sesuaikan `VITE_API_BASE_URL` & `VITE_APP_API_TOKEN`.
3. Jalankan lokal:
   ```powershell
   php -S localhost:8000 -t backend-php backend-php/index.php
   npm --prefix frontend run dev
   ```
