import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  RefreshCw,
  Search,
} from 'lucide-react';
import { fetchCourses, fetchDashboard, toggleCompleteAssignment, triggerSync } from './api.js';
import { InstructionModal } from './components/InstructionModal.jsx';
import { cleanCourseTitle, formatCountdown, formatWitaDate } from './utils/time.js';

const STATUS_TABS = [
  { id: 'all', label: 'Semua' },
  { id: 'pending', label: 'Belum Dikerjakan' },
  { id: 'submitted', label: 'Sudah Dikumpulkan' },
  { id: 'overdue', label: 'Terlambat' },
];

export default function App() {
  const [dashboard, setDashboard] = useState(null);
  const [coursesDetail, setCoursesDetail] = useState([]);
  const [activeView, setActiveView] = useState('assignments'); // 'assignments' | 'courses'
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [error, setError] = useState('');

  const [selectedCourse, setSelectedCourse] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewAssignment, setPreviewAssignment] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Real-time countdown ticker
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [dashData, coursesData] = await Promise.all([fetchDashboard(), fetchCourses()]);
      setDashboard(dashData);
      setCoursesDetail(coursesData.courses || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSyncNow() {
    setSyncing(true);
    setError('');
    try {
      const res = await triggerSync();
      if (res.dashboard) {
        setDashboard(res.dashboard);
      } else {
        await loadAll();
      }
      const coursesData = await fetchCourses();
      setCoursesDetail(coursesData.courses || []);
    } catch (err) {
      setError(`Gagal sinkronisasi: ${err.message}`);
    } finally {
      setSyncing(false);
    }
  }

  async function handleToggleComplete(assignmentId) {
    setTogglingId(assignmentId);
    setError('');
    try {
      await toggleCompleteAssignment(assignmentId);
      const dashData = await fetchDashboard();
      setDashboard(dashData);
    } catch (err) {
      setError(`Gagal memperbarui status tugas: ${err.message}`);
    } finally {
      setTogglingId(null);
    }
  }

  const assignments = dashboard?.assignments || [];
  const courses = dashboard?.courses || [];
  const stats = dashboard?.stats || {
    totalActive: 0,
    unsubmitted: 0,
    submitted: 0,
    nearestDeadline: null,
  };

  const filteredAssignments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assignments.filter((a) => {
      if (selectedCourse !== 'all' && String(a.courseId) !== selectedCourse) return false;
      if (selectedStatus !== 'all' && a.status !== selectedStatus) return false;
      if (q) {
        const hay = `${a.name} ${a.courseName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assignments, selectedCourse, selectedStatus, searchQuery]);

  const nearestCountdown = stats.nearestDeadline
    ? formatCountdown(stats.nearestDeadline.duedate, nowMs)
    : null;

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#0A0A0A]">
      {/* Top Bar */}
      <header className="border-b border-[#0A0A0A] bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="inline-block bg-[#0A0A0A] px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest text-white">
                Undiksha 2.0
              </span>
              <span className="text-xs font-medium text-neutral-500">
                Moodle Mobile API Monitor
              </span>
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">
              Dashboard Tugas &amp; Perkuliahan
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="text-right text-xs text-neutral-500">
              <div>Sinkronisasi terakhir</div>
              <div className="font-semibold text-[#0A0A0A]">
                {dashboard?.lastSyncAt
                  ? new Intl.DateTimeFormat('id-ID', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(new Date(dashboard.lastSyncAt))
                  : 'Belum pernah'}
              </div>
            </div>
            <button
              onClick={handleSyncNow}
              disabled={syncing}
              className="inline-flex items-center gap-2 border border-[#0A0A0A] bg-[#0A0A0A] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-white transition-colors hover:bg-[#0047FF] hover:border-[#0047FF] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Menyinkronkan...' : 'Sync Sekarang'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {error && (
          <div className="mb-6 flex items-center justify-between border border-[#DC2626] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#DC2626]">
            <span>{error}</span>
            <button onClick={() => setError('')} className="underline">
              Tutup
            </button>
          </div>
        )}

        {/* Summary Stat Cards (Flat, sharp corners, high contrast) */}
        <section className="grid grid-cols-1 gap-px border border-[#0A0A0A] bg-[#0A0A0A] sm:grid-cols-2 lg:grid-cols-4">
          <div className="bg-white p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-neutral-500">
              <span>Total Tugas Aktif</span>
              <Clock className="h-4 w-4 text-[#0A0A0A]" />
            </div>
            <div className="mt-3 text-3xl font-bold tracking-tight">{stats.totalActive}</div>
            <div className="mt-1 text-xs text-neutral-500">
              Dari total {stats.totalAll || assignments.length} tugas tercatat
            </div>
          </div>

          <div className="bg-white p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-neutral-500">
              <span>Belum Dikerjakan</span>
              <AlertTriangle className="h-4 w-4 text-[#DC2626]" />
            </div>
            <div className="mt-3 text-3xl font-bold tracking-tight text-[#DC2626]">
              {stats.unsubmitted}
            </div>
            <div className="mt-1 text-xs text-neutral-500">Tugas aktif belum disubmit</div>
          </div>

          <div className="bg-white p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-neutral-500">
              <span>Sudah Dikumpulkan</span>
              <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
            </div>
            <div className="mt-3 text-3xl font-bold tracking-tight text-[#16A34A]">
              {stats.submitted}
            </div>
            <div className="mt-1 text-xs text-neutral-500">Status submission: submitted</div>
          </div>

          <div className="bg-[#0A0A0A] p-5 text-white">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-neutral-400">
              <span>Deadline Terdekat</span>
              <span className="h-2 w-2 bg-[#0047FF]" />
            </div>
            {stats.nearestDeadline ? (
              <>
                <div className="mt-2 text-2xl font-bold tracking-tight text-[#60A5FA]">
                  {nearestCountdown?.label}
                </div>
                <div className="mt-1 truncate text-xs font-medium text-neutral-200">
                  {stats.nearestDeadline.name}
                </div>
                <div className="truncate text-[11px] text-neutral-400">
                  {cleanCourseTitle(stats.nearestDeadline.courseName).title}
                </div>
              </>
            ) : (
              <div className="mt-3 text-sm font-medium text-neutral-300">
                Tidak ada deadline aktif
              </div>
            )}
          </div>
        </section>

        {/* View Switcher */}
        <div className="mt-6 flex items-center justify-between border-b border-[#D4D4D8]">
          <div className="flex">
            <button
              onClick={() => setActiveView('assignments')}
              className={`border-b-2 px-4 py-3 text-xs font-semibold uppercase tracking-wider transition-colors ${
                activeView === 'assignments'
                  ? 'border-[#0A0A0A] text-[#0A0A0A]'
                  : 'border-transparent text-neutral-500 hover:text-[#0A0A0A]'
              }`}
            >
              Daftar Tugas ({filteredAssignments.length})
            </button>
            <button
              onClick={() => setActiveView('courses')}
              className={`border-b-2 px-4 py-3 text-xs font-semibold uppercase tracking-wider transition-colors ${
                activeView === 'courses'
                  ? 'border-[#0A0A0A] text-[#0A0A0A]'
                  : 'border-transparent text-neutral-500 hover:text-[#0A0A0A]'
              }`}
            >
              Materi Mata Kuliah ({coursesDetail.length})
            </button>
          </div>
        </div>

        {activeView === 'assignments' ? (
          <>
            {/* Filters */}
            <section className="mt-5 grid grid-cols-1 gap-3 border border-[#D4D4D8] bg-white p-4 lg:grid-cols-12">
              <div className="relative lg:col-span-4">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari judul tugas atau mata kuliah..."
                  className="w-full border border-[#D4D4D8] bg-[#FAFAFA] py-2 pl-9 pr-3 text-xs focus:border-[#0A0A0A] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="lg:col-span-4">
                <select
                  value={selectedCourse}
                  onChange={(e) => setSelectedCourse(e.target.value)}
                  className="w-full border border-[#D4D4D8] bg-[#FAFAFA] px-3 py-2 text-xs focus:border-[#0A0A0A] focus:bg-white focus:outline-none"
                >
                  <option value="all">Semua Mata Kuliah ({courses.length})</option>
                  {courses.map((c) => {
                    const { code, title } = cleanCourseTitle(c.fullname);
                    return (
                      <option key={c.id} value={String(c.id)}>
                        {code ? `[${code}] ` : ''}
                        {title} ({c.assignmentCount})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="flex flex-wrap gap-1.5 lg:col-span-4 lg:justify-end">
                {STATUS_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setSelectedStatus(tab.id)}
                    className={`border px-3 py-2 text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                      selectedStatus === tab.id
                        ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                        : 'border-[#D4D4D8] bg-white text-neutral-700 hover:border-[#0A0A0A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </section>

            {/* Assignment List */}
            <section className="mt-4 border border-[#D4D4D8] bg-white">
              {loading ? (
                <div className="p-10 text-center text-xs font-medium text-neutral-500">
                  Memuat data dari backend...
                </div>
              ) : filteredAssignments.length === 0 ? (
                <div className="p-10 text-center text-xs font-medium text-neutral-500">
                  Tidak ada tugas yang sesuai dengan filter saat ini.
                </div>
              ) : (
                <div className="divide-y divide-[#E4E4E7]">
                  {filteredAssignments.map((a) => {
                    const { code, title } = cleanCourseTitle(a.courseName);
                    const countdown = formatCountdown(a.duedate, nowMs);

                    const isDone = Boolean(a.isDone || a.status === 'submitted');
                    const statusBadge =
                      a.status === 'submitted'
                        ? {
                            text: a.completedManually ? 'Dicentang Selesai' : 'Sudah Dikumpulkan',
                            cls: 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D]',
                          }
                        : a.status === 'overdue'
                          ? {
                              text: 'Terlambat',
                              cls: 'border-[#DC2626] bg-[#FEF2F2] text-[#DC2626]',
                            }
                          : {
                              text: 'Belum Dikerjakan',
                              cls: 'border-[#0A0A0A] bg-[#FAFAFA] text-[#0A0A0A]',
                            };

                    return (
                      <div
                        key={a.id}
                        className={`flex flex-col justify-between gap-4 p-4 transition-colors hover:bg-[#FAFAFA] md:flex-row md:items-center ${
                          isDone ? 'bg-[#FAFAFA]/70' : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {a.orderNumber != null && (
                              <span className="border border-[#0A0A0A] bg-[#0A0A0A] px-2 py-0.5 text-[10px] font-bold tracking-wider text-white">
                                #{a.orderNumber}
                              </span>
                            )}
                            <span
                              className={`border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusBadge.cls}`}
                            >
                              {statusBadge.text}
                            </span>
                            {code && (
                              <span className="border border-[#D4D4D8] bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-600">
                                {code}
                              </span>
                            )}
                            <span className="truncate text-xs font-medium text-neutral-600">
                              {title}
                            </span>
                          </div>

                          <h3
                            className={`mt-2 text-sm font-bold sm:text-base ${
                              isDone ? 'text-neutral-500 line-through' : 'text-[#0A0A0A]'
                            }`}
                          >
                            {a.name}
                          </h3>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-600">
                            <span>Deadline: {formatWitaDate(a.duedate)}</span>
                            <span
                              className={`font-bold ${
                                isDone
                                  ? 'text-[#16A34A]'
                                  : countdown.expired
                                    ? 'text-[#DC2626]'
                                    : countdown.urgent
                                      ? 'text-[#D97706]'
                                      : 'text-[#0047FF]'
                              }`}
                            >
                              {isDone ? 'Selesai' : countdown.label}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {a.submissionStatus !== 'submitted' && (
                            <button
                              onClick={() => handleToggleComplete(a.id)}
                              disabled={togglingId === a.id}
                              className={`inline-flex items-center gap-1.5 border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                                a.completedManually
                                  ? 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D] hover:bg-[#DCFCE7]'
                                  : 'border-[#0A0A0A] bg-white text-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white'
                              }`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>
                                {togglingId === a.id
                                  ? 'Menyimpan...'
                                  : a.completedManually
                                    ? 'Batalkan Selesai'
                                    : 'Centang Selesai'}
                              </span>
                            </button>
                          )}
                          <button
                            onClick={() => setPreviewAssignment(a)}
                            className="inline-flex items-center gap-1.5 border border-[#D4D4D8] bg-white px-3 py-2 text-xs font-semibold text-[#0A0A0A] hover:border-[#0A0A0A]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Pratinjau</span>
                          </button>
                          <a
                            href={a.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 border border-[#0047FF] bg-[#0047FF] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0036C7]"
                          >
                            <span>Kumpulkan</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : (
          /* Courses & Materials View */
          <section className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {coursesDetail.map((course) => {
              const { code, title } = cleanCourseTitle(course.fullname);
              const nonEmptySections = (course.sections || []).filter(
                (s) => s.modules && s.modules.length > 0
              );
              return (
                <div key={course.id} className="border border-[#D4D4D8] bg-white p-5">
                  <div className="flex items-start justify-between gap-3 border-b border-[#E4E4E7] pb-3">
                    <div>
                      {code && (
                        <span className="inline-block border border-[#0A0A0A] px-1.5 py-0.5 text-[10px] font-bold uppercase">
                          {code}
                        </span>
                      )}
                      <h3 className="mt-1.5 text-sm font-bold">{title}</h3>
                    </div>
                    <span className="shrink-0 bg-[#FAFAFA] px-2 py-1 text-[11px] font-semibold text-neutral-600 border border-[#E4E4E7]">
                      {course.moduleCount} aktivitas
                    </span>
                  </div>

                  <div className="mt-3 max-h-56 space-y-3 overflow-y-auto pr-1">
                    {nonEmptySections.length === 0 ? (
                      <div className="text-xs text-neutral-500">Belum ada materi/aktivitas.</div>
                    ) : (
                      nonEmptySections.map((sec) => (
                        <div key={sec.id}>
                          <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                            {sec.name || `Topik ${sec.section}`}
                          </div>
                          <ul className="mt-1 space-y-1">
                            {sec.modules.slice(0, 6).map((m) => (
                              <li key={m.id} className="flex items-center gap-2 text-xs">
                                <BookOpen className="h-3 w-3 shrink-0 text-neutral-400" />
                                {m.url ? (
                                  <a
                                    href={m.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="truncate hover:text-[#0047FF] hover:underline"
                                  >
                                    {m.name}
                                  </a>
                                ) : (
                                  <span className="truncate text-neutral-700">{m.name}</span>
                                )}
                              </li>
                            ))}
                            {sec.modules.length > 6 && (
                              <li className="text-[11px] text-neutral-400">
                                +{sec.modules.length - 6} item lainnya
                              </li>
                            )}
                          </ul>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </main>

      <InstructionModal
        assignment={previewAssignment}
        nowMs={nowMs}
        onClose={() => setPreviewAssignment(null)}
      />
    </div>
  );
}
