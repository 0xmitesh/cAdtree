// A closed tab or a crashed browser can stop a write at any point. It leaves an
// empty file and a ".crswap" file beside it, and may leave one of cAdtree's own
// records empty. Put files back must still work, and may remove only what the
// operation's records prove is its own.
import test from "node:test";
import assert from "node:assert/strict";
import {
  InMemoryFileSystemAdapter,
  type FileSystemDirectoryAdapter,
} from "./fs-adapter";
import { initializeProjectVault, openExistingVault } from "./vault-service";
import { captureRevision } from "./revision-service";
import { prepareApplyPreview, buildApplyPreview } from "./apply-preview";
import { applicationReview, recoverApplication } from "./application-service";
import { branchApplications } from "./application-records";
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
  const vault = new InMemoryFileSystemAdapter("Vault", null, {
      chunkSize: 997,
    }),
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
  const assertPutBack = async (label: string) => {
    assert.deepEqual((await putBack()).manualPaths, [], label);
    assert.equal((await operation()).status, "recovered", label);
    assert.deepEqual(await everything(main), before, label);
  };
  return {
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
      await f.assertPutBack(`${path}: ${step}`);
    }
});

test("Put files back removes the swap file of a stopped replacement", async () => {
  const f = await fixture();
  await f.bringBackStoppedAt("small.txt");
  await write(f.main, "small.txt.crswap", "small o");
  await f.assertPutBack("replacement");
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
    await f.assertPutBack(label);
  }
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
  await f.assertPutBack("stopped while writing it");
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
