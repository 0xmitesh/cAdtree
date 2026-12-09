/**
 * Google Drive v3 client and deterministic in-memory Drive adapter.
 *
 * Uses pure browser `fetch()` against Drive v3 REST endpoints with `drive.file` tokens.
 * Large files (> 5 MB) use `uploadType=resumable` in multiples of 256 KiB from `Blob.slice`
 * without buffering whole files in memory.
 */

import { hashBytes } from "../engine/hash";
import { DriveOfflineError, DriveTokenExpiredError } from "./google-drive-auth";

export const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
export const DRIVE_CHUNK_ALIGN_BYTES = 256 * 1024;
export const DEFAULT_RESUMABLE_THRESHOLD_BYTES = 5 * 1024 * 1024;
export const DEFAULT_RESUMABLE_CHUNK_BYTES = 4 * 1024 * 1024;

const DRIVE_FIELDS = "id,name,mimeType,size,sha256Checksum,md5Checksum,modifiedTime,appProperties";

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  sha256Checksum?: string;
  md5Checksum?: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

export interface DriveUploadRequest {
  parentId: string;
  name: string;
  existingFileId?: string;
  blob: Blob;
  size: number;
  sha256: string;
  mimeType?: string;
  appProperties?: Record<string, string>;
  resumableSessionKey?: string;
  resumableThresholdBytes?: number;
  chunkBytes?: number;
  onChunkProgress?: (uploadedBytes: number, totalBytes: number) => void;
  signal?: AbortSignal;
}

export interface DriveAdapter {
  listChildren(parentId: string, options?: { signal?: AbortSignal }): Promise<DriveItem[]>;
  createFolder(
    parentId: string,
    name: string,
    options?: { appProperties?: Record<string, string>; signal?: AbortSignal },
  ): Promise<DriveItem>;
  uploadFile(request: DriveUploadRequest): Promise<DriveItem>;
  downloadFileStream(
    fileId: string,
    options?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>>;
  clearResumableSessions?(): void;
}

export class DriveConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveConflictError";
  }
}

export class DriveChecksumError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveChecksumError";
  }
}

export class DriveApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "DriveApiError";
    this.status = status;
  }
}

export function assertValidChunkBytes(chunkBytes: number): void {
  if (
    !Number.isInteger(chunkBytes) ||
    chunkBytes < DRIVE_CHUNK_ALIGN_BYTES ||
    chunkBytes % DRIVE_CHUNK_ALIGN_BYTES !== 0
  ) {
    throw new Error(
      `Resumable upload chunk size (${chunkBytes}) must be a positive multiple of 256 KiB (${DRIVE_CHUNK_ALIGN_BYTES} bytes).`,
    );
  }
}

export function verifyDriveItemIntegrity(
  item: DriveItem,
  expectedSize: number,
  expectedSha256: string,
  label: string,
): void {
  if (item.size !== expectedSize) {
    throw new DriveChecksumError(
      `Google Drive returned size ${String(item.size)} for ${label}, expected ${expectedSize} bytes.`,
    );
  }
  const actualSha = item.sha256Checksum?.toLowerCase();
  if ((expectedSize > 0 || actualSha !== undefined) && actualSha !== expectedSha256.toLowerCase()) {
    throw new DriveChecksumError(
      `Google Drive returned checksum ${actualSha ?? "(missing)"} for ${label}, expected ${expectedSha256}.`,
    );
  }
}

function parseDriveItem(raw: Record<string, unknown>): DriveItem {
  const size =
    typeof raw.size === "string"
      ? Number(raw.size)
      : typeof raw.size === "number"
        ? raw.size
        : undefined;
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    mimeType: String(raw.mimeType ?? ""),
    ...(size !== undefined && Number.isFinite(size) ? { size } : {}),
    ...(typeof raw.sha256Checksum === "string" ? { sha256Checksum: raw.sha256Checksum } : {}),
    ...(typeof raw.md5Checksum === "string" ? { md5Checksum: raw.md5Checksum } : {}),
    ...(typeof raw.modifiedTime === "string" ? { modifiedTime: raw.modifiedTime } : {}),
    ...(raw.appProperties && typeof raw.appProperties === "object"
      ? { appProperties: raw.appProperties as Record<string, string> }
      : {}),
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Google Drive operation was cancelled.", "AbortError");
  }
}

function parseRangeLastByte(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = /^bytes=0-(\d+)$/i.exec(rangeHeader.trim());
  return match ? Number(match[1]) : null;
}

async function readDriveErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: { message?: string } };
    if (data?.error?.message) return data.error.message;
  } catch {
    /* ignore */
  }
  return `Google Drive returned HTTP ${response.status}.`;
}

export function createGoogleDriveAdapter(options: {
  getAccessToken: () => string | null;
  onTokenExpired: () => void;
  fetchFn?: typeof fetch;
}): DriveAdapter {
  const fetchImpl = options.fetchFn ?? fetch;
  const resumableSessions = new Map<string, string>();

  const requireToken = (): string => {
    const token = options.getAccessToken();
    if (!token) {
      options.onTokenExpired();
      throw new DriveTokenExpiredError();
    }
    return token;
  };

  const runFetch = async (
    url: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<Response> => {
    throwIfAborted(signal);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new DriveOfflineError();
    }
    try {
      const response = await fetchImpl(url, { ...init, signal });
      if (response.status === 401) {
        options.onTokenExpired();
        throw new DriveTokenExpiredError();
      }
      return response;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      if (err instanceof DriveTokenExpiredError || err instanceof DriveOfflineError) throw err;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new DriveOfflineError();
      }
      if (err instanceof TypeError) {
        throw new DriveOfflineError();
      }
      throw err;
    }
  };

  const assertOkJson = async (response: Response): Promise<Record<string, unknown>> => {
    if (!response.ok) {
      throw new DriveApiError(response.status, await readDriveErrorMessage(response));
    }
    return (await response.json()) as Record<string, unknown>;
  };

  const listChildren = async (
    parentId: string,
    opts?: { signal?: AbortSignal },
  ): Promise<DriveItem[]> => {
    const items: DriveItem[] = [];
    let pageToken: string | undefined;
    do {
      const token = requireToken();
      const escapedParent = parentId.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const params = new URLSearchParams({
        q: `'${escapedParent}' in parents and trashed = false`,
        fields: `nextPageToken,files(${DRIVE_FIELDS})`,
        pageSize: "1000",
        spaces: "drive",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const response = await runFetch(
        `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
        { method: "GET", headers: { Authorization: `Bearer ${token}` } },
        opts?.signal,
      );
      const json = await assertOkJson(response);
      if (Array.isArray(json.files)) {
        for (const file of json.files) {
          items.push(parseDriveItem(file as Record<string, unknown>));
        }
      }
      pageToken = typeof json.nextPageToken === "string" ? json.nextPageToken : undefined;
    } while (pageToken);
    return items;
  };

  const createFolder = async (
    parentId: string,
    name: string,
    opts?: { appProperties?: Record<string, string>; signal?: AbortSignal },
  ): Promise<DriveItem> => {
    const token = requireToken();
    const metadata: Record<string, unknown> = {
      name,
      mimeType: DRIVE_FOLDER_MIME,
      parents: [parentId],
    };
    if (opts?.appProperties) metadata.appProperties = opts.appProperties;
    const response = await runFetch(
      `https://www.googleapis.com/drive/v3/files?fields=${encodeURIComponent(DRIVE_FIELDS)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify(metadata),
      },
      opts?.signal,
    );
    return parseDriveItem(await assertOkJson(response));
  };

  const uploadMultipart = async (request: DriveUploadRequest): Promise<DriveItem> => {
    const token = requireToken();
    const boundary = `cadtree_${crypto.randomUUID().replace(/-/g, "")}`;
    const metadata: Record<string, unknown> = request.existingFileId
      ? {
          name: request.name,
          ...(request.appProperties ? { appProperties: request.appProperties } : {}),
        }
      : {
          name: request.name,
          parents: [request.parentId],
          ...(request.appProperties ? { appProperties: request.appProperties } : {}),
        };
    const contentType = request.mimeType ?? "application/octet-stream";
    const preamble =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`;
    const epilogue = `\r\n--${boundary}--`;
    const body = new Blob([preamble, request.blob, epilogue]);
    const baseUrl = request.existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(request.existingFileId)}`
      : `https://www.googleapis.com/upload/drive/v3/files`;
    const response = await runFetch(
      `${baseUrl}?uploadType=multipart&fields=${encodeURIComponent(DRIVE_FIELDS)}`,
      {
        method: request.existingFileId ? "PATCH" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      },
      request.signal,
    );
    const item = parseDriveItem(await assertOkJson(response));
    verifyDriveItemIntegrity(item, request.size, request.sha256, request.name);
    request.onChunkProgress?.(request.size, request.size);
    return item;
  };

  const uploadResumable = async (request: DriveUploadRequest): Promise<DriveItem> => {
    const chunkBytes = request.chunkBytes ?? DEFAULT_RESUMABLE_CHUNK_BYTES;
    assertValidChunkBytes(chunkBytes);
    const sessionKey = request.resumableSessionKey ?? `${request.parentId}/${request.name}`;
    let sessionUri = resumableSessions.get(sessionKey);
    let offset = 0;

    if (sessionUri) {
      const probeResponse = await runFetch(
        sessionUri,
        {
          method: "PUT",
          headers: { "Content-Range": `bytes */${request.size}` },
        },
        request.signal,
      );
      if (probeResponse.status === 200 || probeResponse.status === 201) {
        resumableSessions.delete(sessionKey);
        const item = parseDriveItem((await probeResponse.json()) as Record<string, unknown>);
        verifyDriveItemIntegrity(item, request.size, request.sha256, request.name);
        request.onChunkProgress?.(request.size, request.size);
        return item;
      }
      if (probeResponse.status === 308) {
        const lastByte = parseRangeLastByte(probeResponse.headers.get("Range"));
        offset = lastByte === null ? 0 : lastByte + 1;
        request.onChunkProgress?.(offset, request.size);
      } else {
        resumableSessions.delete(sessionKey);
        sessionUri = undefined;
      }
    }

    if (!sessionUri) {
      const token = requireToken();
      const metadata: Record<string, unknown> = request.existingFileId
        ? {
            name: request.name,
            ...(request.appProperties ? { appProperties: request.appProperties } : {}),
          }
        : {
            name: request.name,
            parents: [request.parentId],
            ...(request.appProperties ? { appProperties: request.appProperties } : {}),
          };
      const baseUrl = request.existingFileId
        ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(request.existingFileId)}`
        : `https://www.googleapis.com/upload/drive/v3/files`;
      const initResponse = await runFetch(
        `${baseUrl}?uploadType=resumable&fields=${encodeURIComponent(DRIVE_FIELDS)}`,
        {
          method: request.existingFileId ? "PATCH" : "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": String(request.size),
            "X-Upload-Content-Type": request.mimeType ?? "application/octet-stream",
          },
          body: JSON.stringify(metadata),
        },
        request.signal,
      );
      if (!initResponse.ok) {
        throw new DriveApiError(initResponse.status, await readDriveErrorMessage(initResponse));
      }
      const location = initResponse.headers.get("Location");
      if (!location) {
        throw new DriveApiError(500, "Google Drive did not return a resumable upload session URL.");
      }
      sessionUri = location;
      resumableSessions.set(sessionKey, sessionUri);
    }

    while (offset < request.size || request.size === 0) {
      throwIfAborted(request.signal);
      const end = request.size === 0 ? 0 : Math.min(offset + chunkBytes, request.size);
      const chunk = request.blob.slice(offset, end);
      const contentRange =
        request.size === 0 ? "bytes */0" : `bytes ${offset}-${end - 1}/${request.size}`;
      const chunkResponse = await runFetch(
        sessionUri,
        {
          method: "PUT",
          headers: { "Content-Range": contentRange },
          body: request.size === 0 ? undefined : chunk,
        },
        request.signal,
      );

      if (chunkResponse.status === 200 || chunkResponse.status === 201) {
        resumableSessions.delete(sessionKey);
        const item = parseDriveItem((await chunkResponse.json()) as Record<string, unknown>);
        verifyDriveItemIntegrity(item, request.size, request.sha256, request.name);
        request.onChunkProgress?.(request.size, request.size);
        return item;
      }

      if (chunkResponse.status === 308) {
        const lastByte = parseRangeLastByte(chunkResponse.headers.get("Range"));
        offset = lastByte === null ? end : lastByte + 1;
        request.onChunkProgress?.(offset, request.size);
        if (request.size === 0) break;
        continue;
      }

      if (chunkResponse.status === 404 || chunkResponse.status === 410) {
        resumableSessions.delete(sessionKey);
      }
      throw new DriveApiError(chunkResponse.status, await readDriveErrorMessage(chunkResponse));
    }

    throw new DriveApiError(500, `Resumable upload for ${request.name} ended without completion.`);
  };

  return {
    listChildren,
    createFolder,
    uploadFile(request) {
      const threshold = request.resumableThresholdBytes ?? DEFAULT_RESUMABLE_THRESHOLD_BYTES;
      if (request.size > threshold || (request.resumableSessionKey && resumableSessions.has(request.resumableSessionKey))) {
        return uploadResumable(request);
      }
      return uploadMultipart(request);
    },
    async downloadFileStream(fileId, opts) {
      const token = requireToken();
      const response = await runFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
        { method: "GET", headers: { Authorization: `Bearer ${token}` } },
        opts?.signal,
      );
      if (!response.ok) {
        throw new DriveApiError(response.status, await readDriveErrorMessage(response));
      }
      if (!response.body) {
        throw new DriveApiError(500, "Google Drive returned an empty download stream.");
      }
      return response.body;
    },
    clearResumableSessions() {
      resumableSessions.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// In-memory Drive adapter (for deterministic unit tests & Playwright mocks)
// ---------------------------------------------------------------------------

interface MemoryDriveFolder {
  kind: "folder";
  id: string;
  parentId: string | null;
  name: string;
  children: Set<string>;
  modifiedTime: string;
  appProperties?: Record<string, string>;
}

interface MemoryDriveFile {
  kind: "file";
  id: string;
  parentId: string;
  name: string;
  mimeType: string;
  data: Uint8Array;
  sha256: string;
  modifiedTime: string;
  appProperties?: Record<string, string>;
}

interface MemoryResumableSession {
  key: string;
  parentId: string;
  name: string;
  existingFileId?: string;
  mimeType: string;
  totalSize: number;
  receivedBytes: number;
  parts: Uint8Array[];
  appProperties?: Record<string, string>;
}

export interface InMemoryDriveFaultHooks {
  /** Rejects the next upload/list/download call with DriveOfflineError when true. */
  offline?: boolean;
  /** Rejects the next call as 401 token expired (and calls onTokenExpired) when true. */
  tokenExpired?: boolean;
  /** Fails once after committing this many resumable chunks across uploads (then clears). */
  failNextResumableAfterChunks?: { count: number; error: "offline" | "expired" };
  /** Forces Drive's returned upload metadata to carry a wrong checksum or size for matching file names. */
  corruptReturnedMetadataFor?: (name: string) => { size?: number; sha256Checksum?: string } | undefined;
}

export class InMemoryDriveAdapter implements DriveAdapter {
  private nodes = new Map<string, MemoryDriveFolder | MemoryDriveFile>();
  private resumableSessions = new Map<string, MemoryResumableSession>();
  private nextId = 1;
  private hooks: InMemoryDriveFaultHooks = {};
  private onTokenExpired?: () => void;
  readonly uploadedChunks: { name: string; offset: number; length: number }[] = [];
  readonly uploadCalls: { name: string; size: number; mode: "multipart" | "resumable" }[] = [];

  constructor(options?: { onTokenExpired?: () => void; hooks?: InMemoryDriveFaultHooks }) {
    this.onTokenExpired = options?.onTokenExpired;
    if (options?.hooks) this.hooks = { ...options.hooks };
    this.nodes.set("root", {
      kind: "folder",
      id: "root",
      parentId: null,
      name: "My Drive",
      children: new Set(),
      modifiedTime: new Date().toISOString(),
    });
  }

  setHooks(hooks: Partial<InMemoryDriveFaultHooks>): void {
    Object.assign(this.hooks, hooks);
  }

  private checkAccess(signal?: AbortSignal): void {
    throwIfAborted(signal);
    if (this.hooks.offline || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      throw new DriveOfflineError();
    }
    if (this.hooks.tokenExpired) {
      this.onTokenExpired?.();
      throw new DriveTokenExpiredError();
    }
  }

  async seedFolder(
    parentId: string,
    name: string,
    appProperties?: Record<string, string>,
  ): Promise<DriveItem> {
    return this.createFolderInternal(parentId, name, appProperties);
  }

  async seedFile(
    parentId: string,
    name: string,
    content: Uint8Array | string,
    options?: { sha256Override?: string; appProperties?: Record<string, string> },
  ): Promise<DriveItem> {
    const data =
      typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content);
    const parent = this.nodes.get(parentId);
    if (!parent || parent.kind !== "folder") {
      throw new Error(`Parent folder "${parentId}" not found.`);
    }
    const existing = [...parent.children]
      .map((id) => this.nodes.get(id)!)
      .find((n) => n.name === name);
    const id = existing?.id ?? `drive-file-${this.nextId++}`;
    const node: MemoryDriveFile = {
      kind: "file",
      id,
      parentId,
      name,
      mimeType: "application/octet-stream",
      data,
      sha256: options?.sha256Override ?? hashBytes(data),
      modifiedTime: new Date().toISOString(),
      appProperties: options?.appProperties,
    };
    this.nodes.set(id, node);
    parent.children.add(id);
    return this.toItem(node);
  }

  readStoredBytes(fileId: string): Uint8Array {
    const node = this.nodes.get(fileId);
    if (!node || node.kind !== "file") throw new Error(`File "${fileId}" not found.`);
    return new Uint8Array(node.data);
  }

  private toItem(node: MemoryDriveFolder | MemoryDriveFile): DriveItem {
    if (node.kind === "folder") {
      return {
        id: node.id,
        name: node.name,
        mimeType: DRIVE_FOLDER_MIME,
        modifiedTime: node.modifiedTime,
        ...(node.appProperties ? { appProperties: { ...node.appProperties } } : {}),
      };
    }
    return {
      id: node.id,
      name: node.name,
      mimeType: node.mimeType,
      size: node.data.byteLength,
      sha256Checksum: node.sha256,
      modifiedTime: node.modifiedTime,
      ...(node.appProperties ? { appProperties: { ...node.appProperties } } : {}),
    };
  }

  private createFolderInternal(
    parentId: string,
    name: string,
    appProperties?: Record<string, string>,
  ): DriveItem {
    const parent = this.nodes.get(parentId);
    if (!parent || parent.kind !== "folder") {
      throw new Error(`Parent folder "${parentId}" not found.`);
    }
    const id = `drive-folder-${this.nextId++}`;
    const folder: MemoryDriveFolder = {
      kind: "folder",
      id,
      parentId,
      name,
      children: new Set(),
      modifiedTime: new Date().toISOString(),
      appProperties,
    };
    this.nodes.set(id, folder);
    parent.children.add(id);
    return this.toItem(folder);
  }

  async listChildren(parentId: string, opts?: { signal?: AbortSignal }): Promise<DriveItem[]> {
    this.checkAccess(opts?.signal);
    const parent = this.nodes.get(parentId);
    if (!parent || parent.kind !== "folder") {
      throw new DriveApiError(404, `Folder "${parentId}" not found.`);
    }
    return [...parent.children]
      .map((id) => this.nodes.get(id))
      .filter((n): n is MemoryDriveFolder | MemoryDriveFile => Boolean(n))
      .map((n) => this.toItem(n));
  }

  async createFolder(
    parentId: string,
    name: string,
    opts?: { appProperties?: Record<string, string>; signal?: AbortSignal },
  ): Promise<DriveItem> {
    this.checkAccess(opts?.signal);
    return this.createFolderInternal(parentId, name, opts?.appProperties);
  }

  async uploadFile(request: DriveUploadRequest): Promise<DriveItem> {
    this.checkAccess(request.signal);
    const threshold = request.resumableThresholdBytes ?? DEFAULT_RESUMABLE_THRESHOLD_BYTES;
    const sessionKey = request.resumableSessionKey ?? `${request.parentId}/${request.name}`;
    const isResumable = request.size > threshold || this.resumableSessions.has(sessionKey);

    if (!isResumable) {
      this.uploadCalls.push({ name: request.name, size: request.size, mode: "multipart" });
      const data = new Uint8Array(await request.blob.arrayBuffer());
      const item = this.commitFile(request, data);
      const corrupted = this.hooks.corruptReturnedMetadataFor?.(request.name);
      const reported = corrupted ? { ...item, ...corrupted } : item;
      verifyDriveItemIntegrity(reported, request.size, request.sha256, request.name);
      request.onChunkProgress?.(request.size, request.size);
      return reported;
    }

    this.uploadCalls.push({ name: request.name, size: request.size, mode: "resumable" });
    const chunkBytes = request.chunkBytes ?? DEFAULT_RESUMABLE_CHUNK_BYTES;
    assertValidChunkBytes(chunkBytes);

    let session = this.resumableSessions.get(sessionKey);
    if (!session) {
      session = {
        key: sessionKey,
        parentId: request.parentId,
        name: request.name,
        existingFileId: request.existingFileId,
        mimeType: request.mimeType ?? "application/octet-stream",
        totalSize: request.size,
        receivedBytes: 0,
        parts: [],
        appProperties: request.appProperties,
      };
      this.resumableSessions.set(sessionKey, session);
    }

    let chunksInThisCall = 0;
    while (session.receivedBytes < request.size || request.size === 0) {
      this.checkAccess(request.signal);
      if (
        this.hooks.failNextResumableAfterChunks &&
        chunksInThisCall >= this.hooks.failNextResumableAfterChunks.count
      ) {
        const mode = this.hooks.failNextResumableAfterChunks.error;
        this.hooks.failNextResumableAfterChunks = undefined;
        if (mode === "expired") {
          this.onTokenExpired?.();
          throw new DriveTokenExpiredError();
        }
        throw new DriveOfflineError();
      }
      const start = session.receivedBytes;
      const end = request.size === 0 ? 0 : Math.min(start + chunkBytes, request.size);
      const slice = request.blob.slice(start, end);
      const chunkData = new Uint8Array(await slice.arrayBuffer());
      this.uploadedChunks.push({
        name: request.name,
        offset: start,
        length: chunkData.byteLength,
      });
      session.parts.push(chunkData);
      session.receivedBytes = end;
      chunksInThisCall++;
      request.onChunkProgress?.(session.receivedBytes, request.size);
      if (request.size === 0) break;
    }

    const assembled = new Uint8Array(session.receivedBytes);
    let pos = 0;
    for (const part of session.parts) {
      assembled.set(part, pos);
      pos += part.byteLength;
    }
    this.resumableSessions.delete(sessionKey);
    const item = this.commitFile(request, assembled);
    const corrupted = this.hooks.corruptReturnedMetadataFor?.(request.name);
    const reported = corrupted ? { ...item, ...corrupted } : item;
    verifyDriveItemIntegrity(reported, request.size, request.sha256, request.name);
    return reported;
  }

  private commitFile(request: DriveUploadRequest, data: Uint8Array): DriveItem {
    const parent = this.nodes.get(request.parentId);
    if (!parent || parent.kind !== "folder") {
      throw new DriveApiError(404, `Parent folder "${request.parentId}" not found.`);
    }
    const id = request.existingFileId ?? `drive-file-${this.nextId++}`;
    const node: MemoryDriveFile = {
      kind: "file",
      id,
      parentId: request.parentId,
      name: request.name,
      mimeType: request.mimeType ?? "application/octet-stream",
      data,
      sha256: hashBytes(data),
      modifiedTime: new Date().toISOString(),
      appProperties: request.appProperties,
    };
    this.nodes.set(id, node);
    parent.children.add(id);
    return this.toItem(node);
  }

  async downloadFileStream(
    fileId: string,
    opts?: { signal?: AbortSignal },
  ): Promise<ReadableStream<Uint8Array>> {
    this.checkAccess(opts?.signal);
    const node = this.nodes.get(fileId);
    if (!node || node.kind !== "file") {
      throw new DriveApiError(404, `File "${fileId}" not found.`);
    }
    const snapshot = new Uint8Array(node.data);
    return new ReadableStream<Uint8Array>({
      start(controller) {
        if (snapshot.byteLength > 0) controller.enqueue(snapshot);
        controller.close();
      },
    });
  }

  clearResumableSessions(): void {
    this.resumableSessions.clear();
  }
}

export function resolveDriveAdapter(
  getAccessToken: () => string | null,
  onTokenExpired: () => void,
  explicit?: DriveAdapter,
): DriveAdapter {
  if (explicit) return explicit;
  if (!import.meta.env?.PROD) {
    const testDrive = (
      globalThis as { __CADTREE_TEST_DRIVE__?: DriveAdapter }
    ).__CADTREE_TEST_DRIVE__;
    if (testDrive) return testDrive;
  }
  return createGoogleDriveAdapter({ getAccessToken, onTokenExpired });
}
