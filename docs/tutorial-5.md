# Tutorial 5: Compare, copy and bring back

The text and picture list live in `src/tutorials/compare-apply-recover.ts`. That file is the source of truth; this page is an overview.

The tutorial is read-only. Its controls only browse tutorial content.

## Steps

1. **Compare before deciding** - Before you bring work from a case into Main, compare the saved versions. (1 picture: drawn diagram)
2. **Compare two versions** - In History, select a version and click Compare. (2 pictures: real app capture)
3. **What a difference means** - A difference means a file was added, removed or its contents changed. (1 picture: drawn diagram)
4. **Copy files from a case** - To reuse work, select a version of the case and choose Copy files from that case. (3 pictures: real app capture)
5. **Bring back an earlier version** - To make a case match one of its earlier versions, select it and choose Bring back. (2 pictures: real app capture)
6. **Get or discard single files** - Pick a file in History to see its versions, then use Get this version for just that file. (2 pictures: real app capture)
7. **Export a copy** - Export a copy writes any saved version to a folder you choose, to look at or share. (1 picture: real app capture)

## Pictures

Pictures are in `public/tutorials/`. Real app captures use synthetic sample files on disposable in-memory folders; they are not valid CAD documents.

- Regenerate the app captures: `npm run build`, then `node tests/tutorial-capture.cjs`.
- Check every pane at desktop and phone widths: `node tests/tutorial-check.cjs`.
- Drawn pictures and diagrams are edited by hand.
