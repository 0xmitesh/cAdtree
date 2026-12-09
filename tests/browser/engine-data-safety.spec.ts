import { expect, test } from "@playwright/test";

// Real Chromium OPFS tests for engine data safety (C1 interrupted managed import + retry,
// and C2 interrupted canonical object 0-byte leftover quarantined and replaced on retry).
test("real OPFS: retrying an interrupted managed project import opens cleanly without duplicate lockout (C1)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  await page.evaluate(async () => {
    const mod = (p: string) => p;
    const storage = await navigator.storage.getDirectory();
    const sandbox = await storage.getDirectoryHandle(`c1-opfs-${crypto.randomUUID()}`, { create: true });
    const homeHandle = await sandbox.getDirectoryHandle("Cadtree", { create: true });
    const sourceWorkspaceHandle = await sandbox.getDirectoryHandle("SourceWorkspace", { create: true });

    const { RealFileSystemAdapter } = await import(/* @vite-ignore */ mod("/src/engine/fs-adapter.ts"));
    const { createHome, createHomeWorkspace } = await import(/* @vite-ignore */ mod("/src/engine/home-service.ts"));
    const { createWorkspace, createProject, importProject } = await import(/* @vite-ignore */ mod("/src/engine/workspace-service.ts"));
    const { captureRevision } = await import(/* @vite-ignore */ mod("/src/engine/revision-service.ts"));

    const home = new RealFileSystemAdapter(homeHandle);
    await createHome(home);
    const { workspace } = await createHomeWorkspace(home, "Target");

    const sourceWs = new RealFileSystemAdapter(sourceWorkspaceHandle);
    await createWorkspace(sourceWs, "Source");
    const srcProject = await createProject(sourceWs, "Gripper");
    await srcProject.workingFolders["branch-main"]!.writeFileText(["Part.SLDPRT"], "v1 bytes");
    await captureRevision(srcProject.workingFolders["branch-main"]!, srcProject.vaultDir, {
      branchId: "branch-main",
      summary: "Baseline",
      notes: { problem: "", modification: "", observations: "" },
      workingFolders: srcProject.workingFolders,
    });

    const sourceProjectHandle = await (
      await sourceWorkspaceHandle.getDirectoryHandle("projects")
    ).getDirectoryHandle("Gripper");
    const sourceProjectAdapter = new RealFileSystemAdapter(sourceProjectHandle);

    // Interrupt managed import after .cadtree/project.json is written, before .cadtree/ready.json.
    const controller = new AbortController();
    try {
      await importProject(workspace.root, sourceProjectAdapter, "ignored", {
        signal: controller.signal,
        onProgress: (p: { message?: string }) => {
          if (p.message === "Finishing the project copy…") controller.abort();
        },
      });
    } catch {
      // Expected AbortError
    }

    Object.assign(window, {
      __c1Home: homeHandle,
      __c1Source: sourceProjectHandle,
      showDirectoryPicker: async () => homeHandle,
    });
  });

  await page.getByRole("button", { name: "Open my Cadtree home" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await page.getByRole("textbox", { name: "Cadtree home folder address" }).fill("D:\\Cadtree");
  await page.getByRole("button", { name: "Complete setup", exact: true }).click();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect(page.getByRole("heading", { name: "Target." })).toBeVisible();

  // First card is the unfinished interrupted attempt.
  await expect(page.getByText(/Unfinished copy/)).toBeVisible();

  // Retry importing the managed project through the UI.
  await page.evaluate(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => (window as unknown as { __c1Source: FileSystemDirectoryHandle }).__c1Source,
    });
  });
  await page.getByRole("button", { name: "Import existing project" }).click();
  await page.getByRole("button", { name: "Choose project folder" }).click();
  await expect(page.getByRole("heading", { name: "History." })).toBeVisible({ timeout: 30_000 });

  // Return to the workspace page: the retried copy stays Ready with an Open project button, not duplicate.
  await page.getByRole("navigation").getByRole("button", { name: "My workspaces" }).click();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await expect(page.getByText(/Unfinished copy/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Open project" })).toBeVisible();
  await expect(page.getByText(/copies of the same project/)).toHaveCount(0);

  await page.getByRole("button", { name: "Open project" }).click();
  await expect(page.getByRole("heading", { name: "History." })).toBeVisible();
  expect(errors).toEqual([]);
});

test("real OPFS: 0-byte canonical object leftover is quarantined and replaced when saving a version (C2)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  const info = await page.evaluate(async () => {
    const mod = (p: string) => p;
    const storage = await navigator.storage.getDirectory();
    const sandbox = await storage.getDirectoryHandle(`c2-opfs-${crypto.randomUUID()}`, { create: true });
    const homeHandle = await sandbox.getDirectoryHandle("Cadtree", { create: true });

    const { RealFileSystemAdapter } = await import(/* @vite-ignore */ mod("/src/engine/fs-adapter.ts"));
    const { createHome, createHomeWorkspace } = await import(/* @vite-ignore */ mod("/src/engine/home-service.ts"));
    const { createProject } = await import(/* @vite-ignore */ mod("/src/engine/workspace-service.ts"));
    const { hashString } = await import(/* @vite-ignore */ mod("/src/engine/hash.ts"));
    const { getObjectPathSegments } = await import(/* @vite-ignore */ mod("/src/engine/object-store.ts"));

    const home = new RealFileSystemAdapter(homeHandle);
    await createHome(home);
    const { workspace } = await createHomeWorkspace(home, "Designs");
    const project = await createProject(workspace.root, "Bracket");
    const content = "real-opfs-bracket-part";
    await project.workingFolders["branch-main"]!.writeFileText(["Bracket.SLDPRT"], content);

    // Simulate Chromium getFileHandle(..., { create: true }) leaving a 0-byte .bin before close().
    const sha = hashString(content);
    const segs = getObjectPathSegments(sha);
    await project.vaultDir.writeFileBytes(segs, new Uint8Array(0));

    Object.assign(window, {
      __c2Home: homeHandle,
      showDirectoryPicker: async () => homeHandle,
    });
    return { sha, containerPath: project.record.containerPath };
  });

  await page.getByRole("button", { name: "Open my Cadtree home" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await page.getByRole("textbox", { name: "Cadtree home folder address" }).fill("D:\\Cadtree");
  await page.getByRole("button", { name: "Complete setup", exact: true }).click();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await page.getByRole("button", { name: "Open project" }).click();

  await expect(page.getByText("Bracket.SLDPRT")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("textbox", { name: /What changed/ }).fill("Initial bracket");
  await page.getByRole("button", { name: "Save version" }).click();

  await expect(page.getByText(/Saved V1 on this case/)).toBeVisible({ timeout: 30_000 });
  // The save tells the user a damaged copy was set aside (and that nothing was lost).
  await expect(
    page.getByText(/A damaged copy of a file was set aside in the saved versions folder\. Nothing was lost\./),
  ).toBeVisible();

  const verified = await page.evaluate(async ({ sha, containerPath }) => {
    const mod = (p: string) => p;
    const homeHandle = (window as unknown as { __c2Home: FileSystemDirectoryHandle }).__c2Home;
    const { RealFileSystemAdapter } = await import(/* @vite-ignore */ mod("/src/engine/fs-adapter.ts"));
    const { getObjectPathSegments, getQuarantineObjectPathSegments, verifyStoredObject } = await import(
      /* @vite-ignore */ mod("/src/engine/object-store.ts")
    );
    const { openWorkspace } = await import(/* @vite-ignore */ mod("/src/engine/workspace-service.ts"));

    const ws = (await openWorkspace(
      new RealFileSystemAdapter(await homeHandle.getDirectoryHandle("Designs")),
    )).projects.find((p: { containerPath: string }) => p.containerPath === containerPath)!.project!;
    const objValid = await verifyStoredObject(ws.vaultDir, sha, "real-opfs-bracket-part".length);
    const quarantinedBytes = await ws.vaultDir.readFileBytes(getQuarantineObjectPathSegments(sha, 1));
    const hasObject = await ws.vaultDir.hasFile(getObjectPathSegments(sha));
    return { valid: objValid.valid, hasObject, quarantinedLen: quarantinedBytes.byteLength };
  }, info);

  expect(verified).toEqual({ valid: true, hasObject: true, quarantinedLen: 0 });
  expect(errors).toEqual([]);
});

test("real OPFS: adding a reference quarantines an unreferenced broken object and shows the notice", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.goto("/");
  const refContent = "real-opfs-reference-spec";
  const info = await page.evaluate(async (content) => {
    const mod = (p: string) => p;
    const storage = await navigator.storage.getDirectory();
    const sandbox = await storage.getDirectoryHandle(`ref-q-opfs-${crypto.randomUUID()}`, { create: true });
    const homeHandle = await sandbox.getDirectoryHandle("Cadtree", { create: true });

    const { RealFileSystemAdapter } = await import(/* @vite-ignore */ mod("/src/engine/fs-adapter.ts"));
    const { createHome, createHomeWorkspace } = await import(/* @vite-ignore */ mod("/src/engine/home-service.ts"));
    const { createProject } = await import(/* @vite-ignore */ mod("/src/engine/workspace-service.ts"));
    const { hashString } = await import(/* @vite-ignore */ mod("/src/engine/hash.ts"));
    const { getObjectPathSegments } = await import(/* @vite-ignore */ mod("/src/engine/object-store.ts"));

    const home = new RealFileSystemAdapter(homeHandle);
    await createHome(home);
    const { workspace } = await createHomeWorkspace(home, "Designs");
    const project = await createProject(workspace.root, "Bracket");

    // Plant an unreferenced broken object at the reference content's canonical path.
    const sha = hashString(content);
    await project.vaultDir.writeFileBytes(getObjectPathSegments(sha), new Uint8Array([1, 2, 3]));

    Object.assign(window, {
      __refQHome: homeHandle,
      showDirectoryPicker: async () => homeHandle,
    });
    return { sha, containerPath: project.record.containerPath };
  }, refContent);

  await page.getByRole("button", { name: "Open my Cadtree home" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await page.getByRole("textbox", { name: "Cadtree home folder address" }).fill("D:\\Cadtree");
  await page.getByRole("button", { name: "Complete setup", exact: true }).click();
  await page.getByRole("button", { name: "Open workspace" }).click();
  await page.getByRole("button", { name: "Open project" }).click();
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "false");

  await page.getByRole("navigation").getByRole("button", { name: "References", exact: true }).click();
  const view = page.locator(".references-page");
  await view.getByRole("button", { name: "Add reference…", exact: true }).click();
  await view.getByLabel("Reference files", { exact: true }).setInputFiles({
    name: "Spec.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(refContent),
  });
  await view.getByRole("button", { name: "Add", exact: true }).click();

  await expect(
    page.getByText(/Added 1 reference to the project\. It is included whenever you save a version\./),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByText(/A damaged copy of a file was set aside in the saved versions folder\. Nothing was lost\./),
  ).toBeVisible();

  const verified = await page.evaluate(
    async ({ sha, containerPath, contentLen }) => {
      const mod = (p: string) => p;
      const homeHandle = (window as unknown as { __refQHome: FileSystemDirectoryHandle }).__refQHome;
      const { RealFileSystemAdapter } = await import(/* @vite-ignore */ mod("/src/engine/fs-adapter.ts"));
      const { getObjectPathSegments, getQuarantineObjectPathSegments, verifyStoredObject } = await import(
        /* @vite-ignore */ mod("/src/engine/object-store.ts")
      );
      const { openWorkspace } = await import(/* @vite-ignore */ mod("/src/engine/workspace-service.ts"));

      const ws = (
        await openWorkspace(new RealFileSystemAdapter(await homeHandle.getDirectoryHandle("Designs")))
      ).projects.find((p: { containerPath: string }) => p.containerPath === containerPath)!.project!;
      const objValid = await verifyStoredObject(ws.vaultDir, sha, contentLen);
      const quarantinedBytes = await ws.vaultDir.readFileBytes(getQuarantineObjectPathSegments(sha, 1));
      const hasObject = await ws.vaultDir.hasFile(getObjectPathSegments(sha));
      return { valid: objValid.valid, hasObject, quarantinedLen: quarantinedBytes.byteLength };
    },
    { ...info, contentLen: refContent.length },
  );

  expect(verified).toEqual({ valid: true, hasObject: true, quarantinedLen: 3 });
  expect(errors).toEqual([]);
});
