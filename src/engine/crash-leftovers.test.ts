// A closed tab or a crashed browser can stop a write at any point. It leaves an
// empty file and a ".crswap" file beside it, and may leave one of cAdtree's own
// records empty. Put files back must still work, and may never remove or
// overwrite a byte without proof or a kept, verified copy.
import test from "node:test";
import assert from "node:assert/strict";
import {
  InMemoryFileSystemAdapter,
  type FileSystemDirectoryAdapter,
} from "./fs-adapter";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import { prepareApplyPreview, buildApplyPreview } from "./apply-preview";
import {
  abandonApplication,
  applicationReview,
  recoverApplication,
  replaceWorkingFiles,
  scanForReplace,
} from "./application-service";
import {
  appendApplicationEvent,
  applicationCaptureBlock,
  branchApplications,
  sealApplication,
  type ApplicationEventKind,
} from "./application-records";
import { buildReplacePlan, replacePlanHash } from "./apply-preview";
import { getBranchBaseline } from "./branch-state";
import { applyReviewed } from "./fixtures";
import { createDesignBranch } from "./branch-service";

const notes = { problem: "", modification: "Saved", observations: "" };
const MAIN = "branch-main";
const BIG = "0123456789".repeat(10_000);

/** Every file and folder, temporary files included. */
async function everything(
  dir: FileSystemDirectoryAdapter,
  prefix = "",
): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await dir.listEntries()) {
    const path = prefix + entry.name;
    if (entry.kind === "file")
      found[path] = await dir.readFileText([entry.name]);
    else {
      found[`${path}/`] = "";
      Object.assign(
        found,
        await everything(await dir.getDirectory([entry.name]), `${path}/`),
      );
    }
  }
  return found;
}
const write = (dir: FileSystemDirectoryAdapter, path: string, text: string) =>
  dir.writeFileText(path.split("/"), text);

/**
 * V2 is on disk. Bringing back V1 adds `big.bin` and `Parts/arm.txt`, removes
 * `extra.txt` and replaces `small.txt` and `z-last.txt`, in that order.
 */
async function fixture() {
  // Discard needs the vault inside its project folder.
  const folder = new InMemoryFileSystemAdapter("Project", null, {
    chunkSize: 997,
  });
  const vault = (await folder.getDirectory(["vault"], {
      create: true,
    })) as InMemoryFileSystemAdapter,
    main = new InMemoryFileSystemAdapter("Main", null, { chunkSize: 1009 });
  const workingFolders: Record<string, FileSystemDirectoryAdapter> = {
    [MAIN]: main,
  };
  await write(main, "big.bin", BIG);
  await write(main, "Parts/arm.txt", "arm");
  await write(main, "small.txt", "small one");
  await write(main, "z-last.txt", "last one");
  await initializeProjectVault(main, vault, "Crash");
  const save = async (summary: string) =>
    (
      await captureRevision(main, vault, {
        branchId: MAIN,
        summary,
        notes,
        workingFolders,
      })
    ).revision.manifest.revisionId;
  const v1 = await save("First");
  await main.removeEntry(["big.bin"]);
  await main.removeEntry(["Parts"], { recursive: true });
  await write(main, "extra.txt", "extra file");
  await write(main, "small.txt", "small two");
  await write(main, "z-last.txt", "last two");
  await save("Second");
  const before = await everything(main);
  const options = { workingFolders };

  const review = async () => {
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
    return applicationReview(plan, choices);
  };
  /** Runs `work` and stops it just before `path` in the working folder is written. */
  const stopAt = async (path: string, work: () => Promise<unknown>) => {
    main.setHooks({
      onBeforeWrite: (full) => {
        if (full.endsWith(path)) throw new Error("browser closed");
      },
    });
    await assert.rejects(work(), /browser closed/);
    main.setHooks({ onBeforeWrite: undefined });
  };
  const bringBackStoppedAt = async (path: string) => {
    const reviewed = await review();
    await stopAt(path, () => applyReviewed(vault, reviewed, options));
  };
  const operations = async () =>
    branchApplications(await openExistingVault(vault), MAIN);
  const operation = async () => (await operations()).at(-1)!;
  const putBack = async () => {
    const op = await operation();
    return recoverApplication(
      vault,
      op.record!.plan.projectId,
      MAIN,
      op.operationId,
      options,
    );
  };
  /** `extra` is what stays beside the restored files, swap files say. */
  const assertPutBack = async (
    label: string,
    extra: Record<string, string> = {},
    expected: Record<string, string> = before,
  ) => {
    const result = await putBack();
    assert.deepEqual(result.manualPaths, [], label);
    assert.equal((await operation()).status, "recovered", label);
    assert.deepEqual(await everything(main), { ...expected, ...extra }, label);
    return result;
  };
  const apply = async () => applyReviewed(vault, await review(), options);
  /** Discards every unsaved change, as the Discard all button does. */
  const discard = async () => {
    const state = await openExistingVault(vault);
    const baseline = getBranchBaseline(state, MAIN)!;
    const scan = await scanForReplace(main, MAIN, baseline);
    const paths = [
      ...scan.added.map((file) => file.path),
      ...scan.deleted.map((file) => file.path),
      ...scan.modified.map((file) => file.current.path),
    ];
    const plan = buildReplacePlan(state, scan, baseline.revisionId, paths);
    assert.ok(plan.ready, plan.blockers.join(" "));
    return replaceWorkingFiles(vault, folder, {
      mode: "discard",
      projectId: state.project.projectId,
      branchId: MAIN,
      targetRevisionId: baseline.revisionId,
      paths,
      expectedPlanHash: replacePlanHash(plan),
      workingFolders,
    });
  };
  const eventFolder = async (op: { relativePath: string }) =>
    vault.getDirectory([...op.relativePath.split("/"), "events"]);
  /** Cuts the records after the last `kind` one, and empties that one. */
  const emptyLast = async (kind: ApplicationEventKind, which = -1) => {
    const op = (await operations()).at(which)!;
    const at = op.events.map((e) => e.kind).lastIndexOf(kind);
    assert.ok(at >= 0, `no ${kind} record`);
    const dir = await eventFolder(op);
    const name = (n: number) => `${String(n).padStart(6, "0")}.json`;
    for (const entry of await dir.listEntries())
      if (entry.name > name(at + 1)) await dir.removeEntry([entry.name]);
    await dir.writeFileText([name(at + 1)], "");
  };
  const assertBlocked = async (label: string) =>
    assert.ok(
      applicationCaptureBlock(await openExistingVault(vault), MAIN),
      label,
    );
  return {
    save,
    apply,
    discard,
    eventFolder,
    emptyLast,
    assertBlocked,
    vault,
    main,
    options,
    before,
    review,
    stopAt,
    bringBackStoppedAt,
    operations,
    operation,
    putBack,
    assertPutBack,
  };
}

/** What the browser can leave at each step of creating `path` with `bytes`. */
const addSteps = (path: string, bytes: string): [string, [string, string][]][] => {
  const half = bytes.slice(0, Math.floor(bytes.length / 2));
  return [
    ["nothing on disk yet", []],
    ["empty file", [[path, ""]]],
    ["empty swap", [[path, ""], [`${path}.crswap`, ""]]],
    ["half a swap", [[path, ""], [`${path}.crswap`, half]]],
    ["full swap, not moved in", [[path, ""], [`${path}.crswap`, bytes]]],
    ["second swap", [[path, ""], [`${path}.crswap`, half], [`${path}.1.crswap`, ""]]],
    ["written, not recorded", [[path, bytes]]],
  ];
};

test("Put files back works after a stop at each step of adding a file", async () => {
  for (const [path, bytes] of [
    ["big.bin", BIG],
    ["Parts/arm.txt", "arm"],
  ])
    for (const [step, leftovers] of addSteps(path, bytes)) {
      const f = await fixture();
      await f.bringBackStoppedAt(path);
      for (const [file, text] of leftovers) await write(f.main, file, text);
      // Swap files are never removed, so their folder stays too.
      const swaps = leftovers.filter(([file]) => file.endsWith(".crswap"));
      const label = `${path}: ${step}`;
      const inFolder = swaps.length > 0 && path.startsWith("Parts/");
      const result = await f.assertPutBack(label, {
        ...Object.fromEntries(swaps),
        ...(inFolder ? { "Parts/": "" } : {}),
      });
      assert.deepEqual(
        result.swapFiles,
        swaps.length ? swaps.map(([file]) => file).sort() : undefined,
        label,
      );
      assert.deepEqual(
        result.keptFolders,
        inFolder ? ["Parts"] : undefined,
        label,
      );
      // The empty file goes only after a copy of it was kept.
      const empty = leftovers.some(([file, text]) => file === path && !text);
      assert.deepEqual(result.removedEmpty, empty ? [path] : undefined, label);
      const kept = Object.keys(await everything(f.vault)).filter((file) =>
        /\/unexpected\/.+\.bin$/.test(file),
      );
      assert.equal(kept.length, empty ? 1 : 0, label);
    }
});

test("The empty file stays when no copy of it can be kept", async () => {
  const f = await fixture();
  await f.bringBackStoppedAt("big.bin");
  await write(f.main, "big.bin", "");
  f.vault.setHooks({
    onBeforeWrite: (full) => {
      if (full.includes("/unexpected/")) throw new Error("disk says no");
    },
  });
  await assert.rejects(f.putBack(), /disk says no/);
  assert.equal((await everything(f.main))["big.bin"], "");
  assert.equal((await f.operation()).status, "unresolved");
});

test("Put files back never removes or reads a swap file", async () => {
  const f = await fixture();
  await f.bringBackStoppedAt("z-last.txt");
  const swaps = {
    "small.txt.1.crswap": "small o",
    "small.txt.2.crswap": "NOT-A-PREFIX",
    "small.txt.crswap": "",
  };
  for (const [file, text] of Object.entries(swaps))
    await write(f.main, file, text);
  // One a browser still holds, and cAdtree's staged copy of the new file gone:
  // neither matters, because a swap file is never opened.
  f.main.setHooks({
    onBeforeRead: (full) => {
      if (full.endsWith(".crswap")) throw new Error("EACCES: still locked");
    },
  });
  const op = await f.operation();
  await (
    await f.vault.getDirectory([...op.relativePath.split("/"), "source"])
  ).removeEntry(["000000.bin"]);
  const result = await f.putBack();
  f.main.setHooks({ onBeforeRead: undefined });
  assert.deepEqual(result.manualPaths, []);
  assert.deepEqual(result.swapFiles, Object.keys(swaps));
  assert.deepEqual(await everything(f.main), { ...f.before, ...swaps });
});

test("Put files back can itself be stopped and run again", async () => {
  const cases: [string, string, [string, string][]][] = [
    // A file the operation removed is being written again.
    ["removed file", "extra.txt", [["extra.txt", ""], ["extra.txt.crswap", "extr"]]],
    ["removed file, no swap yet", "extra.txt", [["extra.txt", ""]]],
    // A file the operation replaced is being written back.
    ["replaced file", "small.txt", [["small.txt.crswap", "small t"]]],
  ];
  for (const [label, path, leftovers] of cases) {
    const f = await fixture();
    await f.bringBackStoppedAt("z-last.txt");
    await f.stopAt(path, f.putBack);
    for (const [file, text] of leftovers) await write(f.main, file, text);
    await f.assertPutBack(
      label,
      Object.fromEntries(
        leftovers.filter(([file]) => file.endsWith(".crswap")),
      ),
    );
  }
});

test("An empty file is written over only when the records show it was missing", async () => {
  // Restored by an earlier try, then emptied by the user.
  let f = await fixture();
  await f.bringBackStoppedAt("z-last.txt");
  await f.stopAt("small.txt", f.putBack);
  await write(f.main, "extra.txt", "");
  assert.deepEqual((await f.putBack()).manualPaths, ["extra.txt"]);
  assert.equal((await everything(f.main))["extra.txt"], "");
  await f.main.removeEntry(["extra.txt"]);
  await f.assertPutBack("moved out");

  // Emptied while the try that was about to write it looked a second time: it
  // held the change's bytes then, so it was not missing.
  f = await fixture();
  await f.bringBackStoppedAt("z-last.txt");
  f.vault.setHooks({
    onAfterWrite: async (full) => {
      if (!full.includes("/events/")) return;
      const text = await f.vault.readFileText(full.split("/vault/")[1].split("/"));
      if (!/"recovery-attempt",\s+"path": "small\.txt"/.test(text)) return;
      f.vault.setHooks({ onAfterWrite: undefined });
      await write(f.main, "small.txt", "");
    },
  });
  assert.deepEqual((await f.putBack()).manualPaths, ["small.txt"]);
  assert.deepEqual((await f.putBack()).manualPaths, ["small.txt"]);
  assert.equal((await everything(f.main))["small.txt"], "");

  // A record from before this proof was noted proves nothing.
  f = await fixture();
  await f.bringBackStoppedAt("z-last.txt");
  await f.stopAt("extra.txt", f.putBack);
  const op = await f.operation();
  const { missing, checksum, ...older } = op.events.at(-1)!;
  assert.equal(missing, true);
  assert.ok(checksum);
  await (await f.eventFolder(op)).writeFileText(
    [`${String(older.sequence).padStart(6, "0")}.json`],
    JSON.stringify(sealApplication(older), null, 2),
  );
  await write(f.main, "extra.txt", "");
  assert.deepEqual((await f.putBack()).manualPaths, ["extra.txt"]);
  assert.equal((await everything(f.main))["extra.txt"], "");
});

test("Put files back keeps what the records do not prove is cAdtree's", async () => {
  // A swap file holding other bytes stays as it is.
  let f = await fixture();
  await f.bringBackStoppedAt("big.bin");
  await write(f.main, "big.bin", "");
  await write(f.main, "big.bin.crswap", "someone else's bytes");
  assert.deepEqual((await f.putBack()).manualPaths, []);
  assert.deepEqual(await everything(f.main), {
    ...f.before,
    "big.bin.crswap": "someone else's bytes",
  });
  assert.equal((await f.operation()).status, "recovered");

  // A file emptied after the operation had finished writing it.
  f = await fixture();
  await f.bringBackStoppedAt("small.txt");
  await write(f.main, "big.bin", "");
  assert.deepEqual((await f.putBack()).manualPaths, ["big.bin"]);
  assert.equal((await everything(f.main))["big.bin"], "");
  assert.equal((await f.operation()).status, "unresolved");

  // An empty file and a swap file where the operation never started writing.
  f = await fixture();
  await f.bringBackStoppedAt("big.bin");
  await write(f.main, "Parts/arm.txt", "");
  await write(f.main, "z-last.txt.crswap", "last");
  assert.deepEqual((await f.putBack()).manualPaths, ["Parts/arm.txt"]);
  const kept = await everything(f.main);
  assert.equal(kept["Parts/arm.txt"], "");
  assert.equal(kept["z-last.txt.crswap"], "last");
});

test("Moving a changed file out of the folder always lets Put files back finish", async () => {
  for (const path of ["big.bin", "extra.txt", "small.txt", "z-last.txt"]) {
    const f = await fixture();
    await f.bringBackStoppedAt("z-last.txt");
    // Changed by hand while the case was blocked: it stays as it is.
    await write(f.main, path, "new work");
    assert.deepEqual((await f.putBack()).manualPaths, [path], path);
    assert.equal((await everything(f.main))[path], "new work", path);
    await f.main.removeEntry([path]);
    await f.assertPutBack(path);
  }
});

test("Put files back returns a file or folder that went missing", async () => {
  // Never reached by the operation: moved out by hand afterwards.
  let f = await fixture();
  await f.bringBackStoppedAt("big.bin");
  await f.main.removeEntry(["z-last.txt"]);
  await f.assertPutBack("untouched file");

  // Stopped again while the missing file was being written.
  f = await fixture();
  await f.bringBackStoppedAt("big.bin");
  await f.main.removeEntry(["z-last.txt"]);
  await f.stopAt("z-last.txt", f.putBack);
  await write(f.main, "z-last.txt", "");
  await write(f.main, "z-last.txt.crswap", "last t");
  await f.assertPutBack("stopped while writing it", {
    "z-last.txt.crswap": "last t",
  });
});

test("A change that stopped before writing anything needs nothing put back", async () => {
  const f = await fixture();
  const reviewed = await f.review();
  // Stopped while the backup copies were still being made.
  f.vault.setHooks({
    onBeforeWrite: (full) => {
      if (full.includes("/before/")) throw new Error("browser closed");
    },
  });
  await assert.rejects(
    applyReviewed(f.vault, reviewed, f.options),
    /browser closed/,
  );
  f.vault.setHooks({ onBeforeWrite: undefined });
  // Whatever happened to the folder since then is the user's own.
  await write(f.main, "small.txt", "new work");
  await f.main.removeEntry(["z-last.txt"]);
  const left = await everything(f.main);
  assert.deepEqual(await f.putBack(), { manualPaths: [], nothingWritten: true });
  assert.equal((await f.operation()).status, "recovered");
  assert.deepEqual(await everything(f.main), left);
});

test("A stop between making an operation's folder and its plan leaves nothing to undo", async () => {
  const f = await fixture();
  const reviewed = await f.review();
  f.vault.setHooks({
    onBeforeWrite: (full) => {
      if (full.endsWith("/plan.json")) throw new Error("browser closed");
    },
  });
  await assert.rejects(
    applyReviewed(f.vault, reviewed, f.options),
    /browser closed/,
  );
  f.vault.setHooks({ onBeforeWrite: undefined });
  // The folder is there, completely empty, and the case's files are untouched.
  const folders = await f.vault.getDirectory(["applications", MAIN]);
  const [folder] = await folders.listEntries();
  assert.deepEqual(
    await (await folders.getDirectory([folder.name])).listEntries(),
    [],
  );
  assert.deepEqual(await everything(f.main), f.before);
  assert.deepEqual(await f.operations(), []);
  assert.equal((await f.apply()).status, "applied");
});

test("A record the browser left empty does not block the case", async () => {
  // Stopped while the next record was being written.
  let f = await fixture();
  await f.bringBackStoppedAt("big.bin");
  let op = await f.operation();
  const events = [...op.relativePath.split("/"), "events"];
  const next = `${String(op.events.length + 1).padStart(6, "0")}.json`;
  await f.vault.writeFileText([...events, next], "");
  await f.vault.writeFileText([...events, `${next}.crswap`], '{"schemaVer');
  op = await f.operation();
  assert.equal(op.status, "unresolved", op.error);
  await f.assertPutBack("empty record");
  // The empty record is kept, and the case works again.
  assert.equal(await f.vault.readFileText([...events, next]), "");
  assert.equal(
    (await applyReviewed(f.vault, await f.review(), f.options)).status,
    "applied",
  );

  // Stopped before the plan was complete: nothing was written yet.
  for (const files of [[], ["plan.json"], ["plan.json", "plan.json.crswap"]]) {
    f = await fixture();
    const folder = ["applications", MAIN, "20261222-000000"];
    await f.vault.getDirectory(folder, { create: true });
    for (const name of files)
      await f.vault.writeFileText(
        [...folder, name],
        name === "plan.json" ? "" : "{",
      );
    assert.deepEqual(await f.operations(), [], files.join());
    assert.equal(
      (await applyReviewed(f.vault, await f.review(), f.options)).status,
      "applied",
    );
  }
});

test("A blocked case can be left through a new design case that saves normally", async () => {
  for (const status of ["unresolved", "unavailable"]) {
    const f = await fixture();
    await f.bringBackStoppedAt("small.txt");
    if (status === "unavailable") {
      const op = await f.operation();
      await f.vault.writeFileText(
        [...op.relativePath.split("/"), "events", "000002.json"],
        "",
      );
    }
    assert.equal((await f.operation()).status, status);
    const left = await everything(f.main);
    const created = await createDesignBranch({
      vaultDir: f.vault,
      destinationParent: new InMemoryFileSystemAdapter("Cases"),
      workingFolders: f.options.workingFolders,
      sourceRevisionId: (await openExistingVault(f.vault)).branchHeads[MAIN]!,
      name: "Way out",
      reason: "",
    });
    const id = created.branch.branchId;
    await write(created.workingDir, "small.txt", "new work");
    await captureRevision(created.workingDir, f.vault, {
      branchId: id,
      summary: "Carried on",
      notes,
      workingFolders: {
        ...f.options.workingFolders,
        [id]: created.workingDir,
      },
    });
    assert.deepEqual(await everything(f.main), left, status);
  }
});

test("A record that lost its content later is still refused", async () => {
  const f = await fixture();
  await f.bringBackStoppedAt("small.txt");
  const op = await f.operation();
  await f.vault.writeFileText(
    [...op.relativePath.split("/"), "events", "000002.json"],
    "",
  );
  assert.equal((await f.operation()).status, "unavailable");
});

const FORWARD = ["staged", "attempt", "written", "applied"] as const;

test("An empty last record always leaves the change unfinished, and it can be put back", async () => {
  for (const kind of FORWARD) {
    const f = await fixture();
    await f.apply();
    await f.emptyLast(kind);
    const op = await f.operation();
    assert.equal(op.status, "unresolved", `${kind}: ${op.error}`);
    await f.assertBlocked(kind);
    assert.equal((await f.assertPutBack(kind)).nothingWritten, undefined, kind);
    // Once put back, the case works again.
    assert.equal((await f.apply()).status, "applied", kind);
  }
});

test("Putting back after an empty last record survives a second stop", async () => {
  for (const kind of FORWARD)
    for (const emptied of [false, true]) {
      const label = `${kind}, ${emptied ? "record" : "file"}`;
      const f = await fixture();
      await f.apply();
      await f.emptyLast(kind);
      await f.stopAt("small.txt", f.putBack);
      if (emptied) await f.emptyLast("recovery-attempt");
      assert.equal((await f.operation()).status, "unresolved", label);
      await f.assertPutBack(label);
    }
});

test("An empty recovery record leaves the change unfinished too", async () => {
  for (const [kind, stopped] of [
    ["recovery-start", false],
    ["recovery-start", true],
    ["recovery-attempt", false],
    ["recovery-attempt", true],
    ["recovered", false],
  ] as const) {
    const label = `${kind}${stopped ? ", stopped before" : ""}`;
    const f = await fixture();
    await f.bringBackStoppedAt("z-last.txt");
    if (stopped) await f.stopAt("small.txt", f.putBack);
    else await f.assertPutBack(label);
    await f.emptyLast(kind);
    assert.equal((await f.operation()).status, "unresolved", label);
    await f.assertBlocked(label);
    await f.assertPutBack(label);
  }
});

test("An emptied save or Don't save it record can still be put back", async () => {
  // The save stopped before the version was published.
  let f = await fixture();
  await f.apply();
  f.vault.setHooks({
    onBeforeWrite: (full) => {
      if (full.includes("/completed/")) throw new Error("browser closed");
    },
  });
  await assert.rejects(f.save("Third"), /browser closed/);
  f.vault.setHooks({ onBeforeWrite: undefined });
  await f.emptyLast("capture");
  assert.equal((await f.operation()).status, "unresolved");
  await f.assertPutBack("capture");

  f = await fixture();
  await f.apply();
  const op = await f.operation();
  const project = op.record!.plan.projectId;
  await abandonApplication(f.vault, project, MAIN, op.operationId);
  await f.emptyLast("abandoned");
  assert.equal((await f.operation()).status, "unresolved");
  await f.assertPutBack("abandoned");
});

test("An emptied record of a Discard can be put back to the unsaved changes", async () => {
  for (const kind of ["kept", "attempt", "written", "applied"] as const) {
    const f = await fixture();
    await write(f.main, "small.txt", "unsaved edit");
    await write(f.main, "New/file.txt", "unsaved new file");
    await f.main.removeEntry(["z-last.txt"]);
    const unsaved = await everything(f.main);
    await f.discard();
    await f.emptyLast(kind);
    const op = await f.operation();
    assert.equal(op.status, "unresolved", `${kind}: ${op.error}`);
    await f.assertPutBack(kind, {}, unsaved);
  }
});

test("A change with an empty record is left alone once something came after it", async () => {
  const refused = async (
    f: Awaited<ReturnType<typeof fixture>>,
    label: string,
    operationId?: string,
  ) => {
    const all = await f.operations();
    const op = operationId
      ? all.find((o) => o.operationId === operationId)!
      : all.at(-1)!;
    assert.equal(op.status, "unavailable", `${label}: ${op.status}`);
    assert.ok(op.error, label);
    await f.assertBlocked(label);
    const left = await everything(f.main);
    const state = await openExistingVault(f.vault);
    await assert.rejects(
      recoverApplication(
        f.vault,
        state.project.projectId,
        MAIN,
        op.operationId,
        f.options,
      ),
      /recovered/,
      label,
    );
    assert.deepEqual(await everything(f.main), left, label);
  };

  // A version was saved after it.
  let f = await fixture();
  await f.apply();
  await f.save("Third");
  await f.emptyLast("capture");
  await refused(f, "saved");

  f = await fixture();
  await f.apply();
  const op = await f.operation();
  const project = op.record!.plan.projectId;
  await abandonApplication(f.vault, project, MAIN, op.operationId);
  await f.save("Third");
  await f.emptyLast("abandoned");
  await refused(f, "left unsaved, then saved");

  // A later change was made.
  f = await fixture();
  await write(f.main, "small.txt", "first edit");
  await f.discard();
  await new Promise((resolve) => setTimeout(resolve, 5));
  await write(f.main, "small.txt", "second edit");
  await f.discard();
  const [first, second] = [...(await f.operations())].sort((a, b) =>
    a.record!.createdAt.localeCompare(b.record!.createdAt),
  );
  const order = (await f.operations()).map((o) => o.operationId);
  await f.emptyLast("applied", order.indexOf(first.operationId));
  await refused(f, "a later Discard", first.operationId);
  assert.equal(
    (await f.operations()).find((o) => o.operationId === second.operationId)!
      .status,
    "done",
  );
});

test("After an empty record only putting back can follow", async () => {
  const f = await fixture();
  await f.bringBackStoppedAt("small.txt");
  let op = await f.operation();
  const next = `${String(op.events.length + 1).padStart(6, "0")}.json`;
  await (await f.eventFolder(op)).writeFileText([next], "");
  op = await f.operation();
  await appendApplicationEvent(f.vault, op, {
    kind: "written",
    path: "small.txt",
  });
  assert.equal((await f.operation()).status, "unavailable");
});

test("An empty record is never read as nothing having been written", async () => {
  const f = await fixture();
  await f.bringBackStoppedAt("big.bin");
  await write(f.main, "big.bin", "PARTIAL-CORRUPT-DATA");
  await f.emptyLast("attempt");
  assert.equal((await f.operation()).status, "unresolved");
  const result = await f.putBack();
  assert.equal(result.nothingWritten, undefined);
  assert.deepEqual(result.manualPaths, ["big.bin"]);
  assert.equal((await everything(f.main))["big.bin"], "PARTIAL-CORRUPT-DATA");
  await f.assertBlocked("partial file");
  await f.main.removeEntry(["big.bin"]);
  await f.assertPutBack("moved out");
});

/**
 * Stops `work` at its `at`th change to the case folder (a file written, a file
 * or folder removed, a folder made), just before or just after it. True when it
 * stopped, false when `work` has fewer changes.
 */
async function stopAtChange(
  main: InMemoryFileSystemAdapter,
  at: number,
  after: boolean,
  work: () => Promise<unknown>,
) {
  let count = 0;
  let stopped = false;
  const stop = () => {
    stopped = true;
    throw new Error("browser closed");
  };
  const change = async <T>(apply: () => Promise<T>) => {
    const here = count++ === at;
    if (here && !after) stop();
    const result = await apply();
    if (here) stop();
    return result;
  };
  const remove = main.removeEntry.bind(main);
  const folder = main.getDirectory.bind(main);
  main.removeEntry = (segments, options) =>
    change(() => remove(segments, options));
  main.getDirectory = async (segments, options) => {
    if (!options?.create) return folder(segments, options);
    try {
      return await folder(segments);
    } catch {
      return change(() => folder(segments, options));
    }
  };
  let writing = -1;
  main.setHooks({
    onBeforeWrite: () => {
      writing = count++;
      if (writing === at && !after) stop();
    },
    onAfterWrite: () => {
      if (writing === at && after) stop();
    },
  });
  try {
    await work();
  } catch (error) {
    if (!stopped) throw error;
  } finally {
    main.removeEntry = remove;
    main.getDirectory = folder;
    main.setHooks({ onBeforeWrite: undefined, onAfterWrite: undefined });
  }
  return stopped;
}

test("A stop at any change to the case folder can be put back, also when putting back stops", async () => {
  /** Bringing back V1 also removes and makes folders, empty ones included. */
  const folders = async () => {
    const f = await fixture();
    await write(f.main, "Old/inner/note.txt", "note");
    await f.main.getDirectory(["Old", "blank"], { create: true });
    await f.save("Third");
    return { f, start: await everything(f.main), reviewed: await f.review() };
  };
  const run = async (at: number, after: boolean) => {
    const { f, start, reviewed } = await folders();
    const stopped = await stopAtChange(f.main, at, after, () =>
      applyReviewed(f.vault, reviewed, f.options),
    );
    return { f, start, stopped };
  };
  let steps = 0;
  for (const after of [false, true]) {
    for (let at = 0; ; at++) {
      const { f, start, stopped } = await run(at, after);
      if (!stopped) break;
      await f.assertPutBack(`change ${at}, after ${after}`, {}, start);
      steps++;
    }
  }
  assert.ok(steps >= 16, `only ${steps} steps`);

  // Stop at the last change of all, then at every change of putting back.
  const last = steps / 2 - 1;
  let again = 0;
  for (const after of [false, true]) {
    for (let at = 0; ; at++) {
      const { f, start } = await run(last, true);
      if (!(await stopAtChange(f.main, at, after, f.putBack))) break;
      await f.assertPutBack(`recovery change ${at}, after ${after}`, {}, start);
      again++;
    }
  }
  assert.ok(again >= 16, `only ${again} recovery steps`);
});
