/**
 * Plain-words notice after a save that set aside damaged, unused copies of files
 * (`vault/quarantine/`, decision D10). Empty when nothing was set aside, so it can
 * be appended to the save notice unconditionally.
 */
export function quarantineNotice(count: number): string {
  if (count <= 0) return "";
  return count === 1
    ? "A damaged copy of a file was set aside in the saved versions folder. Nothing was lost."
    : `${count} damaged copies of files were set aside in the saved versions folder. Nothing was lost.`;
}
