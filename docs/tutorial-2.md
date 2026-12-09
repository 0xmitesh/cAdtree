# Tutorial 2: Save your first version

The text and picture list live in `src/tutorials/save-first-revision.ts`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **File saves and versions** - Keep saving as usual in the app you use. Save a version in cAdtree when the work reaches a state worth keeping. (1 picture: drawn diagram)
2. **Find your Main folder** - Copy the Main folder path and open it on your computer. Your files go there. (3 pictures: real app capture, drawn Windows picture)
3. **Add or change your files** - Put files in the Main folder, or edit the ones there, and save them in your app. (1 picture: drawn diagram)
4. **Review the changes** - Open Changes. cAdtree checks the folder when you come back to it. (1 picture: real app capture)
5. **Say what changed** - Fill in What changed. It is the one required line. (2 pictures: real app capture)
6. **Save the version** - Click Save version. Your first version is V1. (2 pictures: real app capture)
7. **Keep reference files** - Attach the drawings, calculations or messages that explain a version. (1 picture: real app capture)

## Pictures

Pictures are in `public/tutorials/`. Real app captures use synthetic sample files on disposable in-memory folders; they are not valid CAD documents.

- Regenerate the app captures: `npm run build`, then `node tests/tutorial-capture.cjs`.
- Check every pane at desktop and phone widths: `node tests/tutorial-check.cjs`.
- Drawn pictures and diagrams are edited by hand.
