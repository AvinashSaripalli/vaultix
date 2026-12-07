export const SHARE_ACCESS_LEVELS = [
  {
    value: 'AUTOFILL_ONLY',
    label: 'Autofill Only',
    shortLabel: 'Autofill Only',
    description: 'Autofill via Chrome Extension on saved URL only; secrets stay hidden in portal.',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
  },
  {
    value: 'READ_ONLY',
    label: 'Read Only',
    shortLabel: 'Read Only',
    description: 'View and copy secrets (cannot edit or re-share).',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70',
  },
  {
    value: 'READ_WRITE',
    label: 'Read & Write',
    shortLabel: 'Read & Write',
    description: 'View, copy, autofill, and edit this credential.',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/70',
  },
  {
    value: 'FULL_ACCESS',
    label: 'Full Access',
    shortLabel: 'Full Access',
    description: 'View, copy, edit, manage shares, and delete this item.',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
  },
];

export const PERSONAL_SHARE_ACCESS_LEVELS = [
  {
    value: 'AUTOFILL_ONLY',
    label: 'Autofill Only',
    shortLabel: 'Autofill Only',
    description: 'Autofill via Chrome Extension on saved URL only; secrets stay hidden in portal.',
    badgeClass: SHARE_ACCESS_LEVELS[0].badgeClass,
  },
  {
    value: 'READ_ONLY',
    label: 'Read Only',
    shortLabel: 'Read Only',
    description: 'View and copy this credential (cannot edit or re-share).',
    badgeClass: SHARE_ACCESS_LEVELS[1].badgeClass,
  },
  {
    value: 'READ_WRITE',
    label: 'View & Copy',
    shortLabel: 'View & Copy',
    description:
      'Recipient can view, copy, and autofill this credential (Personal Vault items cannot be edited by recipients).',
    badgeClass: SHARE_ACCESS_LEVELS[2].badgeClass,
  },
];

export const isPersonalVaultItem = (password) => {
  if (!password) return false;
  if (password.vault?.type === 'PERSONAL') return true;
  if (password.vault?.type === 'COMPANY' || password.vault?.type === 'ORGANIZATION') {
    return false;
  }
  if (password.myWrappedKey !== undefined || password.effectiveAccess !== undefined) {
    return false;
  }
  return true;
};

export const getShareAccessOptions = (isPersonal = false) =>
  isPersonal ? PERSONAL_SHARE_ACCESS_LEVELS : SHARE_ACCESS_LEVELS;

export const getShareAccessMeta = (level = 'READ_ONLY', { isPersonal = false } = {}) => {
  if (level === 'ADMINISTRATOR') {
    return {
      value: 'ADMINISTRATOR',
      label: 'Administrator',
      shortLabel: 'Admin',
      description: 'Full administrative control.',
      badgeClass:
        'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/70',
    };
  }

  if (isPersonal) {
    const normalized = level === 'FULL_ACCESS' ? 'READ_WRITE' : level;
    return (
      PERSONAL_SHARE_ACCESS_LEVELS.find((opt) => opt.value === normalized) ||
      PERSONAL_SHARE_ACCESS_LEVELS[0]
    );
  }

  return (
    SHARE_ACCESS_LEVELS.find((opt) => opt.value === level) ||
    SHARE_ACCESS_LEVELS[0]
  );
};

export const canEditWithAccess = (level) =>
  ['ADMINISTRATOR', 'FULL_ACCESS', 'READ_WRITE'].includes(level);
