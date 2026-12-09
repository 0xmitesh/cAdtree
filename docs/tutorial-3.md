# Tutorial 3: Bring existing work into cAdtree

The text and picture list live in `src/tutorials/bring-existing-work.ts`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **Create or import?** - Create starts new work. Import copies existing work into your cAdtree home. (1 picture: drawn diagram)
2. **Import an existing workspace** - In My workspaces, open Home options and choose Import existing workspace. (3 pictures: real app capture, drawn Windows picture)
3. **What happens to the workspace?** - cAdtree makes a checked copy inside cAdtree home. The original stays unchanged. (1 picture: drawn diagram)
4. **Import an existing project** - Inside a workspace, choose Import existing project. (3 pictures: real app capture, drawn Windows picture)
5. **Your files and cAdtree's copy** - For an ordinary folder, cAdtree copies your files into the new project's Main folder (working/main). (1 picture: drawn diagram)
6. **Copy the Main folder path now** - The imported project opens. Copy its Main folder path so you can find the files you will edit. (2 pictures: real app capture)

## Pictures

Pictures are in `public/tutorials/`. Real app captures use synthetic sample files on disposable in-memory folders; they are not valid CAD documents.

- Regenerate the app captures: `npm run build`, then `node tests/tutorial-capture.cjs`.
- Check every pane at desktop and phone widths: `node tests/tutorial-check.cjs`.
- Drawn pictures and diagrams are edited by hand.
