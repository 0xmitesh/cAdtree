import { isReservedFolderName } from './folder-names';
import { diagnosePathFailure, joinAddress } from './path-limits';
import { isNameAliasUncertain, isPathAliasUncertain, nameFoldKey, pathFoldKey } from './case-paths';

export interface DirectoryEntryInfo {
  name: string;
  kind: 'file' | 'directory';
}

export interface FileStat {
  size: number;
  lastModified: number;
}

export interface WriteOptions {
  signal?: AbortSignal;
  exclusive?: boolean;
}

/** Thrown when an exclusive create finds the name already taken. Message text is unchanged. */
export class FileConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileConflictError';
  }
}

/**
 * Folder access is missing or was taken away. The app offers "Reconnect workspace" for this kind of error,
 * so throw it (instead of a plain Error) wherever the fix really is to renew or reconnect folder access.
 */
export class FolderAccessError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'FolderAccessError';
  }
}

export const isPermissionDomError = (error: unknown): boolean =>
  Boolean(error) && typeof error === 'object' && 'name' in (error as object) && ['NotAllowedError', 'SecurityError'].includes(String((error as { name: unknown }).name));

/** True for a FolderAccessError or the browser's own permission errors (NotAllowedError, SecurityError), also when wrapped as a `cause`. */
export function isFolderAccessError(error: unknown): boolean {
  for (let depth = 0; depth < 4 && error; depth++) {
    if (error instanceof FolderAccessError || isPermissionDomError(error)) return true;
    error = typeof error === 'object' ? (error as { cause?: unknown }).cause : undefined;
  }
  return false;
}

export interface FileSystemDirectoryAdapter {
  readonly name: string;
  readonly kind: 'real' | 'memory';
  /** Absolute address of this folder when known (Item 2 P7); used only to explain path-too-long failures. */
  readonly address?: string;
  /** Sets the absolute address of this (root) adapter; children derive theirs from it. */
  setAddress?(address: string | undefined): void;
  queryPermission(mode: 'read' | 'readwrite'): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission(mode: 'read' | 'readwrite'): Promise<'granted' | 'denied' | 'prompt'>;
  isSameEntry(other: FileSystemDirectoryAdapter): Promise<boolean>;
  resolveRelativePath(possibleDescendant: FileSystemDirectoryAdapter): Promise<string[] | null>;
  listEntries(): Promise<DirectoryEntryInfo[]>;
  getDirectory(
    pathSegments: string[],
    options?: { create?: boolean; exclusiveCheck?: boolean; exclusiveCreate?: boolean }
  ): Promise<FileSystemDirectoryAdapter>;
  hasDirectory(pathSegments: string[]): Promise<boolean>;
  hasFile(pathSegments: string[]): Promise<boolean>;
  statFile(pathSegments: string[]): Promise<FileStat>;
  readFileStream(pathSegments: string[]): Promise<ReadableStream<Uint8Array>>;
  readFileBlob?(pathSegments: string[]): Promise<Blob>;
  readFileBytes(pathSegments: string[]): Promise<Uint8Array>;
  readFileText(pathSegments: string[]): Promise<string>;
  writeFileStream(
    pathSegments: string[],
    stream: ReadableStream<Uint8Array>,
    signalOrOptions?: AbortSignal | WriteOptions
  ): Promise<{ bytesWritten: number }>;
  writeFileBytes(
    pathSegments: string[],
    data: Uint8Array,
    options?: { exclusive?: boolean }
  ): Promise<void>;
  writeFileText(
    pathSegments: string[],
    text: string,
    options?: { exclusive?: boolean }
  ): Promise<void>;
  removeEntry(pathSegments: string[], options?: { recursive?: boolean }): Promise<void>;
}

export function splitAndValidatePath(relativePath: string): string[] {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new Error('Invalid path: path must be a non-empty string.');
  }
  if (relativePath.startsWith('/') || relativePath.startsWith('\\')) {
    throw new Error(`Unsafe path "${relativePath}": absolute paths are forbidden.`);
  }
  if (relativePath.includes('\\')) {
    throw new Error(`Unsafe path "${relativePath}": backslashes are forbidden; use forward slashes.`);
  }
  if (/^[a-zA-Z]:/.test(relativePath)) {
    throw new Error(`Unsafe path "${relativePath}": Windows drive prefixes are forbidden.`);
  }
  if (relativePath.includes('\0') || /[\x00-\x1f]/.test(relativePath)) {
    throw new Error(`Unsafe path "${relativePath}": control characters are forbidden.`);
  }

  const segments = relativePath.split('/');
  for (const segment of segments) {
    if (!segment || segment.length === 0) {
      throw new Error(`Unsafe path "${relativePath}": empty path segments are forbidden.`);
    }
    if (segment === '.' || segment === '..') {
      throw new Error(`Unsafe path "${relativePath}": directory traversal segments are forbidden.`);
    }
    if (segment.endsWith(' ') || segment.endsWith('.')) {
      throw new Error(
        `Unsafe path "${relativePath}": segment "${segment}" ends with space or period (invalid on Windows).`
      );
    }
    if (isReservedFolderName(segment)) {
      throw new Error(
        `Unsafe path "${relativePath}": "${segment}" is a reserved Windows device name.`
      );
    }
  }

  return segments;
}

export function normalizeRelativePath(segments: string[]): string {
  const joined = segments.join('/');
  splitAndValidatePath(joined);
  return joined;
}

export function checkCaseInsensitiveCollisions(paths: string[]): string[] {
  const seen = new Map<string, string>();
  const collisions: string[] = [];

  for (const p of paths) {
    splitAndValidatePath(p);
    const key = pathFoldKey(p);
    const existing = seen.get(key);
    if (existing && existing !== p) {
      collisions.push(`Case-insensitive path collision between "${existing}" and "${p}"`);
    } else if (existing === p) {
      collisions.push(`Duplicate path "${p}"`);
    } else {
      for (const prev of seen.values()) {
        if (isPathAliasUncertain(prev, p)) {
          collisions.push(`Uncertain spelling collision between "${prev}" and "${p}"`);
        }
      }
      seen.set(key, p);
    }
  }

  return collisions;
}

export async function validateDirectoryIsolation(
  dirA: FileSystemDirectoryAdapter,
  dirB: FileSystemDirectoryAdapter,
  labelA = 'Working folder',
  labelB = 'Vault folder'
): Promise<void> {
  if (dirA.kind !== dirB.kind) {
    throw new Error(`Cannot mix ${dirA.kind} and ${dirB.kind} directory adapters.`);
  }

  let same = false;
  let aContainsB: string[] | null = null;
  let bContainsA: string[] | null = null;

  try {
    same = await dirA.isSameEntry(dirB);
    if (!same) {
      aContainsB = await dirA.resolveRelativePath(dirB);
      bContainsA = await dirB.resolveRelativePath(dirA);
    }
  } catch (err) {
    throw new Error(
      `Failed to verify folder isolation between ${labelA} and ${labelB}: ${
        err instanceof Error ? err.message : String(err)
      }. Operation blocked for safety.`
    );
  }

  if (same) {
    throw new Error(
      `Isolation violation: ${labelA} ("${dirA.name}") and ${labelB} ("${dirB.name}") refer to the exact same directory.`
    );
  }

  if (aContainsB !== null) {
    throw new Error(
      `Isolation violation: ${labelB} ("${dirB.name}") is nested inside ${labelA} ("${dirA.name}" at "${aContainsB.join('/')}"). Select two separate directories.`
    );
  }

  if (bContainsA !== null) {
    throw new Error(
      `Isolation violation: ${labelA} ("${dirA.name}") is nested inside ${labelB} ("${dirB.name}" at "${bContainsA.join('/')}"). Select two separate directories.`
    );
  }
}

function normalizeWriteOptions(signalOrOptions?: AbortSignal | WriteOptions): WriteOptions {
  if (!signalOrOptions) return {};
  if ('aborted' in signalOrOptions) {
    return { signal: signalOrOptions };
  }
  return signalOrOptions;
}

/**
 * Browser File System Access API implementation of FileSystemDirectoryAdapter.
 * Note on exclusive writes: the WHATWG File System Access API does not expose an OS-kernel
 * atomic O_CREAT|O_EXCL flag on getFileHandle(). When exclusive=true is requested,
 * RealFileSystemAdapter checks for existing file/directory entries immediately prior to
 * creating the file handle, eliminating in-app overwrites and narrowing external races.
 */
export class RealFileSystemAdapter implements FileSystemDirectoryAdapter {
  readonly kind = 'real' as const;
  readonly handle: FileSystemDirectoryHandle;
  private ownAddress: string | undefined;
  private readonly origin: { parent: RealFileSystemAdapter; segments: string[] } | undefined;

  constructor(
    handle: FileSystemDirectoryHandle,
    options?: { address?: string; parent?: RealFileSystemAdapter; segments?: string[] },
  ) {
    this.handle = handle;
    this.ownAddress = options?.address;
    this.origin = options?.parent ? { parent: options.parent, segments: options.segments ?? [] } : undefined;
  }

  /** Own address, else the parent's address plus the relative segments; undefined when unknown. */
  get address(): string | undefined {
    if (this.ownAddress !== undefined) return this.ownAddress;
    const base = this.origin?.parent.address;
    return base === undefined ? undefined : joinAddress(base, ...this.origin!.segments);
  }

  setAddress(address: string | undefined): void {
    this.ownAddress = address || undefined;
  }

  private pathOf(segments: string[]): string | undefined {
    const base = this.address;
    return base === undefined ? undefined : joinAddress(base, ...segments);
  }

  get name(): string {
    return this.handle.name;
  }

  async queryPermission(mode: 'read' | 'readwrite'): Promise<'granted' | 'denied' | 'prompt'> {
    const h = this.handle as unknown as {
      queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
    };
    if (typeof h.queryPermission === 'function') {
      return h.queryPermission({ mode });
    }
    return 'granted';
  }

  async requestPermission(mode: 'read' | 'readwrite'): Promise<'granted' | 'denied' | 'prompt'> {
    const h = this.handle as unknown as {
      requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
    };
    if (typeof h.requestPermission === 'function') {
      return h.requestPermission({ mode });
    }
    return 'granted';
  }

  async isSameEntry(other: FileSystemDirectoryAdapter): Promise<boolean> {
    if (!(other instanceof RealFileSystemAdapter)) return false;
    return this.handle.isSameEntry(other.handle);
  }

  async resolveRelativePath(possibleDescendant: FileSystemDirectoryAdapter): Promise<string[] | null> {
    if (!(possibleDescendant instanceof RealFileSystemAdapter)) {
      throw new Error('Cannot resolve path across different adapter types.');
    }
    return this.handle.resolve(possibleDescendant.handle);
  }

  async listEntries(): Promise<DirectoryEntryInfo[]> {
    const entries: DirectoryEntryInfo[] = [];
    const iterable = this.handle as unknown as AsyncIterable<[string, FileSystemHandle]>;
    for await (const [name, entry] of iterable) {
      entries.push({
        name,
        kind: entry.kind,
      });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    return entries;
  }

  private async resolveParentDir(
    pathSegments: string[],
    create: boolean
  ): Promise<{ dir: FileSystemDirectoryHandle; leafName: string }> {
    if (pathSegments.length === 0) {
      throw new Error('Path segments cannot be empty.');
    }
    splitAndValidatePath(pathSegments.join('/'));
    let curr = this.handle;
    for (let i = 0; i < pathSegments.length - 1; i++) {
      try {
        curr = await curr.getDirectoryHandle(pathSegments[i], { create });
      } catch (err) {
        throw create ? diagnosePathFailure(err, this.pathOf(pathSegments.slice(0, i + 1)), 'folder') : err;
      }
    }
    return { dir: curr, leafName: pathSegments[pathSegments.length - 1] };
  }

  async getDirectory(
    pathSegments: string[],
    options?: { create?: boolean; exclusiveCheck?: boolean; exclusiveCreate?: boolean }
  ): Promise<FileSystemDirectoryAdapter> {
    if (pathSegments.length === 0) return this;
    splitAndValidatePath(pathSegments.join('/'));
    let curr = this.handle;
    for (let i = 0; i < pathSegments.length; i++) {
      const seg = pathSegments[i];
      if (options?.exclusiveCreate && options.create && i === pathSegments.length - 1) {
        await this.assertNoExistingEntry(curr, seg, pathSegments.join('/'));
      }
      if (options?.exclusiveCheck && options?.create) {
        // Ensure a file does not already occupy this path segment
        try {
          await curr.getFileHandle(seg, { create: false });
          throw new FileConflictError(
            `Destination conflict: a file already exists at directory path "${pathSegments
              .slice(0, i + 1)
              .join('/')}"`
          );
        } catch (err) {
          if (err instanceof FileConflictError) throw err;
        }
      }
      try {
        curr = await curr.getDirectoryHandle(seg, { create: Boolean(options?.create) });
      } catch (err) {
        throw options?.create ? diagnosePathFailure(err, this.pathOf(pathSegments.slice(0, i + 1)), 'folder') : err;
      }
    }
    return new RealFileSystemAdapter(curr, { parent: this, segments: pathSegments });
  }

  async hasDirectory(pathSegments: string[]): Promise<boolean> {
    try {
      await this.getDirectory(pathSegments, { create: false });
      return true;
    } catch {
      return false;
    }
  }

  async hasFile(pathSegments: string[]): Promise<boolean> {
    try {
      const { dir, leafName } = await this.resolveParentDir(pathSegments, false);
      await dir.getFileHandle(leafName, { create: false });
      return true;
    } catch {
      return false;
    }
  }

  async statFile(pathSegments: string[]): Promise<FileStat> {
    const { dir, leafName } = await this.resolveParentDir(pathSegments, false);
    const fileHandle = await dir.getFileHandle(leafName, { create: false });
    const file = await fileHandle.getFile();
    return {
      size: file.size,
      lastModified: file.lastModified,
    };
  }

  async readFileStream(pathSegments: string[]): Promise<ReadableStream<Uint8Array>> {
    const { dir, leafName } = await this.resolveParentDir(pathSegments, false);
    const fileHandle = await dir.getFileHandle(leafName, { create: false });
    const file = await fileHandle.getFile();
    return file.stream() as ReadableStream<Uint8Array>;
  }

  async readFileBlob(pathSegments: string[]): Promise<Blob> {
    const { dir, leafName } = await this.resolveParentDir(pathSegments, false);
    const fileHandle = await dir.getFileHandle(leafName, { create: false });
    return fileHandle.getFile();
  }

  async readFileBytes(pathSegments: string[]): Promise<Uint8Array> {
    const { dir, leafName } = await this.resolveParentDir(pathSegments, false);
    const fileHandle = await dir.getFileHandle(leafName, { create: false });
    const file = await fileHandle.getFile();
    const buf = await file.arrayBuffer();
    return new Uint8Array(buf);
  }

  async readFileText(pathSegments: string[]): Promise<string> {
    const { dir, leafName } = await this.resolveParentDir(pathSegments, false);
    const fileHandle = await dir.getFileHandle(leafName, { create: false });
    const file = await fileHandle.getFile();
    return file.text();
  }

  private async assertNoExistingEntry(
    dir: FileSystemDirectoryHandle,
    leafName: string,
    relPath: string
  ): Promise<void> {
    // Check exact match, folded match, or uncertain alias among listed entries.
    const iterable = dir as unknown as AsyncIterable<[string, FileSystemHandle]>;
    const targetKey = nameFoldKey(leafName);
    for await (const [existingName] of iterable) {
      if (
        existingName === leafName ||
        nameFoldKey(existingName) === targetKey ||
        isNameAliasUncertain(existingName, leafName)
      ) {
        throw new FileConflictError(
          `Destination conflict: "${relPath}" already exists (collides with "${existingName}"). Recovery refuses to overwrite existing files.`
        );
      }
    }
    // Never rely on the helper alone: ask the filesystem directly with non-creating lookups.
    try {
      const existingFile = await dir.getFileHandle(leafName, { create: false });
      const blocker = existingFile?.name || leafName;
      throw new FileConflictError(
        `Destination conflict: "${relPath}" already exists on disk (collides with "${blocker}"). Recovery refuses to overwrite existing files.`
      );
    } catch (err) {
      if (err instanceof FileConflictError) throw err;
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
      if (name === 'TypeMismatchError') {
        throw new FileConflictError(
          `Destination conflict: "${relPath}" already exists on disk as a folder. Recovery refuses to overwrite existing entries.`
        );
      }
      if (name !== 'NotFoundError') throw err;
    }
    try {
      const existingDir = await dir.getDirectoryHandle(leafName, { create: false });
      const blocker = existingDir?.name || leafName;
      throw new FileConflictError(
        `Destination conflict: "${relPath}" already exists on disk as folder "${blocker}". Recovery refuses to overwrite existing entries.`
      );
    } catch (err) {
      if (err instanceof FileConflictError) throw err;
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
      if (name !== 'NotFoundError' && name !== 'TypeMismatchError') throw err;
    }
  }

  async writeFileStream(
    pathSegments: string[],
    stream: ReadableStream<Uint8Array>,
    signalOrOptions?: AbortSignal | WriteOptions
  ): Promise<{ bytesWritten: number }> {
    const { signal, exclusive } = normalizeWriteOptions(signalOrOptions);
    const { dir, leafName } = await this.resolveParentDir(pathSegments, true);
    if (exclusive) {
      await this.assertNoExistingEntry(dir, leafName, pathSegments.join('/'));
    }
    const fullPath = this.pathOf(pathSegments);
    let writable: FileSystemWritableFileStream;
    let fileHandle: FileSystemFileHandle;
    try {
      fileHandle = await dir.getFileHandle(leafName, { create: true });
    } catch (err) {
      throw diagnosePathFailure(err, fullPath, 'file-create');
    }
    try {
      writable = await fileHandle.createWritable();
    } catch (err) {
      throw diagnosePathFailure(err, fullPath, 'file-write');
    }
    const reader = stream.getReader();
    let bytesWritten = 0;

    try {
      while (true) {
        if (signal?.aborted) {
          throw new DOMException('Write cancelled by user.', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          await writable.write(value as unknown as BufferSource);
          bytesWritten += value.byteLength;
        }
      }
      await writable.close();
      return { bytesWritten };
    } catch (err) {
      try {
        await writable.abort();
      } catch {
        // Ignore abort cleanup error
      }
      throw diagnosePathFailure(err, fullPath, 'file-write');
    } finally {
      reader.releaseLock();
    }
  }

  async writeFileBytes(
    pathSegments: string[],
    data: Uint8Array,
    options?: { exclusive?: boolean }
  ): Promise<void> {
    const { dir, leafName } = await this.resolveParentDir(pathSegments, true);
    if (options?.exclusive) {
      await this.assertNoExistingEntry(dir, leafName, pathSegments.join('/'));
    }
    const fullPath = this.pathOf(pathSegments);
    let writable: FileSystemWritableFileStream;
    let fileHandle: FileSystemFileHandle;
    try {
      fileHandle = await dir.getFileHandle(leafName, { create: true });
    } catch (err) {
      throw diagnosePathFailure(err, fullPath, 'file-create');
    }
    try {
      writable = await fileHandle.createWritable();
    } catch (err) {
      throw diagnosePathFailure(err, fullPath, 'file-write');
    }
    try {
      await writable.write(data as unknown as BufferSource);
      await writable.close();
    } catch (err) {
      try {
        await writable.abort();
      } catch {
        // Ignore
      }
      throw diagnosePathFailure(err, fullPath, 'file-write');
    }
  }

  async writeFileText(
    pathSegments: string[],
    text: string,
    options?: { exclusive?: boolean }
  ): Promise<void> {
    await this.writeFileBytes(pathSegments, new TextEncoder().encode(text), options);
  }

  async removeEntry(pathSegments: string[], options?: { recursive?: boolean }): Promise<void> {
    const { dir, leafName } = await this.resolveParentDir(pathSegments, false);
    await dir.removeEntry(leafName, { recursive: Boolean(options?.recursive) });
  }
}

/**
 * Deterministic in-memory filesystem adapter for automated engine tests.
 * Supports fault injection, permission states, exclusive write checks, and streaming chunk reads/writes.
 */
interface MemoryFileNode {
  kind: 'file';
  name: string;
  data: Uint8Array;
  lastModified: number;
  unreadableReason?: string;
}

interface MemoryDirNode {
  kind: 'directory';
  id: string;
  name: string;
  parent: MemoryDirNode | null;
  children: Map<string, MemoryDirNode | MemoryFileNode>;
}

export interface MemoryFaultHooks {
  onBeforeListEntries?: (fullPath: string) => void | Promise<void>;
  onBeforeRead?: (fullPath: string) => void | Promise<void>;
  onBeforeWrite?: (fullPath: string) => void | Promise<void>;
  onAfterWrite?: (fullPath: string) => void | Promise<void>;
  readPermission?: 'granted' | 'denied' | 'prompt';
  writePermission?: 'granted' | 'denied' | 'prompt';
  chunkSize?: number;
  /**
   * When true, models a case-insensitive, case-preserving filesystem (Windows
   * NTFS / macOS APFS defaults): lookups match ignoring capital letters and
   * writes preserve the existing entry's spelling. Default false (case-sensitive,
   * like Linux ext4).
   */
  caseInsensitive?: boolean;
}

let memoryDirIdCounter = 1;

export class InMemoryFileSystemAdapter implements FileSystemDirectoryAdapter {
  readonly kind = 'memory' as const;
  private readonly node: MemoryDirNode;
  private readonly hooks: MemoryFaultHooks;
  private ownAddress: string | undefined;
  private readonly origin: { parent: InMemoryFileSystemAdapter; segments: string[] } | undefined;
  private readonly simulatedFailures: { path: string; error: DOMException }[];

  constructor(
    name = 'root',
    parent: MemoryDirNode | null = null,
    hooks?: MemoryFaultHooks,
    existingNode?: MemoryDirNode,
    link?: { parent: InMemoryFileSystemAdapter; segments: string[] },
  ) {
    this.origin = link;
    this.simulatedFailures = link ? link.parent.simulatedFailures : [];
    this.hooks = hooks ?? {};
    this.node =
      existingNode ?? {
        kind: 'directory',
        id: `memdir-${memoryDirIdCounter++}`,
        name,
        parent,
        children: new Map(),
      };
  }

  get name(): string {
    return this.node.name;
  }

  /** Absolute address when set on this adapter or inherited from its parent plus relative segments. */
  get address(): string | undefined {
    if (this.ownAddress !== undefined) return this.ownAddress;
    const base = this.origin?.parent.address;
    return base === undefined ? undefined : joinAddress(base, ...this.origin!.segments);
  }

  setAddress(address: string | undefined): void {
    this.ownAddress = address || undefined;
  }

  private pathOf(segments: string[]): string | undefined {
    const base = this.address;
    return base === undefined ? undefined : joinAddress(base, ...segments);
  }

  /**
   * Test hook: every create/write of the item at this ABSOLUTE path (address + relative path)
   * throws `error` (for example a DOMException named InvalidStateError), as Chrome does for a
   * path that is too long. Shared with child adapters.
   */
  simulateFailureAt(fullPath: string, error: DOMException): void {
    this.simulatedFailures.push({ path: fullPath, error });
  }

  private maybeFail(fullPath: string | undefined, operation: 'folder' | 'file-create' | 'file-write'): void {
    if (fullPath === undefined) return;
    const hit = this.simulatedFailures.find((f) => f.path === fullPath);
    if (hit) throw diagnosePathFailure(hit.error, fullPath, operation);
  }

  setHooks(hooks: Partial<MemoryFaultHooks>): void {
    Object.assign(this.hooks, hooks);
  }

  private findChildKey(dir: MemoryDirNode, name: string): string | undefined {
    if (dir.children.has(name)) return name;
    if (!this.hooks.caseInsensitive) return undefined;
    const key = nameFoldKey(name);
    for (const existing of dir.children.keys()) {
      if (nameFoldKey(existing) === key) return existing;
    }
    return undefined;
  }

  markFileUnreadable(
    pathSegments: string[],
    reason = 'Simulated permission/lock read failure'
  ): void {
    const { dir, leafName } = this.resolveParentNode(pathSegments, false);
    const key = this.findChildKey(dir, leafName) ?? leafName;
    const entry = dir.children.get(key);
    if (!entry || entry.kind !== 'file') {
      throw new Error(`File not found at ${pathSegments.join('/')}`);
    }
    entry.unreadableReason = reason;
  }

  private assertReadPermission(): void {
    if (this.hooks.readPermission && this.hooks.readPermission !== 'granted') {
      throw new Error(
        `Permission denied: read access is ${this.hooks.readPermission} on "${this.name}".`
      );
    }
  }

  private assertWritePermission(): void {
    if (this.hooks.writePermission && this.hooks.writePermission !== 'granted') {
      throw new Error(
        `Permission denied: write access is ${this.hooks.writePermission} on "${this.name}".`
      );
    }
  }

  async queryPermission(mode: 'read' | 'readwrite'): Promise<'granted' | 'denied' | 'prompt'> {
    if (mode === 'readwrite') {
      return this.hooks.writePermission ?? 'granted';
    }
    return this.hooks.readPermission ?? 'granted';
  }

  async requestPermission(mode: 'read' | 'readwrite'): Promise<'granted' | 'denied' | 'prompt'> {
    return this.queryPermission(mode);
  }

  async isSameEntry(other: FileSystemDirectoryAdapter): Promise<boolean> {
    if (!(other instanceof InMemoryFileSystemAdapter)) return false;
    return this.node.id === other.node.id;
  }

  async resolveRelativePath(
    possibleDescendant: FileSystemDirectoryAdapter
  ): Promise<string[] | null> {
    if (!(possibleDescendant instanceof InMemoryFileSystemAdapter)) {
      throw new Error('Cannot resolve path across different adapter types.');
    }
    if (this.node.id === possibleDescendant.node.id) {
      return [];
    }
    const segments: string[] = [];
    let curr: MemoryDirNode | null = possibleDescendant.node;
    while (curr !== null) {
      if (curr.id === this.node.id) {
        return segments.reverse();
      }
      segments.push(curr.name);
      curr = curr.parent;
    }
    return null;
  }

  private getFullPath(segments: string[]): string {
    const lineage: string[] = [];
    let curr: MemoryDirNode | null = this.node;
    while (curr) {
      lineage.unshift(curr.name);
      curr = curr.parent;
    }
    return [...lineage, ...segments].join('/');
  }

  private resolveParentNode(
    pathSegments: string[],
    create: boolean
  ): { dir: MemoryDirNode; leafName: string } {
    if (pathSegments.length === 0) {
      throw new Error('Path segments cannot be empty.');
    }
    splitAndValidatePath(pathSegments.join('/'));
    let curr = this.node;
    for (let i = 0; i < pathSegments.length - 1; i++) {
      const seg = pathSegments[i];
      const existingKey = this.findChildKey(curr, seg);
      let next = existingKey !== undefined ? curr.children.get(existingKey) : undefined;
      if (!next) {
        if (!create) {
          throw new Error(`Directory "${seg}" does not exist in "${curr.name}".`);
        }
        next = {
          kind: 'directory',
          id: `memdir-${memoryDirIdCounter++}`,
          name: seg,
          parent: curr,
          children: new Map(),
        };
        curr.children.set(seg, next);
      } else if (next.kind !== 'directory') {
        throw new Error(`Cannot traverse through file "${seg}" as a directory.`);
      }
      curr = next;
    }
    return { dir: curr, leafName: pathSegments[pathSegments.length - 1] };
  }

  private assertExclusiveInDir(dir: MemoryDirNode, leafName: string, relPath: string): void {
    const targetKey = nameFoldKey(leafName);
    for (const [existingName] of dir.children.entries()) {
      if (
        existingName === leafName ||
        nameFoldKey(existingName) === targetKey ||
        isNameAliasUncertain(existingName, leafName)
      ) {
        throw new FileConflictError(
          `Destination conflict: "${relPath}" already exists (collides with "${existingName}"). Recovery refuses to overwrite existing files.`
        );
      }
    }
  }

  async listEntries(): Promise<DirectoryEntryInfo[]> {
    this.assertReadPermission();
    await this.hooks.onBeforeListEntries?.(this.getFullPath([]));
    const list: DirectoryEntryInfo[] = [];
    for (const [name, child] of this.node.children.entries()) {
      list.push({ name, kind: child.kind });
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }

  async getDirectory(
    pathSegments: string[],
    options?: { create?: boolean; exclusiveCheck?: boolean; exclusiveCreate?: boolean }
  ): Promise<FileSystemDirectoryAdapter> {
    this.assertReadPermission();
    if (options?.create) {
      this.assertWritePermission();
    }
    if (pathSegments.length === 0) return this;
    splitAndValidatePath(pathSegments.join('/'));
    let curr = this.node;
    for (let i = 0; i < pathSegments.length; i++) {
      const seg = pathSegments[i];
      const existingKey = this.findChildKey(curr, seg);
      let next = existingKey !== undefined ? curr.children.get(existingKey) : undefined;
      if (options?.exclusiveCreate && options.create && i === pathSegments.length - 1) {
        const segKey = nameFoldKey(seg);
        for (const existingName of curr.children.keys()) {
          if (nameFoldKey(existingName) === segKey || isNameAliasUncertain(existingName, seg)) {
            throw new FileConflictError(`Destination conflict: "${existingName}" already exists.`);
          }
        }
      }
      if (!next) {
        if (!options?.create) {
          throw new Error(`Directory "${seg}" not found.`);
        }
        // Check folded collision with a file when exclusiveCheck is enabled
        if (options?.exclusiveCheck) {
          const segKey = nameFoldKey(seg);
          for (const [existingName, existingNode] of curr.children.entries()) {
            if ((nameFoldKey(existingName) === segKey || isNameAliasUncertain(existingName, seg)) && existingNode.kind === 'file') {
              throw new FileConflictError(
                `Destination conflict: a file "${existingName}" already exists at directory path "${pathSegments
                  .slice(0, i + 1)
                  .join('/')}"`
              );
            }
          }
        }
        this.maybeFail(this.pathOf(pathSegments.slice(0, i + 1)), 'folder');
        next = {
          kind: 'directory',
          id: `memdir-${memoryDirIdCounter++}`,
          name: seg,
          parent: curr,
          children: new Map(),
        };
        curr.children.set(seg, next);
      } else if (next.kind !== 'directory') {
        if (options?.exclusiveCheck && options?.create) {
          throw new FileConflictError(
            `Destination conflict: a file "${seg}" already exists at directory path "${pathSegments
              .slice(0, i + 1)
              .join('/')}"`
          );
        }
        throw new Error(
          `Destination conflict: "${pathSegments
            .slice(0, i + 1)
            .join('/')}" is a file, not a directory.`
        );
      }
      curr = next;
    }
    return new InMemoryFileSystemAdapter(curr.name, curr.parent, this.hooks, curr, { parent: this, segments: pathSegments });
  }

  async hasDirectory(pathSegments: string[]): Promise<boolean> {
    try {
      await this.getDirectory(pathSegments, { create: false });
      return true;
    } catch {
      return false;
    }
  }

  async hasFile(pathSegments: string[]): Promise<boolean> {
    try {
      const { dir, leafName } = this.resolveParentNode(pathSegments, false);
      const key = this.findChildKey(dir, leafName);
      const child = key !== undefined ? dir.children.get(key) : undefined;
      return Boolean(child && child.kind === 'file');
    } catch {
      return false;
    }
  }

  async statFile(pathSegments: string[]): Promise<FileStat> {
    this.assertReadPermission();
    const { dir, leafName } = this.resolveParentNode(pathSegments, false);
    const key = this.findChildKey(dir, leafName);
    const child = key !== undefined ? dir.children.get(key) : undefined;
    if (!child || child.kind !== 'file') {
      throw new Error(`File "${pathSegments.join('/')}" not found.`);
    }
    if (child.unreadableReason) {
      throw new Error(child.unreadableReason);
    }
    return {
      size: child.data.byteLength,
      lastModified: child.lastModified,
    };
  }

  async readFileStream(pathSegments: string[]): Promise<ReadableStream<Uint8Array>> {
    this.assertReadPermission();
    const fullPath = this.getFullPath(pathSegments);
    await this.hooks.onBeforeRead?.(fullPath);

    const { dir, leafName } = this.resolveParentNode(pathSegments, false);
    const key = this.findChildKey(dir, leafName);
    const child = key !== undefined ? dir.children.get(key) : undefined;
    if (!child || child.kind !== 'file') {
      throw new Error(`File "${pathSegments.join('/')}" not found.`);
    }
    if (child.unreadableReason) {
      throw new Error(child.unreadableReason);
    }

    const snapshot = child.data.slice();
    const chunkSize = this.hooks.chunkSize ?? 64 * 1024;
    let offset = 0;

    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= snapshot.byteLength) {
          controller.close();
          return;
        }
        const end = Math.min(offset + chunkSize, snapshot.byteLength);
        controller.enqueue(snapshot.subarray(offset, end));
        offset = end;
      },
    });
  }

  async readFileBlob(pathSegments: string[]): Promise<Blob> {
    this.assertReadPermission();
    const fullPath = this.getFullPath(pathSegments);
    await this.hooks.onBeforeRead?.(fullPath);

    const { dir, leafName } = this.resolveParentNode(pathSegments, false);
    const key = this.findChildKey(dir, leafName);
    const child = key !== undefined ? dir.children.get(key) : undefined;
    if (!child || child.kind !== 'file') {
      throw new Error(`File "${pathSegments.join('/')}" not found.`);
    }
    if (child.unreadableReason) {
      throw new Error(child.unreadableReason);
    }
    return new Blob([new Uint8Array(child.data)]);
  }

  async readFileBytes(pathSegments: string[]): Promise<Uint8Array> {
    this.assertReadPermission();
    const fullPath = this.getFullPath(pathSegments);
    await this.hooks.onBeforeRead?.(fullPath);

    const { dir, leafName } = this.resolveParentNode(pathSegments, false);
    const key = this.findChildKey(dir, leafName);
    const child = key !== undefined ? dir.children.get(key) : undefined;
    if (!child || child.kind !== 'file') {
      throw new Error(`File "${pathSegments.join('/')}" not found.`);
    }
    if (child.unreadableReason) {
      throw new Error(child.unreadableReason);
    }
    return child.data.slice();
  }

  async readFileText(pathSegments: string[]): Promise<string> {
    const bytes = await this.readFileBytes(pathSegments);
    return new TextDecoder().decode(bytes);
  }

  async writeFileStream(
    pathSegments: string[],
    stream: ReadableStream<Uint8Array>,
    signalOrOptions?: AbortSignal | WriteOptions
  ): Promise<{ bytesWritten: number }> {
    this.assertWritePermission();
    const { signal, exclusive } = normalizeWriteOptions(signalOrOptions);
    const fullPath = this.getFullPath(pathSegments);
    await this.hooks.onBeforeWrite?.(fullPath);
    this.maybeFail(this.pathOf(pathSegments), 'file-write');

    const { dir, leafName } = this.resolveParentNode(pathSegments, true);
    const existingKey = this.findChildKey(dir, leafName);
    const targetKey = existingKey ?? leafName;
    if (exclusive) {
      this.assertExclusiveInDir(dir, leafName, pathSegments.join('/'));
    } else {
      const existing = existingKey !== undefined ? dir.children.get(existingKey) : undefined;
      if (existing && existing.kind === 'directory') {
        throw new Error(`Cannot overwrite directory "${existingKey}" with a file.`);
      }
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = stream.getReader();

    try {
      while (true) {
        if (signal?.aborted) {
          throw new DOMException('Write cancelled by user.', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const copy = value.slice();
          chunks.push(copy);
          total += copy.byteLength;
        }
      }
    } finally {
      reader.releaseLock();
    }

    // Re-check exclusive right before committing to map in case onBeforeWrite or stream pull mutated target
    if (exclusive) {
      this.assertExclusiveInDir(dir, leafName, pathSegments.join('/'));
    }

    const combined = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      combined.set(c, offset);
      offset += c.byteLength;
    }

    const commitKey = this.findChildKey(dir, leafName) ?? targetKey;
    dir.children.set(commitKey, {
      kind: 'file',
      name: commitKey,
      data: combined,
      lastModified: Date.now(),
    });

    await this.hooks.onAfterWrite?.(fullPath);
    return { bytesWritten: total };
  }

  async writeFileBytes(
    pathSegments: string[],
    data: Uint8Array,
    options?: { exclusive?: boolean }
  ): Promise<void> {
    this.assertWritePermission();
    const fullPath = this.getFullPath(pathSegments);
    await this.hooks.onBeforeWrite?.(fullPath);
    this.maybeFail(this.pathOf(pathSegments), 'file-write');

    const { dir, leafName } = this.resolveParentNode(pathSegments, true);
    const existingKey = this.findChildKey(dir, leafName);
    const targetKey = existingKey ?? leafName;
    if (options?.exclusive) {
      this.assertExclusiveInDir(dir, leafName, pathSegments.join('/'));
    } else {
      const existing = existingKey !== undefined ? dir.children.get(existingKey) : undefined;
      if (existing && existing.kind === 'directory') {
        throw new Error(`Cannot overwrite directory "${existingKey}" with a file.`);
      }
    }

    dir.children.set(targetKey, {
      kind: 'file',
      name: targetKey,
      data: data.slice(),
      lastModified: Date.now(),
    });

    await this.hooks.onAfterWrite?.(fullPath);
  }

  async writeFileText(
    pathSegments: string[],
    text: string,
    options?: { exclusive?: boolean }
  ): Promise<void> {
    await this.writeFileBytes(pathSegments, new TextEncoder().encode(text), options);
  }

  async removeEntry(pathSegments: string[], options?: { recursive?: boolean }): Promise<void> {
    this.assertWritePermission();
    const { dir, leafName } = this.resolveParentNode(pathSegments, false);
    const key = this.findChildKey(dir, leafName);
    const target = key !== undefined ? dir.children.get(key) : undefined;
    if (!target || key === undefined) {
      throw new Error(`Entry "${pathSegments.join('/')}" does not exist.`);
    }
    if (target.kind === 'directory' && target.children.size > 0 && !options?.recursive) {
      throw new Error(`Directory "${key}" is not empty.`);
    }
    dir.children.delete(key);
  }
}

