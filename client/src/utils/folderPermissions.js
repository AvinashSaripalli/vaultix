import { Ban, Crown, Eye, Lock, PencilLine, ShieldCheck } from 'lucide-react';

/**
 * Shared definitions for Company Vault folder access levels, UI labels,
 * and plain-English capability descriptions.
 */
export const getFolderAccessOptions = ({
  includeForbidden = true,
} = {}) => {
  const options = [
    {
      value: 'ADMINISTRATOR',
      label: 'Folder Manager',
      shortLabel: 'Manager',
      description: 'Full item control, manage members/departments, rename or delete folder',
      icon: Crown,
      color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/60',
    },
    {
      value: 'FULL_ACCESS',
      label: 'Full Access',
      shortLabel: 'Full Access',
      description: 'View, create, edit, delete, restore trash, share items & view logs',
      icon: ShieldCheck,
      color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60',
    },
    {
      value: 'READ_WRITE',
      label: 'Read & Write',
      shortLabel: 'Read & Write',
      description: 'View, copy, autofill, create & edit items (cannot delete, share, or view trash)',
      icon: PencilLine,
      color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60',
    },
    {
      value: 'READ_ONLY',
      label: 'Read Only',
      shortLabel: 'Read Only',
      description: 'View & copy secrets and history (cannot edit, delete, or share)',
      icon: Eye,
      color: 'text-sky-600 bg-sky-50 dark:bg-sky-950/60',
    },
    {
      value: 'AUTOFILL_ONLY',
      label: 'Autofill Only',
      shortLabel: 'Autofill Only',
      description: 'Autofill via Chrome Extension on saved URL only; secrets stay hidden in portal',
      icon: Lock,
      color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/60',
    },
  ];

  if (includeForbidden) {
    options.push({
      value: 'FORBIDDEN',
      label: 'Forbidden',
      shortLabel: 'Forbidden',
      description: 'Explicitly deny all access to this folder and its items',
      icon: Ban,
      color: 'text-rose-600 bg-rose-50 dark:bg-rose-950/60',
    });
  }

  return options;
};

export const getFolderAccessMeta = (accessLevel, options = {}) => {
  const all = getFolderAccessOptions({ ...options, includeForbidden: true });
  return all.find((item) => item.value === accessLevel) || all[3];
};
