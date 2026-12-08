import { ExternalLink, Paperclip, X } from 'lucide-react';
import { cleanCourseTitle, formatCountdown, formatWitaDate } from '../utils/time.js';

export function InstructionModal({ assignment, nowMs, onClose }) {
  if (!assignment) return null;

  const { code, title } = cleanCourseTitle(assignment.courseName);
  const countdown = formatCountdown(assignment.duedate, nowMs);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl border border-[#0A0A0A] bg-white text-[#0A0A0A]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#0A0A0A] bg-[#0A0A0A] px-6 py-4 text-white">
          <div className="min-w-0">
            <div className="text-xs font-medium uppercase tracking-wider text-neutral-400">
              {code ? `${code} · ` : ''}
              {title}
            </div>
            <h2 className="mt-1 text-lg font-bold leading-snug">{assignment.name}</h2>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 border border-neutral-600 p-1.5 text-white transition-colors hover:border-white hover:bg-white hover:text-[#0A0A0A]"
            aria-label="Tutup modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Meta strip */}
        <div className="grid grid-cols-1 gap-px border-b border-[#E4E4E7] bg-[#E4E4E7] sm:grid-cols-3">
          <div className="bg-[#FAFAFA] px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Deadline
            </div>
            <div className="mt-0.5 text-xs font-semibold">{formatWitaDate(assignment.duedate)}</div>
          </div>
          <div className="bg-[#FAFAFA] px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Sisa Waktu
            </div>
            <div
              className={`mt-0.5 text-xs font-bold ${
                countdown.expired
                  ? 'text-[#DC2626]'
                  : countdown.urgent
                    ? 'text-[#D97706]'
                    : 'text-[#0A0A0A]'
              }`}
            >
              {countdown.label}
            </div>
          </div>
          <div className="bg-[#FAFAFA] px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Status Pengerjaan
            </div>
            <div className="mt-0.5 text-xs font-semibold uppercase">
              {assignment.status === 'submitted'
                ? 'Sudah Dikumpulkan'
                : assignment.status === 'overdue'
                  ? 'Terlambat / Belum Submit'
                  : 'Belum Dikerjakan'}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="max-h-[55vh] overflow-y-auto px-6 py-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            Instruksi Tugas
          </div>
          {assignment.intro ? (
            <div
              className="assignment-intro mt-3 text-sm leading-relaxed text-neutral-800"
              dangerouslySetInnerHTML={{ __html: assignment.intro }}
            />
          ) : (
            <p className="mt-3 text-sm text-neutral-500">
              Tidak ada deskripsi instruksi pada tugas ini.
            </p>
          )}

          {assignment.introAttachments?.length > 0 && (
            <div className="mt-5 border-t border-[#E4E4E7] pt-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                Lampiran File
              </div>
              <div className="mt-2 flex flex-col gap-2">
                {assignment.introAttachments.map((file, idx) => (
                  <a
                    key={idx}
                    href={file.fileurl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between border border-[#D4D4D8] bg-[#FAFAFA] px-3 py-2 text-xs font-medium hover:border-[#0A0A0A]"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Paperclip className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{file.filename}</span>
                    </span>
                    <span className="shrink-0 text-neutral-500">
                      {Math.max(1, Math.round((file.filesize || 0) / 1024))} KB
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 border-t border-[#E4E4E7] bg-[#FAFAFA] px-6 py-4">
          <button
            onClick={onClose}
            className="border border-[#D4D4D8] bg-white px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[#0A0A0A] hover:border-[#0A0A0A]"
          >
            Tutup
          </button>
          <a
            href={assignment.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 border border-[#0047FF] bg-[#0047FF] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-white hover:bg-[#0036C7]"
          >
            <span>Buka Halaman Tugas</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
