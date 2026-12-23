import { folderAccessBlock } from './folder-access';

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const val = bytes / Math.pow(k, i);
  return `${val.toFixed(i === 0 ? 0 : val < 10 ? 2 : 1)} ${units[i]}`;
}

/** "1 file", "2 files". The plural word is the singular plus "s" unless given. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "V1", "V1 and V2", "V1, V2 and V3". */
export function listNames(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function formatTimestamp(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return isoString;
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

export function shortHash(sha256: string, length = 12): string {
  if (!sha256) return '—';
  return sha256.slice(0, length);
}

export function getCadFileTypeLabel(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.sldasm')) return 'SolidWorks Assembly (.SLDASM)';
  if (lower.endsWith('.sldprt')) return 'SolidWorks Part (.SLDPRT)';
  if (lower.endsWith('.slddrw')) return 'SolidWorks Drawing (.SLDDRW)';
  if (lower.endsWith('.step') || lower.endsWith('.stp')) return 'STEP Exchange';
  if (lower.endsWith('.iges') || lower.endsWith('.igs')) return 'IGES Exchange';
  if (lower.endsWith('.stl')) return 'STL Mesh';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'Document';
  const extMatch = filePath.match(/\.([^./]+)$/);
  return extMatch ? `.${extMatch[1].toUpperCase()} File` : 'Binary File';
}

export function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function supportsFileSystemAccessApi(): boolean {
  return !folderAccessBlock();
}

