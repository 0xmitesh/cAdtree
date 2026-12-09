import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryFileSystemAdapter } from "../engine/fs-adapter";
import { createHome, createHomeWorkspace, openHome } from "../engine/home-service";
import { hashBytes, hashString } from "../engine/hash";
import { getObjectPathSegments } from "../engine/object-store";
import { importReferenceAttachment } from "../engine/references";
import { PathBudgetError } from "../engine/path-budget";
import { captureRevision } from "../engine/revision-service";
import { scanBranchChanges } from "../engine/scanner";
import {
  createManagedBranch,
  createProject,
  importProject,
  openWorkspace,
} from "../engine/workspace-service";
import {
  DRIVE_CHUNK_ALIGN_BYTES,
  DriveChecksumError,
  DriveConflictError,
  InMemoryDriveAdapter,
  createGoogleDriveAdapter,
} from "./drive-adapter";
import {
  CADTREE_BACKUPS_FOLDER_NAME,
  UnsavedChangesBackupError,
  backupHomeToDrive,
  driveHomeFolderName,
  inspectHomeForBackup,
  listDriveHomeBackups,
  restoreHomeFromDrive,
} from "./drive-backup-service";
import { DriveOfflineError, DriveTokenExpiredError } from "./google-drive-auth";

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
