/**
 * Sort folder objects case-insensitively by name in ascending order.
 */
export function sortFoldersAsc(folders) {
  if (!Array.isArray(folders)) return [];
  return [...folders].sort((a, b) =>
    String(a?.name || '').localeCompare(String(b?.name || ''), undefined, {
      sensitivity: 'base',
      numeric: true,
    })
  );
}
