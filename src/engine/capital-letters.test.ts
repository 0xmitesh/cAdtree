// A browser cannot rename a file in place, so cAdtree cannot change only the
// capital letters in a name. Review refuses it before any write, and an
// operation that an older version left unfinished can still be put back.
import test from "node:test";
import assert from "node:assert/strict";
import {
  InMemoryFileSystemAdapter,
  type FileSystemDirectoryAdapter,
} from "./fs-adapter";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import { createDesignBranch } from "./branch-service";
import {
  prepareApplyPreview,
  buildApplyPreview,
  buildReplacePlan,
} from "./apply-preview";
import {
  applicationReview,
  createEventFolder,
  recoverApplication,
  scanForReplace,
} from "./application-service";
import {
  appendApplicationEvent,
  applicationPath,
  applicationPlanPath,
  applicationStagedPath,
  branchApplications,
  changedActions,
  sealApplication,
  type ApplicationEventKind,
  type ApplicationRecord,
} from "./application-records";
import { getBranchBaseline } from "./branch-state";
import { hashString } from "./hash";
import { readVerifiedInventory, inventorySignature } from "./copy-service";
import { applyReviewed } from "./fixtures";

const notes = { problem: "", modification: "Saved", observations: "" };
const MAIN = "branch-main";

const inventory = async (dir: FileSystemDirectoryAdapter) =>
  inventorySignature(await readVerifiedInventory(dir));
const write = (dir: FileSystemDirectoryAdapter, path: string, text: string) =>
  dir.writeFileText(path.split("/"), text);
/** Renames a file or a whole top folder the way a file manager would. */
async function replace(
  dir: FileSystemDirectoryAdapter,
  from: string,
  to: string,
  text: string,
) {
  await dir.removeEntry([from.split("/")[0]], { recursive: true });
  await write(dir, to, text);
}

/** V1 holds `older`, V2 (the latest, and on disk) holds `newer`. */
async function renamed(older: string, newer: string) {
  const vault = new InMemoryFileSystemAdapter("Vault"),
    main = new InMemoryFileSystemAdapter("Main");
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, older, "older bytes");
  await write(main, "other.txt", "o1");
  await initializeProjectVault(main, vault, "Capitals");
  const save = async (summary: string) =>
    (
      await captureRevision(main, vault, {
        branchId: MAIN,
        summary,
        notes,
        workingFolders: folders,
      })
    ).revision.manifest.revisionId;
  const v1 = await save("First");
  await replace(main, older, newer, "newer bytes");
  await write(main, "other.txt", "o2");
  const v2 = await save("Second");
  const bringBack = async () => {
    const prepared = prepareApplyPreview(
      await openExistingVault(vault),
      v1,
      MAIN,
      "revert",
    );
    if (prepared.status !== "available") throw new Error(prepared.reason);
    const choices = Object.fromEntries(
      prepared.context.rows
        .filter((row) => row.kind === "available")
        .map((row) => [
          row.path,
          { selected: true, decision: "use-source" as const },
        ]),
    );
    const plan = buildApplyPreview(prepared.context, choices, "Bring back V1");
    return { plan, review: applicationReview(plan, choices) };
  };
  return { vault, main, folders, v1, v2, save, bringBack };
}

const cases: [string, string, string, string, string][] = [
  // label, V1 path, V2 path, name now, name V1 wants
  ["a file", "Bracket.SLDPRT", "BRACKET.SLDPRT", "BRACKET.SLDPRT", "Bracket.SLDPRT"],
  ["a file, the other way", "BRACKET.SLDPRT", "bracket.sldprt", "bracket.sldprt", "BRACKET.SLDPRT"],
  ["a file in folders", "Parts/Sub/Arm.prt", "Parts/Sub/arm.prt", "Parts/Sub/arm.prt", "Parts/Sub/Arm.prt"],
  ["a folder", "Parts/arm.prt", "parts/arm.prt", "parts", "Parts"],
  ["a nested folder", "Parts/Sub/arm.prt", "Parts/sub/arm.prt", "Parts/sub", "Parts/Sub"],
];

test("Bring back refuses a change of capital letters only, with the way out, before any write", async () => {
  for (const [label, older, newer, now, wanted] of cases) {
    const f = await renamed(older, newer);
    const { plan, review } = await f.bringBack();
    assert.equal(plan.ready, false, label);
    assert.deepEqual(
      plan.blockers,
      [
        `"${now}" is spelled "${wanted}" in V1. ${
          now.includes(".")
            ? "These names differ in capital letters and are tracked as different files, so cAdtree did not swap them and nothing was changed."
            : "cAdtree can only match a single file whose A-Z capital letters differ, not folders, so nothing was changed."
        } Use "Create design case from this version" to open V1 in its own folder.`,
      ],
      label,
    );
    const before = await inventory(f.main);
    await assert.rejects(
      applyReviewed(f.vault, review, { workingFolders: f.folders }),
      /capital letters/,
      label,
    );
    assert.equal(await inventory(f.main), before, label);
    assert.deepEqual(
      branchApplications(await openExistingVault(f.vault), MAIN),
      [],
      label,
    );
  }
});

test("the way out that the refusal names works", async () => {
  for (const [label, older, newer] of cases) {
    const f = await renamed(older, newer);
    const before = await inventory(f.main);
    const created = await createDesignBranch({
      vaultDir: f.vault,
      destinationParent: new InMemoryFileSystemAdapter("Cases"),
      workingFolders: f.folders,
      sourceRevisionId: f.v1,
      name: "From V1",
      reason: "",
    });
    assert.equal(
      await created.workingDir.readFileText(older.split("/")),
      "older bytes",
      label,
    );
    assert.equal(await inventory(f.main), before, label);
  }
});

test("Copy files refuses a change of capital letters only and names the case", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault"),
    main = new InMemoryFileSystemAdapter("Main");
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "Bracket.SLDPRT", "one");
  await write(main, "other.txt", "o1");
  await initializeProjectVault(main, vault, "Capitals");
  const first = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "First",
    notes,
    workingFolders: folders,
  });
  const created = await createDesignBranch({
    vaultDir: vault,
    destinationParent: new InMemoryFileSystemAdapter("Cases"),
    workingFolders: folders,
    sourceRevisionId: first.revision.manifest.revisionId,
    name: "Lighter",
    reason: "",
  });
  await replace(created.workingDir, "Bracket.SLDPRT", "BRACKET.SLDPRT", "two");
  await write(created.workingDir, "other.txt", "o2");
  const saved = await captureRevision(created.workingDir, vault, {
    branchId: created.branch.branchId,
    summary: "Capitals",
    notes,
    workingFolders: {
      ...folders,
      [created.branch.branchId]: created.workingDir,
    },
  });
  const prepared = prepareApplyPreview(
    await openExistingVault(vault),
    saved.revision.manifest.revisionId,
    MAIN,
  );
  if (prepared.status !== "available") throw new Error(prepared.reason);
  const choices = Object.fromEntries(
    prepared.context.rows
      .filter((row) => row.kind === "available")
      .map((row) => [
        row.path,
        { selected: true, decision: "use-source" as const },
      ]),
  );
  const plan = buildApplyPreview(prepared.context, choices, "");
  assert.equal(plan.ready, false);
  assert.deepEqual(plan.blockers, [
    `"Bracket.SLDPRT" is spelled "BRACKET.SLDPRT" in Lighter. These names differ in capital letters and are tracked as different files, so cAdtree did not swap them and nothing was changed. Untick every row for "Bracket.SLDPRT" and "BRACKET.SLDPRT" to copy the rest.`,
  ]);
  // The way out it names: leave both spellings unticked and copy the rest.
  delete choices["Bracket.SLDPRT"];
  delete choices["BRACKET.SLDPRT"];
  const rest = buildApplyPreview(prepared.context, choices, "");
  assert.ok(rest.ready, rest.blockers.join(" "));
  await applyReviewed(vault, applicationReview(rest, choices), {
    workingFolders: {
      ...folders,
      [created.branch.branchId]: created.workingDir,
    },
  });
  assert.equal(await main.readFileText(["other.txt"]), "o2");
  assert.equal(await main.readFileText(["Bracket.SLDPRT"]), "one");
});

test("Discard refuses to undo a change of capital letters only and says how", async () => {
  for (const [label, saved, onDisk, now, wanted] of cases) {
    const f = await renamed("unrelated.txt", saved);
    await replace(f.main, saved, onDisk, "newer bytes");
    const state = await openExistingVault(f.vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    const scan = await scanForReplace(f.main, MAIN, baseline);
    const paths = [
      ...scan.added.map((file) => file.path),
      ...scan.deleted.map((file) => file.path),
      ...(wanted.includes(".") ? [] : [saved.split("/")[0], onDisk.split("/")[0]]),
    ];
    const plan = buildReplacePlan(state, scan, baseline.revisionId, paths);
    assert.equal(plan.ready, false, label);
    const isFile = wanted.includes(".");
    assert.ok(
      plan.blockers.some((blocker) =>
        isFile
          ? /Only A-Z capital letters differ for ".+" \(saved as ".+"\)\. The contents match/.test(blocker)
          : /was saved as ".+"\. cAdtree can only match a single file whose A-Z capital letters differ, not folders/.test(blocker),
      ),
      `${label}: ${plan.blockers.join(" ")}`,
    );
  }
});

test("Get this version refuses a file that differs only in capital letters and says how", async () => {
  const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT");
  const state = await openExistingVault(f.vault);
  const scan = await scanForReplace(f.main, MAIN, getBranchBaseline(state, MAIN)!);
  const plan = buildReplacePlan(
    state,
    scan,
    f.v1,
    ["Bracket.SLDPRT"],
    "restore-file",
  );
  assert.equal(plan.ready, false);
  assert.deepEqual(plan.blockers, [
    `"BRACKET.SLDPRT" (spelled "Bracket.SLDPRT" in that version) is tracked as a different file. Get this version cannot swap file identities yet. Export that version, or create a design case from it, to get the older file.`,
  ]);
});

/**
 * The records an older cAdtree left behind: it reviewed the change as usual,
 * stored the plan and the previous bytes, and stopped at the first write that
 * met the other spelling (or stopped part way for any other reason).
 */
async function unfinished(
  f: { vault: FileSystemDirectoryAdapter; main: FileSystemDirectoryAdapter },
  body: Pick<ApplicationRecord, "review" | "plan">,
  events: [ApplicationEventKind, string?][],
) {
  const now = new Date();
  const operationId = await createEventFolder(
    f.vault,
    () => now,
    (id) => applicationPath(MAIN, id),
    "application",
  );
  const record: ApplicationRecord = sealApplication({
    schemaVersion: 1 as const,
    kind: "cadtree-file-application" as const,
    operationId,
    createdAt: now.toISOString(),
    sourceBranchId: MAIN,
    ...body,
  });
  await f.vault.writeFileText(
    applicationPlanPath(MAIN, operationId),
    JSON.stringify(record, null, 2),
  );
  for (const [index, action] of changedActions(record).entries())
    if (action.before)
      await f.vault.writeFileText(
        applicationStagedPath(MAIN, operationId, "before", index),
        await f.main.readFileText(action.path.split("/")),
      );
  const [op] = branchApplications(await openExistingVault(f.vault), MAIN);
  assert.ok(op?.record, op?.error);
  for (const [kind, path] of events)
    await appendApplicationEvent(f.vault, op, {
      kind,
      ...(path ? { path } : {}),
    });
  return operationId;
}
const body = (
  plan: ReturnType<typeof buildApplyPreview>,
  review: ReturnType<typeof applicationReview>,
): Pick<ApplicationRecord, "review" | "plan"> => ({
  review,
  plan: {
    mode: plan.mode,
    projectId: plan.projectId,
    sourceRevisionId: plan.sourceRevisionId,
    destinationRevisionId: plan.destinationRevisionId,
    baseRevisionId: plan.baseRevisionId,
    destinationBranchId: plan.destinationBranchId,
    reason: plan.reason,
    actions: plan.actions,
    folderActions: plan.folderActions,
  },
});
async function putBack(
  f: Awaited<ReturnType<typeof renamed>>,
  operationId: string,
) {
  const state = await openExistingVault(f.vault);
  const result = await recoverApplication(
    f.vault,
    state.project.projectId,
    MAIN,
    operationId,
    { workingFolders: f.folders },
  );
  const [op] = branchApplications(await openExistingVault(f.vault), MAIN);
  return { ...result, status: op.status };
}

test("a Bring back that stopped at the other spelling can be put back", async () => {
  const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT");
  const clean = await inventory(f.main);
  const { plan, review } = await f.bringBack();
  // Files are written in plan order: the new spelling is attempted first.
  assert.equal(plan.actions[0].path, "Bracket.SLDPRT");
  const id = await unfinished(f, body(plan, review), [
    ["staged"],
    ["attempt", "Bracket.SLDPRT"],
  ]);
  assert.deepEqual(await putBack(f, id), {
    manualPaths: [],
    status: "recovered",
  });
  assert.equal(await inventory(f.main), clean);
});

test("a Bring back that stopped after removing the old spelling can be put back", async () => {
  for (const written of [false, true]) {
    const f = await renamed("BRACKET.SLDPRT", "bracket.sldprt");
    const clean = await inventory(f.main);
    const { plan, review } = await f.bringBack();
    assert.deepEqual(
      plan.actions.filter((a) => /bracket/i.test(a.path)).map((a) => a.path),
      ["bracket.sldprt", "BRACKET.SLDPRT"],
    );
    const id = await unfinished(f, body(plan, review), [
      ["staged"],
      ["attempt", "bracket.sldprt"],
      ["written", "bracket.sldprt"],
      ["attempt", "BRACKET.SLDPRT"],
    ]);
    await f.main.removeEntry(["bracket.sldprt"]);
    if (written) await write(f.main, "BRACKET.SLDPRT", "older bytes");
    assert.deepEqual(
      await putBack(f, id),
      { manualPaths: [], status: "recovered" },
      String(written),
    );
    assert.equal(await inventory(f.main), clean, String(written));
  }
});

test("a Discard that stopped at a folder spelled with other capitals can be put back", async () => {
  const f = await renamed("unrelated.txt", "Parts/Arm.prt");
  await replace(f.main, "Parts/Arm.prt", "parts/Arm.prt", "newer bytes");
  const clean = await inventory(f.main);
  const state = await openExistingVault(f.vault);
  const baseline = getBranchBaseline(state, MAIN)!;
  const scan = await scanForReplace(f.main, MAIN, baseline);
  const built = buildReplacePlan(state, scan, baseline.revisionId, [
    "Parts",
    "parts",
  ]);
  const choices = Object.fromEntries(
    [...built.actions, ...built.folderActions].map((action) => [
      action.path,
      { selected: true, decision: "use-source" as const },
    ]),
  );
  const id = await unfinished(
    f,
    {
      review: {
        mode: "discard",
        projectId: built.projectId,
        sourceRevisionId: built.sourceRevisionId,
        destinationBranchId: MAIN,
        expectedPlanHash: hashString("older"),
        choices,
        reason: built.reason,
      },
      plan: body(built as never, null as never).plan,
    },
    [["staged"], ["kept"], ["attempt", "Parts"]],
  );
  assert.deepEqual(await putBack(f, id), {
    manualPaths: [],
    status: "recovered",
  });
  assert.equal(await inventory(f.main), clean);
});

test("a half-finished capitals-only folder rename is put back in one go", async () => {
  // How far the older version got before it stopped, and what it left on disk.
  const stops: [string, string[], (main: InMemoryFileSystemAdapter) => Promise<unknown>][] = [
    [
      "old file and folder removed",
      ["parts/arm.prt", "parts"],
      (main) => main.removeEntry(["parts"], { recursive: true }),
    ],
    [
      "new folder made",
      ["parts/arm.prt", "parts", "Parts"],
      async (main) => {
        await main.removeEntry(["parts"], { recursive: true });
        await main.getDirectory(["Parts"], { create: true });
      },
    ],
    [
      "new file written",
      ["parts/arm.prt", "parts", "Parts", "Parts/arm.prt"],
      (main) => replace(main, "parts/arm.prt", "Parts/arm.prt", "older bytes"),
    ],
  ];
  for (const [label, attempted, leave] of stops) {
    const f = await renamed("Parts/arm.prt", "parts/arm.prt");
    const clean = await inventory(f.main);
    const { plan, review } = await f.bringBack();
    const id = await unfinished(f, body(plan, review), [
      ["staged"],
      ...attempted.map((path): [ApplicationEventKind, string] => ["attempt", path]),
    ]);
    await leave(f.main);
    assert.deepEqual(
      await putBack(f, id),
      { manualPaths: [], status: "recovered" },
      label,
    );
    assert.equal(await inventory(f.main), clean, label);
  }
});

test("a capitals-only name does not hide another collision", async () => {
  const vault = new InMemoryFileSystemAdapter("Vault"),
    main = new InMemoryFileSystemAdapter("Main");
  const folders: Record<string, FileSystemDirectoryAdapter> = { [MAIN]: main };
  await write(main, "a.txt", "one");
  await write(main, "Parts/keep.txt", "keep");
  await initializeProjectVault(main, vault, "Capitals");
  const first = await captureRevision(main, vault, {
    branchId: MAIN,
    summary: "First",
    notes,
    workingFolders: folders,
  });
  const created = await createDesignBranch({
    vaultDir: vault,
    destinationParent: new InMemoryFileSystemAdapter("Cases"),
    workingFolders: folders,
    sourceRevisionId: first.revision.manifest.revisionId,
    name: "Lighter",
    reason: "",
  });
  const dir = created.workingDir;
  await replace(dir, "a.txt", "A.txt", "two");
  await write(dir, "parts/new.txt", "new");
  await dir.removeEntry(["Parts"], { recursive: true }).catch(() => undefined);
  await write(dir, "parts/new.txt", "new");
  const saved = await captureRevision(dir, vault, {
    branchId: created.branch.branchId,
    summary: "Renames",
    notes,
    workingFolders: { ...folders, [created.branch.branchId]: dir },
  });
  const prepared = prepareApplyPreview(
    await openExistingVault(vault),
    saved.revision.manifest.revisionId,
    MAIN,
  );
  if (prepared.status !== "available") throw new Error(prepared.reason);
  // Take both spellings of a.txt and the new folder, but leave Parts in place.
  const choices = Object.fromEntries(
    prepared.context.rows
      .filter(
        (row) =>
          row.kind === "available" && row.path !== "Parts" && row.path !== "Parts/keep.txt",
      )
      .map((row) => [
        row.path,
        { selected: true, decision: "use-source" as const },
      ]),
  );
  const plan = buildApplyPreview(prepared.context, choices, "");
  assert.equal(plan.ready, false);
  assert.ok(plan.blockers.some((b) => b.includes("capital letters")));
  assert.ok(
    plan.collisions.some((c) => /parts/i.test(c)),
    plan.blockers.join(" | "),
  );
});

test("renaming as advised lets Discard and Get this version run", async () => {
  const discard = await renamed("unrelated.txt", "Parts/Arm.prt");
  await replace(discard.main, "Parts/Arm.prt", "parts/arm.prt", "edited");
  await replace(discard.main, "parts/arm.prt", "Parts/Arm.prt", "edited");
  const state = await openExistingVault(discard.vault);
  const latest = getBranchBaseline(state, MAIN)!;
  const undo = buildReplacePlan(
    state,
    await scanForReplace(discard.main, MAIN, latest),
    latest.revisionId,
    ["Parts/Arm.prt"],
  );
  assert.ok(undo.ready, undo.blockers.join(" "));

  const f = await renamed("Bracket.SLDPRT", "BRACKET.SLDPRT");
  await replace(f.main, "BRACKET.SLDPRT", "Bracket.SLDPRT", "newer bytes");
  const now = await openExistingVault(f.vault);
  const get = buildReplacePlan(
    now,
    await scanForReplace(f.main, MAIN, getBranchBaseline(now, MAIN)!),
    f.v1,
    ["Bracket.SLDPRT"],
    "restore-file",
  );
  assert.ok(get.ready, get.blockers.join(" "));
});
