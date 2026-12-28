import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { InMemoryFileSystemAdapter, type FileSystemDirectoryAdapter } from "../engine/fs-adapter";
import { createHome, createHomeWorkspace, openHome } from "../engine/home-service";
import { hashBytes, hashString } from "../engine/hash";
import { withProjectWriterLock } from "../engine/locks";
import { getObjectPathSegments } from "../engine/object-store";
import { legacyApplication } from "../engine/fixtures";
import { removeCopies, reviewCopies } from "../engine/application-copies";
import { importReferenceAttachment } from "../engine/references";
import { PathBudgetError } from "../engine/path-budget";
import { captureRevision, captureUnderLock } from "../engine/revision-service";
import { openExistingVault } from "../engine/vault-service";
import { scanBranchChanges } from "../engine/scanner";
import {
  buildApplyPreview,
  buildReplacePlan,
  prepareApplyPreview,
  replacePlanHash,
} from "../engine/apply-preview";
import { applicationReview, applyAndSave, replaceWorkingFiles } from "../engine/application-service";
import { getBranchBaseline } from "../engine/branch-state";
import {
  createManagedBranch,
  createProject,
  importProject,
  openWorkspace,
  managementChecksum,
  resolveManagedProject,
} from "../engine/workspace-service";
import { changeCaseLifecycle } from "../engine/case-lifecycle-service";
import { caseLifecycle } from "../engine/case-lifecycle";
import {
  DRIVE_CHUNK_ALIGN_BYTES,
  DriveApiError,
  DriveChecksumError,
  DriveConflictError,
  InMemoryDriveAdapter,
  createGoogleDriveAdapter,
  verifyDriveItemIntegrity,
} from "./drive-adapter";
import {
  CADTREE_BACKUPS_FOLDER_NAME,
  UnsavedChangesBackupError,
  backupHomeToDrive,
  NoProjectToBackUpError,
  driveHomeFolderName,
  inspectHomeForBackup,
  listDriveHomeBackups,
  restoreHomeFromDrive,
} from "./drive-backup-service";
import { DriveOfflineError, DriveTokenExpiredError } from "./google-drive-auth";
import { md5Blob } from "./md5";

const notes = { problem: "Initial", modification: "", observations: "Test" };

async function buildSampleHome() {
  const homeRoot = new InMemoryFileSystemAdapter("Work Home");
  const createdHome = await createHome(homeRoot);
  const ws = await createHomeWorkspace(homeRoot, "Client ABC", {
    expectedHomeId: createdHome.identity.homeId,
  });
  const src = new InMemoryFileSystemAdapter("Gripper source");
  await src.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v1-geometry");
  await src.writeFileText(["Assembly.SLDASM"], "asm-v1");
  const proj = await importProject(ws.workspace.root, src, "Gripper");
  const mainDir = proj.workingFolders["branch-main"]!;
  const v1 = await captureRevision(mainDir, proj.vaultDir, {
    branchId: "branch-main",
    summary: "Initial version",
    notes,
  });
  // Create a design case too
  const branched = await createManagedBranch(ws.workspace.root, proj.record.containerPath, {
    sourceRevisionId: v1.revision.manifest.revisionId,
    name: "Light jaw",
    reason: "Reduce mass",
  });
  await branched.workingFolders[branched.createdBranchId]!.writeFileText(
    ["Parts", "Jaw.SLDPRT"],
    "jaw-light-geometry",
  );
  await captureRevision(branched.workingFolders[branched.createdBranchId]!, proj.vaultDir, {
    branchId: branched.createdBranchId,
    summary: "Lighter jaw",
    notes,
  });

  // Add OS clutter, temp files, staging, cache, quarantine, Discarded — all must be excluded from backup
  await mainDir.writeFileText([".DS_Store"], "finder clutter");
  await mainDir.writeFileText(["~$Jaw.SLDPRT"], "lock file");
  await proj.vaultDir.writeFileText(["staging", "orphan.tmp"], "staging data");
  await proj.vaultDir.writeFileText(["quarantine", "bad.bin"], "quarantined");
  const container = await ws.workspace.root.getDirectory(proj.record.containerPath.split("/"));
  await container.writeFileText(["_MAP cAdtree.txt"], "map content\r\n");
  await container.writeFileText(["_RESTORE cAdtree.html"], "<html>restore</html>");
  await container.writeFileText(["Discarded", "2026-12-09 10.00", "old.txt"], "discarded bytes");

  return { homeRoot, homeId: createdHome.identity.homeId, ws, proj, v1 };
}

test("whole-home backup includes saved versions and metadata, excludes working/staging/cache/quarantine/clutter, and skips unchanged files incrementally", async () => {
  const { homeRoot, homeId, ws, proj } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();

  const first = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(first.workspacesBackedUp, 1);
  assert.equal(first.projectsBackedUp, 1);
  assert.ok(first.uploadedFiles > 0);
  assert.equal(first.skippedFiles, 0);
  assert.equal(first.driveFolderName, driveHomeFolderName("Work Home", homeId));

  // Verify Drive tree contents
  const backups = await listDriveHomeBackups(drive);
  assert.equal(backups.length, 1);
  assert.equal(backups[0].homeId, homeId);
  assert.equal(backups[0].workspaceCount, 1);
  assert.equal(backups[0].projectCount, 1);

  const rootChildren = await drive.listChildren("root");
  assert.ok(rootChildren.some((c) => c.name === CADTREE_BACKUPS_FOLDER_NAME));

  // Walk entire Drive home folder to inspect included/excluded paths
  const drivePaths: string[] = [];
  const walk = async (folderId: string, prefix: string) => {
    for (const item of await drive.listChildren(folderId)) {
      const p = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.mimeType === "application/vnd.google-apps.folder") {
        await walk(item.id, p);
      } else {
        drivePaths.push(p);
      }
    }
  };
  await walk(first.driveFolderId, "");
  assert.ok(drivePaths.includes(".cadtree-home.json"));
  assert.ok(drivePaths.some((p) => p.startsWith(".cadtree-home/workspaces/") && p.endsWith(".ready.json")));
  assert.ok(drivePaths.includes("Client ABC/.cadtree-workspace.json"));
  assert.ok(drivePaths.includes("Client ABC/projects/Gripper/.cadtree/project.json"));
  assert.ok(drivePaths.includes("Client ABC/projects/Gripper/.cadtree/ready.json"));
  assert.ok(drivePaths.includes("Client ABC/projects/Gripper/_MAP cAdtree.txt"));
  assert.ok(drivePaths.includes("Client ABC/projects/Gripper/_RESTORE cAdtree.html"));
  assert.ok(drivePaths.some((p) => p.includes("/vault/objects/") && p.endsWith(".bin")));
  assert.ok(drivePaths.some((p) => p.includes("/vault/revisions/") && p.endsWith(".manifest.json")));
  assert.ok(drivePaths.some((p) => p.includes("/vault/completed/") && p.endsWith(".done.json")));

  // Excluded paths must never appear on Drive
  for (const forbidden of ["/working/", "/Discarded/", "/vault/staging/", "/vault/cache/", "/vault/quarantine/", ".DS_Store", "~$Jaw"]) {
    assert.equal(
      drivePaths.some((p) => p.includes(forbidden)),
      false,
      `Drive backup must exclude ${forbidden}`,
    );
  }

  // Second backup with no changes skips everything
  const second = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(second.uploadedFiles, 0);
  assert.equal(second.skippedFiles, first.uploadedFiles);

  // Save V3 on Main -> third backup uploads only the new object, V3 manifest/completion, and updated guide files
  const mainDir = proj.workingFolders["branch-main"]!;
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v3-geometry");
  await captureRevision(mainDir, proj.vaultDir, {
    branchId: "branch-main",
    summary: "Third version",
    notes,
  });
  const container = await ws.workspace.root.getDirectory(proj.record.containerPath.split("/"));
  await container.writeFileText(["_MAP cAdtree.txt"], "updated map v3\r\n");

  const third = await backupHomeToDrive({ homeRoot, drive });
  assert.ok(third.uploadedFiles > 0 && third.uploadedFiles < first.uploadedFiles);
  assert.ok(third.skippedFiles >= 2, "existing V1/V2 objects and records were skipped");
});

test("backup refuses when a ready project has unsaved working changes and skips non-ready projects", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  // Add a damaged/incomplete project to verify it is skipped cleanly
  const badProjDir = await ws.workspace.root.getDirectory(["projects", "Broken"], { create: true });
  await badProjDir.writeFileText([".cadtree", "attempt.json"], JSON.stringify({
    operation: "create",
    name: "Broken",
    containerPath: "projects/Broken",
    startedAt: new Date().toISOString(),
  }));

  // Modify a working file without saving a version
  await proj.workingFolders["branch-main"]!.writeFileText(["Parts", "Jaw.SLDPRT"], "unsaved edit!");

  const plan = await inspectHomeForBackup(homeRoot);
  assert.equal(plan.unsavedProjects.length, 1);
  assert.equal(plan.unsavedProjects[0].projectName, "Gripper");
  assert.equal(plan.unsavedProjects[0].branchName, "Main");
  assert.equal(plan.skippedEntries.length, 1);
  assert.equal(plan.skippedEntries[0].name, "Broken");

  const drive = new InMemoryDriveAdapter();
  await assert.rejects(
    backupHomeToDrive({ homeRoot, drive }),
    UnsavedChangesBackupError,
  );
  // Nothing was created on Drive
  assert.deepEqual(await listDriveHomeBackups(drive), []);
});

test("an unreadable working file or folder is named in plain words, with the technical text kept", async () => {
  for (const locked of ["file", "folder"]) {
    const { homeRoot, proj } = await buildSampleHome();
    const mainDir = proj.workingFolders["branch-main"]!;
    if (locked === "file")
      (mainDir as InMemoryFileSystemAdapter).markFileUnreadable(["Parts", "Jaw.SLDPRT"], "held elsewhere");
    else
      homeRoot.setHooks({
        onBeforeListEntries: (path) => {
          if (path.endsWith("working/main")) throw new Error("held elsewhere");
        },
      });
    const [warning] = (await inspectHomeForBackup(homeRoot)).unsavedProjects;
    assert.equal(
      warning.reason,
      locked === "file" ? "Could not read Parts/Jaw.SLDPRT." : "Could not read the working folder.",
    );
    assert.match(warning.detail!, /held elsewhere/);
  }
});

test("resumable chunked upload splits files > threshold in 256 KiB multiples via Blob.slice and resumes after mid-upload interruption", async () => {
  const homeRoot = new InMemoryFileSystemAdapter("Big Home");
  const home = await createHome(homeRoot);
  const ws = await createHomeWorkspace(homeRoot, "CAD", {
    expectedHomeId: home.identity.homeId,
  });
  const proj = await createProject(ws.workspace.root, "BigAssembly");
  const mainDir = proj.workingFolders["branch-main"]!;

  // 768 KiB file with a 512 KiB threshold and 256 KiB chunk size -> 3 chunks via Blob.slice
  const bigBytes = new Uint8Array(3 * DRIVE_CHUNK_ALIGN_BYTES);
  for (let i = 0; i < bigBytes.length; i++) bigBytes[i] = (i * 31) & 0xff;
  await mainDir.writeFileBytes(["BigPart.SLDPRT"], bigBytes);
  await captureRevision(mainDir, proj.vaultDir, {
    branchId: "branch-main",
    summary: "Large part",
    notes,
  });

  const drive = new InMemoryDriveAdapter({
    hooks: {
      failNextResumableAfterChunks: { count: 1, error: "offline" },
    },
  });

  await assert.rejects(
    backupHomeToDrive({
      homeRoot,
      drive,
      resumableThresholdBytes: 2 * DRIVE_CHUNK_ALIGN_BYTES,
      chunkBytes: DRIVE_CHUNK_ALIGN_BYTES,
    }),
    DriveOfflineError,
  );
  assert.equal(drive.uploadedChunks.length, 1);
  assert.equal(drive.uploadedChunks[0].offset, 0);
  assert.equal(drive.uploadedChunks[0].length, DRIVE_CHUNK_ALIGN_BYTES);

  // Retry resumes from chunk 2 (offset 256 KiB) without re-uploading chunk 0!
  const resumed = await backupHomeToDrive({
    homeRoot,
    drive,
    resumableThresholdBytes: 2 * DRIVE_CHUNK_ALIGN_BYTES,
    chunkBytes: DRIVE_CHUNK_ALIGN_BYTES,
  });
  assert.ok(resumed.uploadedFiles > 0);
  assert.equal(drive.uploadedChunks.length, 3);
  assert.deepEqual(
    drive.uploadedChunks.map((c) => [c.offset, c.length]),
    [
      [0, DRIVE_CHUNK_ALIGN_BYTES],
      [DRIVE_CHUNK_ALIGN_BYTES, DRIVE_CHUNK_ALIGN_BYTES],
      [2 * DRIVE_CHUNK_ALIGN_BYTES, DRIVE_CHUNK_ALIGN_BYTES],
    ],
  );
});

test("real Google Drive HTTP client handles resumable 308 resume, 401 token expiry, and offline fetch failure", async () => {
  let token: string | null = "tok-1";
  let expiredCalls = 0;
  const requests: { url: string; method: string; range?: string | null; bodySize?: number }[] = [];
  let failChunkTwo = true;

  const data = new Uint8Array(3 * DRIVE_CHUNK_ALIGN_BYTES);
  data.fill(42);
  const sha = hashBytes(data);
  const blob = new Blob([data]);

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const range = headers.get("Content-Range");
    const bodySize =
      init?.body && typeof init.body === "object" && "size" in init.body
        ? (init.body as Blob).size
        : undefined;
    requests.push({ url, method, range, bodySize });

    if (url.includes("uploadType=resumable")) {
      return new Response(null, {
        status: 200,
        headers: { Location: "https://upload.example.com/session-1" },
      });
    }
    if (url === "https://upload.example.com/session-1") {
      if (range === `bytes */${data.byteLength}`) {
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${DRIVE_CHUNK_ALIGN_BYTES - 1}` },
        });
      }
      if (range?.startsWith(`bytes ${DRIVE_CHUNK_ALIGN_BYTES}-`) && failChunkTwo) {
        failChunkTwo = false;
        return new Response(JSON.stringify({ error: { message: "Token expired" } }), { status: 401 });
      }
      if (range?.startsWith(`bytes ${2 * DRIVE_CHUNK_ALIGN_BYTES}-`)) {
        return new Response(
          JSON.stringify({
            id: "file-99",
            name: "big.bin",
            mimeType: "application/octet-stream",
            size: String(data.byteLength),
            sha256Checksum: sha,
          }),
          { status: 200 },
        );
      }
      if (range?.startsWith(`bytes 0-`)) {
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${DRIVE_CHUNK_ALIGN_BYTES - 1}` },
        });
      }
      if (range?.startsWith(`bytes ${DRIVE_CHUNK_ALIGN_BYTES}-`)) {
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${2 * DRIVE_CHUNK_ALIGN_BYTES - 1}` },
        });
      }
      return new Response(null, { status: 308 });
    }
    return new Response("{}", { status: 404 });
  };

  const client = createGoogleDriveAdapter({
    getAccessToken: () => token,
    onTokenExpired: () => {
      expiredCalls++;
      token = null;
    },
    fetchFn: fakeFetch,
  });

  await assert.rejects(
    client.uploadFile({
      parentId: "p1",
      name: "big.bin",
      blob,
      size: data.byteLength,
      sha256: sha,
      resumableSessionKey: "k1",
      resumableThresholdBytes: 2 * DRIVE_CHUNK_ALIGN_BYTES,
      chunkBytes: DRIVE_CHUNK_ALIGN_BYTES,
    }),
    DriveTokenExpiredError,
  );
  assert.equal(expiredCalls, 1);
  assert.equal(token, null);

  // User clicks Reconnect -> gets new token -> retries same sessionKey -> probes bytes */total and finishes remaining chunks!
  token = "tok-2";
  const result = await client.uploadFile({
    parentId: "p1",
    name: "big.bin",
    blob,
    size: data.byteLength,
    sha256: sha,
    resumableSessionKey: "k1",
    resumableThresholdBytes: 2 * DRIVE_CHUNK_ALIGN_BYTES,
    chunkBytes: DRIVE_CHUNK_ALIGN_BYTES,
  });
  assert.equal(result.id, "file-99");
  assert.ok(requests.some((r) => r.range === `bytes */${data.byteLength}`));
});

test("checksum mismatch returned by Drive stops backup with DriveChecksumError", async () => {
  const { homeRoot } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter({
    hooks: {
      corruptReturnedMetadataFor: (name) =>
        name.endsWith(".bin") ? { sha256Checksum: "0".repeat(64) } : undefined,
    },
  });

  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveChecksumError);
});

test("conflict stop: never overwrites a revision record or object whose checksum differs or when Drive has divergent revisions", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  const initial = await backupHomeToDrive({ homeRoot, drive });

  // Case 1: Tamper with an existing revision manifest checksum on Drive -> backup must stop with DriveConflictError
  const findItem = async (
    folderId: string,
    predicate: (name: string) => boolean,
  ): Promise<{ folderId: string; item: Awaited<ReturnType<typeof drive.listChildren>>[number] } | null> => {
    for (const child of await drive.listChildren(folderId)) {
      if (child.mimeType === "application/vnd.google-apps.folder") {
        const found = await findItem(child.id, predicate);
        if (found) return found;
      } else if (predicate(child.name)) {
        return { folderId, item: child };
      }
    }
    return null;
  };
  const manifestHit = await findItem(initial.driveFolderId, (n) => n.endsWith(".manifest.json"));
  assert.ok(manifestHit);
  const originalDriveBytes = drive.readStoredBytes(manifestHit.item.id);
  await drive.seedFile(manifestHit.folderId, manifestHit.item.name, "conflicting-manifest-bytes");

  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveConflictError);
  // Conflicting bytes on Drive were NOT overwritten
  assert.equal(
    new TextDecoder().decode(drive.readStoredBytes(manifestHit.item.id)),
    "conflicting-manifest-bytes",
  );

  // Restore original manifest bytes, then test Case 2: divergent extra revision on Drive missing locally
  await drive.seedFile(manifestHit.folderId, manifestHit.item.name, originalDriveBytes);
  await drive.seedFile(
    manifestHit.folderId,
    "20261209-999999-diverg.manifest.json",
    JSON.stringify({ revisionId: "20261209-999999-diverg" }),
  );
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveConflictError);

  // Also ensure local files were untouched
  const reopenedWs = await openWorkspace(ws.workspace.root);
  assert.equal(reopenedWs.projects[0].status, "ready");
  assert.equal(reopenedWs.projects[0].project!.vaultState.revisions.length, 2);
});

test("aborting via AbortSignal stops upload cleanly and leaves local files untouched", async () => {
  const { homeRoot } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  const controller = new AbortController();
  let seenFiles = 0;

  await assert.rejects(
    backupHomeToDrive({
      homeRoot,
      drive,
      signal: controller.signal,
      onProgress: (p) => {
        if (p.phase === "uploading") {
          seenFiles++;
          if (seenFiles === 2) controller.abort();
        }
      },
    }),
    (err: unknown) => err instanceof DOMException && err.name === "AbortError",
  );

  // Local home remains intact
  const localHome = await openHome(homeRoot);
  assert.equal(localHome.workspaces[0].status, "ready");
});

test("restore creates a verified whole home in a new empty folder, validates every object and vault, and rejects non-empty or over-budget destinations", async () => {
  const { homeRoot, homeId } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });

  const backups = await listDriveHomeBackups(drive);
  assert.equal(backups.length, 1);

  // 1. Rejects non-empty destination folder
  const nonEmpty = new InMemoryFileSystemAdapter("Not Empty");
  await nonEmpty.writeFileText(["existing.txt"], "keep me");
  await assert.rejects(
    restoreHomeFromDrive({
      drive,
      backup: backups[0],
      destinationRoot: nonEmpty,
      destinationAddress: "D:\\Restored",
    }),
    /not empty/,
  );

  // 2. Rejects destination exceeding the 240-character path budget before writing anything
  const tooLongRoot = new InMemoryFileSystemAdapter("LongRoot");
  await assert.rejects(
    restoreHomeFromDrive({
      drive,
      backup: backups[0],
      destinationRoot: tooLongRoot,
      destinationAddress: `C:\\${"x".repeat(160)}\\Cadtree`,
    }),
    PathBudgetError,
  );
  assert.deepEqual(await tooLongRoot.listEntries(), [], "nothing written when path budget fails");

  // 3. Successful full restore into a new empty folder
  const restoredRoot = new InMemoryFileSystemAdapter("Restored Home");
  const restored = await restoreHomeFromDrive({
    drive,
    backup: backups[0],
    destinationRoot: restoredRoot,
    destinationAddress: "D:\\Restored",
  });
  assert.equal(restored.homeState.identity.homeId, homeId);
  assert.equal(restored.workspacesRestored, 1);
  assert.equal(restored.projectsRestored, 1);
  assert.equal(restored.homeState.workspaces[0].status, "ready");

  const restoredProject = restored.homeState.workspaces[0].workspace!.projects[0].project!;
  assert.equal(restoredProject.vaultState.revisions.length, 2);
  assert.equal(restoredProject.vaultState.branches.length, 2);

  // Materialized working folders match each branch's latest saved version with zero unsaved changes!
  for (const branch of restoredProject.vaultState.branches) {
    const wf = restoredProject.workingFolders[branch.branchId]!;
    assert.ok(wf);
    const latest = branch.isMain
      ? restoredProject.vaultState.revisions.find((r) => r.manifest.displayNumber === 1)!.manifest
      : restoredProject.vaultState.revisions.find((r) => r.manifest.displayNumber === 2)!.manifest;
    const scan = await scanBranchChanges(wf, branch.branchId, latest);
    assert.equal(scan.hasChanges, false);
  }
  assert.equal(
    await restoredProject.workingFolders["branch-main"]!.readFileText(["Parts", "Jaw.SLDPRT"]),
    "jaw-v1-geometry",
  );
  const lightBranch = restoredProject.vaultState.branches.find((b) => !b.isMain)!;
  assert.equal(
    await restoredProject.workingFolders[lightBranch.branchId]!.readFileText(["Parts", "Jaw.SLDPRT"]),
    "jaw-light-geometry",
  );

  // 4. Corrupted object bytes on Drive fail verification during restore and never mark the home ready
  const walkObj = async (folderId: string): Promise<{ folderId: string; name: string } | null> => {
    for (const child of await drive.listChildren(folderId)) {
      if (child.mimeType === "application/vnd.google-apps.folder") {
        const hit = await walkObj(child.id);
        if (hit) return hit;
      } else if (child.name.endsWith(".bin")) {
        return { folderId, name: child.name };
      }
    }
    return null;
  };
  const binHit = await walkObj(backups[0].folderId);
  assert.ok(binHit);
  await drive.seedFile(binHit.folderId, binHit.name, "corrupted bytes", {
    sha256Override: hashString("corrupted bytes"),
  });

  const corruptDest = new InMemoryFileSystemAdapter("CorruptDest");
  await assert.rejects(
    restoreHomeFromDrive({
      drive,
      backup: backups[0],
      destinationRoot: corruptDest,
      destinationAddress: "D:\\CorruptDest",
    }),
    /checksum|does not match/i,
  );
  assert.equal(await corruptDest.hasFile([".cadtree-home.json"]), false, "damaged restore never marks home ready");
});

test("files over 5 MB trigger default resumable upload in 256 KiB multiples and reference attachments restore cleanly", async () => {
  const homeRoot = new InMemoryFileSystemAdapter("Large & Ref Home");
  const home = await createHome(homeRoot);
  const ws = await createHomeWorkspace(homeRoot, "R&D", { expectedHomeId: home.identity.homeId });
  const proj = await createProject(ws.workspace.root, "Pump");
  const mainDir = proj.workingFolders["branch-main"]!;

  // > 5 MiB file (5 MiB + 64 bytes)
  const over5Mb = new Uint8Array(5 * 1024 * 1024 + 64);
  over5Mb[0] = 0xca;
  over5Mb[over5Mb.length - 1] = 0xd3;
  await mainDir.writeFileBytes(["Huge.STEP"], over5Mb);
  await captureRevision(mainDir, proj.vaultDir, {
    branchId: "branch-main",
    summary: "Huge CAD export",
    notes,
  });

  // Add a reference attachment so reference objects & .done markers are tested end-to-end
  const refBytes = new TextEncoder().encode("PDF spec bytes");
  await importReferenceAttachment(
    proj.vaultDir,
    proj.record.projectId,
    {
      name: "Spec.pdf",
      size: refBytes.byteLength,
      type: "application/pdf",
      stream: () =>
        new ReadableStream({
          start(c) {
            c.enqueue(refBytes);
            c.close();
          },
        }),
    },
    { title: "Material spec", description: "Material spec", tags: [] },
    undefined,
    {
      applyToProject: true,
      savedBy: { id: "u1", displayName: "Engineer" },
    },
  );

  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });

  const resumableCall = drive.uploadCalls.find((c) => c.size === over5Mb.byteLength);
  assert.ok(resumableCall, "expected upload call for >5 MB object");
  assert.equal(resumableCall.mode, "resumable");
  const nonFinalChunks = drive.uploadedChunks.filter((c) => c.length === 4 * 1024 * 1024);
  assert.equal(nonFinalChunks.length, 1);
  assert.equal(nonFinalChunks[0].length % DRIVE_CHUNK_ALIGN_BYTES, 0);

  const backups = await listDriveHomeBackups(drive);
  const restoredRoot = new InMemoryFileSystemAdapter("Restored Huge");
  const restored = await restoreHomeFromDrive({
    drive,
    backup: backups[0],
    destinationRoot: restoredRoot,
    destinationAddress: "D:\\RestoredHuge",
  });
  const restoredProj = restored.homeState.workspaces[0].workspace!.projects[0].project!;
  assert.equal(restoredProj.vaultState.references?.library.length, 1);
  assert.equal(restoredProj.vaultState.references?.status, "available");
  const restoredFile = await restoredProj.workingFolders["branch-main"]!.readFileBytes(["Huge.STEP"]);
  assert.equal(restoredFile.byteLength, over5Mb.byteLength);
  assert.equal(restoredFile[0], 0xca);
  assert.equal(restoredFile[restoredFile.length - 1], 0xd3);
});

test("M1: backupHomeToDrive takes project writer lock, waits for concurrent save, and backs up updated vault consistently", async () => {
  const { homeRoot, proj } = await buildSampleHome();
  const stalePlan = await inspectHomeForBackup(homeRoot);
  const drive = new InMemoryDriveAdapter();

  let releaseLock!: () => void;
  const lockAcquired = new Promise<void>((res) => {
    void withProjectWriterLock(proj.record.projectId, async (lock) => {
      res();
      await new Promise<void>((done) => {
        releaseLock = done;
      });
      await proj.workingFolders["branch-main"]!.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v2-concurrent");
      await captureUnderLock(
        proj.workingFolders["branch-main"]!,
        proj.vaultDir,
        {
          branchId: "branch-main",
          summary: "Concurrent save inside lock",
          notes,
        },
        proj.record.projectId,
        lock,
      );
    });
  });
  await lockAcquired;

  let backupSettled = false;
  const backupPromise = backupHomeToDrive({
    homeRoot,
    drive,
    plan: stalePlan,
  }).then((res) => {
    backupSettled = true;
    return res;
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(backupSettled, false, "backup must wait for project writer lock before collecting/uploading");
  releaseLock();

  await lockAcquired;
  const backupRes = await backupPromise;
  assert.ok(backupRes.uploadedFiles > 0);

  // Restoring from Drive must succeed with the V2 file present (no torn manifest/object)
  const backups = await listDriveHomeBackups(drive);
  const dest = new InMemoryFileSystemAdapter("Restored Concurrent");
  const restored = await restoreHomeFromDrive({
    drive,
    backup: backups[0],
    destinationRoot: dest,
    destinationAddress: "D:\\RestoredM1",
  });
  const text = await restored.homeState.workspaces[0].workspace!.projects[0].project!.workingFolders[
    "branch-main"
  ]!.readFileText(["Parts", "Jaw.SLDPRT"]);
  assert.equal(text, "jaw-v2-concurrent");
});

test("M2 + N1 + M5: HTTP client retries 429/rate-limit 403/5xx with backoff & Retry-After, probes before re-sending chunk, treats missing Range as 0, and keys sessions by size+sha", async () => {
  const sleeps: number[] = [];
  const data = new Uint8Array(2 * DRIVE_CHUNK_ALIGN_BYTES);
  for (let i = 0; i < data.byteLength; i++) data[i] = i & 0xff;
  const sha = hashBytes(data);

  const calls: { url: string; method: string; range?: string | null }[] = [];
  let probeMissingRangeOnce = true;
  let chunkZeroThrows503Once = true;
  let getThrows429Once = true;
  let listThrows403RateLimitOnce = true;

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const range = headers.get("Content-Range");
    calls.push({ url, method, range });

    if (url.includes("/files?q=")) {
      if (getThrows429Once) {
        getThrows429Once = false;
        return new Response(JSON.stringify({ error: { message: "Slow down" } }), {
          status: 429,
          headers: { "Retry-After": "2" },
        });
      }
      if (listThrows403RateLimitOnce) {
        listThrows403RateLimitOnce = false;
        return new Response(
          JSON.stringify({ error: { message: "Rate limit", errors: [{ reason: "userRateLimitExceeded" }] } }),
          { status: 403 },
        );
      }
      return new Response(JSON.stringify({ files: [] }), { status: 200 });
    }

    if (url.includes("create-fail-500")) {
      return new Response(JSON.stringify({ error: { message: "Server error" } }), { status: 500 });
    }
    if (url.includes("forbidden-nonrate")) {
      return new Response(
        JSON.stringify({ error: { message: "Forbidden", errors: [{ reason: "insufficientPermissions" }] } }),
        { status: 403 },
      );
    }

    if (url.includes("uploadType=resumable")) {
      return new Response(null, {
        status: 200,
        headers: { Location: "https://upload.example.com/s-retry" },
      });
    }
    if (url === "https://upload.example.com/s-retry") {
      if (range === `bytes */${data.byteLength}`) {
        // Probe after 503: first probe simulates stored up to chunk 1
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${DRIVE_CHUNK_ALIGN_BYTES - 1}` },
        });
      }
      if (range?.startsWith("bytes 0-")) {
        if (probeMissingRangeOnce) {
          probeMissingRangeOnce = false;
          // N1: 308 with NO Range header must rewind offset to 0, NOT advance to end!
          return new Response(null, { status: 308 });
        }
        if (chunkZeroThrows503Once) {
          chunkZeroThrows503Once = false;
          return new Response("busy", { status: 503 });
        }
      }
      if (range?.startsWith(`bytes ${DRIVE_CHUNK_ALIGN_BYTES}-`)) {
        return new Response(
          JSON.stringify({
            id: "f-m2",
            name: "part.bin",
            mimeType: "application/octet-stream",
            size: String(data.byteLength),
            sha256Checksum: sha,
          }),
          { status: 200 },
        );
      }
    }
    return new Response("{}", { status: 200 });
  };

  const client = createGoogleDriveAdapter({
    getAccessToken: () => "tok",
    onTokenExpired: () => {},
    fetchFn: fakeFetch,
    sleepFn: async (ms) => {
      sleeps.push(ms);
    },
    randomFn: () => 0,
  });

  // Verify GET retries 429 (honoring Retry-After >= 2000ms) & rate-limit 403
  assert.deepEqual(await client.listChildren("root"), []);
  assert.equal(sleeps[0], 2000, "Retry-After: 2 respected on 429");
  assert.equal(sleeps.length, 2, "429 + 403 rate limit retried cleanly");

  // Verify chunk 0 gets 308-without-Range (rewinds to 0, re-sends bytes 0-), gets 503, backs off,
  // probes `bytes */size` before re-sending chunk, and completes from offset reported by probe!
  const item = await client.uploadFile({
    parentId: "p1",
    name: "part.bin",
    blob: new Blob([data]),
    size: data.byteLength,
    sha256: sha,
    resumableThresholdBytes: DRIVE_CHUNK_ALIGN_BYTES,
    chunkBytes: DRIVE_CHUNK_ALIGN_BYTES,
  });
  assert.equal(item.id, "f-m2");
  const sessionCalls = calls.filter((c) => c.url === "https://upload.example.com/s-retry");
  assert.equal(sessionCalls[0].range, `bytes 0-${DRIVE_CHUNK_ALIGN_BYTES - 1}/${data.byteLength}`);
  assert.equal(sessionCalls[1].range, `bytes 0-${DRIVE_CHUNK_ALIGN_BYTES - 1}/${data.byteLength}`, "N1: missing Range resets to 0");
  assert.equal(sessionCalls[2].range, `bytes */${data.byteLength}`, "M2: probe sent before re-sending chunk after 503");
  assert.equal(sessionCalls[3].range, `bytes ${DRIVE_CHUNK_ALIGN_BYTES}-${data.byteLength - 1}/${data.byteLength}`);

  // M5: default resumable session key includes path + size + sha so modified content uses a new key
  let inits = 0;
  const sessionClient = createGoogleDriveAdapter({
    getAccessToken: () => "tok",
    onTokenExpired: () => {},
    fetchFn: async (_input, init) => {
      const headers = new Headers(init?.headers);
      if (init?.method === "POST") {
        inits++;
        return new Response(null, { status: 200, headers: { Location: `https://u/${inits}` } });
      }
      if (headers.get("Content-Range") === `bytes */5`) {
        return new Response(null, { status: 308, headers: { Range: "bytes=0-1" } });
      }
      if (init?.method === "PUT") {
        return new Response(JSON.stringify({ id: "g", name: "_MAP cAdtree.txt", mimeType: "text/plain", size: "5", sha256Checksum: hashString("hello") }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    },
  });
  await sessionClient.uploadFile({
    parentId: "p1",
    name: "_MAP cAdtree.txt",
    blob: new Blob(["hello"]),
    size: 5,
    sha256: hashString("hello"),
    resumableThresholdBytes: 1,
    chunkBytes: DRIVE_CHUNK_ALIGN_BYTES,
  });
  await sessionClient.uploadFile({
    parentId: "p1",
    name: "_MAP cAdtree.txt",
    blob: new Blob(["world!"]),
    size: 6,
    sha256: hashString("world!"),
    resumableThresholdBytes: 1,
    chunkBytes: DRIVE_CHUNK_ALIGN_BYTES,
  }).catch(() => {});
  assert.equal(inits, 2, "M5: modified size/sha must start a fresh session instead of reusing stale path key");

  // Non-idempotent POST createFolder does not retry on 500; non-rate-limit 403 does not retry
  let post500Count = 0;
  const strictClient = createGoogleDriveAdapter({
    getAccessToken: () => "tok",
    onTokenExpired: () => {},
    sleepFn: async () => {},
    fetchFn: async () => {
      post500Count++;
      return new Response(JSON.stringify({ error: { message: "Internal error" } }), { status: 500 });
    },
  });
  await assert.rejects(strictClient.createFolder("root", "X"), DriveApiError);
  assert.equal(post500Count, 1, "POST createFolder must not retry 500");
});

test("M3: verifyDriveItemIntegrity checks size strictly, falls back to MD5, and HTTP client polls briefly for missing checksums", async () => {
  const bytes = new TextEncoder().encode("cadtree-md5-payload");
  const sha = hashBytes(bytes);
  const expectedMd5 = createHash("md5").update(bytes).digest("hex");
  assert.equal(await md5Blob(new Blob([bytes])), expectedMd5);

  // Size mismatch always fails even when checksum matches or is omitted
  assert.throws(
    () =>
      verifyDriveItemIntegrity(
        { id: "1", name: "a.bin", mimeType: "application/octet-stream", size: bytes.byteLength + 1, sha256Checksum: sha },
        bytes.byteLength,
        sha,
        "a.bin",
      ),
    DriveChecksumError,
  );
  assert.throws(
    () =>
      verifyDriveItemIntegrity(
        { id: "1", name: "a.bin", mimeType: "application/octet-stream", size: bytes.byteLength },
        bytes.byteLength,
        sha,
        "a.bin",
      ),
    DriveChecksumError,
  );

  // Missing sha256Checksum + matching size + matching MD5 succeeds
  verifyDriveItemIntegrity(
    { id: "1", name: "a.bin", mimeType: "application/octet-stream", size: bytes.byteLength, md5Checksum: expectedMd5 },
    bytes.byteLength,
    sha,
    "a.bin",
    expectedMd5,
  );
  // Missing sha256Checksum + wrong MD5 throws DriveChecksumError
  assert.throws(
    () =>
      verifyDriveItemIntegrity(
        { id: "1", name: "a.bin", mimeType: "application/octet-stream", size: bytes.byteLength, md5Checksum: "0".repeat(32) },
        bytes.byteLength,
        sha,
        "a.bin",
        expectedMd5,
      ),
    DriveChecksumError,
  );

  // HTTP client briefly retries GET metadata when Drive omits checksum initially, then accepts MD5 or SHA-256
  let getMetaCalls = 0;
  const pollingClient = createGoogleDriveAdapter({
    getAccessToken: () => "tok",
    onTokenExpired: () => {},
    sleepFn: async () => {},
    metadataRetryDelaysMs: [1, 1],
    fetchFn: async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("uploadType=multipart")) {
        return new Response(
          JSON.stringify({ id: "f-poll", name: "p.bin", mimeType: "application/octet-stream", size: String(bytes.byteLength) }),
          { status: 200 },
        );
      }
      if (url.includes("/files/f-poll")) {
        getMetaCalls++;
        return new Response(
          JSON.stringify({
            id: "f-poll",
            name: "p.bin",
            mimeType: "application/octet-stream",
            size: String(bytes.byteLength),
            ...(getMetaCalls >= 2 ? { md5Checksum: expectedMd5 } : {}),
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    },
  });
  const verified = await pollingClient.uploadFile({
    parentId: "root",
    name: "p.bin",
    blob: new Blob([bytes]),
    size: bytes.byteLength,
    sha256: sha,
  });
  assert.equal(getMetaCalls, 2);
  assert.equal(verified.md5Checksum, expectedMd5);
});

test("M4: collection verifies objects once and backup reuses verified hash without re-reading objects before skip/upload", async () => {
  const { homeRoot, proj } = await buildSampleHome();
  const freshVault = await openExistingVault(proj.vaultDir);
  const uniqueObjects = new Set(
    freshVault.revisions.flatMap((r) => r.manifest.files.map((f) => f.sha256)),
  ).size;
  assert.equal(uniqueObjects, 3);
  const drive = new InMemoryDriveAdapter();

  let objectStreamReads = 0;
  const origProtoReadStream = InMemoryFileSystemAdapter.prototype.readFileStream;
  InMemoryFileSystemAdapter.prototype.readFileStream = function (segments: string[]) {
    if (this.name === "vault" && segments[0] === "objects") {
      objectStreamReads++;
    }
    return origProtoReadStream.call(this, segments);
  };

  try {
    await backupHomeToDrive({ homeRoot, drive });
    assert.equal(objectStreamReads, uniqueObjects, "each unique object read once during verification");

    // Second incremental run skips all objects with ONLY 1 verification read each (never a second resolve hash read!)
    objectStreamReads = 0;
    const second = await backupHomeToDrive({ homeRoot, drive });
    assert.equal(second.uploadedFiles, 0);
    assert.equal(objectStreamReads, uniqueObjects, "M4: incremental skip must read each object stream only once (not 2x)");
  } finally {
    InMemoryFileSystemAdapter.prototype.readFileStream = origProtoReadStream;
  }
});

test("M7: restoreHomeFromDrive rejects vault/staging, vault/cache, vault/quarantine, working/, and traversal paths before writing", async () => {
  const { homeRoot } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const backups = await listDriveHomeBackups(drive);
  const b = backups[0];

  // Test excluded project paths
  for (const [folderSegs, fileName] of [
    [["Client ABC", "projects", "Gripper", "working", "main"], "evil.txt"],
    [["Client ABC", "projects", "Gripper", "vault", "staging"], "leftover.tmp"],
    [["Client ABC", "projects", "Gripper", "vault", "cache"], "index.json"],
    [["Client ABC", "projects", "Gripper", "vault", "quarantine"], "bad.bin"],
    // Excluded names match case-insensitively (a case-insensitive drive or folder must not slip them in)
    [["Client ABC", "projects", "Gripper", "Working", "main"], "evil.txt"],
    [["Client ABC", "projects", "Gripper", "discarded", "2026"], "evil.txt"],
    [["Client ABC", "projects", "Gripper", "vault", "Staging"], "leftover.tmp"],
    [["Client ABC", "projects", "Gripper", "vault", "CACHE"], "index.json"],
    [["Client ABC", "projects", "Gripper", "Vault", "Quarantine"], "bad.bin"],
    // The projects segment itself matches case-insensitively too
    [["Client ABC", "Projects", "Gripper", "working", "main"], "evil.txt"],
    [["Client ABC", "PROJECTS", "Gripper", "vault", "staging"], "leftover.tmp"],
    [["Client ABC", "Projects", "Gripper", "Discarded", "2026"], "evil.txt"],
    // Odd separators inside a single Drive name are rejected as unsafe
    [["Client ABC", "projects\\Gripper", "working"], "evil.txt"],
    [["Client ABC", "projects/Gripper/working"], "evil.txt"],
  ] as [string[], string][]) {
    const poisoned = new InMemoryDriveAdapter();
    await backupHomeToDrive({ homeRoot, drive: poisoned });
    const poisonedBackups = await listDriveHomeBackups(poisoned);
    let parentId = poisonedBackups[0].folderId;
    for (const seg of folderSegs) {
      const children = await poisoned.listChildren(parentId);
      const found = children.find((c) => c.name === seg && c.mimeType === "application/vnd.google-apps.folder");
      parentId = found ? found.id : (await poisoned.createFolder(parentId, seg)).id;
    }
    await poisoned.seedFile(parentId, fileName, new TextEncoder().encode("x"));

    const dest = new InMemoryFileSystemAdapter("Reject Dest");
    await assert.rejects(
      restoreHomeFromDrive({
        drive: poisoned,
        backup: poisonedBackups[0],
        destinationRoot: dest,
        destinationAddress: "D:\\RejectDest",
      }),
      /excluded|unsafe/i,
    );
    assert.deepEqual(await dest.listEntries(), [], `nothing written when ${folderSegs.join("/")} is present`);
  }

  // Test unsafe path traversal item name directly
  await drive.seedFile(b.folderId, "..", new TextEncoder().encode("x"));
  const destTraversal = new InMemoryFileSystemAdapter("Reject Traversal");
  await assert.rejects(
    restoreHomeFromDrive({
      drive,
      backup: b,
      destinationRoot: destTraversal,
      destinationAddress: "D:\\RejectTrav",
    }),
    /unsafe/i,
  );
  assert.deepEqual(await destTraversal.listEntries(), []);
});

/** A second ready project beside Gripper, with one saved version. */
async function addSecondProject(ws: Awaited<ReturnType<typeof buildSampleHome>>["ws"]) {
  const other = await createProject(ws.workspace.root, "Bracket");
  const mainDir = other.workingFolders["branch-main"]!;
  await mainDir.writeFileText(["Bracket.SLDPRT"], "bracket-v1");
  await captureRevision(mainDir, other.vaultDir, {
    branchId: "branch-main",
    summary: "Bracket first version",
    notes,
  });
  return { other, mainDir };
}

async function driveFiles(drive: InMemoryDriveAdapter, folderId: string) {
  const files = new Map<string, string>();
  const walk = async (id: string, prefix: string) => {
    for (const item of await drive.listChildren(id)) {
      const p = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.mimeType === "application/vnd.google-apps.folder") await walk(item.id, p);
      else files.set(p, `${item.id}:${item.sha256Checksum}`);
    }
  };
  await walk(folderId, "");
  return files;
}

test("one unsaved project does not stop the others, and the backup and its restore say what is left out", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  await addSecondProject(ws);
  await proj.workingFolders["branch-main"]!.writeFileText(["Parts", "Jaw.SLDPRT"], "unsaved edit!");
  const drive = new InMemoryDriveAdapter();

  const result = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(result.projectsBackedUp, 1);
  assert.deepEqual(
    result.leftOut.map((e) => [e.workspaceName, e.name, e.reason, e.hasEarlierCopy]),
    [["Client ABC", "Gripper", "Has unsaved working changes in Main.", false]],
  );
  const files = [...(await driveFiles(drive, result.driveFolderId)).keys()];
  assert.ok(files.some((p) => p.startsWith("Client ABC/projects/Bracket/vault/completed/")));
  assert.equal(files.some((p) => p.startsWith("Client ABC/projects/Gripper/")), false);

  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.projectCount, 1);
  assert.deepEqual(summary.leftOut?.map((e) => e.name), ["Gripper"]);

  const destination = new InMemoryFileSystemAdapter("Restored");
  const restored = await restoreHomeFromDrive({ drive, backup: summary, destinationRoot: destination });
  assert.equal(restored.projectsRestored, 1);
  assert.deepEqual(restored.leftOut.map((e) => e.name), ["Gripper"]);
  assert.equal(await destination.hasFile([".cadtree-backup-status.json"]), false);
});

test("a skipped project keeps its earlier copy untouched, and the note clears once it is backed up again", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const { mainDir: bracketDir, other } = await addSecondProject(ws);
  const drive = new InMemoryDriveAdapter();
  const first = await backupHomeToDrive({ homeRoot, drive });
  assert.deepEqual(first.leftOut, []);
  const gripperBefore = [...(await driveFiles(drive, first.driveFolderId))].filter(([p]) =>
    p.startsWith("Client ABC/projects/Gripper/"),
  );
  // Every run leaves its record; a whole, finished one lists nothing.
  assert.equal((await listDriveHomeBackups(drive))[0].unfinished, undefined);

  const jawDir = proj.workingFolders["branch-main"]!;
  await jawDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v3-unsaved");
  await bracketDir.writeFileText(["Bracket.SLDPRT"], "bracket-v2");
  await captureRevision(bracketDir, other.vaultDir, { branchId: "branch-main", summary: "Bracket V2", notes });

  const second = await backupHomeToDrive({ homeRoot, drive });
  assert.deepEqual(second.leftOut.map((e) => [e.name, e.hasEarlierCopy]), [["Gripper", true]]);
  const after = await driveFiles(drive, second.driveFolderId);
  assert.deepEqual(
    [...after].filter(([p]) => p.startsWith("Client ABC/projects/Gripper/")),
    gripperBefore,
  );

  const [summary] = await listDriveHomeBackups(drive);
  const destination = new InMemoryFileSystemAdapter("Restored");
  const restored = await restoreHomeFromDrive({ drive, backup: summary, destinationRoot: destination });
  assert.equal(restored.projectsRestored, 2);
  assert.deepEqual(restored.leftOut.map((e) => [e.name, e.hasEarlierCopy]), [["Gripper", true]]);

  await captureRevision(jawDir, proj.vaultDir, { branchId: "branch-main", summary: "Jaw V3", notes });
  const third = await backupHomeToDrive({ homeRoot, drive });
  assert.deepEqual(third.leftOut, []);
  assert.deepEqual((await listDriveHomeBackups(drive))[0].leftOut ?? [], []);
});

test("copies kept by Bring back that only repeat saved bytes are not uploaded; never-saved bytes still are", async () => {
  const { homeRoot, ws, proj, v1 } = await buildSampleHome();
  const mainDir = proj.workingFolders["branch-main"]!;
  const folders = (await openWorkspace(ws.workspace.root)).projects[0].project!.workingFolders;
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v2-geometry");
  await captureRevision(mainDir, proj.vaultDir, { branchId: "branch-main", summary: "V2", notes });

  const prepared = prepareApplyPreview(
    await openExistingVault(proj.vaultDir),
    v1.revision.manifest.revisionId,
    "branch-main",
    "revert",
  );
  assert.equal(prepared.status, "available");
  if (prepared.status !== "available") return;
  const selection = Object.fromEntries(
    prepared.context.rows
      .filter((r) => r.kind === "available")
      .map((r) => [r.path, { selected: true, decision: "use-source" as const }]),
  );
  const review = applicationReview(buildApplyPreview(prepared.context, selection, "Back to V1"), selection);
  await applyAndSave(proj.vaultDir, review, { workingFolders: folders });

  // Discard replaces bytes that were never saved: the kept copy is the only other one.
  await legacyApplication(proj.vaultDir, (await openExistingVault(proj.vaultDir)).applicationOperations![0]);
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "never saved anywhere");
  const state = await openExistingVault(proj.vaultDir);
  const baseline = getBranchBaseline(state, "branch-main")!;
  const scan = await scanBranchChanges(mainDir, "branch-main", baseline);
  const paths = ["Parts/Jaw.SLDPRT"];
  const plan = buildReplacePlan(state, scan, baseline.revisionId, paths);
  await replaceWorkingFiles(
    proj.vaultDir,
    await ws.workspace.root.getDirectory(proj.record.containerPath.split("/")),
    {
      mode: "discard",
      projectId: proj.record.projectId,
      branchId: "branch-main",
      targetRevisionId: baseline.revisionId,
      paths,
      expectedPlanHash: replacePlanHash(plan),
      workingFolders: folders,
      now: () => new Date(),
    },
  );

  const drive = new InMemoryDriveAdapter();
  const result = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(result.projectsBackedUp, 1);

  const saved = new Set(
    (await openExistingVault(proj.vaultDir)).revisions.flatMap((r) => r.manifest.files.map((f) => f.sha256)),
  );
  const copies: { path: string; saved: boolean }[] = [];
  const walk = async (segments: string[]) => {
    for (const e of await (await proj.vaultDir.getDirectory(segments)).listEntries()) {
      if (e.kind === "directory") await walk([...segments, e.name]);
      else if (segments.includes("before") || segments.includes("source")) {
        const bytes = await proj.vaultDir.readFileBytes([...segments, e.name]);
        copies.push({ path: [...segments, e.name].join("/"), saved: saved.has(await hashBytes(bytes)) });
      }
    }
  };
  await walk(["applications"]);
  assert.ok(copies.some((c) => c.saved));
  assert.ok(copies.some((c) => !c.saved));

  const uploaded = await driveFiles(drive, result.driveFolderId);
  for (const copy of copies) {
    assert.equal(
      uploaded.has(`Client ABC/projects/Gripper/vault/${copy.path}`),
      !copy.saved,
      `${copy.path} (${copy.saved ? "repeats saved bytes" : "only copy"})`,
    );
    // Nothing is deleted on this computer.
    assert.equal(await proj.vaultDir.hasFile(copy.path.split("/")), true);
  }

  const destination = new InMemoryFileSystemAdapter("Restored");
  const [summary] = await listDriveHomeBackups(drive);
  await restoreHomeFromDrive({ drive, backup: summary, destinationRoot: destination });
  const restoredProject = (await openHome(destination)).workspaces[0].workspace!.projects[0];
  assert.equal(restoredProject.status, "ready");
  assert.deepEqual(restoredProject.issues, []);
  assert.deepEqual(
    restoredProject.project!.vaultState.applicationOperations!.map((op) => op.status).sort(),
    ["captured", "done"],
  );
  const id = proj.record.projectId;
  const cleanup = await reviewCopies(proj.vaultDir, id);
  assert.equal(cleanup.copies.length, 2);
  assert.match(cleanup.kept.join(" "), /not in a saved version/);
  assert.equal((await removeCopies(proj.vaultDir, id, cleanup)).copies.length, 2);
  const restored = restoredProject.project!.vaultDir;
  const unique = copies.find(c => !c.saved)!.path.split("/");
  for (const vault of [proj.vaultDir, restored]) {
    assert.equal(await vault.readFileText(unique), "never saved anywhere");
    assert.deepEqual(await reviewCopies(vault, id), { copies: [], kept: cleanup.kept });
  }
  await backupHomeToDrive({ homeRoot, drive });
  assert.equal((await restoreNew(drive, (await listDriveHomeBackups(drive))[0])).projectsRestored, 1);
});

function copyDrive(source: InMemoryDriveAdapter) {
  const copy = new InMemoryDriveAdapter();
  const { nodes, nextId } = source as unknown as { nodes: unknown; nextId: number };
  Object.assign(copy, { nodes: structuredClone(nodes), nextId });
  return copy;
}

/** Makes change number `at` and every later one fail, as if the connection dropped there. */
function stopAt(drive: InMemoryDriveAdapter, at: number) {
  let changes = 0;
  const upload = drive.uploadFile.bind(drive);
  const create = drive.createFolder.bind(drive);
  const change = <T>(run: () => Promise<T>) =>
    ++changes >= at ? Promise.reject(new DriveOfflineError()) : run();
  drive.uploadFile = (request) => change(() => upload(request));
  drive.createFolder = (parentId, name, opts) => change(() => create(parentId, name, opts));
  return () => Object.assign(drive, { uploadFile: upload, createFolder: create });
}

async function restoreNew(drive: InMemoryDriveAdapter, backup: Awaited<ReturnType<typeof listDriveHomeBackups>>[number]) {
  return restoreHomeFromDrive({ drive, backup, destinationRoot: new InMemoryFileSystemAdapter("Restored") });
}

test("a backup stopped at any change reads as unfinished, and the list counts what a restore brings back", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const { mainDir: bracketDir } = await addSecondProject(ws);
  const base = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive: base });

  // Since then: Gripper has a new version and a new case, a new workspace has a project,
  // and Bracket has unsaved work.
  const mainDir = proj.workingFolders["branch-main"]!;
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v3-geometry");
  const v = await captureRevision(mainDir, proj.vaultDir, { branchId: "branch-main", summary: "V3", notes });
  await createManagedBranch(ws.workspace.root, proj.record.containerPath, {
    sourceRevisionId: v.revision.manifest.revisionId,
    name: "Short jaw",
    reason: "Reduce reach",
  });
  const second = await createHomeWorkspace(homeRoot, "Client B", {
    expectedHomeId: (await openHome(homeRoot)).identity.homeId,
  });
  const gamma = await createProject(second.workspace.root, "Gamma");
  await gamma.workingFolders["branch-main"]!.writeFileText(["Gamma.SLDPRT"], "gamma-v1");
  await captureRevision(gamma.workingFolders["branch-main"]!, gamma.vaultDir, { branchId: "branch-main", summary: "Gamma V1", notes });
  await bracketDir.writeFileText(["Bracket.SLDPRT"], "bracket-unsaved");

  for (let at = 1; ; at++) {
    const drive = copyDrive(base);
    const resume = stopAt(drive, at);
    const failure = await backupHomeToDrive({ homeRoot, drive }).then(() => null, (error: unknown) => error);
    resume();
    const [summary] = await listDriveHomeBackups(drive);
    if (!failure) {
      assert.equal(summary.unfinished, undefined);
      assert.ok(at > 10, "the sweep covered the whole run");
      break;
    }
    assert.ok(failure instanceof DriveOfflineError);
    // Change 1 is the record itself: if that fails, nothing on Drive changed.
    assert.equal(summary.unfinished, at === 1 ? undefined : true, `stopped at change ${at}`);
    const restored = await restoreNew(drive, summary);
    assert.equal(restored.unfinished, summary.unfinished, `stopped at change ${at}`);
    assert.equal(restored.projectsRestored, summary.projectCount, `projects after change ${at}`);
    assert.equal(restored.workspacesRestored, summary.workspaceCount, `workspaces after change ${at}`);
  }
});

test("a first backup stopped at any change is never listed as complete", async () => {
  const { homeRoot, ws } = await buildSampleHome();
  await addSecondProject(ws);

  for (let at = 1; ; at++) {
    const drive = new InMemoryDriveAdapter();
    const resume = stopAt(drive, at);
    const failure = await backupHomeToDrive({ homeRoot, drive }).then(() => null, (error: unknown) => error);
    resume();
    const list = await listDriveHomeBackups(drive);
    if (!failure) {
      assert.equal(list[0].unfinished, undefined);
      break;
    }
    // Changes 1 to 3 make the two folders and the record.
    if (at <= 3) {
      assert.deepEqual(list, [], `stopped at change ${at}`);
      continue;
    }
    assert.equal(list.length, 1, `stopped at change ${at}`);
    assert.equal(list[0].unfinished, true);
    if (list[0].nothingToRestore) {
      assert.equal(list[0].projectCount, 0);
      continue;
    }
    assert.ok(list[0].workspaceCount > 0, `an empty home is offered after change ${at}`);
    const restored = await restoreNew(drive, list[0]);
    assert.equal(restored.unfinished, true);
    assert.equal(restored.projectsRestored, list[0].projectCount, `projects after change ${at}`);
    assert.equal(restored.workspacesRestored, list[0].workspaceCount, `workspaces after change ${at}`);
  }
});

test("an unfinished run keeps what was already known to be left out, and drops what it has since uploaded", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const { mainDir: bracketDir } = await addSecondProject(ws);
  const drive = new InMemoryDriveAdapter();
  const jawDir = proj.workingFolders["branch-main"]!;
  await jawDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw unsaved");
  await backupHomeToDrive({ homeRoot, drive });
  await captureRevision(jawDir, proj.vaultDir, { branchId: "branch-main", summary: "Jaw V2", notes });
  await bracketDir.writeFileText(["Bracket.SLDPRT"], "bracket unsaved");
  const upload = drive.uploadFile.bind(drive);
  const stoppedRun = async (stopsOn: (name: string) => boolean) => {
    drive.uploadFile = async (request) => {
      if (stopsOn(request.name)) throw new DriveOfflineError();
      return upload(request);
    };
    await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
    drive.uploadFile = upload;
    const [summary] = await listDriveHomeBackups(drive);
    assert.equal(summary.unfinished, true);
    return summary.leftOut?.map((e) => e.name).sort();
  };

  // Stops before Gripper is up: it is still left out on Drive.
  assert.deepEqual(await stoppedRun((name) => name.endsWith(".bin")), ["Bracket", "Gripper"]);
  // Stops after Gripper is up, on the home index: only Bracket is.
  await homeRoot.writeFileText(["_INDEX cAdtree.txt"], "changed since the last run");
  assert.deepEqual(await stoppedRun((name) => name.startsWith("_INDEX")), ["Bracket"]);
});

test("a project left out in the middle of a run is on Drive's record at once", async () => {
  const { homeRoot, ws } = await buildSampleHome();
  const { mainDir: bracketDir } = await addSecondProject(ws);
  const drive = new InMemoryDriveAdapter();
  const plan = await inspectHomeForBackup(homeRoot);
  // Unsaved work appears after the plan was made, and the connection drops during the next project.
  await bracketDir.writeFileText(["Bracket.SLDPRT"], "edited during the run");
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name.endsWith(".bin")) throw new DriveOfflineError();
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot, drive, plan }), DriveOfflineError);
  drive.uploadFile = upload;

  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.unfinished, true);
  assert.deepEqual(summary.leftOut?.map((e) => e.name), ["Bracket"]);
});

test("a backup from before the run record is not called unfinished", async () => {
  const { homeRoot } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  const { driveFolderId } = await backupHomeToDrive({ homeRoot, drive });
  const nodes = (drive as unknown as { nodes: Map<string, { name: string; children?: Set<string> }> }).nodes;
  const folder = nodes.get(driveFolderId)!;
  for (const id of [...folder.children!]) {
    if (nodes.get(id)!.name === ".cadtree-backup-status.json") {
      folder.children!.delete(id);
      nodes.delete(id);
    }
  }
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.unfinished, undefined);
  assert.equal(summary.statusUnreadable, undefined);
  assert.equal((await restoreNew(drive, summary)).unfinished, undefined);
});

test("listing backups says cancelled, signed out, offline or a Drive error instead of showing none", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  await addSecondProject(ws);
  await proj.workingFolders["branch-main"]!.writeFileText(["Parts", "Jaw.SLDPRT"], "unsaved");
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const nodes = (drive as unknown as { nodes: Map<string, { name: string }> }).nodes;
  const download = drive.downloadFileStream.bind(drive);

  for (const name of [".cadtree-home.json", ".cadtree-backup-status.json"]) {
    for (const thrown of [new DriveTokenExpiredError(), new DriveOfflineError(), new DriveApiError(500, "Server error")]) {
      drive.downloadFileStream = async (id, opts) => {
        if (nodes.get(id)!.name === name) throw thrown;
        return download(id, opts);
      };
      await assert.rejects(listDriveHomeBackups(drive), (error) => error === thrown, `${thrown.name} reading ${name}`);
    }
    const controller = new AbortController();
    drive.downloadFileStream = async (id, opts) => {
      if (nodes.get(id)!.name === name) controller.abort();
      return download(id, opts);
    };
    await assert.rejects(listDriveHomeBackups(drive, { signal: controller.signal }), { name: "AbortError" });
  }
});

test("an earlier backup of a workspace is claimed only when a restore would accept it", async () => {
  const { homeRoot, ws } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  // Stops between the workspace registration and its ready marker.
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (/^registration-.*\.ready\.json$/.test(request.name)) throw new DriveOfflineError();
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  drive.uploadFile = upload;

  const complete = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive: complete });
  const meta = await ws.workspace.root.readFileBytes([".cadtree-workspace.json"]);
  await ws.workspace.root.removeEntry([".cadtree-workspace.json"]);

  // With its only workspace unreadable, no project can be backed up: the run asks first.
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), NoProjectToBackUpError);
  const partial = await backupHomeToDrive({ homeRoot, drive, withoutProjects: true });
  assert.deepEqual(partial.leftOut.map((e) => [e.kind, e.hasEarlierCopy]), [["workspace", false]]);
  // No workspace is in it, so it is not offered for restore.
  const [none] = await listDriveHomeBackups(drive);
  assert.equal(none.nothingToRestore, true);
  assert.equal(none.unfinished, undefined);
  assert.equal((await restoreNew(drive, none)).workspacesRestored, 0);

  const later = await backupHomeToDrive({ homeRoot, drive: complete, withoutProjects: true });
  assert.deepEqual(later.leftOut.map((e) => [e.kind, e.hasEarlierCopy]), [["workspace", true]]);
  const [kept] = await listDriveHomeBackups(complete);
  assert.equal(kept.workspaceCount, 1);
  assert.equal((await restoreNew(complete, kept)).workspacesRestored, 1);
  await ws.workspace.root.writeFileBytes([".cadtree-workspace.json"], meta);
});

test("two unreadable workspaces stay two entries, and damaged projects are named", async () => {
  const { homeRoot, ws } = await buildSampleHome();
  await homeRoot.writeFileText([".cadtree-home", "workspaces", "workspace-one.json"], "not json");
  await homeRoot.writeFileText([".cadtree-home", "workspaces", "workspace-two.json"], "not json");
  const badProjDir = await ws.workspace.root.getDirectory(["projects", "Broken"], { create: true });
  await badProjDir.writeFileText([".cadtree", "attempt.json"], JSON.stringify({
    operation: "create",
    name: "Broken",
    containerPath: "projects/Broken",
    startedAt: new Date().toISOString(),
  }));
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  // A stopped run carries the earlier list: it must keep both workspaces.
  await homeRoot.removeEntry([".cadtree-home", "workspaces", "workspace-one.json"]);
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name !== ".cadtree-backup-status.json") throw new DriveOfflineError();
    return upload(request);
  };
  await homeRoot.writeFileText(["_INDEX cAdtree.txt"], "changed since the last run");
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  drive.uploadFile = upload;

  const [summary] = await listDriveHomeBackups(drive);
  assert.deepEqual(
    summary.leftOut?.map((e) => `${e.kind}:${e.name}`).sort(),
    ["project:Broken", "workspace:Unavailable workspace", "workspace:Unavailable workspace"],
  );
  const restored = await restoreNew(drive, summary);
  assert.equal(restored.projectsRestored, summary.projectCount);
});

test("a project left half-updated and then skipped is still restored from its earlier copy", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  await addSecondProject(ws);
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });

  const mainDir = proj.workingFolders["branch-main"]!;
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v3-geometry");
  const v = await captureRevision(mainDir, proj.vaultDir, { branchId: "branch-main", summary: "V3", notes });
  await createManagedBranch(ws.workspace.root, proj.record.containerPath, {
    sourceRevisionId: v.revision.manifest.revisionId,
    name: "Short jaw",
    reason: "Reduce reach",
  });
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name.endsWith(".done.json")) throw new DriveOfflineError();
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  drive.uploadFile = upload;

  // The next run finishes, but leaves this project out, so Drive still holds only part of the change.
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw unsaved");
  await backupHomeToDrive({ homeRoot, drive });

  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.unfinished, undefined);
  const restored = await restoreNew(drive, summary);
  assert.equal(restored.projectsRestored, 2);
});

const STATUS = ".cadtree-backup-status.json";

type DriveNodes = { nodes: Map<string, { name: string; children?: Set<string>; data?: Uint8Array }> };

async function statusFile(drive: InMemoryDriveAdapter) {
  const nodes = (drive as unknown as DriveNodes).nodes;
  for (const [id, node] of nodes) if (node.name === STATUS) return { id, node };
  throw new Error("no status record");
}

async function readRecord(drive: InMemoryDriveAdapter): Promise<Record<string, unknown>> {
  const { id } = await statusFile(drive);
  return JSON.parse(await new Response(await drive.downloadFileStream(id)).text());
}

/** Overwrites the record on Drive; `sealed` gives it a matching checksum. */
async function writeRecord(drive: InMemoryDriveAdapter, value: object | string, sealed = false) {
  const { id } = await statusFile(drive);
  const parent = [...(drive as unknown as DriveNodes).nodes].find(([, n]) => n.children?.has(id))![0];
  const body = typeof value === "string" || !sealed ? value : { ...value, payloadSha256: managementChecksum(value) };
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const blob = new Blob([text]);
  await drive.uploadFile({ parentId: parent, name: STATUS, existingFileId: id, blob, size: blob.size, sha256: hashString(text) });
}

/** Gripper is complete on Drive, then a run stops part way through adding a version and a case. */
async function halfUpdatedBackup() {
  const sample = await buildSampleHome();
  const { homeRoot, ws, proj } = sample;
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const mainDir = proj.workingFolders["branch-main"]!;
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v3-geometry");
  const v = await captureRevision(mainDir, proj.vaultDir, { branchId: "branch-main", summary: "V3", notes });
  await createManagedBranch(ws.workspace.root, proj.record.containerPath, {
    sourceRevisionId: v.revision.manifest.revisionId,
    name: "Short jaw",
    reason: "Reduce reach",
  });
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name.endsWith(".done.json")) throw new DriveOfflineError();
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  drive.uploadFile = upload;
  return { ...sample, drive, mainDir };
}

const driveState = (drive: InMemoryDriveAdapter) =>
  JSON.stringify([...(drive as unknown as DriveNodes).nodes].map(([id, n]) => [id, n.name, n.data && hashBytes(n.data)]));

test("a record that cannot be read is never replaced while a copy on Drive would be skipped", async () => {
  const { homeRoot, ws, proj, drive, mainDir } = await halfUpdatedBackup();
  await addSecondProject(ws);
  await writeRecord(drive, "{broken json");
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw unsaved");
  const before = driveState(drive);

  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), {
    name: "UnreadableBackupRecordError",
    message: /Client ABC \/ Gripper/,
  });
  assert.equal(driveState(drive), before);
  assert.equal((await listDriveHomeBackups(drive))[0].statusUnreadable, true);

  // Every copy on Drive is copied again in full: the record can be replaced, and the run says so.
  await captureRevision(mainDir, proj.vaultDir, { branchId: "branch-main", summary: "V4", notes });
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name.endsWith(".done.json")) throw new DriveOfflineError();
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  drive.uploadFile = upload;
  assert.equal((await listDriveHomeBackups(drive))[0].statusUnreadable, true, "a stopped run keeps the warning");

  const result = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(result.recordReplaced, true);
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.statusUnreadable, undefined);
  assert.equal((await restoreNew(drive, summary)).projectsRestored, 2);
});

test("a damaged, empty or incomplete list of earlier copies makes the record unreadable", async () => {
  const { drive } = await halfUpdatedBackup();
  const { payloadSha256: _, ...good } = await readRecord(drive);
  const [path, paths] = Object.entries(good.earlierCopies as Record<string, string[]>)[0];
  const done = paths.find((p) => p.endsWith(".done.json"))!;
  const damaged: [string, unknown][] = [
    ["a string", "bad"],
    ["a list", []],
    ["null", null],
    ["a number for a path", { [path]: [123] }],
    ["a string for a list", { [path]: "not-arr" }],
    ["an empty list", { [path]: [] }],
    ["no ready marker", { [path]: paths.filter((p) => p !== ".cadtree/ready.json") }],
    ["a path that is not a record", { [path]: [...paths, "../elsewhere"] }],
  ];
  const cases: [string, object, boolean][] = damaged.map(([label, earlierCopies]) => [label, { ...good, earlierCopies }, true]);
  // One entry lost after the record was written: only its checksum can tell.
  cases.push([
    "a lost entry",
    { ...good, earlierCopies: { [path]: paths.filter((p) => p !== done) }, payloadSha256: managementChecksum(good) },
    false,
  ]);
  for (const [label, value, sealed] of cases) {
    const copy = copyDrive(drive);
    await writeRecord(copy, value, sealed);
    const [summary] = await listDriveHomeBackups(copy);
    assert.equal(summary.statusUnreadable, true, label);
    // The half-updated project stops the restore; it is never restored with versions silently gone.
    await assert.rejects(restoreNew(copy, summary), /could not read the record/i, label);
  }
});

test("the record accepts only true or false for unfinished", async () => {
  const { homeRoot } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const { payloadSha256: _, ...good } = await readRecord(drive);
  for (const unfinished of ["false", 0, 1, null, {}]) {
    await writeRecord(drive, { ...good, unfinished }, true);
    const [summary] = await listDriveHomeBackups(drive);
    assert.equal(summary.statusUnreadable, true, JSON.stringify(unfinished));
    assert.equal(summary.unfinished, undefined);
  }
});

test("an earlier backup of a project is claimed only when a restore would accept its workspace", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  await addSecondProject(ws);
  const drive = new InMemoryDriveAdapter();
  const upload = drive.uploadFile.bind(drive);
  const stopOnReady = () => {
    drive.uploadFile = async (request) => {
      if (/^registration-.*\.ready\.json$/.test(request.name)) throw new DriveOfflineError();
      return upload(request);
    };
  };
  stopOnReady();
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  await proj.workingFolders["branch-main"]!.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw unsaved");
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  drive.uploadFile = upload;

  const [stopped] = await listDriveHomeBackups(drive);
  assert.equal(stopped.workspaceCount, 0);
  assert.deepEqual(stopped.leftOut.map((e) => [e.name, e.hasEarlierCopy]), [["Gripper", false]]);

  // Once the run finishes the workspace is complete, so the earlier copy of Gripper counts.
  const finished = await backupHomeToDrive({ homeRoot, drive });
  assert.deepEqual(finished.leftOut.map((e) => [e.name, e.hasEarlierCopy]), [["Gripper", true]]);
  const [summary] = await listDriveHomeBackups(drive);
  assert.deepEqual(summary.leftOut.map((e) => e.hasEarlierCopy), [true]);
  assert.equal((await restoreNew(drive, summary)).projectsRestored, 2);
});

test("a run that another run finishes over still marks the backup unfinished when it fails", async () => {
  const { homeRoot, ws } = await buildSampleHome();
  await addSecondProject(ws);
  await homeRoot.writeFileText(["_INDEX cAdtree.txt"], "index");
  const drive = new InMemoryDriveAdapter();
  const upload = drive.uploadFile.bind(drive);
  let other: Promise<unknown> | undefined;
  drive.uploadFile = async (request) => {
    // The home index goes up outside any project lock, as it would from a second computer.
    if (request.name.startsWith("_INDEX") && !other) {
      drive.uploadFile = upload;
      // It backs up from start to end while this file is on its way.
      other = backupHomeToDrive({ homeRoot, drive });
      await other;
      throw new DriveApiError(500, "Server error");
    }
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveApiError);
  assert.ok(other);
  assert.equal((await listDriveHomeBackups(drive))[0].unfinished, true);
});

test("a run that finishes after another run stopped part way keeps the unfinished mark", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  await addSecondProject(ws);
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  await homeRoot.writeFileText(["_INDEX cAdtree.txt"], "changed since the last run");
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name.startsWith("_INDEX")) {
      drive.uploadFile = upload;
      // A second computer, with a newer version, starts now and stops part way.
      const mainDir = proj.workingFolders["branch-main"]!;
      await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v3-geometry");
      await captureRevision(mainDir, proj.vaultDir, { branchId: "branch-main", summary: "V3", notes });
      drive.uploadFile = async (next) => {
        if (next.name.endsWith(".done.json")) throw new DriveOfflineError();
        return upload(next);
      };
      await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
      drive.uploadFile = upload;
    }
    return upload(request);
  };
  const result = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(result.otherRunUnfinished, true);
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.unfinished, true);
  assert.equal((await restoreNew(drive, summary)).projectsRestored, 2);
});

test("a record that turns unreadable during a run is left as it is, and the result says so", async () => {
  const { homeRoot } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  await homeRoot.writeFileText(["_INDEX cAdtree.txt"], "changed since the last run");
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name.startsWith("_INDEX")) {
      drive.uploadFile = upload;
      await writeRecord(drive, "{broken");
    }
    return upload(request);
  };
  const result = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(result.recordTurnedUnreadable, true);
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.statusUnreadable, true);

  // The next run copies every project and writes a new record.
  const next = await backupHomeToDrive({ homeRoot, drive });
  assert.equal(next.recordTurnedUnreadable, undefined);
  assert.equal(next.recordReplaced, true);
  assert.equal((await listDriveHomeBackups(drive))[0].statusUnreadable, undefined);
});

test("a cancel raised by the Drive adapter is a cancel, not an unreadable record", async () => {
  const { homeRoot } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const { id } = await statusFile(drive);
  const download = drive.downloadFileStream.bind(drive);
  drive.downloadFileStream = async (fileId, opts) => {
    if (fileId === id) throw new DOMException("Operation cancelled.", "AbortError");
    return download(fileId, opts);
  };
  await assert.rejects(listDriveHomeBackups(drive), { name: "AbortError" });
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), { name: "AbortError" });
});

type SampleVault = Awaited<ReturnType<typeof buildSampleHome>>["proj"]["vaultDir"];

/** Changes every saved file's bytes, which only reading them back can find. */
async function damageSavedFiles(vaultDir: SampleVault) {
  const objects = await vaultDir.getDirectory(["objects"], { create: false });
  for (const folder of await objects.listEntries()) {
    const inside = await objects.getDirectory([folder.name], { create: false });
    for (const file of await inside.listEntries()) await inside.writeFileText([file.name], "damaged");
  }
}

test("a home whose projects are all damaged is backed up only after the user confirms", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const { other } = await addSecondProject(ws);
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  for (const name of ["Gripper", "Bracket"]) {
    const records = await ws.workspace.root.getDirectory(["projects", name, ".cadtree"], { create: false });
    await records.writeFileText(["project.json"], "not json");
  }
  const before = driveState(drive);

  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), (error: unknown) => {
    assert.ok(error instanceof NoProjectToBackUpError);
    assert.deepEqual(error.projects.map((e) => e.name).sort(), ["Bracket", "Gripper"]);
    assert.deepEqual(error.workspaceNames, ["Client ABC"]);
    return true;
  });
  assert.equal(driveState(drive), before);

  const result = await backupHomeToDrive({ homeRoot, drive, withoutProjects: true });
  assert.equal(result.projectsBackedUp, 0);
  assert.deepEqual(result.leftOut.map((e) => [e.name, e.hasEarlierCopy]).sort(), [["Bracket", true], ["Gripper", true]]);
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.leftOut.length, 2);
  assert.equal(summary.unfinished, undefined);
  // The good copies from before are still what a restore brings back.
  assert.equal((await restoreNew(drive, summary)).projectsRestored, 2);
  assert.ok(proj && other);
});

test("damaged saved files in every project are found before anything changes on Drive", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const { other } = await addSecondProject(ws);
  await damageSavedFiles(proj.vaultDir);
  await damageSavedFiles(other.vaultDir);
  const drive = new InMemoryDriveAdapter();
  const empty = driveState(drive);

  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), {
    name: "NoProjectToBackUpError",
    message: /No project in this home can be backed up\. Nothing was changed on Google Drive\./,
  });
  assert.equal(driveState(drive), empty);

  const messages: string[] = [];
  const result = await backupHomeToDrive({
    homeRoot,
    drive,
    withoutProjects: true,
    onProgress: (p) => messages.push(p.message),
  });
  // Reading the saved files can take long: the run says which project it is checking.
  for (const name of ["Gripper", "Bracket"]) {
    assert.ok(messages.includes(`Checking the saved files of "${name}"...`), name);
  }
  assert.equal(result.projectsBackedUp, 0);
  assert.deepEqual(result.leftOut.map((e) => [e.name, e.hasEarlierCopy]).sort(), [["Bracket", false], ["Gripper", false]]);
  assert.match(result.leftOut[0].reason, /saved files are missing or damaged/);
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.projectCount, 0);
  assert.equal(summary.leftOut.length, 2);
});

test("one damaged project among healthy ones still stops the run, confirmed or not", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  await addSecondProject(ws);
  await damageSavedFiles(proj.vaultDir);
  for (const withoutProjects of [false, true]) {
    await assert.rejects(
      backupHomeToDrive({ homeRoot, drive: new InMemoryDriveAdapter(), withoutProjects }),
      /Cannot back up project "Gripper"/,
    );
  }
});

/**
 * A first computer backs up, a second one restores that backup into a folder of its own and adds
 * every kind of record: a version, a case, a hidden case, a Bring back, a reference, a project and
 * a workspace.
 */
async function twoComputers() {
  const first = await buildSampleHome();
  await addSecondProject(first.ws);
  const base = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot: first.homeRoot, drive: base });

  const second = new InMemoryFileSystemAdapter("Second");
  const [backup] = await listDriveHomeBackups(base);
  await restoreHomeFromDrive({ drive: base, backup, destinationRoot: second });
  const wsRoot = await second.getDirectory(["Client ABC"]);
  const gripper = await resolveManagedProject(wsRoot, "projects/Gripper");
  const { vaultDir, workingFolders } = gripper;
  const { projectId } = gripper.record;
  const mainDir = workingFolders["branch-main"]!;
  const state = () => openExistingVault(vaultDir);

  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v2-geometry");
  const v2 = await captureRevision(mainDir, vaultDir, { branchId: "branch-main", summary: "V2", notes });
  await createManagedBranch(wsRoot, "projects/Gripper", {
    sourceRevisionId: v2.revision.manifest.revisionId,
    name: "Alt branch",
    reason: "Try another jaw",
  });
  const light = (await state()).branches.find((b) => b.name === "Light jaw")!;
  await changeCaseLifecycle(
    vaultDir,
    {
      projectId,
      branchId: light.branchId,
      activeBranchId: "branch-main",
      status: "archived",
      expectedVersion: caseLifecycle(await state(), light.branchId).version,
    },
    { workingFolders: (await resolveManagedProject(wsRoot, "projects/Gripper")).workingFolders },
  );
  const prepared = prepareApplyPreview(await state(), first.v1.revision.manifest.revisionId, "branch-main", "revert");
  assert.equal(prepared.status, "available");
  if (prepared.status !== "available") throw new Error("no Bring back");
  const selection = Object.fromEntries(
    prepared.context.rows
      .filter((r) => r.kind === "available")
      .map((r) => [r.path, { selected: true, decision: "use-source" as const }]),
  );
  await applyAndSave(
    vaultDir,
    applicationReview(buildApplyPreview(prepared.context, selection, "Back to V1"), selection),
    { workingFolders: (await resolveManagedProject(wsRoot, "projects/Gripper")).workingFolders },
  );
  const spec = new TextEncoder().encode("PDF spec bytes");
  await importReferenceAttachment(
    vaultDir,
    projectId,
    {
      name: "Spec.pdf",
      size: spec.byteLength,
      type: "application/pdf",
      stream: () => new Blob([spec]).stream(),
    },
    { title: "Material spec", description: "Material spec", tags: [] },
    undefined,
    { applyToProject: true, savedBy: { id: "u1", displayName: "Engineer" } },
  );
  const widget = await createProject(wsRoot, "Widget");
  await widget.workingFolders["branch-main"]!.writeFileText(["Widget.SLDPRT"], "widget-v1");
  await captureRevision(widget.workingFolders["branch-main"]!, widget.vaultDir, { branchId: "branch-main", summary: "Widget V1", notes });
  const clientB = await createHomeWorkspace(second, "Client B", {
    expectedHomeId: (await openHome(second)).identity.homeId,
  });
  const gamma = await createProject(clientB.workspace.root, "Gamma");
  await gamma.workingFolders["branch-main"]!.writeFileText(["Gamma.SLDPRT"], "gamma-v1");
  await captureRevision(gamma.workingFolders["branch-main"]!, gamma.vaultDir, { branchId: "branch-main", summary: "Gamma V1", notes });

  return { ...first, base, second };
}

const isRecordPath = (path: string) =>
  /^[^/]+\/projects\/[^/]+\/(\.cadtree|vault)\//.test(path) &&
  !/\/vault\/(objects|cache|staging|quarantine)\//.test(path) &&
  !/\/vault\/revisions\/[^/]+\.txt$/.test(path);

async function hasPath(root: InMemoryFileSystemAdapter, path: string) {
  const parts = path.split("/");
  try {
    return await (await root.getDirectory(parts.slice(0, -1), { create: false })).hasFile([parts.at(-1)!]);
  } catch {
    return false;
  }
}

/** The older copy backs up: it must stop with nothing changed, or leave a backup that is whole. */
async function olderBackup(drive: InMemoryDriveAdapter, homeRoot: InMemoryFileSystemAdapter, at: string) {
  const before = driveState(drive);
  const failure = await backupHomeToDrive({ homeRoot, drive }).then(() => null, (error: unknown) => error);
  if (failure) {
    assert.ok(failure instanceof DriveConflictError || (failure as Error).name === "UnreadableBackupRecordError", `${at}: ${failure}`);
    assert.equal(driveState(drive), before, `${at}: Drive changed`);
    return "stopped";
  }
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal(summary.unfinished, undefined, at);
  for (const path of (await driveFiles(drive, summary.folderId)).keys()) {
    if (isRecordPath(path)) assert.ok(await hasPath(homeRoot, path), `${at}: marked whole with ${path} only on Drive`);
  }
  const restored = await restoreNew(drive, summary);
  assert.equal(restored.projectsRestored, summary.projectCount, at);
  return "whole";
}

test("an older copy either stops or leaves a backup that restores, wherever a newer run stopped", async () => {
  const { homeRoot, second, base } = await twoComputers();
  const outcomes = new Set<string>();

  for (let at = 1; ; at++) {
    const drive = copyDrive(base);
    const resume = stopAt(drive, at);
    const failure = await backupHomeToDrive({ homeRoot: second, drive }).then(() => null, (error: unknown) => error);
    resume();
    if (failure) assert.ok(failure instanceof DriveOfflineError, String(failure));

    const readable = copyDrive(drive);
    outcomes.add(await olderBackup(readable, homeRoot, `stopped at change ${at}`));
    if (at > 1) {
      const unreadable = copyDrive(drive);
      await writeRecord(unreadable, "{broken json");
      await olderBackup(unreadable, homeRoot, `unreadable record, stopped at change ${at}`);
    }

    // The computer that stopped finishes its own backup.
    await backupHomeToDrive({ homeRoot: second, drive });
    const [summary] = await listDriveHomeBackups(drive);
    assert.equal(summary.unfinished, undefined, `resumed after change ${at}`);
    assert.equal((await restoreNew(drive, summary)).projectsRestored, 4, `resumed after change ${at}`);

    if (!failure) {
      assert.ok(at > 20, "the sweep covered the whole run");
      break;
    }
  }
  assert.deepEqual([...outcomes].sort(), ["stopped", "whole"]);
});

/** Moves a home's folder out of "cAdtree Backups", as a user would in Google Drive. */
async function moveOutOfBackups(drive: InMemoryDriveAdapter, folderId: string) {
  const nodes = (drive as unknown as DriveNodes).nodes;
  const [, backups] = [...nodes].find(([, n]) => n.name === CADTREE_BACKUPS_FOLDER_NAME)!;
  assert.ok(backups.children!.delete(folderId));
  nodes.get("root")!.children!.add(folderId);
}

test("the stop for newer work names a way forward that works", async () => {
  const { homeRoot, second, base } = await twoComputers();

  // The newer run stopped part way: moving the folder out starts a new backup.
  const stopped = copyDrive(base);
  const upload = stopped.uploadFile.bind(stopped);
  stopped.uploadFile = async (request) => {
    if (request.name.endsWith(".done.json")) throw new DriveOfflineError();
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot: second, drive: stopped }), DriveOfflineError);
  stopped.uploadFile = upload;
  const [{ folderId, folderName }] = await listDriveHomeBackups(stopped);
  await assert.rejects(backupHomeToDrive({ homeRoot, drive: stopped }), (error: Error) => {
    assert.equal(error.name, "DriveConflictError");
    assert.match(error.message, /Google Drive holds newer work than this folder for "(Gripper|Gamma|Widget)"/);
    assert.match(error.message, /Nothing on Google Drive was changed/);
    assert.ok(error.message.includes(`move the folder "${folderName}" out of "cAdtree Backups"`), error.message);
    assert.doesNotMatch(error.message, /restore that backup/);
    return true;
  });
  await moveOutOfBackups(stopped, folderId);
  await backupHomeToDrive({ homeRoot, drive: stopped });
  const [fresh] = await listDriveHomeBackups(stopped);
  assert.notEqual(fresh.folderId, folderId);
  assert.equal(fresh.unfinished, undefined);
  assert.equal((await restoreNew(stopped, fresh)).projectsRestored, 2);

  // The newer run finished: restoring it into a new folder and continuing there also works.
  const finished = copyDrive(base);
  await backupHomeToDrive({ homeRoot: second, drive: finished });
  await assert.rejects(backupHomeToDrive({ homeRoot, drive: finished }), /restore that backup from Google Drive into a new folder/);
  const third = new InMemoryFileSystemAdapter("Third");
  const [newer] = await listDriveHomeBackups(finished);
  await restoreHomeFromDrive({ drive: finished, backup: newer, destinationRoot: third });
  await backupHomeToDrive({ homeRoot: third, drive: finished });
  const [again] = await listDriveHomeBackups(finished);
  assert.equal((await restoreNew(finished, again)).projectsRestored, 4);
});

test("files the plan no longer uploads, a lost record and a deleted project do not stop a backup", async () => {
  const { homeRoot, ws, proj, v1 } = await buildSampleHome();
  await addSecondProject(ws);
  const mainDir = proj.workingFolders["branch-main"]!;
  await mainDir.writeFileText(["Parts", "Jaw.SLDPRT"], "jaw-v2-geometry");
  await captureRevision(mainDir, proj.vaultDir, { branchId: "branch-main", summary: "V2", notes });
  const prepared = prepareApplyPreview(await openExistingVault(proj.vaultDir), v1.revision.manifest.revisionId, "branch-main", "revert");
  assert.equal(prepared.status, "available");
  if (prepared.status !== "available") return;
  const selection = Object.fromEntries(
    prepared.context.rows
      .filter((r) => r.kind === "available")
      .map((r) => [r.path, { selected: true, decision: "use-source" as const }]),
  );
  await applyAndSave(proj.vaultDir, applicationReview(buildApplyPreview(prepared.context, selection, "Back to V1"), selection), {
    workingFolders: (await openWorkspace(ws.workspace.root)).projects.find((p) => p.name === "Gripper")!.project!.workingFolders,
  });
  await legacyApplication(proj.vaultDir, (await openExistingVault(proj.vaultDir)).applicationOperations![0]);
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const [{ folderId }] = await listDriveHomeBackups(drive);

  // An older version of the app also uploaded the staged copies of finished operations.
  const nodes = (drive as unknown as DriveNodes).nodes;
  const childOf = async (parent: string, name: string) =>
    (await drive.listChildren(parent)).find((item) => item.name === name)?.id ?? (await drive.createFolder(parent, name)).id;
  const applications = await proj.vaultDir.getDirectory(["applications"]);
  let staged = 0;
  const copy = async (dir: FileSystemDirectoryAdapter, path: string[]) => {
    for (const entry of await dir.listEntries()) {
      if (entry.kind === "directory") await copy(await dir.getDirectory([entry.name]), [...path, entry.name]);
      else {
        let parent = folderId;
        for (const part of path) parent = await childOf(parent, part);
        if ((await drive.listChildren(parent)).some((item) => item.name === entry.name)) continue;
        await drive.seedFile(parent, entry.name, await dir.readFileBytes([entry.name]));
        staged++;
      }
    }
  };
  await copy(applications, ["Client ABC", "projects", "Gripper", "vault", "applications"]);
  assert.ok(staged > 0, "the plan leaves some staged copies out");
  await backupHomeToDrive({ homeRoot, drive });

  // The record is gone.
  const { id } = await statusFile(drive);
  for (const node of nodes.values()) node.children?.delete(id);
  nodes.delete(id);
  await backupHomeToDrive({ homeRoot, drive });

  // A project that is complete on Drive was deleted from the folder.
  await (await ws.workspace.root.getDirectory(["projects"])).removeEntry(["Bracket"], { recursive: true });
  await backupHomeToDrive({ homeRoot, drive });
});

test("a new project left unsaved after its first upload stopped does not stop the next backup", async () => {
  const { homeRoot, ws } = await buildSampleHome();
  const drive = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive });
  const { mainDir } = await addSecondProject(ws);
  const upload = drive.uploadFile.bind(drive);
  drive.uploadFile = async (request) => {
    if (request.name.endsWith(".done.json")) throw new DriveOfflineError();
    return upload(request);
  };
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), DriveOfflineError);
  drive.uploadFile = upload;
  await mainDir.writeFileText(["Bracket.SLDPRT"], "bracket-unsaved");

  const result = await backupHomeToDrive({ homeRoot, drive });
  assert.deepEqual(result.leftOut.map((e) => e.name), ["Bracket"]);
  const [summary] = await listDriveHomeBackups(drive);
  assert.equal((await restoreNew(drive, summary)).projectsRestored, 1);
});

test("damaged and unsaved projects together are refused before anything on Drive changes, and both are named", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const { mainDir: bracketDir } = await addSecondProject(ws);
  const backedUp = new InMemoryDriveAdapter();
  await backupHomeToDrive({ homeRoot, drive: backedUp });
  await damageSavedFiles(proj.vaultDir);
  await bracketDir.writeFileText(["Bracket.SLDPRT"], "bracket-unsaved");

  for (const drive of [new InMemoryDriveAdapter(), backedUp]) {
    const before = driveState(drive);
    for (const withoutProjects of [false, true]) {
      await assert.rejects(backupHomeToDrive({ homeRoot, drive, withoutProjects }), (error: Error) => {
        assert.equal(error.name, "UnsavedChangesBackupError");
        assert.match(error.message, /Unsaved changes found in: Bracket \(Main\)/);
        assert.match(error.message, /Gripper: Some of its saved files are missing or damaged/);
        assert.match(error.message, /Nothing was changed on Google Drive/);
        return true;
      });
    }
    assert.equal(driveState(drive), before);
  }
});

test("an unsaved project is named together with one whose record cannot be read", async () => {
  const { homeRoot, ws, proj } = await buildSampleHome();
  const { mainDir: bracketDir } = await addSecondProject(ws);
  await proj.vaultDir.writeFileText(["project.json"], "{broken");
  await bracketDir.writeFileText(["Bracket.SLDPRT"], "bracket-unsaved");
  const drive = new InMemoryDriveAdapter();
  const before = driveState(drive);
  await assert.rejects(backupHomeToDrive({ homeRoot, drive }), (error: Error) => {
    assert.equal(error.name, "UnsavedChangesBackupError");
    assert.match(error.message, /Bracket \(Main\)/);
    assert.match(error.message, /Gripper: /);
    return true;
  });
  assert.equal(driveState(drive), before);
});
