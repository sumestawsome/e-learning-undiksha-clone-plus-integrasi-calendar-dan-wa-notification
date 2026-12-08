export function formatWitaDate(unixSeconds) {
  if (!unixSeconds || unixSeconds <= 0) return 'Tanpa batas waktu';
  return (
    new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Makassar',
    }).format(new Date(unixSeconds * 1000)) + ' WITA'
  );
}

export function formatCountdown(duedateSec, nowMs) {
  if (!duedateSec || duedateSec <= 0) {
    return { label: 'Tanpa deadline', urgent: false, expired: false };
  }

  const diffSec = Math.floor(duedateSec - nowMs / 1000);
  if (diffSec <= 0) {
    const ago = Math.abs(diffSec);
    const days = Math.floor(ago / 86400);
    const hours = Math.floor((ago % 86400) / 3600);
    return {
      label: days > 0 ? `Lewat ${days}h ${hours}j` : `Lewat ${hours}j`,
      urgent: false,
      expired: true,
    };
  }

  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;

  if (days >= 2) {
    return {
      label: `${days}h ${hours}j ${minutes}m`,
      urgent: false,
      expired: false,
    };
  }
  if (days >= 1) {
    return {
      label: `${days}h ${hours}j ${minutes}m ${seconds}d`,
      urgent: true,
      expired: false,
    };
  }
  return {
    label: `${hours}j ${minutes}m ${seconds}d`,
    urgent: true,
    expired: false,
  };
}

export function cleanCourseTitle(fullname = '') {
  // Format Undiksha: KODE-KELAS-SEMESTER-Nama Mata Kuliah
  const parts = fullname.split('-');
  if (parts.length >= 4) {
    return {
      code: parts[0],
      title: parts.slice(3).join('-').trim(),
    };
  }
  return { code: '', title: fullname };
}
